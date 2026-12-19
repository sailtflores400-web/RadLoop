import { Alert, Button, Card, Form, Input, InputNumber, Switch } from '@arco-design/web-react'
import { systemService } from '@/services'
import { useAction, useData } from '@/hooks/data'
import { PageTitle } from '@/components/common/Views'
import { Async } from '@/pages/exception/Exception'
import type { Settings } from '@/contracts/operations'
import type { Input as Request } from '@/contracts/api'
import { mockEnabled } from '@/app/config'
function SettingsForm({ s }: { s: Settings }) {
  const action = useAction()
  const [form] = Form.useForm<Request<'updateSettings'>>()
  const required = [{ required: true, message: '请填写此项' }]
  const { id: _id, version, createdAt: _created, updatedAt: _updated, ...values } = s
  return (
    <Form
      form={form}
      layout="vertical"
      initialValues={{ ...values, expectedVersion: version }}
      onSubmit={(b) =>
        action.run(() => systemService.update({ ...b, expectedVersion: version }), '系统设置已保存')
      }
    >
      <div className="section-grid">
        <Card title="基础设置">
          <Form.Item label="医院名称" field="hospital" rules={required}>
            <Input maxLength={80} />
          </Form.Item>
          <Form.Item label="服务电话" field="contact" rules={required}>
            <Input maxLength={80} />
          </Form.Item>
        </Card>
        <Card title="安全设置">
          <Form.Item
            label="会话有效期（分钟）"
            field="sessionMinutes"
            rules={required}
            extra="5 至 1440 分钟。保存后对新登录的会话生效。"
          >
            <InputNumber min={5} max={1440} precision={0} />
          </Form.Item>
          <p className="muted">新建员工和重置密码后首次登录必须更换临时密码。</p>
        </Card>
        <Card title="任务设置">
          <Form.Item label="到期提醒（提前天数）" field="reminderDays" rules={required}>
            <InputNumber min={0} max={90} precision={0} />
          </Form.Item>
        </Card>
        <Card title="消息设置">
          <Form.Item
            label="科室工作提醒"
            field="notifications"
            triggerPropName="checked"
            extra="关闭后仍保留患者通知和必要的责任变更消息。"
          >
            <Switch />
          </Form.Item>
        </Card>
        <Card title="文件设置">
          <Form.Item
            label="单文件上限（MB）"
            field="maxFileMB"
            rules={required}
            extra={
              mockEnabled ? '支持 PDF、JPG、PNG 和 TXT，最高 20 MB。' : '仅接受 UTF-8 TXT，最高 20 MB。'
            }
          >
            <InputNumber min={1} max={20} precision={0} />
          </Form.Item>
        </Card>
        <Card title="AI 设置">
          <Form.Item
            label="启用智能核查"
            field="aiEnabled"
            triggerPropName="checked"
            extra="关闭将取消未结束的推理任务，不影响人工随访。"
          >
            <Switch />
          </Form.Item>
          <Form.Item label="模型标识" field="model" rules={required}>
            <Input disabled={!mockEnabled} maxLength={80} />
          </Form.Item>
        </Card>
      </div>
      <div className="form-bar mt">
        <Button onClick={() => form.resetFields()}>还原</Button>
        <Button type="primary" htmlType="submit" loading={action.busy}>
          保存设置
        </Button>
      </div>
    </Form>
  )
}
export function SettingsPage() {
  const query = useData('settings', () => systemService.getSettings())
  return (
    <div className="stack">
      <PageTitle title="系统设置" />
      {mockEnabled && (
        <Alert content="当前设置作用于此浏览器的模拟服务。请勿输入真实系统密钥或医疗数据。" />
      )}
      <Async query={query}>{(s) => <SettingsForm key={s.version} s={s} />}</Async>
    </div>
  )
}
