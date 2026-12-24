// Shapes of what the FastAPI app returns (app/sortdesk_app/api.py, summary.py).

import type { Effect } from "@/lib/plan-effect";
import { counting, givenAt, type Given, type MovesGiven, type OrderGiven } from "@/lib/given";

export type Trip = {
  trip_id: number;
  hub_en: string;
  hub_th: string;
  cutoff: string;
  promised: number;
  not_arrived: number;
  waiting_sort: number;
  /** of those, the ones the line does not reach by the cut-off; null while the sorter is stopped */
  will_miss?: number | null;
  sorted: number;
  /** the desk's estimate (tools.on_time): full means more parcels for its destination than it holds */
  on_time: OnTime;
  sorted_by: string | null;
  /** null-ish when the database has no truck capacity */
  capacity?: number;
  left_behind?: number;
  /** parcels that would miss it without and with the orders confirmed here (lib/outcome.ts) */
  outcome?: { before: number | null; after: number | null };
};
export type OnTime = "late" | "tight" | "ok" | "done" | "short" | "stopped" | "full";

export type NumberSource = { value: string; source: string };

export type Answer = {
  question: string;
  as_of: string;
  text: string;
  trips: Trip[];
  source: string;
  model: string | null;
  kind: "answer" | "refuse" | "out_of_scope";
  numbers: NumberSource[];
  simulated: boolean;
  thread_id: string;
  draft: string | null;
};

export type Move = {
  from_role: string;
  to_role: string;
  people: number;
  hours_before: number | null;
  hours_after: number;
};

export type Moves = {
  as_of: string;
  text: string;
  moves: Move[];
  queues: Record<string, number>;
  heads: Record<string, number>;
  steps: { at: string; heads: Record<string, number> }[]; // the plan: heads per hour, the first after the moves
  missed_before: number; // parcels expected to miss their truck by `until`, if nobody moves
  missed_after: number;
  /** what it should bring by the desk's own estimate (lib/plan-effect.ts) */
  effect?: Effect;
  until: string | null;
  source: string;
  model: string | null;
  simulated: boolean;
  thread_id: string;
  draft: string | null;
};

export type OrderKind = "rush" | "hold" | "extra";
/** What the lead could order for one truck: parcels that stay behind without it and with it. */
export type OrderChoice = { kind: OrderKind; minutes: number; before: number; after: number; slows: number; /** false while the sorter is stopped */ known: boolean };
export type Order = OrderChoice & {
  as_of: string;
  trip_id: number;
  hub_th: string;
  hub_en: string;
  cutoff: string;
  /** of a hold: what stays behind for each number of minutes on offer */
  options: Record<string, number>;
  text: string;
  source: string;
};
/** `given` is what was confirmed when it was worked out */
export type OrderReply = { order: Order; thread_id: string; draft: string; given?: Given };
type OrderAsk = { kind: OrderKind; trip_id: number; as_of: string; minutes: number; lang: "th" | "en"; given?: Given };
/** What was on screen when the lead decided, so that a server that restarted can work it out again. */
export type Seen = { draft: string; as_of: string; lang: "th" | "en"; order?: OrderAsk };
export type Said = { question: string; answer: string };
/** How the confirmed orders should leave the trucks still here: an estimate (outcome.py). */
export type Outcome = {
  trucks: { trip_id: number; cutoff: string; missed: number | null }[];
  boosts: { at: string; until: string; per_min: number }[];
  /** the orders counted, where everyone at the hub shares them */
  given?: Given | null;
};
export type Clock = { now: string; live: boolean; first: string; last: string };

export type LateTruck = {
  trip_id: number;
  destination: string;
  destination_en: string;
  planned_departure: string;
  departed_at: string | null;
  late_minutes: number;
  /** parcels promised to it that are still in the hub */
  still_here: number;
  causes: { text: string; source: string }[];
};

export type Summary = {
  shift_start: string;
  shift_end: string;
  as_of: string;
  received: number;
  dispatched: number;
  backlog: number;
  /** of the backlog, sorted and waiting for its truck */
  ready: number;
  queues: Record<string, number>;
  staffing_gaps: string[];
  late_trucks: LateTruck[];
  /** left with sorted parcels still on the floor, the most left behind first */
  full_trucks: { trip_id: number; destination: string; destination_en: string; departed_at: string; capacity: number; left_behind: number }[];
  moves: Move[];
  confirmations: number;
  text: string;
  sources: string[];
  simulated: boolean;
};

