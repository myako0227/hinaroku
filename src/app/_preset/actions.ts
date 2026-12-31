'use server'

import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { after } from 'next/server'
import { listPrograms, type DB } from '@/lib/db'
import { markSetupCompleted } from '@/lib/initial-state'
import { logger } from '@/lib/logger'
import { applyKeywordPriority, reserveMatches } from '@/lib/match-run'
import {
  applyKeywordPreset,
  applyPodcastPreset,
  deletePresetFile,
  isPresetKind,
  listBundledPresets,
  savePresetFile,
  parsePreset,
  PresetError,
  type KeywordPreset,
  type PresetKind,
  type Presets,
} from '@/lib/preset'
import { MAX_FILE_BYTES } from '@/lib/preset-format'
import { getDb } from '@/lib/server-db'
import { updateReservations } from '@/lib/update-reservations'

/** 画面で選んだ同梱のプリセット、または選んだファイルを読む。 */
async function chosenPreset<K extends PresetKind>(
  kind: K,
  choice: string,
  file: FormDataEntryValue | null,
): Promise<Presets[K]> {
  if (choice !== 'file') {
    const bundled = listBundledPresets(kind).find((p) => p.id === choice)
    if (!bundled) throw new PresetError('プリセットが見つかりません')
    return bundled.preset
  }
  if (!(file instanceof File) || file.size === 0 || file.size > MAX_FILE_BYTES) {
    throw new PresetError('ファイルを読めません')
  }
  return parsePreset(kind, await file.text())
}

function warnUnreadable(error: unknown): null {
  logger.warn('プリセットを扱えません', { message: error instanceof Error ? error.message : String(error) })
  return null
}

/** キーワードを読み込んで、番組表の取得と予約をする。 */
function importKeywords(db: DB, preset: KeywordPreset, overwrite = false): void {
  const reviveKeywordIds = applyKeywordPreset(db, preset, { overwrite })
  const programs = listPrograms(db)
  applyKeywordPriority(db, programs)
  // 取得済みの番組表からは、すぐに予約する。取り消した予約も戻す（後の操作を優先する）。
  reserveMatches(db, programs, { reviveKeywordIds })
  after(() => updateReservations(db))
}

/** 画面で選んだファイルの内容を、表示できる形で返す。読めなければ null。 */
export async function readPresetFile<K extends PresetKind>(kind: K, text: string): Promise<Presets[K] | null> {
  if (!isPresetKind(kind) || typeof text !== 'string' || text.length > MAX_FILE_BYTES) return null
  try {
    return parsePreset(kind, text)
  } catch (error) {
    return warnUnreadable(error)
  }
}

/** 画面でチェックした内容（json）を、プリセットに保存する。保存先のファイル名を返し、できなければ null。 */
export async function savePresetAction(kind: PresetKind, json: string): Promise<string | null> {
  const preset = await readPresetFile(kind, json)
  if (!preset) return null
  try {
    const id = savePresetFile(kind, preset)
    revalidatePath('/', 'layout')
    return id
  } catch (error) {
    return warnUnreadable(error)
  }
}

/** プリセットを削除する。削除できなければ false。 */
export async function deletePresetAction(kind: PresetKind, id: string): Promise<boolean> {
  if (!isPresetKind(kind) || typeof id !== 'string') return false
  try {
    const deleted = deletePresetFile(kind, id)
    revalidatePath('/', 'layout')
    return deleted
  } catch (error) {
    warnUnreadable(error)
    return false
  }
}

/**
 * プリセットの画面でチェックした内容（json）を読み込む。
 * mode は add（登録済みはそのまま）か overwrite（登録済みは上書き）。
 */
export async function importPresetAction(formData: FormData): Promise<void> {
  const kind = formData.get('kind')
  if (!isPresetKind(kind)) return
  const json = String(formData.get('json') ?? '')
  const overwrite = formData.get('mode') === 'overwrite'
  const db = getDb()

  if (kind === 'rules') {
    const preset = await readPresetFile('rules', json)
    if (!preset) redirect('/rules/preset?preset=error')
    importKeywords(db, preset, overwrite)
  } else {
    const preset = await readPresetFile('podcasts', json)
    if (!preset) redirect('/podcasts/preset?preset=error')
    applyPodcastPreset(db, preset, { overwrite })
  }
  revalidatePath('/', 'layout')
  redirect(`/${kind}?preset=${overwrite ? 'overwritten' : 'added'}`)
}

/** 初期設定の最後の手順。選んだプリセットを追加して、設定を終える。どちらかが読めなければ、何も登録しない。 */
export async function importInitialPresetsAction(formData: FormData): Promise<void> {
  const choice = (kind: PresetKind): string => String(formData.get(`${kind}Preset`) ?? '')
  const chosen = async <K extends PresetKind>(kind: K): Promise<Presets[K] | null> =>
    choice(kind) === 'none' ? null : chosenPreset(kind, choice(kind), formData.get(`${kind}File`))

  const presets = await Promise.all([chosen('rules'), chosen('podcasts')]).catch(warnUnreadable)
  if (!presets) redirect('/start?step=preset&preset=error')

  const [rules, podcasts] = presets
  const db = getDb()
  if (podcasts) applyPodcastPreset(db, podcasts)
  if (rules) importKeywords(db, rules)
  markSetupCompleted(db)
  revalidatePath('/', 'layout')
  redirect('/settings')
}

/** 移行用のファイルを読み込む。同じキーワードと番組は、ファイルの内容にする。 */
export async function importRegistrationsAction(formData: FormData): Promise<void> {
  const file = formData.get('file')
  const rules = await chosenPreset('rules', 'file', file).catch(warnUnreadable)
  const podcasts = await chosenPreset('podcasts', 'file', file).catch(warnUnreadable)
  if (!rules || !podcasts) redirect('/settings?import=error#transfer')

  const db = getDb()
  applyPodcastPreset(db, podcasts, { overwrite: true })
  importKeywords(db, rules, true)
  revalidatePath('/', 'layout')
  redirect('/settings?import=ok#transfer')
}
