import { it, expect, describe } from 'vitest'
import { deniesAssessment } from '../../src/mocks/domain/inference'
import { transaction } from '../../src/mocks/repositories/store'
import { ok, send, setup, login } from './client'
import type { CaseInput } from '../../src/contracts/clinical'
setup()
const original: CaseInput = {
  patientId: 'patient0',
  exam: '胸部 CT',
  examDate: '2026-04-10',
  department: '放射科',
  reportIds: ['reportR1', 'reportM1'],
  reportVersionIds: ['reportR1v1', 'reportM1v1'],
  fileIds: [],
  content: '原始记录',
  opinion: '需对比右肺上叶',
  targetId: 'target0',
  targetLabel: '右肺上叶结节',
  period: { precision: 'MONTH', month: '2026-09' },
  requirements: '按会诊意见复查',
}
async function scan(doctor: string, patientId?: string) {
  const j = await ok('createJob', doctor, patientId ? { scope: 'PATIENT', patientId } : { scope: 'ALL' })
  const state = await ok('job', doctor, {}, j.jobId)
  expect(state.status).toBe('QUEUED')
  await transaction((db) => {
    db.jobs.find((x) => x.id === j.jobId)!.createdAt = new Date(Date.now() - 1000).toISOString()
  })
  expect((await ok('job', doctor, {}, j.jobId)).status).toBe('RUNNING')
  await transaction((db) => {
    db.jobs.find((x) => x.id === j.jobId)!.createdAt = new Date(Date.now() - 3000).toISOString()
  })
  return ok('job', doctor, {}, j.jobId)
}
describe('业务一致性与人工闭环', () => {
  it('病例单更正后新回执独立，患者无法查看撤回和历史发布', async () => {
    const d = await login('chen'),
      p = await login('13800000001')
    const draft = await ok('createCase', d, original)
    expect((await send('case', p, {}, draft.id)).status).toBe(403)
    const publication = await ok('publish', d, { expectedVersion: draft.version }, draft.id)
    const detail = await ok('case', p, {}, draft.id)
    expect(detail.taskStatus).toBeNull()
    const first = await ok(
      'acknowledge',
      p,
      { expectedVersion: publication.version, publicationId: detail.publication!.id },
      draft.id,
    )
    const second = await ok(
      'correct',
      d,
      { ...original, reason: '更正', content: '更正后内容', expectedVersion: first.version },
      draft.id,
    )
    const history = await ok('versions', d, {}, draft.id)
    expect(history.map((v) => v.receipt?.status)).toEqual(['PENDING', 'ACKNOWLEDGED'])
    expect(history.map((v) => v.content)).toEqual(['更正后内容', '原始记录'])
    expect((await send('versions', p, {}, draft.id)).status).toBe(403)
    expect(
      (
        await send(
          'acknowledge',
          p,
          { expectedVersion: second.version, publicationId: detail.publication!.id },
          draft.id,
        )
      ).status,
    ).toBe(409)
    await ok('withdraw', d, { reason: '重新审核', expectedVersion: second.version }, draft.id)
    expect((await send('case', p, {}, draft.id)).status).toBe(403)
  })
  it('相同核查重复执行不产生重复事项，覆盖不足仅提示数据缺失，证据逐字定位', async () => {
    const d = await login('chen')
    expect((await scan(d)).status).toBe('PARTIAL_FAILED')
    const initial = await ok('findings', d, { pageSize: 200 })
    await scan(d)
    const findings = await ok('findings', d, { pageSize: 200 })
    expect(findings.total).toBe(initial.total)
    for (const f of findings.items) {
      const detail = await ok('finding', d, {}, f.id)
      for (const ref of detail.evidence) {
        const doc = detail.reports.find(
          (d) => d.id === ref.documentId && d.current.id === ref.documentVersionId,
        )!
        expect(doc.current.content.slice(ref.start, ref.end)).toBe(ref.quote)
        expect(ref.patientId).toBe(f.patientId)
      }
      if (['patient7', 'patient8'].includes(f.patientId)) expect(f.kind).toBe('DATA_GAP')
    }
    expect(findings.items.some((f) => !f.roundId && f.kind === 'MISSING')).toBe(true)
    expect(findings.items.filter((f) => f.patientId === 'patient0' && f.kind === 'MISSING')).toHaveLength(1)
    const r = await ok('round', d, {}, 'round0')
    expect(r.plan.period).toEqual({ precision: 'MONTH', month: '2026-09' })
    expect(r.task).toBeNull()
    expect(r.targetRounds?.map((x) => x.id)).toEqual([r.id])
    expect(r.sources?.map((s) => s.id).sort()).toEqual(['reportM1v1', 'reportR1v1'])
    const report = await ok('report', d, { includeReview: '1' }, 'reportR1')
    expect(report.scheduleReview?.versionId).toBe('reportR1v1')
    expect(report.scheduleReview?.facts).toHaveLength(1)
    expect(report.scheduleReview?.evidence[0].quote).toContain('2026 年 10 月')
    expect(report.sourceRounds).toMatchObject([{ id: r.id, currentSource: false }])
    expect((await ok('report', d, {}, 'reportR1')).scheduleReview).toBeUndefined()
    const current = await ok('report', d, { includeReview: '1' }, 'reportM1')
    expect(current.sourceRounds).toMatchObject([{ id: r.id, currentSource: true }])
    const patient = await login('13800000001')
    expect((await send('report', patient, { includeReview: '1' }, 'reportR1')).status).toBe(403)
    const published = await ok('round', patient, {}, 'round0')
    expect(published.targetRounds).toBeUndefined()
    expect(published.sources).toBeUndefined()
  })
  it('登记复用预约，两个医生命令不能重复登记', async () => {
    const d = await login('chen'),
      r = await ok('round', d, {}, 'round2')
    const b = { roundId: r.id, planId: r.plan.id, expectedVersion: r.version, comment: '已核对' }
    const res = await Promise.all([send('register', d, b), send('register', d, b)])
    expect(res.map((x) => x.status).sort()).toEqual([200, 409])
    const after = await ok('round', d, {}, r.id)
    expect(after.task?.appointmentId).toBe(r.appointments[0].id)
    expect(after.appointments).toHaveLength(1)
  })
  it('AI 关闭后从手工计划、任务、材料审核到正式完成均独立可用', async () => {
    const admin = await login('admin'),
      d = await login('chen'),
      p = await login('13800000001'),
      n = await login('li')
    const { id: _, createdAt: _a, updatedAt: _b, version, ...s } = await ok('settings', admin)
    await ok('updateSettings', admin, { ...s, aiEnabled: false, expectedVersion: version })
    expect((await send('createJob', d, { scope: 'ALL' })).code).toBe('AI_DISABLED')
    const r = await ok('createPlan', d, {
      plan: {
        patientId: 'patient0',
        targetId: null,
        targetLabel: '右肺上叶结节',
        exam: '胸部 CT',
        period: { precision: 'MONTH', month: '2026-09' },
        requirements: '独立病灶，人工核对序列',
        sourceVersionId: null,
        caseId: null,
      },
    })
    const v = await ok('round', d, {}, r.id)
    expect(v.targetId).not.toBe('target0')
    const task = await ok('register', d, {
      roundId: r.id,
      expectedVersion: r.version,
      planId: v.plan.id,
      comment: '人工登记',
    })
    const a = await ok('assign', d, { nurseId: 'li', expectedVersion: task.version }, task.id)
    const accepted = await ok('accept', n, { expectedVersion: a.version }, task.id)
    const file = await ok('upload', p, {
      file: new File(['检查报告'], 'report.txt', { type: 'text/plain' }),
    })
    const report = await ok('submitReport', p, {
      taskId: task.id,
      expectedVersion: accepted.version,
      fileIds: [file.id],
      examDate: '2026-09-12',
      hospital: '市中心医院',
      content: '右肺上叶结节形态稳定。',
      supplementsVersionId: null,
    })
    await ok(
      'verify',
      n,
      { expectedVersion: report.version, matches: true, comment: '核对材料' },
      report.id,
    )
    const rv = await ok('report', d, {}, report.id),
      t = await ok('task', n, {}, task.id)
    await ok(
      'submitReview',
      n,
      { expectedVersion: t.version, reportVersionIds: [rv.current.id], comment: '申请审核' },
      task.id,
    )
    const pending = await ok('round', d, {}, r.id)
    const body = {
      expectedVersion: pending.version,
      evidenceIds: [rv.current.id],
      decision: 'CONFIRM_COMPLETE' as const,
      comment: '依据序列 4 人工对比，评价稳定',
    }
    expect((await send('complete', d, body, r.id)).code).toBe('TARGET_NOT_VERIFIED')
    expect((await send('complete', n, body, r.id)).status).toBe(403)
    const reviewed = await ok(
      'confirmTarget',
      d,
      { expectedVersion: pending.version, evidenceIds: body.evidenceIds, comment: body.comment },
      r.id,
    )
    await ok('complete', d, { ...body, expectedVersion: reviewed.version }, r.id)
    const result = await ok('round', p, {}, r.id)
    expect(result.task?.status).toBe('COMPLETED')
    expect(result.result).toBe(body.comment)
    expect(result.reviews).toHaveLength(0)
    expect((await send('download', admin, {}, file.id)).status).toBe(403)
  })
  it.each([
    ['本次未被提及。', true],
    ['本次未予描述。', true],
    ['已完成胸部 CT 检查。', true],
    ['胸部CT复查已完成。', true],
    ['已预约9月12日胸部CT检查。', true],
    ['9月12日已预约复查。', true],
    ['已预约2026-09-12 09:30胸部CT检查。', true],
    ['复查预约时间：2026-09-12 09:30。', true],
    ['已预约2026年9月12日09时30分复查胸部CT。', true],
    ['2026年9月12日上午已完成胸部CT检查。', true],
    ['已预约2026-09-12 09:30复查胸部 CT。', true],
    ['预约时间 2026-09-12 09:30。', true],
    ['预约时段：下午 13：30 至 14：30。', true],
    ['已预约，检查时间 9月12日 上午九点半。', true],
    ['已预约，2026-09-12 09:30。', true],
    ['：2026-09-12 09:30。', true],
    ['预约2026-09-12 09:30 · 虚构影像医院 · 胸部 CT。', true],
    ['预约日期 2026-09-12 09:30，检查医院：虚构演练医院。', true],
    ['预约日期 2026-09-12 09:30，检查医院：虚构院外。', true],
    ['预约日期 2026-09-12 09:30，检查医院：影迹一院东区。', true],
    ['预约日期 2026-09-12 09:30，检查医院：演练医院（东区）。', true],
    ['预约日期 2026-09-12 09:30，检查医院：院外复查点。', true],
    ['2026-09-12 09:30 · 虚构院外 · 胸部 CT。', true],
    ['2026-09-12 09:30 · 影迹一院（东区） · 低剂量胸部 CT。', true],
    ['原预约 2026-09-12 09:30，检查项目：胸部 CT，医院：虚构院外。', true],
    ['原预约 2026-09-12 09:30 检查项目 胸部 CT 医院 虚构院外。', true],
    ['原预约 2026-09-12 09:30 检查项目 ' + '甲'.repeat(80) + ' 医院 ' + '乙'.repeat(80) + '。', true],
    ['预约日期 2026-09-12，检查项目 胸部 CT，检查医院 虚构院外。', true],
    ['预约日期：2026-09-12，预约时段：09:30，检查医院：虚构院外，本次未评价。', true],
    ['检查医院：虚构院外，预约日期 2026-09-12 09:30。', true],
    ['预约日期 2026-09-12 09:30，检查医院：虚构院外，较前未见增大。', false],
    ['原预约 2026-09-12 09:30，检查项目：胸部 CT，医院：虚构院外，直径 5.2 mm。', false],
    ['2026-09-12 09:30 · 虚构院外 · 胸部 CT 示直径 5.2 mm。', false],
    ['较前缩小，预约日期 2026-09-12 09:30，检查医院：虚构院外。', false],
    ['复查见 5.2 mm，检查医院：演练医院（东区）。', false],
    ['本次医院报告显示较前缩小。', false],
    ['预约日期 2026-09-12 09:30，检查医院：院外 CT 示直径5.2mm。', false],
    ['原预约 2026-09-12 09:30，检查项目：胸部高分辨率CT，医院：演练点。', true],
    ['2026-09-12 09:30 · 虚构院外 · 胸部高分辨率CT。', true],
    ['2026-09-12 09:30 · 虚构院外 · 胸部高分辨率CT，较前稳定。', false],
    ['2026-09-12 09:30 · 虚构院外 · 胸部高分辨率CT示直径5.2mm。', false],
    ['较前缩小，预约日期 2026-09-12 09:30，检查医院：院外 本次未作评价。', true],
    ['原预约 2026-09-12 09:30，检查项目：胸部高分辨率CT，医院：虚构示范点。', true],
    ['原预约 2026-09-12 09:30，检查项目：无增强胸部扫描，医院：示范区。', true],
    ['2026-09-12 09:30 · 虚构院外 · 胸部 CT 直径5.2mm。', false],
    ['复查记录 已预约2026-09-12 09:30。', true],
    ['预约记录 2026-09-12 09:30。', true],
    ['预约日期 2026-09-12 09:30，检查医院：虚构演练医院，结节较前缩小。', false],
    ['2026-09-12 09:30 · 虚构影像医院 · 胸部 CT 示直径 5.2 mm。', false],
    ['复查记录 2026-09-12 09:30，未见增大。', false],
    ['预约日期 2026-09-12 09:30，检查医院：虚构医院，较前缩小，复查地点为虚构院。', false],
    ['已于2026-09-12 09:30完成胸部 CT 检查，较前未见增大。', false],
    ['9月12日上午九点半复查 CT 示直径 5.2 mm。', false],
    ['复查时间：2026-09-12 09:30，直径约6毫米。', false],
    ['2026-09-12 09:30 已完成复查，本次未评价。', true],
    ['直径 5.2 mm，已预约2026-09-12 09:30复查。', false],
    ['已完成复查，报告待出。', true],
    ['复查报告已提交。', true],
    ['复查材料已核实。', true],
    ['检查报告审核中。', true],
    ['未能完成胸部CT复查。', true],
    ['已赴约。', true],
    ['已收到报告。', true],
    ['已收到报告，较前未见明显增大。', false],
    ['已完成胸部 CT 检查，较前增大。', false],
    ['已完成复查，报告已提交，较前增大。', false],
    ['9月12日复查CT示直径5.3毫米。', false],
    ['下月复查。', true],
    ['拟对照。', true],
    ['较前稳定，拟对照下次影像。', false],
    ['较前未见增大。', false],
  ] as const)('演示中的核实提示保留当前观察结果 %s', (suffix, blocked) => {
    const label = '右肺上叶结节'
    expect(deniesAssessment({ content: label + suffix }, label)).toBe(blocked)
  })
  it.each([
    ['结节1', '结节10较前稳定。', true],
    ['结节１', '结节１０较前稳定。', true],
    ['结节A', '结节AB形态同前。', true],
    ['结节1', '结节10稳定。结节1较前缩小。', false],
    ['结节A', '结节A形态同前。', false],
    ['结节', '结节5.2mm，形态同前。', false],
  ] as const)('演示中的目标编号按完整标识核对 %s %s', (label, content, blocked) => {
    expect(deniesAssessment({ content }, label)).toBe(blocked)
  })
  it.each([
    ['左侧结节形态同前。', true],
    ['结节乙稳定。', true],
    ['结节2稳定。', true],
    ['结节乙稳定。结节增大。', false],
    ['结节2026年9月与原片对照稳定。', false],
  ] as const)('演示中的短名称不能借用另一目标的结论 %s', (content, blocked) => {
    expect(deniesAssessment({ content }, '结节', ['左侧结节', '结节乙', '结节2'])).toBe(blocked)
  })
  it.each([
    ['甲状腺结节1已预约复查。', true],
    ['甲状腺结节1已完成预约，甲状腺结节2大小稳定。', true],
    ['甲状腺结节1较前缩小，甲状腺结节2已预约。', false],
    ['甲状腺结节1已预约，现与原片对照稳定。', false],
  ] as const)('演示中登记预约不能借用下一目标的结果 %s', (content, blocked) => {
    expect(deniesAssessment({ content }, '甲状腺结节1', ['甲状腺结节2'])).toBe(blocked)
  })
  it('演示中的已关联材料和医生勾选也不能越过明确未评价', async () => {
    const d = await login('chen')
    const r = await ok('round', d, {}, 'round12')
    const n = await login('li')
    const old = r.reports.find((x) => x.kind === 'RECHECK')!
    const amended = await ok(
      'correctReport',
      d,
      {
        expectedVersion: old.version,
        targetIds: [r.targetId],
        content: r.target.label + '未在本次扫描范围内。',
        reason: '补充检查范围',
      },
      old.id,
    )
    await ok(
      'verify',
      n,
      { expectedVersion: amended.version, matches: true, comment: '身份与项目相符' },
      old.id,
    )
    const active = await ok('round', n, {}, r.id)
    const evidenceIds = [active.reports.find((x) => x.id === old.id)!.current.id]
    await ok(
      'submitReview',
      n,
      {
        expectedVersion: active.task!.version,
        reportVersionIds: evidenceIds,
        comment: '请核实检查范围',
      },
      active.task!.id,
    )
    const pending = await ok('round', d, {}, r.id)
    const body = { expectedVersion: pending.version, evidenceIds, comment: '材料已收' }
    expect((await send('confirmTarget', d, body, r.id)).code).toBe('TARGET_NOT_VERIFIED')
    expect((await send('complete', d, { ...body, decision: 'CONFIRM_COMPLETE' }, r.id)).code).toBe(
      'TARGET_NOT_VERIFIED',
    )
    expect((await ok('round', d, {}, r.id)).status).toBe('OPEN')
  })
  it('旧版本证据和过时的审核决定不能完成本轮', async () => {
    const d = await login('chen')
    const r = await ok('round', d, {}, 'round12')
    const old = r.reports.find((x) => x.kind === 'RECHECK')!
    const f = (await ok('findings', d, { roundId: r.id })).items[0]
    expect(f.kind).toBe('INSUFFICIENT')
    const body = {
      decision: 'CONFIRM_COMPLETE',
      comment: '复查审核',
      evidenceIds: [old.current.id],
      expectedVersion: r.version,
    }
    expect((await send('complete', d, body, r.id)).code).toBe('TARGET_NOT_VERIFIED')
    await ok(
      'correctReport',
      d,
      {
        expectedVersion: old.version,
        reason: '补充评价',
        content: '原目标已核实',
        targetIds: [r.targetId],
      },
      old.id,
    )
    expect((await ok('finding', d, {}, f.id)).status).toBe('STALE')
    expect((await send('complete', d, body, r.id)).code).toBe('VERSION_CONFLICT')
    const next = await ok('round', d, {}, r.id)
    expect(next.status).toBe('OPEN')
    expect(next.task?.status).toBe('IN_PROGRESS')
    expect(await ok('documentVersions', d, {}, old.id)).toHaveLength(2)
  })
  it('导入独立报告，失败行可重试且成功记录不重复', async () => {
    const d = await login('chen'),
      admin = await login('admin')
    const b = await ok('import', admin, {
      source: 'REPORT',
      fileName: 'test.csv',
      rows: [
        {
          number: 'RL-10001',
          exam: '胸部 CT',
          code: 'T1',
          date: '2026-01-01',
          content: '建议 2026 年 7 月复查',
        },
        { number: 'bad' },
      ],
    })
    const item = (await ok('imports', admin)).items[0]
    expect(item.status).toBe('PARTIAL_FAILED')
    expect(item.canRetry).toBe(true)
    await ok('retryImport', admin, { expectedVersion: b.version }, b.id)
    const [parent] = (await ok('imports', admin, { status: 'PARTIAL_FAILED' })).items
    expect(parent.canRetry).toBe(false)
    expect((await send('retryImport', admin, { expectedVersion: parent.version }, parent.id)).status).toBe(
      409,
    )
    const [child] = (await ok('imports', admin, { status: 'FAILED' })).items
    expect(child.retryOf).toBe(parent.id)
    expect(child.canRetry).toBe(true)
    const docs = await ok('documents', d, { keyword: 'T1' })
    expect(docs.items.filter((x) => x.code === 'T1')).toHaveLength(1)
    await scan(d, 'patient0')
    expect(
      (await ok('findings', d, { patientId: 'patient0', kind: 'MISSING' })).items.some(
        (f) => f.roundId === null,
      ),
    ).toBe(true)
  })
})

