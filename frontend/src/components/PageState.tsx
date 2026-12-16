
import { Button, Spin } from "@arco-design/web-react";
const messages: Record<number, string> = {
  401: "登录失效或凭据不正确",
  403: "无权执行此操作，已刷新",
  409: "状态已变化，请重新核对",
  422: "请检查输入格式",
  429: "操作频繁，请稍后重试",
};
export function errorText(e: unknown) {
  return messages[Number(e)] || "服务暂时不可用，请稍后重试";
}
export function PageState({
  error,
  retry,
  empty,
}: {
  error?: unknown;
  retry?: () => void;
  empty?: string;
}) {
  if (empty)
    return (
      <div role="status" className="panel livepad">
        {empty}
      </div>
    );
  return (
    <div className="panel livepad" role={error ? "alert" : "status"}>
      {error ? (
        <>
          <p>{errorText(error)}</p>
          <Button onClick={retry}>重新加载</Button>
        </>
      ) : (
        <Spin tip="正在读取" />
      )}
    </div>
  );
}
