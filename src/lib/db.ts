import { stationFilter } from './station-availability'
import { dateToStamp } from '../epg/podcast'
import type { RadikoPlan } from './radiko-plan'
import Database from 'better-sqlite3'
import { existsSync, mkdirSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { DEFAULT_NHK_AREA_CODE } from './nhk-areas'
import type { DownloadKind, DownloadStatus } from './queue-types'
import type { Keyword, Program, Source } from './types'
import { DEFAULT_KEY_STATION_IDS, type ProgramStationChoice } from './program-station-policy'

export type DB = Database.Database

const DEFAULT_DB_PATH = resolve(process.cwd(), 'data', 'hinaroku.db')

const SCHEMA = `
CREATE TABLE IF NOT EXISTS keywords (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  keyword    TEXT    NOT NULL UNIQUE,
  enabled    INTEGER NOT NULL DEFAULT 1,
  stations   TEXT    NOT NULL DEFAULT '[]',
  prefer_key_station INTEGER NOT NULL DEFAULT 0,
  days       TEXT    NOT NULL DEFAULT '[]',
  start_time TEXT    NOT NULL DEFAULT '',
  end_time   TEXT    NOT NULL DEFAULT '',
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TEXT    NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS keyword_program_stations (
  keyword_id INTEGER NOT NULL,
  title TEXT NOT NULL,
  station_key TEXT NOT NULL,
  PRIMARY KEY (keyword_id, title)
);
CREATE TABLE IF NOT EXISTS key_station_reservations (
  reservation_id INTEGER PRIMARY KEY,
  keyword_ids TEXT NOT NULL,
  title_key TEXT NOT NULL,
  week_key TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS reservations (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  source          TEXT    NOT NULL,
  station_id      TEXT    NOT NULL,
  station_name    TEXT    NOT NULL DEFAULT '',
  area_id         TEXT    NOT NULL DEFAULT '',
  program_id      TEXT    NOT NULL DEFAULT '',
  title           TEXT    NOT NULL,
  ft              TEXT    NOT NULL DEFAULT '',
  to_time         TEXT    NOT NULL DEFAULT '',
  url             TEXT    NOT NULL DEFAULT '',
  matched_keyword TEXT    NOT NULL,
  matched_field   TEXT    NOT NULL DEFAULT '',
  params          TEXT    NOT NULL DEFAULT '{}',
  status          TEXT    NOT NULL DEFAULT 'pending',
  created_at      TEXT    NOT NULL DEFAULT (datetime('now')),
  UNIQUE (source, station_id, ft, title)
);
CREATE TABLE IF NOT EXISTS recorded_programs (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  source       TEXT    NOT NULL,
  program_key  TEXT    NOT NULL,
  station_id   TEXT    NOT NULL DEFAULT '',
  title        TEXT    NOT NULL DEFAULT '',
  file_path    TEXT    NOT NULL DEFAULT '',
  recorded_at  TEXT    NOT NULL DEFAULT (datetime('now')),
  UNIQUE (source, program_key)
);
CREATE TABLE IF NOT EXISTS settings (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS podcasts (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  url        TEXT    NOT NULL UNIQUE,
  name       TEXT    NOT NULL DEFAULT '',
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TEXT    NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS download_queue (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  kind       TEXT    NOT NULL,
  label      TEXT    NOT NULL DEFAULT '',
  payload    TEXT    NOT NULL DEFAULT '{}',
  status     TEXT    NOT NULL DEFAULT 'pending',
  done       INTEGER NOT NULL DEFAULT 0,
  total      INTEGER NOT NULL DEFAULT 0,
  message    TEXT    NOT NULL DEFAULT '',
  created_at TEXT    NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT    NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_download_queue_status ON download_queue(status);
CREATE TABLE IF NOT EXISTS programs (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  source          TEXT    NOT NULL,
  station_id      TEXT    NOT NULL,
  station_name    TEXT    NOT NULL DEFAULT '',
  area_id         TEXT    NOT NULL DEFAULT '',
  program_id      TEXT    NOT NULL DEFAULT '',
  ft              TEXT    NOT NULL DEFAULT '',
  to_time         TEXT    NOT NULL DEFAULT '',
  duration_sec    INTEGER NOT NULL DEFAULT 0,
  title           TEXT    NOT NULL DEFAULT '',
  performers_text TEXT    NOT NULL DEFAULT '',
  description     TEXT    NOT NULL DEFAULT '',
  info            TEXT    NOT NULL DEFAULT '',
  performers      TEXT    NOT NULL DEFAULT '[]',
  url             TEXT    NOT NULL DEFAULT '',
  fetched_at      TEXT    NOT NULL DEFAULT (datetime('now')),
  UNIQUE (source, station_id, ft, area_id)
);
CREATE INDEX IF NOT EXISTS idx_programs_ft ON programs(ft);
`

/** UI 未設定時の既定 NHK 聴取エリア（既定値は nhk-areas.ts の 1 か所で定義する） */
const DEFAULT_NHK_AREAS = [DEFAULT_NHK_AREA_CODE]
const NHK_AREAS_KEY = 'nhk_areas'

export function openDb(path: string = DEFAULT_DB_PATH): DB {
  const dir = dirname(path)
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true })
  const db = new Database(path)
  db.pragma('journal_mode = WAL')
  // ワーカー（DLキュー）と HTTP ハンドラが同時に書き込むため、ロック時は即 SQLITE_BUSY にせず待つ。
  db.pragma('busy_timeout = 5000')
  db.exec(SCHEMA)
  migrate(db)
  // 初回のみ既定エリア(130)を投入。ユーザーが UI で消した結果の空配列は尊重する（再投入しない）。
  db.prepare('INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)').run(
    NHK_AREAS_KEY,
    JSON.stringify(DEFAULT_NHK_AREAS),
  )
  return db
}

/**
 * UI（一覧画面）でドラッグ&ドロップ並べ替えができる「登録リスト」のテーブル。
 * SQL にテーブル名を文字列で埋めるため、ここに列挙した名前だけを受け付ける（外部入力をそのまま埋めない）。
 */
const SORTABLE_TABLES = ['keywords', 'podcasts'] as const
export type SortableTable = (typeof SORTABLE_TABLES)[number]

/**
 * 並べ替え順を保存する。ids は画面に表示されている順の行 id（先頭が一番上）。
 * 1 件でも欠けた・余分な id が来ても壊れないよう、実在する id だけを順に 1,2,3… で振り直す
 * （一覧に無い行の sort_order は据え置き＝一覧の下に残る）。
 */
export function setRowOrder(db: DB, table: SortableTable, ids: readonly number[]): void {
  if (!SORTABLE_TABLES.includes(table)) throw new Error(`並べ替えできないテーブルです: ${table}`)
  const stmt = db.prepare(`UPDATE ${table} SET sort_order = ? WHERE id = ?`)
  const run = db.transaction((list: readonly number[]) => {
    let order = 0
    for (const id of list) {
      if (!Number.isInteger(id)) continue
      order += 1
      stmt.run(order, id)
    }
  })
  run(ids)
}

/**
 * programs の UNIQUE に area_id を加える（地域ごとに違う番組が、同じ局・時刻で上書きされないように）。
 * SQLite は UNIQUE を変更できないためテーブルを作り直す。既に新しい定義なら何もしない（冪等）。
 */
