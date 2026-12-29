import { randomBytes } from 'node:crypto'

// radiko ポッドキャストの全エピソードを取得する gRPC-web クライアント。
// radiko のチャンネルページ(SSR)は最新約20話しか埋め込まないが、「さらに表示」は内部 API
// api.annex.radiko.jp（gRPC-web + protobuf）を叩いて過去回をカーソル取得する。ここではそれを最小実装で再現する。
//
// フロー（実測でリバースエンジニアリング）:
//   1. デバイスID(ランダム32hex)を UserService/SignUp(field1=id, field3=area) で登録
//   2. UserService/SignIn(field2=id, field3=area) で JWT を得る
//   3. PodcastService/ListPodcastEpisodes(field1=channelId, field5=lastEpisodeId=カーソル) を
//      hasNextPage(応答 field2) が偽になるまでループ
// エンドポイント・フィールド番号は radiko の web クライアント実装に依存する（仕様変更で壊れ得る＝要保守）。

const ANNEX_BASE = 'https://api.annex.radiko.jp'
const DEFAULT_AREA = 'JP13'
const GRPC_HEADERS: Record<string, string> = {
  'content-type': 'application/grpc-web+proto',
  'x-grpc-web': '1',
  'x-user-agent': 'grpc-web-javascript/0.1',
  'x-annex-proto-version': '1.0.0',
}

// ─── 最小 protobuf ───────────────────────────────────────────────────
function encodeVarint(value: number): number[] {
  const out: number[] = []
  let n = value
  do {
    let b = n & 0x7f
    n = Math.floor(n / 128)
    if (n > 0) b |= 0x80
    out.push(b)
  } while (n > 0)
  return out
}

/** length-delimited な文字列フィールド（wire type 2）をエンコードする。 */
export function encodeStringField(field: number, value: string): number[] {
  const bytes = [...Buffer.from(value, 'utf8')]
  return [...encodeVarint(field * 8 + 2), ...encodeVarint(bytes.length), ...bytes]
}

function readVarint(buf: Uint8Array, pos: number): [number, number] {
  let result = 0
  let shift = 0
  let b: number
  let p = pos
  do {
    b = buf[p++]
    result += (b & 0x7f) * 2 ** shift
    shift += 7
  } while (b & 0x80)
  return [result, p]
}

export interface PbField {
  field: number
  wire: number
  bytes?: Uint8Array
  num?: number
}

/** protobuf メッセージをフィールド列に分解する（スキーマ非依存のジェネリックデコード）。 */
export function decodeMessage(buf: Uint8Array): PbField[] {
  const out: PbField[] = []
  let pos = 0
  while (pos < buf.length) {
    let key: number
    ;[key, pos] = readVarint(buf, pos)
    const field = Math.floor(key / 8)
    const wire = key % 8
    if (wire === 0) {
      let v: number
      ;[v, pos] = readVarint(buf, pos)
      out.push({ field, wire, num: v })
    } else if (wire === 2) {
      let len: number
      ;[len, pos] = readVarint(buf, pos)
      out.push({ field, wire, bytes: buf.subarray(pos, pos + len) })
      pos += len
    } else if (wire === 1) {
      pos += 8
      out.push({ field, wire })
    } else if (wire === 5) {
      pos += 4
      out.push({ field, wire })
    } else {
      break
    }
  }
  return out
}

function field(fields: readonly PbField[], n: number): PbField | undefined {
  return fields.find((f) => f.field === n)
}
function strOf(fields: readonly PbField[], n: number): string {
  const b = field(fields, n)?.bytes
  return b ? Buffer.from(b).toString('utf8') : ''
}
function subMessage(fields: readonly PbField[], n: number): PbField[] {
  const b = field(fields, n)?.bytes
  return b ? decodeMessage(b) : []
}

// ─── gRPC-web フレーミング ───────────────────────────────────────────
function frameRequest(body: readonly number[]): ArrayBuffer {
  const out = new Uint8Array(5 + body.length)
  out[0] = 0 // データフレーム
  new DataView(out.buffer).setUint32(1, body.length)
  out.set(body, 5)
  return out.buffer
}

/** 応答バイト列からデータフレーム(flag=0)のメッセージ本体だけを取り出す（末尾の trailer frame は無視）。 */
function firstMessageFrame(buf: Uint8Array): Uint8Array | null {
  let pos = 0
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength)
  while (pos + 5 <= buf.length) {
    const flag = buf[pos]
    const len = dv.getUint32(pos + 1)
    pos += 5
    if (flag === 0) return buf.subarray(pos, pos + len)
    pos += len
  }
  return null
}

/** テスト用に差し替え可能な fetch 実行部（既定はグローバル fetch）。 */
export type AnnexFetch = (method: string, body: readonly number[], token?: string) => Promise<Uint8Array | null>

