import { Input } from '@arco-design/web-react'
import type { ComponentPropsWithoutRef } from 'react'

export function lengthLimit(limit: number) {
  return {
    validator(value: unknown, callback: (message?: string) => void) {
      const over = typeof value === 'string' && Array.from(value).length > limit
      callback(over ? '最多 ' + limit + ' 个字符，请核实完整内容' : undefined)
    },
  }
}

// Native maxlength and Arco's built-in limit count UTF-16 units and truncate a paste.
// Leave the whole source editable and reject over-limit submissions in Form instead.
type Props = Omit<ComponentPropsWithoutRef<typeof Input.TextArea>, 'maxLength' | 'showWordLimit'> & {
  limit: number
}
export function CodePointTextArea({ limit, ...props }: Props) {
  const size = Array.from(props.value ?? '').length
  return (
    <div>
      <Input.TextArea {...props} />
      <div className={size > limit ? 'small danger' : 'small muted'} style={{ textAlign: 'right' }}>
        {size} / {limit}
      </div>
    </div>
  )
}
