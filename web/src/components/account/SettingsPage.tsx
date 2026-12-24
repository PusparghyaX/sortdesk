"use client"

// The hub's name and who may sign in, for a manager. Everyone else only changes their own password here.
import { useCallback, useEffect, useState } from "react"
import { Button } from "@/components/Button"
import { NoAccounts, SignInForm } from "@/components/account/SignIn"
import { field, Field, LEAST_PASSWORD, Problem } from "@/components/account/fields"
import { api, ApiError, type Account, type Role } from "@/lib/api"
import { useI18n } from "@/lib/i18n"
import { useMe } from "@/lib/me"
import { cx, focusRing } from "@/lib/utils"
import { why } from "@/lib/why"

export function SettingsPage() {
  const { t } = useI18n()
  const { me } = useMe()
  const who = me?.user
  return (
    <div className="mx-auto flex w-full max-w-[720px] flex-col gap-9 px-4 pb-12 pt-5 lg:px-7">
      <h1 className="text-[26px] font-semibold leading-9 text-ink">{t("nav_settings")}</h1>
      {!me ? null : !me.anyone ? (
        <div className="max-w-[420px]">
          {me.sign_in ? <NoAccounts /> : <p className="text-[13px] leading-5 text-mute">{t("ac_none_yet")}</p>}
        </div>
      ) : !who ? (
        <div className="max-w-[300px]">
          <SignInForm />
        </div>
      ) : (
        <>
          {who.role === "manager" && <HubName key={me.hub} />}
          {who.role === "manager" && <People mine={who.account_id} />}
          <Password />
        </>
      )}
    </div>
  )
}

function Section({ title, note, children }: { title: string; note?: string; children: React.ReactNode }) {
  return (
    <section>
      <h2 className="text-sm font-medium leading-[22px] text-ink">{title}</h2>
      {note && <p className="text-[13px] leading-5 text-mute">{note}</p>}
      <div className="mt-3">{children}</div>
    </section>
  )
}

/** Runs one change at a time and says how it went. */
function useSaving() {
  const { t } = useI18n()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [done, setDone] = useState(false)
  const save = async (run: () => Promise<unknown>, known: Partial<Record<number, string>> = {}) => {
    setBusy(true)
    setError(null)
    setDone(false)
    try {
      await run()
      setDone(true)
      return true
    } catch (x) {
      setError((x instanceof ApiError && known[x.status]) || t("failed", { why: why(x as Error, t) }))
      return false
    } finally {
      setBusy(false)
    }
  }
  return { busy, error, done, save }
}

const Saved = ({ show }: { show: boolean }) => {
  const { t } = useI18n()
  return (
    <span role="status" className="text-[13px] text-mute">
      {show ? t("ac_saved") : ""}
    </span>
  )
}

function HubName() {
  const { t } = useI18n()
  const { me, reload } = useMe()
  const [name, setName] = useState(me?.hub ?? "")
  const { busy, error, done, save } = useSaving()
  return (
    <Section title={t("ac_hub")} note={t("ac_hub_note")}>
      <form
        className="flex flex-wrap items-center gap-3"
        onSubmit={(e) => {
          e.preventDefault()
          // the page is read again after the word that it is saved has been seen
          void save(() => api.nameHub(name)).then((ok) => ok && setTimeout(() => void reload(), 1500))
        }}
      >
        <input aria-label={t("ac_hub")} className={cx(field, "max-w-[340px]")} maxLength={60} value={name} onChange={(e) => setName(e.target.value)} placeholder={t("ac_hub_hint")} />
        <Button type="submit" variant="secondary" disabled={busy || name.trim() === (me?.hub ?? "")}>
          {t("ac_save")}
        </Button>
        <Saved show={done} />
        <Problem>{error}</Problem>
      </form>
    </Section>
  )
}

const textButton = cx("h-8 rounded-md px-1.5 text-[13px] text-mute hover:bg-hover hover:text-ink disabled:opacity-40 max-lg:h-11", focusRing)

