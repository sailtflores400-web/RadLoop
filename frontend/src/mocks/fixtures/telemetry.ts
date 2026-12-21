import dayjs from 'dayjs'
import type { Monitor, Series } from '@/contracts/operations'
import type { DB } from '../repositories/schema'
export function telemetry(db: DB): Monitor {
  const enabled = db.settings.aiEnabled
  const trend = (values: number[]): Series[] =>
    values.map((value, i) => ({
      label: dayjs()
        .subtract(values.length - 1 - i, 'hour')
        .format('HH:00'),
      value: enabled ? value : 0,
    }))
  const throughput = trend([48, 51, 46, 60, 73, 51, 44, 57, 68, 71, 62, 76])
  const latency = trend([790, 850, 764, 847, 875, 773, 707, 824, 912, 804, 714, 782])
  const running = db.jobs.filter((j) => j.status === 'RUNNING').length
  const failures = db.jobs.filter((j) => j.status === 'FAILED')
  const done = db.jobs.filter((j) => j.finishedAt && j.status !== 'CANCELLED')
  return {
    services: [
      ['React', '前端应用'],
      ['FastAPI', '业务接口 · MSW 模拟'],
      ['PostgreSQL', '数据持久化 · IndexedDB'],
      ['Worker', '推理任务调度模拟'],
      ['SGLang', '模型推理模拟'],
    ].map(([name, description], i) => ({
      name,
      description,
      status: i >= 3 && !enabled ? 'INACTIVE' : 'ONLINE',
    })),
    resources: [
      { label: 'CPU', value: 24 + running },
      { label: '内存', value: 56 },
      { label: '磁盘', value: 38 },
    ],
    throughput,
    latency,
    compare: [
      { label: '标准批次', value: 36 },
      { label: '连续批处理', value: 58 },
      { label: '前缀缓存', value: 76 },
    ],
    model: db.settings.model,
    device: 'NVIDIA A100 · 80 GB × 2',
    gpu: [
      { label: 'GPU 0 · 显存', value: enabled ? 71 : 0 },
      { label: 'GPU 1 · 显存', value: enabled ? 67 : 0 },
      { label: '计算利用率', value: enabled ? 54 + Math.min(running, 10) : 0 },
    ],
    incidents: failures.map(
      (j) =>
        '推理任务 ' +
        j.id.slice(0, 8) +
        ' · ' +
        (j.errors[0]?.includes(' · ') ? j.errors[0].split(' · ').pop() : '执行失败'),
    ),
    metrics: [
      { label: '吞吐量', value: throughput.at(-1)!.value, unit: '文档/min', route: '' },
      { label: 'P95 延迟', value: latency.at(-1)!.value, unit: 'ms', route: '' },
      { label: '处理文档', value: db.jobs.reduce((s, j) => s + j.processed, 0), unit: '份', route: '' },
      {
        label: '推理成功率',
        value: done.length
          ? Math.round((100 * done.filter((j) => j.status === 'SUCCEEDED').length) / done.length)
          : 0,
        unit: '%',
        route: '',
      },
    ],
    queue: ['QUEUED', 'RUNNING', 'SUCCEEDED', 'PARTIAL_FAILED', 'FAILED', 'CANCELLED'].map((label) => ({
      label,
      value: db.jobs.filter((j) => j.status === label).length,
    })),
  }
}
