import { describe, expect, it } from "vitest";
import {
  capsOf,
  type Draft,
  devicesOf,
  emptyDraft,
  findConflicts,
  footprintOf,
  footprintOfDraft,
  groupOf,
  inScope,
  newSlot,
  nextRun,
  type Schedule,
  type Timeslot,
} from "../src/core";

const NOW = new Date(2026, 11, 15, 10, 0);
const AC = "climate.ac";
const slot = (
  start: string,
  service: string,
  entity = AC,
  data?: Record<string, unknown>,
): Timeslot => ({
  start,
  actions: [{ service, entity_id: entity, ...(data ? { service_data: data } : {}) }],
});
const sched = (over: Partial<Schedule> & { timeslots: Timeslot[] }): Schedule => ({
  schedule_id: "s1",
  weekdays: ["daily"],
  start_date: null,
  end_date: null,
  repeat_type: "repeat",
  name: "x",
  enabled: true,
  next_entries: [],
  timestamps: [],
  entity_id: "switch.schedule_s1",
  tags: [],
  ...over,
});
const weekendCooling = sched({
  schedule_id: "wk",
  name: "Weekend morning cooling",
  weekdays: ["sat", "sun"],
  timeslots: [
    slot("07:00:00", "climate.set_hvac_mode", AC, { hvac_mode: "cool" }),
    slot("10:00:00", "climate.turn_off"),
  ],
});
const min = (h: number) => h * 60;
const draftAt = (h: number, days: number[], extra: Partial<Draft> = {}): Draft => ({
  ...emptyDraft(),
  days,
  slots: [
    newSlot({ kind: "clock", minutes: min(h) }, [
      { service: "climate.set_hvac_mode", entity_id: AC, service_data: { hvac_mode: "cool" } },
    ]),
  ],
  ...extra,
});
const conflicts = (d: Draft, others: Schedule[]) =>
  findConflicts(
    footprintOfDraft(d, NOW),
    others.map((o) => footprintOf(o)),
  );

describe("overlap rule", () => {
  it("blocks a new Sunday 8:00 schedule inside Weekend 7-10", () => {
    const c = conflicts(draftAt(8, [6]), [weekendCooling]);
    expect(c).toHaveLength(1);
    expect(c[0]).toMatchObject({
      id: "wk",
      name: "Weekend morning cooling",
      days: [6],
      devices: [AC],
    });
  });
  it("is fine outside the interval, on other days, on other devices, or when disabled", () => {
    expect(conflicts(draftAt(11, [6]), [weekendCooling])).toHaveLength(0);
    expect(conflicts(draftAt(8, [0, 1]), [weekendCooling])).toHaveLength(0);
    const lamp = sched({
      ...weekendCooling,
      timeslots: [
        slot("07:00:00", "light.turn_on", "light.lamp"),
        slot("10:00:00", "light.turn_off", "light.lamp"),
      ],
    });
    expect(conflicts(draftAt(8, [6]), [lamp])).toHaveLength(0);
    expect(conflicts(draftAt(8, [6]), [{ ...weekendCooling, enabled: false }])).toHaveLength(0);
  });
  it("treats the end of an interval as inclusive, and off slots and last slots as points", () => {
    expect(conflicts(draftAt(10, [6]), [weekendCooling])).toHaveLength(1);
    // an off-only slot at 9 does not stretch to the next slot; it is a point at 9 -> clash only at exactly 9 or inside 7-10
    const d: Draft = {
      ...draftAt(9, [6]),
      slots: [
        newSlot({ kind: "clock", minutes: min(9) }, [
          { service: "climate.turn_off", entity_id: AC },
        ]),
      ],
    };
    expect(conflicts(d, [weekendCooling])).toHaveLength(1);
  });
  it("does not clash with itself when editing", () => {
    const own: Draft = { ...draftAt(8, [5, 6]), scheduleId: "wk" };
    expect(conflicts(own, [weekendCooling])).toHaveLength(0);
  });
  it("ignores schedules whose date ranges do not meet", () => {
    const winter = { ...weekendCooling, start_date: "2027-06-01", end_date: "2027-08-31" };
    expect(
      conflicts(draftAt(8, [6], { startDate: "2027-01-01", endDate: "2027-03-01" }), [winter]),
    ).toHaveLength(0);
    expect(conflicts(draftAt(8, [6], { startDate: "2027-07-01" }), [winter])).toHaveLength(1);
  });
  it("uses the weekday it will really run on for a once schedule", () => {
    // 2026-12-20 is a Sunday
    expect(
      conflicts(draftAt(8, [], { mode: "once", onceDate: "2026-12-20" }), [weekendCooling]),
    ).toHaveLength(1);
    // 2026-12-16 is a Wednesday
    expect(
      conflicts(draftAt(8, [], { mode: "once", onceDate: "2026-12-16" }), [weekendCooling]),
    ).toHaveLength(0);
  });
  it("shares devices across extra devices in a slot", () => {
    const both = sched({
      schedule_id: "b",
      timeslots: [
        {
          start: "08:00:00",
          actions: [
            { service: "light.turn_on", entity_id: "light.a" },
            { service: "light.turn_on", entity_id: "light.b" },
          ],
        },
        slot("09:00:00", "light.turn_off", "light.a"),
      ],
    });
    const d: Draft = {
      ...emptyDraft(),
      slots: [
        newSlot({ kind: "clock", minutes: min(8) + 30 }, [
          { service: "light.turn_on", entity_id: "light.b" },
        ]),
      ],
    };
    expect(conflicts(d, [both])).toHaveLength(1);
  });
});

