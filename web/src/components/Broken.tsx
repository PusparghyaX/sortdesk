"use client"

// What is shown when a page cannot be drawn. It stands on its own: whatever failed may be what it would lean on.
import { useEffect, useState } from "react"
import { savedLang, say, type Lang } from "@/lib/i18n"
import { reloadBroken } from "@/lib/version"
import { cx, focusRing } from "@/lib/utils"

export function Broken() {
  const [lang, setLang] = useState<Lang>("th")
  useEffect(() => {
    setLang(savedLang())
    // most often the page is older than the server, and reading it again is all it takes
    reloadBroken()
    // a screen on the wall has nobody to press the button
    const timer = setInterval(() => navigator.onLine && location.reload(), 60_000)
    return () => clearInterval(timer)
  }, [])
  return (
    <main role="alert" className="grid h-full min-h-60 place-items-center p-6 text-center">
      <div className="max-w-[360px]">
        <h1 className="text-xl font-medium tracking-tight text-ink">{say(lang, "broken_title")}</h1>
        <p className="mt-2 text-[13px] leading-5 text-mute">{say(lang, "broken_body")}</p>
        <button type="button" onClick={() => location.reload()} className={cx("mt-4 h-11 rounded-[10px] bg-grid px-4 text-[13px] font-medium text-ink hover:bg-hover", focusRing)}>
          {say(lang, "broken_again")}
        </button>
      </div>
    </main>
  )
}
