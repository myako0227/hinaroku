'use server'

import { revalidatePath } from 'next/cache'
import { cachedAreaStations, cachedDatePrograms } from '@/lib/radiko-cache'
import { PREFECTURES } from '@/lib/guide'
import { findReservation, requestReservation, startTimefreeSave } from '@/lib/manual-reservation'
import { protectReservationFromStationUpdates } from '@/lib/key-station-reservations'
import { startOnAirRecordings } from '@/lib/record-run'
import { getDb } from '@/lib/server-db'

/**
 * 番組表の 1 回分を予約する（放送済みはタイムフリーでの保存）。
 * 画面からの値は信用せず、radiko の番組表を引き直してから予約を作る。
 */
import { currentRadikoPlan, savableDaysFor } from './plan'

export async function reserveFromGuideAction(formData: FormData): Promise<void> {
  const areaId = String(formData.get('areaId') ?? '')
  const stationId = String(formData.get('stationId') ?? '')
  const date = String(formData.get('date') ?? '')
  const ft = String(formData.get('ft') ?? '')
  if (!PREFECTURES.some((p) => p.areaId === areaId) || !/^\d{8}$/.test(date)) return
  if (!(await cachedAreaStations(areaId)).some((s) => s.id === stationId)) return
  // 今の契約プランで保存できない局は予約しない。
  if ((await savableDaysFor(currentRadikoPlan(getDb()), stationId)).days === null) return
  const program = (await cachedDatePrograms(stationId, date, areaId)).find((p) => p.ft === ft)
  if (!program) return

  const db = getDb()
  const key = { source: 'radiko' as const, stationId, ft, title: program.title }
  const isNew = !findReservation(db, key)
  requestReservation(db, {
    ...key,
    stationName: program.stationName,
    areaId: program.areaId,
    programId: program.programId,
    toTime: program.to,
    url: program.url ?? '',
    matchedKeyword: '(手動)',
    matchedField: 'manual',
  })
  if (isNew) protectReservationFromStationUpdates(db, key)
  // 放送済みはすぐに保存を始める。
  await startTimefreeSave(db, key)
  // 放送中の番組は、すぐ途中から録音を始める。
  await startOnAirRecordings(db)
  revalidatePath('/guide')
  revalidatePath('/reservations')
  revalidatePath('/')
}
