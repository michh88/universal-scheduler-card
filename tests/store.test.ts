import { afterEach, describe, expect, it, vi } from "vitest";
import { SchedulerStore } from "../src/api/store";
import { buildPayload, emptyDraft, newSlot, type SchedulePayload } from "../src/core";
import { MockHass } from "../src/mock/mock-hass";

const NOW = new Date(2026, 11, 15, 10, 0);
const payload = (name = "Garden", h = 7): SchedulePayload =>
  buildPayload(
    {
      ...emptyDraft(),
      name,
      slots: [
        newSlot({ kind: "clock", minutes: h * 60 }, [
          { service: "switch.turn_on", entity_id: "switch.garden" },
        ]),
      ],
    },
    NOW,
  ) as SchedulePayload;

async function setup(opts: ConstructorParameters<typeof MockHass>[0] = {}) {
  const hass = new MockHass({ now: () => NOW, ...opts });
  const store = new SchedulerStore(hass, { createTimeoutMs: 200, retryDelayMs: 5 });
  const release = store.acquire(() => undefined);
  await store.ready();
  return { hass, store, release };
}

afterEach(() => vi.useRealTimers());

describe("SchedulerStore", () => {
  it("loads an empty list and becomes ready without writing anything", async () => {
    const { hass, store } = await setup();
    expect(store.snapshot.status).toBe("ready");
    expect(store.sorted()).toEqual([]);
    expect(hass.writes).toEqual([]);
  });

  it("shows an error state and recovers on reload", async () => {
    const hass = new MockHass({ now: () => NOW });
    hass.failNext.list = "boom";
    const store = new SchedulerStore(hass);
    store.acquire(() => undefined);
    await store.ready();
    expect(store.snapshot).toMatchObject({ status: "error", error: "boom" });
    await store.reload();
    expect(store.snapshot.status).toBe("ready");
  });

  it("create: waits for the created event and returns the new schedule with its id", async () => {
    const { hass, store } = await setup({ latency: 2 });
    const s = await store.create(payload());
    expect(s.schedule_id).toMatch(/^[0-9a-f]{6}$/);
    expect(store.snapshot.schedules.get(s.schedule_id)).toBeDefined();
    expect(hass.writes.map((w) => w.path)).toEqual(["scheduler/add"]);
  });

  it("create: fails clearly when the backend never confirms", async () => {
    const { hass, store } = await setup();
    hass.swallowCreatedEvents = true;
    await expect(store.create(payload())).rejects.toThrow(/did not confirm/);
  });

  it("create: a rejected write surfaces the backend message and changes nothing", async () => {
    const { hass, store } = await setup();
    hass.failNext.add = "invalid time";
    await expect(store.create(payload())).rejects.toThrow("invalid time");
    expect(store.sorted()).toEqual([]);
  });

  it("edit: re-reads the schedule; the card resends dates so they survive", async () => {
    const { store, hass } = await setup();
    const created = await store.create({
      ...payload(),
      start_date: "2027-01-01",
      end_date: "2027-02-01",
    });
    const edit = {
      ...payload("Garden", 8),
      start_date: "2027-01-01",
      end_date: "2027-02-01",
      schedule_id: created.schedule_id,
      name: "Garden",
    };
    const saved = await store.edit(edit);
    expect(saved.timeslots[0]?.start).toBe("08:00:00");
    expect(saved).toMatchObject({ start_date: "2027-01-01", end_date: "2027-02-01" });
    // and the mock reproduces the component's quirk when dates are left out
    await store.edit({ ...edit, start_date: undefined as never, end_date: undefined as never });
    expect(store.snapshot.schedules.get(created.schedule_id)).toMatchObject({
      start_date: null,
      end_date: null,
    });
    expect(hass.writes.filter((w) => w.path === "scheduler/edit")).toHaveLength(2);
  });

  it("rename: the backend re-creates the entity but the schedule_id stays", async () => {
    const { store } = await setup();
    const created = await store.create(payload("Garden"));
    const saved = await store.edit({
      ...payload("Front garden"),
      schedule_id: created.schedule_id,
    });
    expect(saved.schedule_id).toBe(created.schedule_id);
    expect(saved.entity_id).not.toBe(created.entity_id);
    expect(store.sorted()).toHaveLength(1);
  });

  it("rename: reloads the Scheduler storage so the new name is served (seen on a live HA)", async () => {
    const { store, hass } = await setup();
    const created = await store.create(payload("Garden", 7));
    const saved = await store.edit({
      ...payload("Front garden", 8),
      schedule_id: created.schedule_id,
    });
    expect(hass.writes.map((w) => w.path)).toContain("services/scheduler/reload_storage");
    expect(saved.name).toBe("Front garden");
    expect(saved.timeslots[0]?.start).toBe("08:00:00");
  });

  it("edit without a rename does not reload the storage", async () => {
    const { store, hass } = await setup();
    const created = await store.create(payload("Garden", 7));
    await store.edit({ ...payload("Garden", 9), schedule_id: created.schedule_id });
    expect(hass.writes.map((w) => w.path)).not.toContain("services/scheduler/reload_storage");
  });

  it("switching a schedule off updates it even when Home Assistant sends no event", async () => {
    const { store, hass } = await setup();
    hass.swallowToggleEvents = true;
    const created = await store.create(payload());
    await store.setEnabled(created.entity_id, false);
    expect(store.snapshot.schedules.get(created.schedule_id)?.enabled).toBe(false);
    await store.setEnabled(created.entity_id, true);
    expect(store.snapshot.schedules.get(created.schedule_id)?.enabled).toBe(true);
  });

  it("editing an unnamed schedule does not send a name (the component would treat an empty one as a rename)", async () => {
    const { store, hass } = await setup();
    const created = await store.create(payload("", 7));
    expect(created.name).toBeNull();
    const saved = await store.edit({ ...payload("", 9), schedule_id: created.schedule_id });
    const sent = hass.writes.filter((w) => w.path === "scheduler/edit").at(-1)?.body as Record<
      string,
      unknown
    >;
    expect("name" in sent).toBe(false);
    expect(saved.timeslots[0]?.start).toBe("09:00:00");
    expect(saved.entity_id).toBe(created.entity_id);
    expect(hass.writes.map((w) => w.path)).not.toContain("services/scheduler/reload_storage");
  });

  it("remove: returns what was removed so Undo can re-create it", async () => {
    const { store } = await setup();
    const created = await store.create(payload());
    const gone = await store.remove(created.schedule_id);
    expect(gone?.name).toBe("Garden");
    expect(store.sorted()).toEqual([]);
  });

  it("follows changes made elsewhere (events from another browser)", async () => {
    const { store, hass } = await setup();
    await hass.callApi("POST", "scheduler/add", payload("Outside"));
    await vi.waitFor(() => expect(store.sorted().map((s) => s.name)).toEqual(["Outside"]));
    const id = store.sorted()[0]?.schedule_id as string;
    await hass.callApi("POST", "scheduler/remove", { schedule_id: id });
    await vi.waitFor(() => expect(store.sorted()).toEqual([]));
  });

  it("switching a schedule off goes through its entity and is picked up by the event", async () => {
    const { store } = await setup();
    const created = await store.create(payload());
    await store.setEnabled(created.entity_id, false);
    await vi.waitFor(() =>
      expect(store.snapshot.schedules.get(created.schedule_id)?.enabled).toBe(false),
    );
  });

  it("shares one subscription between cards and ends it with the last card", async () => {
    const hass = new MockHass({ now: () => NOW });
    const store = new SchedulerStore(hass);
    const a = store.acquire(() => undefined);
    const b = store.acquire(() => undefined);
    await store.ready();
    expect(hass.subscriberCount).toBe(1);
    a();
    expect(hass.subscriberCount).toBe(1);
    b();
    expect(hass.subscriberCount).toBe(0);
  });
});