function migrateProgramsUniqueWithArea(db: DB): void {
  const row = db.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'programs'").get() as
    { sql: string } | undefined
  if (!row || row.sql.includes('UNIQUE (source, station_id, ft, area_id)')) return
  db.exec('BEGIN')
  try {
    db.exec(`
      CREATE TABLE programs_new (
        id              INTEGER PRIMARY KEY AUTOINCREMENT,
        source          TEXT    NOT NULL,
        station_id      TEXT    NOT NULL,
        station_name    TEXT    NOT NULL DEFAULT '',
        area_id         TEXT    NOT NULL DEFAULT '',
        program_id      TEXT    NOT NULL DEFAULT '',
        ft              TEXT    NOT NULL DEFAULT '',
        to_time         TEXT    NOT NULL DEFAULT '',
        duration_sec    INTEGER NOT NULL DEFAULT 0,
        title           TEXT    NOT NULL DEFAULT '',
        performers_text TEXT    NOT NULL DEFAULT '',
        description     TEXT    NOT NULL DEFAULT '',
        info            TEXT    NOT NULL DEFAULT '',
        performers      TEXT    NOT NULL DEFAULT '[]',
        url             TEXT    NOT NULL DEFAULT '',
        fetched_at      TEXT    NOT NULL DEFAULT (datetime('now')),
        UNIQUE (source, station_id, ft, area_id)
      );
      INSERT INTO programs_new
        (id, source, station_id, station_name, area_id, program_id, ft, to_time, duration_sec, title,
         performers_text, description, info, performers, url, fetched_at)
      SELECT id, source, station_id, station_name, area_id, program_id, ft, to_time, duration_sec, title,
         performers_text, description, info, performers, url, fetched_at FROM programs;
      DROP TABLE programs;
      ALTER TABLE programs_new RENAME TO programs;
      CREATE INDEX IF NOT EXISTS idx_programs_ft ON programs(ft);
    `)
    db.exec('COMMIT')
  } catch (error) {
    db.exec('ROLLBACK')
    throw error
  }
}

/** 既存 DB のスキーマを現行に合わせる（冪等）。新規 DB は SCHEMA が最初から現行の形なので何もしない。 */
function migrate(db: DB): void {
  migrateProgramsUniqueWithArea(db)
  migrateKeywordsSortOrder(db)
  migrateNhkToRadiko(db)
  addHiddenColumn(db, 'reservations')
  addHiddenColumn(db, 'recorded_programs')
  addRecordedDetailColumns(db)
  addRecordedKeywordColumn(db)
  fillPodcastNames(db)
  addVerifiedColumn(db)
  addFailedAtColumn(db)
  addClaimedAtColumn(db)
  db.exec('CREATE TABLE IF NOT EXISTS station_failures (station_id TEXT PRIMARY KEY, failed_at INTEGER NOT NULL)')
  db.exec('CREATE TABLE IF NOT EXISTS station_fetches (station_id TEXT PRIMARY KEY, fetched_at INTEGER NOT NULL)')
  // covered_at: 30 日プランの過去分が途切れずにそろっていると確認できた日時。
  db.exec('CREATE TABLE IF NOT EXISTS station_history (station_id TEXT PRIMARY KEY, covered_at INTEGER NOT NULL)')
  db.exec(`CREATE TABLE IF NOT EXISTS guide_checks (
    station_id TEXT NOT NULL,
    date       TEXT NOT NULL,
    checked_at INTEGER NOT NULL,
    PRIMARY KEY (station_id, date)
  )`)
}

function addFailedAtColumn(db: DB): void {
  const columns = db.prepare('PRAGMA table_info(reservations)').all() as { name: string }[]
  if (!columns.some((c) => c.name === 'failed_at'))
    db.exec('ALTER TABLE reservations ADD COLUMN failed_at INTEGER NOT NULL DEFAULT 0')
  if (!columns.some((c) => c.name === 'failed_reason'))
    db.exec("ALTER TABLE reservations ADD COLUMN failed_reason TEXT NOT NULL DEFAULT ''")
  if (!columns.some((c) => c.name === 'canceled_from'))
    db.exec("ALTER TABLE reservations ADD COLUMN canceled_from TEXT NOT NULL DEFAULT ''")
  if (!columns.some((c) => c.name === 'progress'))
    db.exec('ALTER TABLE reservations ADD COLUMN progress INTEGER NOT NULL DEFAULT 0')
}

function addClaimedAtColumn(db: DB): void {
  const columns = db.prepare('PRAGMA table_info(reservations)').all() as { name: string }[]
  if (!columns.some((c) => c.name === 'claimed_at'))
    db.exec('ALTER TABLE reservations ADD COLUMN claimed_at INTEGER NOT NULL DEFAULT 0')
}

/** 保存後に番組表と照合したかの印。導入前に保存した予約は照合しない。 */
function addVerifiedColumn(db: DB): void {
  const columns = db.prepare('PRAGMA table_info(reservations)').all() as { name: string }[]
  if (columns.some((c) => c.name === 'verified')) return
  db.exec('ALTER TABLE reservations ADD COLUMN verified INTEGER NOT NULL DEFAULT 0')
  db.exec("UPDATE reservations SET verified = 1 WHERE status = 'recorded'")
}

/**
 * 表示名を記録していなかったポッドキャストの録音に、登録時の表示名を入れる。
 * どの登録の回かはダウンロードキューの記録から引き、同じフィードの他の回にも使う。
 */
export function fillPodcastNames(db: DB): void {
  const missing = "source = 'podcast' AND station_name = ''"
  if (!db.prepare(`SELECT 1 FROM recorded_programs WHERE ${missing}`).get()) return
  const jobs = db.prepare("SELECT payload FROM download_queue WHERE kind = 'podcast'").all() as { payload: string }[]
  const feedOf = db.prepare("SELECT station_id FROM recorded_programs WHERE source = 'podcast' AND program_key = ?")
  const fill = db.prepare(`UPDATE recorded_programs SET station_name = ? WHERE ${missing} AND station_id = ?`)
  for (const { payload } of jobs) {
    let job: { podcastId?: unknown; guids?: unknown }
    try {
      job = JSON.parse(payload) as typeof job
    } catch {
      continue
    }
    const name = getPodcast(db, Number(job.podcastId))?.name
    if (!name || !Array.isArray(job.guids)) continue
    for (const guid of job.guids) {
      const row = feedOf.get(String(guid)) as { station_id: string } | undefined
      if (row) fill.run(name, row.station_id)
    }
  }
}

/** 録音履歴に、予約のもとになったキーワードを持たせる（手動予約は空）。 */
function addRecordedKeywordColumn(db: DB): void {
  const columns = db.prepare('PRAGMA table_info(recorded_programs)').all() as { name: string }[]
  if (columns.some((c) => c.name === 'keyword')) return
  db.exec("ALTER TABLE recorded_programs ADD COLUMN keyword TEXT NOT NULL DEFAULT ''")
  const fill = db.prepare(
    `UPDATE recorded_programs SET keyword = @keyword
     WHERE source = @source AND (program_key = @key OR program_key LIKE @key || '|live%')`,
  )
  const rows = db.prepare("SELECT * FROM reservations WHERE matched_field != 'manual'").all() as ReservationRow[]
  for (const r of rows) fill.run({ source: r.source, key: reservationRecordKey(r), keyword: r.matched_keyword })
}

/** 録音履歴に放送日時・放送局名・出演者を持たせる。以前の録音は予約と番組表から分かる分を埋める。 */
function addRecordedDetailColumns(db: DB): void {
  const columns = db.prepare('PRAGMA table_info(recorded_programs)').all() as { name: string }[]
  if (columns.some((c) => c.name === 'broadcast_at')) return
  for (const name of ['broadcast_at', 'station_name', 'performers']) {
    db.exec(`ALTER TABLE recorded_programs ADD COLUMN ${name} TEXT NOT NULL DEFAULT ''`)
  }
  const fill = db.prepare(
    `UPDATE recorded_programs SET broadcast_at = @ft, station_name = @stationName, performers = @performers
     WHERE source = @source AND (program_key = @key OR program_key LIKE @key || '|live%')`,
  )
  for (const r of db.prepare("SELECT * FROM reservations WHERE source != 'podcast'").all() as ReservationRow[]) {
    fill.run({
      source: r.source,
      key: reservationRecordKey(r),
      ft: r.ft,
      stationName: r.station_name,
      performers: performersOf(db, r.source, r.station_id, r.ft),
    })
  }
}

function performersOf(db: DB, source: string, stationId: string, ft: string): string {
  const row = db
    .prepare('SELECT performers_text FROM programs WHERE source = ? AND station_id = ? AND ft = ?')
    .get(source, stationId, ft) as { performers_text: string } | undefined
  return row?.performers_text ?? ''
}

/** 一覧から消した印。行は残すので、同じ番組が再予約・再保存されることはない。 */
function addHiddenColumn(db: DB, table: 'reservations' | 'recorded_programs'): void {
  const columns = db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[]
  if (columns.some((c) => c.name === 'hidden')) return
  db.exec(`ALTER TABLE ${table} ADD COLUMN hidden INTEGER NOT NULL DEFAULT 0`)
}

