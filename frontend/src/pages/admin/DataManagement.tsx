import { useState } from 'react'
import { Alert, Button, Card, Drawer, Input, Message, Modal, Select, Upload } from '@arco-design/web-react'
import { IconImport, IconRefresh, IconUpload } from '@arco-design/web-react/icon'
import Papa from 'papaparse'
import { useNavigate } from 'react-router-dom'
import { systemService } from '@/services'
import { useList, useAction, client } from '@/hooks/data'
import { useMe, useSession } from '@/stores/session'
import { PageTitle, DataTable, col, Status, Info } from '@/components/common/Views'
import { Command } from '@/components/forms/Command'
import { mockEnabled } from '@/app/config'
import { fmt } from '@/utils/period'
import { importColumns as legacyColumns, phase2ImportColumns, type Batch } from '@/contracts/operations'
import { label, options } from '@/utils/labels'
const sources = options('REPORT', 'CONSULT', 'APPOINTMENT', 'LEDGER')
const importColumns = mockEnabled ? legacyColumns : phase2ImportColumns
const header = (source: Batch['source']) => importColumns[source].join(',')
function instruction(source: Batch['source']) {
  const prefix = '按档案编号 number 及当前主管权限匹配。'
  if (source === 'LEDGER') return prefix + '填写 roundId 登记任务。台账完整性须另行核实。'
  if (source === 'APPOINTMENT')
    return (
      prefix +
      '填写 roundId，或用档案页的目标标识 targetIdentifier、预约号 code、检查项目 exam 登记独立预约。'
    )
  return (
    prefix +
    '无轮次可留空 roundId，关联目标请填档案页的 targetIdentifier。signedAt 含时区，未知则待核实。' +
    (source === 'CONSULT'
      ? '会诊引用原件须填 parentCode 及版本号 parentVersion，confirmed 仅 true 表示正式确认。'
      : '')
  )
}

