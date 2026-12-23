"use client"

import { useState } from "react"
import { Button } from "@/components/Button"
import { Logo } from "@/components/Logo"
import { Field, Problem } from "@/components/account/fields"
import { api, ApiError } from "@/lib/api"
import { useI18n } from "@/lib/i18n"
import { useMe } from "@/lib/me"
import { why } from "@/lib/why"

export function SignInForm({ onDone }: { onDone?: () => void }) {
  const { t } = useI18n()
  const { reload } = useMe()
  const [username, setUsername] = useState("")
  const [password, setPassword] = useState("")
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    setBusy(true)
    setError(null)
    try {
      await api.login(username, password)
      onDone?.()
      await reload()
    } catch (x) {
      const status = x instanceof ApiError ? x.status : 0
      setError(status === 401 ? t("ac_wrong") : status === 429 ? t("ac_too_many") : t("failed", { why: why(x as Error, t) }))
      setBusy(false)
    }
  }
  return (
    <form onSubmit={submit} className="flex flex-col gap-3" aria-label={t("ac_sign_in")}>
      <Field label={t("ac_username")} name="username" autoComplete="username" autoCapitalize="none" spellCheck={false} autoFocus required maxLength={40} value={username} onChange={(e) => setUsername(e.target.value)} />
      <Field label={t("ac_password")} name="password" type="password" autoComplete="current-password" required maxLength={200} value={password} onChange={(e) => setPassword(e.target.value)} />
      <Problem>{error}</Problem>
      <Button type="submit" className="mt-1 w-full" disabled={busy}>
        {t("ac_sign_in")}
      </Button>
    </form>
  )
}

/** The whole page where nothing is shown before signing in. */
export function SignInPage() {
  const { t } = useI18n()
  const { me } = useMe()
  return (
    <main className="grid min-h-dvh place-items-center px-4 pb-24">
      <div className="w-full max-w-[300px]">
        <h1>
          <Logo />
          <span className="sr-only">{t("ac_sign_in")}</span>
        </h1>
        <p className="mb-6 mt-2 text-[13px] leading-5 text-mute">{me?.hub ?? t("nav_desk")}</p>
        {me?.sign_in ? <SignInForm /> : <Problem>{t("ac_none_yet")}</Problem>}
      </div>
    </main>
  )
}