describe('版本引用与跨对象审核', () => {
  it('草稿引用旧报告时禁止发布，未发布的报告更正不能被患者读取', async () => {
    const d = await login('chen'),
      p = await login('13800000001')
    const draft = await ok('createCase', d, original)
    const published = await ok('publishForm', d, { draft: original })
    const initial = await ok('report', p, {}, 'reportR1')
    const changed = await ok(
      'correctReport',
      d,
      { expectedVersion: initial.version, content: '院内修订记录', targetIds: [], reason: '更正原文' },
      initial.id,
    )
    expect(changed.version).toBeGreaterThan(initial.version)
    expect((await send('report', p, {}, initial.id)).status).toBe(403)
    expect((await ok('case', p, {}, published.id)).current.reportVersionIds).toContain(
      initial.currentVersionId,
    )
    expect((await send('publish', d, { expectedVersion: draft.version }, draft.id)).code).toBe(
      'REPORT_CHANGED',
    )
    expect((await ok('case', d, {}, draft.id)).status).toBe('DRAFT')
    const after = await ok('report', d, {}, initial.id)
    await ok(
      'correct',
      d,
      {
        ...original,
        expectedVersion: published.version,
        reason: '确认新版本',
        content: after.current.content,
        reportVersionIds: [after.current.id, 'reportM1v1'],
      },
      published.id,
    )
    expect((await ok('report', p, {}, initial.id)).current.content).toBe('院内修订记录')
  })
  it('一份报告提供两个目标的证据，更正会暂停两轮原结论并要求重新签收', async () => {
    const d = await login('chen'),
      n = await login('li')
    const first = await ok('round', d, {}, 'round18')
    const source = first.reports.find((x) => x.kind === 'RECHECK')!
    const second = await ok('createPlan', d, {
      plan: {
        patientId: first.patientId,
        targetId: null,
        targetLabel: '同次检查的另一目标',
        exam: first.plan.exam,
        period: first.plan.period,
        requirements: '比对不同图像层面',
        caseId: null,
        sourceVersionId: null,
      },
    })
    const r = await ok('round', d, {}, second.id)
    const task = await ok('register', d, {
      roundId: r.id,
      expectedVersion: r.version,
      planId: r.plan.id,
      comment: '登记第二目标',
    })
    const a = await ok('assign', d, { nurseId: 'li', expectedVersion: task.version }, task.id)
    await ok('accept', n, { expectedVersion: a.version }, task.id)
    const before = await ok('round', d, {}, r.id)
    const ref = {
      expectedVersion: before.version,
      reportVersionId: source.currentVersionId,
      comment: '原报告序列 3 图像分别覆盖两项目标',
    }
    expect((await send('linkEvidence', n, ref, r.id)).status).toBe(403)
    expect((await send('linkEvidence', d, { ...ref, reportVersionId: 'reportF12v1' }, r.id)).status).toBe(
      422,
    )
    await ok('linkEvidence', d, ref, r.id)
    const linked = await ok('round', n, {}, r.id)
    expect(linked.reports[0].shared).toBe(true)
    expect(linked.reports[0].currentVersionId).toEqual(source.currentVersionId)
    await ok(
      'submitReview',
      n,
      {
        expectedVersion: linked.task!.version,
        reportVersionIds: [source.currentVersionId],
        comment: '材料已核对',
      },
      task.id,
    )
    const submitted = await ok('round', d, {}, r.id)
    const result = await ok(
      'complete',
      d,
      {
        expectedVersion: submitted.version,
        decision: 'CONFIRM_COMPLETE',
        evidenceIds: [source.currentVersionId],
        comment: '第二目标稳定',
      },
      r.id,
    )
    expect((await ok('round', d, {}, first.id)).result).toBe(first.result)
    await ok(
      'correctReport',
      d,
      { expectedVersion: source.version, content: '更正复查评价', reason: '补充说明', targetIds: [] },
      source.id,
    )
    for (const id of [first.id, result.id]) {
      const updated = await ok('round', d, {}, id)
      expect(updated.status).toBe('OPEN')
      expect(updated.result).toBe('')
      expect(updated.resultUnderReview).toBe(true)
      expect(updated.task?.ownerId).toBeNull()
      expect(updated.task?.status).toBe('PENDING_ACCEPTANCE')
      expect(updated.reviews.some((x) => x.decision === 'CONFIRM_COMPLETE')).toBe(true)
      expect(updated.reports.every((x) => x.currentVersionId !== source.currentVersionId)).toBe(true)
    }
    const stale = await ok('round', d, {}, r.id)
    await ok('accept', n, { expectedVersion: stale.task!.version }, task.id)
    const active = await ok('task', n, {}, task.id)
    expect(
      (
        await send(
          'submitReview',
          n,
          {
            expectedVersion: active.version,
            reportVersionIds: [source.currentVersionId],
            comment: '过期证据',
          },
          task.id,
        )
      ).code,
    ).toBe('INVALID_EVIDENCE')
  })
})

