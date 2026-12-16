# V3.12 工程复核

在独立 Linux 环境使用原生 PostgreSQL 16.16、Node 24、pnpm 8.15.9、Python 3.11、Chromium 158。Fastro 和 PostgreSQL 为真实服务，医疗内容为虚构，推理为模拟。未运行 Windows、WSL2、Docker Compose、真实 SGLang、短信及全栈断网验收。

- pnpm install --frozen-lockfile、生成类型一致性、TypeScript 和 Vite 构建成功。原版模板的 TypeDoc 与 pnpm 版本冲突通过裁掉未使用的文档生成链解决。TypeScript 5.9.3 兼容 OpenAPI 类型生成工具。
- 首轮上游覆盖率工具测试缺 JSON，补齐两个配置文件并清理无用类型后通过。保留的工具配置只反映上游历史，不作为本项目覆盖率。交付包重新克隆后为 12 个套件共 33 项，包括五种身份的菜单和默认路径。开发目录另外两项旧代码生成比对工具测试未打包，不计入此总数。
- 真实浏览器 E01–E12 通过。覆盖登录、保留预约补登记、分派、签收、转交取消与接收、旧负责人写入拒绝、患者绑定与回执、刷新、退出、API 停机，以及多事项原文、检索、390 像素宽度、管理员分流和同一标签换账号。测试入口见 tests/integration/browser.py。
- 已知范围包括已预约草稿、轮次待审摘要、模拟作业和预置患者。仍需独立报告发现、无预约补登记、公开开户、AI 候选证据卡与医生复核、跨文档更正和下一轮闭环。管理员仅有本人身份与 API 就绪页。请按 docs/team/acceptance.csv 单独核销 61 项产品验收。

## 空目录复现

解压到独立目录，使用已缓存的依赖运行 prepare、init、start、check、stop。新建 PostgreSQL 库、应用两次迁移、生成 8 个虚构账号、检查 11 条业务 API 契约与前端同源代理、停止服务。未复跑全部上游测试。未验证断网安装。浏览器测试使用独立 Python 3.12 环境及 asyncpg 0.32.0，与 README 的推荐测试环境有区别。

## 真实联调截图

[医生](screens/doctor.png) · [科室负责人](screens/manager.png) · [随访护士](screens/nurse.png) · [管理员](screens/admin.png) · [患者](screens/patient.png) · [报告](screens/review.png) · [清单](screens/tasks.png) · [手机宽度](screens/mobile.png)

脱敏摘要见 [checks.txt](checks.txt)。图中均为虚构资料。