const realAnnexFetch: AnnexFetch = async (method, body, token) => {
  const headers: Record<string, string> = { ...GRPC_HEADERS }
  if (token) headers.authorization = `Bearer ${token}`
  const res = await fetch(`${ANNEX_BASE}/radiko.${method}`, {
    method: 'POST',
    headers,
    body: frameRequest(body),
  })
  // HTTP 層のエラー（仕様変更・レート制限・認証拒否等）を先に検出する。ここを見落とすと HTML エラー本文を
  // gRPC フレームとして誤デコードし、実態と食い違う「応答が空」等の例外になって切り分けが難しくなる。
  if (!res.ok) {
    throw new Error(`radiko annex ${method} が HTTP ${res.status} ${res.statusText} を返しました`)
  }
  const grpcStatus = res.headers.get('grpc-status')
  const buf = new Uint8Array(await res.arrayBuffer())
  if (grpcStatus && grpcStatus !== '0') {
    throw new Error(`radiko annex ${method} が失敗: grpc-status=${grpcStatus} ${res.headers.get('grpc-message') ?? ''}`)
  }
  return firstMessageFrame(buf)
}

// ─── 認証（SignUp→SignIn で JWT） ────────────────────────────────────
function newDeviceId(): string {
  return randomBytes(16).toString('hex')
}

async function acquireToken(call: AnnexFetch, area: string): Promise<string> {
  const deviceId = newDeviceId()
  // 未登録の deviceId は SignUp で登録してから SignIn する（web クライアントと同じ手順）。
  await call('UserService/SignUp', [...encodeStringField(1, deviceId), ...encodeStringField(3, area)])
  const msg = await call('UserService/SignIn', [...encodeStringField(2, deviceId), ...encodeStringField(3, area)])
  if (!msg) throw new Error('radiko SignIn: 応答が空です')
  for (const f of decodeMessage(msg)) {
    if (f.wire === 2 && f.bytes) {
      const s = Buffer.from(f.bytes).toString('utf8')
      if (s.startsWith('eyJ')) return s // JWT
    }
  }
  throw new Error('radiko SignIn: トークンが見つかりません')
}

// ─── エピソード取得 ─────────────────────────────────────────────────
export interface AnnexEpisode {
  id: string
  title: string
  description: string
  /** enclosure(公開mp3)URL */
  url: string
  /** 公開日時（Unix 秒） */
  startSeconds: number
  durationSec: number
  channelTitle: string
  author: string
}

/** ListPodcastEpisodes 応答の 1 エピソード(protobuf)を AnnexEpisode に変換する（純関数）。 */
export function parseAnnexEpisode(bytes: Uint8Array): AnnexEpisode {
  const f = decodeMessage(bytes)
  const audio = subMessage(f, 8)
  const startAt = subMessage(f, 27)
  // audio: field1=revision, field2=url, field3=fileSize(bytes), field4=durationSec(秒)
  return {
    id: strOf(f, 1),
    title: strOf(f, 4),
    description: strOf(f, 5),
    url: strOf(audio, 2),
    startSeconds: field(startAt, 1)?.num ?? 0,
    durationSec: field(audio, 4)?.num ?? 0,
    channelTitle: strOf(f, 17),
    author: strOf(f, 18),
  }
}

export interface FetchAllOptions {
  area?: string
  /** 無限ループ保険。1ページ約20話なので既定 200 ページ=約4000話で十分。 */
  maxPages?: number
  /** テスト用の呼び出し差し替え。 */
  call?: AnnexFetch
}

/**
 * 指定チャンネルの全エピソードをカーソルページングで取得する。
 * ネットワーク I/O を伴う（SignUp/SignIn/ListPodcastEpisodes×ページ数）。opts.call でモック可能。
 */
export async function fetchAllRadikoAnnexEpisodes(
  channelId: string,
  opts: FetchAllOptions = {},
): Promise<AnnexEpisode[]> {
  const area = opts.area ?? DEFAULT_AREA
  const call = opts.call ?? realAnnexFetch
  const maxPages = opts.maxPages ?? 200
  const token = await acquireToken(call, area)

  const all: AnnexEpisode[] = []
  const seen = new Set<string>()
  let cursor = ''
  for (let page = 0; page < maxPages; page++) {
    const body = cursor
      ? [...encodeStringField(1, channelId), ...encodeStringField(5, cursor)]
      : [...encodeStringField(1, channelId)]
    const msg = await call('PodcastService/ListPodcastEpisodes', body, token)
    if (!msg) break
    const top = decodeMessage(msg)
    const episodes = top
      .filter((x) => x.field === 1 && x.wire === 2 && x.bytes)
      .map((x) => parseAnnexEpisode(x.bytes as Uint8Array))
    const hasNextPage = field(top, 2)?.num === 1

    let added = 0
    for (const e of episodes) {
      if (e.id && !seen.has(e.id)) {
        seen.add(e.id)
        all.push(e)
        added++
      }
    }
    cursor = episodes.length > 0 ? episodes[episodes.length - 1].id : ''
    if (!hasNextPage || !cursor || added === 0) break
  }
  return all
}
