import { Link } from 'react-router-dom'
import type { ReactNode } from 'react'
import { Tag } from '@arco-design/web-react'
import type { ReportSource } from '@/contracts/clinical'
import { evidenceSegments } from '@/utils/evidence'
import { label } from '@/utils/labels'

type References = Parameters<typeof evidenceSegments>[1]

export function EvidenceLink({ id, children }: { id: string; children: ReactNode }) {
  const anchor = 'evidence-' + id
  return (
    <a
      href={'#' + anchor}
      onClick={(event) => {
        const mark = document.getElementById(anchor)?.closest('mark')
        if (!mark) return
        event.preventDefault()
        mark.scrollIntoView({ block: mark.offsetHeight > window.innerHeight / 2 ? 'start' : 'center' })
        mark.focus({ preventScroll: true })
      }}
    >
      {children}
    </a>
  )
}

export function Highlight({ content, refs }: { content: string; refs: References }) {
  return (
    <p className="pre evidence-text">
      {evidenceSegments(content, refs).map((part) =>
        part.marked ? (
          <mark key={part.offset} tabIndex={-1}>
            {part.starts.map((id) => (
              <span key={id} id={'evidence-' + id} />
            ))}
            {part.text}
          </mark>
        ) : (
          part.text
        ),
      )}
    </p>
  )
}

export function SourceText({
  source,
  title,
  refs = [],
}: {
  source: ReportSource
  title: string
  refs?: References
}) {
  const changed = source.currentVersion !== source.version
  const stale = changed || source.status === 'STALE'
  return (
    <article className={'note-box' + (stale ? ' warning' : '')}>
      <div className="between wrap">
        <b>{title}</b>
        {stale && <Tag color="orange">{changed ? '已更正至 V' + source.currentVersion : '原件已失效'}</Tag>}
      </div>
      <p className="small">
        <Link to={'/doctor/reports/' + source.reportId + '?versionId=' + source.id}>
          {source.code} · {label(source.kind)} · V{source.version}
        </Link>
        {'　'}
        {source.examDate}
      </p>
      <Highlight content={source.content} refs={refs} />
      {stale && <p>这是当时引用的原文。请打开报告核对最新依据。</p>}
    </article>
  )
}
