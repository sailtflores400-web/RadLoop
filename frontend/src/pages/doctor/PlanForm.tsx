import { useState } from 'react'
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
  if (cid) return <Async query={sheet}>{(c) => <Editor sheet={c} />}</Async>
  if (fid) return <Async query={finding}>{(f) => <Editor finding={f} />}</Async>
  return <Editor />
}
function Editor({ sheet, finding }: { sheet?: CaseView; finding?: FindingDetail }) {
  const [params] = useSearchParams(),
    navigate = useNavigate(),
    [form] = Form.useForm<PlanInput>(),
    action = useAction()
  const [pid, setPid] = useState(sheet?.patientId ?? finding?.patientId ?? params.get('patientId') ?? '')
  const me = useMe()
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
    origin = finding?.reports.find((d) => d.kind === 'ORIGINAL')
  const initial = {
    patientId: pid || undefined,
    targetId: v?.targetId ?? finding?.targetId ?? null,
    targetLabel: v?.targetLabel ?? origin?.target?.label ?? '',
    exam: v?.exam ?? origin?.exam,
    period: v?.period ?? undefined,
    requirements: v?.requirements ?? '',
    sourceVersionId: origin?.current.id ?? null,
  }
  return (
    <div className="stack">
      <PageTitle title="确认复查计划" back="/doctor/followups" />
      <Alert content="确认后将在所选目标下建立独立轮次。若已有进行中的同一目标，请在原轮次变更计划。" />
      {origin && (
        <Card title={'原始证据 · ' + origin.code}>
          <p className="pre">{origin.current.content}</p>
        </Card>
      )}
      <Card title="医疗计划">
        <Form<PlanInput>
          layout="vertical"
          form={form}
          initialValues={initial}
          onSubmit={(b) => {
            const plan: PlanInput = {
              patientId: pid,
              targetId: b.targetId || null,
              targetLabel:
                b.targetLabel || targets.data?.items.find((t) => t.id === b.targetId)?.label || '',
              exam: b.exam,
              caseId: sheet?.id ?? null,
              period: b.period,
              requirements: b.requirements,
              sourceVersionId: b.sourceVersionId || null,
            }
            void action.run(
              () =>
                followupPlanService.create({
                  plan,
                  findingId: finding?.id,
                  expectedVersion: finding?.version,
                }),
              '复查计划已确认',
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
          <Form.Item field="requirements" label="医生要求及依据" rules={required}>
            <Input.TextArea autoSize={{ minRows: 4 }} placeholder="请填写正式复查要求" />
          </Form.Item>
          <div className="actions">
            <Button onClick={() => navigate(-1)}>取消</Button>
            <Button type="primary" htmlType="submit" loading={action.busy}>
              确认计划
            </Button>
          </div>
        </Form>
      </Card>
    </div>
  )
}
