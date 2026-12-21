import { useEffect, useRef, useState } from 'react'
import { Button, Upload } from '@arco-design/web-react'
import { IconUpload } from '@arco-design/web-react/icon'
import { mockEnabled } from '@/app/config'
import { ApiError } from '@/api/errors'
import { fingerprint } from '@/api/idempotency'
import type { FileRecord } from '@/contracts/clinical'
import { fileService } from '@/services'
import { useSession } from '@/stores/session'
import { Attachments, type Attachment } from './Attachments'

type Selection = Attachment & { digest?: string }

export function useFiles(locked: boolean, initial: FileRecord[] = []) {
  const [files, setFiles] = useState<Selection[]>(initial)
  const [reading, setReading] = useState(false)
  const [error, setError] = useState('')
  const active = useRef(false)
  const selecting = useRef(false)
  useEffect(() => {
    active.current = true
    return () => {
      active.current = false
    }
  }, [])
  const busy = locked || reading
  async function add(file: File) {
    if (busy || selecting.current) return
    if (!file.size || file.size > 20 * 1024 ** 2) return setError('文件为空或超过 20 MB 限制')
    if (files.length >= 10) return setError('最多选择 10 份附件')
    if (
      !(file.type === 'text/plain' && /\.txt$/i.test(file.name)) &&
      !(mockEnabled && ['image/png', 'image/jpeg', 'application/pdf'].includes(file.type))
    )
      return setError('文件类型不支持，请重新选择')
    selecting.current = true
    setReading(true)
    setError('')
    try {
      const digest = await fingerprint(await file.arrayBuffer())
      if (files.some((f) => f.name === file.name && f.digest === digest))
        return setError('已选择同名且内容相同的文件，无需重复添加')
      const { name, type, size } = file
      setFiles((list) => [...list, { id: crypto.randomUUID(), name, type, size, local: file, digest }])
    } catch {
      setError('无法读取文件，请重新选择')
    } finally {
      selecting.current = false
      setReading(false)
    }
  }
  function remove(id: string) {
    setError('')
    setFiles((list) => list.filter((item) => item.id !== id))
  }
  // Run inside the form's command lock. Reuse successful uploads only on this
  // form, including when a later file or the business command fails.
  async function fileIds() {
    const { token, accessRevision } = useSession.getState()
    function checkSession() {
      const current = useSession.getState()
      if (!active.current || token !== current.token || accessRevision !== current.accessRevision)
        throw new ApiError(401, 'SESSION_CHANGED', '表单或会话已切换')
    }
    const ids: string[] = []
    checkSession()
    for (const item of files) {
      if (!item.local || item.stagedId) {
        ids.push(item.stagedId ?? item.id)
        continue
      }
      try {
        const { id } = await fileService.upload({ file: item.local })
        checkSession()
        setFiles((list) =>
          list.map((f) => (f.id === item.id ? { ...f, stagedId: id, failure: undefined } : f)),
        )
        ids.push(id)
      } catch (cause) {
        checkSession()
        const reason = cause instanceof ApiError ? cause.message : '未收到服务器确认'
        const next =
          cause instanceof ApiError && cause.status === 422
            ? '请移除这份文件，修正后重新选择。'
            : '请检查连接或按提示处理后在本页重试。'
        setFiles((list) =>
          list.map((f) => (f.id === item.id ? { ...f, failure: reason + '。' + next } : f)),
        )
        throw cause
      }
    }
    return ids
  }
  const control = (
    <div className="w-full">
      <Upload
        showUploadList={false}
        fileList={[]}
        accept={mockEnabled ? '.pdf,.png,.jpg,.jpeg,.txt' : '.txt'}
        disabled={busy}
        beforeUpload={(f) => {
          void add(f)
          return false
        }}
      >
        <Button icon={<IconUpload />} loading={reading} disabled={busy}>
          选择文件
        </Button>
      </Upload>
      <div className="small soft">
        {mockEnabled ? '支持 PDF、JPG、PNG、TXT' : '仅接受虚构 UTF-8 TXT 资料'}，点击文件名预览。
        {files.some((f) => f.stagedId)
          ? '已有附件上传到服务器。保留已暂存件，在原表单重试会复用成功件，仅上传其余文件。移除只取消本次选择，刷新后需重选。'
          : '新选文件在保存或提交时上传，离开本页后需重新选择。'}
      </div>
      {error && <div className="danger">{error}</div>}
      <Attachments files={files} remove={busy ? undefined : remove} />
    </div>
  )
  return { files, fileIds, busy, add, control }
}
