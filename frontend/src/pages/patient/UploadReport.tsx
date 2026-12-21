import { CodePointTextArea, lengthLimit } from '@/components/forms/CodePointTextArea'
import { currentMaterials } from '@/utils/materials'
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
import { useNavigate, useSearchParams } from 'react-router-dom'
import { useAction, useData } from '@/hooks/data'
import { followupPlanService, reportService } from '@/services'
import { mockEnabled } from '@/app/config'
import { useFiles } from '@/components/business/useFiles'
import { Async } from '@/pages/exception/Exception'
import { Blank, Info, More, PageTitle } from '@/components/common/Views'
import { useMe } from '@/stores/session'
import type { RoundDetail } from '@/contracts/clinical'
import type { HttpInput } from '@/contracts/phase2'
import { useRoundChoice } from './useRoundChoice'
import { receiptNotice, roundPath } from './arrangement'
import { fmt } from '@/utils/period'

export function UploadReport() {
  const [search] = useSearchParams()
  const initial = search.get('round') ?? undefined
  return <ChooseRound key={initial} initial={initial} />
}

function ChooseRound({ initial }: { initial?: string }) {
  const me = useMe(),
    nurse = me.role === 'NURSE'
  const rounds = useData('upload-rounds', () => followupPlanService.uploadOptions())
  const rows = rounds.data?.items.filter((r) => !nurse || r.task?.ownerId === me.id)
  const { options, selected, choose, unavailable } = useRoundChoice(rows, initial)
  const id = selected?.roundId ?? ''
  const query = useData('round', () => followupPlanService.getById(id), id, !!id)
  return (
    <div className="stack">
      {nurse && <PageTitle title="补充复查材料" back={selected ? '/nurse/tasks/' + id : '/nurse/tasks'} />}
      <Async query={rounds}>
        {() =>
          options.length ? (
            <Card title="关联随访任务">
              <Select
                value={selected?.value}
                renderFormat={() => selected?.title}
                placeholder="请选择执行中的随访任务"
                dropdownMenuClassName="round-options"
                onChange={choose}
                options={options.map((c) => ({
                  label: [nurse && c.patient, c.needsSupplement ? '待补材料' : c.receipt, c.label]
                    .filter(Boolean)
                    .join(' · '),
                  value: c.value,
                }))}
              />
              {!selected && !unavailable && options.length > 1 && (
                <p className="muted mt">有多项随访，请先核对复查对象和时间，再上传对应材料。</p>
              )}
              {unavailable && <Alert type="warning" content="原任务已不在可提交范围内，请重新选择" />}
            </Card>
          ) : (
            <Card>
              <Blank text="暂无执行中的随访任务" />
              <p className="muted center">责任护士签收后可提交复查材料。</p>
            </Card>
          )
        }
      </Async>
      {selected && (
        <Async query={query}>
          {(r) =>
            r.task?.status === 'IN_PROGRESS' && r.task.id === selected.value ? (
              <UploadForm key={r.task.id} round={r} label={selected.label} />
            ) : (
              <Alert type="warning" content="任务已更新，当前无法提交材料" />
            )
          }
        </Async>
      )}
    </div>
  )
}
type Submission = Omit<HttpInput<'submitReport'>, 'fileIds'>

