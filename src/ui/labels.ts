import {
  type Choice,
  capsOf,
  type DeviceCaps,
  dayIndexOf,
  describeDays,
  devicesOf,
  displaySlotTime,
  displayTime,
  domainOf,
  expandDays,
  type HassState,
  isOffSlot,
  nextRun,
  parseActions,
  parseSlotTime,
  parseYmd,
  resolveMinutes,
  type Schedule,
  summariseDays,
} from "../core";
import type { IconName } from "./icons";

/** Text and icon choices for rows and the editor. Pure functions; easy to test. */

export interface Fmt {
  use24h: boolean;
  /** "°C" or "°F" */
  unit: string;
  now: Date;
}

export const DAY_NAME = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const MONTH = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

export function friendlyName(states: Record<string, HassState>, id: string): string {
  const n = states[id]?.attributes.friendly_name;
  return typeof n === "string" && n ? n : id;
}

export const MODE_LABEL: Record<string, string> = {
  cool: "Cool",
  heat: "Heat",
  // Many units call this Auto; the stored value stays heat_cool.
  heat_cool: "Auto",
  auto: "Auto",
  fan_only: "Fan only",
  dry: "Dry",
  off: "Turn off",
};
export const modeLabel = (m: string): string =>
  MODE_LABEL[m] ?? m.charAt(0).toUpperCase() + m.slice(1).replace(/_/g, " ");

export const MODE_ICON: Record<string, IconName> = {
  cool: "snow",
  heat: "fire",
  heat_cool: "auto",
  auto: "auto",
  fan_only: "fan",
  dry: "water",
  off: "power",
};

export const cap = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);

/** One line about what a choice does: "Cool to 22°C · Fan low", "Turn on · 40%". */
export function choiceText(c: Choice, unit: string): string {
  switch (c.kind) {
    case "switch":
      return c.on ? "Turn on" : "Turn off";
    case "scene":
      return "Activate";
    case "light": {
      if (!c.on) return "Turn off";
      const parts = ["Turn on"];
      if (c.kelvin !== undefined) parts.push(`${c.kelvin}K`);
      if (c.hs) parts.push("Colour");
      if (c.brightness !== undefined) parts.push(`${c.brightness}%`);
      return parts.join(" · ");
    }
    case "climate": {
      if (c.mode === "off") return "Turn off";
      const fan = c.fan ? ` · Fan ${c.fan}` : "";
      if (c.temperature === undefined) return `${modeLabel(c.mode)}${fan}`;
      const sep = c.mode === "heat_cool" || c.mode === "auto" ? " at " : " to ";
      return `${modeLabel(c.mode)}${sep}${c.temperature}${unit}${fan}`;
    }
    case "cover":
      if (c.command === "open") return "Open";
      if (c.command === "close") return "Close";
      return [
        c.position !== undefined ? `Move to ${c.position}%` : "",
        c.tilt !== undefined ? `Tilt ${c.tilt}%` : "",
      ]
        .filter(Boolean)
        .join(" · ");
  }
}

export function use24h(locale?: { time_format?: string; language?: string }): boolean {
  const f = locale?.time_format;
  if (f === "24") return true;
  if (f === "12") return false;
  try {
    const hc = new Intl.DateTimeFormat(locale?.language, { hour: "numeric" }).resolvedOptions()
      .hourCycle;
    return hc === "h23" || hc === "h24";
  } catch {
    return false;
  }
}

const sameDay = (a: Date, b: Date) => a.toDateString() === b.toDateString();
const minutesOf = (d: Date) => d.getHours() * 60 + d.getMinutes();

export function dateLabel(d: Date, now: Date): string {
  if (sameDay(d, now)) return "Today";
  const tomorrow = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
  if (sameDay(d, tomorrow)) return "Tomorrow";
  const diff =
    (new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime() -
      new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime()) /
    86_400_000;
  const wd = DAY_NAME[dayIndexOf(d)] ?? "";
  return diff > 0 && diff < 7 ? wd : `${wd} ${d.getDate()} ${MONTH[d.getMonth()]}`;
}

export const stampLabel = (d: Date, f: Fmt): string =>
  `${dateLabel(d, f.now)} ${displayTime(minutesOf(d), f.use24h)}`;

export function ymdLabel(s: string): string {
  const d = parseYmd(s);
  return d ? `${DAY_NAME[dayIndexOf(d)]} ${d.getDate()} ${MONTH[d.getMonth()]}` : s;
}
export const shortDate = (s: string): string => {
  const d = parseYmd(s);
  return d ? `${d.getDate()} ${MONTH[d.getMonth()]}` : s;
};

