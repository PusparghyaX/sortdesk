// The assistant's character: the orange parcel from the middle of the logo, awake. Its eyes are two bars of a
// barcode; the lid sits on a seam of light that says what it is doing. Orange here always means "the assistant".
import { useEffect, useId, useState, type CSSProperties } from "react"
import "./mascot.css"

export type MascotState = "idle" | "listening" | "thinking" | "alert" | "done" | "sleep"

/** `alert` and `done` are moments, not moods: they play once and settle into these. */
type Pose = MascotState | "focus"
const SETTLES: Partial<Record<Pose, [Pose, number]>> = { alert: ["focus", 620], done: ["idle", 1700] }

const LID = "M2.5 14.7V15.1C2.5 5.2 5.2 2.5 15.1 2.5H32.9C42.8 2.5 45.5 5.2 45.5 15.1V14.7Q45.5 15.4 44.8 15.4H3.2Q2.5 15.4 2.5 14.7Z"
const FRONT = "M3.2 16.6H44.8Q45.5 16.6 45.5 17.3V32.9C45.5 42.8 42.8 45.5 32.9 45.5H15.1C5.2 45.5 2.5 42.8 2.5 32.9V17.3Q2.5 16.6 3.2 16.6Z"
const WHOLE = "M15.1 2.5H32.9C42.8 2.5 45.5 5.2 45.5 15.1V32.9C45.5 42.8 42.8 45.5 32.9 45.5H15.1C5.2 45.5 2.5 42.8 2.5 32.9V15.1C2.5 5.2 5.2 2.5 15.1 2.5Z"

function usePose(state: MascotState): { pose: Pose; scanning: boolean } {
  const [pose, setPose] = useState<Pose>(state)
  const [scanning, setScanning] = useState(state === "thinking")
  useEffect(() => {
    setPose(state)
    const next = SETTLES[state]
    if (!next) return
    const timer = setTimeout(() => setPose(next[0]), next[1])
    return () => clearTimeout(timer)
  }, [state])
  // the scan runs on a little after thinking ends, so its swing can die down instead of being cut
  useEffect(() => {
    if (state === "thinking") return setScanning(true)
    const timer = setTimeout(() => setScanning(false), 500)
    return () => clearTimeout(timer)
  }, [state])
  return { pose, scanning }
}

function Eye({ x, id }: { x: number; id: string }) {
  return (
    <g transform={`translate(${x} 28.5)`}>
      <g className="mascot-open">
        <g className="mascot-blink">
          <rect className="mascot-bar" x={-2.3} y={-7.5} width={4.6} height={15} rx={2.3} fill={`url(#${id}eye)`} />
          <rect className="mascot-fine" x={-0.9} y={-6} width={1.8} height={2.8} rx={0.9} fill="#fff" opacity={0.62} />
        </g>
      </g>
      <path className="mascot-smile" d="M-4 0.9C-2.7 -1.9 2.7 -1.9 4 0.9" />
      <path className="mascot-lash" d="M-3.8 0.6C-2 1.8 2 1.8 3.8 0.6" />
    </g>
  )
}

/**
 * Decorative: say the state in words next to it. `look` points the eyes, -1..1 on each axis (y grows downwards).
 * Below 28px it draws itself without the seam, the glints and the edges.
 */
