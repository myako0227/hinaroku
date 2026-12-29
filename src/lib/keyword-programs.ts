// 登録済みのキーワードに一致する番組。登録前の検索結果の「放送予定」「放送済」と同じ条件で出す。

import { getKeyStationIds, getKeywordProgramStations, type DB } from './db'
import { frozenProgramWeeks, localNowStamp } from './key-station-reservations'
import { keywordAllowsSchedule } from './matcher'
import { searchPrograms, type ProgramSearchHit } from './program-search'
import { filterProgramStations } from './program-station-policy'
import type { Keyword } from './types'

export function keywordPrograms(
  db: DB,
  keyword: Keyword,
  now: Date = new Date(),
): { upcoming: ProgramSearchHit[]; past: ProgramSearchHit[] } {
  const stamp = localNowStamp(now)
  const scheduled = searchPrograms(db, keyword.keyword, keyword.stations).filter((h) =>
    keywordAllowsSchedule(keyword, h.program),
  )
  const keyStationIds = getKeyStationIds(db)
  const filtered = keyword.preferKeyStation
    ? filterProgramStations(
        scheduled,
        getKeywordProgramStations(db, keyword.id),
        keyStationIds.length > 0 ? keyStationIds : undefined,
        frozenProgramWeeks(db, keyword.id, stamp),
      )
    : scheduled
  const ended = (h: ProgramSearchHit): boolean => (h.program.to || h.program.ft) <= stamp
  return {
    // 停止中のキーワードは録音しないので、予定は出さない。
    upcoming: keyword.enabled
      ? filtered.filter((h) => !ended(h)).sort((a, b) => a.program.ft.localeCompare(b.program.ft))
      : [],
    past: filtered.filter(ended).sort((a, b) => b.program.ft.localeCompare(a.program.ft)),
  }
}