/** NHK の聴取エリアコード → radiko の NHK AM の局ID。 */
const RADIKO_NHK_AM: Record<string, string> = {
  '010': 'JOIK',
  '040': 'JOHK',
  '130': 'JOAK',
  '230': 'JOCK',
  '270': 'JOBK',
  '340': 'JOFK',
  '380': 'JOZK',
  '400': 'JOLK',
}

/**
 * NHK の番組表は radiko から取る。以前の NHK の API で取った番組表は照合に使わないよう消し、
 * キーワードの対象局 r1（AM）・r3（FM）を radiko の局IDに置き換える。置き換える局があるときだけ行う。
 */
function migrateNhkToRadiko(db: DB): void {
  if (getEpgStatus(db, 'nhk')) {
    db.prepare("DELETE FROM programs WHERE source = 'nhk'").run()
    db.prepare('DELETE FROM settings WHERE key = ?').run(`${EPG_STATUS_PREFIX}nhk`)
  }
  const saved = getSetting(db, NHK_AREAS_KEY)
  const area = saved?.match(/\d{3}/)?.[0] ?? DEFAULT_NHK_AREA_CODE
  const ids: Record<string, string> = { r1: RADIKO_NHK_AM[area] ?? 'JOAK', r3: 'JOAK-FM' }
  const update = db.prepare('UPDATE keywords SET stations = ? WHERE id = ?')
  const rows = db.prepare('SELECT id, stations FROM keywords').all() as { id: number; stations: string }[]
  for (const row of rows) {
    const stations = parseStringArray(row.stations)
    if (!stations.some((id) => id in ids)) continue
    update.run(JSON.stringify([...new Set(stations.map((id) => ids[id] ?? id))]), row.id)
  }
}

/** 既存の keywords に優先度の列を足す。値は 0 のままなので、並べ替えるまでは登録順（id 順）。 */
function migrateKeywordsSortOrder(db: DB): void {
  const columns = db.prepare('PRAGMA table_info(keywords)').all() as { name: string }[]
  if (columns.some((c) => c.name === 'sort_order')) return
  db.exec('ALTER TABLE keywords ADD COLUMN sort_order INTEGER NOT NULL DEFAULT 0')
}

/** JSON 文字列を string[] に安全に読む（壊れた値・非配列は空配列）。 */
function parseStringArray(raw: string): string[] {
  try {
    const parsed = JSON.parse(raw) as unknown
    return Array.isArray(parsed) ? parsed.filter((s): s is string => typeof s === 'string') : []
  } catch {
    return []
  }
}

interface KeywordRow {
  id: number
  keyword: string
  enabled: number
  stations: string
  prefer_key_station: number
  days: string
  start_time: string
  end_time: string
  created_at: string
}

/** JSON 文字列を「0〜6 の整数配列」に安全に読む（曜日）。壊れた値・範囲外は除く。 */
function parseDays(raw: string): number[] {
  try {
    const parsed = JSON.parse(raw) as unknown
    if (!Array.isArray(parsed)) return []
    return [...new Set(parsed.filter((n): n is number => Number.isInteger(n) && n >= 0 && n <= 6))]
  } catch {
    return []
  }
}

function toKeyword(row: KeywordRow): Keyword {
  return {
    id: row.id,
    keyword: row.keyword,
    enabled: row.enabled === 1,
    stations: parseStringArray(row.stations),
    preferKeyStation: row.prefer_key_station === 1,
    days: parseDays(row.days),
    startTime: row.start_time,
    endTime: row.end_time,
    createdAt: row.created_at,
  }
}

const KEYWORD_COLS = 'id, keyword, enabled, stations, prefer_key_station, days, start_time, end_time, created_at'

/** 優先度順（画面の上が高い）。複数一致した番組の予約は先頭のキーワードに紐づく。 */
export function listKeywords(db: DB): Keyword[] {
  const rows = db.prepare(`SELECT ${KEYWORD_COLS} FROM keywords ORDER BY sort_order, id`).all() as KeywordRow[]
  return rows.map(toKeyword)
}

export function listEnabledKeywords(db: DB): Keyword[] {
  return listKeywords(db).filter((k) => k.enabled)
}

export function addKeyword(db: DB, keyword: string, options: { preferKeyStation?: boolean } = {}): Keyword {
  const value = keyword.trim()
  if (!value) throw new Error('キーワードが空です')
  // 同じ語が既に登録されている場合、その既存設定は変更しない。
  // 新しいキーワードは一覧の末尾（優先度が最も低い）に足す。
  db.prepare(
    `INSERT INTO keywords (keyword, prefer_key_station, sort_order)
     VALUES (?, ?, (SELECT COALESCE(MAX(sort_order), 0) + 1 FROM keywords))
     ON CONFLICT(keyword) DO NOTHING`,
  ).run(value, options.preferKeyStation ? 1 : 0)
  const row = db.prepare(`SELECT ${KEYWORD_COLS} FROM keywords WHERE keyword = ?`).get(value) as KeywordRow
  return toKeyword(row)
}

/**
 * キーワードの対象放送局（station_id の集合）を設定する。空配列＝全監視局が対象。
 * trim・空除去・重複除去して保存する。
 */
export function setKeywordStations(db: DB, id: number, stations: readonly string[]): void {
  const cleaned = [...new Set(stations.map((s) => s.trim()).filter((s) => s.length > 0))]
  db.prepare('UPDATE keywords SET stations = ? WHERE id = ?').run(JSON.stringify(cleaned), id)
}

/**
 * キーワードの曜日・時刻範囲フィルタを設定する。
 * days は 0〜6 の整数（重複・範囲外を除去。空配列＝全曜日）。start/end は "HH:MM" 形式のみ受理（それ以外は空＝境界なし）。
 */
export function setKeywordSchedule(
  db: DB,
  id: number,
  schedule: { days: readonly number[]; startTime: string; endTime: string },
): void {
  const days = [...new Set(schedule.days.filter((n) => Number.isInteger(n) && n >= 0 && n <= 6))].sort((a, b) => a - b)
  const hhmm = (t: string): string => (/^\d{2}:\d{2}$/.test(t.trim()) ? t.trim() : '')
  db.prepare('UPDATE keywords SET days = ?, start_time = ?, end_time = ? WHERE id = ?').run(
    JSON.stringify(days),
    hhmm(schedule.startTime),
    hhmm(schedule.endTime),
    id,
  )
}

export function updateKeyword(
  db: DB,
  id: number,
  patch: { keyword?: string; enabled?: boolean; preferKeyStation?: boolean },
): void {
  if (patch.preferKeyStation !== undefined) {
    db.prepare('UPDATE keywords SET prefer_key_station = ? WHERE id = ?').run(patch.preferKeyStation ? 1 : 0, id)
  }
  if (patch.keyword !== undefined) {
    const value = patch.keyword.trim()
    if (!value) throw new Error('キーワードが空です')
    db.prepare('UPDATE keywords SET keyword = ? WHERE id = ?').run(value, id)
  }
  if (patch.enabled !== undefined) {
    db.prepare('UPDATE keywords SET enabled = ? WHERE id = ?').run(patch.enabled ? 1 : 0, id)
  }
}

export function deleteKeyword(db: DB, id: number): void {
  db.transaction(() => {
    db.prepare('DELETE FROM keyword_program_stations WHERE keyword_id = ?').run(id)
    db.prepare('DELETE FROM keywords WHERE id = ?').run(id)
  })()
}

export function getKeywordProgramStations(db: DB, keywordId: number): ProgramStationChoice[] {
  return db
    .prepare('SELECT title, station_key AS stationKey FROM keyword_program_stations WHERE keyword_id = ?')
    .all(keywordId) as ProgramStationChoice[]
}

/** 優先局を保持する。地方局から関東局への昇格は選択ロジック側でのみ行う。 */
export function rememberKeywordProgramStations(
  db: DB,
  keywordId: number,
  choices: readonly ProgramStationChoice[],
): void {
  const insert = db.prepare(
    `INSERT INTO keyword_program_stations (keyword_id, title, station_key) VALUES (?, ?, ?)
     ON CONFLICT(keyword_id, title) DO UPDATE SET station_key = excluded.station_key`,
  )
  for (const choice of choices) insert.run(keywordId, choice.title, choice.stationKey)
}

