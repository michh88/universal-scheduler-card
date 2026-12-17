import { dayIndexOf, daysToTokens, expandDays, nextOccurrence, parseYmd, ymd } from "./days";
import {
  DEFAULT_SUN,
  formatSlotTime,
  parseSlotTime,
  resolveMinutes,
  type SlotTime,
  type SunEstimates,
} from "./time";
import type { Action, Condition, EditPayload, Schedule, SchedulePayload, Timeslot } from "./types";

export interface DraftSlot {
  time: SlotTime;
  actions: Action[];
  conditions: Condition[];
  conditionType: "and" | "or";
  trackConditions: boolean;
  /** Kept so that an edit never silently drops a slot window the backend already has. */
  stop: string | null;
}

/** What the editor works on. Pure data: no Home Assistant objects. */
export interface Draft {
  /** Set when editing an existing schedule. */
  scheduleId: string | null;
  name: string;
  mode: "weekly" | "once";
  /** Monday = 0. For "once" this is optional (none = the next time the slot comes round). */
  days: number[];
  /** "once" on one calendar date (YYYY-MM-DD), instead of days. */
  onceDate: string | null;
  /** After running once, keep the schedule switched off instead of removing it. */
  keepOff: boolean;
  /** Weekly only: only between these dates (inclusive). */
  startDate: string | null;
  endDate: string | null;
  slots: DraftSlot[];
  /** Left untouched on edit. */
  tags: string[] | null;
}

export function emptyDraft(): Draft {
  return {
    scheduleId: null,
    name: "",
    mode: "weekly",
    days: [0, 1, 2, 3, 4, 5, 6],
    onceDate: null,
    keepOff: false,
    startDate: null,
    endDate: null,
    slots: [],
    tags: null,
  };
}

export function newSlot(time: SlotTime, actions: Action[] = [], like?: DraftSlot): DraftSlot {
  return {
    time,
    actions,
    conditions: like ? like.conditions.map((c) => ({ ...c })) : [],
    conditionType: like?.conditionType ?? "and",
    trackConditions: like?.trackConditions ?? false,
    stop: null,
  };
}

/** Read a stored schedule into a draft. Unknown values are kept so a re-save changes nothing. */
export function draftFromSchedule(s: Schedule): Draft {
  const once = s.repeat_type !== "repeat";
  const slots: DraftSlot[] = s.timeslots.map((t) => ({
    time: parseSlotTime(t.start) ?? { kind: "clock", minutes: 0 },
    actions: t.actions.map((a) => ({ ...a })),
    conditions: (t.conditions ?? []).map((c) => ({ ...c })),
    conditionType: t.condition_type === "or" ? "or" : "and",
    trackConditions: t.track_conditions === true,
    stop: t.stop ?? null,
  }));
  const base: Draft = {
    scheduleId: s.schedule_id,
    name: s.name ?? "",
    mode: once ? "once" : "weekly",
    days: [],
    onceDate: null,
    keepOff: s.repeat_type === "pause",
    startDate: null,
    endDate: null,
    slots,
    tags: s.tags,
  };
  if (!once) {
    base.days = [...expandDays(s.weekdays)].sort((a, b) => a - b);
    base.startDate = s.start_date;
    base.endDate = s.end_date;
    return base;
  }
  if (s.start_date && s.start_date === s.end_date) {
    base.onceDate = s.start_date;
    return base;
  }
  const isDaily = s.weekdays.length === 0 || s.weekdays.includes("daily");
  base.days = isDaily ? [] : [...expandDays(s.weekdays)].sort((a, b) => a - b);
  return base;
}

export function sortedSlots(d: Draft, sun: SunEstimates = DEFAULT_SUN): DraftSlot[] {
  const key = (s: DraftSlot) => resolveMinutes(s.time, sun) ?? Number.MAX_SAFE_INTEGER;
  return [...d.slots].sort((a, b) => key(a) - key(b));
}

function slotPayload(s: DraftSlot): Timeslot {
  const t: Timeslot = { start: formatSlotTime(s.time), actions: s.actions.map((a) => ({ ...a })) };
  if (s.stop) t.stop = s.stop;
  if (s.conditions.length > 0) {
    t.conditions = s.conditions.map((c) => ({ ...c }));
    t.condition_type = s.conditionType;
    t.track_conditions = s.trackConditions;
  }
  return t;
}

