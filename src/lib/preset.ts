// プリセット（キーワード予約、またはポッドキャストの登録をまとめた JSON ファイル）の読み込みと書き出し。
// radiko の認証情報・契約プラン・保存先は入れないので、ファイルは人に渡せる。

import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { z } from 'zod'
import {
  addKeyword,
  addPodcast,
  listKeywords,
  listPodcasts,
  setKeywordSchedule,
  setKeywordStations,
  updateKeyword,
  updatePodcast,
  type DB,
} from './db'
import { logger } from './logger'
import { findSamePodcast, HTTP_URL, PRESET_HEADER } from './preset-format'
import type { Keyword } from './types'

const time = z
  .string()
  .regex(/^(\d{2}:\d{2})?$/)
  .default('')

const head = {
  format: z.literal(PRESET_HEADER.format),
  version: z.literal(PRESET_HEADER.version),
  name: z.string().trim().min(1).max(100),
}

const rulesSchema = z.object({
  ...head,
  keywords: z
    .array(
      z.object({
        keyword: z.string().trim().min(1).max(5000),
        enabled: z.boolean().default(true),
        preferKeyStation: z.boolean().default(false),
        days: z.array(z.number().int().min(0).max(6)).default([]),
        startTime: time,
        endTime: time,
        stations: z.array(z.string().max(40)).max(500).default([]),
      }),
    )
    .max(500),
})

const podcastsSchema = z.object({
  ...head,
  podcasts: z
    .array(
      z.object({
        url: z.string().trim().max(2000).regex(HTTP_URL),
        name: z.string().trim().max(1000).default(''),
      }),
    )
    .max(500),
})

export type KeywordPreset = Omit<z.infer<typeof rulesSchema>, 'format' | 'version'>
export type PodcastPreset = Omit<z.infer<typeof podcastsSchema>, 'format' | 'version'>

/** プリセットの種類。名前は画面の URL（/rules・/podcasts）と presets の下のフォルダに合わせる。 */
export interface Presets {
  rules: KeywordPreset
  podcasts: PodcastPreset
}
export type PresetKind = keyof Presets

export const isPresetKind = (value: unknown): value is PresetKind => value === 'rules' || value === 'podcasts'

export type KeywordItem = KeywordPreset['keywords'][number]
export type PodcastItem = PodcastPreset['podcasts'][number]

export class PresetError extends Error {}

const uniqueBy = <T>(items: readonly T[], key: (item: T) => string): T[] =>
  [...new Map([...items].reverse().map((item) => [key(item), item])).values()].reverse()

const PARSERS: { [K in PresetKind]: (data: unknown) => Presets[K] | null } = {
  rules: (data) => {
    const result = rulesSchema.safeParse(data)
    if (!result.success) return null
    return { name: result.data.name, keywords: uniqueBy(result.data.keywords, (k) => k.keyword) }
  },
  podcasts: (data) => {
    const result = podcastsSchema.safeParse(data)
    if (!result.success) return null
    return { name: result.data.name, podcasts: uniqueBy(result.data.podcasts, (p) => p.url) }
  },
}

export function parsePreset<K extends PresetKind>(kind: K, text: string): Presets[K] {
  let data: unknown
  try {
    // メモ帳などで保存すると付く BOM は除く。
    data = JSON.parse(text.replace(/^\uFEFF/, ''))
  } catch {
    throw new PresetError('JSON として読めません')
  }
  const preset = PARSERS[kind](data)
  if (!preset) throw new PresetError('プリセットの形式ではありません')
  return preset
}

/** 登録しているキーワードを、プリセットの 1 件の形にする。 */
export const toKeywordItem = (k: Keyword): KeywordItem => ({
  keyword: k.keyword,
  enabled: k.enabled,
  preferKeyStation: k.preferKeyStation,
  days: k.days,
  startTime: k.startTime,
  endTime: k.endTime,
  stations: k.stations,
})

export const presetsDir = (kind: PresetKind): string => resolve(process.cwd(), 'presets', kind)

/** presets の下のフォルダにあるプリセット。読めないファイルは、ログに残して除く。 */
export function listBundledPresets<K extends PresetKind>(
  kind: K,
  dir: string = presetsDir(kind),
): { id: string; preset: Presets[K] }[] {
  let files: string[]
  try {
    files = readdirSync(dir).filter((f) => f.toLowerCase().endsWith('.json'))
  } catch {
    return []
  }
  return files.sort().flatMap((id) => {
    try {
      return [{ id, preset: parsePreset(kind, readFileSync(join(dir, id), 'utf8')) }]
    } catch (error) {
      logger.warn('プリセットを読めません', { file: id, message: error instanceof Error ? error.message : '' })
      return []
    }
  })
}

