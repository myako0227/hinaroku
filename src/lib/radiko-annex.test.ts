import { describe, expect, it } from 'vitest'
import {
  decodeMessage,
  encodeStringField,
  fetchAllRadikoAnnexEpisodes,
  parseAnnexEpisode,
  type AnnexFetch,
} from './radiko-annex'

// ─── テスト用の最小 protobuf ビルダー ───────────────────────────────
function vint(n: number): number[] {
  const out: number[] = []
  do {
    let b = n & 0x7f
    n = Math.floor(n / 128)
    if (n > 0) b |= 0x80
    out.push(b)
  } while (n > 0)
  return out
}
const strF = (f: number, s: string): number[] => encodeStringField(f, s)
const varF = (f: number, n: number): number[] => [...vint(f * 8), ...vint(n)]
const msgF = (f: number, sub: number[]): number[] => [...vint(f * 8 + 2), ...vint(sub.length), ...sub]
const bytes = (arr: number[]): Uint8Array => new Uint8Array(arr)

function episodeBytes(o: {
  id: string
  title: string
  desc: string
  url: string
  seconds: number
  dur: number
}): number[] {
  const audio = [...varF(1, 1), ...strF(2, o.url), ...varF(3, 99999), ...varF(4, o.dur)]
  const startAt = varF(1, o.seconds)
  return [
    ...strF(1, o.id),
    ...strF(4, o.title),
    ...strF(5, o.desc),
    ...msgF(8, audio),
    ...strF(17, 'チャンネル名'),
    ...strF(18, 'TOKYO FM'),
    ...msgF(27, startAt),
  ]
}

describe('encodeStringField / decodeMessage', () => {
  it('文字列フィールドを round-trip できる', () => {
    const enc = encodeStringField(1, 'ab')
    expect(enc).toEqual([0x0a, 0x02, 0x61, 0x62])
    const dec = decodeMessage(bytes([...encodeStringField(1, 'hello'), ...varF(2, 300)]))
    expect(Buffer.from(dec.find((f) => f.field === 1)!.bytes!).toString()).toBe('hello')
    expect(dec.find((f) => f.field === 2)!.num).toBe(300)
  })
})

describe('parseAnnexEpisode', () => {
  it('Episode protobuf を AnnexEpisode に変換する（audio.field4=durationSec）', () => {
    const ep = parseAnnexEpisode(
      bytes(
        episodeBytes({
          id: 'ep-1',
          title: 'タイトル',
          desc: '<p>説明</p>',
          url: 'https://x/a.mp3',
          seconds: 1783047000,
          dur: 2033,
        }),
      ),
    )
    expect(ep.id).toBe('ep-1')
    expect(ep.title).toBe('タイトル')
    expect(ep.description).toBe('<p>説明</p>') // htmlToText は上位(adapter)で行う
    expect(ep.url).toBe('https://x/a.mp3')
    expect(ep.startSeconds).toBe(1783047000)
    expect(ep.durationSec).toBe(2033) // fileSize(field3)ではなく duration(field4)
    expect(ep.author).toBe('TOKYO FM')
  })
})

describe('fetchAllRadikoAnnexEpisodes', () => {
  it('カーソルページングで全ページを結合し、重複を除く', async () => {
    const jwt = 'eyJ.test.token'
    const page1 = bytes([
      ...msgF(1, episodeBytes({ id: 'e1', title: 'A', desc: '', url: 'u1', seconds: 1, dur: 10 })),
      ...msgF(1, episodeBytes({ id: 'e2', title: 'B', desc: '', url: 'u2', seconds: 2, dur: 20 })),
      ...varF(2, 1), // hasNextPage = true
    ])
    const page2 = bytes([
      ...msgF(1, episodeBytes({ id: 'e2', title: 'B', desc: '', url: 'u2', seconds: 2, dur: 20 })), // 重複
      ...msgF(1, episodeBytes({ id: 'e3', title: 'C', desc: '', url: 'u3', seconds: 3, dur: 30 })),
      ...varF(2, 0), // hasNextPage = false
    ])
    const calls: { method: string; hasCursor: boolean }[] = []
    const mock: AnnexFetch = async (method, body) => {
      const isList = method.includes('ListPodcastEpisodes')
      if (method.includes('SignUp')) return null
      if (method.includes('SignIn')) return bytes(encodeStringField(1, jwt))
      // body に field5(lastEpisodeId, tag 0x2A)が含まれるか＝カーソル有り
      const hasCursor = body.includes(0x2a)
      if (isList) {
        calls.push({ method, hasCursor })
        return hasCursor ? page2 : page1
      }
      return null
    }

    const eps = await fetchAllRadikoAnnexEpisodes('ch-1', { call: mock })
    expect(eps.map((e) => e.id)).toEqual(['e1', 'e2', 'e3'])
    expect(calls).toEqual([
      { method: 'PodcastService/ListPodcastEpisodes', hasCursor: false },
      { method: 'PodcastService/ListPodcastEpisodes', hasCursor: true },
    ])
  })

  it('SignIn がトークンを返さなければ throw', async () => {
    const mock: AnnexFetch = async () => null
    await expect(fetchAllRadikoAnnexEpisodes('ch-1', { call: mock })).rejects.toThrow()
  })

  it('maxPages で打ち切る（hasNextPage=true でも上限で停止）', async () => {
    const jwt = 'eyJ.t'
    const page = bytes([
      ...msgF(1, episodeBytes({ id: 'e1', title: 'A', desc: '', url: 'u1', seconds: 1, dur: 10 })),
      ...varF(2, 1), // hasNextPage = true（ずっと続く体）
    ])
    let listCalls = 0
    const mock: AnnexFetch = async (method) => {
      if (method.includes('SignUp')) return null
      if (method.includes('SignIn')) return bytes(encodeStringField(1, jwt))
      listCalls++
      return page
    }
    const eps = await fetchAllRadikoAnnexEpisodes('ch-1', { call: mock, maxPages: 1 })
    expect(eps.map((e) => e.id)).toEqual(['e1'])
    expect(listCalls).toBe(1)
  })

  it('全件既出（カーソル停滞）なら added===0 で停止し無限ループしない', async () => {
    const jwt = 'eyJ.t'
    const page = bytes([
      ...msgF(1, episodeBytes({ id: 'e1', title: 'A', desc: '', url: 'u1', seconds: 1, dur: 10 })),
      ...varF(2, 1), // hasNextPage は常に true だが中身は同じ e1
    ])
    let listCalls = 0
    const mock: AnnexFetch = async (method) => {
      if (method.includes('SignUp')) return null
      if (method.includes('SignIn')) return bytes(encodeStringField(1, jwt))
      listCalls++
      return page
    }
    const eps = await fetchAllRadikoAnnexEpisodes('ch-1', { call: mock })
    expect(eps.map((e) => e.id)).toEqual(['e1'])
    expect(listCalls).toBe(2) // 1回目:e1追加 → 2回目:e1は既出で added===0 → break
  })
})
