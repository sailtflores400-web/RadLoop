import { Card, Tag } from '@arco-design/web-react'
import { Link } from 'react-router-dom'
import type { Plan, RoundDetail, RoundSummary } from '@/contracts/clinical'
import { fmt, periodText } from '@/utils/period'
import { label } from '@/utils/labels'
import { SourceText } from './EvidenceText'

function step(r: RoundSummary) {
  if (r.resultUnderReview) return '结论待复核'
  if (r.status === 'CANCELLED') return '本轮已取消'
  if (r.planStatus === 'PENDING_REVIEW') return '计划草稿'
  if (r.taskStatus === 'PENDING_REVIEW') return '待医生审核'
  return r.taskStatus ? label(r.taskStatus) : '计划已确认 · 未登记任务'
}

export function RoundLink({
  row,
  active,
  historical,
}: {
  row: RoundSummary
  active?: boolean
  historical?: boolean
}) {
  return (
    <div className={'round-summary' + (active ? ' active' : '')}>
      <div className="between wrap">
        {active ? (
          <b>第 {row.sequence} 轮 · 当前查看</b>
        ) : (
          <Link to={'/doctor/followups/' + row.id}>
            {active === undefined && row.label + ' · '}第 {row.sequence} 轮
          </Link>
        )}
        <Tag color={row.resultUnderReview ? 'orange' : active ? 'arcoblue' : undefined}>{step(row)}</Tag>
      </div>
      {active === undefined && (
        <div className="small muted">
          {row.identifier} · {historical ? '仅历史计划引用' : '本轮最新计划引用'}
        </div>
      )}
      <div>
        {periodText(row.period)} · {row.exam}
      </div>
      {(row.examinedAt || row.completedAt) && (
        <div className="small muted">
          {[
            row.examinedAt && '检查 ' + row.examinedAt,
            row.completedAt && '结案 ' + fmt(row.completedAt, 'YYYY-MM-DD'),
          ]
            .filter(Boolean)
            .join(' · ')}
        </div>
      )}
    </div>
  )
}

export function SameTarget({ r }: { r: RoundDetail }) {
  if (!r.targetRounds || r.targetRounds.length < 2) return null
  return (
    <Card title="同一目标的随访轮次">
      <p className="muted mb">
        {r.target.label} · {r.target.identifier}
      </p>
      {r.targetRounds.map((row) => (
        <RoundLink key={row.id} row={row} active={row.id === r.id} />
      ))}
    </Card>
  )
}

function changes(previous: Plan, current: Plan) {
  const rows = [
    ['时间', periodText(previous.period), periodText(current.period)],
    ['项目', previous.exam, current.exam],
    ['要求', previous.requirements, current.requirements],
  ]
  return rows.filter(([, before, after]) => before !== after)
}

export function PlanChanges({ r }: { r: RoundDetail }) {
  const prior = r.plans.find((p) => p.id === r.plan.previousId)
  if (!prior) return null
  const diff = changes(prior, r.plan)
  return (
    <div className="plan-changes">
      <b>较上一版计划</b>
      {diff.map(([field, before, after]) => (
        <div key={field} className="plan-diff">
          <span className="muted">{field}</span>
          <div>
            <span className="muted">{before}</span> → <b>{after}</b>
          </div>
        </div>
      ))}
      {!diff.length && <div>时间、项目和要求未变化</div>}
      {prior.sourceVersionId !== r.plan.sourceVersionId && <div>计划依据已变化，请核对下方原文。</div>}
      {r.plans.length > 2 && (
        <details className="mt">
          <summary>历史计划（{r.plans.length - 1}）</summary>
          {r.plans
            .filter((p) => p.id !== r.plan.id)
            .map((p) => (
              <p className="mt" key={p.id}>
                {fmt(p.createdAt)} · {label(p.status)}
                <br />
                {periodText(p.period)} · {p.exam} · {p.requirements}
              </p>
            ))}
        </details>
      )}
    </div>
  )
}

export function RoundSources({ r }: { r: RoundDetail }) {
  if (!r.sources?.length) return null
  return (
    <Card title="计划依据与对照原件">
      {r.sources.map((source) => (
        <SourceText
          key={source.id}
          source={source}
          title={
            source.id === r.plan.sourceVersionId
              ? '本版计划依据'
              : source.id === r.comparisonVersionId
                ? '指定对照原件'
                : '历史计划依据'
          }
        />
      ))}
    </Card>
  )
}

export function ReviewCitations({ r }: { r: RoundDetail }) {
  const verification = r.verification
  if (!verification?.citations.length) return null
  return (
    <div className="mt">
      <b>{verification.current ? '本次核实原句' : '当时核实的原句'}</b>
      {verification.citations.map((c, i) => (
        <p className="pre" key={i}>
          <Link to={'/doctor/reports/' + c.documentId + '?versionId=' + c.versionId}>
            {c.code} · V{c.version}
          </Link>
          {c.currentVersion !== c.version && '（已更正）'}
          {'　'}
          {c.quote}
        </p>
      ))}
    </div>
  )
}
