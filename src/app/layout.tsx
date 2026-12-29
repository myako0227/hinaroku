import type { Metadata } from 'next'
import { Barlow_Semi_Condensed, Zen_Kaku_Gothic_New } from 'next/font/google'
import './globals.css'
import { Nav } from './_nav/Nav'

const zen = Zen_Kaku_Gothic_New({
  variable: '--font-zen',
  weight: ['400', '500', '700'],
  subsets: ['latin'],
  preload: false,
})

const barlow = Barlow_Semi_Condensed({
  variable: '--font-barlow',
  weight: ['500', '600'],
  subsets: ['latin'],
})

export const metadata: Metadata = {
  title: 'ひな録',
  description: 'radiko/NHK 番組をキャスト名で監視・自動録音するローカルツール',
}

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode
}>) {
  return (
    <html lang="ja" className={`${zen.variable} ${barlow.variable} h-full antialiased`}>
      <body className="flex min-h-full flex-col md:flex-row">
        <Nav />
        <div className="min-w-0 flex-1 pb-28 md:pb-0">{children}</div>
      </body>
    </html>
  )
}
