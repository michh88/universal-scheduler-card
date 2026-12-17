import type { HassLike } from "../api/hass";
import type { SchedulerEvent } from "../api/scheduler-api";
import type { HassState } from "../core/caps";
import { dayIndexOf, expandDays } from "../core/days";
import { parseSlotTime, resolveMinutes } from "../core/time";
import type { EditPayload, Schedule, SchedulePayload, WeekdayToken } from "../core/types";

/**
 * A stand-in for Home Assistant and the Scheduler component, used by the unit tests and the dev page.
 * It follows what the component source does (see docs/how-it-works.md), including its quirks.
 * It never talks to a real Home Assistant.
 */
export interface MockOptions {
  /** Artificial delay for every call, in ms. */
  latency?: number;
  isAdmin?: boolean;
  now?: () => Date;
}

const hex = () =>
  Math.floor(Math.random() * 0xffffff)
    .toString(16)
    .padStart(6, "0");
const slug = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_|_$/g, "");

export class MockHass implements HassLike {
  states: Record<string, HassState> = {};
  user: { is_admin: boolean };
  schedules = new Map<string, Schedule>();
  /** Every REST write, in order, for assertions. */
  writes: { path: string; body: unknown }[] = [];
  /** Make the next call of that kind fail with this message. */
  failNext: { add?: string; edit?: string; remove?: string; list?: string } = {};
  /** Hold back the `created` event (simulates a slow backend). */
  swallowCreatedEvents = false;
  private subs = new Set<(e: SchedulerEvent) => void>();
  private readonly latency: number;
  private readonly now: () => Date;

  constructor(opts: MockOptions = {}) {
    this.latency = opts.latency ?? 0;
    this.user = { is_admin: opts.isAdmin ?? true };
    this.now = opts.now ?? (() => new Date());
  }

  connection: HassLike["connection"] = {
    subscribeMessage: async <T>(cb: (m: T) => void) => {
      await this.wait();
      const fn = cb as unknown as (e: SchedulerEvent) => void;
      this.subs.add(fn);
      return () => {
        this.subs.delete(fn);
      };
    },
  };

  get subscriberCount(): number {
    return this.subs.size;
  }

  /** Rename quirk seen live: after a rename the old values are served until storage is reloaded. */
  staleOnRename = true;
  /** Real Home Assistant may not announce an on/off change; the card must not depend on the event. */
  swallowToggleEvents = false;
  private stale = new Map<string, Schedule>();
  private served(s: Schedule): Schedule {
    return this.stale.get(s.schedule_id) ?? s;
  }

  private wait(): Promise<void> {
    return this.latency > 0 ? new Promise((r) => setTimeout(r, this.latency)) : Promise.resolve();
  }

  emit(event: SchedulerEvent["event"], schedule_id: string): void {
    for (const s of [...this.subs]) s({ event, schedule_id });
  }

  async callWS<T>(msg: { type: string; [key: string]: unknown }): Promise<T> {
    await this.wait();
    if (msg.type === "scheduler") {
      const fail = this.failNext.list;
      if (fail) {
        delete this.failNext.list;
        throw new Error(fail);
      }
      return [...this.schedules.values()].map((s) => clone(this.served(s))) as T;
    }
    if (msg.type === "scheduler/item") {
      const s = this.schedules.get(String(msg.schedule_id));
      return (s ? clone(this.served(s)) : null) as T;
    }
    if (msg.type === "scheduler/tags") return [] as T;
    throw new Error(`Unknown command ${msg.type}`);
  }

  async callApi<T>(_method: string, path: string, params?: unknown): Promise<T> {
    await this.wait();
    this.writes.push({ path, body: params });
    const p = params as Record<string, unknown>;
    if (path === "scheduler/add") return this.add(p as unknown as SchedulePayload) as T;
    if (path === "scheduler/edit") return this.edit(p as unknown as EditPayload) as T;
    if (path === "scheduler/remove") return this.remove(String(p.schedule_id)) as T;
    if (path === "services/scheduler/reload_storage") {
      const ids = [...this.stale.keys()];
      this.stale.clear();
      for (const id of ids) this.emit("scheduler_item_updated", id);
      return [] as T;
    }
    const m = /^services\/switch\/turn_(on|off)$/.exec(path);
    if (m) {
      const id = String(p.entity_id);
      for (const s of this.schedules.values()) {
        if (s.entity_id === id) {
          s.enabled = m[1] === "on";
          if (!this.swallowToggleEvents) this.emit("scheduler_item_updated", s.schedule_id);
        }
      }
      return [] as T;
    }
    throw new Error(`Unknown path ${path}`);
  }

