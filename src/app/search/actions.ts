'use server'

import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { after } from 'next/server'
import { loadConfig } from '@/lib/config'
import { addKeyword, getProgramByKey, listPrograms, setKeywordSchedule, setKeywordStations } from '@/lib/db'
import { fetchStaleRadikoStations } from '@/lib/epg-run'
import { logger } from '@/lib/logger'
import {
  cancelProgramReservation,
  findReservation,
  requestReservation,
  startTimefreeSave,
} from '@/lib/manual-reservation'
import { reserveMatches } from '@/lib/match-run'
import { startOnAirRecordings } from '@/lib/record-run'
import { reservationStatuses } from '@/lib/reservation-statuses'
import { scheduleReservationTasks, unscheduleReservation } from '@/lib/scheduler'
import { getDb } from '@/lib/server-db'
import { protectReservationFromStationUpdates } from '@/lib/key-station-reservations'
import type { Source } from '@/lib/types'

/** 登録せず、選択した放送局で検索する（番組表が無いか古い局は先に取得する）。曜日・時刻の入力も保持する。 */
export async function searchAgainAction(formData: FormData): Promise<void> {
  const q = String(formData.get('keyword') ?? '').trim()
  if (!q) return
  const toSetup = formData.get('returnTo') === 'setup'
  const params = new URLSearchParams(toSetup ? { step: 'keyword', q } : { q })
  for (const name of ['station', 'day', 'startTime', 'endTime', 'preferKeyStation']) {
    for (const value of formData.getAll(name)) {
      const text = String(value).trim()
      if (text) params.append(name, text)
    }
  }
  if (toSetup) {
    const stations = formData.getAll('station').map(String)
    // 局を選んでいれば、30 日プランの過去分もその局だけ取得する。
    const failed = await fetchForPreview(stations, formData.get('preferKeyStation') === '1', stations.length > 0)
    if (failed) params.set('notice', 'fetch-failed')
  }
  redirect(`/${toSetup ? 'setup' : 'search'}?${params}`)
}

/** 番組表が無いか古い局を取得する（選んだ局が無ければ聴ける全局）。取得できないものがあれば true。 */
async function fetchForPreview(stations: string[], preferKeyStation: boolean, includePast = false): Promise<boolean> {
  try {
    const opts = { preferKeyStation, includePast }
    return (await fetchStaleRadikoStations(getDb(), loadConfig(), stations, opts)) > 0
  } catch (error) {
    logger.warn('番組表の取得に失敗', error instanceof Error ? error.message : String(error))
    return true
  }
}

/**
 * プレビューで確認後、キーワードを継続監視に登録する（要件: 追加前に予約される番組を確認→OKで追加）。
 * 追加直後に保存済み番組表へ照合して予約を作るので、次のバッチを待たずプレビュー通りに反映される。
 */
export async function registerKeywordAction(formData: FormData): Promise<void> {
  const keyword = String(formData.get('keyword') ?? '').trim()
  if (!keyword) return
  // チェックした対象局（未選択＝全局対象）。radiko局IDと NHK サービスが混在し得る。
  const stations = formData
    .getAll('station')
    .map(String)
    .map((s) => s.trim())
    .filter(Boolean)
  // 曜日（0〜6）・時刻範囲（HH:MM）を登録時点で保存する。未指定＝全曜日・全時間帯。
  // 登録前に絞れるので、範囲外の番組が一度も予約されない（プレビューと同じ条件で予約される）。
  const days = formData.getAll('day').map(Number)
  const startTime = String(formData.get('startTime') ?? '')
  const endTime = String(formData.get('endTime') ?? '')

  const db = getDb()
  const kw = addKeyword(db, keyword, { preferKeyStation: formData.get('preferKeyStation') === '1' })
  if (stations.length > 0) setKeywordStations(db, kw.id, stations)
  if (days.length > 0 || startTime || endTime) setKeywordSchedule(db, kw.id, { days, startTime, endTime })
  // 番組表が無いか古い局を先に取得して、登録直後に予約されるようにする（失敗分は次回の定期実行で取得）。
  await fetchForPreview(stations, formData.get('preferKeyStation') === '1')
  reserveMatches(db, listPrograms(db), { reviveKeywordIds: [kw.id] })
  // 予約の単発タスクを登録（radiko は終了の 2 分後に保存）。
  // Windows のタスク登録は数秒かかるので、画面を返した後に行う。
  after(() => scheduleReservationTasks(db))
  // いま放送中の番組があれば、定期実行を待たず途中から録音を始める。
  await startOnAirRecordings(db)
  revalidatePath('/')
  revalidatePath('/rules')
  revalidatePath('/reservations')
  redirect('/rules')
}