function Importer({ close }: { close: () => void }) {
  const [source, setSource] = useState<Batch['source']>('REPORT'),
    [fileName, setFileName] = useState('手动导入.csv'),
    [csv, setCSV] = useState(header('REPORT') + '\n')
  const action = useAction()
  function submit() {
    const parsed = Papa.parse<Record<string, string>>(csv, {
      header: true,
      skipEmptyLines: 'greedy',
      transform: (v, field) => (field === 'content' && v.trim() ? v : v.trim()),
    })
    if (parsed.errors.length || !parsed.data.length) {
      Message.error('请检查 CSV 表头、列数和数据行')
      return
    }
    const fields: string[] = importColumns[source]
    if (parsed.meta.fields?.some((k) => !fields.includes(k))) {
      Message.error('表头与数据来源不符，可用列为 ' + fields.join('、'))
      return
    }
    if (parsed.data.length > 500) {
      Message.error('请按最多 500 行拆分导入文件')
      return
    }
    void action.run(
      () => systemService.import({ source, fileName, rows: parsed.data }),
      '已生成导入批次，请查看执行结果',
      close,
    )
  }
  return (
    <Modal
      visible
      title="导入业务数据"
      onCancel={close}
      onOk={submit}
      confirmLoading={action.busy}
      style={{ width: 670 }}
      okText="开始导入"
    >
      <div className="stack">
        <div className="between wrap">
          <Select
            style={{ width: 170 }}
            value={source}
            options={sources}
            onChange={(v: Batch['source']) => {
              setSource(v)
              setCSV(header(v) + '\n')
              setFileName('手动导入.csv')
            }}
          />
          <Upload
            fileList={[]}
            showUploadList={false}
            accept=".csv"
            beforeUpload={(file) => {
              setFileName(file.name)
              void file.text().then(setCSV)
              return false
            }}
          >
            <Button icon={<IconUpload />}>选择 CSV 文件</Button>
          </Upload>
        </div>
        <Alert
          content={
            !mockEnabled
              ? instruction(source)
              : '按档案编号 number 匹配。日期格式 YYYY-MM-DD。' +
                (source === 'LEDGER' || source === 'APPOINTMENT'
                  ? '需要有效轮次编号 roundId。台账导入仅登记任务，覆盖范围须另行核实。'
                  : '独立报告可留空 roundId。signedAt 可空，填写时需含时区。会诊意见仅在 confirmed 为 true 时标记正式确认。')
          }
        />
        <p className="muted">可粘贴 CSV 数据，保留表头。每批最多 500 行。</p>
        <Input.TextArea value={csv} onChange={setCSV} autoSize={{ minRows: 6, maxRows: 14 }} />
        {action.error && <Alert type="error" content={action.error} />}
      </div>
    </Modal>
  )
}
export function DataManagement() {
  const list = useList('imports', systemService.listBatches),
    navigate = useNavigate()
  const [open, setOpen] = useState(false),
    [id, setId] = useState('')
  const me = useMe()
  const mayImport = mockEnabled || (me.role === 'DOCTOR' && me.permissions.includes('report.medicalReview'))
  const batch = list.items.find((x) => x.id === id)
  return (
    <div className="stack">
      <PageTitle title="数据管理" sub="导入批次与覆盖范围">
        {mockEnabled && (
          <Command
            label="重置演示数据"
            icon={<IconRefresh />}
            status="danger"
            title="重置本地演示库"
            okText="确认重置"
            fields={[{ key: 'confirm', label: '输入 RESET 确认' }]}
            submit={(v) =>
              v.confirm === 'RESET'
                ? systemService.reset({ confirm: 'RESET' })
                : Promise.reject(new Error('请输入 RESET'))
            }
            done={() => {
              useSession.getState().clear()
              client.clear()
              navigate('/login', { replace: true })
            }}
          >
            此操作会清除本浏览器内新建的账号、病例、附件及业务记录并恢复初始状态。
          </Command>
        )}
        {mayImport && (
          <Button type="primary" onClick={() => setOpen(true)} icon={<IconImport />}>
            导入数据
          </Button>
        )}
      </PageTitle>
      <DataTable<Batch>
        state={list}
        width={1030}
        filters={{
          placeholder: '来源文件或批次说明',
          kinds: sources,
          statuses: options('SUCCEEDED', 'PARTIAL_FAILED', 'FAILED'),
        }}
        columns={[
          col('批次编号', (r) => r.id.slice(0, 10), 130),
          col('数据来源', (r) => label(r.source), 112),
          col('文件名称', (r) => r.fileName, 170),
          col('覆盖情况', (r) => r.coverage),
          col('导入时间', (r) => fmt(r.createdAt), 168),
          col('状态', (r) => <Status value={r.status} />, 110),
          col(
            '操作',
            (r) => (
              <Button type="text" onClick={() => setId(r.id)}>
                批次详情
              </Button>
            ),
            110,
          ),
        ]}
      />
      {open && mayImport && <Importer close={() => setOpen(false)} />}
      <Drawer title="导入详情" visible={!!batch} width={530} footer={null} onCancel={() => setId('')}>
        {batch && (
          <div className="stack">
            <Card title={batch.fileName}>
              <Info
                items={[
                  ['编号', batch.id],
                  ['来源', label(batch.source)],
                  ['覆盖', batch.coverage],
                  ['原批次', batch.retryOf],
                  ['执行时间', fmt(batch.createdAt)],
                ]}
              />
            </Card>
            {mayImport && !!batch.errors.length && (
              <Card title="失败详情">
                <p className="small muted mb">
                  {batch.retryOf
                    ? '本次仅处理上批失败记录，行号按该子集从 1 重新编号。原始位置请查首批详情。'
                    : '按数据记录从 1 编号，不计表头和空行。带引号的跨行正文计为一条。'}
                </p>
                {batch.errors.map((e, i) => (
                  <p className="danger mb" key={i}>
                    {e}
                  </p>
                ))}
                <p className="small mb">格式有误时，请只更正并重新导入失败记录。重试会沿用本批原始数据。</p>
                {batch.canRetry ? (
                  <Command
                    label="重试失败记录"
                    submit={() => systemService.retry(batch.id, { expectedVersion: batch.version })}
                    done={() => setId('')}
                    success="已重新处理失败记录"
                  >
                    仅用原始数据重试未导入的行。格式问题需更正后重新导入。
                  </Command>
                ) : (
                  batch.canRetry === false && <p className="muted">本批已重试，请查看后续批次。</p>
                )}
              </Card>
            )}
          </div>
        )}
      </Drawer>
    </div>
  )
}
