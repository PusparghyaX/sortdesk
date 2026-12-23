// Shapes of what the FastAPI app returns (app/sortdesk_app/api.py, summary.py).

export type Trip = {
  trip_id: number;
  hub_en: string;
  hub_th: string;
  cutoff: string;
  promised: number;
  not_arrived: number;
  waiting_sort: number;
  sorted: number;
  /** the desk's estimate (tools.on_time): full means more parcels for its destination than it holds */
  on_time: OnTime;
  sorted_by: string | null;
  /** null-ish when the database has no truck capacity */
  capacity?: number;
  left_behind?: number;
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
  until: string | null;
  source: string;
  model: string | null;
  simulated: boolean;
  thread_id: string;
  draft: string | null;
};

export type LateTruck = {
  trip_id: number;
  destination: string;
  destination_en: string;
  planned_departure: string;
  departed_at: string | null;
  late_minutes: number;
  causes: { text: string; source: string }[];
};

export type Summary = {
  shift_start: string;
  shift_end: string;
  as_of: string;
  received: number;
  dispatched: number;
  backlog: number;
  queues: Record<string, number>;
  staffing_gaps: string[];
  late_trucks: LateTruck[];
  /** left with sorted parcels still on the floor, the most left behind first */
  full_trucks: { destination: string; destination_en: string; departed_at: string; capacity: number; left_behind: number }[];
  moves: Move[];
  confirmations: number;
  text: string;
  sources: string[];
  simulated: boolean;
};

export type Health = { first_cutoff: string; last_cutoff: string; simulated: boolean };
export type OutboxRow = { message: string; sent_at: string | null };

/** A refused call. `status` lets the page say why in its own language; the API's words are Thai. */
export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

async function call<T>(url: string, init?: RequestInit): Promise<T> {
  const r = await fetch(url, init);
  const body = await r.json().catch(() => ({}));
  if (!r.ok) throw new ApiError(typeof body.detail === "string" ? body.detail : `HTTP ${r.status}`, r.status);
  return body as T;
}

const post = (body: unknown): RequestInit => ({
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify(body),
});

export const api = {
  health: () => call<Health>("/api/health"),
  ask: (question: string, as_of: string) => call<Answer>("/api/ask", post({ question, as_of })),
  moves: (as_of: string, lang: "th" | "en") => call<Moves>("/api/moves", post({ as_of, lang })),
  plan: (as_of: string) => call<Plan>(`/api/plan?as_of=${encodeURIComponent(as_of)}`),
  causes: (trip_id: number, as_of: string, lang: "th" | "en") =>
    call<{ trip_id: number; causes: string[] }>(`/api/trucks/${trip_id}/causes?as_of=${encodeURIComponent(as_of)}&lang=${lang}`),
  overview: (as_of: string) => call<Overview>(`/api/overview?as_of=${encodeURIComponent(as_of)}`),
  summary: (as_of: string, lang: "th" | "en") => call<Summary>(`/api/summary?as_of=${encodeURIComponent(as_of)}&lang=${lang}`),
  decide: (threadId: string, approve: boolean) =>
    call<{ status: string; outbox_id: number | null }>(`/api/approvals/${threadId}`, post({ approve })),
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
export type Plan = { as_of: string; moves: Move[]; missed_before: number; missed_after: number; until: string }
export type Overview = {
  as_of: string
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
