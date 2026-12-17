import { describe, expect, it } from "vitest";
import {
  buildActions,
  buildPayload,
  capsOf,
  type Draft,
  draftFromSchedule,
  emptyDraft,
  newSlot,
  parseActions,
  type Schedule,
  validateDraft,
} from "../src/core";

const NOW = new Date(2026, 11, 15, 10, 0); // Tue 15 Dec 2026, 10:00
const clock = (h: number, m = 0) => ({ kind: "clock" as const, minutes: h * 60 + m });
const on = (e: string) => [{ service: "switch.turn_on", entity_id: e }];

function draft(over: Partial<Draft> = {}): Draft {
  return {
    ...emptyDraft(),
    slots: [
      newSlot(clock(7), on("switch.garden")),
      newSlot(clock(22), [{ service: "switch.turn_off", entity_id: "switch.garden" }]),
    ],
    ...over,
  };
}

describe("buildPayload: weekly", () => {
  it("sorts slots, writes HH:MM:SS and always sends both dates", () => {
    const d = draft({
      slots: [newSlot(clock(22), on("switch.a")), newSlot(clock(7), on("switch.a"))],
    });
    const p = buildPayload(d, NOW);
    expect(p.timeslots.map((t) => t.start)).toEqual(["07:00:00", "22:00:00"]);
    expect(p).toMatchObject({
      repeat_type: "repeat",
      weekdays: ["daily"],
      start_date: null,
      end_date: null,
    });
    expect("schedule_id" in p).toBe(false);
    expect("name" in p).toBe(false);
  });
  it("writes explicit days and the date range", () => {
    const p = buildPayload(
      draft({ days: [0, 2, 4], startDate: "2026-12-20", endDate: "2027-02-01", name: " Garden " }),
      NOW,
    );
    expect(p).toMatchObject({
      weekdays: ["mon", "wed", "fri"],
      start_date: "2026-12-20",
      end_date: "2027-02-01",
      name: "Garden",
    });
  });
  it("on edit sends the id, both dates (even null) and an empty name to clear it", () => {
    const p = buildPayload(draft({ scheduleId: "abc123", name: "" }), NOW);
    expect(p).toMatchObject({ schedule_id: "abc123", name: "", start_date: null, end_date: null });
  });
  it("writes conditions only when there are some, and keeps a preserved stop", () => {
    const s = newSlot(clock(8), on("switch.a"));
    s.stop = "09:00:00";
    s.conditions = [{ entity_id: "binary_sensor.x", value: "off", match_type: "is" }];
    const t = buildPayload(draft({ slots: [s, newSlot(clock(9), on("switch.a"))] }), NOW).timeslots;
    expect(t[0]).toMatchObject({
      stop: "09:00:00",
      condition_type: "and",
      track_conditions: false,
    });
    expect(t[0]?.conditions).toHaveLength(1);
    expect(t[1]).not.toHaveProperty("conditions");
  });
});

describe("buildPayload: runs once (NEEDS-LIVE-TEST mapping)", () => {
  it("no days: single, daily, no dates (deletes itself after the next time the slot comes round)", () => {
    const p = buildPayload(
      draft({ mode: "once", days: [], slots: [newSlot(clock(15), on("switch.a"))] }),
      NOW,
    );
    expect(p).toMatchObject({
      repeat_type: "single",
      weekdays: ["daily"],
      start_date: null,
      end_date: null,
    });
  });
  it("on a date: start and end are that date", () => {
    const p = buildPayload(draft({ mode: "once", days: [], onceDate: "2027-01-05" }), NOW);
    expect(p).toMatchObject({
      repeat_type: "single",
      start_date: "2027-01-05",
      end_date: "2027-01-05",
    });
  });
  it("on several weekdays: once on each, from the earliest to the latest next date", () => {
    const p = buildPayload(
      draft({ mode: "once", days: [4, 1], slots: [newSlot(clock(15), on("switch.a"))] }),
      NOW,
    );
    expect(p).toMatchObject({
      weekdays: ["tue", "fri"],
      start_date: "2026-12-15",
      end_date: "2026-12-18",
      repeat_type: "single",
    });
  });
  it("keep switched off after running maps to pause", () => {
    expect(buildPayload(draft({ mode: "once", days: [], keepOff: true }), NOW).repeat_type).toBe(
      "pause",
    );
  });
});

describe("draftFromSchedule", () => {
  const base: Schedule = {
    schedule_id: "a1b2c3",
    weekdays: ["mon", "tue"],
    start_date: null,
    end_date: null,
    timeslots: [
      {
        start: "08:00:00",
        stop: null,
        actions: on("switch.a"),
        conditions: [],
        condition_type: null,
        track_conditions: false,
      },
    ],
    repeat_type: "repeat",
    name: null,
    enabled: true,
    next_entries: [0],
    timestamps: ["2026-12-21T08:00:00+02:00"],
    entity_id: "switch.schedule_a1b2c3",
    tags: ["x"],
  };
  it("reads a weekly schedule and round-trips to the same payload", () => {
    const d = draftFromSchedule(base);
    expect(d).toMatchObject({
      mode: "weekly",
      days: [0, 1],
      name: "",
      scheduleId: "a1b2c3",
      tags: ["x"],
    });
    const p = buildPayload(d, NOW);
    expect(p).toMatchObject({
      weekdays: ["mon", "tue"],
      repeat_type: "repeat",
      start_date: null,
      end_date: null,
    });
    expect(p.timeslots[0]).toEqual({ start: "08:00:00", actions: on("switch.a") });
  });
  it("reads once-on-a-date, once-on-days, once-daily and paused", () => {
    expect(
      draftFromSchedule({
        ...base,
        repeat_type: "single",
        weekdays: ["daily"],
        start_date: "2027-01-05",
        end_date: "2027-01-05",
      }),
    ).toMatchObject({ mode: "once", onceDate: "2027-01-05", days: [] });
    expect(
      draftFromSchedule({
        ...base,
        repeat_type: "single",
        weekdays: ["tue", "fri"],
        start_date: "2026-12-15",
        end_date: "2026-12-18",
      }),
    ).toMatchObject({ mode: "once", days: [1, 4], onceDate: null });
    expect(
      draftFromSchedule({
        ...base,
        repeat_type: "single",
        weekdays: ["daily"],
        start_date: "2026-12-16",
      }),
    ).toMatchObject({ mode: "once", days: [] });
    expect(draftFromSchedule({ ...base, repeat_type: "pause" })).toMatchObject({ keepOff: true });
  });
});

