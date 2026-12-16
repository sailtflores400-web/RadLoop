"""Regression only. Does not evaluate a real model."""
from src.modules.reports.worker import simulate

target = "右肺上叶结节"
for body, expected in [
    ("本次已对照左肺下叶结节，右肺上叶结节未评价。", "insufficient"),
    ("本次已对照右肺上叶结节，左肺下叶结节未评价。", "support"),
    ("本次已对照右肺上叶结节。更正为右肺上叶结节未评价。", "insufficient"),
]:
    result = simulate(target, body)
    assert result["mode"] == "simulation" and result["support"] == expected
    assert result["quote"] and body[result["start"]:result["end"]] == result["quote"]
print("SIMULATION ONLY: 3 examples OK")
