import { mockEnabled } from '@/app/config'
import { archiveService } from '@/services'
import { useSession } from '@/stores/session'
import { client } from '@/hooks/data'
import { useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { Avatar, Button, Card, Drawer, Modal, Pagination, Radio, Tag } from '@arco-design/web-react'
import {
  IconCheck,
  IconLock,
  IconMessage,
  IconNotification,
  IconPoweroff,
  IconRight,
  IconSafe,
  IconUser,
} from '@arco-design/web-react/icon'
import { roleNames } from '@/contracts/base'
import type { AuditLog, Notification } from '@/contracts/operations'
import { useMe } from '@/stores/session'
import { routeGranted } from '@/router/navigation'
import { useList, useAction, useData } from '@/hooks/data'
import { auditLogService, notificationService, patientService, userService } from '@/services'
import { col, DataTable, PageTitle, Blank, Info, Status, Ellipsis } from '@/components/common/Views'
import { Command } from '@/components/forms/Command'
import { PasswordForm, useLogout } from '@/pages/auth/Account'
import { privacy } from '@/pages/auth/Login'
import { Async } from '@/pages/exception/Exception'
import { fmt } from '@/utils/period'
import { label, options } from '@/utils/labels'

export function Messages() {
  const me = useMe(),
    patient = me.role === 'PATIENT',
    action = useAction(),
    navigate = useNavigate()
  const list = useList('messages', notificationService.list)
  const [currentId, setCurrent] = useState<string>()
  const current = list.items.find((item) => item.id === currentId)
  const unreadOnly = list.params.status === 'UNREAD'
  function read(n: Notification) {
    if (!n.readAt)
      void action.run(() => notificationService.markRead(n.id, { expectedVersion: n.version }), '')
  }
  function open(n: Notification) {
    setCurrent(n.id)
    if (!unreadOnly) read(n)
  }
  function close() {
    setCurrent(undefined)
    if (current && unreadOnly) read(current)
  }
  const content = (
    <>
      <div className="between wrap mb">
        <Radio.Group
          type="button"
          size={patient ? 'small' : 'default'}
          value={list.params.status || 'ALL'}
          onChange={(status) => list.filter({ status: status === 'ALL' ? undefined : status })}
          options={[{ label: '全部', value: 'ALL' }, ...options('UNREAD', 'READ')]}
        />
        <Button
          type="text"
          size="small"
          icon={<IconCheck />}
          onClick={() => action.run(() => notificationService.readAll(), '已全部标记为已读')}
        >
          全部已读
        </Button>
      </div>
      <Async query={list.result}>
        {(d) => (
          <>
            {d.items.length ? (
              d.items.map((n) => (
                <button
                  key={n.id}
                  onClick={() => open(n)}
                  className={'message-item' + (!n.readAt ? ' unread' : '')}
                >
                  <i>{n.kind.includes('通知') ? <IconNotification /> : <IconMessage />}</i>
                  <span className="grow">
                    <span className="between">
                      <b className="clip">{n.title}</b>
                      <small className="soft">{fmt(n.createdAt, 'MM-DD HH:mm')}</small>
                    </span>
                    <span className="clip">{n.content}</span>
                  </span>
                </button>
              ))
            ) : (
              <Blank text="暂无消息" />
            )}
            {d.total > d.pageSize && <Pagination {...list.pagination} className="mt" size="small" />}
          </>
        )}
      </Async>
    </>
  )
  return (
    <div className="stack">
      {!patient && <PageTitle title="消息中心" />}
      <Card>{content}</Card>
      <Modal
        visible={!!current}
        title={current?.title}
        onCancel={close}
        okText="查看相关记录"
        okButtonProps={{ disabled: !current || !routeGranted(me, current.route) }}
        cancelText="关闭"
        onOk={() => {
          close()
          if (current?.route) navigate(current.route)
        }}
      >
        <p className="small soft mb">
          {current?.kind}　·　{fmt(current?.createdAt)}
        </p>
        <div className="pre">{current?.content}</div>
      </Modal>
    </div>
  )
}
export function Logs() {
  const admin = useMe().role === 'ADMIN'
  const state = useList('logs', auditLogService.list)
  const [selected, setSelected] = useState<AuditLog>()
  return (
    <div className="stack">
      <PageTitle
        title={admin ? '审计日志' : '操作记录'}
        sub={admin ? '按请求编号追踪账号、权限和业务操作' : '仅显示当前身份操作'}
      />
      <DataTable<AuditLog>
        state={state}
        filters={{
          placeholder: '人员、操作或请求编号',
          kinds: options('ACCOUNT', 'PERMISSION', 'CLINICAL', 'SYSTEM', 'AI', 'ERROR'),
          date: true,
        }}
        columns={[
          col('操作时间', (r) => fmt(r.createdAt, 'YYYY-MM-DD HH:mm:ss'), 192),
          col('操作人员', (r) => r.actor, 115),
          col('身份', (r) => roleNames[r.role], 82),
          col('类别', (r) => <Status value={r.category} />, 110),
          col('操作内容', (r) => r.action),
          col('关联记录', (r) => <Ellipsis text={r.resource || '—'} width={160} />),
          col(
            '操作',
            (r) => (
              <Button type="text" onClick={() => setSelected(r)}>
                详情
              </Button>
            ),
            76,
          ),
        ]}
      />
      <Drawer
        title="操作详情"
        width={470}
        visible={!!selected}
        footer={null}
        onCancel={() => setSelected(undefined)}
      >
        {selected && (
          <Card>
            <Info
              items={[
                ['操作人员', selected.actor],
                ['操作身份', roleNames[selected.role]],
                ['时间', fmt(selected.createdAt, 'YYYY-MM-DD HH:mm:ss')],
                ['分类', label(selected.category)],
                ['操作', selected.action],
                ['记录编号', selected.resource],
                ['请求编号', selected.requestId],
                ['备注', selected.details],
              ]}
            />
          </Card>
        )}
      </Drawer>
    </div>
  )
}
export function Profile() {
  const me = useMe(),
    logout = useLogout(),
    [password, setPassword] = useState(false)
  const patient = me.role === 'PATIENT'
  const profile = useData(
    'patient',
    () => patientService.getById(me.patientId!),
    me.patientId,
    patient && !!me.patientId,
  )
  const [panel, setPanel] = useState('')
  return (
    <div className="stack">
      {!patient && <PageTitle title="个人信息" />}
      <Card>
        <div className="row">
          <Avatar size={58} className="person">
            {me.name[0]}
          </Avatar>
          <div className="grow">
            <h2>{me.name}</h2>
            <span className="muted">
              {patient ? me.phone : me.departmentName + ' · ' + roleNames[me.role]}
            </span>
          </div>
          {patient ? <Tag color="green">已绑定档案</Tag> : <Tag color="green">在用账号</Tag>}
        </div>
      </Card>
      {patient ? (
        <>
          <Card>
            {!mockEnabled && (
              <Command
                label="解除档案绑定"
                status="danger"
                fields={[{ key: 'reason', label: '解除原因' }]}
                submit={(v) => archiveService.unbind({ expectedVersion: me.version, reason: v.reason })}
                done={() => {
                  useSession.getState().clear()
                  client.clear()
                }}
              >
                解除后需重新核验并登录。
              </Command>
            )}
            <div className="profile-links">
              {['个人资料', '档案绑定', '医护人员', '历史随访', '账号安全', '隐私说明', '帮助与反馈']
                .filter((item) => item !== '历史随访' || me.permissions.includes('followup.read'))
                .map((item) =>
                  item === '历史随访' ? (
                    <Link to="/patient/followups?status=COMPLETED" key={item}>
                      {item}
                      <IconRight />
                    </Link>
                  ) : (
                    <button key={item} onClick={() => (item === '隐私说明' ? privacy() : setPanel(item))}>
                      {item}
                      <IconRight />
                    </button>
                  ),
                )}
            </div>
          </Card>
          <Modal title={panel} visible={!!panel} footer={null} onCancel={() => setPanel('')}>
            <Async query={profile}>
              {(p) =>
                panel === '账号安全' ? (
                  <p>使用绑定的手机号 {me.phone} 和短信验证码登录。手机号变更需联系医院核实身份。</p>
                ) : panel === '帮助与反馈' ? (
                  <div className="stack">
                    <p>如需调整预约，请在随访详情申请改期。报告提交后由责任护士核对，再交医生审核。</p>
                    {routeGranted(me, '/patient/feedback') && <Link to="/patient/feedback">联系医护</Link>}
                  </div>
                ) : panel === '医护人员' ? (
                  <Info
                    items={[
                      ['主管医生', p.doctorName],
                      ['科室', p.departmentName],
                      [
                        '责任护士',
                        routeGranted(me, '/patient/followups') ? (
                          <Link to="/patient/followups">按随访安排查看</Link>
                        ) : (
                          '请联系科室核实'
                        ),
                      ],
                    ]}
                  />
                ) : (
                  <Info
                    items={[
                      ['姓名', p.name],
                      ['性别', p.sex],
                      ['年龄', p.age + ' 岁'],
                      ['手机号', me.phone],
                      ['档案编号', p.number],
                      ['绑定状态', <Status value="VERIFIED">已绑定</Status>],
                    ]}
                  />
                )
              }
            </Async>
          </Modal>
        </>
      ) : (
        <>
          <Card
            title={
              <span>
                <IconUser />
                　账号资料
              </span>
            }
          >
            <Info
              columns={2}
              items={[
                ['姓名', me.name],
                ['员工账号', me.account],
                ['手机号', me.phone],
                ['授权身份', me.roles.map((k) => roleNames[k]).join('、')],
                ['所属科室', me.departmentName],
                ['数据范围', label(me.scope)],
              ]}
            />
            <div className="actions mt">
              <Command
                label="修改手机号"
                fields={[{ key: 'phone', label: '手机号', initial: me.phone ?? '' }]}
                submit={(v) => userService.updateProfile({ expectedVersion: me.version, phone: v.phone })}
              />
              <Button icon={<IconLock />} onClick={() => setPassword(true)}>
                修改密码
              </Button>
            </div>
          </Card>
          <Card
            title={
              <span>
                <IconSafe />
                　会话安全
              </span>
            }
          >
            <Info
              items={[
                ['到期时间', fmt(me.expiresAt)],
                ['访问控制', '按当前身份、授权范围与任务责任验证请求。'],
              ]}
            />
          </Card>
        </>
      )}
      <Button long={patient} size="large" icon={<IconPoweroff />} status="danger" onClick={logout}>
        退出登录
      </Button>
      <Modal
        visible={password}
        unmountOnExit
        title="修改密码"
        footer={null}
        onCancel={() => setPassword(false)}
      >
        <PasswordForm onDone={() => setPassword(false)} />
      </Modal>
    </div>
  )
}