/** 局カタログから得た関東局を再起動後も使えるよう保存する。 */
export function setKeyStationIds(db: DB, ids: readonly string[]): void {
  if (ids.length > 0) setSetting(db, 'key_station_ids', JSON.stringify([...new Set(ids)]))
}

export function getKeyStationIds(db: DB): string[] {
  return [...new Set([...DEFAULT_KEY_STATION_IDS, ...parseStringArray(getSetting(db, 'key_station_ids') ?? '[]')])]
}

/**
 * 重複録音防止キーの共通規則（programKey / reservationRecordKey が唯一これを使う。規則が2箇所に分裂しないよう集約）。
 * - radiko / NHK: 局ID:開始時刻（同一局・同一開始で一意）
 * - podcast: エピソード GUID を最優先（フィードによって pubDate が揺れても安定）。無ければ enclosure URL、
 *   それも無ければ 局ID:開始時刻にフォールバック。
 */
function dedupeKey(source: string, id: string, url: string, stationId: string, ft: string): string {
  if (source === 'podcast') return id || url || `${stationId}:${ft}`
  return `${stationId}:${ft}`
}

/** Program（EPG 取得時）から重複防止キーを求める。 */
export function programKey(program: Program): string {
  return dedupeKey(program.source, program.programId, program.url ?? '', program.stationId, program.ft)
}

/** 予約行（録音/DL 時）から重複防止キーを求める。programKey と同一規則（dedupeKey 経由）。 */
export function reservationRecordKey(res: {
  source: string
  program_id: string
  url: string
  station_id: string
  ft: string
}): string {
  return dedupeKey(res.source, res.program_id, res.url, res.station_id, res.ft)
}

export function isRecorded(db: DB, source: Source, key: string): boolean {
  return (
    db.prepare('SELECT 1 FROM recorded_programs WHERE source = ? AND program_key = ?').get(source, key) !== undefined
  )
}

/** 録音履歴に残っている録音か。画面の「録音済」と、予約を録音するかの判定に使う（履歴を削除した分は含まない）。 */
export function isInHistory(db: DB, source: Source, key: string): boolean {
  return getRecordedFile(db, source, key) !== null
}

export function markRecorded(
  db: DB,
  params: {
    source: Source
    key: string
    stationId: string
    title: string
    filePath: string
    /** 放送の開始（YYYYMMDDHHMMSS）と局名。放送番組の録音で指定する。 */
    broadcastAt?: string
    stationName?: string
    /** キーワード予約の録音なら、そのキーワード。 */
    keyword?: string
    /** 出演者。省略時は番組表から引く。 */
    performers?: string
  },
): void {
  const broadcastAt = params.broadcastAt ?? ''
  db.prepare(
    `INSERT INTO recorded_programs
       (source, program_key, station_id, title, file_path, broadcast_at, station_name, performers, keyword)
     VALUES (@source, @key, @stationId, @title, @filePath, @broadcastAt, @stationName, @performers, @keyword)
     ON CONFLICT(source, program_key) DO UPDATE SET
       hidden = 0, station_id = excluded.station_id, title = excluded.title, file_path = excluded.file_path,
       broadcast_at = excluded.broadcast_at, station_name = excluded.station_name,
       performers = excluded.performers, keyword = excluded.keyword, recorded_at = datetime('now')
       WHERE recorded_programs.hidden = 1`,
  ).run({
    ...params,
    broadcastAt,
    stationName: params.stationName ?? '',
    performers:
      params.performers ?? (broadcastAt ? performersOf(db, params.source, params.stationId, broadcastAt) : ''),
    keyword: params.keyword ?? '',
  })
}

export interface ReservationInput {
  source: Source
  stationId: string
  stationName: string
  /** radiko の area_id（どのエリアの局か。録音の引数には使わない → types.ts の Program.areaId 参照）。NHK では空文字。 */
  areaId: string
  programId: string
  title: string
  ft: string
  toTime: string
  /** podcast の enclosure(音声直リンク)URL。radiko/NHK では番組ページ等または空文字。 */
  url: string
  matchedKeyword: string
  matchedField: string
}

/**
 * 予約を登録する。UNIQUE(source, station_id, ft, title) により重複は無視。新規登録なら true。
 * 既知の限界: 既存行の url 等は更新しない（予約はマッチ時点のスナップショット）。podcast で「初回フェッチ時は
 * enclosure 未提供→後日同一エピソードに enclosure 追加」という稀なフィードでは、その回のエピソードは
 * 取得対象にならない（新規エピソードからは有効）。area_free 後付けが新規予約からのみ効くのと同じ割り切り。
 */
export function upsertReservation(db: DB, r: ReservationInput): boolean {
  const info = db
    .prepare(
      `INSERT INTO reservations
       (source, station_id, station_name, area_id, program_id, title, ft, to_time, url, matched_keyword, matched_field)
     VALUES
       (@source, @stationId, @stationName, @areaId, @programId, @title, @ft, @toTime, @url, @matchedKeyword, @matchedField)
     ON CONFLICT(source, station_id, ft, title) DO NOTHING`,
    )
    .run(r)
  return info.changes > 0
}

/**
 * 未録音の予約に紐づくキーワードを、現在の照合結果（優先度順の先頭）に合わせる。保存先フォルダに使う。
 * 手動予約と、録音中・録音済み・キャンセル済みの予約は変えない。
 */
/**
 * 番組表で番組名や開始時刻が変わっても、同じ回を別の予約にしない（取り消した回は取り消したまま）。
 * 同じ局の同じ開始時刻、または同じ日の同じ番組 ID の予約を、今の番組の内容に合わせる。
 * 番組 ID は (1)(2) に分けた番組で共通になるため、番組 ID で合わせるのは、予約の開始時刻にその番組が無くなり、
 * かつ番組名が同じか、予約の番組名が番組表から消えた（改題した）ときだけにする。
 */
export function followReservation(db: DB, r: ReservationInput): void {
  const key = { source: r.source, stationId: r.stationId, ft: r.ft, title: r.title }
  const exists = db
    .prepare(
      `SELECT 1 FROM reservations
       WHERE source = @source AND station_id = @stationId AND ft = @ft AND title = @title`,
    )
    .get(key)
  if (exists) return
  const sameBroadcast = `p.source = v.source AND p.station_id = v.station_id AND p.program_id = v.program_id
    AND substr(p.ft, 1, 8) = substr(v.ft, 1, 8)`
  db.prepare(
    `UPDATE OR IGNORE reservations SET title = @title, ft = @ft, to_time = @toTime, program_id = @programId
     WHERE id = (
       SELECT id FROM reservations v
       WHERE source = @source AND station_id = @stationId AND status IN ('canceled', 'pending', 'failed')
         AND (ft = @ft OR (
           @programId != '' AND program_id = @programId AND substr(ft, 1, 8) = substr(@ft, 1, 8)
           AND NOT EXISTS (SELECT 1 FROM programs p WHERE ${sameBroadcast} AND p.ft = v.ft)
           AND (title = @title OR NOT EXISTS (SELECT 1 FROM programs p WHERE ${sameBroadcast} AND p.title = v.title))
         ))
       ORDER BY ft = @ft DESC, title = @title DESC
       LIMIT 1
     )`,
  ).run({ ...key, toTime: r.toTime, programId: r.programId })
}

/** 取り消した予約を、番組を指定して予約中に戻す。 */
export function reviveReservation(db: DB, r: Pick<ReservationInput, 'source' | 'stationId' | 'ft' | 'title'>): void {
  db.prepare(
    `UPDATE reservations SET status = 'pending', hidden = 0
     WHERE source = @source AND station_id = @stationId AND ft = @ft AND title = @title AND status = 'canceled'`,
  ).run({ source: r.source, stationId: r.stationId, ft: r.ft, title: r.title })
}

export function retagReservationKeyword(
  db: DB,
  r: Pick<ReservationInput, 'source' | 'stationId' | 'ft' | 'title' | 'matchedKeyword' | 'matchedField'>,
): void {
  db.prepare(
    `UPDATE reservations SET matched_keyword = @matchedKeyword, matched_field = @matchedField
     WHERE source = @source AND station_id = @stationId AND ft = @ft AND title = @title
       AND status IN ('pending','failed') AND matched_field != 'manual'`,
  ).run(r)
}

