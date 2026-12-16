"""Check synthetic example integrity only. No application or inference tested."""
from pathlib import Path
from datetime import date, datetime
import json
import sys

ROOT = Path(__file__).resolve().parents[1] / "fixtures"

def load(name):
    return json.loads((ROOT / (name + ".json")).read_text(encoding="utf-8"))

def require(ok, message):
    if not ok:
        raise ValueError(message)

def main():
    initial = load("main/01")
    patient, = initial["patients"]
    require([d["id"] for d in patient["documents"]] == ["R1","M1"], "初始资料混入后续报告")
    require([t["id"] for t in patient["task_register"]] == ["T0"], "初始资料不能预置本轮任务")
    appt, = patient["local_appointments"]
    require(appt["id"] == "B1" and datetime.fromisoformat(appt["booked_at"]).date() <= date.fromisoformat(initial["as_of"]) < date.fromisoformat(appt["date"]), "预约时间顺序错误")
    d1,m1=patient["documents"]
    require("建议10月复查胸部CT，重点对照右肺上叶结节" in d1["text"] and "提前至9月，替代原计划" in m1["text"],"原计划或正式改期依据缺失")
    require(initial["source_status"]==dict(reports="ok",tasks="ok",appointments="ok"),"起始资料缺源")
    print("PASS 1  初始病例和预约顺序")
    for name, doc_id in [("main/02","R2"),("main/03","S1")]:
        event = load(name)
        require(set(event) == {"department","as_of","received_at","document","patient_id"}, "追加数据只能是单条报告事件")
        require(event["patient_id"] == patient["patient_id"] and event["department"] == initial["department"],"患者或科室不匹配")
        require(event["document"]["id"] == doc_id and event["as_of"] == datetime.fromisoformat(event["received_at"]).date().isoformat() == event["document"]["date"],"事件编号或时间错误")
    r2, s1 = load("main/02"), load("main/03")
    require(appt["date"] == r2["as_of"] < s1["as_of"] and s1["document"]["amends"] == "R2" and "2027年3月" in s1["document"]["text"],"补充报告关联错误")
    require("本次已对照4月右肺上叶结节，此句替代原报告关于右肺上叶未评价的表述。" in s1["document"]["text"] and "建议2027年3月复查胸部CT，重点对照右肺上叶结节。" in s1["document"]["text"],"补充报告缺少本轮评价或下一轮建议")
    require(not {"task_register","local_appointments","patients"}.intersection(s1["document"]),"追加报告含快照")
    print("PASS 2  两次追加均不携带预约和任务快照")
    swap = load("controls/swap-target")
    a,b = r2["document"].pop("text"),swap["document"].pop("text")
    require(r2 == swap and "未评价4月右肺上叶" in a and "已对照4月右肺上叶" in b, "部位反例不成立")
    print("PASS 3  原对象评价互换，仅正文改变")
    for name, accepted in [("assigned",False),("accepted",True)]:
        snapshot = load("controls/"+name)
        task = snapshot["patients"][0]["task_register"].pop()
        require(snapshot == initial and task["id"] == "T1" and bool(task["accepted_at"]) == accepted,"任务对照条件错误")
        require(task["owner"]==("N001" if accepted else "肺结节随访组值守队列") and task["assignee"]=="N001","责任人不匹配")
    print("PASS 4  相同预约，三种任务情况")
    good, missing = load("controls/no-task"),load("controls/source-down")
    require(missing["source_status"]["tasks"] == "unavailable" and good["source_status"]["tasks"] == "ok","未区分数据源状态")
    missing["source_status"]["tasks"] = "ok"
    require(good == missing and not good["patients"][0]["local_appointments"] and good["patients"][0]["task_register"]==patient["task_register"], "缺源对照有其他差异")
    print("PASS 5  只改变任务来源可用性")
    print("仅完成样例检查。未测试应用或模型。")

if __name__ == "__main__":
    try:
        main()
    except (ValueError, KeyError, TypeError, OSError, IndexError) as exc:
        sys.exit(f"FAIL {exc}")
