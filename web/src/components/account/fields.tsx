import { useId } from "react"
import { cx } from "@/lib/utils"

/** What the server asks of a new password (accounts.py). */
export const LEAST_PASSWORD = 10

export const field = "block h-10 w-full rounded-[10px] border border-line bg-raise px-3 text-[13px] text-ink placeholder:text-faint focus:border-line focus:outline-none focus:ring-1 focus:ring-[var(--faint)] max-lg:h-11"

export function Field({ label, hint, className, ...rest }: { label: string; hint?: string } & React.ComponentPropsWithoutRef<"input">) {
  const id = useId()
  return (
    <div className={cx("min-w-0", className)}>
      <label htmlFor={id} className="mb-1 block text-xs leading-[18px] text-mute">
        {label}
      </label>
      <input id={id} className={field} aria-describedby={hint ? `${id}-hint` : undefined} {...rest} />
      {hint && (
        <p id={`${id}-hint`} className="mt-1 text-xs leading-[18px] text-faint">
          {hint}
        </p>
      )}
    </div>
  )
}

export function Problem({ children }: { children?: string | null }) {
  return children ? (
    <p role="alert" className="text-[13px] leading-5 text-crit">
      {children}
    </p>
  ) : null
}
