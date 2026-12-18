import { expect, it } from 'vitest'
import { appointment } from '../../src/contracts/clinical'
import { codepointSlice } from '../../src/utils/evidence'

it('B1 无轮次仍为有效预约，不能据此推导计划或任务', () => {
  expect(appointment.shape.roundId.safeParse(null).success).toBe(true)
})

it('按 Unicode 码点标记多行中文、重复句与非 BMP 字符', () => {
  const text = '🫁甲\n句。句。'
  expect(codepointSlice(text, 1, 4)).toBe('甲\n句')
  expect(codepointSlice(text, 5, 7)).toBe('句。')
  expect(codepointSlice(text, 7, 9)).toBe('')
})

import { reportVersion, reportInput } from '../../src/contracts/clinical'
import { httpApi } from '../../src/contracts/phase2'
it('全文和引文保留首尾空白以及换行，用同一段逐字原件校验偏移', () => {
  const source = ' \n🫁结节稳定。\n  '
  for (const parser of [
    reportVersion.shape.content,
    reportInput.shape.content,
    httpApi.signReport.input.shape.content,
    httpApi.correctReport.input.shape.content,
  ]) {
    expect(parser.parse(source)).toBe(source)
    expect(parser.safeParse('  \n ').success).toBe(false)
  }
})

import { evidenceSegments } from '../../src/utils/evidence'

it('重叠引文分别可定位，非逐字引文不能高亮或挤掉其他依据', () => {
  const content = '🫁甲\n乙丙丁。'
  const spans = evidenceSegments(content, [
    { id: 'a', start: 1, end: 5, quote: '甲\n乙丙' },
    { id: 'b', start: 3, end: 6, quote: '乙丙丁' },
    { id: 'c', start: 4, end: 6, quote: '错句' },
  ])
  expect(spans.map((s) => s.text).join('')).toBe(content)
  expect(spans.flatMap((s) => s.starts)).toEqual(['a', 'b'])
  expect(
    spans
      .filter((s) => s.marked)
      .map((s) => s.text)
      .join(''),
  ).toBe('甲\n乙丙丁')
})

import { name, note, text, verbatim } from '../../src/contracts/base'
import { z } from 'zod'

it('与 OpenAPI 一致按 Unicode 码点校验长度，拒绝孤立代理项和 NUL', () => {
  for (const [schema, limit] of [
    [verbatim, 5000],
    [text, 5000],
    [note, 5000],
    [name, 80],
  ] as const) {
    const sample = '🫁'.repeat(limit - 1) + '。'
    expect(schema.safeParse(sample).success).toBe(true)
    expect(schema.safeParse(sample + '乙').success).toBe(false)
    expect(schema.safeParse('甲\0乙').success).toBe(false)
    expect(schema.safeParse('甲\ud800乙').success).toBe(false)
    expect(z.toJSONSchema(schema).maxLength).toBe(limit)
  }
})

it('非整数与非数值偏移不能截取成有效原句', () => {
  expect(codepointSlice('甲乙', 0.5, 1)).toBe('')
  expect(codepointSlice('甲乙', NaN, 1)).toBe('')
  expect(codepointSlice('甲乙', 0, 1.8)).toBe('')
})
