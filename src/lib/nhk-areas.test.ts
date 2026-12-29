import { describe, expect, it } from 'vitest'
import { DEFAULT_NHK_AREA_CODE, isNhkAreaCode, NHK_AREAS, nhkAreaName, resolveNhkHlsArea } from './nhk-areas'

describe('NHK 聴取エリア', () => {
  it('公式の 8 エリアだけを持つ（東京は 130）', () => {
    expect(NHK_AREAS.map((a) => a.code)).toEqual(['010', '040', '130', '230', '270', '340', '380', '400'])
    expect(nhkAreaName('010')).toBe('札幌')
    expect(nhkAreaName('130')).toBe('東京')
    expect(nhkAreaName('400')).toBe('福岡')
  })

  it('コードは JIS 都道府県コード（2 桁）の末尾に 0 を付けた 3 桁', () => {
    for (const a of NHK_AREAS) expect(a.code).toMatch(/^\d\d0$/)
  })

  it('既定は東京で、選択肢に含まれる', () => {
    expect(DEFAULT_NHK_AREA_CODE).toBe('130')
    expect(isNhkAreaCode(DEFAULT_NHK_AREA_CODE)).toBe(true)
  })

  it('選択肢にない地域コードは受け付けない', () => {
    expect(isNhkAreaCode('110')).toBe(false)
    expect(isNhkAreaCode('999')).toBe(false)
    expect(isNhkAreaCode('')).toBe(false)
    expect(nhkAreaName('110')).toBeNull()
  })
})

describe('resolveNhkHlsArea', () => {
  it('番組の地域が選択肢にあればそれを使う', () => {
    expect(resolveNhkHlsArea('270', ['130'])).toBe('270')
  })

  it('選択肢にない地域は、設定の地域のうち選択肢にあるものを使う', () => {
    expect(resolveNhkHlsArea('110', ['110', '270'])).toBe('270')
  })

  it('どれも無ければ東京', () => {
    expect(resolveNhkHlsArea('110', ['110'])).toBe('130')
    expect(resolveNhkHlsArea('', [])).toBe('130')
  })
})
