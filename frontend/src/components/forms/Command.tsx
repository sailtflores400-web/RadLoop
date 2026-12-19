import { CodePointTextArea, lengthLimit } from '@/components/forms/CodePointTextArea'
import { useRef, useState, type ReactNode } from 'react'
import { Alert, Button, DatePicker, Form, Input, Modal, Select } from '@arco-design/web-react'
import type { ButtonProps } from '@arco-design/web-react'
import { useAction } from '@/hooks/data'
import type { Option } from '@/utils/labels'
export type Field = {
  key: string
  label: string
  type?: 'date' | 'text' | 'area' | 'password'
  options?: Option[]
  multiple?: boolean
  initial?: string
  optional?: boolean
  placeholder?: string
  max?: number
}
export const commentField = (label = '处理意见', key = 'comment', initial = ''): Field => ({
  key,
  label,
  type: 'area',
  initial,
})
export const reasonField = (label = '原因') => commentField(label, 'reason')
export type Values = Record<string, string>
type Selections = Record<string, string[]>
export function Command<T>({
  label,
  title,
  submit,
  fields = [],
  success,
  done,
  children,
  okText = '确认',
  ...button
}: {
  label: ReactNode
  title?: ReactNode
  submit: (values: Values, selections: Selections) => Promise<T>
  fields?: Field[]
  success?: string
  done?: (data: T) => void
  children?: ReactNode
  okText?: string
} & Omit<ButtonProps, 'title' | 'onClick' | 'children'>) {
  const [visible, setVisible] = useState(false)
  // Keep the exact record version that the user opened, including during cross-tab refetches.
  const snapshot = useRef(submit)
  const action = useAction()
  const [form] = Form.useForm<Record<string, string | string[]>>()
  function close() {
    setVisible(false)
    action.clear()
    form.resetFields()
  }
  async function send() {
    const values = await form.validate().catch(() => null)
    if (!values) return
    const single: Values = {}
    const selections: Selections = {}
    for (const [key, value] of Object.entries(values)) {
      if (Array.isArray(value)) selections[key] = value
      else single[key] = value
    }
    if (await action.run(() => snapshot.current(single, selections), success, done)) close()
  }
  return (
    <>
      <Button
        {...button}
        onClick={() => {
          snapshot.current = submit
          setVisible(true)
        }}
      >
        {label}
      </Button>
      <Modal
        visible={visible}
        title={title ?? label}
        maskClosable={false}
        unmountOnExit
        confirmLoading={action.busy}
        onCancel={close}
        onOk={send}
        okText={okText}
      >
        {children && <div className={fields.length ? 'mb' : ''}>{children}</div>}
        {!children && !fields.length && <p>确认执行此操作？</p>}
        {action.error && <Alert className="mb" type="error" content={action.error} />}
        <Form
          form={form}
          layout="vertical"
          initialValues={Object.fromEntries(fields.map((f) => [f.key, f.initial]))}
        >
          {fields.map((f) => (
            <Form.Item
              key={f.key}
              label={f.label}
              field={f.key}
              rules={[
                ...(f.optional
                  ? []
                  : [
                      {
                        required: true,
                        message: '请填写' + f.label,
                        validator: (v: unknown, cb: (message?: string) => void) =>
                          cb(
                            (f.multiple ? Array.isArray(v) && v.length : typeof v === 'string' && v.trim())
                              ? undefined
                              : '请填写' + f.label,
                          ),
                      },
                    ]),
                ...(!f.options && (!f.type || f.type === 'text' || f.type === 'area')
                  ? [lengthLimit(f.max ?? (f.type === 'area' ? 1000 : 80))]
                  : []),
              ]}
            >
              {f.options ? (
                <Select
                  mode={f.multiple ? 'multiple' : undefined}
                  showSearch
                  allowClear
                  options={f.options}
                  placeholder={f.placeholder ?? '请选择' + f.label}
                />
              ) : f.type === 'date' ? (
                <DatePicker style={{ width: '100%' }} placeholder="选择日期" />
              ) : f.type === 'area' ? (
                <CodePointTextArea
                  limit={f.max ?? 1000}
                  autoSize={{ minRows: 3, maxRows: 8 }}
                  placeholder={f.placeholder ?? '请输入' + f.label}
                />
              ) : f.type === 'password' ? (
                <Input.Password autoComplete="new-password" placeholder="至少 8 位字符" />
              ) : (
                <Input placeholder={f.placeholder ?? '请输入' + f.label} />
              )}
            </Form.Item>
          ))}
        </Form>
      </Modal>
    </>
  )
}
