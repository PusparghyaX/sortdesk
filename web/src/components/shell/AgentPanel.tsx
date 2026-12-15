"use client"

// The right-hand agent panel: full height, folds away (Cmd/Ctrl+L), and its left edge can be dragged
// to change the width. On narrow screens the same content opens as a sheet (see AppShell).
import { PanelRightClose } from "lucide-react"
import { useRef } from "react"
import { AgentChat, AgentTitle } from "@/components/AgentChat"
import { useI18n } from "@/lib/i18n"
import { useLayout, useWide } from "@/lib/layout"
import { CHAT_MAX, CHAT_MIN } from "@/lib/layout-script"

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
      className="absolute inset-y-0 -left-1 z-10 w-2 cursor-col-resize touch-none hover:bg-gray-300/50 focus-visible:bg-gray-300/50 dark:hover:bg-gray-700/50 dark:focus-visible:bg-gray-700/50"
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
  return (
    <aside
      id="agent-panel"
      aria-label={t("agent_title")}
      style={{ width: "var(--chat-w)", maxWidth: "50vw" }}
      className="chat-panel sticky top-0 hidden h-dvh shrink-0 border-l border-gray-200 bg-white lg:block dark:border-gray-800 dark:bg-gray-950"
    >
      <ResizeHandle />
      <div className="flex h-full flex-col">
        <div className="flex h-12 shrink-0 items-center justify-between border-b border-gray-200 px-3 dark:border-gray-800">
          <AgentTitle />
          <button
            type="button"
            aria-label={t("agent_close")}
            onClick={toggleChat}
            className="grid size-8 place-items-center rounded-md text-gray-500 hover:bg-gray-100 hover:text-gray-900 dark:text-gray-400 dark:hover:bg-gray-900 dark:hover:text-gray-50"
          >
            <PanelRightClose className="size-4" aria-hidden="true" />
          </button>
        </div>
        <div className="min-h-0 flex-1">{wide && <AgentChat />}</div>
      </div>
    </aside>
  )
}
