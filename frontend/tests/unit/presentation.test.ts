import { expect, it } from 'vitest'
import { eventTitle } from '../../src/utils/labels'

it('业务事件区分医生决定、任务和患者动作，并对未知代码保守显示', () => {
  expect(eventTitle('CONFIRM_PLAN')).toBe('确认随访计划')
  expect(eventTitle('REGISTER')).toBe('医生登记随访任务')
  expect(eventTitle('CONFIRM')).toBe('记录核实意见')
  expect(eventTitle('REVIEW_CORRECTION')).toBe('复核已结更正')
  expect(eventTitle('护士已签收')).toBe('护士已签收')
  expect(eventTitle('NEW_EVENT_2')).toBe('业务记录')
  expect(eventTitle('constructor')).toBe('业务记录')
})
