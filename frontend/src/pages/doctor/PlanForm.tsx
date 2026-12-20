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
  const report = useData('report', () => reportService.getById(rid!), rid, !!rid && !cid && !fid)
  const sheet = useData('case', () => caseSheetService.getById(cid!), cid, !!cid)
  const finding = useData('finding', () => auditService.getFindingById(fid!), fid, !!fid)
  if (cid) return <Async query={sheet}>{(c) => <Editor key={c.id} sheet={c} />}</Async>
  if (fid) return <Async query={finding}>{(f) => <Editor key={f.id} finding={f} />}</Async>
  if (rid)
    return (
      <Async query={report}>
        {(d) =>
          d.current.id === vid && d.status === 'VERIFIED' && ['ORIGINAL', 'CONSULT'].includes(d.kind) ? (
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
    !source && !!pid && me.permissions.includes('report.read'),
  )
  const required = [{ required: true, message: '请填写此项' }]
  const v = sheet?.current,
    suggestion = finding?.planSuggestion,
    origin =
      source ||
      (suggestion && finding?.reports.find((d) => d.current.id === suggestion.sourceVersionId)) ||
      finding?.reports.find((d) => d.kind === 'ORIGINAL') ||
      finding?.reports[0]
  const targetId = source?.target?.id ?? v?.targetId ?? finding?.targetId ?? null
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
    exam: v?.exam ?? suggestion?.exam ?? (source ? undefined : origin?.exam),
    period: v?.period ?? suggestion?.period,
    requirements: v?.requirements ?? '',
    sourceVersionId: origin?.current.id ?? null,
  }
  const canPublish = !mockEnabled && finding && me.permissions.includes('followup.register')
  function save(b: PlanInput, mode: 'draft' | 'confirm' | 'register') {
    if (changed) return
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
      {origin && (
        <Card title={'原始证据 · ' + origin.code + (source ? ' · V' + source.current.version : '')}>
          {source && (
            <p className="small muted mb">
              请核实建议的前提和时间，按目标分别判断。检查项目和计划时间由医生填写。
            </p>
          )}
          <p className="pre">{origin.current.content}</p>
          {suggestion && (
            <p className="small mt">已按待核实建议填入目标、检查项目和时间。请对照原文确认或修正。</p>
          )}
        </Card>
      )}
      <Card title="医疗计划">
        <Form<PlanInput>
          layout="vertical"
          form={form}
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
            <Form.Item field="sourceVersionId" label="关联报告版本">
              <Select
                allowClear
                disabled={!!finding || !!source}
                options={(source ? [source] : docs.data?.items)?.map((d) => ({
                  value: d.current.id,
                  label: d.code + ' · V' + d.current.version + ' · ' + d.examDate,
                }))}
                placeholder="选择证据，人工新建可不选"
              />
            </Form.Item>
            <Form.Item
              field="targetId"
              rules={source?.current.targetIds.length ? required : undefined}
              label="已有随访对象"
              extra={
                source?.current.targetIds.length && !locked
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
                    (t) => !source?.current.targetIds.length || source.current.targetIds.includes(t.id),
                  )
                  .map((t) => ({
                    value: t.id,
                    label: t.label + ' · ' + t.identifier,
                  }))}
                disabled={locked}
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
              <PeriodInput />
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
              <Button disabled={changed || action.busy} onClick={() => validateAndSave('register')}>
                登记并发布给患者
              </Button>
            )}
            <Button
              type="primary"
              disabled={changed || action.busy}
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
