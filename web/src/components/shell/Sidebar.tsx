"use client"

// Layout and classes follow the Sidebar of Tremor's Dashboard template (MIT); the content is sortdesk's.
import { useSyncExternalStore } from "react"
import { AskCard } from "@/components/AskCard"
import { Logo } from "@/components/Logo"
import { Badge } from "@/components/Badge"
import { Button } from "@/components/Button"
import {
  Drawer,
  DrawerBody,
  DrawerClose,
  DrawerContent,
  DrawerHeader,
  DrawerTitle,
  DrawerTrigger,
} from "@/components/Drawer"
import { dayMonth } from "@/lib/format"
import { useAsOf } from "@/lib/as-of"
import { useI18n, type Key } from "@/lib/i18n"
import { cx, focusRing } from "@/lib/utils"
import { ShiftEndIcon, SorterIcon, StaffMoveIcon } from "@/components/icons"
import { RiMenuLine, RiMoonLine, RiSunLine } from "@remixicon/react"
import { useTheme } from "next-themes"
import Link from "next/link"
import { usePathname } from "next/navigation"
import { DemoScene } from "@/components/DemoScene"

const navigation: { key: Key; href: string; icon: typeof SorterIcon }[] = [
  { key: "nav_desk", href: "/", icon: SorterIcon },
  { key: "nav_moves", href: "/moves/", icon: StaffMoveIcon },
  { key: "nav_summary", href: "/summary/", icon: ShiftEndIcon },
]

function Brand() {
  const { t } = useI18n()
  return (
    <div className="flex items-center gap-3">
      <span className="flex flex-col leading-tight">
        <Logo className="text-xl font-semibold text-gray-900 dark:text-gray-50" />
        <span className="text-xs text-gray-500 dark:text-gray-400">{t("brand_sub")}</span>
      </span>
    </div>
  )
}

function NavLinks({ onNavigate, large }: { onNavigate?: boolean; large?: boolean }) {
  const { t } = useI18n()
  const pathname = usePathname()
  const isActive = (href: string) => (href === "/" ? pathname === "/" : pathname.startsWith(href))
  return (
    <ul role="list" className={large ? "space-y-1.5" : "space-y-0.5"}>
      {navigation.map((item) => {
        const link = (
          <Link
            href={item.href}
            aria-current={isActive(item.href) ? "page" : undefined}
            className={cx(
              isActive(item.href)
                ? "text-indigo-600 dark:text-indigo-400"
                : "text-gray-700 hover:text-gray-900 dark:text-gray-400 hover:dark:text-gray-50",
              "flex items-center gap-x-2.5 rounded-md px-2 py-1.5 text-sm font-medium transition hover:bg-gray-100 hover:dark:bg-gray-900",
              focusRing,
            )}
          >
            <item.icon className="size-4 shrink-0" aria-hidden="true" />
            {t(item.key)}
          </Link>
        )
        return <li key={item.href}>{onNavigate ? <DrawerClose asChild>{link}</DrawerClose> : link}</li>
      })}
    </ul>
  )
}

function Controls() {
  const { t, lang, setLang } = useI18n()
  const { resolvedTheme, setTheme } = useTheme()
  const { range, dbError } = useAsOf()
  const status = dbError
    ? t("db_down", { why: dbError })
    : range
      ? t("data_range", { from: dayMonth(range.first, lang), to: dayMonth(range.last, lang) })
      : "…"
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-col items-start gap-1.5">
        <Badge variant="warning">{t("simulated")}</Badge>
        <span className={cx("text-xs", dbError ? "text-red-600" : "text-gray-500 dark:text-gray-400")} role="status">
          {status}
        </span>
      </div>
      <div className="flex items-center gap-2" role="group" aria-label={t("lang")}>
        {(["th", "en"] as const).map((l) => (
          <Button
            key={l}
            variant={lang === l ? "primary" : "secondary"}
            aria-pressed={lang === l}
            className="px-3 py-1.5"
            onClick={() => setLang(l)}
          >
            {l === "th" ? "ไทย" : "EN"}
          </Button>
        ))}
        <Button
          variant="secondary"
          aria-label={t("theme")}
          className="ml-auto p-2"
          onClick={() => setTheme(resolvedTheme === "dark" ? "light" : "dark")}
        >
          <RiSunLine className="hidden size-4 dark:block" aria-hidden="true" />
          <RiMoonLine className="size-4 dark:hidden" aria-hidden="true" />
        </Button>
      </div>
    </div>
  )
}

const wide = "(min-width: 1024px)"
const watchWide = (notify: () => void) => {
  const q = window.matchMedia(wide)
  q.addEventListener("change", notify)
  return () => q.removeEventListener("change", notify)
}

export function Sidebar() {
  const { t } = useI18n()
  // the ask box is mounted once, in the sidebar on wide screens and in the menu drawer on narrow ones
  const desktop = useSyncExternalStore(watchWide, () => window.matchMedia(wide).matches, () => false)
  return (
    <>
      {/* sidebar (lg+) */}
      <nav aria-label={t("nav_label")} className="hidden lg:fixed lg:inset-y-0 lg:z-50 lg:flex lg:w-72 lg:flex-col">
        <aside className="flex grow flex-col gap-y-6 overflow-y-auto border-r border-gray-200 bg-white p-4 dark:border-gray-800 dark:bg-gray-950">
          <Brand />
          <div className="flex flex-col">
            <NavLinks />
          </div>
          {desktop && <AskCard />}
          <DemoScene />
          <div className="mt-auto">
            <Controls />
          </div>
        </aside>
      </nav>
      {/* top navbar (xs-lg) */}
      <div className="sticky top-0 z-40 flex h-16 shrink-0 items-center justify-between border-b border-gray-200 bg-white px-3 shadow-sm sm:px-4 lg:hidden dark:border-gray-800 dark:bg-gray-950">
        <Brand />
        <Drawer>
          <DrawerTrigger asChild>
            <Button variant="ghost" aria-label={t("open_menu")} className="p-2">
              <RiMenuLine className="size-6 shrink-0 sm:size-5" aria-hidden="true" />
            </Button>
          </DrawerTrigger>
          <DrawerContent className="sm:max-w-lg">
            <DrawerHeader>
              <DrawerTitle>
                <Logo />
              </DrawerTitle>
            </DrawerHeader>
            <DrawerBody>
              <nav aria-label={t("nav_label")} className="flex flex-1 flex-col gap-y-8">
                <NavLinks onNavigate large />
                {!desktop && <AskCard />}
                <Controls />
              </nav>
            </DrawerBody>
          </DrawerContent>
        </Drawer>
      </div>
    </>
  )
}