describe('核查任务与人工处置衔接', () => {
  it('从独立签发文档补建有效计划，再扫描去重并完成登记', async () => {
    const d = await login('chen')
    const f = (await ok('findings', d, { patientId: 'patient14', kind: 'MISSING' })).items[0]
    const initial = await ok('finding', d, {}, f.id)
    expect(initial.round).toBeNull()
    expect(initial.planSuggestion).toEqual({
      sourceVersionId: initial.reports[0].current.id,
      targetLabel: initial.reports[0].target?.label,
      exam: '胸部 CT',
      period: expect.objectContaining({ precision: 'MONTH' }),
    })
    const plan = await ok('createPlan', d, {
      findingId: f.id,
      expectedVersion: f.version,
      plan: {
        patientId: f.patientId,
        targetId: f.targetId,
        targetLabel: '独立目标',
        caseId: null,
        exam: initial.reports[0].exam,
        period: { precision: 'MONTH', month: '2027-02' },
        requirements: '原始报告与图像人工核实',
        sourceVersionId: f.versionIds[0],
      },
    })
    await scan(d, f.patientId)
    const findings = await ok('findings', d, {
      patientId: f.patientId,
      kind: 'MISSING',
      status: 'PENDING_REVIEW',
    })
    expect(findings.total).toBe(1)
    const attached = await ok('finding', d, {}, f.id)
    expect(attached.round?.id).toBe(plan.id)
    expect(attached.evidence[0].roundId).toBe(plan.id)
    expect(attached.summary).toContain('2027 年 2 月')
    await ok('register', d, {
      roundId: plan.id,
      planId: attached.round!.plan.id,
      expectedVersion: plan.version,
      findingId: f.id,
      findingVersion: attached.version,
      comment: '已人工确认',
    })
    expect((await ok('finding', d, {}, f.id)).status).toBe('RESOLVED')
  })
  it('推理重试复用输入版本，运行中更正文档不会按旧快照生成结论', async () => {
    const d = await login('chen'),
      admin = await login('admin')
    const failed = (await ok('jobs', admin, { status: 'FAILED' })).items[0]
    const retry = await ok('retryJob', admin, { expectedVersion: failed.version }, failed.id)
    const state = await ok('job', d, {}, retry.jobId)
    expect(state.retryOf).toBe(failed.id)
    expect(state.versionIds.length).toBe(failed.documentCount)
    expect((await send('retryJob', admin, { expectedVersion: failed.version }, failed.id)).status).toBe(409)
    const report = await ok('report', d, {}, 'reportR1')
    await ok(
      'correctReport',
      d,
      {
        expectedVersion: report.version,
        reason: '版本已变更',
        content: '新原文，建议 10 月复查',
        targetIds: [],
      },
      report.id,
    )
    await transaction((db) => {
      db.jobs.find((x) => x.id === state.id)!.createdAt = new Date(Date.now() - 3000).toISOString()
    })
    const stale = await ok('job', d, {}, state.id)
    expect(stale.status).toBe('PARTIAL_FAILED')
    expect(stale.errors.join('')).toContain('报告版本已更正')
    const results = await ok('findings', d, { patientId: 'patient0' })
    expect(results.items).toHaveLength(0)
    expect(stale.errors.join('')).toContain('同轮次证据已变化')
    const refreshed = await scan(d, 'patient0')
    expect(refreshed.status).toBe('SUCCEEDED')
    const findings = await ok('findings', d, { patientId: 'patient0' })
    expect(findings.items.length).toBeGreaterThan(0)
    expect(findings.items.some((f) => f.versionIds.includes(report.currentVersionId))).toBe(false)
  })
  it('核查期间收到新的复查报告时停止该轮核查，再次发起后才评价新材料', async () => {
    const d = await login('chen')
    const n = await login('li')
    const task = await ok('task', n, {}, 'task6')
    const file = await ok('upload', n, {
      file: new File(['示例报告'], 'recheck.txt', { type: 'text/plain' }),
    })
    const { jobId } = await ok('createJob', d, { scope: 'PATIENT', patientId: task.patientId })
    const submitted = await ok('submitReport', n, {
      expectedVersion: task.version,
      taskId: task.id,
      hospital: '市中心检查科',
      fileIds: [file.id],
      content: '本次仅评价左肺下叶，未评价原随访对象。',
      examDate: '2026-12-17',
      supplementsVersionId: null,
    })
    const report = await ok('report', d, {}, submitted.id)
    await transaction((db) => {
      db.jobs.find((j) => j.id === jobId)!.createdAt = new Date(Date.now() - 3000).toISOString()
    })
    const partial = await ok('job', d, {}, jobId)
    expect(partial.versionIds).not.toContain(report.currentVersionId)
    expect(partial.status).toBe('PARTIAL_FAILED')
    expect(partial.errors.join('')).toContain('同轮次证据已变化')
    const q = { patientId: task.patientId, kind: 'INSUFFICIENT' as const }
    expect((await ok('findings', d, q)).total).toBe(0)
    const fresh = await scan(d, task.patientId)
    expect(fresh.status).toBe('SUCCEEDED')
    const items = (await ok('findings', d, q)).items
    expect(items).toHaveLength(1)
    expect(items[0].jobId).toBe(fresh.id)
    expect(items[0].versionIds).toContain(report.currentVersionId)
  })
  it('关闭 AI 取消在途任务，未产生医疗计划或审核结论', async () => {
    const admin = await login('admin'),
      d = await login('chen')
    const j = await ok('createJob', d, { scope: 'PATIENT', patientId: 'patient0' })
    const { id: _, createdAt: _a, updatedAt: _b, version, ...settings } = await ok('settings', admin)
    await ok('updateSettings', admin, { ...settings, aiEnabled: false, expectedVersion: version })
    expect((await ok('job', d, {}, j.jobId)).status).toBe('CANCELLED')
    expect((await ok('findings', d, { patientId: 'patient0' })).total).toEqual(0)
    expect((await ok('round', d, {}, 'round0')).task).toBeNull()
  })
  it('会诊讨论保留候选时间与原有效计划，正式调整重新判定改期审批范围', async () => {
    const d = await login('chen'),
      n = await login('li'),
      p = await login('13800000001')
    const f = (await ok('findings', d, { patientId: 'patient11', kind: 'PLAN_CHANGE' })).items[0]
    const detail = await ok('finding', d, {}, f.id)
    expect(detail.changes[0].confirmed).toBe(false)
    expect(detail.round?.plan.period.precision).toBe('RANGE')
    const r = await ok('round', d, {}, 'round0')
    const t = await ok('register', d, {
      roundId: r.id,
      planId: r.plan.id,
      expectedVersion: r.version,
      comment: '人工核实',
    })
    const a = await ok('assign', d, { nurseId: 'li', expectedVersion: t.version }, t.id)
    const accepted = await ok('accept', n, { expectedVersion: a.version }, t.id)
    const booking = await ok('book', n, {
      taskId: t.id,
      expectedVersion: accepted.version,
      hospital: '市中心医院',
      date: '2026-09-05',
      slot: '上午',
    })
    const req = await ok('reschedule', p, {
      appointmentId: booking.id,
      expectedVersion: booking.version,
      desiredDate: '2026-09-28',
      reason: '调整',
      notes: '',
    })
    expect((await ok('changes', n)).items[0].needsDoctor).toBe(false)
    const before = await ok('round', d, {}, r.id)
    await ok(
      'amendPlan',
      d,
      {
        expectedVersion: before.version,
        period: { precision: 'RANGE', start: '2026-09-01', end: '2026-09-21' },
        requirements: '按会诊要求调整',
        comment: '核实范围',
        sourceVersionId: null,
      },
      before.id,
    )
    const change = (await ok('changes', n)).items[0]
    expect(change.needsDoctor).toBe(true)
    expect(
      (await send('approve', n, { expectedVersion: req.version, comment: '同意' }, req.id)).status,
    ).toBe(409)
    const coordinated = await ok(
      'coordinate',
      n,
      { expectedVersion: change.version, comment: '请审批' },
      req.id,
    )
    await ok('reject', d, { expectedVersion: coordinated.version, comment: '保留原预约' }, req.id)
    const result = await ok('round', p, {}, r.id)
    expect(result.appointments[0].date).toBe('2026-09-05')
    expect(result.changes[0].status).toBe('REJECTED')
  })
  it('更正操作中途校验失败时，原发布记录和回执均回滚', async () => {
    const d = await login('chen'),
      p = await login('13800000001')
    const pub = await ok('publishForm', d, { draft: original })
    const saved = await ok('case', p, {}, pub.id)
    const invalid = { ...original, expectedVersion: pub.version, reason: '错误关联', targetId: 'target1' }
    expect((await send('correct', d, invalid, pub.id)).status).toBe(422)
    expect(await ok('case', p, {}, pub.id)).toEqual(saved)
    expect(await ok('versions', d, {}, pub.id)).toHaveLength(1)
  })
})

