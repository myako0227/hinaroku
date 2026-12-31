import { CredentialFields } from '@/app/_components/CredentialFields'
import { OutputDirInput } from '@/app/_components/OutputDirInput'
import { PendingButton } from '@/app/_components/PendingButton'
import Link from 'next/link'
import {
  saveRadikoCredentialsAction,
  setOutputDirAction,
  setRadikoPlanAction,
  skipAccountAction,
} from '@/app/settings/actions'
import { importInitialPresetsAction } from '@/app/_preset/actions'
import { PresetSelect } from '@/app/_preset/PresetSelect'
import { loadConfig, loadSecrets } from '@/lib/config'
import { getOutputDir, getSavedRadikoPlan } from '@/lib/db'
import { presetOptions } from '@/lib/preset'
import { effectiveRadikoPlan, RADIKO_PLANS } from '@/lib/radiko-plan'
import { getDb } from '@/lib/server-db'

// SQLite を毎リクエスト読むため静的プリレンダリングしない
export const dynamic = 'force-dynamic'

const STEPS = [
  { id: 'output', label: '保存先', title: '録音の保存先' },
  { id: 'account', label: 'radiko 有料会員', title: 'radiko 有料会員の設定' },
  { id: 'preset', label: 'プリセット', title: 'キーワードと番組の登録' },
] as const

const OUTPUT_FORM_ID = 'start-output'

/** 初めて使うときの設定。順に保存して、最後はホームへ戻る。 */
export default async function StartPage({
  searchParams,
}: {
  searchParams: Promise<{ step?: string; radiko?: string; preset?: string }>
}) {
  const params = await searchParams
  const index = Math.max(
    0,
    STEPS.findIndex((s) => s.id === params.step),
  )
  const step = STEPS[index]

  return (
    <main className="w-full max-w-4xl px-5 py-8">
      <div className="grid items-start gap-6 md:grid-cols-[12rem_minmax(0,1fr)]">
        <ol className="flex gap-1 overflow-x-auto whitespace-nowrap md:flex-col">
          {STEPS.map((s, i) => {
            const className = `block w-full rounded-lg px-3 py-3 text-left text-sm ${s.id === step.id ? 'bg-accent font-bold text-white' : 'hover:bg-black/5'}`
            const text = `${i + 1}. ${s.label}`
            return (
              <li key={s.id}>
                {/* 保存先の入力中に次の手順を押しても消えないように、「次へ」と同じく保存してから移る。 */}
                {step.id === 'output' && s.id === 'account' ? (
                  <button type="submit" form={OUTPUT_FORM_ID} className={className}>
                    {text}
                  </button>
                ) : (
                  <Link
                    href={`/start?step=${s.id}`}
                    aria-current={s.id === step.id ? 'step' : undefined}
                    className={className}
                  >
                    {text}
                  </Link>
                )}
              </li>
            )
          })}
        </ol>

        <section className="min-w-0">
          <h1 className="page-title">{step.title}</h1>
          {step.id === 'output' ? <OutputStep /> : null}
          {step.id === 'account' ? <AccountStep result={params.radiko} /> : null}
          {step.id === 'preset' ? <PresetStep failed={params.preset === 'error'} /> : null}
        </section>
      </div>
    </main>
  )
}

function OutputStep() {
  let fallback = ''
  try {
    fallback = loadConfig().output_dir
  } catch {
    fallback = ''
  }
  return (
    <form id={OUTPUT_FORM_ID} action={setOutputDirAction} className="card mt-5 p-5">
      <input type="hidden" name="from" value="initial" />
      <OutputDirInput
        label={<span className="field-label">保存先フォルダ</span>}
        defaultValue={getOutputDir(getDb(), fallback)}
        className="input mt-1 w-full"
      />
      <PendingButton label="次へ" pendingLabel="保存中…" className="btn btn-primary mt-5" />
    </form>
  )
}

function AccountStep({ result }: { result: string | undefined }) {
  let mail = ''
  let hasPassword = false
  try {
    const { radiko } = loadSecrets()
    mail = radiko.mail
    hasPassword = radiko.password !== ''
  } catch {
    mail = ''
  }
  const hasAccount = mail !== '' && hasPassword
  const plan = effectiveRadikoPlan(getSavedRadikoPlan(getDb()), hasAccount)

  return (
    <div className="card mt-5 space-y-4 p-5">
      {result === 'ok' ? <p className="text-sm text-emerald-700">ログインできました。</p> : null}
      {result === 'ng' ? (
        <p className="text-sm text-alert">会員確認ができません。メールアドレスとパスワードを確認してください。</p>
      ) : null}
      {result === 'error' ? (
        <p className="text-sm text-alert">radiko に接続できず確認できませんでした。保存していません。</p>
      ) : null}
      <form action={saveRadikoCredentialsAction} className="space-y-3">
        <input type="hidden" name="from" value="initial" />
        <CredentialFields
          savedMail={mail}
          failed={result === 'ng' || result === 'error'}
          passwordPlaceholder={hasPassword ? '●●●●●●●●' : undefined}
          required
          labelClassName="block"
          textClassName="field-label"
          inputClassName="input mt-1 w-full placeholder:text-ink"
        />
        <div className="flex flex-wrap items-center gap-2">
          <PendingButton
            label="会員確認をする"
            pendingLabel="確認中…"
            className={`btn ${hasAccount ? 'btn-ghost' : 'btn-primary'}`}
          />
          {/* 入力しなくても飛ばせるように、入力の確認はしない。 */}
          {hasAccount ? null : (
            <button type="submit" formAction={skipAccountAction} formNoValidate className="btn btn-ghost">
              スキップ
            </button>
          )}
        </div>
      </form>
      {hasAccount ? (
        <form action={setRadikoPlanAction} className="space-y-3 border-t border-line pt-4">
          <input type="hidden" name="from" value="initial" />
          <label className="block">
            <span className="field-label">契約プラン</span>
            <select key={plan} name="plan" defaultValue={plan} className="input mt-1 block min-h-11">
              {RADIKO_PLANS.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.label}
                </option>
              ))}
            </select>
          </label>
          <PendingButton label="次へ" pendingLabel="保存中…" className="btn btn-primary" />
        </form>
      ) : null}
    </div>
  )
}

function PresetStep({ failed }: { failed: boolean }) {
  return (
    <form action={importInitialPresetsAction} className="card mt-5 space-y-4 p-5">
      {failed ? (
        <p className="text-sm text-alert">プリセットを読み込めませんでした。ファイルを確認してください。</p>
      ) : null}
      <PresetSelect label="キーワード予約" name="rulesPreset" fileName="rulesFile" options={presetOptions('rules')} />
      <PresetSelect
        label="ポッドキャスト"
        name="podcastsPreset"
        fileName="podcastsFile"
        options={presetOptions('podcasts')}
      />
      <PendingButton label="完了" pendingLabel="登録中…" className="btn btn-primary" />
    </form>
  )
}
