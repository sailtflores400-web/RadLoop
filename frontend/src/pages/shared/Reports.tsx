import { Link, useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { mockEnabled } from '@/app/config'
import { reportPlanPath } from '@/router/navigation'
import { currentPlanSource } from '@/utils/evidence'
import { Alert, Card, Tag, Timeline } from '@arco-design/web-react'
import { useData, useList } from '@/hooks/data'
import { documentService, followupPlanService, followupTargetService, reportService } from '@/services'
import { useMe } from '@/stores/session'
import { col, DataTable, Info, PageTitle, Status } from '@/components/common/Views'
import { Async } from '@/pages/exception/Exception'
import { label, options } from '@/utils/labels'
import { fmt } from '@/utils/period'
import { Attachments } from '@/components/business/Attachments'
import { Command, commentField, reasonField } from '@/components/forms/Command'
import { MaterialActions, SubmitReview } from '@/components/business/NurseActions'
import { Highlight, SourceText } from '@/components/business/EvidenceText'
import { ReportReview, ReportRounds } from '@/components/business/ReportReview'
import type { ReportView } from '@/contracts/clinical'
import type { ReportDetail as ReportWithReview } from '@/contracts/audit'
import { reportTypes } from './Followups'

export function Reports({ patientId }: { patientId?: string }) {
  const list = useList('reports', reportService.list, { patientId })
  const me = useMe()
  return (
    <div className="stack">
      {!patientId && <PageTitle title="报告管理" sub="核对身份与材料完整性" />}
      <DataTable<ReportView>
        state={list}
        width={1000}
        filters={{
          placeholder: '患者、报告编号或医院',
          kinds: reportTypes,
          statuses: options('SUBMITTED', 'PENDING_CHECK', 'NEEDS_SUPPLEMENT', 'VERIFIED', 'STALE'),
          date: true,
        }}
        columns={[
          col(
            '报告编号',
            (r) => <Link to={'/' + me.role.toLowerCase() + '/reports/' + r.id}>{r.code}</Link>,
            100,
          ),
          col('患者', (r) => r.patient.name, 95),
          col('报告类型', (r) => label(r.kind), 116),
          col('检查项目', (r) => r.exam, 115),
          col('检查医院', (r) => r.hospital),
          col('检查日期', (r) => r.examDate, 125),
          col('材料状态', (r) => <Status value={r.status} />, 110),
          col(
            '操作',
            (r) => (
              <Link to={'/' + me.role.toLowerCase() + '/reports/' + r.id}>
                {me.permissions.includes('report.verifyMaterials') &&
                me.id === r.ownerId &&
                !r.shared &&
                ['SUBMITTED', 'PENDING_CHECK'].includes(r.status)
                  ? '核对材料'
                  : '查看报告'}
              </Link>
            ),
            105,
          ),
        ]}
      />
    </div>
  )
}
export function ReportDetail() {
  const { id = '' } = useParams()
  const doctor = useMe().role === 'DOCTOR'
  const query = useData(
    'report',
    () => reportService.getById(id, doctor ? { includeReview: '1' } : undefined),
    doctor ? [id, 'review'] : id,
  )
  return <Async query={query}>{(d) => <ReportPage report={d} />}</Async>
}
function ReportPage({ report: d }: { report: ReportWithReview }) {
  const me = useMe(),
    doctor = me.role === 'DOCTOR'
  const versions = useData('report-versions', () => documentService.getVersions(d.id), d.id)
  const query = useData(
    'round',
    () => followupPlanService.getById(d.roundId!),
    d.roundId,
    !!d.roundId && me.permissions.includes('followup.read'),
  )
  const r = query.data
  const targets = useData(
    'targets',
    () => followupTargetService.forPatient(d.patientId),
    d.patientId,
    doctor && me.permissions.includes('followup.read') && me.permissions.includes('report.medicalReview'),
  )
  const [params] = useSearchParams()
  const changed = doctor && params.has('versionId') && params.get('versionId') !== d.current.id
  const refs =
    doctor && !changed && d.scheduleReview?.versionId === d.current.id ? d.scheduleReview.evidence : []
  const linked =
    doctor && me.permissions.includes('followup.read')
      ? (targets.data?.items.filter((t) => d.current.targetIds.includes(t.id)) ?? [])
      : []
  const navigate = useNavigate()
  const { state } = useLocation()
  const back = !doctor
    ? '/nurse/reports'
    : state?.fromReportQueue
      ? () => navigate(-1)
      : '/doctor/patients/' + d.patientId + '?tab=reports'
  return (
    <div className="stack">
      <PageTitle title={d.code + ' · ' + label(d.kind)} back={back} sub={d.patient.name}>
        {!mockEnabled &&
          doctor &&
          me.permissions.includes('followup.plan') &&
          currentPlanSource(d) &&
          !changed && <Link to={reportPlanPath(d.id, d.current.id)}>人工制定计划</Link>}
        {doctor && !changed && d.status !== 'STALE' && me.permissions.includes('report.medicalReview') && (
          <Command
            label="更正报告"
            fields={[
              { ...commentField('更正后的完整报告', 'content', d.current.content), max: 5000 },
              reasonField('更正原因'),
              {
                key: 'affected',
                label: '受影响的目标（可多选）',
                options:
                  targets.data?.items.map((t) => ({
                    value: t.id,
                    label: t.label + ' · ' + t.identifier,
                  })) ?? [],
                multiple: true,
                optional: true,
              },
            ]}
            submit={(v, selections) =>
              documentService.correct(d.id, {
                expectedVersion: d.version,
                content: v.content,
                reason: v.reason,
                targetIds: selections.affected ?? [],
              })
            }
          >
            <p>
              更正 {d.code} · V{d.current.version} 的正文。检查登记和任务关联不变，原附件保留在原版。
            </p>
            保留原文与历史版本。请标明受影响的目标，即使原句仍保留。未指定范围时，引用该版本的结案结果均暂停公开，等待医生复核。
          </Command>
        )}
        {r && <Link to={(doctor ? '/doctor/followups/' : '/nurse/tasks/') + r.id}>查看随访任务</Link>}
      </PageTitle>
      {changed && (
        <Alert
          type="warning"
          content={
            <>
              报告已更正，当前显示最新原文。请重新核实，旧版结果不适用。{' '}
              <Link replace to={'/doctor/reports/' + d.id}>
                核对最新版本
              </Link>
            </>
          }
        />
      )}
      <div className="section-grid wide-left">
        <div className="stack">
          <Card title="报告预览" extra={<Tag>V{d.current.version}</Tag>}>
            <div className="report-paper">
              <h2 className="center">{d.hospital}</h2>
              <p className="center muted">
                {d.exam} · {label(d.kind)}
              </p>
              <div className="paper-line" />
              <Info
                columns={2}
                items={[
                  ['患者姓名', d.patient.name],
                  ['档案编号', d.patient.number],
                  ['性别', d.patient.sex],
                  ['年龄', d.patient.age + ' 岁'],
                  ['检查项目', d.exam],
                  ['检查日期', d.examDate],
                ]}
              />
              <div className="paper-line" />
              <Highlight
                content={d.current.content}
                refs={refs.filter((e) => e.documentVersionId === d.current.id)}
              />
              <div className="paper-line" />
              <div className="between muted small">
                <span>签发　{fmt(d.current.signedAt)}</span>
                <span>接收　{fmt(d.current.receivedAt)}</span>
              </div>
            </div>
            {linked.length > 0 && !d.roundId && (
              <div className="note-box signed-targets">
                <b>本版报告关联目标</b>
                {linked.map((t) => (
                  <p key={t.id}>
                    {t.label}　<span className="small muted">{t.identifier}</span>
                  </p>
                ))}
              </div>
            )}
            <Attachments files={d.files} />
          </Card>
          {doctor && d.parentSource && (
            <Card title={d.kind === 'CONSULT' ? '会诊引用的原件' : '补充件对应原件'}>
              <SourceText
                source={d.parentSource}
                title="直接引用版本"
                refs={refs.filter((e) => e.documentVersionId === d.parentSource?.id)}
              />
            </Card>
          )}
        </div>
        <div className="stack">
          {doctor && !changed && (
            <>
              <ReportReview report={d} />
              <ReportRounds report={d} />
            </>
          )}
          <Card title="材料信息" extra={<Status value={d.status} />}>
            <Info
              items={[
                ['材料来源', label(d.source)],
                ['档案匹配', d.patient.name + ' · ' + d.patient.number],
                ...(d.target && (d.roundId || !linked.length)
                  ? ([
                      ['目标标识', d.target.identifier],
                      ['复查对象', d.target.label],
                    ] as [string, string][])
                  : []),
                ...(d.taskId ? [['关联任务', d.taskId] as [string, string]] : []),
                ...(d.checkNote ? [['材料说明', d.checkNote] as [string, string]] : []),
                ...(d.supplementsVersionId && !d.parentSource
                  ? [['补充原件', d.supplementsVersionId] as [string, string]]
                  : []),
              ]}
            />
            {r && (
              <>
                <MaterialActions d={d} active={r.task?.status === 'IN_PROGRESS'} />
                <div className="mt">
                  <SubmitReview r={r} />
                </div>
              </>
            )}
          </Card>
          <Card title="历史版本">
            <Async query={versions}>
              {(rows) => (
                <Timeline>
                  {rows.map((v) => (
                    <Timeline.Item key={v.id} label={fmt(v.receivedAt)}>
                      <b>V{v.version}</b>
                      <p className="pre">{v.content}</p>
                    </Timeline.Item>
                  ))}
                </Timeline>
              )}
            </Async>
          </Card>
        </div>
      </div>
    </div>
  )
}
