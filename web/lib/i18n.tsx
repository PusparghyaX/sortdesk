"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useSyncExternalStore } from "react";

export type Lang = "th" | "en";

// UI labels only. Answers, drafts and the shift summary text are written by the API in Thai.
const dict = {
  simulated: { th: "ข้อมูลจำลอง", en: "Simulated data" },
  data_range: { th: "ข้อมูล {from} ถึง {to}", en: "Data {from} to {to}" },
  db_down: { th: "ต่อฐานข้อมูลไม่ได้: {why}", en: "Cannot reach the database: {why}" },
  as_of: { th: "ณ เวลา", en: "As of" },
  as_of_hint: { th: "เวลาประเทศไทย ระบบไม่อ่านข้อมูลหลังเวลานี้", en: "Bangkok time. Nothing after this time is read." },
  lang: { th: "ภาษา", en: "Language" },
  theme: { th: "สลับโหมดสว่าง/มืด", en: "Toggle light/dark" },
  tab_ask: { th: "รถเสี่ยง", en: "Trucks" },
  tab_moves: { th: "ย้ายคน", en: "Move people" },
  tab_summary: { th: "สรุปปลายกะ", en: "Shift summary" },
  question: { th: "คำถาม", en: "Question" },
  question_default: { th: "รถเที่ยวไหนเสี่ยงออกไม่ทันรอบ เพราะอะไร", en: "Which truck is at risk of missing its cut-off, and why?" },
  ask: { th: "ถาม", en: "Ask" },
  asking: { th: "กำลังดูข้อมูล…", en: "Reading the data…" },
  suggest_moves: { th: "เสนอการย้ายคน", en: "Suggest moves" },
  suggest_hint: {
    th: "ดูคิวแต่ละสถานีกับคนที่อยู่ตอนนี้ แล้วเสนอว่าจะย้ายใครไปไหน ระบบไม่ย้ายให้เอง",
    en: "Looks at each station's queue and who is there, then suggests who to move. Nothing moves by itself.",
  },
  load_summary: { th: "สร้างสรุป", en: "Build summary" },
  summary_hint: {
    th: "กะที่กำลังวิ่ง หรือกะที่เพิ่งจบถ้าเวลาตรงกับ 07:00 / 15:00 / 23:00",
    en: "The running shift, or the one that just ended when the time is 07:00 / 15:00 / 23:00.",
  },
  failed: { th: "ทำไม่สำเร็จ: {why}", en: "Failed: {why}" },
  answer_by_sql: { th: "ตอบจาก SQL ไม่ใช้โมเดล", en: "Answered from SQL, no model" },
  answer_by_model: { th: "ตอบโดย {model}", en: "Answered by {model}" },
  figures_from: { th: "ตัวเลขจาก", en: "Figures from" },
  where_numbers: { th: "ตัวเลขในคำตอบมาจากไหน", en: "Where the numbers come from" },
  number: { th: "ตัวเลข", en: "Number" },
  table: { th: "ตารางที่มา", en: "Source table" },
  trucks_title: { th: "รถที่กำลังจะตัดรอบ", en: "Trucks about to cut off" },
  col_dest: { th: "ปลายทาง", en: "Destination" },
  col_cutoff: { th: "ตัดรอบ", en: "Cut-off" },
  col_promised: { th: "ต้องขึ้นรถ", en: "To load" },
  col_waiting: { th: "รอคัด", en: "Waiting" },
  col_not_arrived: { th: "ยังไม่ถึง", en: "Not arrived" },
  col_sorted: { th: "คัดแล้ว", en: "Sorted" },
  col_share: { th: "สัดส่วนรอคัด", en: "Waiting share" },
  risk_high: { th: "เสี่ยงสูง", en: "High risk" },
  risk_mid: { th: "เฝ้าดู", en: "Watch" },
  risk_ok: { th: "ปกติ", en: "OK" },
  parcels: { th: "ชิ้น", en: "parcels" },
  waiting_for: { th: "รอคัด · รถไป{hub}", en: "Waiting · truck to {hub}" },
  of_promised: { th: "จาก {n} ชิ้น", en: "of {n} parcels" },
  not_arrived_for: { th: "ยังไม่ถึงศูนย์ · รถไป{hub}", en: "Not yet at the hub · truck to {hub}" },
  cutoff_for: { th: "ตัดรอบ · รถไป{hub}", en: "Cut-off · truck to {hub}" },
  no_truck: { th: "ไม่มีรถตัดรอบในช่วงนี้", en: "No truck cuts off in this window" },
  stage_unload: { th: "ขนลง", en: "Unload" },
  stage_induct: { th: "ป้อนสายพาน", en: "Induct" },
  stage_manual_sort: { th: "คัดมือ", en: "Manual sort" },
  stage_load: { th: "ขึ้นรถ", en: "Load" },
  queue_of: { th: "คิว{stage}", en: "{stage} queue" },
  heads_now: { th: "คนตอนนี้ {n}", en: "{n} people now" },
  after_move: { th: "หลังย้าย {n} คน", en: "{n} after moves" },
  draft_title: { th: "ร่างข้อความถึงทีมหน้างาน", en: "Draft message to the floor team" },
  waiting_confirm: { th: "รอคุณยืนยัน", en: "Needs your confirmation" },
  confirm: { th: "ยืนยัน", en: "Confirm" },
  cancel: { th: "ยกเลิก", en: "Cancel" },
  confirmed_msg: { th: "ยืนยันแล้ว เก็บเข้าคิว ยังไม่ได้ส่งออก", en: "Confirmed and queued. Nothing is sent out yet." },
  cancelled_msg: { th: "ยกเลิกแล้ว ไม่มีอะไรถูกส่ง", en: "Cancelled. Nothing was sent." },
  outbox_title: { th: "ข้อความที่ยืนยันแล้ว", en: "Confirmed messages" },
  outbox_note: { th: "เก็บในคิว ยังไม่ได้ต่อ LINE", en: "Held in a queue, LINE is not connected" },
  none_yet: { th: "ยังไม่มี", en: "None yet" },
  outbox_empty_hint: { th: "ยืนยันการย้ายคนแล้ว ข้อความจะมาอยู่ตรงนี้", en: "Confirmed moves will show up here" },
  lost_title: { th: "พัสดุชิ้นนี้หลงทาง", en: "This parcel got lost" },
  lost_body: { th: "ไม่มีหน้านี้ในระบบ ลองกลับไปที่หน้าหลัก", en: "There is no page here. Go back to the desk." },
  lost_back: { th: "กลับหน้าหลัก", en: "Back to the desk" },
  shift: { th: "กะ {from}–{to}", en: "Shift {from}–{to}" },
  shift_partial: { th: "นับถึง {at} กะยังไม่จบ", en: "Counted to {at}, shift not over" },
  s_in: { th: "เข้า", en: "In" },
  s_out: { th: "ออก", en: "Out" },
  s_backlog: { th: "ค้างในศูนย์", en: "Backlog" },
  s_late: { th: "รถออกช้า", en: "Late trucks" },
  s_in_note: { th: "มาถึงศูนย์ในกะนี้", en: "Arrived in this shift" },
  s_out_note: { th: "ออกจากศูนย์แล้ว", en: "Left the hub" },
  s_backlog_note: { th: "ยังไม่ออกจากศูนย์", en: "Not yet out of the hub" },
  s_late_note: { th: "ช้าเกิน 10 นาที", en: "More than 10 min late" },
  trips: { th: "เที่ยว", en: "trips" },
  backlog_by_stage: { th: "ค้างตามสถานี", en: "Backlog by stage" },
  late_title: { th: "รถออกช้าและสาเหตุ", en: "Late trucks and causes" },
  col_planned: { th: "ตามแผน", en: "Planned" },
  col_left: { th: "ออกจริง", en: "Left" },
  col_late: { th: "ช้า (นาที)", en: "Late (min)" },
  col_causes: { th: "สาเหตุที่ข้อมูลบอกได้", en: "Causes the data shows" },
  not_left: { th: "ยังไม่ออก", en: "Not left" },
  no_late: { th: "ไม่มีรถออกช้า", en: "No late trucks" },
  no_cause: { th: "ข้อมูลที่มีไม่ได้บอกสาเหตุ", en: "The data gives no cause" },
  staffing_title: { th: "คนน้อยกว่าแผนในกะนี้", en: "Fewer people than planned this shift" },
  moves_title: { th: "การย้ายคนที่ยืนยันแล้ว", en: "Confirmed moves" },
  moves_none: { th: "ไม่มีการยืนยันย้ายคนในกะนี้", en: "No moves confirmed this shift" },
  moves_count: { th: "{n} ครั้ง", en: "{n} confirmations" },
  people: { th: "{n} คน", en: "{n} people" },
  sources: { th: "ที่มาของตัวเลข", en: "Sources" },
  full_text: { th: "ข้อความสรุป (คัดลอกไปวางได้)", en: "Summary text (copy and paste)" },
  copy: { th: "คัดลอก", en: "Copy" },
  copied: { th: "คัดลอกแล้ว", en: "Copied" },
  stale: {
    th: "กะนี้มีการยืนยันย้ายคนที่คำแนะนำนี้ไม่ได้นับ กดเสนอใหม่",
    en: "A move was confirmed in this shift that this suggestion did not count. Suggest again.",
  },
  hint_try: { th: "ลองถาม", en: "Try" },
  q1: { th: "รถเที่ยวไหนเสี่ยงออกไม่ทันรอบ เพราะอะไร", en: "Which truck is at risk of missing its cut-off, and why?" },
  q2: { th: "รถไปขอนแก่นต้องขึ้นของทั้งหมดกี่ชิ้น", en: "How many parcels must the Khon Kaen truck load in total?" },
  q3: { th: "ตอนนี้คิวป้อนสายพานมีกี่ชิ้น", en: "How many parcels are in the induct queue now?" },
} as const;

