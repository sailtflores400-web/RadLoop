import { useState } from 'react'
import { Alert, Button, Form, Input, Modal, Select } from '@arco-design/web-react'
import { IconLink } from '@arco-design/web-react/icon'
import type { RoundDetail } from '@/contracts/clinical'
import { reportService } from '@/services'
import { useAction, useData } from '@/hooks/data'
import { useMe } from '@/stores/session'
import { Async } from '@/pages/exception/Exception'
import { Blank } from '@/components/common/Views'
import { Attachments } from './Attachments'

export function LinkEvidence({ round: r }: { round: RoundDetail }) {
  const me = useMe()
  const [snapshot, setSnapshot] = useState<number>()
  const [versionId, setVersionId] = useState<string>()
  const [comment, setComment] = useState('')
  const action = useAction()
  const visible = snapshot !== undefined
  const query = useData(
    'shareable-reports',
    () => reportService.verifiedForPatient(r.patientId),
    r.patientId,
    visible,
  )
  if (
    r.task?.status !== 'IN_PROGRESS' ||
    !me.permissions.includes('report.medicalReview') ||
    !me.permissions.includes('report.read')
  )
    return null
  const rows =
    query.data?.items.filter(
      (d) =>
        d.target &&
        d.target.id !== r.targetId &&
        d.exam === r.plan.exam &&
        ['RECHECK', 'SUPPLEMENT'].includes(d.kind) &&
        !r.reports.some((x) => x.id === d.id) &&
        !query.data?.items.some((x) => x.supplementsVersionId === d.current.id),
    ) ?? []
  const selected = rows.find((d) => d.current.id === versionId)
  function close() {
    setSnapshot(undefined)
    setVersionId(undefined)
    setComment('')
    action.clear()
  }
  async function submit() {
    if (!selected || !snapshot || !comment.trim()) return
    if (
      await action.run(
        () =>
          reportService.linkEvidence(r.id, {
            expectedVersion: snapshot,
            reportVersionId: selected.current.id,
            comment,
          }),
        '报告已关联，仍需分别审核各目标',
      )
    )
      close()
  }
  return (
    <>
      <Button type="text" icon={<IconLink />} onClick={() => setSnapshot(r.version)}>
        关联共用报告
      </Button>
      <Modal
        visible={visible}
        title="关联同患者的已核对报告"
        onCancel={close}
        onOk={submit}
        confirmLoading={action.busy}
        okButtonProps={{ disabled: !selected || !comment.trim() }}
        okText="确认关联"
      >
        <Async query={query}>
          {() =>
            rows.length ? (
              <div className="stack">
                <Alert
                  content={
                    '请核实报告对 ' +
                    r.target.label +
                    '（' +
                    r.target.identifier +
                    '）的评价。关联后，护士仍需为本轮单独提交审核。'
                  }
                />
                <Form layout="vertical">
                  <Form.Item label="报告及来源目标" required>
                    <Select
                      placeholder="选择报告版本"
                      showSearch
                      value={versionId}
                      onChange={setVersionId}
                      options={rows.map((d) => ({
                        value: d.current.id,
                        label:
                          d.code +
                          ' · V' +
                          d.current.version +
                          ' · ' +
                          d.examDate +
                          ' · ' +
                          d.target?.identifier,
                      }))}
                    />
                  </Form.Item>
                  {selected && (
                    <div className="note-box pre mb">
                      {selected.current.content}
                      <Attachments files={selected.files} />
                    </div>
                  )}
                  <Form.Item label="对象关联依据" required>
                    <Input.TextArea
                      value={comment}
                      onChange={setComment}
                      maxLength={1000}
                      placeholder="请填写报告位置、病灶标识和人工核实依据"
                    />
                  </Form.Item>
                </Form>
                {action.error && <Alert type="error" content={action.error} />}
              </div>
            ) : (
              <Blank text="暂无其他目标可共用的已核对报告" />
            )
          }
        </Async>
      </Modal>
    </>
  )
}
