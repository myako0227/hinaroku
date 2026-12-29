'use client'

import { createContext, useContext, useEffect, useState, type ReactNode } from 'react'
import { reservationStatusesAction } from './actions'

// 検索結果の各行に、予約の状態（予約中・録音中・録音済みなど）を渡す。キーは `source|局|開始|番組名`。
const Context = createContext<Readonly<Record<string, string>>>({})
// 今の契約プランで聴ける radiko の局。null は制限なし。
const Stations = createContext<readonly string[] | null>(null)

export function ReservationStatusProvider({
  statuses,
  stations,
  children,
}: {
  statuses: Readonly<Record<string, string>>
  stations: readonly string[] | null
  children: ReactNode
}) {
  // 「戻る」では前に表示した内容がそのまま出るので、予約の状態だけを読み直す。
  const [latest, setLatest] = useState<Readonly<Record<string, string>>>()
  const [received, setReceived] = useState(statuses)
  if (statuses !== received) {
    setReceived(statuses)
    setLatest(undefined)
  }
  useEffect(() => {
    let active = true
    void reservationStatusesAction().then((next) => {
      if (active) setLatest(next)
    })
    return () => {
      active = false
    }
  }, [])
  return (
    <Stations value={stations}>
      <Context value={latest ?? statuses}>{children}</Context>
    </Stations>
  )
}

export function useAvailableStations(): readonly string[] | null {
  return useContext(Stations)
}

export function useReservationStatuses(): Readonly<Record<string, string>> {
  return useContext(Context)
}
