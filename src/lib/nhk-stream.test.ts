import { describe, expect, it } from 'vitest'
import { parseHlsUrl } from './nhk-stream'

// 実際の config_web.xml（radiru_config > stream_url > data[]）の構造に基づく最小フィクスチャ。
// r3(=NHK-FM) は fmhls タグ。areakey は先頭ゼロを保持する必要がある（010 等）。
const FIXTURE = `<?xml version="1.0" encoding="UTF-8"?>
<radiru_config>
  <info><![CDATA[/radio/include/oshirase.txt]]></info>
  <stream_url>
    <data>
      <areajp>札幌</areajp><area>sapporo</area><apikey>700</apikey><areakey>010</areakey>
      <r1hls><![CDATA[https://simul.drdi.st.nhk/live/6/joined/master.m3u8]]></r1hls>
      <r2hls><![CDATA[https://simul.drdi.st.nhk/live/4/joined/master.m3u8]]></r2hls>
      <fmhls><![CDATA[https://simul.drdi.st.nhk/live/7/joined/master.m3u8]]></fmhls>
    </data>
    <data>
      <areajp>東京</areajp><area>tokyo</area><apikey>001</apikey><areakey>130</areakey>
      <r1hls><![CDATA[https://simul.drdi.st.nhk/live/3/joined/master.m3u8]]></r1hls>
      <r2hls><![CDATA[https://simul.drdi.st.nhk/live/4/joined/master.m3u8]]></r2hls>
      <fmhls><![CDATA[https://simul.drdi.st.nhk/live/5/joined/master.m3u8]]></fmhls>
    </data>
  </stream_url>
</radiru_config>`

describe('parseHlsUrl', () => {
  it('areakey と service から m3u8 URL を返す', () => {
    expect(parseHlsUrl(FIXTURE, '130', 'r1')).toBe('https://simul.drdi.st.nhk/live/3/joined/master.m3u8')
    expect(parseHlsUrl(FIXTURE, '130', 'r2')).toBe('https://simul.drdi.st.nhk/live/4/joined/master.m3u8')
  })

  it('r3 は fmhls（NHK-FM）にマップする', () => {
    expect(parseHlsUrl(FIXTURE, '130', 'r3')).toBe('https://simul.drdi.st.nhk/live/5/joined/master.m3u8')
    expect(parseHlsUrl(FIXTURE, '130', 'fm')).toBe('https://simul.drdi.st.nhk/live/5/joined/master.m3u8')
  })

  it('areakey の先頭ゼロを保持して照合する', () => {
    expect(parseHlsUrl(FIXTURE, '010', 'r1')).toBe('https://simul.drdi.st.nhk/live/6/joined/master.m3u8')
  })

  it('該当エリアが無ければ空文字を返す', () => {
    expect(parseHlsUrl(FIXTURE, '999', 'r1')).toBe('')
    expect(parseHlsUrl('<radiru_config></radiru_config>', '130', 'r1')).toBe('')
  })
})