/**
 * 検索結果の「この回だけ」を単発予約する。
 * 過去回(放送済 radiko)＝タイムフリー保存 / これから＝1回分の予約。いずれも1件の予約を作るだけで、
 * 実際の録音は既存の録音実行（バッチの録音判定）が radiko=タイムフリー確定後 / NHK=放送中 に行う。
 * キーワードは登録しないので、この回限り（継続監視にはしない）。
 * 検索結果は描き直さない（件数が多いと遅い）。押した行が表示を変えられるように、予約の状態を返す。
 */
export async function reserveOneAction(formData: FormData): Promise<string> {
  const source = String(formData.get('source') ?? '') as Source
  const stationId = String(formData.get('stationId') ?? '')
  const ft = String(formData.get('ft') ?? '')
  const areaId = String(formData.get('areaId') ?? '')
  const q = String(formData.get('q') ?? '').trim()
  if (!source || !stationId || !ft) return ''
  const db = getDb()
  // クライアントの値は信用せず、保存済み番組表から実データを引き直して予約を作る（地域も一致させる）。
  const p = getProgramByKey(db, source, stationId, ft, areaId)
  if (!p) return ''
  requestReservation(db, {
    source: p.source,
    stationId: p.stationId,
    stationName: p.stationName,
    areaId: p.areaId,
    programId: p.programId,
    title: p.title,
    ft: p.ft,
    toTime: p.to,
    url: p.url ?? '',
    matchedKeyword: q ? `(手動) ${q}` : '(手動)',
    matchedField: 'manual',
  })
  protectReservationFromStationUpdates(db, { source: p.source, stationId: p.stationId, ft: p.ft, title: p.title })
  // 予約の単発タスクを登録（radiko は終了の 2 分後に保存）。
  // Windows のタスク登録は数秒かかるので、画面を返した後に行う。
  after(() => scheduleReservationTasks(db))
  // 放送中の番組は途中から録音を始め、放送済みの番組はすぐに保存する。
  await startOnAirRecordings(db)
  await startTimefreeSave(db, p)
  return findReservation(db, p)?.status ?? ''
}

/** 画面に出す予約の状態だけを読み直す（一覧は描き直さない）。 */
export async function reservationStatusesAction(): Promise<Record<string, string>> {
  return reservationStatuses(getDb())
}

/** 検索結果の行から予約を取り消す。reserveOneAction と同じく、描き直さずに状態を返す。 */
export async function cancelSearchRowAction(formData: FormData): Promise<string> {
  const db = getDb()
  const key = {
    source: String(formData.get('source') ?? '') as Source,
    stationId: String(formData.get('stationId') ?? ''),
    ft: String(formData.get('ft') ?? ''),
    title: String(formData.get('title') ?? ''),
  }
  const canceled = cancelProgramReservation(db, key)
  if (canceled?.source === 'nhk') after(() => unscheduleReservation(canceled.id))
  return findReservation(db, key)?.status ?? ''
}

/** 聴ける全局のうち、番組表が無いか古い局を取得する（番組検索用）。 */
export async function refreshEpgAction(): Promise<void> {
  const db = getDb()
  // 24 時間以内に取得した局は、取り直さない。30 日プランは、足りない過去分もここで取得する。
  await fetchForPreview([], false, true)
  reserveMatches(db, listPrograms(db))
  // Windows のタスク登録は数秒かかるので、画面を返した後に行う。
  after(() => scheduleReservationTasks(db))
  await startOnAirRecordings(db)
  revalidatePath('/search')
  revalidatePath('/setup')
  revalidatePath('/reservations')
}
