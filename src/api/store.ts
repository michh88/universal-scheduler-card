import type { EditPayload, Schedule, SchedulePayload } from "../core/types";
import type { HassLike } from "./hass";
import { isComplete, SchedulerApi, type SchedulerEvent } from "./scheduler-api";

export type StoreStatus = "loading" | "ready" | "error";

export interface StoreState {
  status: StoreStatus;
  error: string | null;
  /** Newest first by name; use `sorted()` for display. */
  schedules: ReadonlyMap<string, Schedule>;
}

type Listener = (s: StoreState) => void;

export interface StoreOptions {
  /** How long to wait for the backend to confirm a new schedule. */
  createTimeoutMs?: number;
  /** Delay before re-reading a schedule that was not ready yet. */
  retryDelayMs?: number;
}

/**
 * One shared copy of the schedules for every card on the page.
 * Rules: never write on load; a write counts as done only when the backend confirms it;
 * identity is `schedule_id`.
 */
export class SchedulerStore {
  private state: StoreState = { status: "loading", error: null, schedules: new Map() };
  private readonly listeners = new Set<Listener>();
  private readonly api: SchedulerApi;
  private unsubscribe: (() => void) | null = null;
  private users = 0;
  private starting: Promise<void> | null = null;
  private readonly pending = new Map<string, Promise<void>>();
  private readonly waiters = new Set<(e: SchedulerEvent) => void>();
  private readonly opts: Required<StoreOptions>;
  private readonly onReady = () => void this.reload();

  constructor(
    private readonly hass: HassLike,
    opts: StoreOptions = {},
  ) {
    this.api = new SchedulerApi(hass);
    this.opts = { createTimeoutMs: 10_000, retryDelayMs: 500, ...opts };
  }

  get snapshot(): StoreState {
    return this.state;
  }

  /** A card calls this when it appears; the first call starts loading. */
  acquire(listener: Listener): () => void {
    this.listeners.add(listener);
    this.users++;
    listener(this.state);
    if (this.users === 1) this.starting = this.start();
    return () => {
      this.listeners.delete(listener);
      if (--this.users === 0) this.stop();
    };
  }

  /** Resolves when the first load has finished (used by tests and the harness). */
  ready(): Promise<void> {
    return this.starting ?? Promise.resolve();
  }

  private set(patch: Partial<StoreState>): void {
    this.state = { ...this.state, ...patch };
    for (const l of this.listeners) l(this.state);
  }

  private async start(): Promise<void> {
    this.set({ status: "loading", error: null });
    this.hass.connection.addEventListener?.("ready", this.onReady);
    try {
      this.unsubscribe = await this.api.subscribe((e) => this.onEvent(e));
      await this.reload();
    } catch (err) {
      this.set({ status: "error", error: message(err) });
    }
  }

  private stop(): void {
    this.hass.connection.removeEventListener?.("ready", this.onReady);
    this.unsubscribe?.();
    this.unsubscribe = null;
    this.starting = null;
  }

  /** Read everything again (first load, after a reconnect, or when the person taps Retry). */
  async reload(): Promise<void> {
    try {
      const list = await this.api.list();
      const map = new Map<string, Schedule>();
      for (const s of list) if (isComplete(s)) map.set(s.schedule_id, s);
      this.set({ status: "ready", error: null, schedules: map });
    } catch (err) {
      this.set({ status: "error", error: message(err) });
    }
  }

  private onEvent(e: SchedulerEvent): void {
    for (const w of [...this.waiters]) w(e);
    if (e.event === "scheduler_item_removed") {
      this.drop(e.schedule_id);
      return;
    }
    if (e.event === "scheduler_timer_finished") return;
    void this.refresh(e.schedule_id);
  }

  private drop(id: string): void {
    if (!this.state.schedules.has(id)) return;
    const map = new Map(this.state.schedules);
    map.delete(id);
    this.set({ schedules: map });
  }

  /** Re-read one schedule. Calls for the same id that overlap are merged. */
  private refresh(id: string, attempt = 0): Promise<void> {
    const running = this.pending.get(id);
    if (running && attempt === 0) return running;
    const p = (async () => {
      try {
        const s = await this.api.item(id);
        if (s === null) return this.drop(id);
        if (!isComplete(s)) {
          if (attempt < 5) {
            await sleep(this.opts.retryDelayMs);
            return this.refresh(id, attempt + 1);
          }
          return;
        }
        const map = new Map(this.state.schedules);
        map.set(s.schedule_id, s);
        this.set({ schedules: map });
      } catch {
        // A later event or a reload fixes it; do not turn one failed read into an error screen.
      } finally {
        if (attempt === 0) this.pending.delete(id);
      }
    })();
    if (attempt === 0) this.pending.set(id, p);
    return p;
  }

  sorted(): Schedule[] {
    return [...this.state.schedules.values()].sort(
      (a, b) =>
        (a.name ?? "").localeCompare(b.name ?? "") || a.schedule_id.localeCompare(b.schedule_id),
    );
  }

