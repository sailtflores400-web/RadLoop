"""Rebuild the frozen synthetic performance probes. Network access is opt-in."""

import argparse
import csv
import hashlib
import http.client
import json
import subprocess
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from threading import Barrier, Event
from urllib.parse import urlsplit

from inference.provider import Config, infer, model_status
from inference.sglang import REVIEW_PROMPT_ID, Transport, chat_request
from inference.validation import Failure, request, validate

from .phase3_eval import DATA

ORDER = ("P1", "P2", "P3", "P4", "P5", "P6", "P7a", "P7b", "P8")
REFERENCE = "DaisyRose-27B-NVFP4"


def probes():
    # Only the input column goes into chat_request. Compare the canonical
    # non-streaming message against the original measurement before sending.
    items = {}
    with (DATA / "cases.csv").open(encoding="utf-8-sig", newline="") as f:
        for row in csv.DictReader(f):
            if row["分组"] != "性能":
                continue
            key = row["样本"]
            req = request(row["输入"].encode())
            wire = chat_request(
                req.model_dump_json().encode(), REFERENCE, REVIEW_PROMPT_ID
            )
            if key in items or hashlib.sha256(wire).hexdigest() != row["请求SHA256"]:
                raise ValueError(f"{key} 的请求与冻结记录不符")
            items[key] = req
    if tuple(items) != ORDER:
        raise ValueError("性能样本顺序或数量有误")
    return items


def resources(folder, stop):
    # Observe only device 0 and Linux-wide memory. No PID or process names.
    cmd = [
        "nvidia-smi",
        "-i",
        "0",
        "--query-gpu=memory.used",
        "--format=csv,noheader,nounits",
        "-lms",
        "500",
    ]
    try:
        with (folder / "resources.csv").open("x", newline="", buffering=1) as fp:
            out = csv.writer(fp)
            out.writerow(["unix_s", "gpu_used_MiB", "wsl_non_available_MiB"])
            with subprocess.Popen(cmd, text=True, stdout=subprocess.PIPE) as gpu:
                try:
                    for value in gpu.stdout:
                        if stop.is_set():
                            break
                        memory = dict(
                            line.split(":", 1)
                            for line in Path("/proc/meminfo").read_text().splitlines()
                        )
                        used = int(memory["MemTotal"].split()[0]) - int(
                            memory["MemAvailable"].split()[0]
                        )
                        out.writerow([time.time(), int(value), round(used / 1024, 2)])
                finally:
                    gpu.terminate()
    except (OSError, ValueError, KeyError):
        print("本机资源采样不可用，请勿将缺失值计为零。")


def stream(req, wire, config, row, start):
    # This lab-only probe changes exactly the two streaming options. Production
    # inference stays non-streaming. Require a complete and verifiable response.
    address = urlsplit(config.endpoint)
    message = json.loads(wire)
    message.update(stream=True, stream_options={"include_usage": True})
    data = json.dumps(message, ensure_ascii=False, separators=(",", ":")).encode()
    conn = http.client.HTTPConnection(
        address.hostname, address.port, timeout=config.timeout
    )
    finish = None
    size = 0
    try:
        conn.request("POST", address.path, data, {"Content-Type": "application/json"})
        with conn.getresponse() as response:
            row["http"] = response.status
            if response.status != 200:
                raise Failure(f"HTTP_{response.status}")
            for line in response:
                elapsed = time.perf_counter() - start
                if elapsed > config.timeout:
                    raise Failure("TIMEOUT")
                if not line.startswith(b"data:"):
                    continue
                payload = line[5:].strip()
                if payload == b"[DONE]":
                    break
                part = json.loads(payload)
                if part["model"] != config.model:
                    raise Failure("WRONG_MODEL")
                if part.get("usage"):
                    row["usage"] = part["usage"]
                if not part.get("choices"):
                    continue
                (choice,) = part["choices"]
                delta = choice.get("delta") or {}
                if delta.get("reasoning_content") or delta.get("tool_calls"):
                    raise Failure("INVALID_GATEWAY_RESPONSE")
                piece = delta.get("content") or ""
                if piece.strip():
                    row.setdefault("first_ms", round(1000 * elapsed, 2))
                size += len(piece.encode())
                if size > config.max_output:
                    raise Failure("OUTPUT_LIMIT")
                row["raw"] += piece
                finish = choice.get("finish_reason") or finish
            else:
                raise Failure("TRUNCATED_RESPONSE")
    finally:
        conn.close()
    if finish != "stop" or "first_ms" not in row or "usage" not in row:
        raise Failure("TRUNCATED_RESPONSE")
    row["seconds"] = round(time.perf_counter() - start, 4)
    generation_time = row["seconds"] - row["first_ms"] / 1000
    if generation_time > 0:
        row["speed"] = round(
            (row["usage"]["completion_tokens"] - 1) / generation_time, 2
        )
    validate(req, row["raw"].encode())


