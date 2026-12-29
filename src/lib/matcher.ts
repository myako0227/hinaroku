import type { Keyword, KeywordMatch, MatchField, Program } from './types'
import { normalizeForMatch } from './text'

// 検索対象フィールド（計画書 §4: pfm/desc/info/tag ＋ 再現率向上の title）
const SEARCH_FIELDS: readonly MatchField[] = ['title', 'performersText', 'performers', 'description', 'info']

function fieldValue(program: Program, field: MatchField): string {
  switch (field) {
    case 'title':
      return program.title
    case 'performersText':
      return program.performersText
    case 'performers':
      return program.performers.join(' / ')
    case 'description':
      return program.description
    case 'info':
      return program.info
  }
}

function snippet(raw: string): string {
  return raw.replace(/\s+/g, ' ').trim().slice(0, 80)
}

/** "…" で囲んだ部分、OR の区切り、それ以外の語。 */
const KEYWORD_TOKEN = /"([^"]*)"|([,、|])|([^\s,、|"]+)/g

/**
 * 1 つのキーワードを OR の組に分割する（カンマ「,」・読点「、」・パイプ「|」区切り）。組の中の語は空白区切りで、
 * すべてを含む番組だけが一致する（AND）。"…" で囲んだ部分は、空白や区切りを含めて 1 つの語にする。
 * 「放送局は同じでキャストだけ違う番組」を、1 キーワード（＝1回の放送局設定）で拾えるようにするため。
 */
function keywordTerms(raw: string): string[][] {
  const groups: string[][] = [[]]
  const tokens = normalizeForMatch(raw.replace(/[“”]/g, '"')).matchAll(KEYWORD_TOKEN)
  for (const [, phrase, separator, word] of tokens) {
    if (separator) groups.push([])
    else {
      const term = (phrase ?? word).trim()
      if (term) groups[groups.length - 1].push(term)
    }
  }
  return groups.filter((words) => words.length > 0)
}

/** ft/to（YYYYMMDDHHMMSS）の "HH:MM" を 0 時からの分に変換する。 */
function stampMinutes(stamp: string): number {
  return Number(stamp.slice(8, 10)) * 60 + Number(stamp.slice(10, 12))
}

/** ft（YYYYMMDDHHMMSS）の曜日（0=日〜6=土）。サーバのタイムゾーンに依存しないよう UTC 構築で算出する。 */
function stampWeekday(stamp: string): number {
  const y = Number(stamp.slice(0, 4))
  const m = Number(stamp.slice(4, 6))
  const d = Number(stamp.slice(6, 8))
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay()
}

/** "HH:MM" を 0 時からの分に。不正なら null。 */
function timeToMinutes(t: string): number | null {
  const m = /^(\d{2}):(\d{2})$/.exec(t.trim())
  if (!m) return null
  return Number(m[1]) * 60 + Number(m[2])
}

/** 曜日・時刻範囲フィルタの指定（Keyword の一部。プレビュー用に単体でも渡せるよう抽出）。 */
export type ScheduleFilter = Pick<Keyword, 'days' | 'startTime' | 'endTime'>

/**
 * 曜日・時刻範囲フィルタを番組が満たすか（純関数・クライアント可）。空フィルタは常に true。
 * - 曜日: days が空なら全曜日。指定があれば番組開始 ft の曜日が含まれること。
 * - 時刻: 番組の開始・終了（ft/to の時分）が両方 [startTime, endTime] に収まる回だけ true。
 *   startTime 空=00:00 / endTime 空=24:00。日跨ぎ番組（to<ft）は終了に 24h 足して評価する。
 */
export function keywordAllowsSchedule(schedule: ScheduleFilter, program: Program): boolean {
  if (schedule.days.length > 0 && !schedule.days.includes(stampWeekday(program.ft))) return false

  const hasTimeFilter = schedule.startTime !== '' || schedule.endTime !== ''
  if (hasTimeFilter && program.ft.length >= 12 && program.to.length >= 12) {
    const lower = timeToMinutes(schedule.startTime) ?? 0
    const upper = timeToMinutes(schedule.endTime) ?? 24 * 60
    const progStart = stampMinutes(program.ft)
    let progEnd = stampMinutes(program.to)
    if (progEnd < progStart) progEnd += 24 * 60 // 日跨ぎ（例 23:30→00:30）
    if (!(progStart >= lower && progEnd <= upper)) return false
  }
  return true
}

/**
 * 1 番組に対し、有効なキーワードのうち一致したものをフィールド付きで返す純関数。
 * 1 キーワードにつき最初に当たったフィールドで確定する（複数フィールド重複は出さない）。
 */
export function matchProgram(program: Program, keywords: readonly Keyword[]): KeywordMatch[] {
  const fields = SEARCH_FIELDS.map((field) => {
    const raw = fieldValue(program, field)
    return { field, raw, norm: normalizeForMatch(raw) }
  })

  const matches: KeywordMatch[] = []
  for (const keyword of keywords) {
    if (!keyword.enabled) continue
    // キーワードに対象放送局が指定されていれば、その局の番組だけ照合する（キー局のみ予約＝系列局の重複回避）。
    if (keyword.stations.length > 0 && !keyword.stations.includes(program.stationId)) continue
    // 曜日・時刻範囲フィルタ（未指定＝全曜日・全時間帯）。
    if (!keywordAllowsSchedule(keyword, program)) continue
    // カンマ等で区切った組のいずれかで、すべての語がどこかの項目にあれば一致（語ごとの項目は違ってよい）。
    const groups = keywordTerms(keyword.keyword).filter((words) =>
      words.every((word) => fields.some((f) => f.norm.includes(word))),
    )
    // 一致した項目は、当たった組の先頭の語が最初に現れるもの。
    const hit = fields.find((f) => groups.some(([first]) => f.norm.includes(first)))
    if (hit) matches.push({ keyword, field: hit.field, snippet: snippet(hit.raw) })
  }
  return matches
}