it('文件移除仅对本人暂存文件生效，已引用的历史附件始终保留', async () => {
  const d = await login('chen'),
    p = await login('13800000001')
  const file = new File(['仅供虚构演示'], '演示.txt', { type: 'text/plain' })
  const f = await ok('upload', d, { file })
  expect((await send('discardFile', p, { expectedVersion: f.version }, f.id)).status).toBe(403)
  expect((await send('download', p, {}, f.id)).status).toBe(403)
  await ok('discardFile', d, { expectedVersion: f.version }, f.id)
  expect((await send('download', d, {}, f.id)).status).toBe(404)
  const attached = await ok('upload', d, { file })
  const sheet = await ok('publishForm', d, { draft: { ...original, fileIds: [attached.id] } })
  const bytes = await ok('download', p, {}, attached.id)
  expect(Buffer.from(bytes.base64, 'base64').toString()).toBe('仅供虚构演示')
  expect(await transaction((db) => Object.keys(db.fileData).length, false)).toBe(0)
  await ok('withdraw', d, { reason: '审核撤回', expectedVersion: sheet.version }, sheet.id)
  expect((await send('download', p, {}, attached.id)).status).toBe(403)
  expect((await send('discardFile', d, { expectedVersion: attached.version }, attached.id)).code).toBe(
    'FILE_REFERENCED',
  )
})