function UploadForm({ round: r, label }: { round: RoundDetail; label: string }) {
  const [form] = Form.useForm(),
    navigate = useNavigate(),
    action = useAction(),
    upload = useFiles(action.busy),
    me = useMe()
  const sample = useData(
    'samples',
    () => reportService.getSamples(),
    null,
    mockEnabled && me.role === 'PATIENT',
  )
  const parents = currentMaterials(r.reports)
  const request = r.requests.find((q) => q.status === 'OPEN')
  const received = receiptNotice(r)
  const requested = request?.reportVersionId
  // An independent upload must not silently replace the only visible report.
  const initial = requested ?? (request && parents.length === 1 ? parents[0].current.id : undefined)
  const [parent, setParent] = useState<string | undefined>(initial ?? undefined)
  const [preview, setPreview] = useState<Submission>()
  const sourceId = requested || parent
  const source = parents.find((d) => d.current.id === sourceId)
  const task = r.task!
  const basis = [
    task.id,
    task.version,
    r.plan.id,
    r.examinedAt,
    r.materialReceipt,
    request?.id,
    requested,
    ...parents.map((p) => p.current.id).sort(),
  ].join('/')
  const [reviewed, setReviewed] = useState(basis)
  const stale = basis !== reviewed
  const required = [{ required: true, message: '请填写此项' }]
  function submit(body: Submission) {
    if (stale || upload.busy || action.busy) return
    setPreview(undefined)
    void action.run(
      async () => reportService.submit({ ...body, fileIds: await upload.fileIds() }),
      '材料已提交，等待护士核对',
      () => navigate(me.role === 'PATIENT' ? roundPath(r.id) : '/nurse/tasks/' + r.id, { replace: true }),
    )
  }
  return (
    <Card title="检查材料">
      <p className="small muted mb">
        {me.role === 'NURSE' && r.patient.name + ' · '}
        {label}
      </p>
      {!request && received && <Alert className="mb" {...received} />}
      {request && (
        <Alert
          type="warning"
          className="mb"
          title={requested ? '按补证要求提交 · 已关联指定报告' : '补充材料要求'}
          content={request.reason}
        />
      )}
      {stale && (
        <Alert
          className="mb"
          type="warning"
          title="任务或补证要求已更新"
          content={
            <>
              <p>请核对当前任务、补证要求和原件，确认所填内容与附件仍然适用。</p>
              <Button
                onClick={() => {
                  if (requested || !parents.some((p) => p.current.id === parent))
                    setParent(requested ?? undefined)
                  setReviewed(basis)
                  action.clear()
                }}
              >
                已核实新要求
              </Button>
            </>
          }
        />
      )}
      {sample.data && (
        <div className="note-box mb">
          <div className="between wrap">
            <span className="small muted">仅供本地演示</span>
            {sample.data
              .filter((s) => s.kind === (sourceId ? 'SUPPLEMENT' : 'RECHECK'))
              .map((s) => (
                <Button
                  key={s.kind}
                  size="small"
                  type="outline"
                  disabled={upload.busy}
                  onClick={() => {
                    form.setFieldsValue({
                      hospital: s.hospital,
                      examDate: s.date,
                      signedAt: fmt(s.signedAt, 'YYYY-MM-DD HH:mm:ss'),
                      content: s.content,
                    })
                    if (!upload.files.some((f) => f.name === s.code + '.txt'))
                      upload.add(new File([s.content], s.code + '.txt', { type: 'text/plain' }))
                  }}
                >
                  填入 {s.code} 样本
                </Button>
              ))}
          </div>
        </div>
      )}
      {parents.length > 0 && !requested && (
        <div className="mb">
          <p className="mb">补充哪份原始报告（独立报告请留空）</p>
          <Select
            value={parent}
            onChange={setParent}
            allowClear
            placeholder="不关联时作为独立复查报告"
            options={parents.map((d) => ({
              label: d.code + ' · V' + d.current.version + ' · ' + d.examDate,
              value: d.current.id,
            }))}
          />
        </div>
      )}
      <Form
        form={form}
        layout="vertical"
        initialValues={{ examDate: r.examinedAt ?? undefined }}
        onSubmit={(b) => {
          if (stale || upload.busy || action.busy || preview) return
          if (!upload.files.length) {
            Message.error('请先选择报告附件')
            return
          }
          const body: Submission = {
            expectedVersion: task.version,
            taskId: task.id,
            hospital: source?.hospital ?? b.hospital,
            examDate: source?.examDate ?? b.examDate,
            signedAt: b.signedAt ? b.signedAt.replace(' ', 'T') + '+08:00' : null,
            content: b.content,
            supplementsVersionId: sourceId ?? null,
          }
          if (!r.examinedAt && !sourceId) setPreview(body)
          else submit(body)
        }}
      >
        {sourceId && !source && (
          <Alert className="mb" content="请按原检查填写医院和检查日期，补充报告签发时间另填。" />
        )}
        {r.examinedAt && !source && (
          <div className="note-box mb">
            <b>本轮已登记检查 · {r.examinedAt}</b>
            <p>
              请按本次检查的原件填写。补交材料不能改动已登记的医院或日期。如有出入，请先联系医护人员核实。
            </p>
          </div>
        )}
        {source ? (
          <div className="note-box mb">
            <b>沿用原检查信息</b>
            <p>
              对应报告　{source.code} · V{source.current.version}
            </p>
            <p>检查医院　{source.hospital}</p>
            <p>检查日期　{source.examDate}</p>
            <p>补充报告的签发时间请在下方单独填写。若原检查信息有误，请先联系医护人员核实。</p>
          </div>
        ) : (
          <>
            <Form.Item field="hospital" label="检查医院" rules={required}>
              <Input placeholder="请输入检查医院" />
            </Form.Item>
            <Form.Item
              field="examDate"
              label="检查日期"
              rules={[
                ...required,
                {
                  validator: (day, done) =>
                    done(
                      r.examinedAt && day && day !== r.examinedAt
                        ? '日期与本轮已登记检查不符，请核对原件。'
                        : undefined,
                    ),
                },
              ]}
            >
              <DatePicker style={{ width: '100%' }} placeholder="请选择检查日期" />
            </Form.Item>
          </>
        )}
        {(source || r.examinedAt) && me.role === 'PATIENT' && (
          <div className="mb">
            <More to={'/patient/feedback?round=' + r.id}>就本轮联系医护</More>
          </div>
        )}
        <Form.Item field="signedAt" label="报告签发时间（可选）">
          <DatePicker
            style={{ width: '100%' }}
            placeholder="按报告填写，北京时间"
            showTime
            format="YYYY-MM-DD HH:mm:ss"
          />
        </Form.Item>
        <Form.Item label="报告附件" required>
          {upload.control}
        </Form.Item>
        <Form.Item label="报告内容及说明" field="content" rules={[...required, lengthLimit(5000)]}>
          <CodePointTextArea
            autoSize={{ minRows: 4, maxRows: 12 }}
            placeholder="请填写报告文字或检查情况"
            limit={5000}
          />
        </Form.Item>
        {action.error && <Alert type="error" content={action.error} />}
        <Button
          type="primary"
          htmlType="submit"
          size="large"
          long
          loading={action.busy}
          disabled={upload.busy || stale}
        >
          提交材料
        </Button>
      </Form>
      <Modal
        title="请核实本次检查"
        visible={!!preview}
        maskClosable={false}
        unmountOnExit
        okText="确认登记并提交"
        cancelText="返回修改"
        okButtonProps={{ disabled: stale || upload.busy || action.busy }}
        onCancel={() => setPreview(undefined)}
        onOk={() => preview && submit(preview)}
      >
        {preview && (
          <>
            <Info
              items={[
                ['患者', r.patient.name],
                ['复查对象', r.target.label + ' · ' + r.target.identifier + ' · 第 ' + r.sequence + ' 轮'],
                ['检查项目', r.plan.exam],
                ['检查医院', preview.hospital],
                ['检查日期', preview.examDate],
                ['报告附件', upload.files.map((f) => f.name).join('、')],
              ]}
            />
            <Alert
              type="warning"
              className="mt"
              content={
                stale
                  ? '任务或材料已更新，请返回重新核实。'
                  : '提交后将登记本次检查，补交材料不能修改医院和检查日期。请对照原件，勿把预约日或签发日当作检查日。'
              }
            />
          </>
        )}
      </Modal>
    </Card>
  )
}