describe("capsOf", () => {
  it("lights: on/off only shows no settings, a full light shows all", () => {
    expect(
      capsOf({
        entity_id: "light.a",
        state: "on",
        attributes: { supported_color_modes: ["onoff"] },
      }),
    ).toMatchObject({ brightness: false, colorTemp: false, color: false, transition: false });
    expect(
      capsOf({
        entity_id: "light.b",
        state: "on",
        attributes: {
          supported_color_modes: ["color_temp", "hs"],
          supported_features: 32,
          min_color_temp_kelvin: 2000,
          max_color_temp_kelvin: 6535,
        },
      }),
    ).toMatchObject({
      brightness: true,
      colorTemp: true,
      color: true,
      transition: true,
      kelvin: { min: 2000, max: 6535 },
    });
  });
  it("climate: reads modes without off, range, step and fan modes", () => {
    const c = capsOf({
      entity_id: "climate.a",
      state: "off",
      attributes: {
        hvac_modes: ["off", "cool", "heat_cool"],
        supported_features: 9,
        min_temp: 17,
        max_temp: 32,
        target_temp_step: 0.5,
        fan_modes: ["auto", "low"],
      },
    });
    expect(c).toEqual({
      kind: "climate",
      modes: ["cool", "heat_cool"],
      targetTemp: true,
      tempRange: { min: 17, max: 32, step: 0.5 },
      fanModes: ["auto", "low"],
    });
    expect(
      capsOf({
        entity_id: "climate.b",
        state: "off",
        attributes: { hvac_modes: ["off", "heat"], supported_features: 1, fan_modes: ["low"] },
      }),
    ).toMatchObject({ fanModes: [] });
  });
  it("cover: garage is a caution, position only when supported", () => {
    expect(
      capsOf({
        entity_id: "cover.g",
        state: "closed",
        attributes: { device_class: "garage", supported_features: 3 },
      }),
    ).toMatchObject({ caution: true, position: false, open: true, close: true });
    expect(
      capsOf({
        entity_id: "cover.b",
        state: "open",
        attributes: { device_class: "blind", supported_features: 15 },
      }),
    ).toMatchObject({ caution: false, position: true });
  });
  it("unknown domains are unsupported", () =>
    expect(capsOf({ entity_id: "sensor.t", state: "1", attributes: {} })).toEqual({
      kind: "unsupported",
    }));
});

describe("filter and next run", () => {
  const a = sched({ timeslots: [slot("07:00:00", "climate.turn_off")] });
  it("finds devices, scope and group", () => {
    expect(devicesOf(a)).toEqual([AC]);
    expect(inScope(a, { kind: "all" })).toBe(true);
    expect(inScope(a, { kind: "devices", entities: [AC, "light.x"] })).toBe(true);
    expect(inScope(a, { kind: "devices", entities: ["light.x"] })).toBe(false);
    expect(groupOf(a)).toBe("climate");
  });
  it("next run comes from next_entries, and is null when off or empty", () => {
    const s = sched({
      timeslots: [slot("07:00:00", "climate.turn_off"), slot("19:00:00", "climate.turn_off")],
      next_entries: [1, 0],
      timestamps: ["2026-12-16T07:00:00+02:00", "2026-12-15T19:00:00+02:00"],
    });
    expect(nextRun(s)?.toISOString()).toBe(new Date("2026-12-15T19:00:00+02:00").toISOString());
    expect(nextRun({ ...s, enabled: false })).toBeNull();
    expect(nextRun({ ...s, next_entries: [] })).toBeNull();
  });
});