it('补证应回应所指定版本，患者无需获得尚未发布的报告原件', async () => {
  const d = await login('chen'),
    n = await login('li'),
    p = await login('13800000001')
  const r = await ok('round', d, {}, 'round0')
  const task = await ok('register', d, {
    roundId: r.id,
    expectedVersion: r.version,
    planId: r.plan.id,
    comment: '核对登记',
  })
  const a = await ok('assign', d, { nurseId: 'li', expectedVersion: task.version }, task.id)
  const accepted = await ok('accept', n, { expectedVersion: a.version }, task.id)
  const file = await ok('upload', n, { file: new File(['未发布报告'], 'r2.txt', { type: 'text/plain' }) })
  const submitted = await ok('submitReport', n, {
    expectedVersion: accepted.version,
    taskId: task.id,
    hospital: '检查中心',
    fileIds: [file.id],
    content: '未评价原对象',
    examDate: '2026-09-12',
    supplementsVersionId: null,
  })
  const report = await ok('report', n, {}, submitted.id)
  await ok('returnReport', n, { expectedVersion: report.version, reason: '请补充医师签章' }, report.id)
  const visible = await ok('round', p, {}, r.id)
  expect(visible.reports).toHaveLength(0)
  expect(visible.requests[0].reportVersionId).toBe(report.currentVersionId)
  expect((await send('download', p, {}, file.id)).status).toBe(403)
  const material = await ok('upload', p, { file: new File(['补充材料'], 's1.txt', { type: 'text/plain' }) })
  const body = {
    taskId: task.id,
    expectedVersion: visible.task!.version,
    examDate: '2026-09-12',
    hospital: '检查中心',
    content: '已签章',
    fileIds: [material.id],
    supplementsVersionId: report.currentVersionId,
  }
  expect((await send('submitReport', p, { ...body, supplementsVersionId: null })).status).toBe(422)
  expect((await send('submitReport', p, { ...body, signedAt: '2026-09-11T14:00:00Z' })).status).toBe(422)
  expect((await send('submitReport', p, { ...body, examDate: '2026-09-13' })).status).toBe(422)
  const issued = '2026-09-12T16:30:00Z'
  const added = await ok('submitReport', p, { ...body, signedAt: issued })
  const update = await ok('round', p, {}, r.id)
  expect(update.requests[0].status).toBe('SUBMITTED')
  expect(update.reports.map((x) => x.id)).toEqual([added.id])
  expect(update.reports[0].current.signedAt).toBe(issued)
  expect(update.reports[0].supplementsVersionId).toBe(report.currentVersionId)
})

