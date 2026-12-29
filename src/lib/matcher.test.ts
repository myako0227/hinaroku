import { describe, expect, it } from 'vitest'
import { keywordAllowsSchedule, matchProgram } from './matcher'
import type { Keyword, Program } from './types'

function kw(id: number, keyword: string, enabled = true): Keyword {
  return {
    id,
    keyword,
    enabled,
    stations: [],
    preferKeyStation: false,
    days: [],
    startTime: '',
    endTime: '',
    createdAt: '2026-01-01T00:00:00Z',
  }
}

const baseProgram: Program = {
  source: 'radiko',
  stationId: 'TBS',
  stationName: 'TBSラジオ',
  areaId: 'JP13',
  programId: '13551569',
  ft: '20260701050000',
  to: '20260701063000',
  durationSec: 5400,
  title: '大島由香里 BRAND-NEW MORNING',
  performersText: '大島由香里　ゲスト：清水克彦（ジャーナリスト）',
  description: '',
  info: 'ゲスト：谷口英喜（済生会横浜市東部病院・医師）',
  performers: ['大島由香里', '健康'],
}

describe('matchProgram', () => {
  it('空白で区切った語は、すべてを含むときだけ一致する（項目は違ってよい）', () => {
    expect(matchProgram(baseProgram, [kw(1, '大島由香里　清水克彦')])).toHaveLength(1)
    expect(matchProgram(baseProgram, [kw(1, '大島由香里 出ていない人')])).toEqual([])
  })

  it('"…" で囲むと、空白を含めて続けて現れるときだけ一致する', () => {
    const program = { ...baseProgram, title: 'snow is name of a man', performersText: '', performers: [], info: '' }

    expect(matchProgram(program, [kw(1, 'Snow Man')])).toHaveLength(1)
    expect(matchProgram(program, [kw(1, '"Snow Man"')])).toEqual([])
    expect(matchProgram({ ...program, title: 'Snow Man の番組' }, [kw(1, '“Snow Man”')])).toHaveLength(1)
  })

  it('カンマで区切った組は、どれか 1 つがそろえば一致する', () => {
    expect(matchProgram(baseProgram, [kw(1, '出ていない人, 谷口英喜 医師')])[0].field).toBe('info')
  })

  it('パーソナリティ名に一致する（pfm/title/tag のいずれか）', () => {
    const matches = matchProgram(baseProgram, [kw(1, '大島由香里')])
    expect(matches).toHaveLength(1)
    expect(matches[0].keyword.id).toBe(1)
    expect(['title', 'performersText', 'performers']).toContain(matches[0].field)
  })

  it('ゲスト名が info にだけ含まれても一致する', () => {
    const matches = matchProgram(baseProgram, [kw(2, '谷口英喜')])
    expect(matches.map((m) => m.keyword.id)).toEqual([2])
    expect(matches[0].field).toBe('info')
  })

  it('全角/半角・英字の大小を吸収する（NFKC + 小文字化）', () => {
    const program: Program = {
      ...baseProgram,
      title: 'ＲＡＤＩＯ ＳＨＯＷ',
      performersText: '',
      info: '',
      performers: [],
    }
    expect(matchProgram(program, [kw(3, 'radio show')])).toHaveLength(1)
  })

  it('無効なキーワードは無視する', () => {
    expect(matchProgram(baseProgram, [kw(4, '大島由香里', false)])).toHaveLength(0)
  })

  it('空白のみのキーワードは誤検出しない', () => {
    expect(matchProgram(baseProgram, [kw(5, '   ')])).toHaveLength(0)
  })

  it('一致しないキーワードは結果に出ない', () => {
    expect(matchProgram(baseProgram, [kw(6, '実在しない人物')])).toHaveLength(0)
  })

  it('複数キーワードのうち一致したものだけ返す', () => {
    const matches = matchProgram(baseProgram, [kw(1, '大島由香里'), kw(6, '実在しない人物'), kw(2, '谷口英喜')])
    expect(matches.map((m) => m.keyword.id).sort()).toEqual([1, 2])
  })

  it('対象放送局が指定されていれば、その局の番組だけ一致する（系列局の重複回避）', () => {
    // baseProgram.stationId は 'TBS'
    expect(matchProgram(baseProgram, [{ ...kw(1, '大島由香里'), stations: ['TBS'] }])).toHaveLength(1)
    expect(matchProgram(baseProgram, [{ ...kw(2, '大島由香里'), stations: ['QRR'] }])).toHaveLength(0)
    expect(matchProgram(baseProgram, [{ ...kw(3, '大島由香里'), stations: ['QRR', 'TBS'] }])).toHaveLength(1)
    // 空配列は全局対象（従来どおり）
    expect(matchProgram(baseProgram, [{ ...kw(4, '大島由香里'), stations: [] }])).toHaveLength(1)
  })

  it('OR検索: カンマ/読点区切りのいずれかが当たれば一致する（1キーワードで複数キャストを拾う）', () => {
    // 一方だけ在籍 → 一致
    const m1 = matchProgram(baseProgram, [kw(10, '実在しない人物, 大島由香里')])
    expect(m1).toHaveLength(1)
    expect(m1[0].keyword.id).toBe(10)
    // 読点区切りでも同じ（info のゲスト名でヒット）
    const m2 = matchProgram(baseProgram, [kw(11, '架空太郎、谷口英喜')])
    expect(m2).toHaveLength(1)
    expect(m2[0].field).toBe('info')
    // どの項も当たらなければ一致しない
    expect(matchProgram(baseProgram, [kw(12, '架空太郎, 実在しない人物')])).toHaveLength(0)
  })

  it('曜日フィルタで一致番組でも対象外曜日なら予約されない（火木のみ・baseは水曜）', () => {
    const k: Keyword = { ...kw(1, '大島由香里'), days: [2, 4] } // 火(2)木(4)のみ。2026-07-01 は水(3)
    expect(matchProgram(baseProgram, [k])).toHaveLength(0)
    expect(matchProgram(baseProgram, [{ ...k, days: [3] }])).toHaveLength(1) // 水を含めれば一致
  })
})

