import { mockEnabled } from '@/app/config'
import { arrangementService } from '@/services'
import { useEffect, useState } from 'react'
import { Alert, Button, Card, Form, Input, Select } from '@arco-design/web-react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import {
  auditService,
  caseSheetService,
  documentService,
  reportService,
  followupPlanService,
  followupTargetService,
} from '@/services'
import { useMe } from '@/stores/session'
import { usePatientOptions } from '@/hooks/patients'
import { useAction, useData } from '@/hooks/data'
import { periodText } from '@/utils/period'
import { currentPlanSource, findingSources, initialFindingSource } from '@/utils/evidence'
import { label } from '@/utils/labels'
import { Highlight } from '@/components/business/EvidenceText'
import { PeriodInput } from '@/components/forms/PeriodInput'
import { PageTitle } from '@/components/common/Views'
import { Async } from '@/pages/exception/Exception'
import type { CaseView, PlanInput, ReportView } from '@/contracts/clinical'
import type { FindingDetail } from '@/contracts/audit'
export function PlanForm() {
  const [params] = useSearchParams()
  const cid = params.get('caseId'),
    fid = params.get('findingId'),
    rid = params.get('reportId'),
    vid = params.get('versionId')
  const report = useData(
    'report',
    () => reportService.getById(rid!, { includeReview: '1' }),
    [rid, 'review'],
    !!rid && !cid && !fid,
  )
  const sheet = useData('case', () => caseSheetService.getById(cid!), cid, !!cid)
  const finding = useData('finding', () => auditService.getFindingById(fid!), fid, !!fid)
  if (cid) return <Async query={sheet}>{(c) => <Editor key={c.id} sheet={c} />}</Async>
  if (fid) return <Async query={finding}>{(f) => <Editor key={f.id} finding={f} />}</Async>
  if (rid)
    return (
      <Async query={report}>
        {(d) =>
          d.current.id === vid && currentPlanSource(d) ? (
            <Editor key={vid} source={d} />
          ) : (
            <Alert type="warning" content="报告依据已变化，请返回原件重新核实后再制定计划。" />
          )
        }
      </Async>
    )
  return <Editor />
}
function Editor({
  sheet,
  finding,
  source,
}: {
  sheet?: CaseView
  finding?: FindingDetail
  source?: ReportView
}) {
  const [params] = useSearchParams(),
    navigate = useNavigate(),
    [form] = Form.useForm<PlanInput>(),
    action = useAction()
  const [pid, setPid] = useState(
    source?.patientId ?? sheet?.patientId ?? finding?.patientId ?? params.get('patientId') ?? '',
  )
  const [note, setNote] = useState('')
  const me = useMe()
  const [basis] = useState({ caseVersion: sheet?.currentVersionId, issueVersion: finding?.version })
  const changed =
    !mockEnabled &&
    ((!!sheet && (sheet.status !== 'PUBLISHED' || basis.caseVersion !== sheet.currentVersionId)) ||
      (!!finding && (finding.status !== 'PENDING_REVIEW' || basis.issueVersion !== finding.version)))
  const people = usePatientOptions(pid, !source)
  const targets = useData('targets', () => followupTargetService.forPatient(pid), pid, !!pid)
  const docs = useData(
    'documents',
    () => documentService.forPatient(pid),
    pid,
    !source && !finding && !!pid && me.permissions.includes('report.read'),
  )
  const required = [{ required: true, message: '请填写此项' }]
  const choices = finding ? findingSources(finding) : []
  const [selected, setSelected] = useState(() => finding && initialFindingSource(finding, choices))
  const [drafts] = useState(() => new Map<string, { values: Partial<PlanInput>; note: string }>())
  const v = sheet?.current
  const origin = source ?? choices.find((d) => d.current.id === selected)
  const needsSource = !!finding && !origin
  const proposal = finding?.planSuggestion
  const suggestion = proposal?.sourceVersionId === selected ? proposal : undefined
  const targetId = finding?.targetId ?? v?.targetId ?? origin?.target?.id ?? null
  const locked = !mockEnabled && !!targetId
  const targetLabel =
    v?.targetLabel ??
    suggestion?.targetLabel ??
    (origin?.target?.id === targetId ? origin.target.label : '')
  const linkedLabel = targets.data?.items.find((t) => t.id === targetId)?.label
  useEffect(() => {
    // A multi-target report has no single display target. Use the exact linked ID.
    if (locked && !targetLabel && linkedLabel && !form.getFieldValue('targetLabel')) {
      form.setFieldValue('targetLabel', linkedLabel)
    }
  }, [form, locked, targetLabel, linkedLabel])
  const initial = {
    patientId: pid || undefined,
    targetId,
    targetLabel,
    exam: v?.exam ?? suggestion?.exam,
    period: v?.period ?? suggestion?.period,
    requirements: v?.requirements ?? '',
    sourceVersionId: origin?.current.id,
  }
  const canPublish = !mockEnabled && finding && me.permissions.includes('followup.register')
  function chooseVersion(id: string) {
    if (!finding || id === selected) return
    // Unsubmitted edits belong to their exact version, including the private note.
    if (selected) drafts.set(selected, { values: form.getFieldsValue(), note })
    const saved = drafts.get(id)
    const next = choices.find((d) => d.current.id === id)
    const prefill = proposal?.sourceVersionId === id ? proposal : undefined
    const nextTarget = finding.targetId ?? next?.target?.id ?? null
    const nextLabel = targets.data?.items.find((t) => t.id === nextTarget)?.label
    setSelected(id)
    setNote(saved?.note ?? '')
    form.setFieldsValue({
      targetId: nextTarget,
      targetLabel:
        prefill?.targetLabel ?? nextLabel ?? (next?.target?.id === nextTarget ? next.target.label : ''),
      exam: prefill?.exam ?? '',
      period: prefill?.period,
      requirements: '',
      ...saved?.values,
      sourceVersionId: id,
    })
  }
  function save(b: PlanInput, mode: 'draft' | 'confirm' | 'register') {
    if (changed || (finding && (!origin || b.sourceVersionId !== origin.current.id))) return
    const plan: PlanInput = {
      patientId: pid,
      targetId: b.targetId || null,
      targetLabel: b.targetLabel || targets.data?.items.find((t) => t.id === b.targetId)?.label || '',
      exam: b.exam,
      caseId: sheet?.id ?? null,
      caseVersionId: mockEnabled ? undefined : basis.caseVersion,
      period: b.period,
      requirements: b.requirements,
      sourceVersionId: source?.current.id ?? b.sourceVersionId ?? null,
    }
    void action.run(
      () =>
        mode === 'draft'
          ? arrangementService.draft({ plan })
          : mode === 'register' && finding
            ? arrangementService.register(finding.id, {
                plan,
                expectedVersion: basis.issueVersion!,
                comment: note.trim() || plan.requirements,
                nurseId: null,
                publish: true,
              })
            : followupPlanService.create({
                plan,
                findingId: finding?.id,
                expectedVersion: basis.issueVersion,
                ...(note.trim() ? { comment: note.trim() } : {}),
              }),
      mode === 'draft'
        ? '草稿已保存'
        : mode === 'register'
          ? '已登记并发布给患者，当前由科室值守，请分派护士'
          : '计划已确认，尚未登记任务或向患者发布',
      (r) => navigate('/doctor/followups/' + r.id),
    )
  }
  // An invalid submission must never leave a publish intent behind for Enter.
  async function validateAndSave(mode: 'draft' | 'register') {
    const values = await form.validate().catch(() => null)
    if (values) save(values, mode)
  }
  return (
    <div className="stack">
      <PageTitle title="确认复查计划" back="/doctor/followups" />
      <Alert content="确认后将在所选目标下建立独立轮次。若已有进行中的同一目标，请在原轮次变更计划。" />
      {changed && (
        <Alert type="warning" content="计划依据已更新，请保留编辑内容，返回原件或待办重新核实。" />
      )}
      {!mockEnabled && sheet && (
        <Card title={'病例单依据 · ' + sheet.number + ' · V' + sheet.current.version}>
          <p className="pre">{sheet.current.content}</p>
          <p className="pre mt">{sheet.current.opinion}</p>
        </Card>
      )}
      {finding && !origin && !changed && (
        <Alert
          type={choices.length ? 'info' : 'warning'}
          content={
            choices.length
              ? '有多份相关报告，请先选择计划依据，再按所选版本核实项目和时间。'
              : '暂无可用的报告版本，请返回核查事项重新核实。'
          }
        />
      )}
      <Card title="医疗计划">
        <Form<PlanInput>
          layout="vertical"
          form={form}
          disabled={needsSource}
          initialValues={initial}
          onSubmit={(b) => save(b, 'confirm')}
        >
          <div className="two-fields">
            <Form.Item field="patientId" label="患者" rules={required}>
              <Select
                {...people.props}
                options={
                  source
                    ? [
                        {
                          value: source.patientId,
                          label: source.patient.name + ' · ' + source.patient.number,
                        },
                      ]
                    : people.props.options
                }
                disabled={!!finding || !!sheet || !!source}
                onChange={(id) => {
                  setPid(id)
                  setNote('')
                  form.setFieldsValue({
                    targetId: null,
                    targetLabel: '',
                    sourceVersionId: null,
                    exam: '',
                    period: undefined,
                    requirements: '',
                  })
                }}
                placeholder="选择患者"
              />
            </Form.Item>
            <Form.Item
              field="sourceVersionId"
              label="关联报告版本"
              rules={finding ? required : undefined}
              extra={choices.length > 1 ? '每份依据分别填写。切换后请重新核对所选原文和引文。' : undefined}
            >
              <Select
                allowClear={!finding}
                disabled={!!source || (!!finding && (changed || choices.length < 2))}
                onChange={chooseVersion}
                options={(source ? [source] : finding ? choices : docs.data?.items)?.map((d) => ({
                  value: d.current.id,
                  label: d.code + ' · V' + d.current.version + ' · ' + d.examDate + ' · ' + label(d.kind),
                }))}
                placeholder={finding ? '请选择计划依据' : '选择证据，人工新建可不选'}
              />
            </Form.Item>
          </div>
          {origin && (
            <article className="note-box mb">
              <b>
                {'原始证据 · ' + origin.code + ' · V' + origin.current.version + ' · ' + label(origin.kind)}
              </b>
              {source && (
                <p className="small muted mb">
                  请核实建议的前提和时间，按目标分别判断。检查项目和计划时间由医生填写。
                </p>
              )}
              <Highlight
                content={origin.current.content}
                refs={finding?.evidence.filter((e) => e.documentVersionId === origin.current.id) ?? []}
              />
              {finding?.extractions
                .filter((x) => x.versionId === origin.current.id)
                .flatMap((x) => x.facts)
                .map(
                  (fact, i) =>
                    fact.kind === 'SCHEDULE' && (
                      <p className="small mt" key={i}>
                        <b>待核实候选</b>
                        {'　'}
                        {[fact.target, fact.exam, fact.timingRaw, ...(fact.qualifiers ?? [])]
                          .filter(Boolean)
                          .join(' · ') || fact.value}
                      </p>
                    ),
                )}
              {origin.current.conclusion === 'DISCUSSION' && (
                <p className="warning-text">仅讨论，未正式变更原建议。请核实原件及适用前提。</p>
              )}
              {suggestion && (
                <p className="small mt">已按待核实建议填入目标、检查项目和时间。请对照原文确认或修正。</p>
              )}
            </article>
          )}
          <div className="two-fields">
            <Form.Item
              field="targetId"
              rules={origin?.current.targetIds.length ? required : undefined}
              label="已有随访对象"
              extra={
                origin?.current.targetIds.length && !locked
                  ? '请选择本版原件已关联的具体目标。'
                  : locked
                    ? '已绑定本项依据的随访对象，请核对目标标识。'
                    : '留空将建立新的目标标识。同一部位的不同病灶请分别登记。'
              }
            >
              <Select
                allowClear
                options={targets.data?.items
                  .filter(
                    (t) => !origin?.current.targetIds.length || origin.current.targetIds.includes(t.id),
                  )
                  .map((t) => ({
                    value: t.id,
                    label: t.label + ' · ' + t.identifier,
                  }))}
                disabled={locked || needsSource}
                placeholder="选择具体目标"
                onChange={(id) =>
                  form.setFieldValue(
                    'targetLabel',
                    targets.data?.items.find((t) => t.id === id)?.label ?? '',
                  )
                }
              />
            </Form.Item>
            <Form.Item field="targetLabel" label="随访对象名称" rules={required}>
              <Input placeholder="具体部位和定位信息" readOnly={locked && !!(targetLabel || linkedLabel)} />
            </Form.Item>
            <Form.Item field="exam" label="复查项目" rules={required}>
              <Input placeholder="请输入复查项目" />
            </Form.Item>
            <Form.Item field="period" label="有效计划时间" rules={required}>
              <PeriodInput key={selected} />
            </Form.Item>
          </div>
          <Form.Item field="requirements" label="复查要求（发布后患者可见）" rules={required}>
            <Input.TextArea autoSize={{ minRows: 4 }} placeholder="请填写正式复查要求" />
          </Form.Item>
          {!mockEnabled && (finding || source) && (
            <Form.Item
              label="核实或修订依据（仅院内记录）"
              extra={source ? '仅在确认计划时记录。草稿不保存这段说明。' : undefined}
            >
              <Input.TextArea
                value={note}
                onChange={setNote}
                placeholder="可填写与原建议不同的原因或核实经过"
              />
            </Form.Item>
          )}
          {canPublish && finding && (
            <Form.Item noStyle shouldUpdate>
              {(values: Partial<PlanInput>) => (
                <div className="note-box mb">
                  <b>立即发布前核对</b> · 确认计划、登记任务，患者立即可见本版安排和复查要求。
                  <p className="pre">
                    {[
                      finding.patient.name,
                      origin ? origin.code + ' · V' + origin.current.version : '待选依据',
                      values.targetLabel || '请选择目标',
                      values.exam || '待填项目',
                      periodText(values.period),
                    ].join(' · ')}
                  </p>
                  <p>先由科室值守，发布后请分派护士。院内依据不公开。</p>
                  {!!finding.appointments?.length && (
                    <p>
                      核查时匹配的预约 ·{' '}
                      {finding.appointments.map((a) => [a.date, a.slot, a.hospital].join(' ')).join('、')}
                    </p>
                  )}
                  <p>按最终计划自动关联唯一匹配预约。多条匹配时，请先仅确认计划，再核实预约。</p>
                </div>
              )}
            </Form.Item>
          )}
          <p className="small muted mb">仅确认计划将建立院内轮次，任务登记和向患者发布需分步办理。</p>
          <div className="actions">
            <Button onClick={() => navigate(-1)}>取消</Button>
            {!mockEnabled && !finding && (
              <Button disabled={changed || action.busy} onClick={() => validateAndSave('draft')}>
                {note.trim() ? '仅保存计划草稿（不含核实说明）' : '保存计划草稿'}
              </Button>
            )}
            {canPublish && (
              <Button
                disabled={needsSource || changed || action.busy}
                onClick={() => validateAndSave('register')}
              >
                登记并发布给患者
              </Button>
            )}
            <Button
              type="primary"
              disabled={needsSource || changed || action.busy}
              htmlType="submit"
              loading={action.busy}
            >
              仅确认计划
            </Button>
          </div>
        </Form>
      </Card>
    </div>
  )
}
