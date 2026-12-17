import type { DayIndex, WeekdayToken } from "./types";

export const DAY_TOKENS: readonly WeekdayToken[] = [
  "mon",
  "tue",
  "wed",
  "thu",
  "fri",
  "sat",
  "sun",
];
export const DAY_NAMES = [
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
  "Sunday",
];
export const DAY_SHORT = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
export const DAY_LETTER = ["M", "T", "W", "T", "F", "S", "S"];

/** JavaScript's getDay() (Sunday = 0) to Monday = 0. */
export function dayIndexOf(d: Date): DayIndex {
  return ((d.getDay() + 6) % 7) as DayIndex;
}

/** Expand backend weekday tokens to a set of day indexes. An empty list means every day, as in the backend. */
export function expandDays(tokens: readonly WeekdayToken[]): Set<number> {
  const out = new Set<number>();
  if (tokens.length === 0) return new Set([0, 1, 2, 3, 4, 5, 6]);
  for (const t of tokens) {
    if (t === "daily") for (let i = 0; i < 7; i++) out.add(i);
    else if (t === "workday") for (let i = 0; i < 5; i++) out.add(i);
    else if (t === "weekend") {
      out.add(5);
      out.add(6);
    } else {
      const i = DAY_TOKENS.indexOf(t);
      if (i >= 0) out.add(i);
    }
  }
  return out;
}

/**
 * Tokens to write. The card always writes explicit days (or "daily") and never "workday"/"weekend":
 * the backend resolves those through a sensor and drops other days for today (research 01, section 6.3).
 */
export function daysToTokens(days: Iterable<number>): WeekdayToken[] {
  const set = new Set(days);
  if (set.size === 0 || set.size === 7) return ["daily"];
  return DAY_TOKENS.filter((_, i) => set.has(i));
}

export type DaysSummary =
  | { kind: "daily" }
  | { kind: "weekdays" }
  | { kind: "weekends" }
  | { kind: "custom"; days: number[] };

export function summariseDays(days: ReadonlySet<number>): DaysSummary {
  const sorted = [...days].sort((a, b) => a - b);
  const key = sorted.join("");
  if (sorted.length === 7) return { kind: "daily" };
  if (key === "01234") return { kind: "weekdays" };
  if (key === "56") return { kind: "weekends" };
  return { kind: "custom", days: sorted };
}

/** "Every day", "Weekdays", "Weekends", "Mon, Wed, Fri". */
export function describeDays(days: ReadonlySet<number>): string {
  const s = summariseDays(days);
  if (s.kind === "daily") return "Every day";
  if (s.kind === "weekdays") return "Weekdays";
  if (s.kind === "weekends") return "Weekends";
  return s.days.map((i) => DAY_SHORT[i]).join(", ");
}

export function ymd(d: Date): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

export function parseYmd(s: string): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (!m) return null;
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  return ymd(d) === s ? d : null;
}

export function addDays(d: Date, n: number): Date {
  const x = new Date(d.getFullYear(), d.getMonth(), d.getDate());
  x.setDate(x.getDate() + n);
  return x;
}

/**
 * The next calendar date (today included) on which a slot at `minutes` can still happen,
 * on one of `days`. Returns null if `days` is empty.
 */
export function nextOccurrence(now: Date, minutes: number, days: ReadonlySet<number>): Date | null {
  if (days.size === 0) return null;
  const nowMin = now.getHours() * 60 + now.getMinutes();
  for (let i = 0; i < 8; i++) {
    const d = addDays(now, i);
    if (!days.has(dayIndexOf(d))) continue;
    if (i === 0 && minutes <= nowMin) continue;
    return d;
  }
  return null;
}