/** Entity state of a schedule's own switch: on, off, completed, triggered, unavailable. */
export function entityState(states: Record<string, HassState>, s: Schedule): string {
  return states[s.entity_id]?.state ?? (s.enabled ? "on" : "off");
}

export function nextLabel(s: Schedule, states: Record<string, HassState>, f: Fmt): string {
  const st = entityState(states, s);
  if (st === "off" || !s.enabled) return "Off";
  if (st === "completed") return s.end_date ? `Ended ${shortDate(s.end_date)}` : "Finished";
  const n = nextRun(s);
  if (!n) return st === "unavailable" ? "Unavailable" : "Nothing coming up";
  const today = f.now.toISOString().slice(0, 10);
  const local = `${f.now.getFullYear()}-${String(f.now.getMonth() + 1).padStart(2, "0")}-${String(f.now.getDate()).padStart(2, "0")}`;
  void today;
  if (s.start_date && s.start_date > local) return `Starts ${stampLabel(n, f)}`;
  return `Next: ${stampLabel(n, f)}`;
}

/** "Weekdays", "Tue, Thu", "Once · Wed 16 Dec", "Every day · 1 Dec – 28 Feb". */
export function daysText(s: Schedule, f: Fmt): string {
  if (s.repeat_type !== "repeat") {
    if (s.start_date && s.start_date === s.end_date) return `Once · ${ymdLabel(s.start_date)}`;
    const n = nextRun(s);
    const daily = s.weekdays.length === 0 || s.weekdays.includes("daily");
    if (!daily) {
      const days = expandDays(s.weekdays);
      return days.size === 1 ? `Once · ${describeDays(days)}` : `Once each · ${describeDays(days)}`;
    }
    return n ? `Once · ${dateLabel(n, f.now)}` : "Once";
  }
  let t = describeDays(expandDays(s.weekdays));
  if (s.start_date || s.end_date) {
    t += ` · ${s.start_date ? shortDate(s.start_date) : "…"} – ${s.end_date ? shortDate(s.end_date) : "…"}`;
  }
  return t;
}

/** Day circles on a row: the days, or null when words are used instead. */
export function dayDots(s: Schedule, mode: "smart" | "circles" | "text"): number[] | null {
  if (s.repeat_type !== "repeat" || s.start_date || s.end_date) return null;
  const days = expandDays(s.weekdays);
  if (mode === "text") return null;
  if (mode === "smart" && summariseDays(days).kind !== "custom") return null;
  return [...days].sort((a, b) => a - b);
}

export interface RowView {
  id: string;
  name: string;
  icon: IconName;
  what: string;
  deviceName: string;
  extra: number;
  timeLabel: string;
  sunTime: boolean;
  until: string | null;
  days: string;
  dots: number[] | null;
  next: string;
  enabled: boolean;
  finished: boolean;
  /** Fractions of the day: [from, to, on] for the day bar; null for single-time schedules. */
  bar: { from: number; to: number; on: boolean }[] | null;
  notes: { warn: boolean; icon: IconName; text: string }[];
}

export function iconFor(
  states: Record<string, HassState>,
  entity: string,
  choice: Choice | null,
): IconName {
  const d = domainOf(entity);
  if (d === "climate") return choice?.kind === "climate" ? (MODE_ICON[choice.mode] ?? "ac") : "ac";
  if (d === "light") return "bulb";
  if (d === "cover") {
    const dc = states[entity]?.attributes.device_class;
    if (dc === "garage")
      return choice?.kind === "cover" && choice.command === "open" ? "garageOpen" : "garage";
    return dc === "blind" || dc === "shade" || dc === "curtain" || dc === "shutter"
      ? "blinds"
      : "shutter";
  }
  if (d === "fan") return "fan";
  if (d === "lock") return "lock";
  if (d === "scene" || d === "script") return "palette";
  return "socket";
}

export interface CondInfo {
  guardLabels: { entity: string; state: string; label: string }[];
}

export function conditionText(
  states: Record<string, HassState>,
  c: { entity_id: string; value: string | number; match_type: string },
): string {
  const op =
    { is: "is", not: "is not", below: "is below", above: "is above" }[c.match_type] ?? c.match_type;
  return `${friendlyName(states, c.entity_id)} ${op} ${c.value}`;
}

