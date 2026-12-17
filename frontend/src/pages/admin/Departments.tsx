import { useState } from 'react'
import { Button, Card, Form, Input, Modal, Select, Table, Tree } from '@arco-design/web-react'
import type { TreeDataType } from '@arco-design/web-react/es/Tree/interface'
import { IconPlus } from '@arco-design/web-react/icon'
import { useAction, useData } from '@/hooks/data'
import { departmentService } from '@/services'
import type { DepartmentMember, Department } from '@/contracts/access'
import type { Input as Request } from '@/contracts/api'
import { Info, PageTitle, col, Status, Blank } from '@/components/common/Views'
import { Async } from '@/pages/exception/Exception'
import { roleNames } from '@/contracts/base'
function tree(items: Department[], id: string | null = null): TreeDataType[] {
  return items
    .filter((d) => d.parentId === id)
    .map((d) => ({ key: d.id, title: d.name, children: tree(items, d.id) }))
}
function Edit({
  d,
  items,
  people,
  close,
}: {
  d?: Department
  items: Department[]
  people: DepartmentMember[]
  close: (id?: string) => void
}) {
  const [form] = Form.useForm<Request<'createDepartment'>>(),
    action = useAction()
  const eligible = people.filter(
    (u) => u.enabled && u.departmentId === d?.id && u.roles.some((r) => r === 'DOCTOR' || r === 'NURSE'),
  )
  const opts = (u: DepartmentMember) => ({ label: u.name, value: u.id })
  return (
    <Modal
      visible
      title={d ? '编辑科室与值守' : '新建科室'}
      onCancel={() => close()}
      confirmLoading={action.busy}
      onOk={() => form.submit()}
    >
      <Form
        form={form}
        layout="vertical"
        initialValues={{
          name: d?.name,
          code: d?.code,
          parentId: d?.parentId ?? null,
          managerIds: d?.managerIds ?? [],
          dutyIds: d?.dutyIds ?? [],
        }}
        onSubmit={(v) => {
          const b = {
            ...v,
            parentId: v.parentId || null,
            managerIds: v.managerIds ?? [],
            dutyIds: v.dutyIds ?? [],
          }
          void action.run(
            () =>
              d
                ? departmentService.update(d.id, { ...b, expectedVersion: d.version })
                : departmentService.create(b),
            '科室已保存',
            (row) => close(row.id),
          )
        }}
      >
        <Form.Item label="科室名称" field="name" rules={[{ required: true, message: '请填写科室名称' }]}>
          <Input placeholder="请输入科室名称" />
        </Form.Item>
        <Form.Item label="科室编码" field="code" rules={[{ required: true, message: '请填写唯一编码' }]}>
          <Input placeholder="请输入科室编码" />
        </Form.Item>
        <Form.Item label="上级科室" field="parentId">
          <Select
            allowClear
            options={items.filter((x) => x.id !== d?.id).map((x) => ({ value: x.id, label: x.name }))}
            placeholder="留空为顶级科室"
          />
        </Form.Item>
        {d && (
          <>
            <Form.Item
              label="科室管理授权"
              field="managerIds"
              extra="被授权的医护人员可在所属身份下查看本科室业务。"
            >
              <Select mode="multiple" allowClear options={eligible.map(opts)} />
            </Form.Item>
            <Form.Item label="值守护士" field="dutyIds">
              <Select
                mode="multiple"
                allowClear
                options={eligible.filter((u) => u.roles.includes('NURSE')).map(opts)}
              />
            </Form.Item>
          </>
        )}
      </Form>
    </Modal>
  )
}
export function Departments() {
  const depts = useData('departments', () => departmentService.tree())
  const [id, setId] = useState(''),
    [editing, setEditing] = useState<'edit' | 'new'>()
  const d = depts.data?.items.find((x) => x.id === id) ?? depts.data?.items[0]
  const users = useData('department-staff', () => departmentService.members(d!.id), d?.id, !!d)
  const people = users.data ?? []
  const names = (ids: string[]) =>
    people
      .filter((p) => ids.includes(p.id))
      .map((u) => u.name)
      .join('、') || '未配置'
  return (
    <div className="stack">
      <PageTitle title="科室管理">
        <Button type="primary" icon={<IconPlus />} onClick={() => setEditing('new')}>
          新建科室
        </Button>
      </PageTitle>
      <Async query={depts}>
        {(data) => (
          <div className="admin-split">
            <Card title="组织架构">
              <Tree
                treeData={tree(data.items)}
                defaultExpandedKeys={data.items.map((x) => x.id)}
                selectedKeys={d ? [d.id] : []}
                onSelect={(keys) => setId(keys[0])}
              />
            </Card>
            {d ? (
              <div className="stack">
                <Card
                  title={d.name}
                  extra={
                    <Button type="outline" onClick={() => setEditing('edit')}>
                      编辑科室与值守
                    </Button>
                  }
                >
                  <Info
                    items={[
                      ['科室编码', d.code],
                      ['管理人员', names(d.managerIds)],
                      ['值守护士', names(d.dutyIds)],
                      ['跟进责任', '初次分派尚未签收时，由科室值守队列跟进。'],
                    ]}
                  />
                </Card>
                <Card title="科室人员">
                  <Table<DepartmentMember>
                    rowKey="id"
                    data={people}
                    loading={users.isFetching}
                    scroll={{ x: 650 }}
                    pagination={false}
                    columns={[
                      col('姓名', (u) => u.name),
                      col('账号', (u) => u.account),
                      col('身份', (u) => u.roles.map((r) => roleNames[r]).join('、')),
                      col(
                        '授权',
                        (u) =>
                          [
                            d.managerIds.includes(u.id) ? '科室管理' : '',
                            d.dutyIds.includes(u.id) ? '值守' : '',
                          ]
                            .filter(Boolean)
                            .join('、') || '—',
                      ),
                      col('状态', (u) => <Status value={u.enabled ? 'ENABLED' : 'DISABLED'} />),
                    ]}
                  />
                </Card>
              </div>
            ) : (
              <Blank />
            )}
            {editing && (
              <Edit
                d={editing === 'edit' ? d : undefined}
                items={data.items}
                people={people}
                close={(value) => {
                  if (value) setId(value)
                  setEditing(undefined)
                }}
              />
            )}
          </div>
        )}
      </Async>
    </div>
  )
}