describe('keywordAllowsSchedule（曜日・時刻範囲フィルタ）', () => {
  // 2026-07-01 は水曜（getUTCDay=3）
  const on = (ft: string, to: string): Program => ({ ...baseProgram, ft, to })

  it('空フィルタは常に通す', () => {
    expect(keywordAllowsSchedule(kw(1, 'x'), on('20260701130000', '20260701140000'))).toBe(true)
  })

  it('曜日: 指定した曜日だけ通す（空=全曜日）', () => {
    const p = baseProgram // 水(3)
    expect(keywordAllowsSchedule({ ...kw(1, 'x'), days: [] }, p)).toBe(true)
    expect(keywordAllowsSchedule({ ...kw(1, 'x'), days: [3] }, p)).toBe(true)
    expect(keywordAllowsSchedule({ ...kw(1, 'x'), days: [2, 4] }, p)).toBe(false)
  })

  it('時刻範囲: 開始・終了が両方おさまる回だけ通す（①13-14/②14-15/③15-16）', () => {
    const p1 = on('20260701130000', '20260701140000')
    const p2 = on('20260701140000', '20260701150000')
    const p3 = on('20260701150000', '20260701160000')
    // 13:30〜15:30 → ②のみ
    const wide = { ...kw(1, 'x'), startTime: '13:30', endTime: '15:30' }
    expect([p1, p2, p3].map((p) => keywordAllowsSchedule(wide, p))).toEqual([false, true, false])
    // 14:00〜15:00 → ②のみ
    const exact = { ...kw(2, 'x'), startTime: '14:00', endTime: '15:00' }
    expect([p1, p2, p3].map((p) => keywordAllowsSchedule(exact, p))).toEqual([false, true, false])
  })

  it('時刻: 片側だけ指定（開始のみ=下限 / 終了のみ=上限）', () => {
    const p2 = on('20260701140000', '20260701150000') // 14:00-15:00
    expect(keywordAllowsSchedule({ ...kw(1, 'x'), startTime: '14:00', endTime: '' }, p2)).toBe(true)
    expect(keywordAllowsSchedule({ ...kw(1, 'x'), startTime: '14:30', endTime: '' }, p2)).toBe(false)
    expect(keywordAllowsSchedule({ ...kw(1, 'x'), startTime: '', endTime: '15:00' }, p2)).toBe(true)
    expect(keywordAllowsSchedule({ ...kw(1, 'x'), startTime: '', endTime: '14:30' }, p2)).toBe(false)
  })

  it('日跨ぎ番組（23:30→00:30）を終了+24hで評価する', () => {
    const midnight = on('20260701233000', '20260702003000')
    expect(keywordAllowsSchedule({ ...kw(1, 'x'), startTime: '23:00', endTime: '25:00' }, midnight)).toBe(true)
    expect(keywordAllowsSchedule({ ...kw(1, 'x'), startTime: '23:00', endTime: '24:00' }, midnight)).toBe(false)
  })
})
