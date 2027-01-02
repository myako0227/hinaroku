/** radiko の契約プラン。聴ける地域と、タイムフリーで遡れる日数が変わる。 */
export const RADIKO_PLANS = [
  { id: 'free', label: '無料（お住まいの地域・7日）', areaFree: false, days: 7 },
  { id: 'areafree', label: 'エリアフリープラン（全国・7日）', areaFree: true, days: 7 },
  { id: 'timefree30', label: 'タイムフリー30（お住まいの地域・30日）', areaFree: false, days: 30 },
  { id: 'double', label: 'ダブルプラン（全国・30日）', areaFree: true, days: 30 },
] as const

export type RadikoPlan = (typeof RADIKO_PLANS)[number]['id']

export function isRadikoPlan(value: string): value is RadikoPlan {
  return RADIKO_PLANS.some((p) => p.id === value)
}

function find(plan: RadikoPlan) {
  return RADIKO_PLANS.find((p) => p.id === plan) ?? RADIKO_PLANS[0]
}

/**
 * 実際に使えるプラン。有料プランはログインが要るので、ログイン情報がなければ無料扱い。
 * プラン未設定でログイン情報があれば、エリアフリーとみなす。
 */
export function effectiveRadikoPlan(saved: string | null, hasAccount: boolean): RadikoPlan {
  if (!hasAccount) return 'free'
  return saved && isRadikoPlan(saved) ? saved : 'areafree'
}

export function planHasAreaFree(plan: RadikoPlan): boolean {
  return find(plan).areaFree
}

/** タイムフリーで遡れる日数。 */
export function planPastDays(plan: RadikoPlan): number {
  return find(plan).days
}

/** その局を保存できる過去の日数。null はこのプランでは保存できない（地域外）。 */
export function savablePastDays(plan: RadikoPlan, inHomeArea: boolean): number | null {
  const { areaFree, days } = find(plan)
  return inHomeArea || areaFree ? days : null
}

/**
 * ログイン結果に合わせたプラン。応答で分かるのはエリアフリーの有無だけなので、
 * 30 日（タイムフリー30）を選んでいた場合はそのまま残す。
 */
export function planForLogin(saved: string | null, areaFree: boolean): RadikoPlan {
  const month = saved === 'timefree30' || saved === 'double'
  if (areaFree) return month ? 'double' : 'areafree'
  return month ? 'timefree30' : 'free'
}
