import { evidenceSegments } from '@/utils/evidence'
import { useState } from 'react'
import { Link, useParams, useSearchParams } from 'react-router-dom'
import { Alert, Button, Card, DatePicker, Select, Tabs, Tag } from '@arco-design/web-react'
import { IconScan } from '@arco-design/web-react/icon'
import { auditService, reviewService, arrangementService } from '@/services'
import { usePatientOptions } from '@/hooks/patients'
import { useAction, useData, useList } from '@/hooks/data'
import { useMe } from '@/stores/session'
import { Async } from '@/pages/exception/Exception'
import { PageTitle, col, Status, DataTable, Info, Ellipsis } from '@/components/common/Views'
import { Metrics } from '@/components/business/Overview'
import { JobProgress, JobQueue, ReportJobs } from '@/components/business/JobQueue'
import { Amend, NextReview, Register, Supplement } from '@/components/business/DoctorActions'
import { Command, commentField, reasonField } from '@/components/forms/Command'
import { findingOptions, options, label } from '@/utils/labels'
import { fmt, periodText } from '@/utils/period'
import type { FindingView, JobInput, EvidenceReference, FindingDetail } from '@/contracts/audit'
import { mockEnabled } from '@/app/config'

export function Findings({ patientId }: { patientId?: string }) {
  const state = useList(
    'findings',
    auditService.listFindings,
    { patientId, status: 'PENDING_REVIEW' },
    true,
  )
  return (
    <DataTable<FindingView>
      state={state}
      width={985}
      filters={{
        placeholder: '搜索患者、档案或证据',
        statuses: options('PENDING_REVIEW', 'CONFIRMED', 'DISMISSED', 'RESOLVED', 'STALE'),
      }}
      columns={[
        col('患者', (r) => <Link to={'/doctor/audit/' + r.id}>{r.patient.name}</Link>, 104),
        col('问题类型', (r) => <Status value={r.kind} />, 146),
        col('证据摘要', (r) => <Ellipsis text={r.summary} width={340} />),
        col('产生时间', (r) => fmt(r.createdAt), 168),
        col(
          '状态',
          (r) => <Status value={r.status}>{r.status === 'PENDING_REVIEW' ? '待核实' : null}</Status>,
          105,
        ),
        col(
          '操作',
          (r) => (
            <Link to={'/doctor/audit/' + r.id}>
              {r.status === 'PENDING_REVIEW' ? '核查详情' : '查看详情'}
            </Link>
          ),
          104,
        ),
      ]}
    >
      <Tabs
        activeTab={state.params.kind || 'ALL'}
        onChange={(key) => state.filter({ kind: key === 'ALL' ? undefined : key })}
      >
        <Tabs.TabPane key="ALL" title="全部事项" />
        {findingOptions.map((opt) => (
          <Tabs.TabPane key={opt.value} title={opt.label} />
        ))}
      </Tabs>
    </DataTable>
  )
}

export function Audit() {
  const [params] = useSearchParams()
  const outcome = params.get('reportResult')
  if (!mockEnabled && (outcome === 'EMPTY' || outcome === 'FAILED')) {
    return (
      <div className="stack">
        <PageTitle title="AI 智能核查中心" sub="推理任务队列" />
        <ReportJobs key={outcome} outcome={outcome} />
      </div>
    )
  }
  return <AuditCenter />
}

