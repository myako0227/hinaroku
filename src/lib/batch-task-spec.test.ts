import { describe, expect, it } from 'vitest'
import { BATCH_INTERVAL_MINUTES, BATCH_TASK_NAME, buildRegisterArgs, parseIsoDurationMinutes } from './batch-task-spec'

describe('parseIsoDurationMinutes', () => {
  it('分・時間・時間と分の繰り返し間隔を分に変換する', () => {
    expect(parseIsoDurationMinutes('PT30M')).toBe(30)
    expect(parseIsoDurationMinutes('PT1H')).toBe(60)
    expect(parseIsoDurationMinutes('PT1H30M')).toBe(90)
    expect(parseIsoDurationMinutes(' PT15M ')).toBe(15)
  })

  it('解釈できない形式は null', () => {
    expect(parseIsoDurationMinutes('')).toBeNull()
    expect(parseIsoDurationMinutes('P1D')).toBeNull()
    expect(parseIsoDurationMinutes('PT')).toBeNull()
  })
})

describe('タスクの登録', () => {
  it('install-task.ps1 に固定の間隔を渡す', () => {
    const args = buildRegisterArgs('C:\\app\\scripts\\install-task.ps1')
    expect(args).toContain('C:\\app\\scripts\\install-task.ps1')
    expect(args[args.indexOf('-IntervalMinutes') + 1]).toBe(String(BATCH_INTERVAL_MINUTES))
    expect(BATCH_TASK_NAME).toBe('hinaroku')
  })
})
