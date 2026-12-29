// hinaroku のドメイン型（EPG ソース非依存の共通モデル）

// 録音履歴の重複判定に使うソース: 'radiko' / 'nhk'（予約・EPG）、'nhk-ondemand'（らじる聴き逃し）、'podcast'。
export type Source = 'radiko' | 'nhk' | 'podcast' | 'nhk-ondemand'

export interface Station {
  id: string
  name: string
  /** radiko の area_id（例: JP13）。エリアフリー対象判定にも使う */
  areaId: string
  areafree: boolean
  timefree: boolean
}

/** 正規化済みの番組メタデータ。radiko / NHK / podcast を同じ形に落とし込む */
export interface Program {
  source: Source
  stationId: string
  stationName: string
  /**
   * radiko の area_id（例: JP13）。`config.radiko.area_free` で全国局一覧から解決し、番組・予約に記録する
   * （どのエリアの局かを残すための情報。**録音の引数には使わない** — エリアフリー録音は secrets.yaml の
   * プレミアム認証情報の有無で areafree エンドポイントに切り替わる）。
   * NHK / podcast では空文字。
   */
  areaId: string
  /** ソース側の番組ID（radiko prog id / podcast guid 等。無ければ空文字） */
  programId: string
  /** 開始時刻 YYYYMMDDHHMMSS（podcast は公開日時を同形式で格納） */
  ft: string
  /** 終了時刻 YYYYMMDDHHMMSS（podcast は空） */
  to: string
  durationSec: number
  title: string
  /** パーソナリティ・ゲストの記述（radiko pfm / NHK act 等） */
  performersText: string
  /** 概要（radiko desc） */
  description: string
  /** 詳細情報（radiko info。HTML 除去済みプレーンテキスト） */
  info: string
  /** 構造化された出演者名（radiko tag>item>name） */
  performers: string[]
  url?: string
}

/** 監視対象ポッドキャスト（RSS/Atom フィード）。config.yaml の podcasts[] に対応。 */
export interface PodcastFeed {
  /** 安定した識別子（予約の station_id・重複判定のフォールバックに使う）。未指定なら URL から導出。 */
  id: string
  /** UI 表示用の名称。未指定ならフィードの channel/feed タイトルを使う。 */
  name: string
  /** RSS/Atom フィードの URL */
  url: string
}

export interface Keyword {
  id: number
  keyword: string
  enabled: boolean
  /** 対象とする放送局 ID（station_id）の集合。空配列なら全監視局が対象。 */
  stations: string[]
  /** 同名番組は関東局優先で選んだ1局へ固定する。既定は false。 */
  preferKeyStation: boolean
  /** 予約対象の曜日（0=日〜6=土, JS getDay 準拠）。空配列なら全曜日が対象。 */
  days: number[]
  /**
   * 予約対象の時刻範囲 "HH:MM"。番組の開始・終了が両方この範囲 [startTime, endTime] に収まる回だけ予約する。
   * 空文字なら境界なし（startTime 空=00:00 相当 / endTime 空=24:00 相当）。両方空なら時刻フィルタ無し。
   */
  startTime: string
  endTime: string
  createdAt: string
}

/** マッチング対象フィールド。'title' は再現率向上のため追加（キャスト名がタイトルに入る番組が多い） */
export type MatchField = 'title' | 'performersText' | 'performers' | 'description' | 'info'

/** どのキーワードが番組のどのフィールドに一致したか */
export interface KeywordMatch {
  keyword: Keyword
  field: MatchField
  /** UI 表示用の抜粋 */
  snippet: string
}
