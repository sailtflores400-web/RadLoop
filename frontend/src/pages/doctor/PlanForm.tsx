import { mockEnabled } from '@/app/config'
import { arrangementService } from '@/services'
import { useRef, useState } from 'react'
import { Alert, Button, Card, Form, Input, Select } from '@arco-design/web-react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import {
  auditService,
  caseSheetService,
  documentService,
  followupPlanService,
  followupTargetService,
} from '@/services'
import { useMe } from '@/stores/session'
import { usePatientOptions } from '@/hooks/patients'
import { useAction, useData } from '@/hooks/data'
import { PeriodInput } from '@/components/forms/PeriodInput'
import { PageTitle } from '@/components/common/Views'
import { Async } from '@/pages/exception/Exception'
import type { CaseView, PlanInput } from '@/contracts/clinical'
import type { FindingDetail } from '@/contracts/audit'
export function PlanForm() {
  const [params] = useSearchParams()
  const cid = params.get('caseId'),
    fid = params.get('findingId')
  const sheet = useData('case', () => caseSheetService.getById(cid!), cid, !!cid)
  const finding = useData('finding', () => auditService.getFindingById(fid!), fid, !!fid)
  if (cid) return <Async query={sheet}>{(c) => <Editor key={c.id} sheet={c} />}</Async>
  if (fid) return <Async query={finding}>{(f) => <Editor key={f.id} finding={f} />}</Async>
  return <Editor />
}
function Editor({ sheet, finding }: { sheet?: CaseView; finding?: FindingDetail }) {
  const [params] = useSearchParams(),
    navigate = useNavigate(),
    [form] = Form.useForm<PlanInput>(),
    action = useAction()
  const [pid, setPid] = useState(sheet?.patientId ?? finding?.patientId ?? params.get('patientId') ?? '')
  const [note, setNote] = useState('')
  const me = useMe()
  const [basis] = useState({ caseVersion: sheet?.currentVersionId, issueVersion: finding?.version })
  const changed =
    !mockEnabled &&
    ((!!sheet && (sheet.status !== 'PUBLISHED' || basis.caseVersion !== sheet.currentVersionId)) ||
      (!!finding && (finding.status !== 'PENDING_REVIEW' || basis.issueVersion !== finding.version)))
  const intent = useRef<'draft' | 'confirm' | 'register'>('confirm')
  const people = usePatientOptions(pid)
  const targets = useData('targets', () => followupTargetService.forPatient(pid), pid, !!pid)
  const docs = useData(
    'documents',
    () => documentService.forPatient(pid),
    pid,
    !!pid && me.permissions.includes('report.read'),
  )
  const required = [{ required: true, message: '请填写此项' }]
  const v = sheet?.current,
    suggestion = finding?.planSuggestion,
    origin =
      (suggestion && finding?.reports.find((d) => d.current.id === suggestion.sourceVersionId)) ||
      finding?.reports.find((d) => d.kind === 'ORIGINAL') ||
      finding?.reports[0]
  const initial = {
    patientId: pid || undefined,
    targetId: v?.targetId ?? finding?.targetId ?? null,
    targetLabel:
      v?.targetLabel ?? suggestion?.targetLabel ?? (finding?.targetId ? origin?.target?.label : '') ?? '',
    exam: v?.exam ?? suggestion?.exam ?? origin?.exam,
    period: v?.period ?? suggestion?.period,
    requirements: v?.requirements ?? '',
    sourceVersionId: origin?.current.id ?? null,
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
        <Card title={'原始证据 · ' + origin.code}>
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
          onSubmit={(b) => {
            if (changed) return
            const plan: PlanInput = {
              patientId: pid,
              targetId: b.targetId || null,
              targetLabel:
                b.targetLabel || targets.data?.items.find((t) => t.id === b.targetId)?.label || '',
              exam: b.exam,
              caseId: sheet?.id ?? null,
              caseVersionId: mockEnabled ? undefined : basis.caseVersion,
              period: b.period,
              requirements: b.requirements,
              sourceVersionId: b.sourceVersionId || null,
            }
            const mode = intent.current
            intent.current = 'confirm'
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
                  ? '计划已确认、登记并发布'
                  : '复查计划已确认',
              (r) => navigate('/doctor/followups/' + r.id),
            )
          }}
        >
          <div className="two-fields">
            <Form.Item field="patientId" label="患者" rules={required}>
              <Select
                {...people.props}
                disabled={!!finding || !!sheet}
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
                disabled={!!finding}
                options={docs.data?.items.map((d) => ({
                  value: d.current.id,
                  label: d.code + ' · V' + d.current.version + ' · ' + d.examDate,
                }))}
                placeholder="选择证据，人工新建可不选"
              />
            </Form.Item>
            <Form.Item
              field="targetId"
              label="已有随访对象"
              extra="留空将建立新的目标标识。同一部位的不同病灶请分别登记。"
            >
              <Select
                allowClear
                options={targets.data?.items.map((t) => ({
                  value: t.id,
                  label: t.label + ' · ' + t.identifier,
                }))}
                disabled={!mockEnabled && !!sheet?.current.targetId}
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
              <Input placeholder="具体部位和定位信息" />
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
          {!mockEnabled && finding && (
            <Form.Item label="核实或修订依据（仅院内记录）">
              <Input.TextArea
                value={note}
                onChange={setNote}
                placeholder="可填写与原建议不同的原因或核实经过"
              />
            </Form.Item>
          )}
          <div className="actions">
            <Button onClick={() => navigate(-1)}>取消</Button>
            {!mockEnabled && !finding && (
              <Button
                disabled={changed || action.busy}
                onClick={() => {
                  intent.current = 'draft'
                  form.submit()
                }}
              >
                保存计划草稿
              </Button>
            )}
            {!mockEnabled && finding && me.permissions.includes('followup.register') && (
              <Button
                disabled={changed || action.busy}
                onClick={() => {
                  intent.current = 'register'
                  form.submit()
                }}
              >
                确认并登记发布
              </Button>
            )}
            <Button
              type="primary"
              disabled={changed}
              htmlType="submit"
              onClick={() => {
                intent.current = 'confirm'
              }}
              loading={action.busy}
            >
              确认计划
            </Button>
          </div>
        </Form>
      </Card>
    </div>
  )
}