describe("validateDraft", () => {
  const codes = (d: Draft) => validateDraft(d).map((i) => i.code);
  it("accepts a good draft", () => expect(codes(draft())).toEqual([]));
  it("rejects empty, duplicate and action-less slots", () => {
    expect(codes(draft({ slots: [] }))).toContain("no-slots");
    expect(
      codes(
        draft({ slots: [newSlot(clock(7), on("switch.a")), newSlot(clock(7), on("switch.b"))] }),
      ),
    ).toContain("duplicate-time");
    expect(codes(draft({ slots: [newSlot(clock(7), [])] }))).toContain("no-actions");
  });
  it("checks days and dates", () => {
    expect(codes(draft({ days: [] }))).toContain("no-days");
    expect(codes(draft({ startDate: "2026-13-40" }))).toContain("bad-date");
    expect(codes(draft({ startDate: "2027-02-01", endDate: "2027-01-01" }))).toContain(
      "date-order",
    );
    expect(codes(draft({ mode: "once", days: [], startDate: "2027-01-01" }))).toContain(
      "range-on-once",
    );
    expect(codes(draft({ mode: "once", days: [] }))).toEqual([]);
  });
});

describe("actions round-trip", () => {
  const light = capsOf({
    entity_id: "light.a",
    state: "on",
    attributes: { supported_color_modes: ["color_temp", "hs"], supported_features: 32 },
  });
  const climate = capsOf({
    entity_id: "climate.a",
    state: "off",
    attributes: {
      hvac_modes: ["off", "cool", "heat", "heat_cool", "fan_only"],
      supported_features: 1 | 8,
      fan_modes: ["auto", "low"],
      min_temp: 17,
      max_temp: 32,
    },
  });
  const cover = capsOf({
    entity_id: "cover.a",
    state: "closed",
    attributes: { supported_features: 15, device_class: "garage" },
  });
  it("builds and re-reads the supported choices", () => {
    const cases: [string, ReturnType<typeof capsOf>, Parameters<typeof buildActions>[2]][] = [
      ["switch.a", { kind: "switch", domain: "switch" }, { kind: "switch", on: true }],
      ["light.a", light, { kind: "light", on: true, brightness: 60, kelvin: 2700, transition: 5 }],
      ["light.a", light, { kind: "light", on: true, hs: [30, 80] }],
      ["light.a", light, { kind: "light", on: false }],
      ["climate.a", climate, { kind: "climate", mode: "cool", temperature: 24, fan: "low" }],
      ["climate.a", climate, { kind: "climate", mode: "fan_only" }],
      ["climate.a", climate, { kind: "climate", mode: "off" }],
      ["cover.a", cover, { kind: "cover", command: "open" }],
    ];
    for (const [id, caps, choice] of cases) {
      expect(parseActions(id, buildActions(id, caps, choice))).toEqual(choice);
    }
  });
  it("climate: temperature goes in one atomic call, fan is a second call, off is turn_off", () => {
    expect(
      buildActions("climate.a", climate, {
        kind: "climate",
        mode: "cool",
        temperature: 24,
        fan: "low",
      }),
    ).toEqual([
      {
        service: "climate.set_temperature",
        entity_id: "climate.a",
        service_data: { temperature: 24, hvac_mode: "cool" },
      },
      {
        service: "climate.set_fan_mode",
        entity_id: "climate.a",
        service_data: { fan_mode: "low" },
      },
    ]);
    expect(
      buildActions("climate.a", climate, { kind: "climate", mode: "off", fan: "low" }),
    ).toEqual([{ service: "climate.turn_off", entity_id: "climate.a" }]);
  });
  it("leaves out settings the device cannot do", () => {
    const basic = capsOf({
      entity_id: "light.b",
      state: "on",
      attributes: { supported_color_modes: ["onoff"] },
    });
    expect(
      buildActions("light.b", basic, {
        kind: "light",
        on: true,
        brightness: 50,
        kelvin: 3000,
        transition: 3,
      }),
    ).toEqual([{ service: "light.turn_on", entity_id: "light.b" }]);
  });
  it("returns null for actions the simple editor cannot show faithfully", () => {
    expect(
      parseActions("light.a", [
        { service: "light.turn_on", entity_id: "light.a", service_data: { effect: "rainbow" } },
      ]),
    ).toBeNull();
    expect(
      parseActions("switch.a", [{ service: "switch.toggle", entity_id: "switch.a" }]),
    ).toBeNull();
    expect(parseActions("switch.zz", on("switch.a"))).toBeNull();
  });
});
