// Next.js サーバ起動時に 1 回呼ばれるフック（next dev / next start）。ダウンロードキューの
// 常駐ワーカーをここで起動する＝サーバを立ち上げるだけで、前回中断分の再開とキュー処理が始まる。
// register は全ランタイムで呼ばれるため、Node 専用コード（better-sqlite3 等）は
// NEXT_RUNTIME ガードの中で動的 import する（Next docs の推奨パターン）。
export async function register(): Promise<void> {
  // ビルド（ページデータ収集）では走らせない。サーバとして起動した時だけ。
  if (process.env.NEXT_RUNTIME === 'nodejs' && process.env.NEXT_PHASE !== 'phase-production-build') {
    // 平文で残っている radiko のパスワードがあれば暗号化して書き直す。
    const { sealPlainPassword } = await import('./lib/config')
    sealPlainPassword()

    // 今のプランで聴ける局を確認する（通信するので待たない）。
    const { syncStationLimit } = await import('./lib/listenable')
    const { getDb } = await import('./lib/server-db')
    void syncStationLimit(getDb())

    // 初めての起動では、初期のキーワードとポッドキャストを登録して、番組表の取得と予約まで行う（待たない）。
    const { seedDefaultRegistrations } = await import('./lib/default-registrations')
    if (seedDefaultRegistrations(getDb())) {
      const { updateReservations } = await import('./lib/update-reservations')
      void updateReservations(getDb())
    }

    // 初めて使うときに、保存先の初期値（このアプリの recordings）を作っておく。
    try {
      const { loadConfig } = await import('./lib/config')
      const { ensureDefaultOutputDir } = await import('./lib/output-dir')
      ensureDefaultOutputDir(getDb(), loadConfig().output_dir)
    } catch (error) {
      console.error('[hinaroku] 保存先フォルダを作れません:', error instanceof Error ? error.message : String(error))
    }

    try {
      const { ensureDownloadWorker } = await import('./lib/download-worker')
      ensureDownloadWorker()
    } catch (error) {
      // ここで黙って失敗するとキューが「永遠に待機のまま」になり原因が追えないため、必ず痕跡を残す。
      // （各キュー API の ensureDownloadWorker が遅延起動のフォールバックになる）
      console.error(
        '[hinaroku] DLキュー ワーカーの起動に失敗しました:',
        error instanceof Error ? error.message : String(error),
      )
    }

    // 定期実行（Windows タスク）を登録する。全利用者で同じ間隔にする。
    // 登録には数秒かかるため待たない（失敗しても UI は動き、次の起動で再び試す）。
    try {
      const { ensureBatchTask } = await import('./lib/batch-task')
      ensureBatchTask().catch((error: unknown) => {
        console.error(
          '[hinaroku] 定期実行タスクの登録に失敗しました:',
          error instanceof Error ? error.message : String(error),
        )
      })
    } catch (error) {
      console.error(
        '[hinaroku] 定期実行タスクの初期化に失敗しました:',
        error instanceof Error ? error.message : String(error),
      )
    }
  }
}
