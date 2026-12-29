import { cachedAreaStations, cachedHomeAreaId } from '@/lib/radiko-cache'
import { loadSecrets } from '@/lib/config'
import { getSavedRadikoPlan, type DB } from '@/lib/db'
import { effectiveRadikoPlan, planHasAreaFree, savablePastDays, type RadikoPlan } from '@/lib/radiko-plan'

export function currentRadikoPlan(db: DB): RadikoPlan {
  let hasAccount = false
  try {
    const { mail, password } = loadSecrets().radiko
    hasAccount = mail !== '' && password !== ''
  } catch {
    hasAccount = false
  }
  return effectiveRadikoPlan(getSavedRadikoPlan(db), hasAccount)
}

/** 局を保存できる過去の日数（null は保存できない）。地域が判定できないときは地域内とみなす。 */
export async function savableDaysFor(plan: RadikoPlan, stationId: string): Promise<{ days: number | null }> {
  if (planHasAreaFree(plan)) return { days: savablePastDays(plan, false) }
  const home = await cachedHomeAreaId()
  const inHomeArea = home === null || (await cachedAreaStations(home)).some((s) => s.id === stationId)
  return { days: savablePastDays(plan, inHomeArea) }
}
