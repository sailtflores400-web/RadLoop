import { Command, reasonField } from '@/components/forms/Command'
import { useState } from 'react'
import { Link } from 'react-router-dom'
import { Alert, Button, Checkbox, Input, Modal, Select } from '@arco-design/web-react'
import type { RoundDetail, ReportView } from '@/contracts/clinical'
import { useAction, useData } from '@/hooks/data'
import { documentService, reviewService, arrangementService } from '@/services'
import { PeriodInput } from '@/components/forms/PeriodInput'
import type { Period } from '@/contracts/base'

function sentences(text: string) {
  const parts = Array.from(text)
  const result: { label: string; value: string }[] = []
  let start = 0
  for (let i = 0; i < parts.length; i++) {
    if ('。！？；\n'.includes(parts[i]) || i === parts.length - 1) {
      const quote = parts.slice(start, i + 1).join('')
      if (quote.trim()) result.push({ value: String(start), label: quote })
      start = i + 1
    }
  }
  return result
}

export function TargetVerification({
  r,
  docs,
  disabled,
}: {
  r: RoundDetail
  docs: ReportView[]
  disabled: boolean
}) {
  const [snapshot, setSnapshot] = useState<RoundDetail>()
  const [refs, setRefs] = useState<Record<string, string>>({})
  const [preserved, setPreserved] = useState<Record<string, boolean>>({})
  const [comparison, setComparison] = useState('')
  const [comment, setComment] = useState('')
  const action = useAction()
  const sources = useData(
    'verification-sources',
    () => documentService.forPatient(r.patientId),
    r.patientId,
    !!snapshot,
  )
  const source = sources.data?.items.find((d) => d.current.id === snapshot?.plan.sourceVersionId)
  const bridge = sources.data?.items.find((d) => d.current.id === comparison)
  const sourceChanged = !!snapshot?.plan.sourceVersionId && !!sources.data && source?.status !== 'VERIFIED'
  const changed = !!snapshot && (snapshot.id !== r.id || snapshot.version !== r.version)
  const options =
    sources.data?.items.filter((d) => d.kind === 'CONSULT' && d.current.id !== source?.current.id) ?? []
  function citation(d: ReportView) {
    const versionId = d.current.id,
      start = Number(refs[versionId])
    const quote = sentences(d.current.content).find((item) => item.value === refs[versionId])?.label ?? ''
    return { versionId, quote, start, end: start + Array.from(quote).length }
  }
  function parentOf(d: ReportView) {
    return d.kind === 'SUPPLEMENT'
      ? snapshot?.reports.find(
          (parent) => parent.current.id === d.supplementsVersionId && parent.status === 'VERIFIED',
        )
      : undefined
  }
  function attribution(d: ReportView) {
    const parent = preserved[d.current.id] && parentOf(d)
    return { ...citation(d), preserved: parent ? citation(parent) : undefined }
  }
  const quoteField = (d: ReportView, title: string) => (
    <div key={d.current.id} className="stack">
      <b>
        {title} · {d.code} · V{d.current.version}
      </b>
      <p className="pre note-box">{d.current.content}</p>
      <Select
        placeholder="选择逐字原句"
        options={sentences(d.current.content).map((s) => ({ ...s, label: `[${s.value}] ${s.label}` }))}
        value={refs[d.current.id]}
        onChange={(v) => setRefs({ ...refs, [d.current.id]: v })}
      />
    </div>
  )
  const valid =
    !changed &&
    !sourceChanged &&
    !sources.error &&
    comment.trim() &&
    docs.every((d) => citation(d).quote && (!preserved[d.current.id] || attribution(d).preserved?.quote)) &&
    (!snapshot?.plan.sourceVersionId || (source && citation(source).quote)) &&
    (!comparison || (bridge && citation(bridge).quote))
  return (
    <>
      <Button
        disabled={disabled}
        onClick={() => {
          setSnapshot(r)
          setRefs({})
          setPreserved({})
          setComment('')
          setComparison('')
        }}
      >
        人工核实目标
      </Button>
      <Modal
        visible={!!snapshot}
        title="核实原目标及评价原句"
        onCancel={() => setSnapshot(undefined)}
        okButtonProps={{ disabled: !valid }}
        confirmLoading={action.busy}
        onOk={() =>
          action.run(
            () =>
              reviewService.confirmTarget(r.id, {
                expectedVersion: snapshot!.version,
                targetId: r.targetId,
                comment,
                evidenceIds: docs.map((d) => d.current.id),
                attribution: docs.map(attribution),
                anchorVersionId: source?.current.id,
                anchorQuote: source && citation(source).quote,
                comparisonVersionId: bridge?.current.id,
                comparisonQuote: bridge && citation(bridge).quote,
              }),
            '核实依据已保存',
            () => setSnapshot(undefined),
          )
        }
      >
        <div className="stack">
          <Alert
            content={
              r.target.label +
              ' · ' +
              r.target.identifier +
              '。核对原始定位和比较日期。明确未评价或无法确认同一病灶时请补证。'
            }
          />
          {sources.error ? (
            <Alert
              type="error"
              content={<Button onClick={() => void sources.refetch()}>原件读取失败，重新加载</Button>}
            />
          ) : !sources.data ? (
            <p>正在加载原件…</p>
          ) : sourceChanged ? (
            <Alert
              type="warning"
              title="计划依据已更正或不可用"
              content="请关闭此窗口，核对原报告和最新版本。如需继续本轮，由主管医生在「变更计划」中选择新的依据版本，保存后重新发布安排。"
            />
          ) : (
            <>
              {source && quoteField(source, '计划依据')}
              {options.length > 0 && (
                <Select
                  placeholder="对照日期不同，请选择关联会诊原件"
                  allowClear
                  options={options.map((d) => ({
                    label: d.code + ' · ' + d.examDate,
                    value: d.current.id,
                  }))}
                  onChange={(v) => setComparison(v ?? '')}
                />
              )}
              {bridge && quoteField(bridge, '补充对照关联')}
              {docs.map((d) => {
                const parent = parentOf(d)
                const keep = !!preserved[d.current.id]
                return (
                  <div className="stack" key={d.current.id}>
                    {quoteField(d, keep ? '补充范围' : '本轮评价')}
                    {parent && (
                      <Checkbox
                        checked={keep}
                        onChange={(value) => setPreserved({ ...preserved, [d.current.id]: value })}
                      >
                        已核实补充件未改变原目标评价，引用父版原句
                      </Checkbox>
                    )}
                    {parent && keep && (
                      <>
                        <Alert content="请同时核对补充范围和父版评价，在下方说明保留依据。评价被撤销或不明确时请补证。" />
                        {quoteField(parent, '保留的父版评价')}
                      </>
                    )}
                  </div>
                )
              })}
              <Input.TextArea placeholder="填写同一目标关联依据" value={comment} onChange={setComment} />
            </>
          )}
          {changed && <Alert type="warning" content="记录已更新，请重新打开并核对原文" />}
          {action.error && <Alert type="error" content={action.error} />}
        </div>
      </Modal>
    </>
  )
}

