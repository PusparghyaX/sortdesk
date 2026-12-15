"use client"

// The frame of every page, in the manner of VS Code and Cursor: a left sidebar (full or icon rail),
// the page between a thin top bar, and a right agent panel. From 1024 px down both side panels
// are sheets opened from the top bar.
import { Menu, PanelLeft, PanelRight, Sparkles } from "lucide-react"
import { usePathname } from "next/navigation"
import { useEffect } from "react"
import { AgentChat, AgentProvider, AgentTitle } from "@/components/AgentChat"
import { Drawer, DrawerBody, DrawerContent, DrawerHeader, DrawerTitle } from "@/components/Drawer"
import { Logo } from "@/components/Logo"
import { Tooltip } from "@/components/Tooltip"
import { AgentPanel } from "@/components/shell/AgentPanel"
import { Controls, NavLinks, Sidebar, navigation } from "@/components/shell/Sidebar"
import { useI18n } from "@/lib/i18n"
import { LayoutProvider, useLayout, useWide } from "@/lib/layout"

const iconButton =
  "grid size-8 place-items-center rounded-md text-gray-500 transition-colors hover:bg-gray-100 hover:text-gray-900 dark:text-gray-400 dark:hover:bg-gray-900 dark:hover:text-gray-50"

function Hint({ label, keys, children }: { label: string; keys?: string; children: React.ReactNode }) {
  return (
    <Tooltip content={keys ? `${label}  ${keys}` : label} side="bottom" showArrow={false} sideOffset={6} triggerAsChild>
      {children}
    </Tooltip>
  )
}

function TopBar() {
  const { t } = useI18n()
  const { nav, chat, toggleNav, toggleChat, setSheet } = useLayout()
  const pathname = usePathname()
  const page = navigation.find((n) => (n.href === "/" ? pathname === "/" : pathname.startsWith(n.href)))
  const mod = typeof navigator !== "undefined" && /Mac/.test(navigator.platform) ? "⌘" : "Ctrl+"
  return (
    <div className="sticky top-0 z-30 flex h-12 shrink-0 items-center gap-1 border-b border-gray-200 bg-white/90 px-3 backdrop-blur dark:border-gray-800 dark:bg-gray-950/90">
      <button type="button" aria-label={t("open_menu")} className={`${iconButton} lg:hidden`} onClick={() => setSheet("nav")}>
        <Menu className="size-4" aria-hidden="true" />
      </button>
      <Hint label={t(nav === "rail" ? "nav_expand" : "nav_collapse")} keys={`${mod}B`}>
        <button
          type="button"
          aria-label={t(nav === "rail" ? "nav_expand" : "nav_collapse")}
          aria-expanded={nav === "open"}
          aria-controls="sidebar"
          className={`${iconButton} hidden lg:grid`}
          onClick={toggleNav}
        >
          <PanelLeft className="size-4" aria-hidden="true" />
        </button>
      </Hint>
      <h1 className="ml-1 truncate text-[13px] font-medium">{page ? t(page.key) : "sortdesk"}</h1>
      <span className="truncate text-xs text-gray-500 dark:text-gray-400">· {t("simulated")}</span>
      <div className="ml-auto" />
      <button type="button" aria-label={t("agent_open")} className={`${iconButton} lg:hidden`} onClick={() => setSheet("chat")}>
        <Sparkles className="size-4" aria-hidden="true" />
      </button>
      <Hint label={t(chat === "open" ? "agent_close" : "agent_open")} keys={`${mod}L`}>
        <button
          type="button"
          aria-label={t(chat === "open" ? "agent_close" : "agent_open")}
          aria-expanded={chat === "open"}
          aria-controls="agent-panel"
          className={`${iconButton} hidden lg:grid`}
          onClick={toggleChat}
        >
          <PanelRight className="size-4" aria-hidden="true" />
        </button>
      </Hint>
    </div>
  )
}

/** Both panels as sheets, for the screens too narrow to have them beside the page. */
function Sheets() {
  const { t } = useI18n()
  const { sheet, setSheet } = useLayout()
  const wide = useWide()
  useEffect(() => {
    if (wide) setSheet(null)
  }, [wide, setSheet])
  return (
    <>
      <Drawer open={sheet === "nav"} onOpenChange={(o) => setSheet(o ? "nav" : null)}>
        <DrawerContent className="sm:max-w-xs">
          <DrawerHeader>
            <DrawerTitle>
              <Logo />
            </DrawerTitle>
          </DrawerHeader>
          <DrawerBody>
            <nav aria-label={t("nav_label")} className="flex flex-1 flex-col gap-6">
              <NavLinks inSheet />
              <Controls inSheet />
            </nav>
          </DrawerBody>
        </DrawerContent>
      </Drawer>
      <Drawer open={sheet === "chat"} onOpenChange={(o) => setSheet(o ? "chat" : null)}>
        <DrawerContent className="p-0 sm:max-w-md sm:p-0" aria-describedby={undefined}>
          <div className="px-4 pt-4">
            <DrawerHeader>
              <DrawerTitle>
                <AgentTitle />
              </DrawerTitle>
            </DrawerHeader>
          </div>
          <div className="min-h-0 flex-1">{!wide && <AgentChat />}</div>
        </DrawerContent>
      </Drawer>
    </>
  )
}

export function AppShell({ children }: { children: React.ReactNode }) {
  return (
    <LayoutProvider>
      <AgentProvider>
        <div className="flex min-h-dvh">
          <Sidebar />
          <div className="flex min-w-0 flex-1 flex-col">
            <TopBar />
            <main className="px-4 py-6 sm:px-6">{children}</main>
          </div>
          <AgentPanel />
        </div>
        <Sheets />
      </AgentProvider>
    </LayoutProvider>
  )
}