function People({ mine }: { mine: number }) {
  const { t } = useI18n()
  const [people, setPeople] = useState<Account[] | null>(null)
  const [adding, setAdding] = useState(false)
  const [resetting, setResetting] = useState<number | null>(null)
  const [renaming, setRenaming] = useState<number | null>(null)
  const { reload } = useMe()
  const { busy, error, save } = useSaving()
  const read = useCallback(() => api.accounts().then(setPeople), [])
  useEffect(() => {
    void save(read)
    // only when the section opens
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [read])
  const change = (id: number, to: Parameters<typeof api.changeAccount>[1]) => save(() => api.changeAccount(id, to).then(read), { 409: t("ac_last") })
  return (
    <Section title={t("ac_people")} note={t("ac_people_note")}>
      <ul id="people" className="divide-y divide-line border-y border-line text-[13px]">
        {people?.map((x) => (
          <li key={x.account_id} className="flex flex-col gap-2 py-2.5">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <div className={cx("min-w-0 flex-1", x.disabled && "opacity-50")}>
                <p className="truncate text-ink">{x.name}</p>
                <p className="truncate text-xs leading-[18px] text-faint">{[x.username, x.disabled ? t("ac_closed") : t(`ac_${x.role}`)].join(" · ")}</p>
              </div>
              <div className="flex flex-wrap gap-1">
                <button
                  type="button"
                  className={textButton}
                  aria-expanded={renaming === x.account_id}
                  onClick={() => {
                    setRenaming(renaming === x.account_id ? null : x.account_id)
                    setResetting(null)
                  }}
                >
                  {t("ac_rename")}
                </button>
                {x.account_id !== mine && (
                  <>
                    {!x.disabled && (
                      <>
                        <button type="button" className={textButton} disabled={busy} onClick={() => change(x.account_id, { role: x.role === "lead" ? "manager" : "lead" })}>
                          {t(x.role === "lead" ? "ac_make_manager" : "ac_make_lead")}
                        </button>
                        <button type="button" className={textButton} aria-expanded={resetting === x.account_id} onClick={() => {
                          setResetting(resetting === x.account_id ? null : x.account_id)
                          setRenaming(null)
                        }}>
                          {t("ac_reset")}
                        </button>
                      </>
                    )}
                    <button type="button" className={textButton} disabled={busy} onClick={() => change(x.account_id, { disabled: !x.disabled })}>
                      {t(x.disabled ? "ac_open_again" : "ac_close")}
                    </button>
                  </>
                )}
              </div>
            </div>
            {renaming === x.account_id && (
              <NewName
                now={x.name}
                busy={busy}
                onSave={(name) =>
                  void change(x.account_id, { name }).then((ok) => {
                    if (!ok) return
                    setRenaming(null)
                    // the title bar shows one's own name
                    if (x.account_id === mine) void reload()
                  })
                }
              />
            )}
            {resetting === x.account_id && <NewPassword busy={busy} onSave={(password) => void change(x.account_id, { password }).then((ok) => ok && setResetting(null))} />}
          </li>
        ))}
      </ul>
      <div className="mt-3 flex flex-col gap-3">
        <Problem>{error}</Problem>
        {adding ? (
          <NewPerson
            onDone={() => {
              setAdding(false)
              void save(read)
            }}
            onCancel={() => setAdding(false)}
          />
        ) : (
          <Button variant="secondary" className="self-start" onClick={() => setAdding(true)}>
            {t("ac_add")}
          </Button>
        )}
      </div>
    </Section>
  )
}

function NewName({ now, busy, onSave }: { now: string; busy: boolean; onSave: (name: string) => void }) {
  const { t } = useI18n()
  const [name, setName] = useState(now)
  return (
    <form
      className="flex items-end gap-2"
      onSubmit={(e) => {
        e.preventDefault()
        onSave(name)
      }}
    >
      <Field className="w-full max-w-[260px]" label={t("ac_name")} autoComplete="off" autoFocus required maxLength={60} value={name} onChange={(e) => setName(e.target.value)} />
      <Button type="submit" variant="secondary" disabled={busy || !name.trim() || name.trim() === now}>
        {t("ac_save")}
      </Button>
    </form>
  )
}

function NewPassword({ busy, onSave }: { busy: boolean; onSave: (password: string) => void }) {
  const { t } = useI18n()
  const [password, setPassword] = useState("")
  return (
    <form
      className="flex items-end gap-2"
      onSubmit={(e) => {
        e.preventDefault()
        onSave(password)
      }}
    >
      <Field className="w-full max-w-[260px]" label={t("ac_new_password", { n: LEAST_PASSWORD })} type="password" autoComplete="new-password" autoFocus required minLength={LEAST_PASSWORD} maxLength={200} value={password} onChange={(e) => setPassword(e.target.value)} />
      <Button type="submit" variant="secondary" disabled={busy}>
        {t("ac_save")}
      </Button>
    </form>
  )
}

function NewPerson({ onDone, onCancel }: { onDone: () => void; onCancel: () => void }) {
  const { t } = useI18n()
  const [x, setX] = useState({ name: "", username: "", password: "", role: "lead" as Role })
  const { busy, error, save } = useSaving()
  const set = (key: "name" | "username" | "password") => (e: React.ChangeEvent<HTMLInputElement>) => setX({ ...x, [key]: e.target.value })
  return (
    <form
      aria-label={t("ac_add")}
      className="grid gap-3 rounded-2xl bg-raise p-4 sm:grid-cols-2"
      onSubmit={(e) => {
        e.preventDefault()
        void save(() => api.addAccount(x), { 409: t("ac_taken") }).then((ok) => ok && onDone())
      }}
    >
      <Field label={t("ac_name")} autoFocus required maxLength={60} value={x.name} onChange={set("name")} />
      <Field label={t("ac_username")} hint={t("ac_username_hint")} autoCapitalize="none" autoComplete="off" spellCheck={false} required pattern="[A-Za-z0-9._\-]{2,40}" value={x.username} onChange={set("username")} />
      <Field label={t("ac_new_password", { n: LEAST_PASSWORD })} type="password" autoComplete="new-password" required minLength={LEAST_PASSWORD} maxLength={200} value={x.password} onChange={set("password")} />
      <fieldset>
        <legend className="mb-1 text-xs leading-[18px] text-mute">{t("ac_role")}</legend>
        <div className="flex h-10 items-center gap-5 text-[13px] text-ink">
          {(["lead", "manager"] as const).map((r) => (
            <label key={r} className="flex items-center gap-2">
              <input type="radio" name="role" checked={x.role === r} onChange={() => setX({ ...x, role: r })} className="size-4 border-line bg-transparent text-[var(--acc-strong)] focus:ring-1 focus:ring-[var(--faint)] focus:ring-offset-0" />
              {t(`ac_${r}`)}
            </label>
          ))}
        </div>
      </fieldset>
      <div className="flex items-center gap-2 sm:col-span-2">
        <Button type="submit" disabled={busy}>
          {t("ac_add")}
        </Button>
        <Button type="button" variant="secondary" onClick={onCancel}>
          {t("cancel")}
        </Button>
        <Problem>{error}</Problem>
      </div>
    </form>
  )
}

function Password() {
  const { t } = useI18n()
  const [old, setOld] = useState("")
  const [next, setNext] = useState("")
  const { busy, error, done, save } = useSaving()
  return (
    <Section title={t("ac_my_password")} note={t("ac_my_password_note")}>
      <form
        className="flex flex-wrap items-end gap-3"
        onSubmit={(e) => {
          e.preventDefault()
          void save(() => api.changePassword(old, next), { 403: t("ac_wrong_old"), 429: t("ac_too_many") }).then((ok) => {
            if (!ok) return
            setOld("")
            setNext("")
          })
        }}
      >
        <Field className="w-full max-w-[220px]" label={t("ac_old_password")} type="password" autoComplete="current-password" required maxLength={200} value={old} onChange={(e) => setOld(e.target.value)} />
        <Field className="w-full max-w-[220px]" label={t("ac_new_password", { n: LEAST_PASSWORD })} type="password" autoComplete="new-password" required minLength={LEAST_PASSWORD} maxLength={200} value={next} onChange={(e) => setNext(e.target.value)} />
        <Button type="submit" variant="secondary" disabled={busy}>
          {t("ac_save")}
        </Button>
        <Saved show={done} />
      </form>
      <div className="mt-2">
        <Problem>{error}</Problem>
      </div>
    </Section>
  )
}
