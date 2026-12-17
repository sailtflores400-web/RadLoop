import { useState } from 'react'
import { Button, Card, Drawer, Tag, Timeline } from '@arco-design/web-react'
import { IconHistory, IconPlus } from '@arco-design/web-react/icon'
import { Link, useParams, useNavigate } from 'react-router-dom'
import { caseSheetService, auditLogService } from '@/services'
import { useData, useList } from '@/hooks/data'
import { useMe } from '@/stores/session'
import { options } from '@/utils/labels'
import { fmt, periodText } from '@/utils/period'
import type { CaseView } from '@/contracts/clinical'
import { PageTitle, Status, Info, col, DataTable, Blank } from '@/components/common/Views'
import { Command, reasonField } from '@/components/forms/Command'
import { Async } from '@/pages/exception/Exception'
import { Metrics } from '@/components/business/Overview'
import { Attachments } from '@/components/business/Attachments'

function CaseActions({ row: r, detail = false }: { row: CaseView; detail?: boolean }) {
  const me = useMe(),
    navigate = useNavigate()
  const path = '/doctor/cases/' + r.id
  const can = (key: (typeof me.permissions)[number]) => me.permissions.includes(key)
  const type = detail ? 'primary' : 'text'
  return (
    <div className="actions">
      {!detail && <Link to={path}>查看</Link>}
      {r.status === 'DRAFT' && (
        <>
          {can('caseSheet.create') && <Link to={path + '/edit'}>编辑</Link>}
          {can('caseSheet.publish') && (
            <Command
              label="发布"
              type={type}
              title="发布病例单"
              submit={() => caseSheetService.publish(r.id, { expectedVersion: r.version })}
              success="已发布给患者"
            >
              确认将「{r.current.exam}」病例单发布给 {r.patient.name}？发布后可在随访管理中登记任务。
            </Command>
          )}
          {can('caseSheet.create') && (
            <Command
              label="删除"
              type="text"
              status="danger"
              title="删除草稿"
              submit={() => caseSheetService.deleteDraft(r.id, { expectedVersion: r.version })}
              done={() => {
                if (detail) navigate('/doctor/cases')
              }}
            >
              删除 {r.number} 的草稿后将无法恢复。
            </Command>
          )}
        </>
      )}
      {r.status === 'PUBLISHED' && (
        <>
          {can('caseSheet.correct') && <Link to={path + '/correct'}>更正</Link>}
          {can('caseSheet.publish') && (
            <Command
              label="撤回"
              type="text"
              status="danger"
              title="撤回已发布病例单"
              fields={[reasonField('撤回原因')]}
              submit={(v) =>
                caseSheetService.withdraw(r.id, { expectedVersion: r.version, reason: v.reason })
              }
            >
              撤回后患者将不能继续查看此病例单，原回执仍保留。
            </Command>
          )}
        </>
      )}
    </div>
  )
}
function CaseMetrics() {
  const stats = useData('case-metrics', async () => {
    const entries = await Promise.all(
      [{}, { status: 'DRAFT' }, { status: 'PUBLISHED' }, { kind: 'PENDING', status: 'PUBLISHED' }].map(
        (q) => caseSheetService.list({ ...q, pageSize: 1 }),
      ),
    )
    return entries.map((row, i) => ({
      label: ['病例单总数', '未发布草稿', '已发布', '患者待接收'][i],
      value: row.total,
      route: '',
      unit: '',
    }))
  })
  return stats.data ? <Metrics items={stats.data} /> : null
}
export function Cases({ patientId }: { patientId?: string }) {
  const me = useMe(),
    navigate = useNavigate()
  const state = useList('cases', caseSheetService.list, { patientId })
  const doctor = me.role === 'DOCTOR'
  const create = me.permissions.includes('caseSheet.create') && (
    <Button
      type="primary"
      icon={<IconPlus />}
      onClick={() => navigate('/doctor/cases/new' + (patientId ? '?patientId=' + patientId : ''))}
    >
      新建病例单
    </Button>
  )
  return (
    <div className="stack">
      {!patientId && (
        <>
          <PageTitle title="病例单管理">{create}</PageTitle>
          <CaseMetrics />
        </>
      )}
      {patientId && <div>{create}</div>}
      <DataTable<CaseView>
        state={state}
        width={doctor ? 1140 : 970}
        filters={{
          placeholder: '患者、编号或检查项目',
          statuses: options('DRAFT', 'PUBLISHED', 'WITHDRAWN'),
          kinds: [
            { value: 'PENDING', label: '待接收' },
            { value: 'ACKNOWLEDGED', label: '已接收' },
          ],
          kindLabel: '接收状态',
          date: true,
        }}
        columns={[
          col(
            '病例单编号',
            (r) => <Link to={'/' + me.role.toLowerCase() + '/cases/' + r.id}>{r.number}</Link>,
            162,
          ),
          col('患者', (r) => r.patient.name, 96),
          col('检查项目', (r) => r.current.exam, 115),
          col('主管医生', (r) => r.patient.doctorName, 95),
          col('创建日期', (r) => fmt(r.createdAt, 'YYYY-MM-DD'), 122),
          col('发布状态', (r) => <Status value={r.status} />, 100),
          col(
            '患者接收',
            (r) => (
              <Status value={r.receipt?.status}>{r.receipt?.status === 'PENDING' ? '待接收' : null}</Status>
            ),
            100,
          ),
          col(
            '随访状态',
            (r) => (r.taskStatus ? <Status value={r.taskStatus} /> : r.roundId ? '计划已确认' : '未关联'),
            118,
          ),
          col(
            '操作',
            (r) => (doctor ? <CaseActions row={r} /> : <Link to={'/nurse/cases/' + r.id}>查看</Link>),
            doctor ? 205 : 75,
          ),
        ]}
      />
    </div>
  )
}
export function CaseBody({ row: r }: { row: CaseView }) {
  const v = r.current
  return (
    <div className="stack">
      <Card title={v.exam} extra={<Tag>版本 V{v.version}</Tag>}>
        <Info
          columns={2}
          items={[
            ['患者', r.patient.name],
            ['档案编号', r.patient.number],
            ['检查科室', v.department],
            ['检查日期', v.examDate],
            ['主管医生', r.patient.doctorName],
            ['发布医生', r.publication?.publisherName],
            ['发布时间', fmt(r.publication?.createdAt)],
          ]}
        />
      </Card>
      <Card title="报告内容">
        <div className="pre">{v.content}</div>
        <Attachments files={r.files} />
      </Card>
      <Card title="医生意见">
        <div className="pre">{v.opinion}</div>
      </Card>
      <Card title="复查安排">
        <Info
          items={[
            ['复查对象', v.targetLabel],
            ['建议时间', periodText(v.period)],
            ['复查要求', v.requirements],
          ]}
        />
      </Card>
    </div>
  )
}
function History({ id }: { id: string }) {
  const query = useData('case-history', () => caseSheetService.getVersions(id), id)
  return (
    <Async query={query}>
      {(rows) => (
        <div className="stack">
          {rows.map((v) => (
            <Card
              key={v.id}
              title={'版本 V' + v.version + ' · ' + v.exam}
              extra={<Status value={v.publication?.status ?? 'DRAFT'} />}
            >
              <Info
                items={[
                  ['保存时间', fmt(v.createdAt)],
                  ['发布记录', v.publication?.id],
                  [
                    '接收状态',
                    v.receipt?.status === 'ACKNOWLEDGED'
                      ? '已接收 · ' + fmt(v.receipt.receivedAt)
                      : v.receipt
                        ? '待接收'
                        : '—',
                  ],
                  ['更正原因', v.reason],
                  ['报告内容', <div className="pre">{v.content}</div>],
                  ['医生意见', v.opinion],
                  ['建议时间', periodText(v.period)],
                  ['复查要求', v.requirements],
                ]}
              />
            </Card>
          ))}
        </div>
      )}
    </Async>
  )
}
function CaseLogs({ id }: { id: string }) {
  const logs = useData('case-logs', () => auditLogService.list({ keyword: id }), id)
  return (
    <Card title="操作记录">
      <Async query={logs}>
        {(d) =>
          d.items.length ? (
            <Timeline>
              {d.items.map((l) => (
                <Timeline.Item key={l.id} dotColor="blue" label={fmt(l.createdAt)}>
                  {l.actor} · {l.action}
                </Timeline.Item>
              ))}
            </Timeline>
          ) : (
            <Blank />
          )
        }
      </Async>
    </Card>
  )
}
export function CaseDetail() {
  const { id = '' } = useParams(),
    me = useMe()
  const [history, setHistory] = useState(false)
  const query = useData('case', () => caseSheetService.getById(id), id)
  const doctor = me.role === 'DOCTOR'
  return (
    <Async query={query}>
      {(r) => (
        <div className="stack">
          <PageTitle
            title="病例单详情"
            sub={r.number}
            back={doctor ? '/doctor/cases' : '/nurse/patients/' + r.patientId}
          >
            {doctor && (
              <>
                <Button icon={<IconHistory />} onClick={() => setHistory(true)}>
                  历史版本
                </Button>
                <CaseActions row={r} detail />
              </>
            )}
          </PageTitle>
          <div className="section-grid wide-left">
            <CaseBody row={r} />
            <div className="stack">
              <Card title="发布与接收">
                <Info
                  items={[
                    ['发布状态', <Status value={r.status} />],
                    ['发布时间', fmt(r.publication?.createdAt)],
                    [
                      '患者回执',
                      r.receipt ? (
                        <Status value={r.receipt.status}>
                          {r.receipt.status === 'PENDING' ? '待接收' : null}
                        </Status>
                      ) : null,
                    ],
                    ['接收时间', fmt(r.receipt?.receivedAt)],
                    ['最后更新', fmt(r.updatedAt)],
                  ]}
                />
              </Card>
              <Card title="关联随访">
                {r.roundId ? (
                  <div className="between">
                    <Status value={r.taskStatus ?? 'ACTIVE'}>{r.taskStatus ? null : '有效计划'}</Status>
                    <Link to={(doctor ? '/doctor/followups/' : '/nurse/tasks/') + r.roundId}>查看轮次</Link>
                  </div>
                ) : (
                  <div className="between">
                    <span className="muted">暂无关联计划</span>
                    {doctor && me.permissions.includes('followup.plan') && r.status === 'PUBLISHED' && (
                      <Link to={'/doctor/followups/new?caseId=' + r.id}>确认复查计划</Link>
                    )}
                  </div>
                )}
              </Card>
              {doctor && me.permissions.includes('log.read') && <CaseLogs id={r.id} />}
            </div>
          </div>
          <Drawer
            title="病例单历史版本"
            width={570}
            visible={history}
            onCancel={() => setHistory(false)}
            footer={null}
          >
            {history && <History id={r.id} />}
          </Drawer>
        </div>
      )}
    </Async>
  )
}
