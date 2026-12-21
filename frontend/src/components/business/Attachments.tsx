import { useEffect, useMemo, useState } from 'react'
import { Button, Image, Modal } from '@arco-design/web-react'
import { IconAttachment, IconDelete, IconDownload } from '@arco-design/web-react/icon'
import { useData } from '@/hooks/data'
import { fileService } from '@/services'
import { Async } from '@/pages/exception/Exception'
import type { FileRecord } from '@/contracts/clinical'

export type Attachment = Pick<FileRecord, 'id' | 'name' | 'size' | 'type'> & {
  local?: File
  stagedId?: string
  failure?: string
}

function Preview({ file }: { file: Attachment }) {
  if (file.local) return <FileContents blob={file.local} name={file.name} />
  return <RemotePreview file={file} />
}

function RemotePreview({ file }: { file: Attachment }) {
  const query = useData('attachment', () => fileService.download(file.id), file.id)
  const blob = useMemo(() => {
    if (!query.data) return
    const bytes = Uint8Array.from(atob(query.data.base64), (x) => x.charCodeAt(0))
    return new Blob([bytes], { type: file.type })
  }, [query.data, file.type])
  return <Async query={query}>{() => blob && <FileContents blob={blob} name={file.name} />}</Async>
}

function FileContents({ blob, name }: { blob: Blob; name: string }) {
  const [url, setUrl] = useState('')
  const [text, setText] = useState('')
  useEffect(() => {
    const objectUrl = URL.createObjectURL(blob)
    setUrl(objectUrl)
    let active = true
    if (blob.type === 'text/plain') {
      void blob.text().then(
        (value) => active && setText(value),
        () => active && setText('无法读取文件，请重新选择。'),
      )
    }
    return () => {
      active = false
      URL.revokeObjectURL(objectUrl)
    }
  }, [blob])
  return url ? (
    <div className="stack">
      {blob.type.startsWith('image/') ? (
        <Image src={url} alt={name} width="100%" />
      ) : blob.type === 'application/pdf' ? (
        <iframe title="报告 PDF" src={url} style={{ width: '100%', height: '55vh', border: 'none' }} />
      ) : (
        <div className="pre note-box">{text}</div>
      )}
      <a href={url} download={name}>
        <IconDownload /> 下载原文件
      </a>
    </div>
  ) : null
}
export function Attachments({ files, remove }: { files: Attachment[]; remove?: (id: string) => void }) {
  const [activeId, setActive] = useState<string>()
  const active = files.find((item) => item.id === activeId)
  return (
    <>
      {files.map((f) => (
        <div key={f.id} className="note-box">
          <div className="between">
            <button type="button" className="text-link clip" onClick={() => setActive(f.id)}>
              <IconAttachment /> {f.name}
            </button>
            <span className="row">
              <small style={{ whiteSpace: 'nowrap' }}>
                {f.local && (f.stagedId ? '已暂存 · ' : f.failure ? '上传失败 · ' : '尚未尝试 · ')}
                {Math.ceil(f.size / 1024)} KB
              </small>
              {remove && (
                <Button
                  size="small"
                  type="text"
                  aria-label="移除文件"
                  title="仅从本次选择中移除"
                  status="danger"
                  icon={<IconDelete />}
                  onClick={() => remove(f.id)}
                />
              )}
            </span>
          </div>
          {f.failure && (
            <p className="small danger" role="alert">
              {f.failure}
            </p>
          )}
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
