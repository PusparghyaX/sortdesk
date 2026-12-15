// Small drawings for loading, empty and not-found states, in the style of the logo
// and the floor drawing in docs/brand. Colours are Tailwind classes, so they follow
// the light and dark themes like the rest of the page.
import { cx } from "@/lib/utils"

/** A belt with parcels moving along it. Still when the user asks for less motion. */
export function BeltLoader({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 120 28" className={className} aria-hidden="true">
      <defs>
        <clipPath id="belt-loader-clip">
          <rect x="4" y="2" width="112" height="24" rx="12" />
        </clipPath>
      </defs>
      <rect x="4" y="14" width="112" height="10" rx="5" className="fill-gray-100 stroke-gray-300 dark:fill-gray-900 dark:stroke-gray-700" />
      <g clipPath="url(#belt-loader-clip)">
        <g className="animate-belt motion-reduce:animate-none">
          {[-36, 4, 44, 84, 124].map((x, i) => (
            <rect
              key={x}
              x={x}
              y="5"
              width="12"
              height="9"
              rx="2"
              className={i === 2 ? "fill-indigo-500" : "fill-gray-400 dark:fill-gray-600"}
            />
          ))}
        </g>
      </g>
      <circle cx="12" cy="19" r="1.5" className="fill-gray-400 dark:fill-gray-600" />
      <circle cx="108" cy="19" r="1.5" className="fill-gray-400 dark:fill-gray-600" />
    </svg>
  )
}

/** The loading line used on every page: the belt and a short text. */
export function Loading({ label, className }: { label: string; className?: string }) {
  return (
    <p role="status" className={cx("flex items-center gap-3 text-sm text-gray-500 dark:text-gray-400", className)}>
      <BeltLoader className="w-20 shrink-0" />
      {label}
    </p>
  )
}

/** An empty bin at the end of a chute: nothing has been confirmed yet. */
export function EmptyBin({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 160 96" className={className} aria-hidden="true" fill="none" strokeLinecap="round" strokeLinejoin="round">
      <path d="M14 18h30l34 36" strokeWidth="6" className="stroke-gray-200 dark:stroke-gray-800" />
      <path d="M14 18h30l34 36" strokeWidth="1.5" strokeDasharray="1 7" className="stroke-gray-400 dark:stroke-gray-600" />
      <rect x="64" y="52" width="80" height="34" rx="7" strokeWidth="2" className="fill-gray-50 stroke-gray-400 dark:fill-gray-900 dark:stroke-gray-600" />
      <rect x="92" y="60" width="24" height="18" rx="3" strokeWidth="1.5" strokeDasharray="3 3" className="stroke-gray-400 dark:stroke-gray-600" />
      <path d="M58 90h92" strokeWidth="2" className="stroke-gray-200 dark:stroke-gray-800" />
    </svg>
  )
}

/** A parcel that fell off the end of the belt, with a label nobody can read. */
export function LostParcel({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 280 170" className={className} aria-hidden="true" fill="none" strokeLinecap="round" strokeLinejoin="round">
      <path d="M8 62h132a14 14 0 0 1 0 28H8" strokeWidth="2" className="fill-gray-100 stroke-gray-400 dark:fill-gray-900 dark:stroke-gray-600" />
      {[24, 52, 80, 108].map((x) => (
        <rect key={x} x={x} y="68" width="14" height="16" rx="3" className="fill-white dark:fill-gray-950" />
      ))}
      <path d="M150 92c14 8 22 24 30 44" strokeWidth="1.5" strokeDasharray="2 6" className="stroke-gray-400 dark:stroke-gray-600" />
      <g transform="rotate(-14 214 124)">
        <rect x="184" y="98" width="60" height="48" rx="6" strokeWidth="2.5" className="fill-indigo-50 stroke-indigo-500 dark:fill-indigo-950" />
        <path d="M184 112h60" strokeWidth="2" className="stroke-indigo-500" />
        <rect x="200" y="118" width="28" height="20" rx="3" strokeWidth="1.5" className="fill-white stroke-indigo-500 dark:fill-gray-950" />
        <path d="M210.5 124.5a3.5 3.5 0 1 1 4.5 3.3c-.6.2-1 .8-1 1.4v.8" strokeWidth="1.8" className="stroke-indigo-500" />
        <circle cx="214" cy="134" r="1" className="fill-indigo-500" />
      </g>
      <path d="M160 156h112" strokeWidth="2" className="stroke-gray-200 dark:stroke-gray-800" />
    </svg>
  )
}
