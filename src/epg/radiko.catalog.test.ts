import { describe, expect, it } from 'vitest'
import { parseStationCatalog } from './radiko'

// region_id/region_name を持つ <stations> ブロックと、末尾「全国」での局ID重複を含むフィクスチャ。
const XML = `<?xml version="1.0" encoding="UTF-8"?>
<region>
  <stations region_id="kanto" region_name="関東">
    <station><id>LFR</id><name>ニッポン放送</name><ruby>にっぽんほうそう</ruby></station>
    <station><id>QRR</id><name>文化放送</name><ruby>ぶんかほうそう</ruby></station>
  </stations>
  <stations region_id="kinki" region_name="近畿">
    <station><id>OBC</id><name>ラジオ大阪</name><ruby>らじおおおさか</ruby></station>
  </stations>
  <stations region_id="all" region_name="全国">
    <station><id>LFR</id><name>ニッポン放送</name><ruby>にっぽんほうそう</ruby></station>
    <station><id>RN1</id><name>ラジオNIKKEI第1</name><ruby>らじおにっけいだい1</ruby></station>
  </stations>
</region>`

describe('parseStationCatalog', () => {
  it('エリア別に局をまとめ、region_name を保持する', () => {
    const groups = parseStationCatalog(XML)
    const byName = new Map(groups.map((g) => [g.regionName, g]))
    expect(byName.get('関東')?.stations.map((s) => s.id)).toEqual(['LFR', 'QRR'])
    expect(byName.get('関東')?.stations[0].name).toBe('ニッポン放送')
    expect(byName.get('近畿')?.stations.map((s) => s.id)).toEqual(['OBC'])
  })

  it('局IDの重複は最初のエリアを優先し、全国は残った局(RN1)だけになる', () => {
    const groups = parseStationCatalog(XML)
    const zenkoku = groups.find((g) => g.regionName === '全国')
    // LFR は関東で既出なので全国からは除かれ、RN1 だけが残る
    expect(zenkoku?.stations.map((s) => s.id)).toEqual(['RN1'])
  })
})