export function SuggestNext({ r }: { r: RoundDetail }) {
  const [opened, setOpened] = useState<{ id: string; version: number }>()
  const [period, setPeriod] = useState<Period | null>(null)
  const [source, setSource] = useState('')
  const [comment, setComment] = useState('')
  const action = useAction()
  const docs = r.reports.filter((d) => d.status === 'VERIFIED' && !d.shared)
  const successor = r.targetRounds?.findLast(
    (row) => row.sequence > r.sequence && row.status !== 'CANCELLED',
  )
  const recorded = r.recommendations.some(
    (rec) => rec.status === 'PENDING_REVIEW' || rec.status === 'CONFIRMED',
  )
  const stale =
    !!opened &&
    (r.id !== opened.id ||
      r.version !== opened.version ||
      !!successor ||
      recorded ||
      (!!source && !docs.some((d) => d.current.id === source)))
  if (r.status === 'CANCELLED') return null
  // A later suggestion can arrive while the doctor is reading a different source.
  // Keep an open draft visible, but require a fresh decision after the update.
  if (!opened) {
    if (successor)
      return <Link to={'/doctor/followups/' + successor.id}>已有第 {successor.sequence} 轮，查看计划</Link>
    if (recorded) return <a href="#next-review">查看已有下一轮建议</a>
    if (!docs.length) return null
  }
  return (
    <>
      <Button
        onClick={() => {
          setPeriod(null)
          setSource('')
          setComment('')
          action.clear()
          setOpened({ id: r.id, version: r.version })
        }}
      >
        录入下一轮建议
      </Button>
      <Modal
        visible={!!opened}
        unmountOnExit
        title="下一轮建议 · 独立审核"
        onCancel={() => setOpened(undefined)}
        confirmLoading={action.busy}
        okButtonProps={{ disabled: !period || !source || !comment.trim() || stale }}
        onOk={() => {
          if (!opened || stale || !period) return
          return action.run(
            () =>
              arrangementService.suggest(opened.id, {
                expectedVersion: opened.version,
                period,
                sourceVersionId: source,
                comment,
              }),
            '已录入下一轮建议',
            () => setOpened(undefined),
          )
        }}
      >
        <div className="stack">
          {stale && <Alert type="warning" content="记录已更新，请重新打开并核实下一轮依据" />}
          {action.error && <Alert type="error" content={action.error} />}
          <Select
            placeholder="选择原文"
            value={source || undefined}
            options={docs.map((d) => ({
              label: d.code + ' · V' + d.current.version + ' · ' + d.examDate,
              value: d.current.id,
            }))}
            onChange={setSource}
          />
          <PeriodInput value={period} onChange={setPeriod} />
          <Input.TextArea placeholder="原文及建议依据" value={comment} onChange={setComment} />
        </div>
      </Modal>
    </>
  )
}

