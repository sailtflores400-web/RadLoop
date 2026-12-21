import { CodePointTextArea, lengthLimit } from '@/components/forms/CodePointTextArea'
import { useState } from 'react'
import {
  Alert,
  Button,
  Card,
  DatePicker,
  Form,
  Input,
  Message,
  Modal,
  Select,
} from '@arco-design/web-react'
import { IconEye, IconSave, IconSend } from '@arco-design/web-react/icon'
import { useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { useMe } from '@/stores/session'
import { usePatientOptions } from '@/hooks/patients'
import { useData, useAction } from '@/hooks/data'
import { caseSheetService, documentService, followupTargetService, followupPlanService } from '@/services'
import { Async, Exception } from '@/pages/exception/Exception'
import { PageTitle, Info } from '@/components/common/Views'
import { PeriodInput } from '@/components/forms/PeriodInput'
import { useFiles } from '@/components/business/useFiles'
import { caseInput, type CaseInput, type CaseView } from '@/contracts/clinical'
import { periodText } from '@/utils/period'
import { label } from '@/utils/labels'

export function CaseEditor({ correction = false }: { correction?: boolean }) {
  const { id } = useParams(),
    query = useData('case', () => caseSheetService.getById(id!), id, !!id)
  return id ? (
    <Async query={query}>
      {(row) =>
        row.status === (correction ? 'PUBLISHED' : 'DRAFT') ? (
          <Editor row={row} correction={correction} />
        ) : (
          <Exception code={403} message="当前病例单状态不支持本操作" />
        )
      }
    </Async>
  ) : (
    <Editor />
  )
}
const draftInput = caseInput.omit({ fileIds: true })
type Draft = Omit<CaseInput, 'fileIds'>
type Fields = Draft & { reason?: string }
function Editor({ row, correction }: { row?: CaseView; correction?: boolean }) {
  const me = useMe(),
    navigate = useNavigate(),
    action = useAction(),
    [search] = useSearchParams()
  const [form] = Form.useForm<Fields>()
  const [preview, setPreview] = useState<Draft>()
  const [publishing, setPublishing] = useState(false)
  const [pid, setPid] = useState(row?.patientId ?? search.get('patientId') ?? '')
  const [reportVersions, setReportVersions] = useState(row?.current.reportVersionIds ?? [])
  const [expectedVersion] = useState(row?.version ?? 0)
  const [targetId, setTargetId] = useState(row?.current.targetId ?? null)
  const upload = useFiles(action.busy, row?.files)
  const patients = usePatientOptions(pid)
  const current = patients.current ?? row?.patient
  const hasAttachments = !!pid && (upload.busy || upload.files.length > 0)
  const reports = useData(
    'documents',
    () => documentService.forPatient(pid),
    pid,
    !!pid && me.permissions.includes('report.read'),
  )
  const targets = useData('targets', () => followupTargetService.forPatient(pid), pid, !!pid)
  const plans = useData('patient-plans', () => followupPlanService.openForPatient(pid), pid, !!pid)
  const back = row ? '/doctor/cases/' + row.id : '/doctor/cases'
  const initial: Partial<Fields> = row
    ? { ...row.current, reason: '' }
    : {
        patientId: pid || undefined,
        department: me.departmentName ?? '',
        reportIds: [],
        targetLabel: '',
        requirements: '',
        targetId: null,
        period: null,
      }
  function chooseTarget(id: string | null) {
    const target = targets.data?.items.find((t) => t.id === id)
    const plan = plans.data?.items.find((r) => r.targetId === id)?.plan
    setTargetId(id)
    form.setFieldsValue({
      targetId: id,
      targetLabel: target?.label ?? '',
      period: plan?.period ?? null,
      requirements: plan?.requirements ?? '',
    })
  }
  function chooseReport(ids: string[]) {
    const docs = ids.flatMap((id) => reports.data?.items.filter((d) => d.id === id) ?? [])
    setReportVersions(docs.map((d) => d.current.id))
    if (!docs.length) return
    const d = docs[0]
    form.setFieldsValue({
      exam: d.exam,
      examDate: d.examDate,
      content: docs.map((doc) => doc.code + ' · ' + doc.current.content).join('\n\n'),
    })
    if (d.target) chooseTarget(d.target.id)
  }
  async function read() {
    const fields = await form.validate().catch(() => undefined)
    if (!fields) return
    const { patientId, exam, examDate, department, content, opinion } = fields
    const parsed = draftInput.safeParse({
      patientId,
      exam,
      examDate,
      department,
      content,
      opinion,
      targetId,
      targetLabel: fields.targetLabel ?? '',
      period: fields.period ?? null,
      requirements: fields.requirements ?? '',
      reportIds: fields.reportIds ?? [],
      reportVersionIds: reportVersions,
    })
    if (!parsed.success) {
      Message.error('请检查必填项及复查时间范围')
      return
    }
    return parsed.data
  }
  async function save() {
    const draft = await read()
    if (!draft) return
    await action.run(
      async () => {
        const b = { ...draft, fileIds: await upload.fileIds() }
        return row ? caseSheetService.update(row.id, { ...b, expectedVersion }) : caseSheetService.create(b)
      },
      '草稿已保存',
      (c) => navigate('/doctor/cases/' + c.id),
    )
  }
  async function show(publish: boolean) {
    const b = await read()
    if (!b) return
    setPreview(b)
    setPublishing(publish)
  }
  async function publish() {
    if (!preview) return
    await action.run(
      async () => {
        const draft = { ...preview, fileIds: await upload.fileIds() }
        return correction && row
          ? caseSheetService.correct(row.id, {
              ...draft,
              reason: String(form.getFieldValue('reason')),
              expectedVersion,
            })
          : caseSheetService.publishForm(row ? { caseId: row.id, expectedVersion, draft } : { draft })
      },
      correction ? '更正已发布，患者需重新确认' : '病例单已发布',
      (c) => navigate('/doctor/cases/' + c.id),
    )
  }
  const required = [{ required: true, message: '请填写此项' }]
  return (
    <div className="stack">
      <PageTitle
        title={correction ? '更正病例单' : row ? '编辑病例单' : '新建病例单'}
        back={back}
        sub={row?.number}
      />
      {row && row.version !== expectedVersion && (
        <Alert type="error" content="当前病例单已有新版本。请保留编辑内容并重新打开最新记录。" />
      )}
      {correction && (
        <Alert
          type="warning"
          content="更正会保留历史内容和回执，并向患者发布新版本。医疗计划需在随访管理中单独确认。"
        />
      )}
      <Form<Fields> form={form} initialValues={initial} layout="vertical" className="stack">
        <Card title="患者信息">
          <div className="two-fields">
            <Form.Item
              field="patientId"
              label="选择患者"
              rules={required}
              extra={hasAttachments && !row ? '切换患者前，请先移除已选择的附件。' : undefined}
            >
              <Select
                {...patients.props}
                disabled={!!row || hasAttachments}
                placeholder="输入姓名或档案编号"
                onChange={(id) => {
                  setPid(id)
                  setReportVersions([])
                  form.setFieldsValue({
                    reportIds: [],
                    content: '',
                    opinion: '',
                    exam: '',
                    examDate: undefined,
                  })
                  chooseTarget(null)
                }}
              />
            </Form.Item>
            <div className="note-box" style={{ alignSelf: 'center' }}>
              {current
                ? current.sex +
                  '　' +
                  current.age +
                  ' 岁　 ·　' +
                  current.departmentName +
                  '　 ·　' +
                  current.doctorName
                : '选择患者后显示档案信息'}
            </div>
          </div>
        </Card>
        <Card title="检查信息">
          <div className="two-fields">
            <Form.Item label="检查项目" field="exam" rules={required}>
              <Input placeholder="请输入检查项目" />
            </Form.Item>
            <Form.Item label="检查日期" field="examDate" rules={required}>
              <DatePicker style={{ width: '100%' }} />
            </Form.Item>
            <Form.Item label="检查科室" field="department" rules={required}>
              <Input placeholder="请输入科室" />
            </Form.Item>
            <Form.Item
              label="关联医疗文档"
              field="reportIds"
              extra="选择后填入报告原文和检查信息，可继续编辑。"
            >
              <Select
                mode="multiple"
                disabled={!pid || !me.permissions.includes('report.read')}
                allowClear
                placeholder="可关联多份原始报告或会诊意见"
                onChange={(v) => chooseReport(v ?? [])}
                options={reports.data?.items.map((r) => ({
                  value: r.id,
                  label: r.code + ' · ' + label(r.kind) + ' · ' + r.examDate,
                }))}
              />
            </Form.Item>
          </div>
        </Card>
        <Card title="医疗报告及附件">
          <Form.Item label="报告内容" field="content" rules={[...required, lengthLimit(5000)]}>
            <CodePointTextArea
              placeholder="请输入或关联完整报告内容"
              autoSize={{ minRows: 4, maxRows: 12 }}
              limit={5000}
            />
          </Form.Item>
          {pid ? upload.control : <p className="muted">选择患者后可添加附件。</p>}
        </Card>
        <Card title="医生意见">
          <Form.Item field="opinion" rules={required}>
            <Input.TextArea autoSize={{ minRows: 3 }} placeholder="请填写面向患者的医生意见" />
          </Form.Item>
          {correction && (
            <Form.Item label="更正原因" field="reason" rules={required}>
              <Input.TextArea placeholder="请具体说明本次修改原因" />
            </Form.Item>
          )}
        </Card>
        <Card title="复查对象、时间及要求">
          <div className="two-fields">
            <Form.Item label="关联随访对象" field="targetId">
              <Select
                allowClear
                placeholder="可选择同一患者的具体目标"
                disabled={!pid}
                onChange={(v) => chooseTarget(v || null)}
                options={targets.data?.items.map((t) => ({
                  value: t.id,
                  label: t.label + ' · ' + t.identifier,
                }))}
              />
            </Form.Item>
            <Form.Item label="复查对象描述" field="targetLabel">
              <Input placeholder="填写具体部位及定位信息" />
            </Form.Item>
          </div>
          <Form.Item label="建议复查时间" field="period">
            <PeriodInput />
          </Form.Item>
          <Form.Item label="复查要求" field="requirements">
            <Input.TextArea placeholder="说明复查项目、注意事项和资料要求" />
          </Form.Item>
          <Alert content="发布病例单不会自动登记任务。请在随访管理中确认有效计划后登记。" />
        </Card>
      </Form>
      <div className="form-bar">
        <Button onClick={() => navigate(back)}>取消</Button>
        {!correction && (
          <Button icon={<IconSave />} disabled={upload.busy} loading={action.busy} onClick={save}>
            保存草稿
          </Button>
        )}
        <Button icon={<IconEye />} disabled={upload.busy} onClick={() => show(false)}>
          预览
        </Button>
        {(correction || me.permissions.includes('caseSheet.publish')) && (
          <Button type="primary" icon={<IconSend />} disabled={upload.busy} onClick={() => show(true)}>
            {correction ? '发布更正' : '确认发布'}
          </Button>
        )}
      </div>
      {preview && (
        <Modal
          visible
          title={publishing ? '确认发布给患者' : '病例单预览'}
          style={{ width: 680 }}
          confirmLoading={action.busy}
          onCancel={() => setPreview(undefined)}
          okText={publishing ? '确认发布' : '返回编辑'}
          onOk={() => (publishing ? publish() : setPreview(undefined))}
        >
          <div className="stack">
            <Info
              items={[
                ['患者', current?.name],
                ['发布医生', me.name],
                ['检查信息', preview.exam + ' · ' + preview.examDate],
                ['复查时间', periodText(preview.period)],
                ['复查对象', preview.targetLabel],
                ['附件', upload.files.map((f) => f.name).join('、') || '无'],
              ]}
            />
            <div className="note-box pre">{preview.content}</div>
            <div>
              <h4>医生意见</h4>
              <p className="pre">{preview.opinion}</p>
            </div>
            <p>{preview.requirements}</p>
          </div>
        </Modal>
      )}
    </div>
  )
}
