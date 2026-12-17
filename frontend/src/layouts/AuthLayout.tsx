import type { ReactNode } from 'react'
import { IconSafe, IconScan, IconUserGroup } from '@arco-design/web-react/icon'
import { Brand } from '@/components/common/Brand'
import illustration from '@/assets/imaging.svg'
import '@/styles/auth.css'
export default function AuthLayout({ children }: { children: ReactNode }) {
  return (
    <main className="auth">
      <section className="auth-intro">
        <Brand />
        <div className="intro-main">
          <img className="imaging" src={illustration} alt="胸部影像与复查报告核对示意图" />
          <h1>让每一次随访都有迹可循</h1>
          <p>医疗影像随访管理与智能核查系统</p>
          <div className="features">
            <span>
              <IconScan />
              智能报告核查
            </span>
            <span>
              <IconUserGroup />
              医患协同管理
            </span>
            <span>
              <IconSafe />
              安全与权限保障
            </span>
          </div>
        </div>
        <footer>
          Powered by SGLang <b>·</b> RadLoop
        </footer>
      </section>
      <section className="auth-content">
        <div className="auth-box">
          <div className="mobile-brand">
            <Brand />
          </div>
          {children}
        </div>
      </section>
    </main>
  )
}
