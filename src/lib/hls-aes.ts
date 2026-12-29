import { spawn } from 'node:child_process'
import { createDecipheriv } from 'node:crypto'
import { mkdir, open, rm } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { hlsOutputName, pickBestVariantUrl } from './hls'

// ffmpeg の直アクセスを弾く CDN 向けに、セグメントと鍵を自前で
// （ブラウザ相当ヘッダで）取得し、AES-128 を復号して結合→ffmpeg でローカル remux する HLS ダウンローダ。
// 鍵が HTTPS で配布される AES-128 HLS（＝ハードウェアDRMではない）専用。DRM(Widevine/FairPlay)には使えない。

interface KeyInfo {
  uri: string
  /** 明示 IV（16byte）。無ければ null（＝メディアシーケンス番号を IV に使う）。 */
  iv: Buffer | null
}

interface MediaPlaylist {
  key: KeyInfo | null
  mediaSequence: number
  segmentUrls: string[]
}

/** メディアプレイリストをパースする（純関数）。相対セグメントURIは baseUrl で解決。 */
export function parseMediaPlaylist(text: string, baseUrl: string): MediaPlaylist {
  const lines = text.split(/\r?\n/)
  let key: KeyInfo | null = null
  let mediaSequence = 0
  const segmentUrls: string[] = []
  for (const line of lines) {
    if (line.startsWith('#EXT-X-KEY:')) {
      const method = /METHOD=([A-Z0-9-]+)/.exec(line)?.[1]
      if (method === 'AES-128') {
        const uri = /URI="([^"]+)"/.exec(line)?.[1]
        if (!uri) throw new Error('AES-128 の鍵 URI が見つかりません（プレイリストが不正）。')
        const resolved = new URL(uri, baseUrl).toString()
        // 全セグメントに単一鍵を一律適用する前提。途中で別の鍵に変わる（ローテーション）と
        // 静かに誤復号して破損 .ts になるため、検出したら早期に失敗させる。
        if (key && key.uri !== resolved) {
          throw new Error('プレイリスト途中で鍵がローテーションしています（未対応）。')
        }
        const ivHex = /IV=0x([0-9a-fA-F]+)/.exec(line)?.[1]
        key = { uri: resolved, iv: ivHex ? Buffer.from(ivHex.padStart(32, '0'), 'hex') : null }
      } else if (method && method !== 'NONE') {
        throw new Error(`未対応の暗号方式です（${method}）。AES-128 以外（DRM 等）は復号できません。`)
      }
    } else if (line.startsWith('#EXT-X-MEDIA-SEQUENCE:')) {
      mediaSequence = Number(line.slice('#EXT-X-MEDIA-SEQUENCE:'.length).trim()) || 0
    } else if (line.trim() && !line.startsWith('#')) {
      segmentUrls.push(new URL(line.trim(), baseUrl).toString())
    }
  }
  return { key, mediaSequence, segmentUrls }
}

/** セグメント連番から AES-128 の IV（16byte big-endian。下位4byteのみセット）を作る。 */
export function ivForSequence(seq: number): Buffer {
  const iv = Buffer.alloc(16)
  // 32bit で十分（HLS の実運用範囲）。上位は 0。
  iv.writeUInt32BE(seq >>> 0, 12)
  return iv
}

