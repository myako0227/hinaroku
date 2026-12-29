import { listPrograms, type DB } from './db'
import { matchProgram } from './matcher'
import type { Keyword, MatchField, Program } from './types'

export interface ProgramSearchHit {
  program: Program
  /** 一致したフィールド（title/performersText/performers/description/info） */
  field: MatchField
  /** UI 表示用の抜粋 */
  snippet: string
}

/**
 * 保存済み EPG を、任意のキーワード文字列で照合して当たった番組を返す。
 * キーワード追加前のマッチ番組プレビュー、および「この回だけ」検索の共通土台。
 * 照合は matchProgram を再利用するため、自動録音の判定と完全に同じフィールド・正規化で一致する
 * （キャストに載らないゲスト名を拾うため title/description/info も対象になる＝要件どおり）。
 */
export function searchPrograms(db: DB, query: string, stations: readonly string[] = []): ProgramSearchHit[] {
  const needle = query.trim()
  if (!needle) return []
  // 一時キーワード（stations 空＝全局）。DB には保存しない。
  const adhoc: Keyword = {
    id: 0,
    keyword: needle,
    enabled: true,
    stations: [...stations],
    preferKeyStation: false,
    days: [],
    startTime: '',
    endTime: '',
    createdAt: '',
  }
  const hits: ProgramSearchHit[] = []
  for (const program of listPrograms(db)) {
    const matches = matchProgram(program, [adhoc])
    if (matches.length === 0) continue
    hits.push({ program, field: matches[0].field, snippet: matches[0].snippet })
  }
  return hits
}