export type HandoverTruck = {
  trip_id: number;
  destination: string;
  destination_en: string;
  cutoff: string;
  planned_departure: string;
  /** null for a truck that never left */
  departed_at: string | null;
  capacity: number | null;
  promised: number;
  /** not sorted at its cut-off */
  missed: number;
  /** promised to it and sorted in time, but the truck was full */
  left_behind: number;
  late_minutes: number;
  causes: { text: string; source: string }[];
};
export type HandoverFigures = { received: number; dispatched: number; backlog: number; trucks: number; on_time: number; missed: number; left_behind: number; /** parcels of the trucks that never left */ not_left: number };
/** One shift for the lead who takes over (handover.py). */
export type Handover = {
  summary: Summary;
  over: boolean;
  figures: HandoverFigures;
  /** the same shift, at the same time, a day earlier */
  day_before: HandoverFigures | null;
  /** the trucks that left in the shift */
  trucks: HandoverTruck[];
  /** the trucks that should have left in it and never did; `missed` is what is still here of their parcels */
  not_left: Omit<HandoverTruck, "departed_at" | "left_behind" | "late_minutes" | "causes">[];
  /** every order given in the shift, of everyone */
  orders: OutboxRow[];
  /** past their cut-off and still here */
  loading: LoadingTruck[];
  next_trucks: Trip[];
  at_doors: { trucks: number; parcels: number; since: string | null };
};

export type OutboxRow = {
  outbox_id: number;
  message: string;
  approved_at: string;
  sent_at: string | null;
  ordered_by?: string | null;
  /** the moment on the floor it was given for */
  at?: string;
  cancelled_at?: string | null;
  /** what was ordered, where the hub's people share it */
  given?: { order: OrderGiven | null; moves: MovesGiven | null } | null;
};

/** What a shift wrote to the next one (notes.py). */
export type ShiftNote = { shift_end: string; note: string; written_by: string; written_at: string; read_by: string | null; read_at: string | null };

export type Role = "lead" | "manager";
export type Account = { account_id: number; username: string; name: string; role: Role; disabled: boolean };
/** Who is looking, and whether signing in is possible here or needed (accounts.py). */
export type Me = { sign_in: boolean; /** whether anybody can sign in yet */ anyone?: boolean; required: boolean; hub: string | null; user: Account | null };

/** Sent when the server no longer knows who this is, so the page asks again. */
export const SIGNED_OUT = "sortdesk:signed-out";

/** A refused call. `status` lets the page say why in its own language; the API's words are Thai. It is 0 when no
 * answer came at all, and NO_ANSWER when what came was not the API's: a proxy's page while the server starts. */
export const NO_ANSWER = 502;
export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    /** which refusal it is, and the moment it speaks of (api.Refused) */
    readonly code?: string,
    readonly at?: string,
  ) {
    super(message);
  }
}

async function call<T>(url: string, init?: RequestInit): Promise<T> {
  const r = await fetch(url, init).catch(() => {
    throw new ApiError("no connection", 0);
  });
  const body = await r.json().catch(() => {
    if (r.ok) throw new ApiError("not JSON", NO_ANSWER);
    return {};
  });
  if (r.status === 401 && url !== "/api/login") window.dispatchEvent(new Event(SIGNED_OUT));
  if (!r.ok) throw new ApiError(typeof body?.detail === "string" ? body.detail : `HTTP ${r.status}`, r.status, body?.code, body?.at);
  return body as T;
}

const post = (body: unknown, method = "POST"): RequestInit => ({
  method,
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify(body),
});

