import {
  Avatar,
  Tag,
  Typography,
  Card,
  Divider,
  Space,
  Button,
} from "@arco-design/web-react";
import { useQuery } from "@tanstack/react-query";
import { useSession } from "@/app/session";
import { PageContainer } from "@/components/page/PageContainer";
const { Title } = Typography;
const roleName = {
  doctor: "主管医生",
  manager: "科室负责人",
  nurse: "随访护士",
  admin: "系统管理员",
  patient: "患者",
};
export function AdminHome() {
  const q = useQuery({
    queryKey: ["readiness"],
    queryFn: async ({ signal }) => {
      const response = await fetch("/health/ready", {
        signal,
        cache: "no-store",
      });
      if (
        !response.ok ||
        !response.headers.get("content-type")?.includes("application/json")
      )
        throw Error();
      if ((await response.json()).status !== "ready") throw Error();
      return true;
    },
    retry: false,
  });
  return (
    <PageContainer title="系统管理">
      <Card
        title="服务状态"
        extra={
          <Button loading={q.isFetching} onClick={() => q.refetch()}>
            重新检查
          </Button>
        }
      >
        <p>
          Fastro API　
          <Tag color={q.isError ? "red" : q.isFetching ? "gray" : "green"}>
            {q.isError
              ? "就绪检查失败"
              : q.isFetching
                ? "检查中"
                : "就绪检查通过"}
          </Tag>
        </p>
        <Divider />
        PostgreSQL 独立探测、Worker 和 SGLang
        尚未接入此面板。管理员首页不读取患者资料。
      </Card>
    </PageContainer>
  );
}
export function Account() {
  const s = useSession().session!;
  return (
    <PageContainer title="当前身份">
      <Card className="rl-account">
        <Space size={18}>
          <Avatar size={56}>{s.label.slice(0, 1)}</Avatar>
          <div>
            <Title heading={5}>{s.label}</Title>
            <Tag color="arcoblue">{roleName[s.role]}</Tag>
          </div>
        </Space>
        <Divider />
        身份由院内服务端会话确定。切换账号前请退出登录。
      </Card>
    </PageContainer>
  );
}
