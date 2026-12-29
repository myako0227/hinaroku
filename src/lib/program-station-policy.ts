import type { Program } from './types'

export interface ProgramStationChoice {
  title: string
  stationKey: string
  /** 過去に使った代替局を使用順に保持する（予約履歴から補う）。 */
  fallbackStationKeys?: readonly string[]
}

export interface ProgramWeekStationChoice extends ProgramStationChoice {
  week: string
}

/** 同名番組の代替放送は月曜始まりの週ごとに選ぶ。日付は番組表のJST表記を使う。 */
export function programWeekKey(ft: string): string {
  if (!/^\d{14}$/.test(ft)) return ft
  const date = new Date(Date.UTC(Number(ft.slice(0, 4)), Number(ft.slice(4, 6)) - 1, Number(ft.slice(6, 8))))
  date.setUTCDate(date.getUTCDate() - ((date.getUTCDay() + 6) % 7))
  return date.toISOString().slice(0, 10).replaceAll('-', '')
}

// 番組表・局カタログのエリア情報が無い場合にも、既知の関東AM局は優先できる。
export const DEFAULT_KEY_STATION_IDS = ['TBS', 'QRR', 'LFR'] as const

export function programTitleKey(title: string): string {
  return title.normalize('NFKC').replace(/\s+/g, ' ').trim()
}

export function programStationKey(program: Program): string {
  return `${program.source}:${program.stationId}`
}

/** 関東1都6県。radiko の番組表に付けた都道府県エリア情報で判定する。 */
export function isKantoArea(areaId: string): boolean {
  return /^JP(?:0?[89]|1[0-4])$/.test(areaId)
}

/** 同名番組の優先局を選ぶ。代替局へ予約しても元の優先局は保持する。 */
export function chooseProgramStations(
  programs: readonly Program[],
  fixed: readonly ProgramStationChoice[] = [],
  keyStationIds: readonly string[] = DEFAULT_KEY_STATION_IDS,
): ProgramStationChoice[] {
  const choices = new Map(fixed.map((choice) => [choice.title, choice]))
  const candidates = new Map<string, Program[]>()
  for (const program of programs) {
    const title = programTitleKey(program.title)
    if (!title) continue
    const group = candidates.get(title) ?? []
    group.push(program)
    candidates.set(title, group)
  }
  const keyIds = new Set(keyStationIds)
  const isKey = (p: Program): boolean => p.source === 'radiko' && (isKantoArea(p.areaId) || keyIds.has(p.stationId))
  for (const [title, group] of candidates) {
    const previous = choices.get(title)
    if (previous) {
      const previousIsKey =
        previous.stationKey.startsWith('radiko:') &&
        (keyIds.has(previous.stationKey.slice('radiko:'.length)) ||
          group.some((p) => programStationKey(p) === previous.stationKey && isKey(p)))
      // 初回に地方局しか無くても、後から関東局が現れたら優先する。
      // 一度選んだ関東局は保持し、不在週の代替局で上書きしない。
      if (previousIsKey || !group.some(isKey)) continue
    }
    // 同じ優先度なら局キー順で決定。取得順や放送日時には依存させない。
    const selected = [...group].sort(
      (a, b) => Number(isKey(b)) - Number(isKey(a)) || programStationKey(a).localeCompare(programStationKey(b)),
    )[0]
    choices.set(title, { ...previous, title, stationKey: programStationKey(selected) })
  }
  return [...choices.values()]
}

export function filterProgramStations<T extends { program: Program }>(
  hits: readonly T[],
  fixed: readonly ProgramStationChoice[] = [],
  keyStationIds: readonly string[] = DEFAULT_KEY_STATION_IDS,
  frozenWeeks: readonly ProgramWeekStationChoice[] = [],
): T[] {
  const choices = new Map(
    chooseProgramStations(
      hits.map((h) => h.program),
      fixed,
      keyStationIds,
    ).map((choice) => [choice.title, choice]),
  )
  const weekChoices = new Map(
    frozenWeeks.map((choice) => [JSON.stringify([choice.title, choice.week]), choice.stationKey]),
  )
  const groups = new Map<string, Program[]>()
  for (const { program } of hits) {
    const key = JSON.stringify([programTitleKey(program.title), programWeekKey(program.ft)])
    const group = groups.get(key) ?? []
    group.push(program)
    groups.set(key, group)
  }
  for (const [key, group] of groups) {
    if (weekChoices.has(key)) continue
    const title = programTitleKey(group[0].title)
    const preference = choices.get(title)
    const preferred = preference?.stationKey
    const priorFallback = preference?.fallbackStationKeys?.find((station) =>
      group.some((p) => programStationKey(p) === station),
    )
    const chosen = group.some((program) => programStationKey(program) === preferred)
      ? preferred!
      : (priorFallback ?? chooseProgramStations(group, [], keyStationIds)[0]?.stationKey)
    if (chosen) weekChoices.set(key, chosen)
  }
  return hits.filter(({ program }) => {
    const title = programTitleKey(program.title)
    return !title || weekChoices.get(JSON.stringify([title, programWeekKey(program.ft)])) === programStationKey(program)
  })
}