/**
 * Dates the backend needs for a "runs once" schedule. NEEDS-LIVE-TEST: the mapping comes from reading the
 * component source (research 05, section 6), it has not been observed on a real instance yet.
 */
function onceDates(d: Draft, now: Date, sun: SunEstimates) {
  if (d.onceDate) return { weekdays: daysToTokens([]), start: d.onceDate, end: d.onceDate };
  const first = sortedSlots(d, sun)
    .map((s) => resolveMinutes(s.time, sun))
    .find((m): m is number => m !== null);
  const at = first ?? 0;
  if (d.days.length === 0) {
    // No dates at all: a "single" schedule deletes itself after its last slot, so it runs the next time
    // the slot comes round. Leaving the dates out also avoids the reported one-day-period slot bug (research 07).
    return { weekdays: daysToTokens([]), start: null, end: null };
  }
  const dates = d.days
    .map((day) => nextOccurrence(now, at, new Set([day])))
    .filter((x): x is Date => x !== null)
    .sort((a, b) => a.getTime() - b.getTime());
  const firstDate = dates[0];
  const lastDate = dates[dates.length - 1];
  return {
    weekdays: daysToTokens(d.days),
    start: firstDate ? ymd(firstDate) : null,
    end: lastDate ? ymd(lastDate) : null,
  };
}

/**
 * Draft to backend body. Always sends start_date and end_date (an `edit` that omits them resets them),
 * always sorts slots ascending, always writes `HH:MM:SS`.
 */
export function buildPayload(
  d: Draft,
  now: Date,
  sun: SunEstimates = DEFAULT_SUN,
): SchedulePayload | EditPayload {
  const timeslots = sortedSlots(d, sun).map(slotPayload);
  let body: SchedulePayload;
  if (d.mode === "weekly") {
    body = {
      weekdays: daysToTokens(d.days),
      start_date: d.startDate,
      end_date: d.endDate,
      timeslots,
      repeat_type: "repeat",
    };
  } else {
    const o = onceDates(d, now, sun);
    body = {
      weekdays: o.weekdays,
      start_date: o.start,
      end_date: o.end,
      timeslots,
      repeat_type: d.keepOff ? "pause" : "single",
    };
  }
  const name = d.name.trim();
  if (d.scheduleId !== null) {
    // An empty string clears the name; `null` would raise an error in the backend.
    return { ...body, name, schedule_id: d.scheduleId };
  }
  if (name !== "") body.name = name;
  return body;
}

/** The weekday that a once-schedule will actually run on (used by the overlap check). */
export function onceDays(d: Draft, now: Date, sun: SunEstimates = DEFAULT_SUN): Set<number> {
  if (d.onceDate) {
    const date = parseYmd(d.onceDate);
    return date ? new Set([dayIndexOf(date)]) : new Set();
  }
  if (d.days.length > 0) return new Set(d.days);
  const first = sortedSlots(d, sun)
    .map((s) => resolveMinutes(s.time, sun))
    .find((m): m is number => m !== null);
  const next = nextOccurrence(now, first ?? 0, new Set([0, 1, 2, 3, 4, 5, 6]));
  return next ? new Set([dayIndexOf(next)]) : new Set();
}

/** A stored schedule as a fresh "add" body (used by Undo after a delete, and by Duplicate). Keeps the exact stored values. */
export function payloadFromSchedule(s: Schedule): SchedulePayload {
  const body: SchedulePayload = {
    weekdays: [...s.weekdays],
    start_date: s.start_date,
    end_date: s.end_date,
    timeslots: s.timeslots.map((t) => {
      const out: Timeslot = {
        start: t.start,
        actions: t.actions.map((a) => ({
          ...a,
          ...(a.service_data ? { service_data: { ...a.service_data } } : {}),
        })),
      };
      if (t.stop) out.stop = t.stop;
      if (t.conditions && t.conditions.length > 0) {
        out.conditions = t.conditions.map((c) => ({ ...c }));
        out.condition_type = t.condition_type ?? "and";
        out.track_conditions = t.track_conditions === true;
      }
      return out;
    }),
    repeat_type: s.repeat_type,
  };
  if (s.name) body.name = s.name;
  if (s.tags.length > 0) body.tags = [...s.tags];
  return body;
}
