import { fetchAreaStations, fetchDatePrograms, fetchHomeAreaId } from '../epg/radiko'

// 画面を開くたびに radiko へ通信しないよう、サーバプロセス内で取得結果を一定時間覚えておく。
// 失敗と空の結果は覚えない。

const STATION_TTL_MS = 24 * 3_600_000
const PROGRAM_TTL_MS = 10 * 60_000

const cache = new Map<string, { at: number; value: Promise<unknown> }>()

export function cached<T>(key: string, ttlMs: number, load: () => Promise<T>, now: number = Date.now()): Promise<T> {
  const hit = cache.get(key)
  if (hit && now - hit.at < ttlMs) return hit.value as Promise<T>
  const entry = { at: now, value: load() }
  cache.set(key, entry)
  const forget = (): void => {
    if (cache.get(key) === entry) cache.delete(key)
  }
  entry.value.then((value) => {
    if (value === null || (Array.isArray(value) && value.length === 0)) forget()
  }, forget)
  return entry.value
}

export const cachedHomeAreaId = () => cached('home', STATION_TTL_MS, fetchHomeAreaId)

export const cachedAreaStations = (areaId: string) =>
  cached(`stations:${areaId}`, STATION_TTL_MS, () => fetchAreaStations(areaId))

export const cachedDatePrograms = (stationId: string, date: string, areaId: string) =>
  cached(`programs:${stationId}:${date}:${areaId}`, PROGRAM_TTL_MS, () => fetchDatePrograms(stationId, date, areaId))
