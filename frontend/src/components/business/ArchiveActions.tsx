import { useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { Alert, Button, Card, Modal, Typography } from '@arco-design/web-react'
import { Command, commentField, reasonField } from '@/components/forms/Command'
import { useCan, useMe } from '@/stores/session'
import { useAction, useData } from '@/hooks/data'
import { archiveService, followupTargetService, documentService, userService } from '@/services'
import type { Patient } from '@/contracts/access'
import type { HttpOutput } from '@/contracts/phase2'
import { fmt, periodText } from '@/utils/period'

export function NewPatient() {
  const navigate = useNavigate()
  return (
    <Command
      type="primary"
      label="新建档案"
      title="核对档案编号并建档"
      fields={[
        { key: 'number', label: '档案编号' },
        { key: 'name', label: '患者姓名' },
        { key: 'phone', label: '核验手机号', max: 11 },
        { key: 'sex', label: '性别', options: ['女', '男'].map((label) => ({ label, value: label })) },
        { key: 'age', label: '年龄', max: 3 },
        { key: 'allergies', label: '过敏史', optional: true },
        { ...commentField('随访说明', 'notes'), optional: true },
      ]}
      submit={(v) =>
        archiveService.create({
          number: v.number.trim(),
          name: v.name.trim(),
          sex: v.sex === '女' ? '女' : '男',
          age: Number(v.age),
          phone: v.phone,
          notes: v.notes || '',
          allergies: v.allergies || '',
        })
      }
      done={(r) => navigate('/doctor/patients/' + r.id)}
      success="已建档并登记主管责任"
    >
      请先按医院档案编号检索，确认未重复建档。仅录入虚构资料。
    </Command>
  )
}

export function Coordination() {
  const me = useMe()
  const allowed = useCan('patient.transfer') && me.managedDepartments.includes(me.departmentId ?? '')
  const queue = useData('coordination', () => archiveService.coordination(), null, allowed)
  const doctors = useData('coordinators', () => userService.staffOptions('DOCTOR'), null, allowed)
  const canAssign = useCan('followup.assign') && allowed
  const work = useData('assignment-queue', () => archiveService.assignmentQueue(), null, canAssign)
  const nurses = useData(
    'coordination-nurses',
    () => userService.staffOptions('NURSE'),
    null,
    canAssign && !!work.data?.length,
  )
  if (queue.isError || work.isError)
    return <Alert type="error" content="协调队列读取失败，请刷新后重试。" />
  return (
    <>
      {!!queue.data?.length && (
        <Card title="科室协调 · 待指定主管">
          {queue.data.map((p) => (
            <div className="between" key={p.id}>
              <span>档案尾号 {p.numberSuffix}</span>
              <Command
                label="指定主管"
                fields={[
                  {
                    key: 'doctorId',
                    label: '本科医生',
                    options: doctors.data?.items.map((d) => ({ value: d.id, label: d.name })) ?? [],
                  },
                  reasonField(),
                ]}
                submit={(v) =>
                  archiveService.takeCase(p.id, {
                    doctorId: v.doctorId,
                    expectedVersion: p.version,
                    reason: v.reason,
                  })
                }
              />
            </div>
          ))}
        </Card>
      )}
      {!!work.data?.length && (
        <Card title="科室协调 · 签收前重派">
          {work.data.map((t) => (
            <div className="between" key={t.id}>
              <span>
                档案尾号 {t.numberSuffix} · {periodText(t.period)} · {t.assigned ? '待签收' : '退回值守'}
              </span>
              <Command
                label="重新分派"
                fields={[
                  {
                    key: 'nurseId',
                    label: '本科护士',
                    options: nurses.data?.items.map((n) => ({ value: n.id, label: n.name })) ?? [],
                  },
                  reasonField(),
                ]}
                submit={(v) =>
                  archiveService.reassign(t.id, {
                    nurseId: v.nurseId,
                    expectedVersion: t.version,
                    reason: v.reason,
                  })
                }
              />
            </div>
          ))}
        </Card>
      )}
    </>
  )
}

export function BindingTicket({ patient: p }: { patient: Patient }) {
  const action = useAction()
  const [opened, setOpened] = useState<{ id: string; version: number }>()
  const [ticket, setTicket] = useState<HttpOutput<'issueBinding'>>()
  const changed = !!opened && (opened.id !== p.id || p.version > (ticket?.version ?? opened.version))
  function close() {
    if (action.busy) return
    setOpened(undefined)
    setTicket(undefined)
    action.clear()
  }
  function confirm() {
    if (!opened || action.busy) return
    if (ticket || changed) return close()
    return action.run(async () => {
      const issued = await archiveService.issue(opened.id, { expectedVersion: opened.version })
      // Do not keep the single-use code in the mutation result cache.
      setTicket(issued)
    }, '')
  }
  return (
    <>
      <Button onClick={() => setOpened({ id: p.id, version: p.version })}>签发或重领绑定码</Button>
      <Command
        label="撤销凭据或解绑"
        status="danger"
        fields={[reasonField()]}
        submit={(v) => archiveService.revoke(p.id, { expectedVersion: p.version, reason: v.reason })}
      >
        已绑定患者的会话也将失效。
      </Command>
      <Modal
        title={ticket ? '一次性绑定凭据' : '签发或重领绑定码'}
        visible={!!opened}
        onCancel={close}
        onOk={confirm}
        confirmLoading={action.busy}
        maskClosable={false}
        okButtonProps={{ disabled: action.busy }}
        okText={ticket || changed ? '关闭' : '确认签发'}
        hideCancel={!!ticket || changed}
        unmountOnExit
      >
        {changed ? (
          <Alert type="warning" content="档案或绑定状态已变化，请关闭并重新核实。" />
        ) : ticket ? (
          <div className="stack">
            <Alert type="warning" content="请当面交付核验本人。关闭后不再显示，遗失需重领。" />
            <span>
              档案编号 {p.number} · 手机尾号 {p.phone.slice(-4)}
            </span>
            <Typography.Text copyable className="ticket-code">
              {ticket.code}
            </Typography.Text>
            <span>有效至 {fmt(ticket.expiresAt)}</span>
          </div>
        ) : (
          <>
            <p>仅供隔离演练。核对本人及档案预留手机号后签发，重领将立即废止旧凭据。</p>
            {action.error && <Alert type="error" content={action.error} />}
          </>
        )}
      </Modal>
    </>
  )
}

export function RecordActions({ patient: p }: { patient: Patient }) {
  const [submitted, setSubmitted] = useState('')
  const canTrack = useCan('todo.read')
  const canAudit = useCan('audit.read')
  const canRead = useCan('report.read')
  const targets = useData('targets', () => followupTargetService.forPatient(p.id), p.id)
  const reports = useData('documents', () => documentService.forPatient(p.id), p.id)
  const canPlan = useCan('followup.plan')
  const canMedical = useCan('report.medicalReview')
  const opts =
    targets.data?.items.map((t) => ({ value: t.id, label: t.label + ' · ' + t.identifier })) ?? []
  const target = { key: 'target', label: '随访目标', options: opts }
  const exam = { key: 'exam', label: '检查项目' }
  const hospital = { key: 'hospital', label: '检查医院' }
  const sources = reports.data?.items.filter((d) => d.kind === 'ORIGINAL') ?? []
  return (
    <Card title="档案操作">
      <div className="actions">
        {canPlan && (
          <Command
            label="建立随访目标"
            fields={[{ key: 'label', label: '对象名称' }, commentField('定位或鉴别依据', 'description')]}
            submit={(v) =>
              followupTargetService.create({ patientId: p.id, label: v.label, description: v.description })
            }
          >
            同部位不同病灶应分别建立目标，保留各自的定位依据。
          </Command>
        )}
        {canMedical && (
          <Command
            label="录入签署报告"
            fields={[
              { key: 'code', label: '文档编号' },
              {
                key: 'kind',
                label: '文档性质',
                initial: 'ORIGINAL',
                options: [
                  { value: 'ORIGINAL', label: '原始报告' },
                  { value: 'CONFIRMED', label: '正式会诊' },
                  { value: 'DISCUSSION', label: '讨论意见' },
                ],
              },
              { ...target, label: '关联随访目标（可多选）', multiple: true, optional: true },
              {
                key: 'parent',
                label: '会诊对照原件',
                optional: true,
                options: sources.map((d) => ({
                  value: d.current.id,
                  label: d.code + ' · V' + d.current.version,
                })),
              },
              exam,
              hospital,
              { key: 'date', label: '检查日期', type: 'date' },
              { key: 'signed', label: '签发时间（含时区）', placeholder: 'YYYY-MM-DDTHH:mm:ss+08:00' },
              { ...commentField('报告原文', 'content'), max: 5000 },
            ]}
            submit={(v, selections) =>
              archiveService.sign({
                patientId: p.id,
                code: v.code,
                exam: v.exam,
                hospital: v.hospital,
                examDate: v.date,
                signedAt: v.signed,
                content: v.content,
                kind: v.kind === 'ORIGINAL' ? 'ORIGINAL' : 'CONSULT',
                parentVersionId: v.parent || null,
                conclusion:
                  v.kind === 'ORIGINAL'
                    ? 'UNSPECIFIED'
                    : v.kind === 'CONFIRMED'
                      ? 'CONFIRMED'
                      : 'DISCUSSION',
                targetIds: selections.target ?? [],
              })
            }
            success="报告已提交，原文和签发版本已保存"
            done={(r) => setSubmitted(r.id)}
          >
            只录入虚构文字，去除姓名、档案号和联系方式。会诊替代须明确选择对应原件。
          </Command>
        )}
        {canPlan && (
          <Command
            label="核实执行台账"
            fields={[
              target,
              { key: 'source', label: '核验来源' },
              { key: 'start', type: 'date', label: '覆盖起日' },
              { key: 'end', type: 'date', label: '覆盖止日' },
              {
                key: 'status',
                label: '核验结果',
                options: [
                  { label: '来源正常且覆盖完整', value: 'AVAILABLE' },
                  { label: '覆盖不全', value: 'PARTIAL' },
                  { label: '来源不可用', value: 'UNAVAILABLE' },
                ],
              },
            ]}
            submit={(v) =>
              archiveService.ledger(v.target, {
                source: v.source,
                start: v.start,
                end: v.end,
                expectedVersion: targets.data!.items.find((t) => t.id === v.target)!.version,
                status:
                  v.status === 'AVAILABLE'
                    ? 'AVAILABLE'
                    : v.status === 'PARTIAL'
                      ? 'PARTIAL'
                      : 'UNAVAILABLE',
              })
            }
          >
            已核对该时段、该目标在来源系统的任务和预约记录后才可确认完整覆盖。
          </Command>
        )}
        {canPlan && (
          <Command
            label="录入独立预约"
            fields={[
              target,
              { key: 'code', label: '外部预约号' },
              exam,
              hospital,
              { key: 'date', label: '预约日期', type: 'date' },
              { key: 'slot', label: '时段' },
            ]}
            submit={(v) =>
              archiveService.book({
                code: v.code,
                patientId: p.id,
                targetId: v.target,
                exam: v.exam,
                hospital: v.hospital,
                date: v.date,
                slot: v.slot,
              })
            }
          />
        )}
      </div>
      {submitted && canMedical && canRead && reports.data?.items.some((d) => d.id === submitted) && (
        <Alert
          className="mt"
          type="success"
          content={
            <span>
              报告已提交。 <Link to={'/doctor/reports/' + submitted}>核对原文</Link>
              {canTrack && canAudit && (
                <>
                  {' '}
                  · <Link to="/doctor/todos">查看处理进度与待办</Link>
                </>
              )}
            </span>
          }
        />
      )}
      {targets.data?.items.map((t) => (
        <div className="note-box mt" key={t.id}>
          <b>
            {t.label} · {t.identifier}
          </b>
          　{t.description}
        </div>
      ))}
    </Card>
  )
}