export function ComparisonChoice({ r }: { r: RoundDetail }) {
  const materials = r.reports.filter(
    (d) => d.status !== 'STALE' && (d.kind === 'RECHECK' || d.kind === 'SUPPLEMENT'),
  )
  const eligible = r.status === 'OPEN' && !!materials.length
  const candidates = useData(
    'comparison-options',
    () => documentService.forPatient(r.patientId),
    r.patientId,
    eligible,
  )
  if (!eligible) return null
  const choices =
    candidates.data?.items.filter(
      (d) =>
        d.status === 'VERIFIED' &&
        (d.kind === 'ORIGINAL' || d.kind === 'CONSULT') &&
        d.current.targetIds.length === 1 &&
        d.current.targetIds[0] === r.targetId &&
        d.current.signedAt &&
        materials.every((m) => d.examDate < m.examDate),
    ) ?? []
  if (!r.comparisonVersionId && !choices.length) return null
  return (
    <Command
      label="核查对照原件"
      fields={[
        {
          key: 'reference',
          label: '同目标早期原件',
          options: [
            ...choices.map((d) => ({
              label: d.code + ' · V' + d.current.version + ' · ' + d.examDate,
              value: d.current.id,
            })),
            ...(r.comparisonVersionId ? [{ value: 'remove', label: '解除本轮核查对照' }] : []),
          ],
        },
        reasonField('选择或解除对照的依据'),
      ]}
      submit={(v) =>
        arrangementService.comparison(r.id, {
          expectedVersion: r.version,
          versionId: v.reference === 'remove' ? null : v.reference,
          reason: v.reason,
        })
      }
      success="对照依据已记录"
    >
      只选择核实同一病灶所需的早期原件。已启用推理时，变更会按新上下文单独核查，保留旧结果。
      {r.comparisonVersionId && (
        <p>
          当前对照 · {choices.find((d) => d.current.id === r.comparisonVersionId)?.code ?? '依据已失效'}
        </p>
      )}
    </Command>
  )
}