it('否定随访和仅描述既往复查不判漏登，未确认会诊不会改变正式计划', async () => {
  const a = await login('admin'),
    d = await login('chen')
  const base = { number: 'RL-10001', exam: '胸部 CT', date: '2026-04-10' }
  await ok('import', a, {
    source: 'REPORT',
    fileName: '独立报告.csv',
    rows: [
      { ...base, code: 'NEG', content: '小结节稳定，无需定期复查。' },
      { ...base, code: 'PAST', content: '既往复查资料已阅，未发现新的影像学改变。' },
      { ...base, code: 'POS', content: '右肺上叶见结节。建议 10 月复查胸部 CT。' },
      { ...base, code: 'ERR', content: '错误时间', signedAt: '2026-01-01T00:00:00+08:00' },
    ],
  })
  expect((await ok('imports', a)).items[0].count).toBe(3)
  await ok('import', a, {
    source: 'CONSULT',
    fileName: '会诊记录.csv',
    rows: [{ ...base, code: 'DISCUSS', content: '讨论拟提前到 8 月复查。', roundId: 'round0' }],
  })
  await scan(d, 'patient0')
  const all = (await ok('findings', d, { patientId: 'patient0' })).items
  const standalone = all.filter((f) => f.kind === 'MISSING' && !f.roundId)
  expect(standalone).toHaveLength(1)
  const detail = await ok('finding', d, {}, standalone[0].id)
  expect(detail.reports[0].code).toBe('POS')
  expect(detail.planSuggestion).toBeNull()
  expect(detail.evidence).toHaveLength(2)
  expect(detail.extractions[0].facts.map((x) => x.kind)).toEqual(['SCHEDULE', 'TARGET'])
  const change = await ok('finding', d, {}, all.find((x) => x.kind === 'PLAN_CHANGE')!.id)
  expect(
    change.changes.find((x) => x.proposed.precision === 'MONTH' && x.proposed.month === '2026-08')
      ?.confirmed,
  ).toBe(false)
  expect(change.round?.plan.period).toEqual({ precision: 'MONTH', month: '2026-09' })
})
