/** Slot times: clock times and sunrise/sunset with an offset. */

export type SlotTime =
  { kind: "clock"; minutes: number } | { kind: "sun"; event: "sunrise" | "sunset"; offset: number };

/** Rough defaults, only used to order sun-based times when nothing better is known. */
export const DEFAULT_SUN = { sunrise: 6 * 60, sunset: 18 * 60 } as const;
export type SunEstimates = { sunrise: number; sunset: number };

const pad = (n: number): string => String(n).padStart(2, "0");

/** Parse a backend time string such as "07:30:00", "7:30" or "sunset-00:45:00". */
export function parseSlotTime(text: string): SlotTime | null {
  const s = text.trim().toLowerCase();
  const clock = /^(\d{1,2}):(\d{2})(?::(\d{2}))?$/.exec(s);
  if (clock) {
    const h = Number(clock[1]);
    const m = Number(clock[2]);
    if (h > 23 || m > 59) return null;
    return { kind: "clock", minutes: h * 60 + m };
  }
  const sun = /^(sunrise|sunset)([+-])(\d{1,2}):(\d{2})(?::(\d{2}))?$/.exec(s);
  if (sun) {
    const off = Number(sun[3]) * 60 + Number(sun[4]);
    if (Number(sun[4]) > 59) return null;
    return {
      kind: "sun",
      event: sun[1] as "sunrise" | "sunset",
      offset: sun[2] === "-" ? -off : off,
    };
  }
  return null;
}

/** Format for the backend. Always `HH:MM:SS` (the backend does not normalise; "00:00" would misbehave). */
export function formatSlotTime(t: SlotTime): string {
  if (t.kind === "clock") return `${pad(Math.floor(t.minutes / 60))}:${pad(t.minutes % 60)}:00`;
  const abs = Math.abs(t.offset);
  return `${t.event}${t.offset < 0 ? "-" : "+"}${pad(Math.floor(abs / 60))}:${pad(abs % 60)}:00`;
}

/** Minutes after midnight for ordering and overlap checks, or null when it cannot be known. */
export function resolveMinutes(t: SlotTime, sun: SunEstimates = DEFAULT_SUN): number | null {
  if (t.kind === "clock") return t.minutes;
  const v = sun[t.event] + t.offset;
  return v < 0 || v >= 24 * 60 ? null : v;
}

export function sameSlotTime(a: SlotTime, b: SlotTime): boolean {
  if (a.kind === "clock" && b.kind === "clock") return a.minutes === b.minutes;
  if (a.kind === "sun" && b.kind === "sun") return a.event === b.event && a.offset === b.offset;
  return false;
}

/**
 * Parse what a person types into the time field: "7", "730", "7:30", "7:30pm", "1930", "7p".
 * With no am/pm and an hour of 12 or less the current am/pm is kept (`currentPm`).
 */
export function parseTimeInput(text: string, currentPm = false): number | null {
  const m = /^(\d{1,2})(?::?(\d{2}))?\s*(a|p)?m?$/.exec(text.trim().toLowerCase());
  if (!m) return null;
  let h = Number(m[1]);
  const min = m[2] === undefined ? 0 : Number(m[2]);
  if (min > 59) return null;
  const mer = m[3];
  if (mer) {
    if (h < 1 || h > 12) return null;
    h = (h % 12) + (mer === "p" ? 12 : 0);
  } else if (h <= 12 && h >= 1) {
    h = (h % 12) + (currentPm ? 12 : 0);
  } else if (h > 23) {
    return null;
  }
  return h * 60 + min;
}

/** "7:30 am" or "19:30". */
export function displayTime(minutes: number, use24h = false): string {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  if (use24h) return `${pad(h)}:${pad(m)}`;
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12}:${pad(m)} ${h < 12 ? "am" : "pm"}`;
}

/** "Sunset", "30 min before sunrise", "1 h 15 min after sunset". */
export function displaySlotTime(t: SlotTime, use24h = false): string {
  if (t.kind === "clock") return displayTime(t.minutes, use24h);
  const name = t.event === "sunrise" ? "sunrise" : "sunset";
  if (t.offset === 0) return name === "sunrise" ? "Sunrise" : "Sunset";
  const abs = Math.abs(t.offset);
  const h = Math.floor(abs / 60);
  const m = abs % 60;
  const span = [h ? `${h} h` : "", m ? `${m} min` : ""].filter(Boolean).join(" ");
  return `${span} ${t.offset < 0 ? "before" : "after"} ${name}`;
}
