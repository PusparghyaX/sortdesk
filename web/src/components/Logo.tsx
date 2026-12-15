// The sortdesk logo (docs/brand, PR #2): a conveyor belt bent into an S with parcels riding on it.
// The belt takes the text colour; the empty parcels take the page colour so one component fits both themes.
export function LogoMark({ className }: { className?: string }) {
  return (
    <svg viewBox="7.75 7.5 48.5 49" className={className} aria-hidden="true">
      <path
        d="M52 12.5H22.5a9.75 9.75 0 0 0 0 19.5H41.5a9.75 9.75 0 0 1 0 19.5H12"
        fill="none"
        stroke="currentColor"
        strokeWidth={10}
      />
      <rect x={38.8} y={9.3} width={6.4} height={6.4} rx={1.28} className="fill-white dark:fill-gray-950" />
      <rect x={28.8} y={28.8} width={6.4} height={6.4} rx={1.28} className="fill-indigo-500" />
      <rect x={18.8} y={48.3} width={6.4} height={6.4} rx={1.28} className="fill-white dark:fill-gray-950" />
    </svg>
  )
}

// Sized by font size: the mark stands on the baseline and is as tall as the "d".
export function Logo({ className }: { className?: string }) {
  return (
    <span className={className}>
      <span className="sr-only">sortdesk</span>
      <span aria-hidden="true" className="whitespace-nowrap">
        <LogoMark className="mr-[0.05em] inline-block h-[0.74em] w-[0.733em] align-baseline" />
        ortdesk
      </span>
    </span>
  )
}
