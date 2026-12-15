// Small drawings for empty, loading and not-found states, in the same style as the
// logo and the floor drawing in docs/brand. They use the theme's CSS variables, so
// they follow light and dark without extra files.

/** A belt with parcels moving along it. Stops moving when the user asks for less motion. */
export function BeltLoader({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 120 28" className={className} aria-hidden="true">
      <defs>
        <clipPath id="belt-loader-clip">
          <rect x="4" y="2" width="112" height="24" rx="12" />
        </clipPath>
      </defs>
      <rect x="4" y="14" width="112" height="10" rx="5" fill="var(--muted)" stroke="var(--border)" />
      <g clipPath="url(#belt-loader-clip)">
        <g className="animate-[belt-move_1.2s_linear_infinite] motion-reduce:animate-none">
          {[-36, 4, 44, 84, 124].map((x, i) => (
            <rect key={x} x={x} y="5" width="12" height="9" rx="2" fill={i === 2 ? "var(--chart-1)" : "var(--muted-foreground)"} opacity={i === 2 ? 1 : 0.55} />
          ))}
        </g>
      </g>
      <circle cx="12" cy="19" r="1.5" fill="var(--muted-foreground)" opacity=".5" />
      <circle cx="108" cy="19" r="1.5" fill="var(--muted-foreground)" opacity=".5" />
    </svg>
  );
}

/** An empty bin at the end of a chute: nothing has been confirmed yet. */
export function EmptyBin({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 160 96" className={className} aria-hidden="true" fill="none" strokeLinecap="round" strokeLinejoin="round">
      <path d="M14 18h30l34 36" stroke="var(--border)" strokeWidth="6" />
      <path d="M14 18h30l34 36" stroke="var(--muted-foreground)" strokeWidth="1.5" strokeDasharray="1 7" opacity=".6" />
      <rect x="64" y="52" width="80" height="34" rx="7" fill="var(--muted)" stroke="var(--muted-foreground)" strokeWidth="2" />
      <rect x="92" y="60" width="24" height="18" rx="3" stroke="var(--muted-foreground)" strokeWidth="1.5" strokeDasharray="3 3" opacity=".7" />
      <path d="M58 90h92" stroke="var(--border)" strokeWidth="2" />
    </svg>
  );
}

/** A parcel that fell off the end of the belt, with an unreadable label. */
export function LostParcel({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 280 170" className={className} aria-hidden="true" fill="none" strokeLinecap="round" strokeLinejoin="round">
      <path d="M8 62h132a14 14 0 0 1 0 28H8" fill="var(--muted)" stroke="var(--muted-foreground)" strokeWidth="2" />
      {[24, 52, 80, 108].map((x) => (
        <rect key={x} x={x} y="68" width="14" height="16" rx="3" fill="var(--background)" opacity=".9" />
      ))}
      <path d="M150 92c14 8 22 24 30 44" stroke="var(--muted-foreground)" strokeWidth="1.5" strokeDasharray="2 6" />
      <g transform="rotate(-14 214 124)">
        <rect x="184" y="98" width="60" height="48" rx="6" fill="var(--chart-1)" opacity=".16" stroke="var(--chart-1)" strokeWidth="2.5" />
        <path d="M184 112h60" stroke="var(--chart-1)" strokeWidth="2" />
        <rect x="200" y="118" width="28" height="20" rx="3" fill="var(--background)" stroke="var(--chart-1)" strokeWidth="1.5" />
        <path d="M210.5 124.5a3.5 3.5 0 1 1 4.5 3.3c-.6.2-1 .8-1 1.4v.8" stroke="var(--chart-1)" strokeWidth="1.8" />
        <circle cx="214" cy="134" r="1" fill="var(--chart-1)" />
      </g>
      <path d="M160 156h112" stroke="var(--border)" strokeWidth="2" />
    </svg>
  );
}
