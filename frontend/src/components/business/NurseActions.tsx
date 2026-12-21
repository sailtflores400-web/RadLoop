import { Alert, Button, Card, Checkbox, Form, Input, Modal, Select } from '@arco-design/web-react'
import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import type { TaskView, ReportView, RoundDetail, Appointment, ChangeView } from '@/contracts/clinical'
import {
  appointmentService,
  contactService,
  followupTaskService,
  handoverService,
  reportService,
  userService,
} from '@/services'
import { useAction, useData } from '@/hooks/data'
import { useCan, useMe } from '@/stores/session'
import { Command, commentField, reasonField } from '@/components/forms/Command'
import { currentMaterials } from '@/utils/materials'
import { Info, Status } from '@/components/common/Views'
import { periodText } from '@/utils/period'

export function Accept({ task: t, compact }: { task: TaskView; compact?: boolean }) {
  const me = useMe()
  if (
    t.status !== 'PENDING_ACCEPTANCE' ||
    t.assignedId !== me.id ||
    !me.permissions.includes('followup.accept')
  )
    return null
  return (
    <Command
      label="签收任务"
      type={compact ? 'text' : 'primary'}
      submit={() => followupTaskService.accept(t.id, { expectedVersion: t.version })}
      success="已签收，您是当前责任护士"
    >
      确认承担 {t.patient.name} 的「{t.plan.exam}」随访责任？
    </Command>
  )
}
export function HandoverButton({
  t,
  initial,
}: {
  t: TaskView
  initial?: { done: string; remaining: string }
}) {
  const me = useMe(),
    can = useCan('handover.accept')
  const users = useData('nurses', () => userService.staffOptions('NURSE'), null, can)
  if (!can || me.id !== t.ownerId || t.status !== 'IN_PROGRESS') return null
  if (t.pendingHandover)
    return (
      <Command
        label="撤销交接"
        submit={() =>
          handoverService.cancel(t.pendingHandover!.id, { expectedVersion: t.pendingHandover!.version })
        }
      >
        撤销向 {t.pendingHandover.toName} 发起的交接？
      </Command>
    )
  return (
    <Command
      label="申请交接"
      fields={[
        {
          key: 'toId',
          label: '接收护士',
          options:
            users.data?.items
              .filter((u) => u.id !== me.id && u.departmentId === t.departmentId)
              .map((u) => ({ label: u.name, value: u.id })) ?? [],
        },
        reasonField('交接原因'),
        commentField('已完成工作', 'done', initial?.done),
        commentField('剩余工作', 'remaining', initial?.remaining),
      ]}
      submit={(v) =>
        handoverService.create({
          taskId: t.id,
          expectedVersion: t.version,
          toId: v.toId,
          reason: v.reason,
          done: v.done,
          remaining: v.remaining,
        })
      }
      success="交接申请已发出"
    >
      接收护士确认前，您仍是当前责任人。
    </Command>
  )
}
export function ContactActions({ t, draft }: { t: TaskView; draft?: string }) {
  const me = useMe()
  if (!me.permissions.includes('contact.create') || t.ownerId !== me.id || t.status !== 'IN_PROGRESS')
    return null
  const cmd = (label: string, kind: 'REMINDER' | 'EXCEPTION' | 'PHONE', initial?: string) => (
    <Command
      label={label}
      fields={[
        commentField(
          kind === 'REMINDER'
            ? '患者可见的提醒内容'
            : kind === 'EXCEPTION'
              ? '提交给主管医生的异常情况'
              : '回访内容及结果',
          'content',
          initial,
        ),
      ]}
      submit={(v) =>
        contactService.create({ taskId: t.id, kind, content: v.content, expectedVersion: t.version })
      }
      success={label + '成功'}
    />
  )
  return (
    <>
      {!draft && cmd('回访登记', 'PHONE')}
      {cmd(
        '提醒患者',
        'REMINDER',
        draft ??
          t.patient.name +
            '，请按计划于 ' +
            (t.appointment?.date ?? periodText(t.plan.period)) +
            ' 完成' +
            t.plan.exam +
            '复查，检查后请上传报告。',
      )}
      {!draft && cmd('提交异常', 'EXCEPTION')}
    </>
  )
}
export function Book({
  task: t,
  existing,
  compact,
}: {
  task: TaskView
  existing?: Appointment
  compact?: boolean
}) {
  const me = useMe()
  if (
    !me.permissions.includes('appointment.manage') ||
    t.ownerId !== me.id ||
    t.status !== 'IN_PROGRESS' ||
    t.appointmentId
  )
    return null
  if (existing)
    return (
      <Command
        label="关联已有预约"
        type={compact ? 'text' : 'primary'}
        submit={() =>
          appointmentService.link(existing.id, { taskId: t.id, expectedVersion: existing.version })
        }
      >
        确认关联 {existing.date} · {existing.hospital} 的现有预约？
      </Command>
    )
  return (
    <Command
      type={compact ? 'text' : 'primary'}
      label="登记预约"
      fields={[
        { key: 'date', label: '预约日期', type: 'date' },
        {
          key: 'slot',
          label: '预约时段',
          options: ['08:30', '09:30', '10:30', '11:30', '13:30', '14:30', '15:30', '16:30'].map(
            (value) => ({ value, label: value }),
          ),
        },
        { key: 'hospital', label: '检查医院' },
      ]}
      submit={(v) =>
        appointmentService.book({
          taskId: t.id,
          expectedVersion: t.version,
          date: v.date,
          slot: v.slot,
          hospital: v.hospital,
        })
      }
      success="预约已登记"
    >
      <Info
        items={[
          ['患者', t.patient.name],
          ['有效计划', periodText(t.plan.period)],
          ['检查项目', t.plan.exam],
        ]}
      />
    </Command>
  )
}
export function CancelBooking({ a, compact }: { a: Appointment; compact?: boolean }) {
  const can = useCan('appointment.manage')
  return can ? (
    <Command
      type={compact ? 'text' : 'default'}
      status="danger"
      label="取消预约"
      fields={[reasonField('取消原因')]}
      submit={(v) => appointmentService.cancel(a.id, { expectedVersion: a.version, reason: v.reason })}
    />
  ) : null
}
export function ChangeActions({
  c,
}: {
  c: Pick<ChangeView, 'id' | 'version' | 'status' | 'needsDoctor' | 'desiredDate'>
}) {
  const me = useMe()
  const doctor = me.role === 'DOCTOR'
  if (
    doctor
      ? c.status !== 'PROCESSING' || !me.permissions.includes('followup.plan')
      : c.status !== 'PENDING' || !me.permissions.includes('appointment.manage')
  )
    return null
  const coordinate = !doctor && c.needsDoctor
  return (
    <div className="actions">
      <Command
        label={coordinate ? '提交医生审批' : '批准改期'}
        type="primary"
        fields={[commentField(coordinate ? '协调说明' : '处理意见')]}
        submit={(v) =>
          (coordinate ? appointmentService.coordinate : appointmentService.approve)(c.id, {
            expectedVersion: c.version,
            comment: v.comment,
          })
        }
      >
        {doctor
          ? '批准后，本轮计划和预约日期将调整至 ' +
            c.desiredDate +
            '。原公开安排将暂停显示。请核对新计划并重新发布安排，患者需重新确认收到。'
          : coordinate
            ? '申请日期 ' + c.desiredDate + ' 超出原医疗计划，需提交主管医生审批。批准前原预约仍有效。'
            : '原预约将调整至 ' + c.desiredDate + '。'}
      </Command>
      <Command
        label="拒绝改期"
        fields={[commentField('拒绝原因')]}
        submit={(v) => appointmentService.reject(c.id, { expectedVersion: c.version, comment: v.comment })}
      />
    </div>
  )
}
export function ChangeCard({ c, ownerId }: { c: RoundDetail['changes'][number]; ownerId?: string | null }) {
  const me = useMe()
  return (
    <Card title="改期申请" extra={<Status value={c.status} />}>
      <div className="section-grid mb">
        <div className="note-box">
          原预约
          <p>
            <b>{c.originalDate}</b>
          </p>
        </div>
        <div className="note-box tint" style={{ marginTop: 0 }}>
          患者希望日期
          <p>
            <b>{c.desiredDate}</b>
          </p>
        </div>
      </div>
      <Info
        items={[
          ['原因', c.reason],
          ['补充说明', c.notes],
          ['协调结果', c.response],
        ]}
      />
      <div className="mt">{(me.role === 'DOCTOR' || me.id === ownerId) && <ChangeActions c={c} />}</div>
    </Card>
  )
}
export function MaterialActions({ d, active }: { d: ReportView; active: boolean }) {
  const me = useMe(),
    action = useAction(),
    [opened, setOpened] = useState<{ id: string; version: number } | null>(null),
    [checked, setChecked] = useState(false)
  const [note, setNote] = useState('')
  const stale = !!opened && (opened.id !== d.current.id || opened.version !== d.version)
  function startCheck() {
    setChecked(false)
    setNote('')
    action.clear()
    setOpened({ id: d.current.id, version: d.version })
  }
  if (
    !active ||
    me.id !== d.ownerId ||
    !me.permissions.includes('report.verifyMaterials') ||
    !['SUBMITTED', 'PENDING_CHECK'].includes(d.status)
  )
    return null
  return (
    <div className="actions mt">
      <Button type="primary" onClick={startCheck}>
        核对材料
      </Button>
      <Command
        label="退回补充"
        fields={[reasonField('材料缺失说明')]}
        submit={(v) =>
          reportService.requestSupplement(d.id, { expectedVersion: d.version, reason: v.reason })
        }
      >
        请说明同次检查还缺哪些材料。退回不能更换医院、检查日期或关联任务。登记有误时，请向主管医生上报异常。
      </Command>
      <Modal
        title="材料核对"
        visible={!!opened}
        onCancel={() => setOpened(null)}
        confirmLoading={action.busy}
        okText="核对通过"
        okButtonProps={{ disabled: !checked || stale }}
        onOk={async () => {
          if (!checked || stale || !opened) return
          const ok = await action.run(
            () =>
              reportService.verify(d.id, {
                expectedVersion: opened.version,
                matches: true,
                comment: note.trim() || '已核对患者身份、项目、日期与附件完整性',
              }),
            '材料核对通过',
          )
          if (ok) setOpened(null)
        }}
      >
        <div className="stack">
          {stale && <Alert type="warning" content="材料已更新，请关闭后重新核对最新原件。" />}
          <Info
            items={[
              ['核对版本', d.code + ' · V' + d.current.version],
              ['患者', d.patient.name + ' · ' + d.patient.number],
              ['检查项目', d.exam],
              ['检查日期', d.examDate],
              ['附件', d.files.length + ' 份'],
            ]}
          />
          <Checkbox disabled={stale} checked={checked} onChange={setChecked}>
            身份匹配，检查项目、日期及材料完整
          </Checkbox>
          <Input.TextArea
            disabled={stale}
            value={note}
            onChange={setNote}
            placeholder="材料核对备注（选填）"
          />
        </div>
      </Modal>
    </div>
  )
}
export function SubmitReview({ r }: { r: RoundDetail }) {
  const me = useMe(),
    t = r.task
  if (
    !t ||
    me.id !== t.ownerId ||
    !me.permissions.includes('report.verifyMaterials') ||
    t.status !== 'IN_PROGRESS'
  )
    return null
  const docs = currentMaterials(r.reports)
  if (!docs.length || !docs.every((d) => d.status === 'VERIFIED')) return null
  return (
    <Command
      label="提交医生审核"
      type="primary"
      disabled={!!t.pendingHandover || t.needsSupplement}
      fields={[commentField('提交说明', 'comment', '材料已核对，请审核原随访对象及本轮完成依据。')]}
      submit={(v) =>
        followupTaskService.submitForReview(t.id, {
          expectedVersion: t.version,
          reportVersionIds: docs.map((d) => d.current.id),
          comment: v.comment,
        })
      }
      success="已提交主管医生审核"
    >
      本次提交 {docs.map((d) => d.code + ' V' + d.current.version).join('、')}。
    </Command>
  )
}
export function NurseToolbar({ r }: { r: RoundDetail }) {
  const t = r.task,
    navigate = useNavigate(),
    me = useMe()
  if (!t || me.role !== 'NURSE') return null
  if (t.status === 'PENDING_ACCEPTANCE') return <Accept task={t} />
  if (t.ownerId !== me.id || t.status !== 'IN_PROGRESS') return null
  const existing = r.matchedBooking ?? r.appointments.find((a) => a.status === 'BOOKED')
  return (
    <div className="stack">
      {t.pendingHandover && (
        <Alert content={'交接待 ' + t.pendingHandover.toName + ' 接收，您仍负责本任务。'} />
      )}
      <div className="actions">
        {!r.examinedAt &&
          (r.matchedBooking === null ? (
            <Alert type="warning" content="多条预约可能匹配，请主管医生核实本轮预约" />
          ) : (
            <Book task={t} existing={existing} />
          ))}
        <ContactActions t={t} />
        {me.permissions.includes('report.verifyMaterials') && (
          <Button onClick={() => navigate('/nurse/upload?round=' + r.id)}>补充材料</Button>
        )}
        <HandoverButton t={t} />
        <SubmitReview r={r} />
      </div>
    </div>
  )
}
export function ChooseTask({
  tasks,
  onPick,
  label,
}: {
  tasks: TaskView[]
  onPick: (t: TaskView) => void
  label: string
}) {
  const [show, setShow] = useState(false)
  const [form] = Form.useForm()
  return (
    <>
      <Button type="primary" onClick={() => setShow(true)}>
        {label}
      </Button>
      <Modal
        title="选择执行中的任务"
        visible={show}
        onCancel={() => setShow(false)}
        onOk={() => form.submit()}
      >
        <Form
          form={form}
          layout="vertical"
          onSubmit={(b) => {
            const t = tasks.find((t) => t.id === b.taskId)
            if (t) {
              setShow(false)
              onPick(t)
            }
          }}
        >
          <Form.Item
            field="taskId"
            label="关联随访任务"
            rules={[{ required: true, message: '请选择一项任务' }]}
          >
            <Select
              showSearch
              placeholder="检索患者与复查对象"
              options={tasks.map((t) => ({
                value: t.id,
                label: t.patient.name + ' · ' + t.target.label + ' · ' + periodText(t.plan.period),
              }))}
            />
          </Form.Item>
        </Form>
      </Modal>
    </>
  )
}