  private add(p: SchedulePayload): { success: true } {
    const fail = this.failNext.add;
    if (fail) {
      delete this.failNext.add;
      throw new Error(fail);
    }
    const bad = validate(p);
    if (bad) throw new Error(bad);
    const id = hex();
    const s = this.build(id, p);
    this.schedules.set(id, s);
    if (!this.swallowCreatedEvents) this.emit("scheduler_item_created", id);
    return { success: true };
  }

  private edit(p: EditPayload): { success: true } {
    const fail = this.failNext.edit;
    if (fail) {
      delete this.failNext.edit;
      throw new Error(fail);
    }
    const old = this.schedules.get(p.schedule_id);
    if (!old) return { success: true }; // the real component silently ignores an unknown id
    const bad = validate({
      timeslots: p.timeslots ?? old.timeslots,
      repeat_type: p.repeat_type ?? old.repeat_type,
    });
    if (bad) throw new Error(bad);
    // The real component resets omitted start/end dates to null.
    const next = this.build(p.schedule_id, {
      weekdays: p.weekdays ?? old.weekdays,
      start_date: p.start_date ?? null,
      end_date: p.end_date ?? null,
      timeslots: p.timeslots ?? old.timeslots,
      repeat_type: p.repeat_type ?? old.repeat_type,
      name: p.name === undefined ? (old.name ?? undefined) : p.name,
      tags: p.tags ?? old.tags,
    });
    next.enabled = old.enabled;
    // The real component compares the raw name it is sent with the stored one, and an unnamed schedule
    // is stored as null, so a "" counts as a rename.
    const renamed = p.name !== undefined && p.name.trim() !== (old.name as string | null);
    if (!renamed) next.entity_id = old.entity_id;
    this.schedules.set(p.schedule_id, next);
    if (renamed && this.staleOnRename) this.stale.set(p.schedule_id, old);
    this.emit(renamed ? "scheduler_item_created" : "scheduler_item_updated", p.schedule_id);
    return { success: true };
  }

  private remove(id: string): { success: true } {
    const fail = this.failNext.remove;
    if (fail) {
      delete this.failNext.remove;
      throw new Error(fail);
    }
    if (this.schedules.delete(id)) this.emit("scheduler_item_removed", id);
    return { success: true };
  }

  private build(id: string, p: SchedulePayload): Schedule {
    const name = p.name?.trim() ? p.name.trim() : null;
    const s: Schedule = {
      schedule_id: id,
      weekdays: p.weekdays ?? ["daily"],
      start_date: p.start_date ?? null,
      end_date: p.end_date ?? null,
      timeslots: p.timeslots.map((t) => ({
        start: t.start,
        stop: t.stop ?? null,
        conditions: t.conditions ?? [],
        condition_type: t.condition_type ?? null,
        track_conditions: t.track_conditions ?? false,
        actions: t.actions,
      })),
      repeat_type: p.repeat_type,
      name,
      enabled: true,
      next_entries: [],
      timestamps: [],
      entity_id: `switch.${name ? slug(name) : `schedule_${id}`}`,
      tags: p.tags ?? [],
    };
    this.computeNext(s);
    return s;
  }

  /** Simple next-start calculation: clock times only, weekdays honoured. */
  private computeNext(s: Schedule): void {
    const now = this.now();
    const days = expandDays(s.weekdays as WeekdayToken[]);
    const found: { idx: number; at: Date }[] = [];
    s.timeslots.forEach((t, idx) => {
      const time = parseSlotTime(t.start);
      const mins = time ? resolveMinutes(time) : null;
      if (mins === null) return;
      for (let i = 0; i < 8; i++) {
        const d = new Date(
          now.getFullYear(),
          now.getMonth(),
          now.getDate() + i,
          Math.floor(mins / 60),
          mins % 60,
        );
        if (d <= now || !days.has(dayIndexOf(d))) continue;
        found.push({ idx, at: d });
        return;
      }
    });
    found.sort((a, b) => a.at.getTime() - b.at.getTime());
    s.next_entries = found.map((f) => f.idx);
    s.timestamps = s.timeslots.map(
      (_, i) => found.find((f) => f.idx === i)?.at.toISOString() ?? "",
    );
  }
}

function validate(p: Partial<SchedulePayload>): string | null {
  if (!p.timeslots || p.timeslots.length === 0)
    return "required key not provided @ data['timeslots']";
  if (!["repeat", "single", "pause"].includes(String(p.repeat_type))) return "invalid repeat_type";
  for (const t of p.timeslots) {
    if (!parseSlotTime(t.start)) return `invalid time ${t.start}`;
    if (!t.actions || t.actions.length === 0) return "required key not provided @ data['actions']";
  }
  return null;
}

const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;
