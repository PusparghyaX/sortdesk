import { Loader2 } from "lucide-react"
import { cx } from "@/lib/utils"

/** The loading line used on every page. */
export function Loading({ label, className }: { label: string; className?: string }) {
  return (
    <p role="status" className={cx("flex items-center gap-2 text-[13px] text-gray-500 dark:text-gray-400", className)}>
      <Loader2 className="size-4 shrink-0 animate-spin motion-reduce:animate-none" aria-hidden="true" />
      {label}
    </p>
  )
}
