import { defineConfig, globalIgnores } from 'eslint/config'
import nextVitals from 'eslint-config-next/core-web-vitals'
import nextTs from 'eslint-config-next/typescript'

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    '.next/**',
    '.runtime/**',
    'out/**',
    'build/**',
    'next-env.d.ts',
    // next.config.ts の NEXT_DIST_DIR で別ディレクトリへ検証ビルドしたときの出力。
    // 除外しないと `npm run lint` がビルド成果物を舐めて数千件の指摘を出し、品質ゲートとして機能しなくなる。
    '.next-*/**',
  ]),
])

export default eslintConfig
