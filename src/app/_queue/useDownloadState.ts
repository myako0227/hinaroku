'use client'

import { useEffect, useState } from 'react'
import type { DownloadState } from '@/lib/queue-types'

const POLL_MS = 2000

async function fetchState(): Promise<DownloadState | null> {
  try {
    const res = await fetch('/api/queue/status', { cache: 'no-store' })
    return res.ok ? ((await res.json()) as DownloadState) : null
  } catch {
    // 取れない間は、直前の表示のままにする。
    return null
  }
}

/** 録音中・録音済を定期的に読み直す。取得できるまでは null。 */
export function useDownloadState(): { state: DownloadState | null; reload: () => Promise<void> } {
  const [state, setState] = useState<DownloadState | null>(null)

  async function reload(): Promise<void> {
    const next = await fetchState()
    if (next) setState(next)
  }

  useEffect(() => {
    let alive = true
    const load = (): void => {
      void fetchState().then((next) => {
        if (alive && next) setState(next)
      })
    }
    load()
    const timer = setInterval(load, POLL_MS)
    return () => {
      alive = false
      clearInterval(timer)
    }
  }, [])

  return { state, reload }
}
