'use client'

import Link from 'next/link'
import { usePathname } from 'next/navigation'

// paths は、その項目を「現在地」として示す画面。
const LINKS = [
  { href: '/', label: 'ホーム', short: 'ホーム', paths: ['/start'] },
  { href: '/rules', label: 'キーワード予約', short: 'キーワード', paths: ['/rules', '/setup'] },
  { href: '/guide', label: '番組表から探す', short: '番組表', paths: ['/guide'] },
  { href: '/search', label: '番組を探す', short: '検索', paths: ['/search'] },
  { href: '/nhk-ondemand', label: 'らじる聴き逃し', short: '聴き逃し', paths: ['/nhk-ondemand'] },
  { href: '/podcasts', label: 'ポッドキャスト', short: 'ポッドキャスト', paths: ['/podcasts'] },
  { href: '/reservations', label: '予約・録音履歴', short: '予約・録音履歴', paths: ['/reservations', '/queue'] },
  { href: '/settings', label: '設定', short: '設定', paths: ['/settings'] },
]

export function Nav() {
  const pathname = usePathname()

  return (
    <header className="fixed inset-x-0 bottom-0 z-20 bg-rail pb-[env(safe-area-inset-bottom)] text-rail-ink md:sticky md:inset-auto md:top-0 md:h-dvh md:w-52 md:shrink-0">
      <nav aria-label="主要メニュー" className="md:px-3 md:py-6">
        <Link href="/" className="hidden px-3 pb-5 text-lg font-bold md:block">
          ひな録
        </Link>
        <ul className="grid grid-cols-4 md:flex md:flex-col md:gap-1">
          {LINKS.map((l) => {
            const active =
              (l.href === '/' && pathname === '/') ||
              l.paths.some((p) => pathname === p || pathname.startsWith(`${p}/`))
            return (
              <li key={l.href}>
                <Link
                  href={l.href}
                  aria-current={active ? 'page' : undefined}
                  className={`flex min-h-12 items-center justify-center text-[11px] md:min-h-11 md:justify-start md:rounded-lg md:px-3 md:text-sm ${active ? 'bg-surface font-bold' : 'hover:bg-surface/60'}`}
                >
                  <span className="md:hidden">{l.short}</span>
                  <span className="hidden md:inline">{l.label}</span>
                </Link>
              </li>
            )
          })}
        </ul>
      </nav>
    </header>
  )
}
