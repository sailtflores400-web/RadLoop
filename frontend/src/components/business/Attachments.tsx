import { mockEnabled } from '@/app/config'
import { useEffect, useState } from 'react'
import { Button, Image, Modal, Upload } from '@arco-design/web-react'
import { IconAttachment, IconDelete, IconDownload, IconUpload } from '@arco-design/web-react/icon'
import { useMutation } from '@tanstack/react-query'
import { useData } from '@/hooks/data'
import { fileService } from '@/services'
import { Async } from '@/pages/exception/Exception'
import type { FileRecord } from '@/contracts/clinical'
import { normalizeError } from '@/api/errors'

function Preview({ file }: { file: FileRecord }) {
  const query = useData('attachment', () => fileService.download(file.id), file.id)
  const [url, setUrl] = useState('')
  const [text, setText] = useState('')
  useEffect(() => {
    if (!query.data) return
    const bytes = Uint8Array.from(atob(query.data.base64), (x) => x.charCodeAt(0))
    const objectUrl = URL.createObjectURL(new Blob([bytes], { type: file.type }))
    setUrl(objectUrl)
    if (file.type === 'text/plain') setText(new TextDecoder().decode(bytes))
    return () => URL.revokeObjectURL(objectUrl)
  }, [query.data, file.type])
  return (
    <Async query={query}>
      {() =>
        url && (
          <div className="stack">
            {file.type.startsWith('image/') ? (
              <Image src={url} alt={file.name} width="100%" />
            ) : file.type === 'application/pdf' ? (
              <iframe
                title="报告 PDF"
                src={url}
                style={{ width: '100%', height: '55vh', border: 'none' }}
              />
            ) : (
              <div className="pre note-box">{text}</div>
            )}
            <a href={url} download={file.name}>
              <IconDownload /> 下载原文件
            </a>
          </div>
        )
      }
    </Async>
  )
}
export function Attachments({ files, remove }: { files: FileRecord[]; remove?: (id: string) => void }) {
  const [activeId, setActive] = useState<string>()
  const active = files.find((item) => item.id === activeId)
  return (
    <>
      {files.map((f) => (
        <div key={f.id} className="between note-box">
          <button type="button" className="text-link clip" onClick={() => setActive(f.id)}>
            <IconAttachment /> {f.name}
          </button>
          <span className="row">
            <small>{Math.ceil(f.size / 1024)} KB</small>
            {remove && (
              <Button
                size="small"
                type="text"
                aria-label="移除文件"
                status="danger"
                icon={<IconDelete />}
                onClick={() => remove(f.id)}
              />
            )}
          </span>
        </div>
      ))}
      {active && (
        <Modal
          visible
          title={active.name}
          style={{ width: 720 }}
          footer={null}
          onCancel={() => setActive(undefined)}
        >
          <Preview file={active} />
        </Modal>
      )}
    </>
  )
}
export function useFiles(initial: FileRecord[] = []) {
  const [files, setFiles] = useState(initial)
  const upload = useMutation({
    mutationFn: (file: File) => fileService.upload({ file }),
    onSuccess: (data) => setFiles((v) => [...v, data]),
  })
  const discard = useMutation({
    mutationFn: async (id: string) => {
      const file = files.find((f) => f.id === id)
      if (file && !initial.some((f) => f.id === id))
        await fileService.discard(id, { expectedVersion: file.version })
      return id
    },
    onSuccess: (id) => setFiles((list) => list.filter((x) => x.id !== id)),
  })
  const busy = upload.isPending || discard.isPending
  function add(file: File) {
    if (!busy) upload.mutate(file)
  }
  const control = (
    <div className="w-full">
      <Upload
        showUploadList={false}
        fileList={[]}
        accept={mockEnabled ? '.pdf,.png,.jpg,.jpeg,.txt' : '.txt'}
        disabled={busy}
        beforeUpload={(f) => {
          add(f)
          return false
        }}
      >
        <Button icon={<IconUpload />} loading={upload.isPending}>
          选择文件
        </Button>
      </Upload>
      <div className="small soft">
        {mockEnabled
          ? '支持 PDF、JPG、PNG、TXT，点击文件名预览'
          : '仅接受虚构 UTF-8 TXT 资料，点击文件名预览'}
      </div>
      {upload.error && <div className="danger">{normalizeError(upload.error).message}</div>}
      {discard.error && <div className="danger">{normalizeError(discard.error).message}</div>}
      <Attachments files={files} remove={busy ? undefined : (id) => discard.mutate(id)} />
    </div>
  )
  return { files, ids: files.map((f) => f.id), busy, add, control }
}
