import { describe, expect, it } from "vitest";
import {
  addSlot,
  buildPayload,
  type GuardConfig,
  type HassState,
  hasGuard,
  modelFromSchedule,
  newModel,
  ownConditions,
  payloadFromSchedule,
  removeSlot,
  type Schedule,
  setChoice,
  setEntity,
  setGuard,
  setOwnConditions,
  setSlotTime,
} from "../src/core";

const st = (
  entity_id: string,
  attributes: Record<string, unknown> = {},
  state = "off",
): [string, HassState] => [entity_id, { entity_id, state, attributes }];
const states: Record<string, HassState> = Object.fromEntries([
  st("climate.ac", {
    hvac_modes: ["off", "cool", "heat", "heat_cool", "fan_only"],
    supported_features: 9,
    min_temp: 17,
    max_temp: 32,
    fan_modes: ["auto", "low"],
  }),
  st("light.a", { supported_color_modes: ["onoff"] }),
  st("light.b", { supported_color_modes: ["onoff"] }),
  st("switch.garden"),
  st("cover.garage", { device_class: "garage", supported_features: 3 }),
]);
const NOW = new Date(2026, 11, 15, 10, 0);
const clock = (h: number, m = 0) => ({ kind: "clock" as const, minutes: h * 60 + m });
const guard: GuardConfig = {
  label: "Skip on holiday",
  entity: "input_boolean.holiday_mode",
  state: "off",
};

describe("new schedules", () => {
  it("starts from a sensible default for the device", () => {
    const m = newModel("climate.ac", states, clock(7));
    expect(m.choices[0]).toEqual({ kind: "climate", mode: "cool", temperature: 22 });
    expect(m.draft.slots[0]?.actions[0]).toMatchObject({
      service: "climate.set_temperature",
      service_data: { temperature: 22, hvac_mode: "cool" },
    });
  });
  it("a second time flips to the opposite (on then off, open then close)", () => {
    let m = newModel("switch.garden", states, clock(7));
    m = addSlot(m, clock(22), states);
    expect(m.draft.slots.map((s) => s.actions[0]?.service)).toEqual([
      "switch.turn_on",
      "switch.turn_off",
    ]);
    let g = newModel("cover.garage", states, clock(7));
    g = addSlot(g, clock(22), states);
    expect(g.choices).toEqual([
      { kind: "cover", command: "open" },
      { kind: "cover", command: "close" },
    ]);
  });
  it("removing a slot keeps at least one", () => {
    let m = addSlot(newModel("switch.garden", states, clock(7)), clock(8), states);
    m = removeSlot(m, 0, states);
    expect(m.draft.slots).toHaveLength(1);
    expect(removeSlot(m, 0, states).draft.slots).toHaveLength(1);
  });
  it("changing the device resets the choices and drops it from the extras", () => {
    let m = newModel("light.a", states, clock(7));
    m = { ...m, extras: [{ entity: "light.b", mode: "follow" }] };
    m = setEntity(m, "light.b", states);
    expect(m.entity).toBe("light.b");
    expect(m.extras).toEqual([]);
  });
});

describe("extra devices", () => {
  it("follow, opposite, always on, always off", () => {
    let m = newModel("light.a", states, clock(19));
    m = addSlot(m, clock(23), states);
    m = {
      ...m,
      extras: [
        { entity: "light.b", mode: "opposite" },
        { entity: "switch.garden", mode: "on" },
      ],
    };
    m = setChoice(m, 0, { kind: "light", on: true }, states);
    m = setChoice(m, 1, { kind: "light", on: false }, states);
    const svc = (i: number) => m.draft.slots[i]?.actions.map((a) => `${a.entity_id}:${a.service}`);
    expect(svc(0)).toEqual([
      "light.a:light.turn_on",
      "light.b:light.turn_off",
      "switch.garden:switch.turn_on",
    ]);
    expect(svc(1)).toEqual([
      "light.a:light.turn_off",
      "light.b:light.turn_on",
      "switch.garden:switch.turn_on",
    ]);
  });
  it("is read back from a stored schedule", () => {
    let m = addSlot(newModel("light.a", states, clock(19)), clock(23), states);
    m = { ...m, extras: [{ entity: "light.b", mode: "opposite" }] };
    m = setChoice(m, 0, { kind: "light", on: true }, states);
    m = setChoice(m, 1, { kind: "light", on: false }, states);
    const p = buildPayload(m.draft, NOW);
    const back = modelFromSchedule(stored(p.timeslots), states);
    expect(back.raw).toBe(false);
    expect(back.extras).toEqual([{ entity: "light.b", mode: "opposite" }]);
    expect(back.entity).toBe("light.a");
  });
});

function stored(timeslots: Schedule["timeslots"], over: Partial<Schedule> = {}): Schedule {
  return {
    schedule_id: "abc123",
    weekdays: ["daily"],
    start_date: null,
    end_date: null,
    timeslots,
    repeat_type: "repeat",
    name: "N",
    enabled: true,
    next_entries: [],
    timestamps: [],
    entity_id: "switch.schedule_abc123",
    tags: ["keep"],
    ...over,
  };
}

