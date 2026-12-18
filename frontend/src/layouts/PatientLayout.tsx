import { Avatar, Badge, Button } from '@arco-design/web-react'
import { IconLeft, IconNotification } from '@arco-design/web-react/icon'
import { Link, Outlet, useLocation, useNavigate } from 'react-router-dom'
import { Brand } from '@/components/common/Brand'
import { menuFor, toPath } from '@/router/navigation'
import { useMe } from '@/stores/session'
import { useUnread } from './StaffLayout'
import '@/styles/patient.css'
const sections: Record<string, string> = {
  cases: '我的病例单',
  followups: '我的随访',
  messages: '消息中心',
  profile: '我的',
  feedback: '联系医护',
  upload: '上传报告',
  reschedule: '申请改期',
}
export default function PatientLayout() {
  const me = useMe(),
    count = useUnread(),
    navigate = useNavigate(),
    loc = useLocation()
  const key = loc.pathname.split('/')[2] || ''
  return (
    <div className="patient-shell" data-section={key}>
      <header className="patient-top between">
        {key ? (
          <div className="row">
            <Button
              aria-label="返回"
              type="text"
              onClick={() => (window.history.state?.idx ? navigate(-1) : navigate('/patient'))}
              icon={<IconLeft />}
            />
            <h3>{sections[key] ?? '随访详情'}</h3>
          </div>
        ) : (
          <Brand />
        )}
        <div className="row">
          <Link to="/patient/messages" aria-label="查看消息">
            <Badge count={count} dot>
              <IconNotification />
            </Badge>
          </Link>
          <Link to="/patient/profile" aria-label="我的资料">
            <Avatar size={34} className="person">
              {me.name[0]}
            </Avatar>
          </Link>
        </div>
      </header>
      <main key={loc.pathname} className="patient-content fade">
        <Outlet />
      </main>
      <nav className="bottom-nav">
        {menuFor(me).map((n) => (
          <Link to={toPath(me, n.key)} className={n.key === key ? 'selected' : ''} key={n.key}>
            {n.key === 'messages' ? (
              <Badge count={count} dot>
                {n.icon}
              </Badge>
            ) : (
              n.icon
            )}
            {n.label}
          </Link>
        ))}
      </nav>
    </div>
  )
}