export interface ReservationRow {
  /** 最後に録音・保存に失敗した日時（ミリ秒） */
  failed_at?: number
  /** 録音に失敗した理由（画面に出す文言）。 */
  failed_reason?: string
  claimed_at?: number
  /** 放送後の録音の進み具合（%）。 */
  progress?: number
  /** 録音履歴の画面でキャンセルしたときの状態。空は予約の画面などでのキャンセル。 */
  canceled_from?: '' | 'recording' | 'waiting'
  /** 保存後に番組表と照合済みなら 1 */
  verified?: number
  /** 一覧から消した予約は 1 */
  hidden?: number
  id: number
  source: string
  station_id: string
  station_name: string
  area_id: string
  program_id: string
  title: string
  ft: string
  to_time: string
  url: string
  matched_keyword: string
  matched_field: string
  /** 予約の付随設定(JSON文字列)。既定 '{}'。 */
  params: string
  status: string
  created_at: string
}

export function listReservations(db: DB): ReservationRow[] {
  return db.prepare('SELECT * FROM reservations ORDER BY ft DESC, id DESC').all() as ReservationRow[]
}

export interface ReservationStation {
  stationId: string
  stationName: string
  source: string
}

/** これまで予約に現れた実在の放送局（source/station_id/station_name の distinct）。キーワード別放送局選択の候補に使う。 */
export function listReservationStations(db: DB): ReservationStation[] {
  const rows = db
    .prepare(
      "SELECT DISTINCT station_id, station_name, source FROM reservations WHERE station_id != '' ORDER BY source, station_id",
    )
    .all() as { station_id: string; station_name: string; source: string }[]
  return rows.map((r) => ({ stationId: r.station_id, stationName: r.station_name, source: r.source }))
}

// 'recording' は録音実行中の一時状態。スケジュール起動(record-one)とバッチのポーリングが
// 同じ予約を二重に録音しないための排他ロックに使う（claimReservation で原子的に確保）。
// 'canceled' はユーザーが手動でキャンセルした状態（意図しないキーワード予約の除外など）。pending に復元できる。
export type ReservationStatus = 'pending' | 'recording' | 'recorded' | 'failed' | 'skipped' | 'canceled'

/** 予約の録音ステータスを更新する（録音パイプラインが recording/recorded/failed/skipped に遷移させる）。 */
export function updateReservationStatus(
  db: DB,
  id: number,
  status: ReservationStatus,
  now: Date = new Date(),
  reason = '',
): void {
  db.prepare('UPDATE reservations SET status = ? WHERE id = ?').run(status, id)
  // 失敗した日時は、次の再試行の時期の判定に使う。
  if (status === 'failed')
    db.prepare('UPDATE reservations SET failed_at = ?, failed_reason = ? WHERE id = ?').run(now.getTime(), reason, id)
}

/**
 * 予約を録音のために原子的に確保する（pending/failed のみ 'recording' に遷移）。確保できたら true。
 * 同一予約に対し record-one（予約時刻起動）とポーリングが同時に走っても、片方だけが録音するようにする。
 */
/** 放送後の録音を同時に動かす数。 */
export const MAX_CONCURRENT_DOWNLOADS = 2
const SLOT_HOLD_MS = 3_600_000

/** キーワードの文言を変えたとき、そのキーワードで登録した予約を新しい文言に引き継ぐ。 */
export function renameReservationKeyword(db: DB, from: string, to: string): void {
  db.prepare(
    `UPDATE reservations SET matched_keyword = ?
     WHERE matched_keyword = ? AND matched_field != 'manual'
       AND status IN ('pending','recording','failed','canceled')`,
  ).run(to, from)
}

export function claimReservation(db: DB, id: number, now: Date = new Date()): boolean {
  // 今の契約プランで聴けない地域の局は、録音しない（予約は残し、プランを戻せば録音する）。
  const target = getReservation(db, id)
  if (target && !stationFilter(db)(target.source, target.station_id)) return false
  const stamp = dateToStamp(now)
  // 放送後の radiko の録音は、同時に動く数を制限する（ライブ録音は待たせない）。
  // 異常終了で 'recording' のまま残った行が枠を塞ぎ続けないよう、確保から一定時間で数えなくする。
  const info = db
    .prepare(
      `UPDATE reservations SET status = 'recording', claimed_at = @at, progress = 0
       WHERE id = @id AND status IN ('pending','failed')
         AND (source != 'radiko' OR to_time > @stamp OR (
           SELECT COUNT(*) FROM reservations
           WHERE status = 'recording' AND source = 'radiko' AND to_time <= @stamp AND claimed_at > @since
         ) < @limit)`,
    )
    .run({ id, stamp, at: now.getTime(), since: now.getTime() - SLOT_HOLD_MS, limit: MAX_CONCURRENT_DOWNLOADS })
  return info.changes > 0
}

/** 予約を1件取得する（record-one が予約ID指定で読むため）。 */
export function getReservation(db: DB, id: number): ReservationRow | null {
  const row = db.prepare('SELECT * FROM reservations WHERE id = ?').get(id) as ReservationRow | undefined
  return row ?? null
}

/** 放送後の録音の進み具合を書く。 */
export function setReservationProgress(db: DB, id: number, percent: number): void {
  db.prepare('UPDATE reservations SET progress = ? WHERE id = ?').run(percent, id)
}

/** 予約をキャンセルする（pending のみ 'canceled' に遷移）。意図しないキーワード予約の除外に使う。成功で true。 */
export function cancelReservation(db: DB, id: number, now: Date = new Date()): boolean {
  // 録音中は、放送中の radiko（ライブ録音）だけ取り消せる。録音のプロセスはこの状態を見て止まる。
  const info = db
    .prepare(
      `UPDATE reservations SET status = 'canceled', hidden = 0, canceled_from = '' WHERE id = ?
       AND (status = 'pending' OR (status = 'recording' AND source = 'radiko' AND to_time > ?))`,
    )
    .run(id, dateToStamp(now))
  return info.changes > 0
}

/**
 * 録音履歴の画面から、radiko の録音中・録音待ちをキャンセルする。放送後の録音も止められる
 * （録音のプロセスはこの状態を見て止まる）。戻すときのために、どちらだったかを残す。
 */
export function cancelFromQueue(db: DB, id: number): boolean {
  const info = db
    .prepare(
      `UPDATE reservations SET hidden = 0,
         canceled_from = CASE status WHEN 'recording' THEN 'recording' ELSE 'waiting' END, status = 'canceled'
       WHERE id = ? AND source = 'radiko' AND status IN ('pending','recording')`,
    )
    .run(id)
  return info.changes > 0
}

/** キャンセル済み予約を予約中(pending)に戻す（canceled のみ）。時刻の妥当性は呼び出し側で判定する。成功で true。 */
export function restoreReservation(db: DB, id: number): boolean {
  const info = db
    .prepare(
      "UPDATE reservations SET status = 'pending', hidden = 0, canceled_from = '' WHERE id = ? AND status = 'canceled'",
    )
    .run(id)
  if (info.changes > 0) db.prepare('DELETE FROM key_station_reservations WHERE reservation_id = ?').run(id)
  return info.changes > 0
}

// ─── 番組表(EPG)の保存 ───────────────────────────────────────────────
// キーワードの有無に関係なく取得した番組表をそのまま保持する。キーワード追加時のマッチ番組プレビューや
// 「この回だけ」検索→単発予約/タイムフリー保存の土台。radiko/NHK のみ想定（podcast は別系統）。

interface ProgramRow {
  source: string
  station_id: string
  station_name: string
  area_id: string
  program_id: string
  ft: string
  to_time: string
  duration_sec: number
  title: string
  performers_text: string
  description: string
  info: string
  performers: string
  url: string
}

function toProgram(row: ProgramRow): Program {
  return {
    source: row.source as Source,
    stationId: row.station_id,
    stationName: row.station_name,
    areaId: row.area_id,
    programId: row.program_id,
    ft: row.ft,
    to: row.to_time,
    durationSec: row.duration_sec,
    title: row.title,
    performersText: row.performers_text,
    description: row.description,
    info: row.info,
    performers: parseStringArray(row.performers),
    url: row.url || undefined,
  }
}

const PROGRAM_COLS =
  'source, station_id, station_name, area_id, program_id, ft, to_time, duration_sec, title, performers_text, description, info, performers, url'

