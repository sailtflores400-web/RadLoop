# 从 5 份文书追踪同一枚结节

[项目首页](../README.md) · [四端演练](phase3-final/demo.md) · [真实模型记录](phase3-final/model.md) · [核查规则](phase4-followup.md)

林女士是虚构人物。这一轮要回答的问题是，**右肺上叶的那枚结节，与先前影像相比有什么变化？** 本文使用既有演练中的文字和时间，不能据此制定复查周期。

**证据来源**　[验收档案](phase3-final/evidence.json) 中的 `runs.b05-live2` 保存了本机 DaisyRose-27B-NVFP4 经 SGLang 生成的回答，提示词版次为 `radloop-extract-v7`。下文按先后顺序摘录前五次请求及回答。文书代号沿用[演示手册中的乙例](phase3-final/demo.md#虚构原句)。

**页面来源**　为让不同角色看到同一份材料，使用 v4.0.1 生产构建、FastAPI、Worker 和独立临时 PostgreSQL 补拍。按[浏览器演练](../frontend/tests/real/inference.spec.ts)操作，五次请求的文书、日期、版本、目标及契约字段逐项匹配后，回放归档回答。页面上的任务、核查提示和审核结果由本次演练产生。本次回放没有重新调用模型。页面接收时间、自动编号与原批次不同。

## 1　先确认哪条建议有效

林女士已有 9 月 10 日的院外预约。主管医生核实了 2026 全年的执行台账。此时没有执行任务。

| 签发时间与原句 | 模型返回的动作和月份 |
| --- | --- |
| 1 月 10 日 · 原始报告 R1<br>建议2026年10月复查胸部 CT，随访右肺上叶结节。 | `recommend`<br>2026-10 |
| 3 月 10 日 · 讨论 D1<br>仅讨论右肺上叶结节是否提前至2026年8月复查胸部 CT，尚未形成决定，原安排不变。 | `discussion`<br>2026-08 |
| 4 月 12 日 · 正式会诊 M1<br>正式替代原复查时间，右肺上叶结节改于2026年9月复查胸部 CT，其他意见不变。 | `replace`<br>2026-09 |

D1 和 M1 都指向 R1 第一版。模型分别读取当前文书和它所引用的 R1。D1 没有改变十月的建议。收到 M1 后，系统依据正式会诊关系和候选，按九月核对。

<details>
<summary>查看正式会诊返回的首条候选</summary>

取自第三次回答的 `candidates[0]`，仅调整排版。`d2` 在这次请求中对应 M1。

```json
{
  "target": "右肺上叶结节",
  "exam": "胸部 CT",
  "qualifiers": [],
  "evidence": [
    {
      "ref": "d2",
      "version": 1,
      "quote": "正式替代原复查时间，右肺上叶结节改于2026年9月复查胸部 CT，其他意见不变。"
    }
  ],
  "action": "replace",
  "timing": {
    "raw": "2026年9月",
    "precision": "month",
    "value": "2026-09"
  },
  "scope": "右肺上叶结节复查安排"
}
```

时间只精确到月。9 月 10 日来自预约记录。模型没有得到执行台账，也没有返回「疑似漏登」。

</details>

![医生查看三个签署版本、覆盖九月的执行台账、疑似漏登和匹配预约](assets/readme/case-schedule.png)

[服务端核对](../backend/services/reconciliation.py)找到了唯一匹配的预约，却没有本轮有效任务，因此生成「疑似漏登」。主管核实后确认计划、登记任务、关联原预约并发布安排，随后分派护士。原提示消退，产生一项有效任务。[验收 B05](phase3-final/cases.md#b05)

### 有条件的建议

另取独立样本 [S08 原文](phase3-evaluation/inputs.json#L98-L108)，与林女士无关。

> 左肺上叶前段磨玻璃结节：若复诊时仍有咳嗽，请在2027年6月复查胸部薄层CT。

[归档回答](phase3-evaluation/responses.jsonl#L8)把「复诊时仍有咳嗽」放在 `qualifiers` 中。该样本验证了条件提取。按当前规则，带有这类条件的候选应先由医生核实。系统不会从这句话推断症状是否持续。

## 2　确认谁在负责

护士签收后可见本轮计划、目标、预约和应做的工作，能登记回访、发提醒、处理反馈。此时林女士还没有确认收到安排。历史样例在九月后回放，因此任务显示「已逾期」。

![护士签收九月任务，患者尚待确认收到，预约为九月十日](assets/readme/case-nurse.png)

林女士确认收到，实际于 **9 月 12 日** 在外院完成检查。原预约与实际检查分开记录。她选择本轮提交报告，护士核对并送审。

## 3　核实报告评价的是哪一处

**9 月 12 日 · 复查报告 R2**

> 复查胸部 CT。左肺下叶结节与前片比较稳定。右肺上叶结节本次未评价。

这次请求明确给出目标「右肺上叶结节」。模型返回 `explicitly_not_evaluated`，引用「右肺上叶结节本次未评价。」左侧稳定的原句没有被选为右侧依据。

<picture>
  <source media="(max-width: 640px)" srcset="assets/readme/case-review-mobile.png">
  <img src="assets/readme/case-review.png" width="100%" alt="医生端标出右侧未评价，提示完成依据不足">
</picture>

在反例中，医生尝试用否定原句核实目标，[服务端检查](../backend/services/evidence.py)拒绝并返回 HTTP 409。医生要求补证，责任护士继续跟进。[验收 B06](phase3-final/cases.md#b06)

```mermaid
flowchart TD
    A[患者提交本轮材料] --> B[护士核对并递交]
    B --> C{医生核实原目标}
    C -->|依据不足| D[医生指明待补材料]
    D --> A
    C -->|依据充分| E[医生确认本轮完成]
    E --> F[患者查看公开结果]
```

## 4　把补充件连回原句

**9 月 13 日 · 补充报告 S1**，关联 9 月 12 日的 R2 第一版，检查日期不变。

> 更正右肺上叶结节本次未评价一句，与4月影像对照右肺上叶结节大小稳定。左肺下叶结节意见维持。建议2027年3月复查胸部 CT，对照右肺上叶结节。

| 第五次回答 | 提取内容 |
| --- | --- |
| 替换范围 | `replaces` 指向 R2 第一版的「右肺上叶结节本次未评价。」 |
| 当前评价 | `evaluated`，引文为「与4月影像对照右肺上叶结节大小稳定。」 |
| 独立建议 | `recommendations` 中有一项，2027 年 3 月复查胸部 CT，对照右肺上叶结节。 |

![复查报告和补充件的引文同时可见，系统提示下一轮单独审核](assets/readme/case-addendum.png)

医生先审核下一轮建议。本轮仍在办理。缺少四月的对照依据时无法确认。主管核对一月原件、四月会诊、病灶定位和补充件，留下核实理由，再确认本轮完成。[验收 B07](phase3-final/cases.md#b07) · [验收 B08](phase3-final/cases.md#b08)

![主管医生查看本次核实原句和下一轮建议，仍须单独确认本轮完成](assets/readme/case-decision.png)

## 5　患者看到什么

依次为确认安排、收到补证要求和查看本轮结果。医生根据外院回函记录了原预约的取消，另行登记了下一轮。下一轮尚未发布，患者看不到该安排。

<p align="center">
  <a href="assets/readme/case-receipt.png"><img src="assets/readme/case-receipt.png" width="244" alt="患者待确认复查安排"></a>
  <a href="assets/readme/case-supplement.png"><img src="assets/readme/case-supplement.png" width="244" alt="患者收到补证要求"></a>
  <a href="assets/readme/case-result.png"><img src="assets/readme/case-result.png" width="244" alt="患者看到已完成和审核医生"></a>
</p>

**结案后的变化**　在历史验收的[后续对照 B09](phase3-final/cases.md#b09)中，补充件的新版本撤回了稳定结论。原结果暂停公开，旧链接也不再显示它。v4.0.1 还会检查拟采用版本上的争议，主管核实并解决后才能复核公开。详见[反馈和争议](phase4-followup.md#登记差异与附件重试)与[服务端回归测试](../backend/tests/test_review_disputes.py)。

## 自行核对五次回答

从仓库根目录运行，只读本地验收档案，无需数据库、权重或推理服务。每次作业都有自己的文档映射，比较引文时请同时查看该次请求的 `ref` 和 `version`。

```bash
python3 - <<'PY'
import json
from pathlib import Path

path = Path("docs/phase3-final/evidence.json")
run = json.loads(path.read_text(encoding="utf-8"))["runs"]["b05-live2"]
for item in run["generations"][:5]:
    print(item["request"])
    print(item["raw"])
for issue in run["db"]["review_issue"]:
    print(issue["summary"], issue["status"])
PY
```

最后一个循环列出整批历史核查事项，包含结案后的更正。重新调用模型时，回答可能变化。[本机启动](quickstart.md#本机-sglang) · [漏提与误报](phase4-comparison.md)
