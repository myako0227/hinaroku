'use server'

import { after } from 'next/server'
import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import {
  listKeywords,
  listPrograms,
  renameReservationKeyword,
  setKeywordSchedule,
  setKeywordStations,
  setRowOrder,
  updateKeyword,
  type DB,
  type ReservationRow,
} from '@/lib/db'
import { applyKeywordPriority, reserveMatches } from '@/lib/match-run'
import { startOnAirRecordings } from '@/lib/record-run'
import { deleteRules, releaseReservations } from '@/lib/rule-delete'
import { scheduleReservationTasks, unscheduleReservation } from '@/lib/scheduler'
import { getDb } from '@/lib/server-db'
import { mergeStations } from '@/lib/station-selection'
import { updateReservations } from '@/lib/update-reservations'

// キーワード予約の画面の Server Action。

/**
 * 文言・有効/停止・曜日・時間帯・重複録音の指定・対象局をまとめて保存する。
 * 無効にするときに cancel が '1' なら、そのキーワードで登録した予約も取り消す。
 * 有効なキーワードは、保存した条件ですぐに予約する。有効に戻したときは、取り消した予約も戻す（後の操作を優先する）。
 * 条件を狭めて対象外になった予約は、そのまま残す。
 */
export async function saveRuleAction(formData: FormData): Promise<void> {
  const id = Number(formData.get('id'))
  const keyword = String(formData.get('keyword') ?? '').trim()
  if (!Number.isInteger(id) || !keyword) return
  const db = getDb()
  const enabled = formData.get('enabled') === '1'
  const before = listKeywords(db).find((k) => k.id === id)
  if (!before) return
  const reenabled = enabled && !before.enabled
  const canceled = enabled ? [] : releaseReservations(db, [id], { cancel: formData.get('cancel') === '1' })
  updateKeyword(db, id, { keyword, enabled, preferKeyStation: formData.get('preferKeyStation') === '1' })
  if (keyword !== before.keyword) renameReservationKeyword(db, before.keyword, keyword)
  const list = (name: string): string[] => formData.getAll(name).map(String)
  setKeywordStations(db, id, mergeStations(before.stations, list('shownStation'), list('station')))
  setKeywordSchedule(db, id, {
    days: formData.getAll('day').map(Number),
    startTime: String(formData.get('startTime') ?? ''),
    endTime: String(formData.get('endTime') ?? ''),
  })
  await dropCanceled(canceled)
  if (enabled) await reserveNow(db, reenabled ? id : undefined)
  // 有効にした対象局の番組表がまだ無いこともあるので、裏で取得して予約する。
  if (reenabled) after(() => updateReservations(db))
  revalidatePath('/rules')
}

/** 取得済みの番組表から予約する。reviveKeywordId に一致する取り消し済みの予約は戻す。 */
async function reserveNow(db: DB, reviveKeywordId?: number): Promise<void> {
  reserveMatches(db, listPrograms(db), { reviveKeywordIds: reviveKeywordId ? [reviveKeywordId] : [] })
  await scheduleReservationTasks(db)
  await startOnAirRecordings(db)
  for (const path of ['/', '/reservations', '/queue', '/guide', '/search']) revalidatePath(path)
}

/** チェックしたキーワードを削除する。cancel が '1' なら、そのキーワードで登録した予約も取り消す。 */
export async function deleteRulesAction(formData: FormData): Promise<void> {
  const ids = formData.getAll('id').map(Number).filter(Number.isInteger)
  if (ids.length === 0) return
  const canceled = deleteRules(getDb(), ids, { cancel: formData.get('cancel') === '1' })
  await dropCanceled(canceled)
  revalidatePath('/rules')
  redirect('/rules')
}

/** 取り消した予約のタスクを片付けて、予約を表示する画面を更新する。 */
async function dropCanceled(canceled: ReservationRow[]): Promise<void> {
  if (canceled.length === 0) return
  for (const r of canceled) if (r.source === 'nhk') await unscheduleReservation(r.id)
  for (const path of ['/', '/reservations', '/queue', '/guide', '/search']) revalidatePath(path)
}

/** キーワードの優先度を並べ替える。ids は画面の表示順（先頭が最優先）。予約済みの番組の保存先にも反映する。 */
export async function reorderKeywordsAction(ids: number[]): Promise<void> {
  const db = getDb()
  setRowOrder(db, 'keywords', ids)
  applyKeywordPriority(db, listPrograms(db))
  revalidatePath('/rules')
  revalidatePath('/reservations')
}
