// What a staffing plan should bring, by the estimate the desk goes on with once it is confirmed. The plan is
// worked out with a simpler picture of the floor, so its own figures would not be the ones the desk shows next.
import { stake } from "@/components/board/shared"
import { api, type Moves, type Overview, type Plan } from "@/lib/api"
import { localInput } from "@/lib/format"
import { givenAt } from "@/lib/given"
import { saved, withOutcome } from "@/lib/outcome"

/** parcels it gets onto their truck, and what will still miss one: the figure in the desk's own heading */
export type Effect = { gain: number; left: number }

const left = (d: Overview) => d.trips.filter((x) => x.on_time === "late" || x.on_time === "stopped").reduce((n, x) => n + stake(x), 0)

async function judge({ as_of, moves, heads, queues }: Pick<Moves, "as_of" | "moves" | "heads" | "queues">): Promise<Effect> {
  const at = localInput(as_of)
  const own = givenAt(at)
  const [d, ...outs] = await Promise.all([api.overview(at), api.outcome(at, own), api.outcome(at, own, { moves, heads, queues, at: as_of })])
  const [now, then] = outs.map((out) => withOutcome(d, out, out.given ?? own))
  return { gain: Math.max(0, saved(then) - saved(now)), left: left(then) }
}

/** The plan with what it should bring; as it came when that cannot be worked out. */
export const withEffect = async (plan: Moves): Promise<Moves> =>
  plan.moves.length ? judge(plan).then((effect) => ({ ...plan, effect }), () => plan) : plan

/** The plan found without being asked, its figures by the same estimate. */
export const asTheDesk = async (plan: Plan): Promise<Plan> =>
  plan.moves.length ? judge(plan).then((x) => ({ ...plan, missed_before: x.left + x.gain, missed_after: x.left }), () => plan) : plan
