import { Card, Tag } from '@arco-design/web-react'
import { Link } from 'react-router-dom'
import { mockEnabled } from '@/app/config'
import type { ReportDetail } from '@/contracts/audit'
import { useMe } from '@/stores/session'
import { label, reportProgress } from '@/utils/labels'
import { RoundLink } from './FollowupEvidence'

export function ReportReview({ report: d }: { report: ReportDetail }) {
  const me = useMe()
  const review = d.scheduleReview
  if (!review || review.versionId !== d.current.id) return null
  return (
    <Card title="逐项核对原文" extra={<Tag>V{d.current.version}</Tag>} className="report-review">
      {review.state !== 'CHECKED' && (
        <div role="status">
          <b>{reportProgress[review.state]}</b>
          {review.state === 'CHECKING' && '，请稍后核实台账和任务。'}
        </div>
      )}
      {review.facts.length > 0 && (
        <>
          <b>
            {mockEnabled ? '演示' : 'AI'} 候选 · {review.facts.length} 项
          </b>
          {review.facts.map((fact, i) => (
            <article className="candidate-row" key={i}>
              <b>{[fact.target, fact.exam].filter(Boolean).join(' · ') || fact.value}</b>
              <p>
                {[
                  fact.action && label(fact.action),
                  fact.timingRaw,
                  fact.precision && label(fact.precision),
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </p>
              {!!fact.qualifiers?.length && <p>限定条件　{fact.qualifiers.join('、')}</p>}
              {fact.scope && <p className="small muted">范围　{fact.scope}</p>}
              <div className="actions small">
                {review.evidence
                  .filter((e) => fact.evidenceIds.includes(e.id))
                  .map((e, index) =>
                    e.documentVersionId === d.current.id || e.documentVersionId === d.parentSource?.id ? (
                      <a
                        key={e.id}
                        href={'#evidence-' + e.id}
                        onClick={(event) => {
                          const mark = document.getElementById('evidence-' + e.id)?.parentElement
                          if (mark) {
                            event.preventDefault()
                            mark.scrollIntoView({ block: 'center' })
                            mark.focus({ preventScroll: true })
                          }
                        }}
                      >
                        {e.documentVersionId === d.current.id ? '定位原句' : '定位原件引文'}
                        {index ? index + 1 : ''}
                      </a>
                    ) : (
                      <Link
                        key={e.id}
                        to={'/doctor/reports/' + e.documentId + '?versionId=' + e.documentVersionId}
                      >
                        查看引文 · V{e.documentVersion}
                      </Link>
                    ),
                  )}
              </div>
            </article>
          ))}
        </>
      )}
      <p className="note-box warning small mt">
        逐项核对部位、条件和时间范围，区分历史安排与本次建议。
        {review.facts.length
          ? '高亮仅表示引用位置，已有候选仍可能漏项。'
          : '请根据签署原文判断是否需要随访。'}
      </p>
      {me.permissions.includes('patient.read') && (
        <p className="mt">
          <Link to={'/doctor/patients/' + d.patientId + '?tab=audit'}>查看核查事项</Link>
        </p>
      )}
    </Card>
  )
}

export function ReportRounds({ report: d }: { report: ReportDetail }) {
  const me = useMe()
  const rounds = d.sourceRounds
  if (!rounds || (!rounds.length && !['ORIGINAL', 'CONSULT'].includes(d.kind))) return null
  return (
    <Card
      title="本版关联的随访"
      extra={
        me.permissions.includes('patient.read') && (
          <Link to={'/doctor/patients/' + d.patientId + '?tab=plans'}>全部计划</Link>
        )
      }
    >
      {rounds.map((row) => (
        <RoundLink key={row.id} row={row} source={row.currentSource ? 'current' : 'historical'} />
      ))}
      {!rounds.length && <p>未见直接引用本版报告的计划。</p>}
      <p className="muted small mt">
        仅列直接引用。请逐个目标核对其他计划、任务和台账，不能据此判断是否漏登。
      </p>
    </Card>
  )
}
