import { domainOf } from "./caps";
import type { Schedule } from "./types";

export type Scope = { kind: "all" } | { kind: "devices"; entities: readonly string[] };

/** Every device a schedule acts on (all actions of all slots). */
export function devicesOf(s: Pick<Schedule, "timeslots">): string[] {
  const set = new Set<string>();
  for (const t of s.timeslots) for (const a of t.actions) if (a.entity_id) set.add(a.entity_id);
  return [...set];
}

/** A card for "some devices" or "one device" shows only schedules that touch at least one of them. */
export function inScope(s: Schedule, scope: Scope): boolean {
  if (scope.kind === "all") return true;
  const mine = new Set(scope.entities);
  return devicesOf(s).some((e) => mine.has(e));
}

export type Group = "climate" | "light" | "switch" | "cover" | "other";

/** Filter-tab group of a schedule, from its first device. */
export function groupOf(s: Schedule): Group {
  const first = devicesOf(s)[0];
  const d = first ? domainOf(first) : "";
  if (d === "climate" || d === "light" || d === "cover") return d;
  if (d === "switch" || d === "input_boolean" || d === "fan") return "switch";
  return "other";
}

/** The next time this schedule will run, or null when it is off or has nothing coming. */
export function nextRun(s: Schedule): Date | null {
  if (!s.enabled) return null;
  const idx = s.next_entries[0];
  if (idx === undefined) return null;
  const stamp = s.timestamps[idx];
  if (!stamp) return null;
  const d = new Date(stamp);
  return Number.isNaN(d.getTime()) ? null : d;
}
