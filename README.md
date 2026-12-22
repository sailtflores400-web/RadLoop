**开发入口**　[frontend · 四端界面](https://github.com/RadLoop-Team/frontend) · [backend · API 与三仓联调](https://github.com/RadLoop-Team/backend) · [inference · 报告提取](https://github.com/RadLoop-Team/inference)

本仓保留项目展示、[历史记录](https://github.com/sailtflores400-web/RadLoop/commits/main/)和[旧版下载](https://github.com/sailtflores400-web/RadLoop/releases)。新开发已转至 [RadLoop-Team](https://github.com/RadLoop-Team)。

![RadLoop 影迹 · 医学影像随访协作系统](docs/assets/readme/radloop.svg)

<h3>✨ 放射科随访协作平台 · 从复查建议到原病灶核实 🩺</h3>

**AI** 从影像报告的文字中提取复查建议和对应原句。**系统** 核对执行台账、预约与本轮任务，提示疑似漏登。**主管医生** 确认复查计划，收到报告后核实是否评价了原病灶，再决定补证或结案。

<p align="center">
  <a href="#一枚结节的随访"><strong>随访案例</strong></a> ·
  <a href="#验证结果">AI 验证</a> ·
  <a href="#快速开始"><strong>快速开始</strong></a>
</p>

<p align="center">
  <picture>
    <source media="(max-width: 640px)" srcset="docs/assets/readme/followup-mobile.svg">
    <img src="docs/assets/readme/followup.svg" alt="AI 提取候选，系统核对，医生确认计划并分派。护士跟进，患者复查交报告，护士核对送审。主管医生核实后决定结案或要求补证，患者补交后由护士重新送审。">
  </picture>
</p>

- **护士换班，谁来跟进？** 交接完成前，[原责任护士](docs/assets/readme/case-nurse.png)仍负责联系患者。
- **外院报告交给谁？** 患者在本轮随访中上传报告，护士核对后送交主管医生。
- **结案后报告有更正？** 若影响结案依据，患者端暂停显示旧结果，原决定留存供[主管医生复核](docs/phase4-followup.md#登记差异与附件重试)。

## 一枚结节的随访

虚构病例 · 林女士的**右肺上叶结节** · [五次真实模型回答](docs/case.md) · [v4.0.1](https://github.com/sailtflores400-web/RadLoop/releases/tag/v4.0.1) 回放截图

### 有预约，为什么还会漏登？

| 签署原文 | AI 提取结果 |
| :--- | :--- |
| 建议2026年10月复查胸部 CT，随访右肺上叶结节。 | 建议 10&nbsp;月 `recommend` |
| 仅讨论右肺上叶结节是否提前至2026年8月复查胸部 CT，尚未形成决定，原安排不变。 | 讨论 8&nbsp;月 `discussion` |
| 正式替代原复查时间，右肺上叶结节改于2026年9月复查胸部 CT，其他意见不变。 | **改为 9&nbsp;月** `replace` |

**系统核对**　8 月只是讨论，正式会诊改为 **9 月**。医生已核实执行台账覆盖该月。系统查到 **9 月 10 日有预约**，却没有本轮有效任务，提示「疑似漏登」。若台账覆盖不足或预约冲突，先请人核实。

**医生决定**　确认 9 月计划，沿用预约登记任务，发布安排并分派护士。林女士[确认收到](docs/assets/readme/case-receipt.png)。

<details>
<summary>查看三份文书、台账和匹配预约</summary>

![医生核查页显示九月疑似漏登和已有预约](docs/assets/readme/case-schedule.png)

</details>

### 写着「稳定」，能结案吗？

林女士在外院做了胸部 CT 复查。报告中的「稳定」说的是**左肺下叶**，要追踪的却是**右肺上叶**。

<p align="center">
  <picture>
    <source media="(max-width: 640px)" srcset="docs/assets/readme/case-review-mobile.png">
    <img src="docs/assets/readme/case-review.png" width="100%" alt="医生核查页高亮「右肺上叶结节本次未评价。」并提示完成依据不足">
  </picture>
</p>

| 复查报告原文 | 同次检查的[补充报告](docs/assets/readme/case-addendum.png) |
| :--- | :--- |
| 「右肺上叶结节本次未评价。」 | 「与4月影像对照右肺上叶结节大小稳定。」 |
| **AI** 引用右侧原句，标为「明确未评价」。 | **AI** 标为「已评价」，指明新评价替换了哪句原文。 |
| **系统** 拒绝把「未评价」用作结案依据。 | **系统** 检查对照依据，缺少 4 月原件仍不能结案。 |
| **医生要求补证**，护士跟进，林女士补交。 | 医生[核实病灶定位、原件和会诊记录](docs/assets/readme/case-decision.png)，**确认本轮完成**。 |

<p align="center">
  <a href="docs/assets/readme/case-supplement.png"><img src="docs/assets/readme/case-request-detail.png" width="338" alt="患者收到补证要求，可上传报告"></a>
  <a href="docs/assets/readme/case-result.png"><img src="docs/assets/readme/case-result-detail.png" width="338" alt="患者看到本轮完成、审核医生及公开结果"></a>
</p>

AI 还提取了 **2027 年 3 月**的复查建议。医生单独审核，本轮完成后另行登记。患者只看到已发布的安排。

## 验证结果

本机 SGLang 运行 DaisyRose-27B-NVFP4。在 [96 份虚构报告的独立验证](docs/phase4-comparison.md)中，每份只取首次回答。

| 复查建议提取 | 结果 |
| :--- | ---: |
| 目标、检查项目和时间匹配 | 86/89&nbsp;项 |
| 再核对动作、时间精度、[限定语](docs/case.md#有条件的建议)及引文等 | 83/89&nbsp;项 |
| 整份严格一致，且没有多报 | 84/96&nbsp;份 |

**AI 也会漏提。** 样本 V44 写明次年 3 月复查另一处结节，模型却返回空列表。系统能提示任务漏登，却无法自动发现这次漏提。医生仍需回看原文。关闭推理也能[全程人工办理](docs/phase2-acceptance.md)。

## 快速开始

用 Node.js 24 和 npm 预览四端。[克隆本仓](docs/quickstart.md)后，在仓库根目录执行。

```bash
cd frontend
npm ci
npm run dev
```

打开[本机登录页](http://127.0.0.1:15174/)，选「演示体验」。此模式仅用浏览器模拟数据，无需数据库或模型。请勿输入真实资料或常用口令。

[真实后端与临时数据库](docs/quickstart.md#真实后端) · [本机 SGLang](docs/quickstart.md#本机-sglang) · [四端实机演练](docs/phase3-final/demo.md)

## 技术架构

<p align="center">
  <img src="docs/assets/readme/architecture.svg" width="710" alt="React 经 FastAPI 读写 PostgreSQL，Worker 从库中领取作业并调用本地 SGLang">
</p>

服务端写入时复验权限、当前责任和证据版本。浏览器不直连模型，模型服务不访问业务库。管理员可看[推理监控](docs/assets/readme/admin-inference.png)和脱敏审计，无权读取报告正文或代为审核。

[业务与授权](docs/business.md) · [架构与代码](docs/architecture.md) · [推理契约](inference/README.md) · [OpenAPI](frontend/contracts/openapi.yaml) · [数据库与升级](docs/database.md) · [回归测试](docs/development.md#d--自动化隔离测试) · [协作](docs/team/README.md)

---

RadLoop 是 Zero-to-SGLang Hackathon 演示项目。AI 仅提取文字候选，不读片、不诊断。项目尚未验证临床有效性。源码见[根目录 MIT 许可](LICENSE.md)和[前端 MIT 许可](frontend/LICENSE)，另见[第三方声明](frontend/public/licenses/README.txt)。模型权重需另行获取并遵守相应许可。
