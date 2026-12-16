import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { Input, Button } from "@arco-design/web-react";
import { IconUser, IconLock } from "@arco-design/web-react/icon";
import { AuthLayout } from "../../layouts/Layouts";
import { useSession } from "../../app/session";
export function Login({ staff }: { staff: boolean }) {
  const { busy, write, refresh } = useSession();
  const [name, setName] = useState(""),
    [secret, setSecret] = useState("");
  const navigate = useNavigate();
  return (
    <AuthLayout staff={staff}>
      <form
        className="access-form"
        onSubmit={(e) => {
          e.preventDefault();
          write(
            staff
              ? {
                  path: "auth/login",
                  body: new URLSearchParams({
                    username: name,
                    password: secret,
                  }),
                }
              : { path: "rad/phone", body: { phone: name, code: secret } },
          );
        }}
      >
        <h1>{staff ? "工作人员登录" : "患者登录"}</h1>
        <p className="access-sub">
          {staff ? "请使用院内分配的账号登录。" : "请使用已登记的虚构手机号。"}
        </p>
        <label htmlFor="identity">{staff ? "工号" : "手机号"}</label>
        <Input
          id="identity"
          prefix={<IconUser />}
          value={name}
          onChange={(v) => {
            setName(v);
            setSecret("");
          }}
        />
        <label htmlFor="proof">{staff ? "密码" : "验证码"}</label>
        <Input
          id="proof"
          type="password"
          prefix={<IconLock />}
          value={secret}
          onChange={setSecret}
        />
        {!staff && (
          <Button
            disabled={busy}
            htmlType="button"
            onClick={() => write({ path: "rad/otp", body: { phone: name } })}
          >
            获取验证码
          </Button>
        )}
        <Button
          className="access-submit"
          type="primary"
          htmlType="submit"
          disabled={busy}
        >
          {staff ? "登录工作台" : "登录随访"}
        </Button>
      </form>
      <button
        disabled={busy}
        className="access-bottom"
        onClick={() => {
          navigate(staff ? "/login/patient" : "/login/staff", {
            replace: true,
          });
          refresh();
        }}
      >
        {staff ? "前往患者登录" : "院内工作人员登录"}
      </button>
    </AuthLayout>
  );
}
