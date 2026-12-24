"use client"

// The right-hand agent panel: the height of the page, folds away (Cmd/Ctrl+L), and its left edge can be dragged
// to change the width. On narrow screens the same content opens as a sheet (see AppShell).
import { PanelRightClose } from "lucide-react"
import { useRef } from "react"
import { AgentChat, AgentTitle } from "@/components/AgentChat"
import { Part } from "@/components/Part"
import { useI18n } from "@/lib/i18n"
import { useLayout, useWide } from "@/lib/layout"
import { CHAT_MAX, CHAT_MIN } from "@/lib/layout-script"
import { useOverview } from "@/lib/use-overview"

function ResizeHandle() {
  const { t } = useI18n()
  const { chatWidth, setChatWidth } = useLayout()
  const dragging = useRef(false)
  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label={t("agent_resize")}
      aria-valuemin={CHAT_MIN}
      aria-valuemax={CHAT_MAX}
      aria-valuenow={chatWidth}
      tabIndex={0}
      className="absolute inset-y-0 -left-1 z-10 w-2 cursor-col-resize touch-none transition-colors hover:bg-[var(--acc-bg)] focus-visible:bg-[var(--acc-bg)] focus-visible:outline-none"
      onPointerDown={(e) => {
        dragging.current = true
        e.currentTarget.setPointerCapture(e.pointerId)
        document.documentElement.classList.add("select-none")
      }}
      // the panel is on the right, so its width is what is left of the window right of the pointer
      onPointerMove={(e) => dragging.current && setChatWidth(window.innerWidth - e.clientX, false)}
      onPointerUp={(e) => {
        dragging.current = false
        document.documentElement.classList.remove("select-none")
        setChatWidth(window.innerWidth - e.clientX, true)
      }}
      onKeyDown={(e) => {
        if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return
        e.preventDefault()
        setChatWidth(chatWidth + (e.key === "ArrowLeft" ? 24 : -24), true)
      }}
    />
  )
}

export function AgentPanel() {
  const { t } = useI18n()
  const { toggleChat } = useLayout()
  const wide = useWide()
  const { data } = useOverview()
  return (
    <aside
      id="agent-panel"
      aria-label={t("agent_title")}
      style={{ width: "var(--chat-w)", maxWidth: "50vw" }}
      className="chat-panel relative hidden shrink-0 bg-side lg:block print:!hidden"
    >
      <ResizeHandle />
      <div className="flex h-full flex-col">
        <div className="flex h-[52px] shrink-0 items-center justify-between pl-5 pr-3">
          <AgentTitle />
          <button
            type="button"
            aria-label={t("agent_close")}
            onClick={() => {
              toggleChat()
              // the button that opens it again takes the focus, or it would be lost with the panel
              requestAnimationFrame(() => document.getElementById("agent-open")?.focus())
            }}
            className="grid size-8 place-items-center rounded-[10px] text-faint transition-colors hover:bg-hover hover:text-ink"
          >
            <PanelRightClose className="size-4" aria-hidden="true" />
          </button>
        </div>
        <div className="min-h-0 flex-1">
          {wide && (
            <Part name="part_agent" on={data} className="h-full">
              <AgentChat />
            </Part>
          )}
        </div>
      </div>
    </aside>
  )
}
