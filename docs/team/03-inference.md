# 3 号 · 报告、作业与 SGLang

先读 docs/research.md、backend/src/modules/reports、tests/integration/jobs.py 和 research/infer.py。目录所有权见 [协作表](README.md)。

| 时点 | 实际交付 |
|---|---|
| D1 | 在 reports 中补齐作业、候选与文档版本的响应模型和引文校验测试。先对比 main/02 和 controls/swap-target，再测同句左右目标交换、错版本、错误偏移和超时。独立演示中断恢复，GPU 可用时实测本地 SGLang 并保留请求证据。 |
| 首次交接 | 交 2 号字段与约束，交 4 号支持、未评价、冲突、缺证及技术失败样例。不要改全局快照和生成类型。 |
| D2 | 接入真实推理适配器和作业消费循环。领取提交后推理，写回检查版本与租约。拒绝静默回退。 |
| D3 | 提取 R1 时间原话、M1 计划变更和原始目标。用已签报告发现建议，明确患者、目标、月份和来源。 |
| D4–D5 | 补跨文档更正链和独立下轮候选。冻结模型与提示后对比规则、模型及模型加校验。业务稳定后再测延迟和吞吐。 |

**验收范围**　A02–A07、A11–A19、Q01–Q05，与 [复查分工](verification.md) 对照。每次至少给一项正例、一项反例及持久化或界面证据。只登记真正验证的编号。

**并行推进**　没有 GPU 时完成适配器、失败和语义反例，标未测。不要用公开病例 ID、顺序或标准答案做判断。

## 可复制的首条 Codex 指令

```text
报告与作业接口仅交付许可字段，明确标注真实与模拟状态，禁止直接复用模板的直播监控。
我是 RadLoop V3.12 的 3 号，负责报告、作业与 SGLang。在当前独立克隆根目录工作。沿用已有 V3.12 工程和 Fastro 后端，保留现有 UI 设计，不做框架重选或整体重写。
先读 AGENTS.md、README.md、docs/frontend.md、docs/team/README.md、docs/team/03-inference.md、docs/team/interfaces.md 与 docs/team/status/03-inference.md，检查 Git 差异，保留已有修改。按目录分工执行，跨区改动交主改人。
按 README 检查本机依赖，缺少时在项目内准备。只用本地虚构数据。不要修改历史项目、共享实验环境、系统驱动或其他成员工作区。
本轮完成第一个可验收动作。在 reports 中补齐作业、候选与文档版本的响应模型和引文校验测试。先对比 main/02 和 controls/swap-target，再测同句左右目标交换、错版本、错误偏移和超时。独立演示中断恢复，GPU 可用时实测本地 SGLang 并保留请求证据。
交 2 号字段与约束，交 4 号支持、未评价、冲突、缺证及技术失败样例。不要改全局快照和生成类型。
先写反例，再改实现。执行 bash scripts/check-team.sh，按变更实际执行 bash scripts/radloop.sh integration、python3 research/test_research.py 和真实推理记录。集成和浏览器测试开始前停止本工作区开发服务，勿打断其他人的进程。
没有 GPU 时完成适配器、失败和语义反例，标未测。不要用公开病例 ID、顺序或标准答案做判断。
在 docs/team/status/03-inference.md 写明变更、实际命令、结果、失败证据、对应验收编号和下一步。区分原型、模拟、真实接口与真实模型。自主完成允许范围内的操作，不清库、不自动提交或推送。
```
