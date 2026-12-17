import { Button, Form, Input, Message } from '@arco-design/web-react'
import { useNavigate } from 'react-router-dom'
import AuthLayout from '@/layouts/AuthLayout'
import { authService, patientBindingService } from '@/services'
import { useMe, useSession } from '@/stores/session'
import { client, useAction } from '@/hooks/data'
import { mockEnabled } from '@/app/config'
import { DemoHint } from './Login'
export function useLogout() {
  const navigate = useNavigate()
  async function logout() {
    try {
      await authService.logout()
    } catch {
      Message.warning('本机登录已清除')
    }
    Message.clear()
    useSession.getState().clear()
    client.clear()
    navigate('/login', { replace: true })
  }
  return logout
}
export function Bind() {
  const action = useAction(),
    me = useMe(),
    logout = useLogout(),
    navigate = useNavigate()
  const required = [{ required: true, message: '请填写医院签发的档案信息' }]
  return (
    <AuthLayout>
      <h2>绑定患者档案</h2>
      <p className="hint">请核对姓名，填写医院签发的档案编号和绑定码。</p>
      {mockEnabled && <DemoHint />}
      <Form
        layout="vertical"
        initialValues={{ name: me.name, number: '', code: '' }}
        onSubmit={(b) =>
          action.run(
            () => patientBindingService.bind({ name: b.name, number: b.number, code: b.code }),
            '档案绑定成功',
            () => navigate('/', { replace: true }),
          )
        }
      >
        <Form.Item label="患者姓名" field="name" rules={required}>
          <Input placeholder="请输入患者姓名" />
        </Form.Item>
        <Form.Item label="档案编号" field="number" rules={required}>
          <Input placeholder="请输入档案编号" />
        </Form.Item>
        <Form.Item label="医院绑定码" field="code" rules={required}>
          <Input placeholder="请输入绑定码" />
        </Form.Item>
        <Button type="primary" htmlType="submit" long loading={action.busy} className="login-btn">
          确认绑定
        </Button>
      </Form>
      <Button long type="text" className="mt" onClick={logout}>
        退出登录
      </Button>
    </AuthLayout>
  )
}
export function PasswordForm({ onDone }: { onDone: () => void }) {
  const me = useMe(),
    action = useAction()
  const [form] = Form.useForm()
  return (
    <Form
      form={form}
      layout="vertical"
      onSubmit={(b) =>
        action.run(
          () =>
            authService.changePassword({
              expectedVersion: me.version,
              currentPassword: b.currentPassword,
              newPassword: b.newPassword,
            }),
          '密码已更新',
          onDone,
        )
      }
    >
      <Form.Item
        label="原密码"
        field="currentPassword"
        rules={[{ required: true, message: '请输入原密码' }]}
      >
        <Input.Password autoComplete="current-password" placeholder="请输入原密码" />
      </Form.Item>
      <Form.Item
        label="新密码"
        field="newPassword"
        rules={[{ required: true, minLength: 8, maxLength: 64, message: '密码长度为 8 至 64 位' }]}
      >
        <Input.Password autoComplete="new-password" placeholder="至少 8 位字符" />
      </Form.Item>
      <Form.Item
        label="确认新密码"
        field="confirm"
        rules={[
          {
            required: true,
            validator: (v, cb) =>
              cb(v === form.getFieldValue('newPassword') ? undefined : '两次输入的密码不一致'),
          },
        ]}
      >
        <Input.Password autoComplete="new-password" placeholder="请再次输入新密码" />
      </Form.Item>
      <Button className="login-btn" htmlType="submit" type="primary" long loading={action.busy}>
        确认修改
      </Button>
    </Form>
  )
}
export function FirstPassword() {
  const navigate = useNavigate(),
    logout = useLogout()
  return (
    <AuthLayout>
      <h2>设置新密码</h2>
      <p className="hint">首次登录或密码重置后，请先修改临时密码。</p>
      <PasswordForm onDone={() => navigate('/', { replace: true })} />
      <Button className="mt" type="text" long onClick={logout}>
        退出登录
      </Button>
    </AuthLayout>
  )
}
