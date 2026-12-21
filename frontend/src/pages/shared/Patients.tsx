import { mockEnabled } from '@/app/config'
import {
  NewPatient,
  BindingTicket,
  RecordActions,
  Coordination,
} from '@/components/business/ArchiveActions'
import { Avatar, Button, Card, Tabs, Tag } from '@arco-design/web-react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { useMe } from '@/stores/session'
import { useData, useList } from '@/hooks/data'
import { contactService, patientService } from '@/services'
import { DataTable, PageTitle, col, Info } from '@/components/common/Views'
import { Async } from '@/pages/exception/Exception'
import type { Patient } from '@/contracts/access'
import type { Output } from '@/contracts/api'
import { fmt } from '@/utils/period'
import { options, label } from '@/utils/labels'
import { Cases } from '@/pages/doctor/Cases'
import { Findings } from '@/pages/doctor/Audit'
import { AppointmentList } from '@/pages/nurse/Appointments'
import { FeedbackPage } from '@/pages/nurse/Feedback'
import { Reports } from './Reports'
import { Responsibilities } from '@/components/business/Responsibilities'
import { Rounds } from './Followups'
import { basePath } from '@/router/navigation'
// The archive summarizes sources across targets, without the proposed follow-up period.
const ledgerLabels = {
  AVAILABLE: '台账来源可用',
  PARTIAL: '台账部分覆盖',
  UNAVAILABLE: '台账未核实或不可用',
} satisfies Record<Patient['ledger'], string>
function LedgerSummary({ status }: { status: Patient['ledger'] }) {
  return <Tag color={status === 'PARTIAL' ? 'orange' : undefined}>{ledgerLabels[status]}</Tag>
}
export function Patients() {
  const me = useMe(),
    navigate = useNavigate(),
    list = useList('patients', patientService.list)
  return (
    <div className="stack">
      <PageTitle title="患者管理" sub={me.departmentName}>
        {!mockEnabled && me.permissions.includes('report.medicalReview') && (
          <Button onClick={() => navigate('/doctor/imports')}>数据导入</Button>
        )}
        {!mockEnabled && me.permissions.includes('caseSheet.create') && <NewPatient />}
      </PageTitle>
      {!mockEnabled && me.role === 'DOCTOR' && <Coordination />}
      <DataTable<Patient>
        state={list}
        filters={{
          placeholder: '姓名、档案编号或手机号',
          statuses: Object.entries(ledgerLabels).map(([value, label]) => ({ value, label })),
          kinds: options('男', '女'),
          kindLabel: '性别',
        }}
        width={1110}
        columns={[
          col('档案编号', (p) => <Link to={basePath(me) + '/patients/' + p.id}>{p.number}</Link>, 124),
          col(
            '患者',
            (p) => (
              <div className="row">
                <Avatar size={28} className="person">
                  {p.name[0]}
                </Avatar>
                {p.name}
              </div>
            ),
            126,
          ),
          col('性别 / 年龄', (p) => p.sex + ' · ' + p.age + ' 岁', 110),
          col('主管医生', (p) => p.doctorName, 104),
          col('责任护士', (p) => p.nurseNames.join('、') || '—', 110),
          col('任务台账', (p) => <LedgerSummary status={p.ledger} />, 162),
          col('跟进说明', (p) => p.notes),
          col(
            '操作',
            (p) => (
              <Button type="text" onClick={() => navigate(basePath(me) + '/patients/' + p.id)}>
                查看档案
              </Button>
            ),
            110,
          ),
        ]}
      />
    </div>
  )
}
function Contacts({ id }: { id: string }) {
  const list = useList('contacts', contactService.list, { patientId: id })
  return (
    <DataTable<Output<'contacts'>['items'][number]>
      state={list}
      title="历史回访"
      width={720}
      columns={[
        col('回访时间', (r) => fmt(r.createdAt), 175),
        col('回访人', (r) => r.author, 100),
        col('方式', (r) => label(r.kind), 115),
        col('回访内容', (r) => r.content),
      ]}
    />
  )
}
export function PatientDetail() {
  const { id = '' } = useParams(),
    [search, set] = useSearchParams(),
    me = useMe()
  const query = useData('patient', () => patientService.getById(id), id)
  const has = (permission: (typeof me.permissions)[number]) => me.permissions.includes(permission)
  return (
    <Async query={query}>
      {(p) => (
        <div className="stack">
          <PageTitle title="患者档案" back={basePath(me) + '/patients'}>
            {has('caseSheet.create') && <Link to={'/doctor/cases/new?patientId=' + p.id}>新建病例单</Link>}
            {has('followup.plan') && (
              <Link to={'/doctor/followups/new?patientId=' + p.id}>新建随访计划</Link>
            )}
          </PageTitle>
          <Card>
            <div className="wrap">
              <Avatar className="person" size={54}>
                {p.name[0]}
              </Avatar>
              <div className="grow">
                <div className="row">
                  <h2>{p.name}</h2>
                  <Tag>{p.number}</Tag>
                  <LedgerSummary status={p.ledger} />
                  <span className="small muted">覆盖范围按目标和建议时段分别核实</span>
                </div>
                <span className="muted">
                  {p.sex}　{p.age} 岁　 ·　{p.departmentName}　 ·　主管医生 {p.doctorName}
                </span>
              </div>
            </div>
          </Card>
          <div className="view-tabs">
            <Tabs
              activeTab={search.get('tab') ?? 'info'}
              onChange={(v) => set({ tab: v }, { replace: true })}
              destroyOnHide
            >
              <Tabs.TabPane key="info" title="基本信息">
                {!mockEnabled && has('caseSheet.create') && (
                  <div className="actions mb">
                    <BindingTicket patient={p} />
                  </div>
                )}
                <Card title="档案信息">
                  <Info
                    columns={2}
                    items={[
                      ['患者姓名', p.name],
                      ['联系电话', p.phone],
                      ['档案编号', p.number],
                      ['主管医生', p.doctorName],
                      ['责任护士', p.nurseNames.join('、')],
                      ['过敏史', p.allergies],
                      ['建档时间', fmt(p.createdAt)],
                      ['随访说明', p.notes],
                    ]}
                  />
                </Card>
                {has('patient.read') && (me.role === 'DOCTOR' || has('followup.read')) && (
                  <Responsibilities patient={p} />
                )}
                {!mockEnabled && me.role === 'DOCTOR' && <RecordActions patient={p} />}
              </Tabs.TabPane>
              {has('caseSheet.read') && (
                <Tabs.TabPane key="cases" title="病例单">
                  <Cases patientId={id} />
                </Tabs.TabPane>
              )}
              {has('report.read') && (
                <Tabs.TabPane key="reports" title="检查报告">
                  <Reports patientId={id} />
                </Tabs.TabPane>
              )}
              {has('followup.read') && (
                <Tabs.TabPane key="plans" title="随访计划">
                  <Rounds patientId={id} />
                </Tabs.TabPane>
              )}
              {has('appointment.read') && (
                <Tabs.TabPane key="appointments" title="预约记录">
                  <AppointmentList patientId={id} />
                </Tabs.TabPane>
              )}
              {has('feedback.manage') && (
                <Tabs.TabPane key="feedback" title="回访反馈">
                  <div className="stack">
                    <FeedbackPage patientId={id} />
                    <Contacts id={id} />
                  </div>
                </Tabs.TabPane>
              )}
              {has('audit.read') && (
                <Tabs.TabPane key="audit" title="AI 核查">
                  <Findings patientId={id} />
                </Tabs.TabPane>
              )}
            </Tabs>
          </div>
        </div>
      )}
    </Async>
  )
}
