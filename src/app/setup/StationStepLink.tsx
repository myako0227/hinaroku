'use client'

import Link from 'next/link'
import { useRouter } from 'next/navigation'
import type { MouseEvent, ReactNode } from 'react'

/** 放送局の手順へのリンク。選んだ局と、入力欄に今ある語を URL に載せて、戻ってきても消えないようにする。 */
export function StationStepLink({
  stations,
  className = 'btn btn-ghost',
  children = '戻る',
}: {
  stations: readonly string[]
  className?: string
  children?: ReactNode
}) {
  const href = `/setup?step=station${stations.map((s) => `&station=${encodeURIComponent(s)}`).join('')}`
  const router = useRouter()

  const keepKeyword = (e: MouseEvent<HTMLAnchorElement>): void => {
    const input = document.querySelector<HTMLInputElement>('#setup-keyword')
    if (!input) return
    e.preventDefault()
    const url = new URL(href, window.location.origin)
    const typed = input.value.trim()
    if (typed) url.searchParams.set('q', typed)
    router.push(`${url.pathname}${url.search}`)
  }

  return (
    <Link href={href} onClick={keepKeyword} className={className}>
      {children}
    </Link>
  )
}