export const api = {
  clock: () => call<Clock>("/api/clock"),
  ask: (question: string, as_of: string, history: Said[]) => call<Answer>("/api/ask", post({ question, as_of, history })),
  order: async (ask: OrderAsk): Promise<OrderReply> => {
    const given = givenAt(ask.as_of);
    return { ...(await call<OrderReply>("/api/orders", post({ ...ask, given }))), given };
  },
  outcome: (as_of: string, given: Given, plan?: MovesGiven) => call<Outcome>("/api/outcome", post({ as_of, ...given, plan })),
  /** the message that calls an order off; it is only queued once the lead has read it */
  cancelOrder: (x: { outbox_id: number; as_of: string; lang: "th" | "en"; order?: OrderGiven; moves?: MovesGiven; confirm: boolean }) =>
    call<{ text: string; at: string; outbox_id: number | null }>("/api/orders/cancel", post(x)),
  choices: (trip_id: number, as_of: string) => call<OrderChoice[]>(`/api/trucks/${trip_id}/orders`, post({ as_of, ...givenAt(as_of) })),
  moves: (as_of: string, lang: "th" | "en") => call<Moves>("/api/moves", post({ as_of, lang })),
  plan: (as_of: string) => call<Plan>(`/api/plan?as_of=${encodeURIComponent(as_of)}`),
  causes: (trip_id: number, as_of: string, lang: "th" | "en") =>
    call<{ trip_id: number; causes: string[] }>(`/api/trucks/${trip_id}/causes?as_of=${encodeURIComponent(as_of)}&lang=${lang}`),
  overview: (as_of: string) => call<Overview>(`/api/overview?as_of=${encodeURIComponent(as_of)}`),
  summary: (as_of: string, lang: "th" | "en") => call<Summary>(`/api/summary?as_of=${encodeURIComponent(as_of)}&lang=${lang}`),
  handover: (as_of: string, lang: "th" | "en") => call<Handover>(`/api/handover?as_of=${encodeURIComponent(as_of)}&lang=${lang}`),
  decide: (threadId: string, approve: boolean, seen: Seen) =>
    call<{ status: string; outbox_id: number | null }>(`/api/approvals/${threadId}`, post({ approve, seen, given: counting() })),
  me: () => call<Me>("/api/me"),
  login: (username: string, password: string) => call<Account>("/api/login", post({ username, password })),
  logout: () => call<unknown>("/api/logout", post({})),
  changePassword: (old: string, next: string) => call<Account>("/api/me/password", post({ old, new: next })),
  accounts: () => call<Account[]>("/api/accounts"),
  addAccount: (x: { username: string; name: string; role: Role; password: string }) => call<Account>("/api/accounts", post(x)),
  changeAccount: (id: number, to: Partial<{ name: string; role: Role; disabled: boolean; password: string }>) => call<Account>(`/api/accounts/${id}`, post(to, "PATCH")),
  nameHub: (name: string) => call<unknown>("/api/hub", post({ name }, "PUT")),
  note: (end: string) => call<ShiftNote | null>(`/api/handover/note?shift_end=${encodeURIComponent(end)}`),
  writeNote: (shift_end: string, note: string, seen: string | null) => call<ShiftNote>("/api/handover/note", post({ shift_end, note, seen }, "PUT")),
  readNote: (shift_end: string, seen: string) => call<ShiftNote | null>("/api/handover/note/read", post({ shift_end, seen })),
  outbox: () => call<OutboxRow[]>("/api/outbox"),
};

/** The shift every 5 minutes from its start, the last point at the chosen time. */
export type FlowPoint = { at: string; received: number; sorted: number; dispatched: number; waiting: number }
export type Outage = { start: string; end: string; ongoing: boolean; state: "down" | "slow" }
export type Board = {
  flow: FlowPoint[]
  /** parcels the plan expected to arrive by now */
  forecast: number
  /** parcels promised to trucks that should have left by now, 10 minutes of grace included */
  due_out: number
  /** sorted, not yet on a truck */
  to_load: number
  /** waiting to be sorted at this minute yesterday */
  waiting_yesterday: number
  planned_heads: Record<string, number>
  outages: Outage[]
  /** parcels a minute the people moved here should add (lib/outcome.ts) */
  boost?: number
  /** events of the shift to the second: [seconds after the shift start, count] */
  ticks: Record<"arrive" | "unload" | "induct" | "sort" | "depart", [number, number][]>
  /** waiting to be sorted every 5 minutes through the whole of the same shift yesterday */
  yesterday?: number[]
}
/** An inbound truck at a dock with parcels still on it, or one due soon. Times after `as_of` are null. */
export type InboundTruck = {
  trip_id: number
  origin_code: string
  planned_arrival: string
  arrived_at: string | null
  dock: string | null
  unload_start: string | null
  parcel_count: number
  unloaded: number
}
/** An outbound truck past its cut-off that has not left. `unsorted` of its parcels miss it. */
export type LoadingTruck = {
  trip_id: number
  hub_en: string
  hub_th: string
  cutoff: string
  planned_departure: string
  /** null when the database has no truck capacity */
  capacity: number | null
  promised: number
  unsorted: number
}
/** What moving people would do, without a draft to confirm. */
export type Plan = { as_of: string; moves: Move[]; missed_before: number; missed_after: number; until: string; heads: Record<string, number>; queues: Record<string, number>; /** to clear each queue with who is there now; null when nobody is */ hours?: Record<string, number | null>; /** minutes until a parcel that comes in now is sorted; null when nobody can say */ wait?: number | null; /** parcels an hour the people there can sort, when they all have work */ can?: number | null }
export type Overview = {
  as_of: string
  /** the newest scan, where scans arrive as they happen; null anywhere else */
  last_scan?: string | null
  summary: Summary
  trips: Trip[]
  loading: LoadingTruck[]
  inbound: InboundTruck[]
  /** every inbound truck whose unloading has not started */
  at_doors: { trucks: number; parcels: number; since: string | null }
  heads: Record<string, number>
  board: Board
  simulated: boolean
}
