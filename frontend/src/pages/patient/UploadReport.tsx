import { useState } from 'react'
import { Alert, Button, Card, DatePicker, Form, Input, Message, Select } from '@arco-design/web-react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { useAction, useData } from '@/hooks/data'
import { followupPlanService, reportService } from '@/services'
import { mockEnabled } from '@/app/config'
import { useFiles } from '@/components/business/Attachments'
import { Async } from '@/pages/exception/Exception'
import { Blank, PageTitle } from '@/components/common/Views'
import { useMe } from '@/stores/session'
import type { RoundDetail } from '@/contracts/clinical'
import { roundPath } from './Home'
import { fmt } from '@/utils/period'

export function UploadReport() {
  const [search] = useSearchParams(),
    [selected, setSelected] = useState(search.get('round') ?? '')
  const me = useMe(),
    nurse = me.role === 'NURSE'
  const rounds = useData('upload-rounds', () => followupPlanService.uploadOptions())
  const rows = rounds.data?.items.filter((r) => r.task && (!nurse || r.task.ownerId === me.id)) ?? []
  const id = selected || rows[0]?.id
  const query = useData('round', () => followupPlanService.getById(id), id, !!id)
  return (
    <div className="stack">
      {nurse && <PageTitle title="补充复查材料" back={'/nurse/tasks/' + selected} />}
      <Async query={rounds}>
        {() =>
          rows.length ? (
            <Card title="关联随访任务">
              <Select
                value={id}
                onChange={setSelected}
                options={rows.map((r) => ({
                  label:
                    (nurse ? r.patient.name + ' · ' : '') +
                    r.plan.exam +
                    ' · ' +
                    r.target.label +
                    ' · 第 ' +
                    r.sequence +
                    ' 轮',
                  value: r.id,
                }))}
              />
            </Card>
          ) : (
            <Card>
              <Blank text="暂无执行中的随访任务" />
              <p className="muted center">责任护士签收后可提交复查材料。</p>
            </Card>
          )
        }
      </Async>
      {id && rows.some((r) => r.id === id) && (
        <Async query={query}>{(r) => <UploadForm key={r.id} round={r} />}</Async>
      )}
    </div>
  )
}
function UploadForm({ round: r }: { round: RoundDetail }) {
  const [form] = Form.useForm(),
    navigate = useNavigate(),
    action = useAction(),
    upload = useFiles(),
    me = useMe()
  const sample = useData(
    'samples',
    () => reportService.getSamples(),
    null,
    mockEnabled && me.role === 'PATIENT',
  )
  const parents = r.reports.filter(
    (d) =>
      ['RECHECK', 'SUPPLEMENT'].includes(d.kind) &&
      !r.reports.some((x) => x.supplementsVersionId === d.current.id),
  )
  const request = r.requests.find((q) => q.status === 'OPEN')
  const requested = request?.reportVersionId
  const initial = requested ?? parents[0]?.current.id
  const [parent, setParent] = useState<string | undefined>(initial ?? undefined)
  const required = [{ required: true, message: '请填写此项' }]
  return (
    <Card title="检查材料">
      {request && (
        <Alert
          type="warning"
          className="mb"
          title={requested ? '按补证要求提交 · 已关联指定报告' : '补充材料要求'}
          content={request.reason}
        />
      )}
      {sample.data && (
        <div className="note-box mb">
          <div className="between wrap">
            <span className="small muted">仅供本地演示</span>
            {sample.data
              .filter((s) => s.kind === (requested || parents.length ? 'SUPPLEMENT' : 'RECHECK'))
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
                    if (s.kind === 'SUPPLEMENT') setParent(initial)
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
          <p className="mb">补充哪份原始报告</p>
          <Select
            value={parent}
            onChange={setParent}
            allowClear
            placeholder="不关联时作为独立复查报告"
            options={parents.map((d) => ({ label: d.code + ' · ' + d.examDate, value: d.current.id }))}
          />
        </div>
      )}
      <Form
        form={form}
        layout="vertical"
        onSubmit={(b) => {
          if (!upload.ids.length) {
            Message.error('请先上传报告附件')
            return
          }
          const t = r.task!
          void action.run(
            () =>
              reportService.submit({
                expectedVersion: t.version,
                taskId: t.id,
                hospital: b.hospital,
                examDate: b.examDate,
                signedAt: b.signedAt ? b.signedAt.replace(' ', 'T') + '+08:00' : null,
                content: b.content,
                fileIds: upload.ids,
                supplementsVersionId: requested || parent || null,
              }),
            '材料已提交，等待护士核对',
            () =>
              navigate(me.role === 'PATIENT' ? roundPath(r.id) : '/nurse/tasks/' + r.id, { replace: true }),
          )
        }}
      >
        <Form.Item field="hospital" label="检查医院" rules={required}>
          <Input placeholder="请输入检查医院" />
        </Form.Item>
        <Form.Item field="examDate" label="检查日期" rules={required}>
          <DatePicker style={{ width: '100%' }} placeholder="请选择检查日期" />
        </Form.Item>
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
        <Form.Item label="报告内容及说明" field="content" rules={required}>
          <Input.TextArea
            autoSize={{ minRows: 4, maxRows: 12 }}
            placeholder="请填写报告文字或检查情况"
            maxLength={5000}
            showWordLimit
          />
        </Form.Item>
        {action.error && <Alert type="error" content={action.error} />}
        <Button
          type="primary"
          htmlType="submit"
          size="large"
          long
          loading={action.busy}
          disabled={upload.busy}
        >
          提交材料
        </Button>
      </Form>
    </Card>
  )
}