export type Key = keyof typeof dict;
type Vars = Record<string, string | number>;

type Ctx = { lang: Lang; setLang: (l: Lang) => void; t: (key: Key, vars?: Vars) => string };
const I18n = createContext<Ctx | null>(null);

const listeners = new Set<() => void>();
const subscribe = (fn: () => void) => {
  listeners.add(fn);
  return () => void listeners.delete(fn);
};
const stored = (): Lang => (localStorage.getItem("lang") === "en" ? "en" : "th");

export function I18nProvider({ children }: { children: React.ReactNode }) {
  // the saved choice is an outside store, so the first render matches the exported page (Thai)
  const lang = useSyncExternalStore(subscribe, stored, () => "th" as Lang);
  useEffect(() => {
    document.documentElement.lang = lang;
  }, [lang]);

  const setLang = useCallback((l: Lang) => {
    localStorage.setItem("lang", l);
    listeners.forEach((fn) => fn());
  }, []);
  const t = useCallback(
    (key: Key, vars: Vars = {}) =>
      dict[key][lang].replace(/\{(\w+)\}/g, (_, name: string) => String(vars[name] ?? "")),
    [lang],
  );
  const value = useMemo(() => ({ lang, setLang, t }), [lang, setLang, t]);
  return <I18n.Provider value={value}>{children}</I18n.Provider>;
}

export function useI18n(): Ctx {
  const ctx = useContext(I18n);
  if (!ctx) throw new Error("I18nProvider is missing");
  return ctx;
}
