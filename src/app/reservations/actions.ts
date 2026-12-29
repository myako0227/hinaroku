'use server'

import { revalidatePath } from 'next/cache'
import { after } from 'next/server'
import {
  cancelReservation,
  getReservation,
  hideCanceledReservations,
  restoreReservation,
  updateReservationStatus,
} from '@/lib/db'
import { cancelProgramReservation, startTimefreeSave } from '@/lib/manual-reservation'
import { canRestoreReservation, startOnAirRecordings } from '@/lib/record-run'
import type { Source } from '@/lib/types'
import { scheduleReservationTasks, unscheduleReservation } from '@/lib/scheduler'
import { getDb } from '@/lib/server-db'

/** 予約中(pending)の予約をキャンセルする。意図しないキーワード予約の除外用。NHK は単発タスクも解除する。 */
export async function cancelReservationAction(formData: FormData): Promise<void> {
  const id = Number(formData.get('id'))
  if (!Number.isInteger(id)) return
  const db = getDb()
  const res = getReservation(db, id)
  if (!res) return
  if (cancelReservation(db, id) && res.source === 'nhk') {
    after(() => unscheduleReservation(id))
  }
  revalidateReservationScreens()
}

/** 取り消した予約を戻す。放送中なら録音を、放送済みならタイムフリー保存を始める。 */
export async function restoreReservationAction(formData: FormData): Promise<void> {
  const id = Number(formData.get('id'))
  if (!Number.isInteger(id)) return
  const db = getDb()
  const res = getReservation(db, id)
  if (!res || !canRestoreReservation(res, new Date()) || !restoreReservation(db, id)) return
  // Windows のタスク登録は数秒かかるので、画面を返した後に行う。
  after(() => scheduleReservationTasks(db))
  await startOnAirRecordings(db)
  await startTimefreeSave(db, { source: res.source as Source, stationId: res.station_id, ft: res.ft, title: res.title })
  revalidateReservationScreens()
}

/** 録音に失敗した予約を、すぐに試し直す。 */
export async function retryRecordingAction(formData: FormData): Promise<void> {
  const id = Number(formData.get('id'))
  if (!Number.isInteger(id)) return
  const db = getDb()
  const res = getReservation(db, id)
  if (!res || res.status !== 'failed' || !canRestoreReservation(res, new Date())) return
  updateReservationStatus(db, id, 'pending')
  await startOnAirRecordings(db)
  await startTimefreeSave(db, { source: res.source as Source, stationId: res.station_id, ft: res.ft, title: res.title })
  revalidateReservationScreens()
  revalidatePath('/queue')
}

function revalidateReservationScreens(): void {
  for (const path of ['/', '/guide', '/rules', '/search', '/setup', '/reservations']) revalidatePath(path)
}

/** 番組表・検索結果の行から、予約を取り消す。 */
export async function cancelProgramReservationAction(formData: FormData): Promise<void> {
  const db = getDb()
  const canceled = cancelProgramReservation(db, {
    source: String(formData.get('source') ?? '') as Source,
    stationId: String(formData.get('stationId') ?? ''),
    ft: String(formData.get('ft') ?? ''),
    title: String(formData.get('title') ?? ''),
  })
  if (canceled?.source === 'nhk') after(() => unscheduleReservation(canceled.id))
  revalidateReservationScreens()
}

export async function deleteCanceledAction(): Promise<void> {
  hideCanceledReservations(getDb())
  revalidatePath('/reservations')
  revalidatePath('/')
}
