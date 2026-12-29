import { describe, expect, it } from 'vitest'
import { isSameFolder, parseTaskListJson, psQuote } from './scheduled-tasks'

describe('parseTaskListJson（PowerShell の JSON 出力）', () => {
  it('空・配列・単一オブジェクトを一覧にする', () => {
    expect(parseTaskListJson('')).toEqual([])
    expect(parseTaskListJson('[]')).toEqual([])
    const one = '{"name":"hinaroku","interval":"PT30M","startBoundary":"2026-11-30T19:00:00"}'
    expect(parseTaskListJson(one)).toEqual([
      { name: 'hinaroku', interval: 'PT30M', startBoundary: '2026-11-30T19:00:00', workingDir: '' },
    ])
    expect(parseTaskListJson(`[${one},${one}]`)).toHaveLength(2)
  })

  it('欠けた項目は空文字にする', () => {
    expect(parseTaskListJson('[{"name":"a"}]')[0]).toEqual({
      name: 'a',
      interval: '',
      startBoundary: '',
      workingDir: '',
    })
  })
})

describe('isSameFolder', () => {
  it('大文字小文字と区切りの違いは同じ、別のフォルダは違う', () => {
    expect(isSameFolder('C:\\Apps\\Hina\\', 'c:/apps/hina')).toBe(true)
    expect(isSameFolder('C:\\apps\\hina', 'C:\\apps\\hina2')).toBe(false)
  })
})

describe('psQuote', () => {
  it("単一引用符で囲み、中の ' は '' にする", () => {
    expect(psQuote('hinaroku-res-*')).toBe("'hinaroku-res-*'")
    expect(psQuote("a'b")).toBe("'a''b'")
  })
})
