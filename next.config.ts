import type { NextConfig } from 'next'

const nextConfig: NextConfig = {
  reactCompiler: true,
  // better-sqlite3 は Node ネイティブモジュール。サーバでのみ使い、バンドル対象から外す。
  serverExternalPackages: ['better-sqlite3'],
  // ビルド出力先。既定は .next。稼働中の `npm start`（.next 使用）を止めずに検証ビルドしたい時は
  // `NEXT_DIST_DIR=.next-verify next build` のように別ディレクトリへ出力できる。
  distDir: process.env.NEXT_DIST_DIR || '.next',
  // 別のサイトに画面を埋め込まれて、気づかないうちに操作させられるのを防ぐ。
  async headers() {
    return [
      {
        source: '/:path*',
        headers: [
          { key: 'X-Frame-Options', value: 'DENY' },
          { key: 'Content-Security-Policy', value: "frame-ancestors 'none'" },
        ],
      },
    ]
  },
}

export default nextConfig
