import { call, at } from '@/api/http'
import { collectOptions } from './pages'
const staff = call('staff')
const departments = call('departments')
export const authService = {
  login: call('login'),
  logout: call('logout'),
  getCurrentUser: call('me'),
  changePassword: call('changePassword'),
  switchRole: call('switchRole'),
  sendCode: call('sendCode'),
  register: call('registerPatient'),
  getDemo: call('demo'),
}
export const userService = {
  list: call('users'),
  getById: at('user'),
  listStaff: staff,
  staffOptions: (kind: 'NURSE' | 'DOCTOR') => collectOptions((p) => staff({ ...p, kind })),
  create: call('createUser'),
  update: at('updateUser'),
  setEnabled: at('setEnabled'),
  resetPassword: at('resetPassword'),
  updateProfile: call('updateProfile'),
}
export const permissionService = { list: call('policies'), update: at('updatePolicy'), grant: at('grant') }
export const departmentService = {
  options: call('departmentOptions'),
  members: at('departmentMembers'),
  list: departments,
  tree: () => collectOptions((p) => departments(p)),
  create: call('createDepartment'),
  update: at('updateDepartment'),
}
export const patientService = {
  list: call('patients'),
  getById: at('patient'),
  getResponsibilities: at('responsibilities'),
  transferDoctor: at('transferDoctor'),
}
export const patientBindingService = { bind: call('bind') }
