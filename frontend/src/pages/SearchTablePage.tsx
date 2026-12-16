import { useState } from "react";
import { Button, Card, Form, Input, Tag, Select } from "@arco-design/web-react";
import { useNavigate } from "react-router-dom";
import { PageContainer } from "@/components/page/PageContainer";
import { QueryForm } from "@/components/data/QueryForm";
import { DataTable } from "@/components/data/DataTable";
import { useSession } from "@/app/session";
import { status } from "@/features/staff/status";
import type { Row, Staff } from "@/api/contracts";
import { StaffData } from "./StaffData";
export function TaskTable({
  rows,
  overview = false,
}: {
  rows: Row[];
  overview?: boolean;
}) {
  const [page, setPage] = useState(1);
  const [size, setSize] = useState(8);
  const current = Math.min(page, Math.max(1, Math.ceil(rows.length / size)));
  const go = useNavigate(),
    role = useSession().session!.role;
  return (
    <DataTable<Row>
      rowKey="id"
      data={rows.slice((current - 1) * size, current * size)}
      scroll={{ x: 700 }}
      emptyTitle="暂无匹配事项"
      pagination={
        rows.length > size || size !== 8
          ? {
              current,
              total: rows.length,
              pageSize: size,
              sizeCanChange: true,
              sizeOptions: [8, 16, 32],
              onChange: (p, s) => {
                setPage(p);
                setSize(s);
              },
            }
          : undefined
      }
      columns={[
        { title: "档案号", dataIndex: "code", width: 86 },
        { title: "随访对象", dataIndex: "target" },
        { title: "轮次", dataIndex: "period", width: 100 },
        {
          title: "责任归属",
          render: (_, p) =>
            p.responsible || (p.task ? "科室值守队列" : "待核实"),
        },
        {
          title: "状态",
          render: (_, p) => (
            <Tag
              color={
                !p.source_ok
                  ? "red"
                  : p.recipient || !p.owner
                    ? "orange"
                    : "green"
              }
            >
              {status(p)}
            </Tag>
          ),
        },
        {
          title: "操作",
          width: 114,
          render: (_, p) => (
            <Button
              type="text"
              onClick={() => go("/staff/" + role + "/review?plan=" + p.id)}
            >
              {overview ? "打开事项" : "查看事项"}
            </Button>
          ),
        },
      ]}
    />
  );
}
type Filter = { term?: string; state?: string };
function List({ data, refresh }: { data: Staff; refresh: () => void }) {
  const [form] = Form.useForm<Filter>();
  const [filter, set] = useState<Filter>({});
  const rows = data.items.filter(
    (p) =>
      (!filter.state || status(p) === filter.state) &&
      [p.code, p.target, p.period, status(p), p.responsible]
        .join(" ")
        .includes(filter.term?.trim() ?? ""),
  );
  return (
    <PageContainer
      title="任务清单"
      actions={<Button onClick={refresh}>刷新</Button>}
    >
      <Card className="panel-card">
        <QueryForm form={form} onReset={() => set({})} onSubmit={set}>
          <Form.Item field="term" label="搜索">
            <Input allowClear placeholder="筛选档案号、目标、轮次或状态" />
          </Form.Item>
          <Form.Item field="state" label="状态">
            <Select
              placeholder="全部状态"
              allowClear
              options={[...new Set(data.items.map(status))]}
            />
          </Form.Item>
        </QueryForm>
        <TaskTable key={JSON.stringify(filter)} rows={rows} />
      </Card>
    </PageContainer>
  );
}
export function SearchTablePage() {
  return (
    <StaffData>
      {(data, refresh) => <List data={data} refresh={refresh} />}
    </StaffData>
  );
}
