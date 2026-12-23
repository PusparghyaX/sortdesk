"use client"

// Who is signed in, in the title bar. Where there are no accounts it is not there at all.
import Link from "next/link"
import { useState } from "react"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/Popover"
import { SignInForm } from "@/components/account/SignIn"
import { api } from "@/lib/api"
import { useI18n } from "@/lib/i18n"
import { useMe } from "@/lib/me"
import { cx, focusRing } from "@/lib/utils"

const row = cx("flex h-9 w-full items-center rounded-lg px-2 text-left text-[13px] text-mute hover:bg-hover hover:text-ink max-lg:h-11", focusRing)

/** The first letter one would say: Thai may write a vowel before its consonant. */
const initial = (name: string) => /[^\u0e40-\u0e44\s]/.exec(name)?.[0].toUpperCase() ?? "?"

export function AccountMenu({ className, onGo }: { className?: string; onGo?: () => void }) {
  const { t } = useI18n()
  const { me, reload } = useMe()
  const [open, setOpen] = useState(false)
  if (!me?.sign_in) return null
  const who = me.user
  const close = () => {
    setOpen(false)
    onGo?.()
  }
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        {who ? (
          <button type="button" aria-label={t("ac_menu", { name: who.name })} className={cx("grid size-8 shrink-0 place-items-center rounded-full bg-grid text-[13px] font-medium text-ink hover:bg-hover max-lg:size-11", focusRing, className)}>
            {initial(who.name)}
          </button>
        ) : (
          <button type="button" className={cx("h-8 shrink-0 rounded-lg px-2 text-[13px] text-faint hover:bg-hover hover:text-ink max-lg:h-11", focusRing, className)}>
            {t("ac_sign_in")}
          </button>
        )}
      </PopoverTrigger>
      <PopoverContent className={who ? "w-56 p-2" : "w-72 p-4"}>
        {who ? (
          <>
            <div className="border-b border-line px-2 pb-2.5 pt-1">
              <p className="truncate font-medium text-ink">{who.name}</p>
              <p className="truncate text-xs leading-[18px] text-faint">{[t(`ac_${who.role}`), me.hub].filter(Boolean).join(" · ")}</p>
            </div>
            <div className="pt-1.5">
              <Link href="/settings/" className={row} onClick={close}>
                {t("nav_settings")}
              </Link>
              <button
                type="button"
                className={row}
                onClick={() => {
                  close()
                  void api.logout().catch(() => {}).then(reload)
                }}
              >
                {t("ac_sign_out")}
              </button>
            </div>
          </>
        ) : (
          <SignInForm onDone={close} />
        )}
      </PopoverContent>
    </Popover>
  )
}