describe("reading schedules made elsewhere", () => {
  it("a single identical custom action becomes the Custom action", () => {
    const a = {
      service: "cover.toggle",
      entity_id: "cover.garage",
      service_data: { x: 40 },
    };
    const m = modelFromSchedule(stored([{ start: "sunset+00:30:00", actions: [a] }]), states);
    expect(m.custom).toEqual({
      service: "cover.toggle",
      data: { x: 40 },
    });
    expect(m.raw).toBe(false);
  });
  it("anything else is kept untouched (raw) and not rewritten", () => {
    const acts = [
      { service: "light.turn_on", entity_id: "light.a", service_data: { effect: "x" } },
      { service: "notify.me", service_data: { message: "hi" } },
    ];
    const m = modelFromSchedule(
      stored([
        { start: "08:00:00", actions: acts },
        { start: "09:00:00", actions: [{ service: "light.turn_off", entity_id: "light.a" }] },
      ]),
      states,
    );
    expect(m.raw).toBe(true);
    const out = buildPayload(setSlotTime(m, 0, clock(8, 30)).draft, NOW);
    expect(out.timeslots[0]?.actions).toEqual(acts);
  });
  it("round-trips a simple schedule to the same body, keeping name and tags out of the way", () => {
    const sch = stored(
      [{ start: "08:00:00", actions: [{ service: "switch.turn_on", entity_id: "switch.garden" }] }],
      { weekdays: ["mon", "wed"] },
    );
    const m = modelFromSchedule(sch, states);
    expect(m.draft.tags).toEqual(["keep"]);
    const p = buildPayload(m.draft, NOW);
    expect(p).toMatchObject({ weekdays: ["mon", "wed"], schedule_id: "abc123", name: "N" });
    expect("tags" in p).toBe(false); // tags are left alone on edit
  });
});

describe("skip rule and conditions", () => {
  const base = () => addSlot(newModel("light.a", states, clock(18)), clock(23), states);
  it("adds and removes the skip rule on every slot, without touching the person's own conditions", () => {
    let m = base();
    m = setOwnConditions(
      m,
      [guard],
      [{ entity_id: "person.me", value: "home", match_type: "is" }],
      "and",
      true,
    );
    expect(hasGuard(m, guard)).toBe(false);
    m = setGuard(m, guard, true);
    expect(hasGuard(m, guard)).toBe(true);
    expect(m.draft.slots.every((s) => s.conditions.length === 2)).toBe(true);
    expect(ownConditions(m, [guard])).toEqual([
      { entity_id: "person.me", value: "home", match_type: "is" },
    ]);
    m = setOwnConditions(m, [guard], [], "and", false);
    expect(hasGuard(m, guard)).toBe(true);
    m = setGuard(m, guard, false);
    expect(m.draft.slots.every((s) => s.conditions.length === 0)).toBe(true);
  });
  it("different conditions per slot make the conditions page read-only", () => {
    const sch = stored([
      {
        start: "08:00:00",
        conditions: [{ entity_id: "a.b", value: "on", match_type: "is" }],
        actions: [{ service: "switch.turn_on", entity_id: "switch.garden" }],
      },
      { start: "09:00:00", actions: [{ service: "switch.turn_off", entity_id: "switch.garden" }] },
    ]);
    const m = modelFromSchedule(sch, states);
    expect(m.condsMixed).toBe(true);
    expect(setOwnConditions(m, [], [], "and", false)).toBe(m);
  });
});

describe("payloadFromSchedule (Undo and Duplicate)", () => {
  it("keeps weekday tokens, dates, stop, conditions and tags exactly", () => {
    const sch = stored(
      [
        {
          start: "08:00:00",
          stop: "09:00:00",
          conditions: [{ entity_id: "a.b", value: 1, match_type: "above" }],
          condition_type: "or",
          track_conditions: true,
          actions: [{ service: "switch.turn_on", entity_id: "switch.garden" }],
        },
      ],
      {
        weekdays: ["workday"],
        start_date: "2027-01-01",
        end_date: "2027-02-01",
        repeat_type: "pause",
      },
    );
    const p = payloadFromSchedule(sch);
    expect(p).toMatchObject({
      weekdays: ["workday"],
      start_date: "2027-01-01",
      end_date: "2027-02-01",
      repeat_type: "pause",
      name: "N",
      tags: ["keep"],
    });
    expect(p.timeslots[0]).toMatchObject({
      stop: "09:00:00",
      condition_type: "or",
      track_conditions: true,
    });
    expect("schedule_id" in p).toBe(false);
  });
});

describe("devices without ready-made buttons", () => {
  const more: Record<string, HassState> = Object.fromEntries([
    st("lock.front", {}, "locked"),
    st("vacuum.robot", {}, "docked"),
    st("select.mode", { options: ["eco", "boost"] }, "eco"),
    st("number.level", {}, "5"),
    st("media_player.tv", {}, "off"),
  ]);
  it("start on a custom action for that device type", () => {
    const m = newModel("lock.front", more, { kind: "clock", minutes: 480 });
    expect(m.custom?.service).toBe("lock.lock");
    expect(m.choices.every((c) => c === null)).toBe(true);
    expect(newModel("vacuum.robot", more, { kind: "clock", minutes: 480 }).custom?.service).toBe(
      "vacuum.start",
    );
    expect(newModel("select.mode", more, { kind: "clock", minutes: 480 }).custom).toEqual({
      service: "select.select_option",
      data: { option: "eco" },
    });
    expect(newModel("number.level", more, { kind: "clock", minutes: 480 }).custom).toEqual({
      service: "number.set_value",
      data: { value: 5 },
    });
  });
  it("treat media players like switches (simple on and off buttons)", () => {
    const m = newModel("media_player.tv", more, { kind: "clock", minutes: 480 });
    expect(m.custom).toBeNull();
    expect(setEntity(m, "lock.front", more).custom?.service).toBe("lock.lock");
  });
});
