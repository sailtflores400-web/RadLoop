import { Card, Tag, Timeline } from '@arco-design/web-react'
import { patientService, userService } from '@/services'
import type { Patient } from '@/contracts/access'
import { useData } from '@/hooks/data'
import { useMe } from '@/stores/session'
import { Async } from '@/pages/exception/Exception'
import { Command, reasonField } from '@/components/forms/Command'
import { fmt } from '@/utils/period'

export function Responsibilities({ patient: p }: { patient: Patient }) {
  const me = useMe()
  const canTransfer =
    me.permissions.includes('patient.transfer') && me.managedDepartments.includes(p.departmentId)
  const history = useData(
    ['patient', 'responsibilities'],
    () => patientService.getResponsibilities(p.id),
    p.id,
  )
  const doctors = useData('staff-doctors', () => userService.staffOptions('DOCTOR'), null, canTransfer)
  const options =
    doctors.data?.items
      .filter((d) => d.departmentId === p.departmentId && d.id !== p.doctorId)
      .map((d) => ({ label: d.name + ' · ' + d.departmentName, value: d.id })) ?? []
  return (
    <Card
      className="mt"
      title="医护责任记录"
      extra={
        canTransfer && (
          <Command
            label="变更主管医生"
            disabled={!options.length}
            fields={[{ key: 'newDoctorId', label: '接任医生', options }, reasonField('变更原因')]}
            submit={(v) =>
              patientService.transferDoctor(p.id, {
                expectedVersion: p.version,
                newDoctorId: v.newDoctorId,
                reason: v.reason,
              })
            }
            success="主管责任已移交"
          >
            当前由 {p.doctorName} 负责。变更后，历史发布与审核仍保留原签署人。
          </Command>
        )
      }
    >
      <Async query={history}>
        {(rows) => (
          <Timeline>
            {rows.map((x) => (
              <Timeline.Item
                key={x.id}
                label={fmt(x.validFrom) + ' — ' + (x.validTo ? fmt(x.validTo) : '至今')}
                dotColor={x.validTo ? '#b6c1ca' : '#0f766e'}
              >
                <div className="row">
                  <b>{x.name}</b>
                  <Tag color={x.validTo ? 'gray' : 'green'}>
                    {x.role === 'DOCTOR' ? '主管医生' : '责任护士'}
                  </Tag>
                </div>
                <p className="muted">
                  {x.reason}
                  {x.actor ? ' · ' + x.actor + ' 经办' : ''}
                </p>
              </Timeline.Item>
            ))}
          </Timeline>
        )}
      </Async>
    </Card>
  )
}
