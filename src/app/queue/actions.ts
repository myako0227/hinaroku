'use server'

import { revalidatePath } from 'next/cache'
import { cancelFromQueue, getRecordedPath, getReservation, restoreReservation } from '@/lib/db'
import { startTimefreeSave } from '@/lib/manual-reservation'
import { startOnAirRecordings } from '@/lib/record-run'
import type { Source } from '@/lib/types'
import { revealFile } from '@/lib/reveal'
import { getDb } from '@/lib/server-db'

function revalidate(): void {
  for (const path of ['/queue', '/', '/guide', '/rules', '/search', '/setup', '/reservations']) revalidatePath(path)
}

/** 録音中・録音待ちの radiko の予約をキャンセルする。 */
export async function cancelRecordingAction(formData: FormData): Promise<void> {
  const id = Number(formData.get('id'))
  if (!Number.isInteger(id)) return
  cancelFromQueue(getDb(), id)
  revalidate()
}

/** キャンセルした録音を戻す。録音中だったものはすぐに録音し直し（空きが無ければ順番待ち）、待ちは待ちに戻す。 */
export async function restoreRecordingAction(formData: FormData): Promise<void> {
  const id = Number(formData.get('id'))
  if (!Number.isInteger(id)) return
  const db = getDb()
  const res = getReservation(db, id)
  if (!res || !restoreReservation(db, id)) return
  if (res.canceled_from === 'recording') {
    await startOnAirRecordings(db)
    await startTimefreeSave(db, {
      source: res.source as Source,
      stationId: res.station_id,
      ft: res.ft,
      title: res.title,
    })
  }
  revalidate()
}

/** 録音履歴の番組タイトルから、保存先を開く。パスは画面から受け取らず、記録から引く。 */
export async function openRecordedAction(formData: FormData): Promise<void> {
  const id = Number(formData.get('id'))
  if (!Number.isInteger(id)) return
  revealFile(getRecordedPath(getDb(), id))
}
