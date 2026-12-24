"use client"

// The frame of every page: a title bar (logo, the clock, how the shift stands while the assistant is
// closed, the assistant button) and the page with the assistant panel beside it. Below 1024 px the menu
// and the assistant open as sheets.
import { Menu } from "lucide-react"
import Link from "next/link"
import { usePathname } from "next/navigation"
import { useEffect } from "react"
import { AgentChat, AgentProvider, AgentTitle } from "@/components/AgentChat"
import { Drawer, DrawerBody, DrawerContent, DrawerHeader, DrawerTitle } from "@/components/Drawer"
import { AccountMenu } from "@/components/account/AccountMenu"
import { Logo } from "@/components/Logo"
import { Mascot } from "@/components/Mascot"
import { Part } from "@/components/Part"
import { Tooltip } from "@/components/Tooltip"
import { InsightBar } from "@/components/shell/InsightBar"
import { AgentPanel } from "@/components/shell/AgentPanel"
import { LangSwitch } from "@/components/shell/LangSwitch"
import { DataStatus, SessionLinks, ThemeButton } from "@/components/shell/Nav"
import { headline, useBriefing } from "@/components/desk/Briefing"
import { TimePicker } from "@/components/TimeControl"
import { isCalm } from "@/lib/briefing"
import { DeskUiProvider } from "@/lib/desk-ui"
import { OutboxProvider } from "@/lib/outbox"
import { LitTruckProvider } from "@/lib/truck"
import { useI18n } from "@/lib/i18n"
import { LayoutProvider, useLayout, useWide } from "@/lib/layout"
import { useOverview } from "@/lib/use-overview"
import { cx, focusRing } from "@/lib/utils"

const iconButton = cx("grid size-11 shrink-0 place-items-center rounded-[10px] text-mute transition-colors duration-[120ms] hover:bg-hover hover:text-ink", focusRing)

const PAGES = [
  ["/", "nav_desk"],
  ["/handover/", "nav_handover"],
] as const

function PageLinks({ className, onGo }: { className?: string; onGo?: () => void }) {
  const { t } = useI18n()
  const path = usePathname()
  return (
    <nav aria-label={t("nav_label")} className={cx("flex gap-0.5", className)}>
      {PAGES.map(([href, label]) => {
        const here = path.replace(/\/$/, "") === href.replace(/\/$/, "")
        return (
          <Link
            key={href}
            href={href}
            onClick={onGo}
            aria-current={here ? "page" : undefined}
            className={cx("flex h-9 items-center rounded-[10px] px-2.5 text-[13px] transition-colors duration-[120ms] max-lg:h-11", here ? "font-medium text-ink" : "text-faint hover:bg-hover hover:text-ink", focusRing)}
          >
            {t(label)}
          </Link>
        )
      })}
    </nav>
  )
}

function TitleBar() {
  const { t } = useI18n()
  const { chat, toggleChat, setSheet } = useLayout()
  const { data } = useOverview()
  const found = useBriefing()
  const mod = typeof navigator !== "undefined" && /Mac/.test(navigator.platform) ? "⌘" : "Ctrl+"
  return (
    <div className={cx("title-bar shrink-0 print:hidden", chat === "closed" && "crowded")}>
    <header className="flex min-h-[52px] min-w-0 flex-wrap items-center gap-x-1 px-1.5 lg:gap-x-3 lg:px-7 lg:pr-3">
      <button type="button" aria-label={t("open_menu")} className={cx(iconButton, "lg:hidden")} onClick={() => setSheet("nav")}>
        <Menu className="size-5" aria-hidden="true" />
      </button>
      <Link href="/" className={cx("shrink-0 rounded-md text-ink", focusRing)}>
        <Logo />
      </Link>
      <PageLinks className="shrink-0 max-lg:hidden" />
      <TimePicker summary={data?.summary} />
      {found && (
        <button
          type="button"
          title={t("br_open")}
          onClick={toggleChat}
          className={cx(
            // no width of its own to claim, or it would push the assistant's button to a second row
            "num ml-2 hidden h-9 min-w-0 max-w-max flex-[100_1_0%] items-center gap-2 truncate rounded-[10px] px-2.5 text-[13px] text-ink hover:bg-hover",
            chat === "closed" && "lg:flex",
            focusRing,
          )}
        >
          <span aria-hidden="true" className={cx("size-1.5 shrink-0 rounded-full", isCalm(found) ? "bg-faint" : "bg-crit")} />
          <span className="truncate">{headline(found, t)}</span>
        </button>
      )}
      {/* beside the clock where there is room for a sentence, else a row of its own */}
      <Part on={data}>
        <InsightBar className="insight-place min-w-0" />
      </Part>
      <span className="insight-gap flex-1" />
      <LangSwitch className="text-xs max-lg:hidden" />
      <ThemeButton className="max-lg:hidden" />
      <AccountMenu className="max-lg:hidden" />
      <button type="button" aria-label={t("agent_open")} className={cx(iconButton, "lg:hidden")} onClick={() => setSheet("chat")}>
        <Mascot className="size-8" />
      </button>
      {chat === "closed" && (
        <Tooltip content={`${t("agent_open")}  ${mod}L`} side="bottom" showArrow={false} sideOffset={6} triggerAsChild>
          <button
            id="agent-open"
            type="button"
            aria-expanded={false}
            aria-controls="agent-panel"
            onClick={toggleChat}
            className={cx("hidden h-9 shrink-0 items-center gap-2 rounded-[10px] bg-grid pl-2 pr-3.5 text-[13px] font-medium text-ink transition-colors duration-[120ms] hover:bg-hover lg:inline-flex", focusRing)}
          >
            <Mascot className="size-6" />
            {t("agent_title")}
          </button>
        </Tooltip>
      )}
    </header>
    </div>
  )
}