export function Mascot({
  state = "idle",
  look,
  className = "size-6",
}: {
  state?: MascotState
  look?: { x: number; y: number }
  className?: string
}) {
  const uid = useId()
  const id = `m${uid.replace(/:/g, "")}`
  const { pose, scanning } = usePose(state)
  // two of them on one screen must not blink together
  const offset = Array.from(uid).reduce((sum, c) => (sum * 31 + c.charCodeAt(0)) % 130, 7) / 10
  const clamp = (v: number) => Math.max(-1, Math.min(1, v))
  const style = {
    "--m-x": look ? clamp(look.x) : 0,
    "--m-y": look ? clamp(look.y) : 0,
    "--m-offset": `-${offset}s`,
  } as CSSProperties
  return (
    <span className={`mascot ${className}`} data-pose={pose} data-scan={scanning || undefined} style={style} aria-hidden="true">
      <svg viewBox="0 0 48 48">
        <defs>
          <linearGradient id={`${id}lid`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" className="mascot-c1" />
            <stop offset="1" className="mascot-c2" />
          </linearGradient>
          <linearGradient id={`${id}front`} x1=".35" y1="0" x2=".6" y2="1">
            <stop offset="0" className="mascot-c3" />
            <stop offset=".45" className="mascot-c4" />
            <stop offset="1" className="mascot-c5" />
          </linearGradient>
          <linearGradient id={`${id}whole`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" className="mascot-c1" />
            <stop offset=".3" className="mascot-c2" />
            <stop offset=".3" className="mascot-c4" />
            <stop offset=".5" className="mascot-c4" />
            <stop offset="1" className="mascot-c5" />
          </linearGradient>
          <radialGradient id={`${id}key`} cx=".28" cy="0" r=".75">
            <stop offset="0" stopColor="#ffc48a" stopOpacity=".28" />
            <stop offset="1" stopColor="#ffc48a" stopOpacity="0" />
          </radialGradient>
          <linearGradient id={`${id}side`}>
            <stop offset="0" stopColor="#7a2400" stopOpacity=".14" />
            <stop offset=".14" stopColor="#7a2400" stopOpacity="0" />
            <stop offset=".8" stopColor="#7a2400" stopOpacity="0" />
            <stop offset="1" stopColor="#7a2400" stopOpacity=".2" />
          </linearGradient>
          <linearGradient id={`${id}rim`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="#fff" stopOpacity=".5" />
            <stop offset=".8" stopColor="#fff" stopOpacity="0" />
          </linearGradient>
          <linearGradient id={`${id}bounce`} x1="0" y1="0" x2="0" y2="1">
            <stop offset=".6" stopColor="#ffb98c" stopOpacity="0" />
            <stop offset="1" stopColor="#ffb98c" stopOpacity=".55" />
          </linearGradient>
          <linearGradient id={`${id}eye`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="#0d0704" />
            <stop offset="1" stopColor="#2e1a10" />
          </linearGradient>
          <linearGradient id={`${id}beam`}>
            <stop offset="0" stopColor="#ff7a24" stopOpacity="0" />
            <stop offset=".24" stopColor="#ff8f3c" stopOpacity=".9" />
            <stop offset=".5" stopColor="#fff6ea" />
            <stop offset=".76" stopColor="#ff8f3c" stopOpacity=".9" />
            <stop offset="1" stopColor="#ff7a24" stopOpacity="0" />
          </linearGradient>
          <radialGradient id={`${id}spill`} cx=".5" cy="0" r=".5" gradientTransform="matrix(1 0 0 2 0 0)">
            <stop offset="0" stopColor="#ffe2c4" stopOpacity=".6" />
            <stop offset="1" stopColor="#ffe2c4" stopOpacity="0" />
          </radialGradient>
          <clipPath id={`${id}slot`}>
            <rect x="3" y="11" width="42" height="7" />
          </clipPath>
        </defs>
        <g className="mascot-breathe">
          <g className="mascot-body">
            <path className="mascot-plain" d={WHOLE} fill={`url(#${id}whole)`} />
            <g className="mascot-fine">
              <g clipPath={`url(#${id}slot)`}>
                <rect x="3" y="11" width="42" height="7" fill="#2a1006" />
                <rect className="mascot-glow" x="3" y="11" width="42" height="7" fill={`url(#${id}beam)`} />
                <g className="mascot-beam">
                  <rect className="mascot-run" x="13" y="11" width="22" height="7" fill={`url(#${id}beam)`} />
                </g>
              </g>
              <g className="mascot-lid">
                <path d={LID} fill={`url(#${id}lid)`} />
                <path d={LID} fill={`url(#${id}side)`} />
                <path d="M20 2.5H28V15.4H20Z" fill="#fff" opacity=".17" />
                <path d="M3 14.8C3 5.6 5.6 3 15.1 3H32.9C42.4 3 45 5.6 45 14.8" fill="none" stroke={`url(#${id}rim)`} strokeWidth=".8" />
              </g>
              <path d={FRONT} fill={`url(#${id}front)`} />
              <path d={FRONT} fill={`url(#${id}key)`} />
              <path d={FRONT} fill={`url(#${id}side)`} />
              <rect className="mascot-spill" x="4" y="16.6" width="40" height="9" fill={`url(#${id}spill)`} />
              <path d="M3.4 17H44.6" stroke="#fff" strokeWidth=".7" opacity=".35" />
              <path d="M3 30V32.9C3 42.4 5.6 45 15.1 45H32.9C42.4 45 45 42.4 45 32.9V30" fill="none" stroke={`url(#${id}bounce)`} strokeWidth=".8" />
            </g>
            <path className="mascot-dim" d={WHOLE} fill="#1a0b04" />
            <g className="mascot-eyes">
              <g className="mascot-run">
                <Eye x={17.5} id={id} />
                <Eye x={30.5} id={id} />
              </g>
            </g>
          </g>
        </g>
      </svg>
    </span>
  )
}

export default Mascot