export function rowView(
  s: Schedule,
  states: Record<string, HassState>,
  f: Fmt,
  opts: {
    days: "smart" | "circles" | "text";
    guards: readonly { entity: string; state: string; label: string }[];
  },
): RowView {
  const slots = s.timeslots;
  const first = slots[0];
  const primary = first?.actions.find((a) => a.entity_id)?.entity_id ?? "";
  const choice = first && primary ? parseActions(primary, first.actions) : null;
  const caps: DeviceCaps = primary
    ? capsOf(states[primary] ?? { entity_id: primary, state: "", attributes: {} })
    : { kind: "unsupported" };
  void caps;
  const sameAction = slots.every(
    (t) => JSON.stringify(t.actions) === JSON.stringify(first?.actions),
  );
  let what = choice
    ? choiceText(choice, f.unit)
    : first?.actions[0]
      ? `Custom · ${first.actions[0].service}`
      : "No action";
  if (!choice && !sameAction && slots.length > 1) what = "Custom actions";
  const pair =
    slots.length === 2 &&
    slots[1] &&
    isOffSlot(slots[1].actions) &&
    first &&
    !isOffSlot(first.actions);
  if (slots.length > 2 || (slots.length === 2 && !pair)) what += ` · ${slots.length} changes`;
  const startT = first ? parseSlotTime(first.start) : null;
  const t2 = slots[1] ? parseSlotTime(slots[1].start) : null;
  const devices = devicesOf(s);
  const unavailable = devices.filter((e) => states[e]?.state === "unavailable");
  const notes: RowView["notes"] = [];
  const conds = first?.conditions ?? [];
  const guards = conds.filter((c) =>
    opts.guards.some((g) => g.entity === c.entity_id && g.state === String(c.value)),
  );
  const own = conds.filter((c) => !guards.includes(c));
  if (own.length > 0 && own[0])
    notes.push({
      warn: false,
      icon: "shield",
      text: `Only if ${conditionText(states, own[0])}${own.length > 1 ? ` +${own.length - 1} more` : ""}`,
    });
  for (const g of guards) {
    const label = opts.guards.find((x) => x.entity === g.entity_id)?.label ?? "";
    notes.push({ warn: false, icon: "shield", text: `Skips: ${label.replace(/^Skip /i, "")}` });
  }
  for (const u of unavailable)
    notes.push({
      warn: true,
      icon: "alert",
      text: `${friendlyName(states, u)} is unavailable. This will be skipped.`,
    });
  const mins = slots.map((t) => {
    const p = parseSlotTime(t.start);
    return { at: p ? resolveMinutes(p) : null, on: !isOffSlot(t.actions) };
  });
  let bar: RowView["bar"] = null;
  if (slots.length > 1) {
    const pts = mins
      .filter((m): m is { at: number; on: boolean } => m.at !== null)
      .sort((a, b) => a.at - b.at);
    const segs: { from: number; to: number; on: boolean }[] = [];
    let prev = 0;
    let on = false;
    for (const p of pts) {
      if (p.at > prev) segs.push({ from: prev, to: p.at, on });
      prev = p.at;
      on = p.on;
    }
    segs.push({ from: prev, to: 1440, on });
    bar = segs.filter((g) => g.to > g.from);
  }
  const st = entityState(states, s);
  return {
    id: s.schedule_id,
    name: s.name?.trim() ? s.name : autoNameOf(s, choice, f),
    icon: primary ? iconFor(states, primary, choice) : "calClock",
    what,
    deviceName: primary ? friendlyName(states, primary) : "",
    extra: Math.max(0, devices.length - 1),
    timeLabel: startT ? displaySlotTime(startT, f.use24h) : (first?.start ?? ""),
    sunTime: startT?.kind === "sun",
    until: pair && t2 ? displaySlotTime(t2, f.use24h) : null,
    days: daysText(s, f),
    dots: dayDots(s, opts.days),
    next: nextLabel(s, states, f),
    enabled: s.enabled && st !== "off",
    finished: st === "completed",
    bar,
    notes,
  };
}

/** "Cool to 22°C at 7:00 am + 1 more" */
export function autoNameOf(s: Schedule, choice: Choice | null, f: Fmt): string {
  const first = s.timeslots[0];
  const t = first ? parseSlotTime(first.start) : null;
  const what = choice
    ? choiceText(choice, f.unit).split(" · ")[0]
    : (first?.actions[0]?.service ?? "Schedule");
  const at = t ? displaySlotTime(t, f.use24h) : "";
  return `${what}${at ? ` at ${at}` : ""}${s.timeslots.length > 1 ? ` + ${s.timeslots.length - 1} more` : ""}`;
}
