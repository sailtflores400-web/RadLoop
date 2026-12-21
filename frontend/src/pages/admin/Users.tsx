import { useState } from 'react'
import { Alert, Button, Drawer, Form, Input, Select, Tag } from '@arco-design/web-react'
import type { SelectProps } from '@arco-design/web-react'
import { IconPlus } from '@arco-design/web-react/icon'
import {
  ceilings,
  permissions,
  effectivePermissions,
  hasCoveragePermissions,
  type Permission,
  type User,
  type DepartmentOption,
} from '@/contracts/access'
import type { Input as Request } from '@/contracts/api'
import { roleNames } from '@/contracts/base'
import { useAction, useData, useList } from '@/hooks/data'
import { useMe } from '@/stores/session'
import { departmentService, permissionService, userService } from '@/services'
import { DataTable, PageTitle, col, Status } from '@/components/common/Views'
import { options } from '@/utils/labels'
import { Command } from '@/components/forms/Command'
const required = [{ required: true, message: '请填写此项' }]

function EmployeeForm({
  item,
  depts,
  close,
}: {
  item?: User
  depts: DepartmentOption[]
  close: () => void
}) {
  const [form] = Form.useForm<Request<'createUser'>>(),
    action = useAction()
  const roles = item?.roles.filter((r) => r !== 'PATIENT')
  const selected = Form.useWatch('roles', form) ?? roles ?? []
  const department = Form.useWatch('departmentId', form) ?? item?.departmentId
  const changedRole =
    roles && (selected.length !== roles.length || roles.some((r) => !selected.includes(r)))
  const identity = item ? roles : selected
  const roleOptions = identity?.includes('ADMIN')
    ? options('ADMIN')
    : identity?.length
      ? options('DOCTOR', 'NURSE')
      : options('DOCTOR', 'NURSE', 'ADMIN')
  return (
    <Drawer
      title={item ? '编辑员工' : '新建员工账号'}
      visible
      width={520}
      onCancel={close}
      onOk={() => form.submit()}
      confirmLoading={action.busy}
      okText={item ? '保存修改' : '创建账号'}
    >
      <Form
        form={form}
        layout="vertical"
        className="drawer-form"
        initialValues={{
          name: item?.name,
          account: item?.account,
          phone: item?.phone ?? undefined,
          roles,
          departmentId: item?.departmentId ?? undefined,
        }}
        onSubmit={(v) => {
          const data = {
            name: v.name,
            phone: v.phone || null,
            departmentId: v.departmentId,
            roles: v.roles,
          }
          void action.run(
            () =>
              item
                ? userService.update(item.id, { ...data, expectedVersion: item.version })
                : userService.create({ ...data, account: v.account, password: v.password }),
            item ? '员工信息已更新' : '员工账号已创建，首次登录需修改密码',
            close,
          )
        }}
      >
        <Form.Item label="员工姓名" field="name" rules={required}>
          <Input placeholder="请输入员工姓名" />
        </Form.Item>
        <Form.Item
          label="员工账号"
          field="account"
          rules={[{ required: true, match: /^[a-zA-Z][\w.-]{2,31}$/, message: '以字母开头，3 至 32 位' }]}
        >
          <Input placeholder="设置登录账号" disabled={!!item} autoComplete="off" />
        </Form.Item>
        <Form.Item
          label="手机号"
          field="phone"
          rules={[{ match: /^(?:1[3-9]\d{9})?$/, message: '请输入 11 位手机号' }]}
        >
          <Input placeholder="请输入手机号（选填）" />
        </Form.Item>
        <Form.Item label="所属科室" field="departmentId" rules={required}>
          <Select
            showSearch
            placeholder="请选择所属科室"
            options={depts.map((d) => ({ value: d.id, label: d.name }))}
          />
        </Form.Item>
        <Form.Item
          label="授权身份"
          field="roles"
          rules={required}
          extra="第一个身份为默认登录身份。管理员须单独建号，不能与医护身份互换。"
        >
          <Select mode="multiple" placeholder="请选择授权身份" options={roleOptions} />
        </Form.Item>
        {item &&
          (item.grants.length > 0 || item.denials.length > 0) &&
          (department !== item.departmentId || changedRole) && (
            <Alert
              className="mb"
              type="warning"
              content={
                department !== item.departmentId
                  ? '调科会清除原有个人授权、撤销项和额外科室管理范围。'
                  : '本科室换岗会保留个人授权和撤销项。恢复原身份时相关权限可能重新生效，请核对权限分配。'
              }
            />
          )}
        {!item && (
          <Form.Item
            label="临时密码"
            field="password"
            rules={[{ required: true, minLength: 8, maxLength: 64, message: '临时密码为 8 至 64 位' }]}
          >
            <Input.Password placeholder="设置至少 8 位临时密码" autoComplete="new-password" />
          </Form.Item>
        )}
        {action.error && <Alert type="error" content={action.error} />}
      </Form>
    </Drawer>
  )
}
function Grants({ u, depts, close }: { u: User; depts: DepartmentOption[]; close: () => void }) {
  const [form] = Form.useForm<Request<'grant'>>(),
    action = useAction()
  const grants = Form.useWatch('grants', form) ?? u.grants
  const denials = Form.useWatch('denials', form) ?? u.denials
  const managed = Form.useWatch('managedDepartments', form) ?? u.managedDepartments
  const doctor = u.roles.includes('DOCTOR') && u.enabled && !u.forceChange
  const policies = useData('policies', () => permissionService.list(), null, doctor)
  const policy = policies.data?.find((p) => p.role === 'DOCTOR')
  const coordinator =
    doctor &&
    !!policy &&
    hasCoveragePermissions(
      'DOCTOR',
      effectivePermissions('DOCTOR', [...policy.permissions, ...grants], denials),
    )
  const coverageConflict = managed.length > 0 && !coordinator
  const allowed = new Set(u.roles.flatMap((r) => ceilings[r]))
  const outsideRole = [...grants, ...denials].some((p) => !allowed.has(p))
  const conflict = coverageConflict || outsideRole
  const choices = [...allowed].map((value) => ({
    value,
    label: permissions[value],
  }))
  const showPermission: SelectProps['renderFormat'] = (option, id) =>
    option?.children ?? (permissions[id as Permission] ?? '原权限') + '（不适用）'
  return (
    <Drawer
      visible
      title={'权限分配 · ' + u.name + ' · ' + u.account}
      width={530}
      onCancel={close}
      onOk={() => form.submit()}
      confirmLoading={action.busy}
      okButtonProps={{ disabled: conflict }}
    >
      <Form
        form={form}
        layout="vertical"
        className="drawer-form"
        initialValues={{ grants: u.grants, denials: u.denials, managedDepartments: u.managedDepartments }}
        onSubmit={(v) =>
          !conflict &&
          action.run(
            () =>
              permissionService.grant(u.id, {
                expectedVersion: u.version,
                grants: v.grants ?? [],
                denials: v.denials ?? [],
                managedDepartments: v.managedDepartments ?? [],
              }),
            '个人授权已更新',
            close,
          )
        }
      >
        <Alert className="mb" content="个人权限在基础身份的上限内生效。同一项不能同时授权和撤销。" />
        {outsideRole && (
          <Alert
            className="mb"
            type="warning"
            content="原配置中有当前身份不适用的权限。请逐项核对，移除标记的授权或撤销项后再保存。"
          />
        )}
        <Form.Item label="额外授权" field="grants">
          <Select
            mode="multiple"
            allowClear
            options={choices.filter((x) => !denials.includes(x.value))}
            renderFormat={showPermission}
            placeholder="选择允许的权限"
          />
        </Form.Item>
        <Form.Item label="撤销权限" field="denials">
          <Select
            mode="multiple"
            allowClear
            renderFormat={showPermission}
            options={choices.filter(
              (x) =>
                !grants.includes(x.value) &&
                !['home.read', 'profile.read', 'message.read'].includes(x.value),
            )}
            placeholder="选择需限制的权限"
          />
        </Form.Item>
        <Form.Item
          label="额外科室管理范围"
          field="managedDepartments"
          extra="仅限已激活且有完整承接权限的本科室医生。"
        >
          <Select
            mode="multiple"
            allowClear
            disabled={!coordinator && !managed.length}
            options={depts
              .filter((d) => d.id === u.departmentId)
              .map((d) => ({ value: d.id, label: d.name }))}
            placeholder={coordinator ? '按本科室授权' : '当前账号不适用'}
          />
        </Form.Item>
        {coverageConflict && (
          <Alert
            type="warning"
            content={
              policies.isPending && doctor
                ? '正在核对协调资格'
                : '当前授权无法承接科室协调，请恢复相关权限或移除额外科室管理范围。'
            }
          />
        )}
        {action.error && <Alert type="error" content={action.error} />}
      </Form>
    </Drawer>
  )
}
export default function Users() {
  const list = useList('users', userService.list, {}, true),
    me = useMe()
  const depts = useData('department-options', () => departmentService.options())
  const choices = depts.data ?? []
  const [target, setTarget] = useState<User | 'new'>(),
    [grants, setGrants] = useState<User>()
  return (
    <div className="stack">
      <PageTitle title="用户管理">
        <Button icon={<IconPlus />} type="primary" onClick={() => setTarget('new')}>
          新建员工账号
        </Button>
      </PageTitle>
      <DataTable<User>
        state={list}
        filters={{
          placeholder: '账号、姓名或手机号',
          statuses: options('ENABLED', 'DISABLED'),
          kinds: options('DOCTOR', 'NURSE', 'ADMIN', 'PATIENT'),
          kindLabel: '全部身份',
          departments: choices.map((d) => ({ value: d.id, label: d.name })),
        }}
        width={1140}
        columns={[
          col('姓名', (u) => u.name, 120),
          col('登录账号', (u) => u.account, 137),
          col(
            '授权身份',
            (u) => (
              <div className="wrap">
                {u.roles.map((role) => (
                  <Tag key={role} color={role === 'ADMIN' ? 'purple' : 'arcoblue'}>
                    {roleNames[role]}
                  </Tag>
                ))}
              </div>
            ),
            120,
          ),
          col('科室', (u) => u.departmentName ?? '—', 125),
          col('手机号', (u) => u.phone ?? '—', 145),
          col('状态', (u) => <Status value={u.enabled ? 'ENABLED' : 'DISABLED'} />, 95),
          col(
            '操作',
            (u) =>
              u.id === me.id ? (
                <Tag>当前账号</Tag>
              ) : (
                <div className="actions">
                  {!u.roles.includes('PATIENT') && (
                    <>
                      <Button type="text" onClick={() => setTarget(u)}>
                        编辑
                      </Button>
                      {me.permissions.includes('admin.permission.manage') && (
                        <Button type="text" onClick={() => setGrants(u)}>
                          权限分配
                        </Button>
                      )}
                      {!u.roles.includes('ADMIN') && (
                        <Command
                          type="text"
                          label="重置密码"
                          fields={[{ key: 'password', label: '临时密码', type: 'password' }]}
                          submit={(v) =>
                            userService.resetPassword(u.id, {
                              expectedVersion: u.version,
                              password: v.password,
                            })
                          }
                        >
                          重置后会注销员工现有会话，并要求下次登录更改密码。
                        </Command>
                      )}
                    </>
                  )}
                  <Command
                    type="text"
                    status={u.enabled ? 'danger' : undefined}
                    label={u.enabled ? '停用' : '启用'}
                    submit={() =>
                      userService.setEnabled(u.id, { expectedVersion: u.version, enabled: !u.enabled })
                    }
                  >
                    确认{u.enabled ? '停用' : '启用'} {u.name} 的登录账号？
                  </Command>
                </div>
              ),
            325,
          ),
        ]}
      />
      {target && (
        <EmployeeForm
          item={target === 'new' ? undefined : target}
          depts={choices}
          close={() => setTarget(undefined)}
        />
      )}
      {grants && <Grants u={grants} depts={choices} close={() => setGrants(undefined)} />}
    </div>
  )
}
