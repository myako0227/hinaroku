import { stationFilter } from './station-availability'
import {
  getKeyStationIds,
  followReservation,
  getKeywordProgramStations,
  listEnabledKeywords,
  rememberKeywordProgramStations,
  retagReservationKeyword,
  reviveReservation,
  setKeyStationIds,
  upsertReservation,
  type DB,
  type ReservationInput,
} from './db'
import { matchProgram } from './matcher'
import { chooseProgramStations, filterProgramStations, isKantoArea } from './program-station-policy'
import {
  frozenProgramWeeks,
  localNowStamp,
  protectReservationFromStationUpdates,
  reconcileKeyStationReservations,
  tagKeyStationReservation,
  updateKeyStationReservation,
  withFallbackStationHistory,
} from './key-station-reservations'
import type { Program } from './types'

export interface MatchRunResult {
  programsChecked: number
  matched: number
  reservationsCreated: number
  reservationsReplaced: number
}

/**
 * 優先度を並べ替えた後、未録音の予約の紐づくキーワード（＝保存先フォルダ）を最優先の一致に付け替える。
 * 予約の追加・削除・放送局の差し替えはしない。
 */
export function applyKeywordPriority(db: DB, programs: readonly Program[], options: { now?: Date } = {}): void {
  db.transaction(() => {
    for (const { program, matches } of selectMatches(db, programs, localNowStamp(options.now))) {
      retagReservationKeyword(db, {
        source: program.source,
        stationId: program.stationId,
        ft: program.ft,
        title: program.title,
        matchedKeyword: matches[0].keyword.keyword,
        matchedField: matches[0].field,
      })
    }
  })()
}

/**
 * 番組群を有効キーワードで照合し、一致した放送前・放送中の番組を予約として登録する。
 * reviveKeywordIds（いま登録・有効にしたキーワード）に一致する予約は、取り消されていても予約中に戻す。
 * 重複は upsertReservation（UNIQUE 制約）で防止。ネットワーク I/O を含まない純粋な DB 処理で、
 * `:memory:` DB を使って単体テストできる。
 */
export function reserveMatches(
  db: DB,
  programs: readonly Program[],
  options: { now?: Date; reviveKeywordIds?: readonly number[] } = {},
): MatchRunResult {
  return db.transaction(() =>
    reserveMatchesInTransaction(db, programs, localNowStamp(options.now), new Set(options.reviveKeywordIds)),
  )()
}

/** 番組ごとの一致キーワード（優先度順）。キー放送局の指定で対象外になる組み合わせは除く。 */
function selectMatches(db: DB, programs: readonly Program[], now: string) {
  const keywords = listEnabledKeywords(db)
  const checked = programs.map((program) => ({ program, matches: matchProgram(program, keywords) }))
  const allowed = new Map<number, Set<Program>>()
  const keyStationIds = [
    ...new Set([
      ...getKeyStationIds(db),
      ...programs.filter((p) => p.source === 'radiko' && isKantoArea(p.areaId)).map((p) => p.stationId),
    ]),
  ]
  if (keywords.some((keyword) => keyword.preferKeyStation)) setKeyStationIds(db, keyStationIds)
  for (const keyword of keywords) {
    if (!keyword.preferKeyStation) continue
    const candidates = checked.filter((hit) => hit.matches.some((match) => match.keyword.id === keyword.id))
    const choices = chooseProgramStations(
      candidates.map((hit) => hit.program),
      withFallbackStationHistory(db, keyword.id, getKeywordProgramStations(db, keyword.id)),
      keyStationIds,
    )
    rememberKeywordProgramStations(db, keyword.id, choices)
    allowed.set(
      keyword.id,
      new Set(
        filterProgramStations(candidates, choices, keyStationIds, frozenProgramWeeks(db, keyword.id, now)).map(
          (hit) => hit.program,
        ),
      ),
    )
  }
  return checked
    .map(({ program, matches: allMatches }) => ({
      program,
      matches: allMatches.filter(
        (match) => !match.keyword.preferKeyStation || allowed.get(match.keyword.id)?.has(program),
      ),
    }))
    .filter((hit) => hit.matches.length > 0)
}

function reserveMatchesInTransaction(
  db: DB,
  programs: readonly Program[],
  now: string,
  reviveKeywordIds: ReadonlySet<number>,
): MatchRunResult {
  // 今の契約プランで聴けない地域の局は、予約しない。
  const available = stationFilter(db)
  const desired = selectMatches(
    db,
    programs.filter((p) => available(p.source, p.stationId)),
    now,
  )
  let matched = 0
  let reservationsCreated = 0
  const reservationsReplaced = reconcileKeyStationReservations(
    db,
    desired.map((hit) => ({
      program: hit.program,
      keywordIds: hit.matches.map((match) => match.keyword.id),
    })),
    now,
  )

  for (const { program, matches } of desired) {
    matched++
    // 予約するのは放送が終わっていない番組だけ。放送済み（タイムフリー）は、番組表や検索から手動で保存する。
    if (program.to && program.to <= now) continue
    const primary = matches[0]
    const input: ReservationInput = {
      source: program.source,
      stationId: program.stationId,
      stationName: program.stationName,
      areaId: program.areaId,
      programId: program.programId,
      title: program.title,
      ft: program.ft,
      toTime: program.to,
      url: program.url ?? '',
      matchedKeyword: primary.keyword.keyword,
      matchedField: primary.field,
    }
    const keyStationManaged = program.title.trim() !== '' && matches.every((match) => match.keyword.preferKeyStation)
    followReservation(db, input)
    const inserted = upsertReservation(db, input)
    if (keyStationManaged) {
      tagKeyStationReservation(
        db,
        input,
        matches.map((match) => match.keyword.id),
        inserted,
      )
      updateKeyStationReservation(db, input, now)
    } else {
      protectReservationFromStationUpdates(db, input)
    }
    // 後から行った操作（キーワードの登録）を優先する。
    if (!inserted && matches.some((match) => reviveKeywordIds.has(match.keyword.id))) reviveReservation(db, input)
    // 既存の予約も、紐づくキーワード（＝保存先フォルダ）だけは最優先の一致に合わせる。
    if (inserted) reservationsCreated++
    else retagReservationKeyword(db, input)
  }

  return { programsChecked: programs.length, matched, reservationsCreated, reservationsReplaced }
}