/**
 * 取得した番組表を保存する。UNIQUE(source, station_id, ft, area_id) 衝突時は最新メタに上書き更新する。
 * 同じ局・同じ時刻で地域（area_id）だけが違う古い行は消してから入れる（地域の付け方が変わっても重複させない。
 * radiko はエリアフリー設定などで area_id の有無が変わり、NHK は聴取エリアを 1 つだけ持つ）。
 * radiko/NHK のみ想定。1 回の EPG 取得ぶんをトランザクションで一括 upsert し、処理件数を返す。
 */
export function upsertPrograms(db: DB, programs: readonly Program[]): number {
  const removeOtherArea = db.prepare(
    'DELETE FROM programs WHERE source = @source AND station_id = @stationId AND ft = @ft AND area_id <> @areaId',
  )
  const stmt = db.prepare(
    `INSERT INTO programs
       (source, station_id, station_name, area_id, program_id, ft, to_time, duration_sec, title, performers_text, description, info, performers, url, fetched_at)
     VALUES
       (@source, @stationId, @stationName, @areaId, @programId, @ft, @toTime, @durationSec, @title, @performersText, @description, @info, @performers, @url, datetime('now'))
     ON CONFLICT(source, station_id, ft, area_id) DO UPDATE SET
       station_name    = excluded.station_name,
       area_id         = excluded.area_id,
       program_id      = excluded.program_id,
       to_time         = excluded.to_time,
       duration_sec    = excluded.duration_sec,
       title           = excluded.title,
       performers_text = excluded.performers_text,
       description     = excluded.description,
       info            = excluded.info,
       performers      = excluded.performers,
       url             = excluded.url,
       fetched_at      = datetime('now')`,
  )
  const run = db.transaction((rows: readonly Program[]) => {
    for (const p of rows) {
      removeOtherArea.run({ source: p.source, stationId: p.stationId, ft: p.ft, areaId: p.areaId })
      stmt.run({
        source: p.source,
        stationId: p.stationId,
        stationName: p.stationName,
        areaId: p.areaId,
        programId: p.programId,
        ft: p.ft,
        toTime: p.to,
        durationSec: p.durationSec,
        title: p.title,
        performersText: p.performersText,
        description: p.description,
        info: p.info,
        performers: JSON.stringify(p.performers ?? []),
        url: p.url ?? '',
      })
    }
    return rows.length
  })
  return run(programs)
}

/** 保存済みの番組表を返す（既定は開始時刻 ft 昇順）。source で絞り込み可。 */
export function listPrograms(db: DB, opts: { source?: Source } = {}): Program[] {
  const where = opts.source ? 'WHERE source = ?' : ''
  const sql = `SELECT ${PROGRAM_COLS} FROM programs ${where} ORDER BY ft ASC, station_id ASC`
  const rows = (opts.source ? db.prepare(sql).all(opts.source) : db.prepare(sql).all()) as ProgramRow[]
  return rows.map(toProgram)
}

/**
 * 単一番組を自然キー(source, station_id, ft)で取得する。
 * UI から単発予約を作る際にクライアント値を信用せず DB の実データから引き直すため。
 */
export function getProgramByKey(
  db: DB,
  source: Source,
  stationId: string,
  ft: string,
  areaId?: string,
): Program | null {
  // areaId を渡すと地域も一致させる（同じ局・時刻でも地域ごとに別の番組があるため）。省略時は地域を問わない。
  const row =
    areaId === undefined
      ? (db
          .prepare(`SELECT ${PROGRAM_COLS} FROM programs WHERE source = ? AND station_id = ? AND ft = ?`)
          .get(source, stationId, ft) as ProgramRow | undefined)
      : (db
          .prepare(
            `SELECT ${PROGRAM_COLS} FROM programs WHERE source = ? AND station_id = ? AND ft = ? AND area_id = ?`,
          )
          .get(source, stationId, ft, areaId) as ProgramRow | undefined)
  return row ? toProgram(row) : null
}

/** 開始時刻 ft が cutoff(YYYYMMDDHHMMSS)より古い番組を削除する（タイムフリー窓を過ぎた回の掃除）。削除件数を返す。 */
export function prunePrograms(db: DB, cutoffFt: string): number {
  return db.prepare('DELETE FROM programs WHERE ft < ?').run(cutoffFt).changes
}

export interface RecordedRow {
  id: number
  source: string
  program_key: string
  station_id: string
  title: string
  file_path: string
  recorded_at: string
  broadcast_at: string
  station_name: string
  performers: string
  keyword: string
}

/** キャンセルした予約を、一覧から消す。 */
export function hideCanceledReservations(db: DB): number {
  return db.prepare("UPDATE reservations SET hidden = 1 WHERE status = 'canceled' AND hidden = 0").run().changes
}

export function getRecordedPath(db: DB, id: number): string {
  const row = db.prepare('SELECT file_path FROM recorded_programs WHERE id = ?').get(id) as
    { file_path: string } | undefined
  return row?.file_path ?? ''
}

/** 録音履歴の画面でキャンセルした予約を、一覧から消す。 */
export function hideCanceledRecordings(db: DB): number {
  return db
    .prepare("UPDATE reservations SET hidden = 1 WHERE status = 'canceled' AND canceled_from <> '' AND hidden = 0")
    .run().changes
}

/** 録音に失敗した予約を、一覧から消す。 */
export function hideFailedReservations(db: DB): number {
  return db.prepare("UPDATE reservations SET hidden = 1 WHERE status = 'failed' AND hidden = 0").run().changes
}

/** 消した予約を、もう一度一覧に出す。 */
export function showReservation(db: DB, id: number): void {
  db.prepare('UPDATE reservations SET hidden = 0 WHERE id = ?').run(id)
}

/** 局の過去分の番組表がそろっていた日時（ミリ秒）。そろえていなければ 0。 */
export function getHistoryCoveredAt(db: DB, stationId: string): number {
  const row = db.prepare('SELECT covered_at FROM station_history WHERE station_id = ?').get(stationId) as
    { covered_at: number } | undefined
  return row?.covered_at ?? 0
}

export function recordHistoryCovered(db: DB, stationId: string, now: Date): void {
  db.prepare(
    `INSERT INTO station_history (station_id, covered_at) VALUES (?, ?)
     ON CONFLICT(station_id) DO UPDATE SET covered_at = excluded.covered_at`,
  ).run(stationId, now.getTime())
}

/** 過去分を消したあとは、次に必要になったら取り直す。 */
export function clearHistoryCoverage(db: DB): void {
  db.prepare('DELETE FROM station_history').run()
}

/** 局の 1 週間分の番組表を最後に取得した日時（ミリ秒）。未取得は 0。 */
export function getStationFetchedAt(db: DB, stationId: string): number {
  const row = db.prepare('SELECT fetched_at FROM station_fetches WHERE station_id = ?').get(stationId) as
    { fetched_at: number } | undefined
  return row?.fetched_at ?? 0
}

export function recordStationFetch(db: DB, stationId: string, now: Date): void {
  db.prepare('DELETE FROM station_failures WHERE station_id = ?').run(stationId)
  db.prepare(
    `INSERT INTO station_fetches (station_id, fetched_at) VALUES (?, ?)
     ON CONFLICT(station_id) DO UPDATE SET fetched_at = excluded.fetched_at`,
  ).run(stationId, now.getTime())
}

export function markFailedAt(db: DB, id: number, now: Date): void {
  db.prepare('UPDATE reservations SET failed_at = ? WHERE id = ?').run(now.getTime(), id)
}

/** 番組表の取得に失敗した日時（ミリ秒）。失敗していなければ 0。 */
export function getStationFailedAt(db: DB, stationId: string): number {
  const row = db.prepare('SELECT failed_at FROM station_failures WHERE station_id = ?').get(stationId) as
    { failed_at: number } | undefined
  return row?.failed_at ?? 0
}

export function recordStationFailure(db: DB, stationId: string, now: Date): void {
  db.prepare(
    `INSERT INTO station_failures (station_id, failed_at) VALUES (?, ?)
     ON CONFLICT(station_id) DO UPDATE SET failed_at = excluded.failed_at`,
  ).run(stationId, now.getTime())
}

export function markVerified(db: DB, id: number): void {
  db.prepare('UPDATE reservations SET verified = 1 WHERE id = ?').run(id)
}

