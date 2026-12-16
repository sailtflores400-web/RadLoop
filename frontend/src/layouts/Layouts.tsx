import type { ReactNode } from "react";

import { Brand } from "../Brand";
import { Art, PatientTop } from "../Shared";
import { useSession } from "../app/session";
export function AuthLayout({
  staff,
  children,
}: {
  staff: boolean;
  children: ReactNode;
}) {
  return (
    <div className="access-root">
      <div className="access-head">
        <Brand />
        <span className="access-flag">本地联调</span>
      </div>
      <div className="access-shell">
        <div className="access-story">
          <Art />
          <strong>{staff ? "影像随访工作台" : "我的影像随访"}</strong>
          <span>
            {staff
              ? "核对报告依据，跟进每一轮复查。"
              : "查看复查安排，提交反馈，了解办理进度。"}
          </span>
        </div>
        <div className="access-main">{children}</div>
      </div>
    </div>
  );
}
export function PatientLayout({ children }: { children: ReactNode }) {
  const { logout } = useSession();
  return (
    <div className="patient-app">
      <PatientTop exit={logout} />
      <div className="pt-body">
        <div className="pt-meta">患者端 · 虚构资料</div>
        <h1>我的随访</h1>
        {children}
      </div>
    </div>
  );
}
