import Link from 'next/link'

const GROUPS = {
  rules: [
    { href: '/rules', label: 'キーワード予約' },
    { href: '/rules/preset', label: 'プリセット' },
  ],
  podcasts: [
    { href: '/podcasts', label: 'ポッドキャスト' },
    { href: '/podcasts/preset', label: 'プリセット' },
  ],
  records: [
    { href: '/reservations', label: '予約' },
    { href: '/queue', label: '録音履歴' },
  ],
} as const

/** 1 つのメニュー項目にまとめた画面どうしを切り替えるタブ。 */
export function SectionTabs({ group, current }: { group: keyof typeof GROUPS; current: string }) {
  return (
    <nav
      aria-label="画面の切り替え"
      className="mb-6 flex gap-1 overflow-x-auto overflow-y-hidden border-b border-line whitespace-nowrap"
    >
      {GROUPS[group].map((t) => (
        <Link
          key={t.href}
          href={t.href}
          aria-current={t.href === current ? 'page' : undefined}
          className={`-mb-px border-b-2 px-3 py-2 text-sm ${t.href === current ? 'border-accent font-bold' : 'border-transparent text-muted hover:text-ink'}`}
        >
          {t.label}
        </Link>
      ))}
    </nav>
  )
}
