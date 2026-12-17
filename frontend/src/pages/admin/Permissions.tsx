import { useState } from 'react'
import { Alert, Button, Card, Checkbox, Menu, Radio, Table, Tag } from '@arco-design/web-react'
import { IconSafe } from '@arco-design/web-react/icon'
import { permissionService } from '@/services'
import { useAction, useData } from '@/hooks/data'
import { roleNames, type Role } from '@/contracts/base'
import {
  dependencies,
  effectivePermissions,
  permissions,
  ceilings,
  type Policy,
  type Permission,
} from '@/contracts/access'
import { Async } from '@/pages/exception/Exception'
import { PageTitle, col } from '@/components/common/Views'
import { options } from '@/utils/labels'
import { menus } from '@/router/navigation'
const ranges = {
  PATIENT: ['SELF'],
  ADMIN: ['ORGANIZATION'],
  DOCTOR: ['PATIENTS', 'DEPARTMENT'],
  NURSE: ['TASKS', 'DEPARTMENT'],
}
function Matrix({ policy: p }: { policy: Policy }) {
  const [granted, setGranted] = useState(p.permissions),
    [scope, setScope] = useState(p.scope),
    action = useAction()
  const essential = ['home.read', 'profile.read', 'message.read', 'patient.self', 'admin.permission.manage']
  const effective = effectivePermissions(p.role, granted)
  const pageKeys = menus[p.role].map((n) => n.permission)
  const rows = ceilings[p.role].map((id) => ({
    id,
    name: permissions[id],
    group: pageKeys.includes(id) || id.endsWith('.read') ? '页面访问' : '业务操作',
  }))
  function toggle(key: Permission, value: boolean) {
    setGranted((old) => (value ? [...old, key] : old.filter((k) => k !== key)))
  }
  return (
    <div className="stack">
      <Card title="数据范围">
        <Radio.Group options={options(...ranges[p.role])} value={scope} onChange={setScope} />
        <p className="muted small mt">
          科室管理与个人例外授权可在科室管理、用户管理中设置。角色权限不会突破基础身份边界。
        </p>
      </Card>
      <Card
        title={roleNames[p.role] + '权限矩阵'}
        extra={
          <Tag color="green">
            {effective.length} / {rows.length} 生效
          </Tag>
        }
      >
        <Table<(typeof rows)[number]>
          scroll={{ x: 570 }}
          rowKey="id"
          size="small"
          pagination={false}
          data={rows}
          columns={[
            col('类别', (v) => v.group, 110),
            col(
              '权限名称',
              (v) => (
                <div>
                  {v.name}
                  {granted.includes(v.id) && !effective.includes(v.id) && (
                    <p className="small danger">
                      依赖 {dependencies[v.id]?.map((k) => permissions[k]).join('、')}
                    </p>
                  )}
                </div>
              ),
              175,
            ),
            col('权限标识', (v) => <span className="muted">{v.id}</span>),
            col(
              '允许',
              (v) => (
                <Checkbox
                  aria-label={v.name}
                  checked={granted.includes(v.id)}
                  disabled={essential.includes(v.id)}
                  onChange={(val) => toggle(v.id, val)}
                />
              ),
              74,
            ),
          ]}
        />
      </Card>
      <div className="form-bar">
        <Button
          onClick={() => {
            setGranted(p.permissions)
            setScope(p.scope)
          }}
        >
          还原修改
        </Button>
        <Button
          type="primary"
          loading={action.busy}
          onClick={() =>
            action.run(
              () =>
                permissionService.update(p.id, { expectedVersion: p.version, permissions: granted, scope }),
              '角色授权已更新',
            )
          }
        >
          保存授权
        </Button>
      </div>
    </div>
  )
}
export function Permissions() {
  const [role, setRole] = useState<Role>('DOCTOR')
  const query = useData('policies', () => permissionService.list())
  return (
    <div className="stack">
      <PageTitle title="角色权限" />
      <Async query={query}>
        {(data) => {
          const policy = data.find((p) => p.role === role)
          return (
            <div className="admin-split">
              <Card title="基础身份">
                <Menu selectedKeys={[role]} onClickMenuItem={(r) => setRole(r as Role)}>
                  {data.map((p) => (
                    <Menu.Item key={p.role}>
                      <IconSafe />
                      {roleNames[p.role]}
                    </Menu.Item>
                  ))}
                </Menu>
              </Card>
              {policy ? (
                <Matrix policy={policy} key={role + policy.version} />
              ) : (
                <Alert type="error" content="未获取角色权限" />
              )}
            </div>
          )
        }}
      </Async>
    </div>
  )
}
