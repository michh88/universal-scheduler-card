import { isOffSlot } from "./actions";
import { dayIndexOf, expandDays, parseYmd } from "./days";
import type { Draft } from "./draft";
import { buildPayload, onceDays } from "./draft";
import { DEFAULT_SUN, parseSlotTime, resolveMinutes, type SunEstimates } from "./time";
import type { Action, Schedule } from "./types";

/**
 * The overlap rule (a design choice of this card; the backend has no overlap check).
 * Two schedules clash when they share a device, share a day, their date ranges meet, and any
 * "interval" of one meets an interval of the other (inclusive). An interval runs from a slot that
 * switches something on or sets it up to the next slot of the same schedule. "Off" slots and the
 * last slot of a schedule are single points in time.
 */
export interface Footprint {
  id: string | null;
  name: string;
  enabled: boolean;
  days: Set<number>;
  start: string | null;
  end: string | null;
  devices: Set<string>;
  slots: { at: number; off: boolean }[];
}

export interface Conflict {
  /** The other schedule. */
  id: string | null;
  name: string;
  /** Devices that both schedules touch. */
  devices: string[];
  /** Days both run on (Monday = 0). */
  days: number[];
  /** Minutes after midnight of the two intervals that meet. */
  mine: [number, number];
  theirs: [number, number];
}

type Shape = Pick<
  Schedule,
  "weekdays" | "start_date" | "end_date" | "timeslots" | "repeat_type" | "name" | "enabled"
> & { schedule_id: string | null; next_entries?: number[]; timestamps?: string[] };

function nextStamp(s: Shape): Date | null {
  const idx = s.next_entries?.[0];
  const stamp = idx === undefined ? undefined : s.timestamps?.[idx];
  if (!stamp) return null;
  const d = new Date(stamp);
  return Number.isNaN(d.getTime()) ? null : d;
}

export function footprintOf(s: Shape, sun: SunEstimates = DEFAULT_SUN): Footprint {
  const devices = new Set<string>();
  const slots: { at: number; off: boolean }[] = [];
  for (const t of s.timeslots) {
    for (const a of t.actions as Action[]) if (a.entity_id) devices.add(a.entity_id);
    const time = parseSlotTime(t.start);
    const at = time ? resolveMinutes(time, sun) : null;
    if (at !== null) slots.push({ at, off: isOffSlot(t.actions) });
  }
  slots.sort((a, b) => a.at - b.at);
  let days = expandDays(s.weekdays);
  const daily = s.weekdays.length === 0 || s.weekdays.includes("daily");
  if (s.repeat_type !== "repeat" && daily) {
    // A once-schedule on "daily" runs on one weekday: from its start date, else from its next run.
    const d = s.start_date ? parseYmd(s.start_date) : nextStamp(s);
    if (d) days = new Set([dayIndexOf(d)]);
  }
  return {
    id: s.schedule_id,
    name: s.name ?? "",
    enabled: s.enabled,
    days,
    start: s.start_date,
    end: s.end_date,
    devices,
    slots,
  };
}

export function footprintOfDraft(d: Draft, now: Date, sun: SunEstimates = DEFAULT_SUN): Footprint {
  const p = buildPayload(d, now, sun);
  const f = footprintOf(
    {
      weekdays: p.weekdays,
      start_date: p.start_date,
      end_date: p.end_date,
      timeslots: p.timeslots,
      repeat_type: p.repeat_type,
      name: d.name,
      enabled: true,
      schedule_id: d.scheduleId,
    },
    sun,
  );
  if (d.mode === "once") f.days = onceDays(d, now, sun);
  return f;
}

function intervals(f: Footprint): [number, number][] {
  return f.slots.map((s, i) => {
    const next = f.slots[i + 1];
    return !s.off && next ? [s.at, next.at] : [s.at, s.at];
  });
}

const rangesMeet = (a: Footprint, b: Footprint): boolean => {
  const aStart = a.start ?? "0000-00-00";
  const bStart = b.start ?? "0000-00-00";
  const aEnd = a.end ?? "9999-99-99";
  const bEnd = b.end ?? "9999-99-99";
  return aStart <= bEnd && bStart <= aEnd;
};

/** All clashes between `mine` and the other schedules. Disabled schedules are ignored. */
export function findConflicts(mine: Footprint, others: readonly Footprint[]): Conflict[] {
  const out: Conflict[] = [];
  const mineIv = intervals(mine);
  for (const o of others) {
    if (!o.enabled) continue;
    if (mine.id !== null && o.id === mine.id) continue;
    const devices = [...mine.devices].filter((x) => o.devices.has(x));
    if (devices.length === 0) continue;
    const days = [...mine.days].filter((x) => o.days.has(x)).sort((a, b) => a - b);
    if (days.length === 0) continue;
    if (!rangesMeet(mine, o)) continue;
    const theirs = intervals(o);
    let found: Conflict | null = null;
    for (const a of mineIv) {
      for (const b of theirs) {
        if (a[0] <= b[1] && b[0] <= a[1]) {
          found = { id: o.id, name: o.name, devices, days, mine: a, theirs: b };
          break;
        }
      }
      if (found) break;
    }
    if (found) out.push(found);
  }
  return out;
}
