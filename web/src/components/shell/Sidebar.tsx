"use client"

// The left sidebar: a full list, or a rail of icons (Cmd/Ctrl+B). On narrow screens the same links
// and controls open in a sheet. The shape follows the collapsible sidebar of shadcn/ui (MIT) and VS Code.
import { ArrowRightLeft, FileText, FlaskConical, LayoutDashboard, Moon, Sun } from "lucide-react"
import { useTheme } from "next-themes"
import Link from "next/link"
import { usePathname } from "next/navigation"
import { DrawerClose } from "@/components/Drawer"
import { Logo } from "@/components/Logo"
import { Tooltip } from "@/components/Tooltip"
import { useAsOf } from "@/lib/as-of"
import { dayMonth } from "@/lib/format"
import { useI18n, type Key } from "@/lib/i18n"
import { useLayout } from "@/lib/layout"
import { cx, focusRing } from "@/lib/utils"

export const navigation: { key: Key; href: string; icon: typeof LayoutDashboard }[] = [
  { key: "nav_desk", href: "/", icon: LayoutDashboard },
  { key: "nav_moves", href: "/moves/", icon: ArrowRightLeft },
  { key: "nav_summary", href: "/summary/", icon: FileText },
]

export function NavLinks({ inSheet = false }: { inSheet?: boolean }) {
  const { t } = useI18n()
  const { nav } = useLayout()
  const pathname = usePathname()
  const isActive = (href: string) => (href === "/" ? pathname === "/" : pathname.startsWith(href))
  return (
    <ul role="list" className="flex flex-col gap-0.5">
      {navigation.map((item) => {
        const link = (
          <Link
            href={item.href}
            aria-current={isActive(item.href) ? "page" : undefined}
            aria-label={t(item.key)}
            className={cx(
              "flex h-8 items-center gap-2 rounded-md px-2 text-[13px] transition-colors",
              isActive(item.href)
                ? "bg-gray-100 font-medium text-gray-900 dark:bg-gray-900 dark:text-gray-50"
                : "text-gray-500 hover:bg-gray-50 hover:text-gray-900 dark:text-gray-400 dark:hover:bg-gray-900/60 dark:hover:text-gray-50",
              focusRing,
            )}
          >
            <item.icon className="size-4 shrink-0" aria-hidden="true" />
            <span className={inSheet ? "" : "rail-hide"}>{t(item.key)}</span>
          </Link>
        )
        const body = inSheet ? (
          <DrawerClose asChild>{link}</DrawerClose>
        ) : (
          // the label is only missing in the rail, so only there does the icon need a tooltip
          <Tooltip content={t(item.key)} side="right" showArrow={false} sideOffset={8} triggerAsChild open={nav === "open" ? false : undefined}>
            {link}
          </Tooltip>
        )
        return <li key={item.href}>{body}</li>
      })}
    </ul>
  )
}

const iconButton =
  "grid size-8 place-items-center rounded-md text-gray-500 transition-colors hover:bg-gray-100 hover:text-gray-900 dark:text-gray-400 dark:hover:bg-gray-900 dark:hover:text-gray-50"

export function Controls({ inSheet = false }: { inSheet?: boolean }) {
  const { t, lang, setLang } = useI18n()
  const { resolvedTheme, setTheme } = useTheme()
  const { range, dbError } = useAsOf()
  const status = dbError
    ? t("db_down", { why: dbError })
    : range
      ? t("data_range", { from: dayMonth(range.first, lang), to: dayMonth(range.last, lang) })
      : "…"
  const hide = inSheet ? "" : "rail-hide"
  return (
    <div className="flex flex-col gap-3">
      <div className={cx("flex flex-col gap-0.5 text-xs text-gray-500 dark:text-gray-400", hide)} role="status">
        <span>{t("simulated")}</span>
        <span className={dbError ? "text-danger" : ""}>{status}</span>
      </div>
      {!inSheet && (
        <span className="rail-only grid size-8 place-items-center text-gray-400" title={t("simulated")}>
          <FlaskConical className="size-4" aria-hidden="true" />
          <span className="sr-only">{t("simulated")}</span>
        </span>
      )}
      <div className="flex flex-wrap items-center gap-1">
        <div className={cx("flex gap-0.5", hide)} role="group" aria-label={t("lang")}>
          {(["th", "en"] as const).map((l) => (
            <button
              key={l}
              type="button"
              aria-pressed={lang === l}
              onClick={() => setLang(l)}
              className={cx(
                "h-8 rounded-md px-2 text-xs transition-colors",
                lang === l ? "bg-gray-100 font-medium text-gray-900 dark:bg-gray-900 dark:text-gray-50" : "text-gray-500 hover:text-gray-900 dark:text-gray-400 dark:hover:text-gray-50",
              )}
            >
              {l === "th" ? "ไทย" : "EN"}
            </button>
          ))}
        </div>
        {!inSheet && (
          // the rail is 32 px wide inside: one button that switches to the other language
          <button type="button" aria-label={t("lang")} className={cx(iconButton, "rail-only text-xs")} onClick={() => setLang(lang === "th" ? "en" : "th")}>
            {lang === "th" ? "EN" : "ไทย"}
          </button>
        )}
        <button type="button" aria-label={t("theme")} className={cx(iconButton, "ml-auto")} onClick={() => setTheme(resolvedTheme === "dark" ? "light" : "dark")}>
          <Sun className="hidden size-4 dark:block" aria-hidden="true" />
          <Moon className="size-4 dark:hidden" aria-hidden="true" />
        </button>
      </div>
    </div>
  )
}

/** The sidebar beside the desk (1024 px and wider). */
export function Sidebar() {
  const { t } = useI18n()
  return (
    <nav
      id="sidebar"
      aria-label={t("nav_label")}
      style={{ width: "var(--nav-w)" }}
      className="sticky top-0 hidden h-dvh shrink-0 flex-col gap-3 overflow-x-hidden border-r border-gray-200 bg-white p-2 transition-[width] duration-150 lg:flex dark:border-gray-800 dark:bg-gray-950"
    >
      <div className="flex h-8 items-center px-2">
        <Logo nameClass="rail-hide" />
      </div>
      <NavLinks />
      <div className="mt-auto">
        <Controls />
      </div>
    </nav>
  )
}