def measure(key, req, config, barrier=None):
    payload = req.model_dump_json().encode()
    wire = chat_request(payload, config.model, config.prompt)
    row = {
        "id": key,
        "model": config.model,
        "prompt": config.prompt,
        "digest": hashlib.sha256(wire).hexdigest(),
    }
    if barrier:
        barrier.wait(timeout=10)
    row["started"] = time.time()
    start = time.perf_counter()
    try:
        if key == "P5":
            trace = Transport()
            try:
                row["validated"] = infer(req, config, observation=trace).model_dump(
                    mode="json"
                )
            finally:
                row.update(http=trace.status, sent=trace.sent)
        else:
            if len(payload) > config.max_input:
                raise Failure("INPUT_LIMIT")
            row["raw"] = ""
            stream(req, wire, config, row, start)
    except Failure as exc:
        row["error"] = exc.code
    except TimeoutError:
        row["error"] = "TIMEOUT"
    except (
        http.client.HTTPException,
        OSError,
        KeyError,
        ValueError,
        TypeError,
        AttributeError,
    ):
        row["error"] = "INVALID_GATEWAY_RESPONSE"
    row.setdefault("seconds", round(time.perf_counter() - start, 4))
    return row


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--config", help="本机 SGLang 配置。不指定时只离线核对输入。")
    parser.add_argument(
        "--output", type=Path, help="新建目录，保存本次 JSONL 与资源采样。"
    )
    args = parser.parse_args()
    items = probes()
    if bool(args.config) != bool(args.output):
        parser.error("实测需同时指定 --config 和 --output")
    if not args.config:
        print(f"已核对 {len(items)} 个性能请求的 SHA-256，未访问模型。")
        return
    cfg = Config.read(args.config)
    if (
        cfg.protocol != "sglang"
        or cfg.prompt != REVIEW_PROMPT_ID
        or model_status(cfg) != "READY"
    ):
        parser.error("需要可用的本机 SGLang 和 " + REVIEW_PROMPT_ID)
    args.output.mkdir(mode=0o700)
    stop = Event()
    with (
        (args.output / "rows.jsonl").open("x", encoding="utf-8") as fp,
        ThreadPoolExecutor(max_workers=3) as pool,
    ):

        def save(row):
            print(json.dumps(row, ensure_ascii=False), file=fp, flush=True)
            print(
                row["id"],
                row.get("http"),
                row.get("first_ms"),
                row["seconds"],
                row.get("speed"),
                row.get("error", "OK"),
                flush=True,
            )

        sampling = pool.submit(resources, args.output, stop)
        try:
            for key in ORDER[:6]:
                save(measure(key, items[key], cfg))
            start = Barrier(2)
            pair = [
                pool.submit(measure, key, items[key], cfg, start) for key in ORDER[6:8]
            ]
            for task in pair:
                save(task.result())
            save(measure("P8", items["P8"], cfg))
        finally:
            stop.set()
            sampling.result()


if __name__ == "__main__":
    main()