// Windows でファイル名に使えない文字と予約名。
const UNSAFE_CHARS = /[\\/:*?"<>|\u0000-\u001f]/g
const RESERVED_NAMES = /^(con|prn|aux|nul|com\d|lpt\d)$/i

/** 新しいプリセットのファイル名。他のファイルと重なる場合は番号を付ける。 */
function newFileName(dir: string, name: string): string {
  const safe = name
    .replace(UNSAFE_CHARS, '_')
    .replace(/[. ]+$/, '')
    .slice(0, 60)
  const base = !safe || RESERVED_NAMES.test(safe) ? `preset-${safe}` : safe
  let id = `${base}.json`
  for (let n = 2; existsSync(join(dir, id)); n++) id = `${base} (${n}).json`
  return id
}

/** presets フォルダに保存する。同じ名前のプリセットがあれば置き換える。保存先のファイル名を返す。 */
export function savePresetFile<K extends PresetKind>(
  kind: K,
  preset: Presets[K],
  dir: string = presetsDir(kind),
): string {
  mkdirSync(dir, { recursive: true })
  const same = listBundledPresets(kind, dir).find((p) => p.preset.name === preset.name)
  const id = same?.id ?? newFileName(dir, preset.name)
  const path = join(dir, id)
  writeFileSync(`${path}.tmp`, `${JSON.stringify({ ...PRESET_HEADER, ...preset }, null, 2)}\n`)
  renameSync(`${path}.tmp`, path)
  return id
}

/** presets フォルダのプリセットを削除する。一覧にない id は削除しない。 */
export function deletePresetFile(kind: PresetKind, id: string, dir: string = presetsDir(kind)): boolean {
  if (!listBundledPresets(kind, dir).some((p) => p.id === id)) return false
  rmSync(join(dir, id))
  return true
}

/** 別の PC への移行用に、キーワード予約とポッドキャストの登録をまとめる。予約や履歴は入れない。 */
export function exportRegistrations(db: DB) {
  return {
    ...PRESET_HEADER,
    name: 'ひな録の登録内容',
    keywords: listKeywords(db).map(toKeywordItem),
    // URL でない登録は、読み込みでファイル全体がはじかれるので入れない。
    podcasts: listPodcasts(db)
      .filter((p) => HTTP_URL.test(p.url))
      .map((p) => ({ url: p.url, name: p.name })),
  }
}

/** 画面の選択肢に出す内容。 */
export function presetOptions(kind: PresetKind): { id: string; name: string; count: number }[] {
  return listBundledPresets(kind).map(({ id, preset }) => ({
    id,
    name: preset.name,
    count: 'keywords' in preset ? preset.keywords.length : preset.podcasts.length,
  }))
}

function writeKeyword(db: DB, k: KeywordPreset['keywords'][number]): number {
  const { id } = addKeyword(db, k.keyword)
  updateKeyword(db, id, { enabled: k.enabled, preferKeyStation: k.preferKeyStation })
  setKeywordStations(db, id, k.stations)
  setKeywordSchedule(db, id, k)
  return id
}

export interface ApplyOptions {
  /** 登録済みのものを、プリセットの内容にする。false なら、登録していないものだけを足す。 */
  overwrite?: boolean
}

/**
 * キーワードのプリセットを読み込む。登録していないものは末尾に足し、一覧に無い登録は変えない。
 * 登録済みの予約は、上書きでキーワードが停止になっても取り消さない。
 * 返すのは、足したキーワードと、停止から有効にしたキーワードの id（取り消した予約を戻す対象）。
 */
export function applyKeywordPreset(db: DB, preset: KeywordPreset, { overwrite = false }: ApplyOptions = {}): number[] {
  return db.transaction(() => {
    const existing = new Map(listKeywords(db).map((k) => [k.keyword, k.enabled]))
    const revived: number[] = []
    for (const item of preset.keywords) {
      const enabled = existing.get(item.keyword)
      if (enabled !== undefined && !overwrite) continue
      const id = writeKeyword(db, item)
      if (item.enabled && !enabled) revived.push(id)
    }
    return revived
  })()
}

/** ポッドキャストのプリセットを読み込む。同じ番組の扱いは findSamePodcast。 */
export function applyPodcastPreset(db: DB, preset: PodcastPreset, { overwrite = false }: ApplyOptions = {}): void {
  db.transaction(() => {
    for (const { url, name } of preset.podcasts) {
      const current = findSamePodcast(listPodcasts(db), { url, name })
      if (!current) addPodcast(db, url, name)
      else if (overwrite) updatePodcast(db, current.id, url, name)
    }
  })()
}