/** 予約の放送時刻を、番組表の今の時刻に合わせる。同じ時刻の予約が別にあれば変えない。 */
export function updateReservationTimes(db: DB, id: number, ft: string, toTime: string): void {
  db.prepare('UPDATE OR IGNORE reservations SET ft = ?, to_time = ? WHERE id = ?').run(ft, toTime, id)
}

export function hideRecordedHistory(db: DB): number {
  return db.prepare('UPDATE recorded_programs SET hidden = 1 WHERE hidden = 0').run().changes
}

export function listRecordedPrograms(db: DB): RecordedRow[] {
  return db
    .prepare('SELECT * FROM recorded_programs WHERE hidden = 0 ORDER BY recorded_at DESC, id DESC')
    .all() as RecordedRow[]
}

/** 指定ソースの録音/DL 済みキー集合（UI で「DL 済み」を素早く判定するため）。 */
export function listRecordedKeys(db: DB, source: Source): Set<string> {
  const rows = db.prepare('SELECT program_key FROM recorded_programs WHERE source = ? AND hidden = 0').all(source) as {
    program_key: string
  }[]
  return new Set(rows.map((r) => r.program_key))
}

/**
 * 指定ソースの「DL済みキー→保存先パス」対応表。UI で「DL済だが実ファイルが消えている」回を
 * 検出し、再DL可能にするために使う（存在チェックは呼び出し側で fs を見る）。
 */
export function listRecordedFiles(db: DB, source: Source): Map<string, string> {
  const rows = db
    .prepare('SELECT program_key, file_path FROM recorded_programs WHERE source = ? AND hidden = 0')
    .all(source) as {
    program_key: string
    file_path: string
  }[]
  return new Map(rows.map((r) => [r.program_key, r.file_path]))
}

/** 指定キーの録音/DL 済み保存先パスを返す（未記録なら null）。 */
export function getRecordedFile(db: DB, source: Source, key: string): string | null {
  const row = db
    .prepare('SELECT file_path FROM recorded_programs WHERE source = ? AND program_key = ? AND hidden = 0')
    .get(source, key) as { file_path: string } | undefined
  return row ? row.file_path : null
}

/** 録音/DL 済み記録を1件削除する（再DL 時に古い保存先パスを差し替えるため）。 */
export function deleteRecorded(db: DB, source: Source, key: string): void {
  db.prepare('DELETE FROM recorded_programs WHERE source = ? AND program_key = ?').run(source, key)
}

// ─── ポッドキャスト購読（UI で登録/削除する番組一覧）───────────────────
// キーワードと同じ「UI が DB に書く」流れ。radiko/NHK と違い照合はせず、UI で番組→エピソードを選んで手動 DL する。

export interface PodcastRow {
  id: number
  url: string
  name: string
  created_at: string
}

/** 表示順は UI で並べ替えた sort_order 順（同値なら登録順）。 */
export function listPodcasts(db: DB): PodcastRow[] {
  return db.prepare('SELECT id, url, name, created_at FROM podcasts ORDER BY sort_order, id').all() as PodcastRow[]
}

export function getPodcast(db: DB, id: number): PodcastRow | null {
  const row = db.prepare('SELECT id, url, name, created_at FROM podcasts WHERE id = ?').get(id) as
    PodcastRow | undefined
  return row ?? null
}

/** 登録する。url は必須・UNIQUE（重複は無視して既存を返す）。name は任意（未指定なら空）。並びは末尾。 */
export function addPodcast(db: DB, url: string, name = ''): PodcastRow {
  const u = url.trim()
  if (!u) throw new Error('URL が空です')
  db.prepare(
    `INSERT INTO podcasts (url, name, sort_order)
     VALUES (?, ?, (SELECT COALESCE(MAX(sort_order), 0) + 1 FROM podcasts))
     ON CONFLICT(url) DO NOTHING`,
  ).run(u, name.trim())
  return db.prepare('SELECT id, url, name, created_at FROM podcasts WHERE url = ?').get(u) as PodcastRow
}

/** 登録内容を変える。別の番組が同じ URL を使っているときは変えずに false。 */
export function updatePodcast(db: DB, id: number, url: string, name: string): boolean {
  const u = url.trim()
  if (!u) return false
  if (db.prepare('SELECT 1 FROM podcasts WHERE url = ? AND id <> ?').get(u, id)) return false
  return db.prepare('UPDATE podcasts SET url = ?, name = ? WHERE id = ?').run(u, name.trim(), id).changes > 0
}

export function deletePodcast(db: DB, id: number): void {
  db.prepare('DELETE FROM podcasts WHERE id = ?').run(id)
}

// ─── 設定（key-value）───────────────────────────────────────────────
// UI から編集し、バッチが読む運用設定。キーワードと同じ「UI が DB に書く→バッチが DB を読む」流れ。

export function getSetting(db: DB, key: string): string | null {
  const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(key) as { value: string } | undefined
  return row ? row.value : null
}

export function setSetting(db: DB, key: string, value: string): void {
  db.prepare(
    'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
  ).run(key, value)
}

// ─── 番組表(EPG)取得ステータス ─────────────────────────────────────
// バッチが radiko/NHK の番組表取得後に「最終取得日時・成功/失敗・件数」を記録し、UI が表示する。
// キーワード予約が回っているか（番組表がちゃんと取れているか）を可視化するため。

export interface EpgStatus {
  /** 最終取得の実施日時（ISO8601） */
  at: string
  /** その取得が成功したか（局/エリア単位の失敗が1つでもあれば false） */
  ok: boolean
  /** 取得できた番組数 */
  programs: number
  /** 失敗時の要約（成功時は空） */
  error: string
}

const EPG_STATUS_PREFIX = 'epg_status_'

export function recordEpgFetch(
  db: DB,
  source: string,
  result: { ok: boolean; programs: number; error?: string },
): void {
  const value: EpgStatus = {
    at: new Date().toISOString(),
    ok: result.ok,
    programs: result.programs,
    error: result.error ?? '',
  }
  setSetting(db, `${EPG_STATUS_PREFIX}${source}`, JSON.stringify(value))
}

export function getEpgStatus(db: DB, source: string): EpgStatus | null {
  const raw = getSetting(db, `${EPG_STATUS_PREFIX}${source}`)
  if (!raw) return null
  try {
    const p = JSON.parse(raw) as Partial<EpgStatus>
    return {
      at: String(p.at ?? ''),
      ok: p.ok === true,
      programs: Number(p.programs ?? 0),
      error: String(p.error ?? ''),
    }
  } catch {
    return null
  }
}

/** NHK 監視エリアコード一覧（例: ['130']）。未設定・壊れた値なら空配列。 */
export function getNhkAreas(db: DB): string[] {
  const raw = getSetting(db, NHK_AREAS_KEY)
  if (!raw) return []
  try {
    const parsed = JSON.parse(raw) as unknown
    return Array.isArray(parsed) ? parsed.filter((a): a is string => typeof a === 'string') : []
  } catch {
    return []
  }
}

const RADIKO_PLAN_KEY = 'radiko_plan'

/** 設定画面で選んだ radiko の契約プラン。未設定は null。 */
export function getSavedRadikoPlan(db: DB): string | null {
  return getSetting(db, RADIKO_PLAN_KEY) ?? null
}

export function setSavedRadikoPlan(db: DB, plan: RadikoPlan): void {
  setSetting(db, RADIKO_PLAN_KEY, plan)
}

const OUTPUT_DIR_KEY = 'output_dir'

/** 保存先の下に作る種類別サブフォルダ名（DL/録音の種類ごとに分けて保存する）。 */
export const OUTPUT_SUBDIRS = {
  radiko: 'radiko',
  nhk: 'NHKラジオ',
  nhkOndemand: 'らじる聴き逃し',
  podcast: 'ポッドキャスト',
} as const

/**
 * 録音/DL の保存先。UI（設定画面）で設定した値を優先し、未設定なら fallback（config.yaml の output_dir）を返す。
 * NHK エリア・radiko 監視局と同じ「UI(DB)優先・config フォールバック」方式。全 DL/録音経路がこれ経由で解決する。
 * subdir を渡すと「保存先/種類サブフォルダ」を返す（種類ごとに分けて保存するため。フォルダは各保存処理が自動作成）。
 */
