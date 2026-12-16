# V3.12 接口和交接

以本仓库运行时 /docs 和 backend/src/modules 下的路由为准。旧 examples.json 只用于设计测试，不能作为当前响应。路径均以 /api/v1 为前缀。共享请求在 frontend/src/app/api.ts。员工使用表单，业务写入使用 JSON。浏览器同源会话与 CSRF 由共享客户端处理，身份归服务端。401 清会话，403 丢弃无权内容，409 重新读取并要求确认，422 提示输入，网络错误不得展示成功。切换账号后丢弃旧响应。

| 方法和路径 | 当前输入和输出 | 负责人 |
|---|---|---|
| POST auth/login、auth/logout | username、password 表单登录及会话退出 | 1、2 |
| POST rad/otp、rad/phone | phone 请求本地验证码，phone、code 验证预置账号 | 1、2 |
| GET rad/session、POST rad/bind、rad/revoke | role、label、bound。ticket 和 confirm 两次核验后绑定，撤销后重新读 | 1、2 |
| GET rad/me | 仅本人已发布计划数组，含 version 和 receipts | 1、2 |
| GET rad/staff、rad/plans/{pid} | uid、items、nurses。医生按事项取 documents，当前责任护士只取必要详情 | 2、4 |
| POST rad/plans/{pid} | action、version、key 为必填，key 用 UUID。target 是操作对象数字 ID，message 可选。返回 version、action、state | 2、1、4 |
| POST rad/documents/{pid} | 负责人在已有计划下提交 ref、revision、body、可选 amends；202 返回 doc、job | 3、4 |
| GET rad/jobs/{jid} | state、error、tries、candidate。只有主管医生获取候选 | 3、4 |
| GET rad/documents/{doc}/versions/{rev} | 医生取文档，核对 plan、id、ref、revision 后展示 body | 3、4 |

register 是医生补登记任务。publish 为医生发布。assign 和 offer 的 target 是护士用户 ID，review 的 target 是文档 ID。sign、reject、accept、contact 按服务端责任判断。ack 与 reschedule 是患者回执。相同操作重试应沿用同一 key，前端后续补充断网重试管理。

## D1 约定并行实现

1. 2 号和调用方补齐响应类型、范围与版本冲突样例，并记录新增的独立报告入口及患者自助开户协议。当前不存在这些完整接口。公共路由挂载由 2 号处理。
2. 3 号给 4 号一正一反及失败样例。拟补候选字段包含文档 ID、版本、目标、原句、起止、评价关系、模式、更正来源。偏移按 Python Unicode 码点左闭右开，前端用 Array.from(body).slice(start,end).join('') 复核。引文不符转人工；字面匹配仍须检查语义。作业失败和资料缺失分开展示。
3. 4 号独占 ReviewPage。ReviewPage 以 table 属性切换视图，useSession 提供会话和操作，useRead 读列表，useEvidence 按计划获取原文。新增查询通过共享客户端，涉及属性变更先与 1 号合并类型。模拟数据只能进测试或离线原型。

[打包时导出的完整 OpenAPI](openapi-v3.9.json) 供离线对照。包含上游路由，前端只使用约定的业务和登录端点。D1 变更后由 2 号更新快照，接口未声明的响应结构需对照实测。

类型同步、运行服务对比与缓存策略见 [前端地图](../frontend.md)。