function ffmpegRemux(ffmpegPath: string, inputPath: string, outputPath: string, signal?: AbortSignal): Promise<void> {
  return new Promise((res, reject) => {
    if (signal?.aborted) {
      reject(new Error('キャンセルされました'))
      return
    }
    const child = spawn(ffmpegPath, ['-y', '-nostdin', '-i', inputPath, '-c', 'copy', outputPath], {
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    const onAbort = (): void => {
      child.kill('SIGKILL')
    }
    signal?.addEventListener('abort', onAbort, { once: true })
    let stderr = ''
    child.stderr?.on('data', (d: Buffer) => (stderr += d.toString()))
    child.on('error', (err) => {
      signal?.removeEventListener('abort', onAbort)
      reject(err)
    })
    child.on('close', (code) => {
      signal?.removeEventListener('abort', onAbort)
      if (signal?.aborted) reject(new Error('キャンセルされました'))
      else if (code === 0) res()
      else reject(new Error(`ffmpeg remux 失敗 (code=${code}): ${stderr.slice(-300).trim()}`))
    })
  })
}

export interface AesHlsDownloadParams {
  /** master.m3u8 の URL（session_id 等トークン付き） */
  masterUrl: string
  /** 取得に付けるヘッダ（User-Agent / Referer / Origin など。CDN が ffmpeg 直を弾くため必須） */
  headers: Record<string, string>
  ffmpegPath: string
  outputDir: string
  /** 保存名（拡張子なし。動画=.mp4 / 音声=.m4a を自動付与） */
  name: string
  /** 取得の並列数（既定 8） */
  concurrency?: number
  /** テスト/部分取得用の上限セグメント数（既定 無制限） */
  maxSegments?: number
  /** 進捗コールバック（バッチ完了ごとに done/total を通知）。UI のライブ進捗表示用。 */
  onProgress?: (done: number, total: number) => void
  /** abort でセグメント取得と ffmpeg を中断する（クライアント切断時に残さない）。 */
  signal?: AbortSignal
}

export interface AesHlsDownloadResult {
  filePath: string
  isVideo: boolean
  segments: number
}

async function fetchBuffer(url: string, headers: Record<string, string>, signal?: AbortSignal): Promise<Buffer> {
  const res = await fetch(url, { headers, signal })
  if (!res.ok) throw new Error(`取得失敗 ${res.status} ${res.statusText}: ${url.slice(0, 90)}`)
  return Buffer.from(await res.arrayBuffer())
}
async function fetchText(url: string, headers: Record<string, string>, signal?: AbortSignal): Promise<string> {
  const res = await fetch(url, { headers, signal })
  if (!res.ok) throw new Error(`取得失敗 ${res.status} ${res.statusText}: ${url.slice(0, 90)}`)
  return res.text()
}

/**
 * AES-128 HLS を自前取得・復号して劣化なし remux する。
 * master → 最良変種 → メディアプレイリスト → 鍵 → 全セグメントを取得し、AES-128-CBC 復号して結合、
 * ffmpeg でローカル remux（動画=.mp4 / 音声=.m4a）。
 */
export async function downloadAesHls(p: AesHlsDownloadParams): Promise<AesHlsDownloadResult> {
  const concurrency = p.concurrency ?? 8
  const master = await fetchText(p.masterUrl, p.headers, p.signal)
  const variant = pickBestVariantUrl(master, p.masterUrl)
  // master でなくメディアプレイリスト直（変種行が無い）ならそれ自体を使う。
  const mediaUrl = variant?.url ?? p.masterUrl
  const isVideo = variant?.isVideo ?? /RESOLUTION=\d+x\d+/.test(master)

  const playlist = parseMediaPlaylist(await fetchText(mediaUrl, p.headers, p.signal), mediaUrl)
  let segmentUrls = playlist.segmentUrls
  if (p.maxSegments !== undefined) segmentUrls = segmentUrls.slice(0, p.maxSegments)
  if (segmentUrls.length === 0) throw new Error('セグメントが見つかりません（プレイリストが空）。')

  const key = playlist.key ? await fetchBuffer(playlist.key.uri, p.headers, p.signal) : null

  const outputPath = resolve(p.outputDir, hlsOutputName(p.name, isVideo))
  await mkdir(dirname(outputPath), { recursive: true })
  const tempPath = `${outputPath}.part.ts`
  const fh = await open(tempPath, 'w')
  try {
    for (let start = 0; start < segmentUrls.length; start += concurrency) {
      if (p.signal?.aborted) throw new Error('キャンセルされました')
      const batch = segmentUrls.slice(start, start + concurrency)
      const buffers = await Promise.all(batch.map((u) => fetchBuffer(u, p.headers, p.signal)))
      for (let k = 0; k < buffers.length; k++) {
        let data = buffers[k]
        if (key && playlist.key) {
          const iv = playlist.key.iv ?? ivForSequence(playlist.mediaSequence + start + k)
          const decipher = createDecipheriv('aes-128-cbc', key, iv)
          decipher.setAutoPadding(false)
          data = Buffer.concat([decipher.update(data), decipher.final()])
        }
        await fh.write(data)
      }
      p.onProgress?.(Math.min(start + batch.length, segmentUrls.length), segmentUrls.length)
    }
    await fh.close()
    await ffmpegRemux(p.ffmpegPath, tempPath, outputPath, p.signal)
    await rm(tempPath, { force: true })
  } catch (error) {
    // 失敗時も部分 .part.ts を output_dir に残さない（取得/復号/remux いずれの失敗でも掃除）。
    await fh.close().catch(() => {})
    await rm(tempPath, { force: true }).catch(() => {})
    throw error
  }
  return { filePath: outputPath, isVideo, segments: segmentUrls.length }
}
