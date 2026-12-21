![RadLoop 影迹 · 医学影像随访协作系统](docs/assets/readme/radloop.svg)

<p align="center">
  <a href="#一次随访"><strong>一次随访</strong></a> ·
  <a href="#验证结果">验证结果</a> ·
  <a href="#快速开始"><strong>快速开始</strong></a> ·
  <a href="https://github.com/sailtflores400-web/RadLoop/releases/tag/v4.0.1">v4.0.1</a>
</p>

**RadLoop 影迹** 帮助放射科医生、护士和患者追踪同一处病灶。AI 从文字报告提取复查建议，系统提示可能漏登的任务，记录谁在跟进。结案前，主管医生对照原文核实**复查是否评价了原病灶**。

## 写着「稳定」，能结案吗？

虚构病例中，林女士交回了胸部 CT 报告。稳定的是**左肺下叶**结节，医生要追踪的却是**右肺上叶**那一枚。

<p align="center">
  <picture>
    <source media="(max-width: 640px)" srcset="docs/assets/readme/case-review-mobile.png">
    <img src="docs/assets/readme/case-review.png" width="100%" alt="医生核查页高亮「右肺上叶结节本次未评价。」并提示完成依据不足，保留任务，核实原件或要求补证">
  </picture>
</p>

AI 找到原句「右肺上叶结节本次未评价。」即使医生误选这句话，系统也会提示依据不足。**护士继续跟进补证。**

<sub>v4.0.1 实际页面 · <a href="docs/case.md">回放真实模型输出</a> · 仅供虚构演练，不读片、不诊断。</sub>

## 一次随访

### 有了预约，为什么还会漏登？

回到检查前。林女士已经约了 9 月 10 日的胸部 CT。她的三份文书提到了不同的月份，护士该按哪个时间跟进？

| 签署原文 | AI 提取的动作与时间 |
| :--- | :--- |
| 建议2026年10月复查胸部 CT，随访右肺上叶结节。 | 建议 · 10 月<br>`recommend` |
| 仅讨论右肺上叶结节是否提前至2026年8月复查胸部 CT，尚未形成决定，原安排不变。 | 讨论 · 8 月<br>`discussion` |
| 正式替代原复查时间，右肺上叶结节改于2026年9月复查胸部 CT，其他意见不变。 | 替代 · **9 月**<br>`replace` |

系统按正式会诊核对 **右肺上叶结节 · 2026 年 9 月 · 胸部 CT**。医生已核实执行台账覆盖 9 月。系统查到一条匹配预约，却没有找到本轮有效任务，因而提示**疑似漏登**。台账覆盖不足或预约冲突时，先请人核实。

<details>
<summary>查看医生端的三份原文、台账和匹配预约</summary>

![三份文书的引文、全年台账、九月疑似漏登提示和已有预约](docs/assets/readme/case-schedule.png)

</details>

### 从签收到补证

医生确认计划，沿用预约登记任务，发布安排并分派。[护士签收任务](docs/assets/readme/case-nurse.png)，林女士确认收到。后来她改在外院检查，实际检查日是 9 月 12 日。护士核对材料并递交医生，医生发现右侧缺少评价，要求补证。

林女士补交同次检查的报告。护士复核后再次递交。AI 将[补充件](docs/assets/readme/case-addendum.png)中的新评价对应到原报告里「本次未评价」那一句。

> 与4月影像对照右肺上叶结节大小稳定。

主管医生[核实病灶定位、会诊原文和补充件版本](docs/assets/readme/case-decision.png)，确认本轮完成。补充件里还有一条 2027 年 3 月的复查建议，医生另行审核、登记。患者只能看到已公开的安排。

<p align="center">
  <a href="docs/assets/readme/case-supplement.png"><img src="docs/assets/readme/case-request-detail.png" width="370" alt="患者收到补证要求，可上传报告"></a>
  <a href="docs/assets/readme/case-result.png"><img src="docs/assets/readme/case-result-detail.png" width="370" alt="患者看到本轮完成、审核医生及公开结果"></a>
</p>

**如果报告又改了呢？** 更正涉及结案依据时，患者端暂停显示旧结果，原决定存档。主管医生须解决相关争议、完成复核，才能重新公开。[更正与争议处理](docs/phase4-followup.md#登记差异与附件重试)

## 谁来做决定

- **AI 提取候选。** 除了目标、时间、检查项目和评价引文，还能保留「复诊时仍有咳嗽」这样的[限定条件](docs/case.md#有条件的建议)。条件是否成立，需要人来核实。
- **系统核对记录。** 高亮只说明引文能在签署版中定位。系统另查计划、任务和责任人。护士交接时，接班人签收前仍由原护士负责。
- **主管医生作医疗决定。** 医生查阅全文、制定计划、决定补证或结案。
- **管理员负责授权和运维。** 可查看科室进度、[推理监控](docs/assets/readme/admin-inference.png)和脱敏审计，无权读报告正文或代为审核。

## 验证结果

在 [96 份虚构报告的独立验证](docs/phase4-comparison.md)中，本机 SGLang 运行 DaisyRose-27B-NVFP4，每份只取首次回答。

| 复查建议提取 | 结果 |
| :--- | ---: |
| 目标、项目和时间匹配 | 86/89&nbsp;项 |
| 再核对动作、时间精度、限定语及引文等 | 83/89&nbsp;项 |
| 整份报告严格一致，包括没有多报 | 84/96&nbsp;份 |

有一份报告写了复查建议，模型却返回空结果。台账核对能提示**任务漏登**，这类**模型漏提**仍需医生回看原文发现。自动筛查漏提的实验方案未达标，未接入产品。模型关闭或故障时，医生仍能[全程人工办理](docs/phase2-acceptance.md)。

## 快速开始

用 Node.js 24 和 npm 预览四端。私有仓库需先完成 GitHub 认证并[克隆项目](docs/quickstart.md)。从仓库根目录执行。

```bash
cd frontend
npm ci
npm run dev
```

打开[本机登录页](http://127.0.0.1:15174/)，选「演示体验」。此模式仅使用浏览器模拟数据，需支持 Service Worker 和 IndexedDB。请勿输入真实病历、联系方式或日常口令。

[真实后端与临时数据库](docs/quickstart.md#真实后端) · [本机 SGLang](docs/quickstart.md#本机-sglang) · [四端实机演练](docs/phase3-final/demo.md)

## 技术架构

<p align="center">
  <img src="docs/assets/readme/architecture.svg" width="100%" alt="React 经 FastAPI 读写 PostgreSQL，Worker 从库中领取作业并调用本地 SGLang">
</p>

React 与 TypeScript 前端通过同源 HTTP 调用 FastAPI。服务端在写入时复验权限、当前责任和证据版本。台账更新后，独立 Worker 可复用候选重新核对。浏览器不直连模型，模型服务不访问业务库。

[业务与授权](docs/business.md) · [架构与代码](docs/architecture.md) · [推理契约](inference/README.md) · [OpenAPI](frontend/contracts/openapi.yaml) · [数据库与升级](docs/database.md) · [回归测试](docs/development.md#d--自动化隔离测试) · [协作](docs/team/README.md)

---

RadLoop 是 Zero-to-SGLang Hackathon 演示项目，尚未验证临床有效性。源码见[根目录 MIT 许可](LICENSE.md)和[前端 MIT 许可](frontend/LICENSE)，另见[第三方声明](frontend/public/licenses/README.txt)。模型权重需另行获取并遵守相应许可。
