import { Alert, Card } from '@arco-design/web-react'
import type { Feedback, RoundDetail } from '@/contracts/clinical'
import { feedbackService } from '@/services'
import { useMe } from '@/stores/session'
import { Command, commentField } from '@/components/forms/Command'
import { fmt } from '@/utils/period'
import { currentMaterials } from '@/utils/materials'

const scopes = {
  EXAM: '医院或检查日期有误',
  REPORT: '报告或附件传错',
  TARGET: '本轮目标或评价有误',
  TASK: '关联了其他任务',
}

export function disputeOptions(r: RoundDetail) {
  const reports = r.reports.filter((d) => d.status !== 'STALE')
  return [
    ...(r.examinedAt ? [{ value: 'EXAM', label: scopes.EXAM }] : []),
    ...reports.map((d) => ({
      value: d.current.id,
      label: scopes.REPORT + ' · ' + d.code + ' V' + d.current.version,
    })),
    { value: 'TASK', label: scopes.TASK },
    { value: 'DUPLICATE', label: '可能重复登记' },
    { value: 'TARGET', label: scopes.TARGET },
    { value: 'UNKNOWN', label: '材料有误，暂不能确定版本（请核实本任务）' },
  ]
}

export function disputeFields(issue: string): Pick<Feedback, 'dispute' | 'reportVersionId'> {
  if (issue === 'DUPLICATE' || issue === 'UNKNOWN') return { dispute: 'TASK' }
  if (issue === 'EXAM' || issue === 'TASK' || issue === 'TARGET') return { dispute: issue }
  return { dispute: 'REPORT', reportVersionId: issue }
}

export function disputeLabel(f: Feedback) {
  if (!f.dispute) return '普通留言'
  return (
    { EXAM: '检查登记', REPORT: '具体报告版本', TASK: '任务关联', TARGET: '目标评价' }[f.dispute] +
    (f.reportLabel ? ' · ' + f.reportLabel : '')
  )
}

export function ResolveFeedback({ f }: { f: Feedback }) {
  const me = useMe()
  if (f.status === 'RESOLVED' || (f.status === 'ESCALATED' && me.role !== 'DOCTOR')) return null
  if (f.dispute && !me.permissions.includes('report.medicalReview')) return null
  return (
    <Command
      label="确认已解决"
      fields={[commentField('核实结果与下一步（患者可见）')]}
      submit={(v) =>
        feedbackService.reply(f.id, { expectedVersion: f.version, content: v.comment, resolve: true })
      }
      success="处理结果已发送，反馈已解决"
    >
      <p>
        {f.origin} · {disputeLabel(f)}
      </p>
      <p className="pre">{f.content}</p>
      {f.dispute
        ? '请先核对原件与受影响的轮次。解决后会从相关轮次移除提示，已暂停的结论仍需单独复核。'
        : '确认无需继续跟进后再解决。'}
    </Command>
  )
}

export function DisputedEvidence({ r }: { r: RoundDetail }) {
  if (!r.disputes?.length) return null
  return (
    <Card title="本轮依据待核实">
      <Alert type="warning" content="请先核实以下差异。普通回复不会解决争议，核清后仍需单独审核结论。" />
      {r.disputes.map((f) => (
        <article className="note-box mt" key={f.id}>
          <b>
            {f.taskId !== r.task?.id && '共用依据 · '}
            {disputeLabel(f)}
          </b>
          <p className="small soft">
            {fmt(f.createdAt)} · {f.origin ?? '任务 ' + f.taskId}
          </p>
          <p className="pre">{f.content}</p>
          {f.replies.map((x, i) => (
            <p key={i} className="pre">
              {x.author} · {x.internal ? '院内转交' : '公开答复'} · {x.content}
            </p>
          ))}
          <ResolveFeedback f={f} />
        </article>
      ))}
    </Card>
  )
}

export function SubmissionNote({ r }: { r: RoundDetail }) {
  const note = r.submission
  if (!note) return null
  const docs = currentMaterials(r.reports)
  const labels = note.versionIds.map((id) => {
    const d = docs.find((doc) => doc.current.id === id)
    return d ? d.code + ' V' + d.current.version : '历史版本 ' + id
  })
  return (
    <section className="note-box mb">
      <b>护士提交说明 · 院内</b>
      <p className="small soft">
        {note.author} · {fmt(note.at)} · {labels.join('、')}
      </p>
      <p className="pre">{note.comment}</p>
    </section>
  )
}
