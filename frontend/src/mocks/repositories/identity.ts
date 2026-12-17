import { employeeProfile, type AccountRecord, type EmployeeProfile, type User } from '@/contracts/access'
import { requireRow, type DB } from './schema'

export type Snapshot = Omit<DB, 'users'> & { accounts: AccountRecord[]; employees: EmployeeProfile[] }

// Inside one transaction user is a joined, editable projection. Only the account and
// employee relations are persisted. A patient login has no employee profile.
export function encodeSnapshot({ users, ...state }: DB): Snapshot {
  const accounts: AccountRecord[] = [],
    employees: EmployeeProfile[] = []
  for (const u of users) {
    const { id, account, name, phone, enabled, forceChange, version, createdAt, updatedAt } = u
    accounts.push({ id, account, name, phone, enabled, forceChange, version, createdAt, updatedAt })
    if (u.employeeId) {
      const { roles, grants, denials, managedDepartments, departmentId } = u
      employees.push(
        employeeProfile.parse({
          id: u.employeeId,
          userId: id,
          departmentId,
          roles,
          grants,
          denials,
          managedDepartments,
          version,
          createdAt,
          updatedAt,
        }),
      )
    }
  }
  return { ...state, accounts, employees }
}
export function decodeSnapshot(snapshot: Snapshot | DB): DB {
  if ('users' in snapshot) {
    for (const u of snapshot.users) u.employeeId ??= u.roles.includes('PATIENT') ? null : 'emp_' + u.id
    return snapshot
  }
  const { accounts, employees, ...state } = snapshot
  const staff = new Map(employees.map((e) => [e.userId, e]))
  const users = accounts.map<User>((account) => {
    const e = staff.get(account.id)
    if (!e)
      return {
        ...account,
        employeeId: null,
        departmentId: null,
        departmentName: null,
        roles: ['PATIENT'],
        grants: [],
        denials: [],
        managedDepartments: [],
      }
    const { departmentId, roles, grants, denials, managedDepartments } = e
    return {
      ...account,
      employeeId: e.id,
      departmentId,
      departmentName: requireRow(state.departments, departmentId).name,
      roles,
      grants,
      denials,
      managedDepartments,
    }
  })
  return { ...state, users }
}