  /** Create. The backend returns no id, so wait for `scheduler_item_created` and return the new schedule. */
  async create(payload: SchedulePayload): Promise<Schedule> {
    const before = new Set(this.state.schedules.keys());
    const created = new Promise<string>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.waiters.delete(w);
        reject(new Error("Home Assistant did not confirm that the schedule was created."));
      }, this.opts.createTimeoutMs);
      const w = (e: SchedulerEvent) => {
        if (e.event === "scheduler_item_created" && !before.has(e.schedule_id)) {
          clearTimeout(timer);
          this.waiters.delete(w);
          resolve(e.schedule_id);
        }
      };
      this.waiters.add(w);
    });
    created.catch(() => undefined);
    try {
      await this.api.add(payload);
    } catch (err) {
      throw new Error(message(err));
    }
    const id = await created;
    await this.refresh(id);
    const s = this.state.schedules.get(id);
    if (!s) throw new Error("The schedule was created but could not be read back.");
    return s;
  }

  async edit(payload: EditPayload): Promise<Schedule> {
    const old = this.state.schedules.get(payload.schedule_id);
    const wanted = payload.name?.trim();
    const renamed = old !== undefined && wanted !== undefined && wanted !== (old.name ?? "");
    const body: EditPayload = { ...payload };
    // The component compares the name it is sent with the stored one, and an unnamed schedule is stored
    // as null, so sending "" counts as a rename and breaks the entity (see afterRename). Only send a
    // name that really changed.
    if (old !== undefined && !renamed) delete body.name;
    await this.api.edit(body);
    if (renamed && wanted !== undefined) await this.afterRename(payload.schedule_id, wanted);
    else await this.refresh(payload.schedule_id);
    const s = this.state.schedules.get(payload.schedule_id);
    if (!s) throw new Error("The schedule was saved but could not be read back.");
    return s;
  }

  /**
   * Live test (Scheduler 3.3.9, HA 2026.12.2): after a rename the component saves the change but
   * drops the schedule's entity and keeps serving the old values until its storage is reloaded.
   * `scheduler.reload_storage` brings the entity back. Best effort: if the service is missing the
   * save still stands and a Home Assistant restart has the same effect.
   */
  private async afterRename(id: string, wanted: string): Promise<void> {
    try {
      await this.hass.callApi("POST", "services/scheduler/reload_storage", {});
    } catch {
      // Not available: fall through to the read-back below.
    }
    for (let i = 0; i < 6; i++) {
      await this.refresh(id);
      if ((this.state.schedules.get(id)?.name ?? "") === wanted) return;
      await sleep(this.opts.retryDelayMs);
    }
  }

  /** Delete. Returns what was removed so the card can offer Undo (by creating it again). */
  async remove(id: string): Promise<Schedule | null> {
    const old = this.state.schedules.get(id) ?? null;
    await this.api.remove(id);
    this.drop(id);
    return old;
  }

  /**
   * Switch a schedule on or off through its entity (this is the one place the card calls a normal service).
   * Home Assistant does not reliably announce this change, so the card asks for the schedule again and
   * checks that it really changed, instead of waiting for an event that may never come.
   */
  async setEnabled(entityId: string, enabled: boolean): Promise<void> {
    await this.hass.callApi("POST", `services/switch/turn_${enabled ? "on" : "off"}`, {
      entity_id: entityId,
    });
    const id = [...this.state.schedules.values()].find(
      (s) => s.entity_id === entityId,
    )?.schedule_id;
    if (!id) return;
    const settled = async () => {
      for (let i = 0; i < 6; i++) {
        await this.refresh(id);
        if (this.state.schedules.get(id)?.enabled === enabled) return true;
        await sleep(this.opts.retryDelayMs);
      }
      return false;
    };
    if (await settled()) return;
    // The switch may be missing after an earlier edit (a Scheduler quirk). Reloading its storage brings it back.
    try {
      await this.hass.callApi("POST", "services/scheduler/reload_storage", {});
      await sleep(this.opts.retryDelayMs);
      await this.reload();
      await this.hass.callApi("POST", `services/switch/turn_${enabled ? "on" : "off"}`, {
        entity_id: entityId,
      });
    } catch {
      // Fall through to the check below.
    }
    if (await settled()) return;
    let why = "";
    try {
      const st = await this.hass.callApi<{ state?: string }>("GET", `states/${entityId}`);
      why = ` Its switch shows “${st.state ?? "unknown"}”.`;
    } catch {
      why = " Its switch could not be found in Home Assistant.";
    }
    throw new Error(`Home Assistant did not switch the schedule ${enabled ? "on" : "off"}.${why}`);
  }
}

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const message = (e: unknown): string =>
  e instanceof Error ? e.message : typeof e === "string" ? e : "Something went wrong.";

const stores = new WeakMap<object, SchedulerStore>();

/** The one store for this Home Assistant connection, shared by every card instance. */
export function storeFor(hass: HassLike): SchedulerStore {
  let s = stores.get(hass.connection);
  if (!s) {
    s = new SchedulerStore(hass);
    stores.set(hass.connection, s);
  }
  return s;
}
