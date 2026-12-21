import { useState } from 'react'
import { Alert, Button, Card, Form, Input, Modal, Select, Table, Tree } from '@arco-design/web-react'
import type { SelectProps } from '@arco-design/web-react'
import type { TreeDataType } from '@arco-design/web-react/es/Tree/interface'
import { IconPlus } from '@arco-design/web-react/icon'
import { useAction, useData } from '@/hooks/data'
import { departmentService } from '@/services'
import type { DepartmentMember, Department } from '@/contracts/access'
import type { Input as Request } from '@/contracts/api'
import { Info, PageTitle, col, Status, Blank } from '@/components/common/Views'
import { Async } from '@/pages/exception/Exception'
import { roleNames } from '@/contracts/base'

type CoverageRole = 'DOCTOR' | 'NURSE'
function assignment(
  person: DepartmentMember | undefined,
  role: CoverageRole,
  label = person?.name ?? '原成员',
) {
  if (!person?.coverageRoles) return label + '（资格待核实）'
  return person.coverageRoles.includes(role) ? label : label + '（资格已失效）'
}

function tree(items: Department[], id: string | null = null): TreeDataType[] {
  return items
    .filter((d) => d.parentId === id)
    .map((d) => ({ key: d.id, title: d.name, children: tree(items, d.id) }))
}
function parentOptions(items: Department[], current?: string) {
  const parents = new Map(items.map((d) => [d.id, d.parentId]))
  return items
    .filter((d) => {
      const seen = new Set<string>()
      for (let id: string | null | undefined = d.id; id; id = parents.get(id)) {
        if (id === current || seen.has(id)) return false
        seen.add(id)
      }
      return true
    })
    .map((d) => ({ value: d.id, label: d.name }))
}
function Edit({
  d,
  items,
  members,
  close,
}: {
  d?: Department
  items: Department[]
  members: ReadonlyMap<string, DepartmentMember>
  close: (id?: string) => void
}) {
  const [form] = Form.useForm<Request<'createDepartment'>>(),
    action = useAction()
  const [original] = useState(d)
  const changed = original?.id !== d?.id || original?.version !== d?.version
  // A role policy can change eligibility without changing the department version.
  // Keep previous selections removable until the administrator resolves them.
  const managers = Form.useWatch('managerIds', form) ?? original?.managerIds ?? []
  const nurses = Form.useWatch('dutyIds', form) ?? original?.dutyIds ?? []
  const conflict =
    managers.some((id) => !members.get(id)?.coverageRoles?.includes('DOCTOR')) ||
    nurses.some((id) => !members.get(id)?.coverageRoles?.includes('NURSE'))
  const choices = (role: CoverageRole): Pick<SelectProps, 'options' | 'renderFormat'> => ({
    options: [...members.values()]
      .filter((u) => u.coverageRoles?.includes(role))
      .map((u) => ({ label: u.name + ' · ' + u.account, value: u.id })),
    renderFormat: (option, id) => {
      const u = members.get(String(id))
      return option?.children ?? assignment(u, role, u && u.name + ' · ' + u.account)
    },
  })
  return (
    <Modal
      visible
      title={d ? '编辑科室与值守' : '新建科室'}
      onCancel={() => close()}
      confirmLoading={action.busy}
      okButtonProps={{ disabled: changed || conflict }}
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
          if (changed || conflict) return
          const b = {
            ...v,
            parentId: v.parentId || null,
            managerIds: v.managerIds ?? [],
            dutyIds: v.dutyIds ?? [],
          }
          void action.run(
            () =>
              original
                ? departmentService.update(original.id, { ...b, expectedVersion: original.version })
                : departmentService.create(b),
            '科室已保存',
            (row) => close(row.id),
          )
        }}
      >
        {changed && <Alert className="mb" type="warning" content="科室配置已更新，请关闭后重新核对。" />}
        {!changed && conflict && (
          <Alert
            className="mb"
            type="warning"
            content="原名单中有成员当前无法承接。请移除标记的成员并核对接替人，或恢复相关权限后重新核对。"
          />
        )}
        <Form.Item label="科室名称" field="name" rules={[{ required: true, message: '请填写科室名称' }]}>
          <Input placeholder="请输入科室名称" />
        </Form.Item>
        <Form.Item label="科室编码" field="code" rules={[{ required: true, message: '请填写唯一编码' }]}>
          <Input placeholder="请输入科室编码" />
        </Form.Item>
        <Form.Item label="上级科室" field="parentId">
          <Select allowClear options={parentOptions(items, d?.id)} placeholder="留空为顶级科室" />
        </Form.Item>
        {d && (
          <>
            <Form.Item
              label="科室协调医生"
              field="managerIds"
              extra="仅列出本科室具有完整承接权限的医生，负责协调未签收和退回的任务。"
            >
              <Select mode="multiple" allowClear {...choices('DOCTOR')} />
            </Form.Item>
            <Form.Item
              label="值守护士"
              field="dutyIds"
              extra="仅列出有值守权限的本科室护士。在办任务需要值守时，请先安排接替人。"
            >
              <Select mode="multiple" allowClear {...choices('NURSE')} />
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
  const people = users.data?.filter((u) => u.departmentId === d?.id) ?? []
  const members = new Map(people.map((u) => [u.id, u]))
  const names = (ids: string[], role: CoverageRole) =>
    ids.map((key) => assignment(members.get(key), role)).join('、') || '未配置'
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
                    <Button type="outline" disabled={!users.data} onClick={() => setEditing('edit')}>
                      编辑科室与值守
                    </Button>
                  }
                >
                  <Info
                    items={[
                      ['科室编码', d.code],
                      ['协调医生', names(d.managerIds, 'DOCTOR')],
                      ['值守护士', names(d.dutyIds, 'NURSE')],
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
                            d.managerIds.includes(u.id) ? assignment(u, 'DOCTOR', '科室管理') : '',
                            d.dutyIds.includes(u.id) ? assignment(u, 'NURSE', '值守') : '',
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
                members={members}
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
