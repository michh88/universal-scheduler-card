import { parseYmd } from "./days";
import type { Draft } from "./draft";
import { DEFAULT_SUN, resolveMinutes, type SunEstimates, sameSlotTime } from "./time";

export type IssueCode =
  | "no-slots"
  | "no-actions"
  | "duplicate-time"
  | "no-days"
  | "bad-date"
  | "date-order"
  | "range-on-once"
  | "condition-incomplete";

export interface Issue {
  code: IssueCode;
  /** Index into draft.slots, when the issue belongs to one slot. */
  slot?: number;
}

/** Problems that stop a draft being saved. An empty list means it can be saved. */
export function validateDraft(d: Draft, sun: SunEstimates = DEFAULT_SUN): Issue[] {
  const out: Issue[] = [];
  if (d.slots.length === 0) out.push({ code: "no-slots" });
  d.slots.forEach((s, i) => {
    if (s.actions.length === 0) out.push({ code: "no-actions", slot: i });
    if (s.conditions.some((c) => !c.entity_id || String(c.value) === ""))
      out.push({ code: "condition-incomplete", slot: i });
    for (let j = 0; j < i; j++) {
      const other = d.slots[j];
      if (!other) continue;
      const same =
        sameSlotTime(s.time, other.time) ||
        (resolveMinutes(s.time, sun) !== null &&
          resolveMinutes(s.time, sun) === resolveMinutes(other.time, sun));
      if (same) {
        out.push({ code: "duplicate-time", slot: i });
        break;
      }
    }
  });
  if (d.mode === "weekly" && d.days.length === 0) out.push({ code: "no-days" });
  if (d.mode === "once") {
    if (d.onceDate !== null && parseYmd(d.onceDate) === null) out.push({ code: "bad-date" });
    if (d.startDate || d.endDate) out.push({ code: "range-on-once" });
  } else {
    if (d.startDate !== null && parseYmd(d.startDate) === null) out.push({ code: "bad-date" });
    if (d.endDate !== null && parseYmd(d.endDate) === null) out.push({ code: "bad-date" });
    if (d.startDate && d.endDate && d.startDate > d.endDate) out.push({ code: "date-order" });
  }
  return out;
}