export function getOutputDir(db: DB, fallback: string, subdir?: string): string {
  const base = (getSetting(db, OUTPUT_DIR_KEY) ?? '').trim() || fallback
  return subdir ? join(base, subdir) : base
}

/** 保存先を設定する（空文字は未設定＝config.yaml フォールバックに戻す）。 */
export function setOutputDir(db: DB, dir: string): void {
  setSetting(db, OUTPUT_DIR_KEY, dir.trim())
}

// ─── ダウンロードキュー（サーバ側の永続キュー）──────────────────────
// 手動 DL（らじる聴き逃し/ポッドキャスト）は、ブラウザではなく
// この DB キュー＋別プロセスの処理（queue-worker.ts）で処理する。ページ遷移・タブを閉じる・
// サーバ再起動でも消えず、running で中断された項目は次回ワーカー起動時に pending へ戻して再開する。

export interface DownloadQueueRow {
  id: number
  kind: DownloadKind
  label: string
  /** 実行入力（JSON 文字列。各 kind の実行関数が形を検証する） */
  payload: string
  status: DownloadStatus
  done: number
  total: number
  message: string
  created_at: string
  updated_at: string
}

const QUEUE_COLS = 'id, kind, label, payload, status, done, total, message, created_at, updated_at'

/** payload(JSON) の上限。ポッドキャスト全話選択（数百 guid）でも収まり、暴走データは弾く。 */
const QUEUE_PAYLOAD_MAX_BYTES = 512 * 1024

/** キューに 1 件追加する。戻り値は挿入した行の id。payload が過大なら例外。 */
export function enqueueDownload(db: DB, kind: DownloadKind, label: string, payload: unknown): number {
  const json = JSON.stringify(payload ?? {})
  if (json.length > QUEUE_PAYLOAD_MAX_BYTES) {
    throw new Error(
      `一度に選べる数を超えています（${Math.ceil(json.length / 1024)}KB > 512KB）。分けて選んでください。`,
    )
  }
  const info = db
    .prepare('INSERT INTO download_queue (kind, label, payload) VALUES (?, ?, ?)')
    .run(kind, label.slice(0, 200), json)
  return Number(info.lastInsertRowid)
}

/**
 * 次の pending を原子的に running へ遷移して取得する（ワーカー専用）。無ければ null。
 * UPDATE...RETURNING により、複数プロセスが同じ DB を見ても同一項目を二重に拾わない。
 */
export function claimNextDownload(db: DB): DownloadQueueRow | null {
  const row = db
    .prepare(
      `UPDATE download_queue
       SET status = 'running', message = '', updated_at = datetime('now')
       WHERE id = (SELECT id FROM download_queue WHERE status = 'pending' ORDER BY id LIMIT 1)
       RETURNING ${QUEUE_COLS}`,
    )
    .get() as DownloadQueueRow | undefined
  return row ?? null
}

/** 実行中項目の進捗を書き込む（ワーカーが節度をもって呼ぶ。UI は一覧ポーリングで読む）。 */
export function updateDownloadProgress(db: DB, id: number, done: number, total: number): void {
  db.prepare("UPDATE download_queue SET done = ?, total = ?, updated_at = datetime('now') WHERE id = ?").run(
    Math.floor(done),
    Math.floor(total),
    id,
  )
}

/** 実行結果を確定する（done=完了メッセージ / error=失敗理由）。 */
export function finishDownload(db: DB, id: number, status: 'done' | 'error' | 'canceled', message: string): void {
  db.prepare("UPDATE download_queue SET status = ?, message = ?, updated_at = datetime('now') WHERE id = ?").run(
    status,
    message.slice(0, 500),
    id,
  )
}

/**
 * 前回サーバが実行中に落ちた項目（running のまま残った行）を pending に戻す。
 * ワーカー起動時に 1 回呼ぶ＝クラッシュ/強制終了からの自動再開。戻した件数を返す。
 */
export function resetInterruptedDownloads(db: DB): number {
  // キャンセルを頼んだまま中断した項目は、再開せずにキャンセルにする。
  db.prepare(
    `UPDATE download_queue SET status = 'canceled', message = 'running', updated_at = datetime('now')
     WHERE status = 'running' AND message = 'cancel'`,
  ).run()
  return db
    .prepare(
      `UPDATE download_queue
       SET status = 'pending', done = 0, total = 0,
           message = '前回の実行が中断されたため再開待ち', updated_at = datetime('now')
       WHERE status = 'running'`,
    )
    .run().changes
}

/** キュー一覧（未処理 → 実行中 → 完了/失敗の順ではなく、追加順のまま返す。表示側で分類する）。 */
/** 待機中・実行中の項目（重複追加の判定に使う）。 */
export function listActiveDownloads(db: DB): { kind: DownloadKind; payload: unknown }[] {
  const rows = db.prepare("SELECT kind, payload FROM download_queue WHERE status IN ('pending','running')").all() as {
    kind: DownloadKind
    payload: string
  }[]
  return rows.map((r) => {
    try {
      return { kind: r.kind, payload: JSON.parse(r.payload) as unknown }
    } catch {
      return { kind: r.kind, payload: {} }
    }
  })
}

export function listDownloadQueue(db: DB, limit = 300): DownloadQueueRow[] {
  return db
    .prepare(`SELECT ${QUEUE_COLS} FROM download_queue ORDER BY id DESC LIMIT ?`)
    .all(limit) as DownloadQueueRow[]
}

/** 実行中の項目のキャンセルを、録音しているプロセスに頼む。対象が実行中でなければ 0。 */
export function requestCancelDownload(db: DB, id: number): number {
  return db.prepare(`UPDATE download_queue SET message = 'cancel' WHERE id = ? AND status = 'running'`).run(id).changes
}

export function isCancelRequested(db: DB, id: number): boolean {
  return !!db.prepare(`SELECT 1 FROM download_queue WHERE id = ? AND message = 'cancel'`).get(id)
}

/** 待機中か実行中の項目があるか。 */
export function hasUnfinishedDownloads(db: DB): boolean {
  return !!db.prepare(`SELECT 1 FROM download_queue WHERE status IN ('pending','running') LIMIT 1`).get()
}

/** 失敗した項目を再試行（error → pending）。対象が無ければ 0。 */
export function retryDownload(db: DB, id: number): number {
  return db
    .prepare(
      `UPDATE download_queue SET status = 'pending', done = 0, total = 0, message = '', updated_at = datetime('now')
       WHERE id = ? AND status = 'error'`,
    )
    .run(id).changes
}

/** 失敗した項目をすべて再試行する。戻した件数を返す。 */
export function retryAllFailedDownloads(db: DB): number {
  return db
    .prepare(
      `UPDATE download_queue SET status = 'pending', done = 0, total = 0, message = '', updated_at = datetime('now')
       WHERE status = 'error'`,
    )
    .run().changes
}

/** 待機中の項目を取り消す（pending のみ削除。running の中断はワーカー経由の abort で行う）。 */
export function cancelPendingDownload(db: DB, id: number): number {
  return db
    .prepare(
      `UPDATE download_queue SET status = 'canceled', message = 'pending', updated_at = datetime('now')
       WHERE id = ? AND status = 'pending'`,
    )
    .run(id).changes
}

/** キャンセルした項目を、順番待ちに戻す。 */
export function restoreDownload(db: DB, id: number): number {
  return db
    .prepare(
      `UPDATE download_queue SET status = 'pending', done = 0, total = 0, message = '', updated_at = datetime('now')
       WHERE id = ? AND status = 'canceled'`,
    )
    .run(id).changes
}

/** キャンセルした項目を消す。削除件数を返す。 */
export function clearCanceledDownloads(db: DB): number {
  return db.prepare(`DELETE FROM download_queue WHERE status = 'canceled'`).run().changes
}

/** 失敗の項目だけ消す。削除件数を返す。 */
export function clearFailedDownloads(db: DB): number {
  return db.prepare(`DELETE FROM download_queue WHERE status = 'error'`).run().changes
}

/** 完了（グリーン）のログだけ消し、失敗・待機・実行中は残す。 */
export function clearCompletedDownloads(db: DB): number {
  return db.prepare(`DELETE FROM download_queue WHERE status = 'done'`).run().changes
}
