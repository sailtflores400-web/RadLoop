import { useEffect, useState } from 'react'
import {
  Avatar,
  Badge,
  Breadcrumb,
  Button,
  Drawer,
  Dropdown,
  Menu,
  Modal,
  Tooltip,
} from '@arco-design/web-react'
import {
  IconDown,
  IconLock,
  IconMenuFold,
  IconMenuUnfold,
  IconNotification,
  IconPoweroff,
  IconSafe,
  IconSwap,
  IconUser,
} from '@arco-design/web-react/icon'
import { Link, Outlet, useLocation, useNavigate } from 'react-router-dom'
import { Brand } from '@/components/common/Brand'
import { roleNames, type Role } from '@/contracts/base'
import { useAction, useData, client } from '@/hooks/data'
import { authService, notificationService } from '@/services'
import { useMe, useSession } from '@/stores/session'
import { basePath, menuFor, toPath } from '@/router/navigation'
import { mockEnabled } from '@/app/config'
import { PasswordForm, useLogout } from '@/pages/auth/Account'

export function useUnread() {
  return (
    useData('unread', () => notificationService.list({ pageSize: 1, status: 'UNREAD' }), null, true, 30000)
      .data?.total ?? 0
  )
}
function AccountMenu() {
  const me = useMe(),
    navigate = useNavigate(),
    action = useAction(),
    logout = useLogout()
  const [password, setPassword] = useState(false)
  function click(key: string) {
    if (key === 'profile') navigate(toPath(me, 'profile'))
    if (key === 'password') setPassword(true)
    if (key === 'logout') void logout()
    if (me.roles.includes(key as Role) && key !== me.role)
      void action.run(
        () => authService.switchRole({ role: key as Role }),
        '身份已切换',
        (session) => {
          client.clear()
          useSession.getState().open(session.token)
          navigate('/', { replace: true })
        },
      )
  }
  return (
    <>
      <Dropdown
        trigger="click"
        position="br"
        droplist={
          <Menu onClickMenuItem={click} style={{ minWidth: 164 }}>
            <Menu.Item key="profile">
              <IconUser />
              个人信息
            </Menu.Item>
            <Menu.Item key="password">
              <IconLock />
              修改密码
            </Menu.Item>
            {me.roles
              .filter((r) => r !== me.role)
              .map((r) => (
                <Menu.Item key={r}>
                  <IconSwap />
                  切换为{roleNames[r]}
                </Menu.Item>
              ))}
            <Menu.Item key="logout">
              <IconPoweroff />
              退出登录
            </Menu.Item>
          </Menu>
        }
      >
        <button className="account-toggle" aria-label="账号菜单">
          <Avatar size={34} className="person">
            {me.name.slice(0, 1)}
          </Avatar>
          <span className="who">
            <b>{me.name}</b>
            <small>{roleNames[me.role]}</small>
          </span>
          <IconDown />
        </button>
      </Dropdown>
      <Modal
        visible={password}
        title="修改密码"
        footer={null}
        unmountOnExit
        onCancel={() => setPassword(false)}
      >
        <PasswordForm onDone={() => setPassword(false)} />
      </Modal>
    </>
  )
}
export default function StaffLayout() {
  const me = useMe(),
    menu = menuFor(me),
    navigate = useNavigate(),
    loc = useLocation(),
    count = useUnread()
  const [fold, setFold] = useState(false),
    [drawer, setDrawer] = useState(false)
  const [mobile, setMobile] = useState(window.innerWidth < 940)
  useEffect(() => {
    const resize = () => setMobile(window.innerWidth < 940)
    window.addEventListener('resize', resize)
    return () => window.removeEventListener('resize', resize)
  }, [])
  const key = loc.pathname.split('/')[2] || ''
  const section =
    menu.find((n) => n.key === key)?.label ??
    ({ profile: '个人信息', messages: '消息中心', reports: '报告详情' } as Record<string, string>)[key] ??
    '详情'
  const side = (
    <>
      <Link to={basePath(me)} className="side-logo">
        <Brand compact={!mobile && fold} />
      </Link>
      <Menu
        className="main-menu"
        collapse={!mobile && fold}
        selectedKeys={[key || 'home']}
        onClickMenuItem={(item) => {
          setDrawer(false)
          navigate(toPath(me, item === 'home' ? '' : item))
        }}
      >
        {menu.map((n) => (
          <Menu.Item key={n.key || 'home'}>
            {n.icon}
            {n.label}
          </Menu.Item>
        ))}
      </Menu>
      {(!fold || mobile) && (
        <div className="side-bottom">
          <IconSafe />
          {mockEnabled ? '演示环境 · 模拟数据' : '医疗影像随访管理'}
        </div>
      )}
    </>
  )
  return (
    <div className={'staff' + (fold ? ' collapsed' : '')}>
      {mobile ? (
        <Drawer
          focusLock
          autoFocus
          unmountOnExit
          placement="left"
          visible={drawer}
          width={225}
          title={null}
          footer={null}
          className="side-drawer"
          onCancel={() => setDrawer(false)}
        >
          {side}
        </Drawer>
      ) : (
        <aside className="sidebar">{side}</aside>
      )}
      <header className="topbar">
        <div className="row">
          <Button
            type="text"
            className="toolbar-icon"
            aria-label="切换导航"
            onClick={() => (mobile ? setDrawer(true) : setFold(!fold))}
            icon={mobile || fold ? <IconMenuUnfold /> : <IconMenuFold />}
          />
          <Breadcrumb>
            <Breadcrumb.Item>
              <Link to={basePath(me)}>{roleNames[me.role]}工作台</Link>
            </Breadcrumb.Item>
            <Breadcrumb.Item>{section}</Breadcrumb.Item>
          </Breadcrumb>
        </div>
        <div className="row toolbar-right">
          <Tooltip content="消息中心">
            <Button
              aria-label="消息中心"
              type="text"
              className="toolbar-icon"
              onClick={() => navigate(toPath(me, 'messages'))}
            >
              <Badge count={count} maxCount={99} offset={[3, -1]}>
                <IconNotification />
              </Badge>
            </Button>
          </Tooltip>
          <i />
          <AccountMenu />
        </div>
      </header>
      <main className="staff-content">
        <div key={loc.pathname} className="fade">
          <Outlet />
        </div>
      </main>
    </div>
  )
}