function AuditCenter() {
  const me = useMe(),
    [params, setParams] = useSearchParams()
  const [patient, setPatient] = useState(params.get('patientId') ?? '')
  const [scope, setScope] = useState<JobInput['scope']>(patient ? 'PATIENT' : 'ALL')
  const [date, setDate] = useState<string[]>([])
  const overview = useData('audit-overview', () => auditService.getOverview())
  const people = usePatientOptions(patient, scope === 'PATIENT')
  const action = useAction()
  const jobId = params.get('job')
  const [submitted, setSubmitted] = useState<string[]>([])
  function openJob(id: string, resetScope = false) {
    const next = new URLSearchParams(params)
    next.set('job', id)
    next.delete('start')
    if (resetScope) {
      if (scope === 'PATIENT') next.set('patientId', patient)
      else next.delete('patientId')
    }
    setParams(next, { replace: true })
  }
  function start() {
    void action.run(
      () =>
        auditService.createJob({
          scope,
          patientId: scope === 'PATIENT' ? patient : undefined,
          from: date?.[0],
          to: date?.[1],
        }),
      '核查任务已提交',
      (res) => {
        setSubmitted(res.jobIds ?? [])
        openJob(res.jobId, true)
      },
    )
  }
  return (
    <div className="stack">
      <PageTitle
        title="AI 智能核查中心"
        sub={mockEnabled ? '模拟推理 · 医生复核后生效' : '医生复核后生效'}
      />
      <Card>
        <div className="audit-form">
          <div className="audit-field">
            <span id="audit-scope-label">核查范围</span>
            <Select
              aria-labelledby="audit-scope-label"
              style={{ width: 175 }}
              value={scope}
              options={[
                ...options('ALL'),
                { value: 'ORIGINAL', label: '原始报告与会诊' },
                { value: 'RECHECK', label: '复查与补充报告' },
                ...(me.permissions.includes('patient.read')
                  ? [{ value: 'PATIENT', label: '指定患者' }]
                  : []),
              ]}
              onChange={setScope}
            />
          </div>
          {scope === 'PATIENT' && (
            <Select
              style={{ width: 196 }}
              {...people.props}
              aria-label="选择患者"
              placeholder="选择患者"
              value={patient || undefined}
              onChange={setPatient}
            />
          )}
          <div className="audit-field">
            <span id="audit-dates-label">检查时间</span>
            <DatePicker.RangePicker
              aria-labelledby="audit-dates-label"
              allowClear
              value={date}
              onChange={(v) => setDate(v ?? [])}
            />
          </div>
          {me.permissions.includes('audit.create') && (
            <Button
              icon={<IconScan />}
              type="primary"
              onClick={start}
              loading={action.busy}
              disabled={!overview.data?.enabled || (scope === 'PATIENT' && !patient)}
            >
              开始核查
            </Button>
          )}
        </div>
        {params.has('start') && (
          <p className="small soft mt">确认范围后点击“开始核查”。包括独立签发的报告与同轮次关联证据。</p>
        )}
        {overview.data && !overview.data.enabled && (
          <Alert type="warning" className="mt" content="智能核查已关闭，可继续人工登记和审核。" />
        )}
      </Card>
      {submitted.length > 1 && (
        <Card title={'本次范围内有 ' + submitted.length + ' 个核查任务'}>
          <p>相同输入会沿用原任务。选择下方编号查看每项实际进度。</p>
          <div className="actions wrap">
            {submitted.map((id) => (
              <Button
                key={id}
                size="mini"
                type={id === jobId ? 'primary' : 'secondary'}
                onClick={() => openJob(id)}
              >
                {id.slice(0, 8)}
              </Button>
            ))}
          </div>
        </Card>
      )}
      {jobId && <JobProgress id={jobId} />}
      <Async query={overview}>
        {(d) => (
          <Metrics
            ai
            items={(mockEnabled
              ? ['负责患者', '待核查文档', '待核实异常', '失败或数据缺失']
              : ['负责患者', '排队或执行中', '待审核事项', '资料待核实', '技术失败']
            ).map((label, i) => ({
              label,
              value: [d.patients, d.pendingDocs, d.pendingFindings, d.gaps, d.failures ?? 0][i],
              unit: '',
              route: '',
            }))}
          />
        )}
      </Async>
      <Findings key={params.get('patientId') ?? 'all'} patientId={params.get('patientId') ?? undefined} />
      <JobQueue onJob={openJob} enabled={!!overview.data?.enabled} />
    </div>
  )
}
function Highlight({ content, refs }: { content: string; refs: EvidenceReference[] }) {
  return (
    <p className="pre">
      {evidenceSegments(content, refs).map((part) =>
        part.marked ? (
          <mark key={part.offset}>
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
function Disposition({ f }: { f: FindingDetail }) {
  const me = useMe(),
    r = f.round,
    pending = f.status === 'PENDING_REVIEW',
    allowed = me.permissions.includes('audit.review')
  if (!pending) return <Alert content={f.note || '本次核查已处置或证据已更正，不能再次确认。'} />
  if (f.correction && r) {
    return (
      <div className="actions">
        {allowed && me.permissions.includes('followup.complete') && (
          <Command
            label="复核更正及公开结论"
            type="primary"
            fields={[
              commentField('复核依据'),
              { ...commentField('复核后的公开结论', 'result', r.result), max: 5000 },
            ]}
            submit={(v) =>
              arrangementService.reviewCorrection(f.id, {
                expectedVersion: f.version,
                roundVersion: r.version,
                versionIds: f.versionIds,
                comment: v.comment,
                result: v.result,
              })
            }
          >
            请逐一核对下方版本及原结案决定。保留原决定和已完成任务，全部更正复核后再显示结论。
          </Command>
        )}
        <Link to={'/doctor/followups/' + r.id}>原轮次及决定</Link>
      </div>
    )
  }
  return (
    <div className="actions">
      {f.kind === 'DATA_GAP' &&
        (!r || f.reports.some((d) => d.kind === 'ORIGINAL' || d.kind === 'CONSULT')) &&
        me.permissions.includes('patient.read') && (
          <Link to={'/doctor/patients/' + f.patientId}>核对档案与台账</Link>
        )}
      {allowed && (
        <Command
          label="驳回"
          status="danger"
          fields={[reasonField('驳回依据')]}
          submit={(v) =>
            auditService.dismissFinding(f.id, { expectedVersion: f.version, reason: v.reason })
          }
        />
      )}
      {allowed &&
        (f.kind === 'MISSING' || (!mockEnabled && f.kind === 'DATA_GAP' && !r)) &&
        (!r ? (
          me.permissions.includes('followup.plan') && (
            <Link to={'/doctor/followups/new?findingId=' + f.id}>制定随访计划</Link>
          )
        ) : (
          <Register round={r} finding={f} />
        ))}
      {allowed && f.kind === 'INSUFFICIENT' && r && <Supplement r={r} f={f} reports={f.reports} />}
      {f.kind === 'PLAN_CHANGE' && r && <Amend r={r} />}
      {allowed && ['PLAN_CHANGE', 'DATA_GAP'].includes(f.kind) && (
        <Command
          type="primary"
          label="仅记录核实意见"
          success="已记录院内意见，核查移出待办。未变更计划、登记任务或发布安排。"
          fields={[commentField('人工核实结论')]}
          submit={(v) =>
            reviewService.confirmRecommendation(f.id, { expectedVersion: f.version, comment: v.comment })
          }
        >
          本项将移出待办，不会登记任务或向患者发布。
          {r ? '调整时间请用“变更计划”。' : '如需据此建计划，请返回并选择“制定随访计划”。'}
        </Command>
      )}
      {r && <Link to={'/doctor/followups/' + r.id}>查看随访轮次</Link>}
    </div>
  )
}
function ledgerText(f: FindingDetail) {
  if (f.coverage) return '已覆盖建议时段'
  if (!f.targetId) return '先核实目标，再核对台账'
  if (!f.ledgerInfo) return '尚未核实覆盖范围'
  if (f.ledger === 'AVAILABLE') return '来源可用，尚不能确认覆盖建议时段'
  return label(f.ledger)
}
export function FindingPage() {
  const { id = '' } = useParams()
  const query = useData('finding', () => auditService.getFindingById(id), id)
  return (
    <Async query={query}>
      {(f) => {
        const r = f.round
        return (
          <div className="stack">
            <PageTitle
              title="核查详情"
              sub={f.patient.name + '　/　' + f.patient.number}
              back="/doctor/audit"
            >
              <Status value={f.kind} />
              <Status value={f.status} />
            </PageTitle>
            {f.status === 'STALE' && (
              <Alert type="warning" content="证据版本已变化。下面内容仅供历史追溯。" />
            )}
            <div className="section-grid evidence-grid">
              <div className="stack">
                <Card
                  title="原始文档与引用证据"
                  extra={<span className="small soft">{f.reports.length} 份文档</span>}
                >
                  {f.reports
                    .slice()
                    .sort((a, b) => a.examDate.localeCompare(b.examDate))
                    .map((d) => (
                      <article key={d.current.id} className="evidence-doc">
                        <div className="between wrap">
                          <h3>
                            {d.code}　{label(d.kind)}
                          </h3>
                          <Tag>版本 V{d.current.version}</Tag>
                        </div>
                        <div className="small soft">
                          检查 {d.examDate}　·　签发 {fmt(d.current.signedAt)}　·　接收{' '}
                          {fmt(d.current.receivedAt)}
                        </div>
                        <Highlight
                          content={d.current.content}
                          refs={f.evidence.filter((e) => e.documentVersionId === d.current.id)}
                        />
                        <div className="between">
                          <span className="small soft">{d.hospital}</span>
                          <Link to={'/doctor/reports/' + d.id}>查看报告</Link>
                        </div>
                      </article>
                    ))}
                </Card>
              </div>
              <div className="stack">
                <Card title="核查结论" extra={<Tag color="purple">辅助核查</Tag>}>
                  <div className="note-box warning">
                    <b>{f.summary}</b>
                    <p>{f.action}</p>
                  </div>
                  <div className="mt">
                    <Info
                      items={[
                        [
                          '目标依据',
                          <span>
                            <Status value={f.assessment.match} /> {f.assessment.reason}
                          </span>,
                        ],
                        ...(f.extractions.length
                          ? [
                              [
                                'AI 提取',
                                f.extractions.some((x) => x.facts.length)
                                  ? '有候选，需核对原文'
                                  : '未提取到明确候选，请人工核实',
                              ] as [string, string],
                            ]
                          : []),
                        ...(f.reports.some((d) => d.kind === 'ORIGINAL' || d.kind === 'CONSULT') &&
                        !f.correction
                          ? [['执行台账', ledgerText(f)] as [string, string]]
                          : []),
                        ...(f.ledgerInfo
                          ? [
                              ['台账来源', f.ledgerInfo.source] as [string, string],
                              ['覆盖时间', f.ledgerInfo.start + ' 至 ' + f.ledgerInfo.end] as [
                                string,
                                string,
                              ],
                              [
                                '核实记录',
                                f.ledgerInfo.verifier + ' · ' + fmt(f.ledgerInfo.verifiedAt),
                              ] as [string, string],
                            ]
                          : []),
                      ]}
                    />
                  </div>
                </Card>
                <Card title="有效计划与执行情况">
                  {!!f.appointments?.length && (
                    <div className="note-box">
                      <b>核查时匹配的预约 · {f.appointments.length} 条</b>
                      <p>已有预约仍需核对任务登记情况。</p>
                      {f.appointments.map((a) => (
                        <p key={a.id}>
                          {a.date} {a.slot} · {a.hospital} · {a.exam}
                        </p>
                      ))}
                      {f.appointments.length > 1 && <p>请先核实预约归属。</p>}
                    </div>
                  )}
                  {r ? (
                    <Info
                      items={[
                        ['随访对象', r.target.label + ' · ' + r.target.identifier],
                        ['当前轮次', '第 ' + r.sequence + ' 轮'],
                        ['有效计划', periodText(r.plan.period)],
                        ['检查项目', r.plan.exam],
                        ['任务状态', r.task ? <Status value={r.task.status} /> : '未登记'],
                        [
                          '预约记录',
                          r.appointments
                            .filter((a) => a.status !== 'CANCELLED')
                            .map((a) => a.date + ' ' + a.slot)
                            .join('、') || '暂无预约',
                        ],
                      ]}
                    />
                  ) : (
                    <p className="muted">独立签发报告，暂未关联正式计划与轮次。</p>
                  )}
                </Card>
                <Card title="结构化候选事实">
                  {f.extractions.map((x) => (
                    <div className="note-box" key={x.versionId}>
                      {x.facts.map((fact, i) => (
                        <div key={i}>
                          {fact.evidenceIds.map((id, index) => (
                            <a className="mr" key={id} href={'#evidence-' + id}>
                              定位原句{index ? index + 1 : ''}
                            </a>
                          ))}{' '}
                          <span className="small soft">
                            {
                              {
                                SCHEDULE: '复查时间',
                                TARGET: '随访对象',
                                ASSESSMENT: '对象评价',
                                MATERIAL: '材料信息',
                              }[fact.kind]
                            }{' '}
                            {mockEnabled
                              ? '· 置信度 ' + Math.round((fact.confidence ?? 0) * 100) + '%'
                              : '· 待医生核实'}
                          </span>
                          {fact.target && (
                            <p>
                              <b>{[fact.target, fact.exam].join(' · ')}</b>
                            </p>
                          )}
                          <p>
                            {[fact.action, fact.assessment, fact.timingRaw, fact.precision]
                              .filter((v): v is string => !!v)
                              .map(label)
                              .join(' · ')}
                          </p>
                          {fact.scope && <p>范围 · {fact.scope}</p>}
                          {!!fact.qualifiers?.length && <p>限定 · {fact.qualifiers.join('、')}</p>}
                          <p className="pre">{fact.value}</p>
                        </div>
                      ))}
                      {x.warnings.map((w) => (
                        <p key={w} className="danger">
                          {w}
                        </p>
                      ))}
                    </div>
                  ))}
                  {f.changes.map((c, i) => (
                    <p key={c.sourceVersionId + i} className="mt">
                      {c.confirmed ? '正式会诊' : '讨论中'} · {periodText(c.proposed)}
                    </p>
                  ))}
                </Card>
                {f.recommendation && (
                  <Card title="下一轮建议">
                    <NextReview f={f} rec={f.recommendation} round={r} />
                  </Card>
                )}
              </div>
            </div>
            <div className="form-bar">
              <Disposition f={f} />
            </div>
          </div>
        )
      }}
    </Async>
  )
}
