import { describe, expect, it } from 'vitest'
import { buildStationAreaMap, parseStations, parseWeeklyPrograms } from './radiko'

// radiko 実 API（v3/program/station/weekly/TBS.xml）の構造に基づく最小フィクスチャ
const FIXTURE = `<?xml version="1.0" encoding="UTF-8"?>
<radiko>
  <ttl>1800</ttl>
  <srvtime>1783522280</srvtime>
  <stations>
    <station id="TBS">
      <name>TBSラジオ</name>
      <progs>
        <date>20260701</date>
        <prog id="13551569" master_id="" ft="20260701050000" to="20260701063000" ftl="0500" tol="0630" dur="5400">
          <title>大島由香里 BRAND-NEW MORNING</title>
          <url>https://www.tbsradio.jp/bn/</url>
          <desc></desc>
          <info>新しく始まる1日を&lt;br&gt;笑顔で。&lt;a href=&quot;mailto:info@example.co.jp&quot;&gt;info@example.co.jp&lt;/a&gt;</info>
          <pfm>大島由香里　ゲスト：清水克彦（ジャーナリスト）</pfm>
          <tag><item><name>大島由香里</name></item><item><name>健康</name></item></tag>
        </prog>
      </progs>
    </station>
  </stations>
</radiko>`

describe('parseWeeklyPrograms', () => {
  it('prog 要素を Program に正しく変換する', () => {
    const programs = parseWeeklyPrograms(FIXTURE)
    expect(programs).toHaveLength(1)

    const p = programs[0]
    expect(p.source).toBe('radiko')
    expect(p.stationId).toBe('TBS')
    expect(p.stationName).toBe('TBSラジオ')
    expect(p.programId).toBe('13551569')
    expect(p.ft).toBe('20260701050000')
    expect(p.to).toBe('20260701063000')
    expect(p.durationSec).toBe(5400)
    expect(p.title).toBe('大島由香里 BRAND-NEW MORNING')
    expect(p.performersText).toContain('清水克彦')
    expect(p.performers).toEqual(['大島由香里', '健康'])
    expect(p.url).toBe('https://www.tbsradio.jp/bn/')
  })

  it('info の HTML タグ/エンティティを除去してプレーンテキストにする', () => {
    const p = parseWeeklyPrograms(FIXTURE)[0]
    expect(p.info).not.toMatch(/<[^>]+>/)
    expect(p.info).toContain('info@example.co.jp')
  })

  it('番組が無い XML では空配列を返す', () => {
    const empty = `<?xml version="1.0"?><radiko><stations></stations></radiko>`
    expect(parseWeeklyPrograms(empty)).toEqual([])
  })

  it('areaMap 未指定なら areaId は空文字（同一エリア扱い）', () => {
    expect(parseWeeklyPrograms(FIXTURE)[0].areaId).toBe('')
  })

  it('areaMap を渡すと局に対応する areaId を各番組へ付与する', () => {
    const areaMap = new Map([['TBS', 'JP13']])
    expect(parseWeeklyPrograms(FIXTURE, areaMap)[0].areaId).toBe('JP13')
  })

  it('areaMap に無い局は areaId 空文字のまま', () => {
    const areaMap = new Map([['QRR', 'JP13']])
    expect(parseWeeklyPrograms(FIXTURE, areaMap)[0].areaId).toBe('')
  })
})

// region/full.xml の最小フィクスチャ（stations ブロックが area_id 属性を持つ構造）
const STATIONS_FIXTURE = `<?xml version="1.0" encoding="UTF-8"?>
<region>
  <stations area_id="JP13" area_name="TOKYO JAPAN">
    <station>
      <id>TBS</id>
      <name>TBSラジオ</name>
      <area_id>JP13</area_id>
      <areafree>1</areafree>
      <timefree>1</timefree>
    </station>
  </stations>
  <stations area_id="JP27" area_name="OSAKA JAPAN">
    <station>
      <id>MBS</id>
      <name>MBSラジオ</name>
      <area_id>JP27</area_id>
      <areafree>1</areafree>
      <timefree>1</timefree>
    </station>
    <station>
      <id>NOAREA</id>
      <name>エリア属性欠落局</name>
      <areafree>1</areafree>
      <timefree>1</timefree>
    </station>
  </stations>
</region>`

describe('parseStations', () => {
  it('region/full.xml を Station[] に変換する', () => {
    const stations = parseStations(STATIONS_FIXTURE)
    expect(stations).toHaveLength(3)
    const tbs = stations.find((s) => s.id === 'TBS')
    expect(tbs).toMatchObject({ id: 'TBS', name: 'TBSラジオ', areaId: 'JP13', areafree: true, timefree: true })
  })

  it('station に area_id が無ければ stations ブロックの area_id 属性で補完する', () => {
    const noArea = parseStations(STATIONS_FIXTURE).find((s) => s.id === 'NOAREA')
    expect(noArea?.areaId).toBe('JP27')
  })
})

describe('buildStationAreaMap', () => {
  it('局ID→area_id の対応表を作る', () => {
    const map = buildStationAreaMap(parseStations(STATIONS_FIXTURE))
    expect(map.get('TBS')).toBe('JP13')
    expect(map.get('MBS')).toBe('JP27')
    expect(map.get('NOAREA')).toBe('JP27')
  })

  it('同じ局が複数エリアに現れたら最初のエリアを採る', () => {
    const map = buildStationAreaMap([
      { id: 'FMT', name: 'x', areaId: 'JP13', areafree: true, timefree: true },
      { id: 'FMT', name: 'x', areaId: 'JP27', areafree: true, timefree: true },
    ])
    expect(map.get('FMT')).toBe('JP13')
  })
})

describe('数値文字参照', () => {
  it('局名・番組名・出演者・説明・詳細・タグの &#43; を + に戻す', () => {
    const xml = `<radiko><stations><station id="X"><name>A&#43;</name><progs><prog ft="1" to="2" dur="1" id="1">
<title>&#43;Smile</title><pfm>&#x2B;pfm</pfm><desc>&#43;desc</desc><info>&amp;#43;info</info>
<tag><item><name>&#43;tag</name></item></tag></prog></progs></station></stations></radiko>`

    expect(parseWeeklyPrograms(xml)[0]).toMatchObject({
      stationName: 'A+',
      title: '+Smile',
      performersText: '+pfm',
      description: '+desc',
      info: '+info',
      performers: ['+tag'],
    })
  })
})