/** The menu and the assistant as sheets, for the screens too narrow to have them in the frame. */
function Sheets() {
  const { sheet, setSheet, sheetClosed } = useLayout()
  const { data } = useOverview()
  const wide = useWide()
  useEffect(() => {
    if (wide) setSheet(null)
  }, [wide, setSheet])
  return (
    <>
      <Drawer open={sheet === "nav"} onOpenChange={(o) => setSheet(o ? "nav" : null)}>
        <DrawerContent className="sm:max-w-xs" onCloseAutoFocus={sheetClosed}>
          <DrawerHeader>
            <DrawerTitle>
              <Logo />
            </DrawerTitle>
          </DrawerHeader>
          <DrawerBody>
            <div className="flex flex-1 flex-col gap-6">
              <PageLinks className="flex-col" onGo={() => setSheet(null)} />
              <SessionLinks />
              <div className="flex flex-col gap-3 text-xs text-faint">
                <DataStatus />
                <div className="flex items-center justify-between">
                  <LangSwitch />
                  <span className="flex items-center gap-1">
                    <ThemeButton />
                    <AccountMenu onGo={() => setSheet(null)} />
                  </span>
                </div>
              </div>
            </div>
          </DrawerBody>
        </DrawerContent>
      </Drawer>
      <Drawer open={sheet === "chat"} onOpenChange={(o) => setSheet(o ? "chat" : null)}>
        <DrawerContent className="p-0 sm:max-w-md sm:p-0" aria-describedby={undefined} onCloseAutoFocus={sheetClosed}>
          <div className="px-4 pt-4">
            <DrawerHeader>
              <DrawerTitle>
                <AgentTitle />
              </DrawerTitle>
            </DrawerHeader>
          </div>
          <div className="min-h-0 flex-1">{!wide && (
            <Part name="part_agent" on={data} className="h-full">
              <AgentChat />
            </Part>
          )}</div>
        </DrawerContent>
      </Drawer>
    </>
  )
}

/** On a phone the way to ask is always at the thumb. */
function AskBar() {
  const { t } = useI18n()
  const { setSheet } = useLayout()
  return (
    <div className="border-t border-line bg-page px-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-2.5 lg:hidden print:hidden">
      <button
        type="button"
        onClick={() => setSheet("chat")}
        className={cx("flex h-12 w-full items-center gap-3 rounded-2xl border border-line bg-raise pl-3 pr-4 text-left text-sm text-faint", focusRing)}
      >
        <Mascot className="size-7" />
        {t("ask_placeholder")}
      </button>
    </div>
  )
}

/** The first stop of the tab key: the board has many rows between the address bar and the assistant. */
function SkipToAsk() {
  const { t } = useI18n()
  const { showChat } = useLayout()
  return (
    <button
      type="button"
      onClick={() => {
        showChat()
        // the panel or the sheet is on the page after this
        setTimeout(() => document.getElementById("ask-question")?.focus(), 100)
      }}
      className={cx("sr-only focus:not-sr-only focus:fixed focus:left-3 focus:top-2 focus:z-50 focus:rounded-[10px] focus:bg-ink focus:px-3.5 focus:py-2 focus:text-[13px] focus:font-medium focus:text-page", focusRing)}
    >
      {t("skip_ask")}
    </button>
  )
}

export function AppShell({ children }: { children: React.ReactNode }) {
  return (
    <LayoutProvider>
      <DeskUiProvider>
        <LitTruckProvider>
          <OutboxProvider>
            <AgentProvider>
              <SkipToAsk />
              <div className="flex h-dvh flex-col print:block print:h-auto">
                <div className="flex min-h-0 flex-1 print:block">
                  <div className="flex min-w-0 flex-1 flex-col">
                    <TitleBar />
                    <main className="min-h-0 flex-1 overflow-y-auto print:overflow-visible">{children}</main>
                    <AskBar />
                  </div>
                  <AgentPanel />
                </div>
              </div>
              <Sheets />
            </AgentProvider>
          </OutboxProvider>
        </LitTruckProvider>
      </DeskUiProvider>
    </LayoutProvider>
  )
}
