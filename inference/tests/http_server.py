"""Disposable HTTP boundary for fictional data. No business dependencies."""

import time
from contextlib import contextmanager
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from threading import Thread

from inference.provider import Config, fixture
from inference.validation import Failure


@contextmanager
def serve(responder=None, *, chunk_delay=0):
    class Handler(BaseHTTPRequestHandler):
        def log_message(self, *args):
            pass

        def do_POST(self):
            raw = self.rfile.read(int(self.headers["Content-Length"]))
            try:
                status, data, wait = (
                    responder(raw) if responder else (200, fixture(raw, Config()), 0)
                )
            except Failure:
                status, data, wait = 422, b"{}", 0
            time.sleep(wait)
            self.send_response(status)
            self.send_header("Content-Type", "application/json")
            self.end_headers()
            try:
                if chunk_delay:
                    for offset in range(0, len(data), 16):
                        self.wfile.write(data[offset : offset + 16])
                        time.sleep(chunk_delay)
                else:
                    self.wfile.write(data)
            except OSError:
                pass

    with ThreadingHTTPServer(("127.0.0.1", 0), Handler) as server:
        t = Thread(
            target=server.serve_forever, kwargs={"poll_interval": 0.02}, daemon=True
        )
        t.start()
        try:
            yield f"http://127.0.0.1:{server.server_port}/infer"
        finally:
            server.shutdown()
            t.join()
