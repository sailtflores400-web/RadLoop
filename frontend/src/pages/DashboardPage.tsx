// Adapted from Arco Enterprise Admin DashboardPage (MIT). No sample series or mock client.
import {
  Button,
  Card,
  Divider,
  Grid,
  Tag,
  Typography,
  Space,
} from "@arco-design/web-react";
import {
  IconFile,
  IconCalendar,
  IconCheckCircle,
  IconStorage,
} from "@arco-design/web-react/icon";
import { useState } from "react";
import { useNavigate } from "react-router-dom";

import { useSession } from "@/app/session";
import { StaffData } from "./StaffData";
import { TaskTable } from "./SearchTablePage";

import type { Staff, Row as Plan } from "@/api/contracts";
import { status } from "@/features/staff/status";
const { Row, Col } = Grid;
const { Title } = Typography;
const roleName = {
  doctor: "主管医生",
  manager: "科室负责人",
  nurse: "随访护士",
  admin: "系统管理员",
  patient: "患者",
};
function Workplace({ data, refresh }: { data: Staff; refresh: () => void }) {
  const { session } = useSession();
  const role = session!.role;
  const go = useNavigate();
  const [selected, select] = useState(0);
  const filters: [string, (p: Plan) => boolean][] = [
    ["当前可见事项", () => true],
  ];
  if (role === "doctor")
    filters.push(
      ["待核实登记", (p) => status(p) === "待核实登记"],
      ["下一轮待审", (p) => p.state === "pending"],
      ["台账不可用", (p) => !p.source_ok],
    );
  else if (role === "manager")
    filters.push(
      ["待分派", (p) => status(p) === "待分派"],
      ["待签收", (p) => status(p) === "待签收"],
      ["交接中", (p) => !!p.recipient],
    );
  else
    filters.push(
      ["待我签收", (p) => p.nominee === data.uid],
      ["我负责的", (p) => p.owner === data.uid],
      ["待我接收", (p) => p.recipient === data.uid],
    );
  const icons = [
    <IconStorage />,
    <IconFile />,
    <IconCalendar />,
    <IconCheckCircle />,
  ];
  const stats = filters.map(([title, test], i) => ({
    title,
    icon: icons[i],
    count: data.items.filter(test).length,
    unit: "项",
  }));
  const rows = data.items.filter(filters[selected][1]);
  const name = session!.label;
  const tip =
    role === "doctor"
      ? "核对原文和台账后再补登记。已有预约可沿用，台账不可用时请先核实资料。"
      : role === "manager"
        ? "分派后仍需护士签收。交接期间，原责任人继续负责。"
        : "发起转交后，请继续跟进，直至对方接收。";
  const home = "/staff/" + role;
  const shortcutItems = [
    {
      title: "搜索清单",
      icon: <IconStorage />,
      action: () => go(home + "/tasks"),
    },
    {
      title: "处理事项",
      icon: <IconFile />,
      action: () => go(home + "/review"),
    },
    { title: "刷新数据", icon: <IconCalendar />, action: refresh },
  ];
  const states = Array.from(new Set(data.items.map(status))).map((label) => ({
    label,
    n: data.items.filter((p) => status(p) === label).length,
  }));
  return (
    <div className="page-container workplace-page">
      <div className="workplace-wrapper">
        <Space className="workplace-left" size={16} direction="vertical">
          <Card className="pro-card overview-card">
            <div className="workplace-card-heading">
              <Title heading={5}>欢迎回来，{name}</Title>
              <Tag color="arcoblue">{roleName[role]}</Tag>
            </div>
            <Divider />
            <Row className="overview-stats">
              {stats.map((stat, index) => (
                <Col flex={1} key={stat.title}>
                  <button
                    className="overview-stat"
                    aria-pressed={selected === index}
                    onClick={() => select(index)}
                  >
                    <span className="overview-stat-icon">{stat.icon}</span>
                    <span>
                      <span className="overview-stat-title">{stat.title}</span>
                      <span className="overview-stat-count">
                        {stat.count}
                        <span>项</span>
                      </span>
                    </span>
                  </button>
                </Col>
              ))}
            </Row>
          </Card>
          <Card className="pro-card workplace-table-card">
            <div className="workplace-card-heading">
              <Title heading={6}>
                {selected ? filters[selected][0] : "随访事项"}
              </Title>
              <Button type="text" onClick={() => go(home + "/tasks")}>
                全部清单
              </Button>
            </div>
            <TaskTable overview rows={rows} key={selected} />
          </Card>
        </Space>
        <Space className="workplace-right" size={16} direction="vertical">
          <Card className="pro-card shortcuts-card">
            <div className="workplace-card-heading">
              <Title heading={6}>快捷操作</Title>
            </div>
            <div className="shortcut-grid">
              {shortcutItems.map((item) => (
                <button
                  className="shortcut-item"
                  type="button"
                  key={item.title}
                  onClick={item.action}
                >
                  <span className="shortcut-icon">{item.icon}</span>
                  <span>{item.title}</span>
                </button>
              ))}
            </div>
          </Card>
          <Card className="pro-card">
            <div className="workplace-card-heading">
              <Title heading={6}>事项分布</Title>
            </div>
            {states.map(({ label, n }) => (
              <div className="rl-bar" key={label}>
                <span>{label}</span>
                <b>{n}</b>
                <div>
                  <i style={{ width: (n / data.items.length) * 100 + "%" }} />
                </div>
              </div>
            ))}
            <Typography.Text type="secondary">
              按当前可见的 {data.items.length} 条未关闭事项统计
            </Typography.Text>
          </Card>
          <Card className="pro-card">
            <div className="workplace-card-heading">
              <Title heading={6}>处理提示</Title>
            </div>
            <Typography.Paragraph>{tip}</Typography.Paragraph>
          </Card>
        </Space>
      </div>
    </div>
  );
}
export function DashboardPage() {
  return (
    <StaffData>
      {(data, refresh) => <Workplace data={data} refresh={refresh} />}
    </StaffData>
  );
}
