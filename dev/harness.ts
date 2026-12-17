import "../src/main";

// Home Assistant provides <ha-card>; the harness needs a stand-in.
if (!customElements.get("ha-card")) {
  customElements.define(
    "ha-card",
    class extends HTMLElement {
      constructor() {
        super();
        this.attachShadow({ mode: "open" }).innerHTML =
          "<style>:host{display:block;background:var(--card-background-color);border:1px solid var(--ha-card-border-color);border-radius:var(--ha-card-border-radius);overflow:hidden;color:var(--primary-text-color)}</style><slot></slot>";
      }
    },
  );
}

import {
  type Action,
  buildPayload,
  type Draft,
  emptyDraft,
  newSlot,
  type SchedulePayload,
} from "../src/core";
import { MockHass } from "../src/mock/mock-hass";
import { sampleStates } from "./sample-states";

/** Mounts the real card on a fake Home Assistant with a fake Scheduler. Nothing here talks to a real system. */
const hass = new MockHass({ latency: 120, isAdmin: true });
hass.states = sampleStates();
(window as unknown as { __hass: unknown }).__hass = hass;
const hs = hass as unknown as { user: { is_admin: boolean }; config: unknown; locale: unknown };
hs.config = { unit_system: { temperature: "°C" } };
hs.locale = { time_format: "12", language: "en" };

const q = new URLSearchParams(location.search);
document.documentElement.dataset.theme = q.get("theme") ?? "light";
const $ = (id: string) => document.getElementById(id) as HTMLElement;
const clock = (h: number, m = 0) => ({ kind: "clock" as const, minutes: h * 60 + m });
const A = (service: string, entity_id: string, service_data?: Record<string, unknown>): Action => ({
  service,
  entity_id,
  ...(service_data ? { service_data } : {}),
});

function seed(
  name: string,
  days: number[],
  slots: [number, Action[]][],
  extra: Partial<Draft> = {},
) {
  const d: Draft = {
    ...emptyDraft(),
    name,
    days,
    slots: slots.map(([min, a]) => newSlot(clock(Math.floor(min / 60), min % 60), a)),
    ...extra,
  };
  void hass.callApi("POST", "scheduler/add", buildPayload(d, new Date()) as SchedulePayload);
}
if (q.get("seed") !== "0") {
  seed(
    "Weekend morning cooling",
    [5, 6],
    [
      [
        420,
        [
          A("climate.set_temperature", "climate.living_room_ac", {
            temperature: 22,
            hvac_mode: "cool",
          }),
        ],
      ],
      [600, [A("climate.turn_off", "climate.living_room_ac")]],
    ],
  );
  seed(
    "Evening aircon off",
    [0, 1, 2, 3, 4, 5, 6],
    [[1350, [A("climate.turn_off", "climate.living_room_ac")]]],
  );
  seed(
    "Weekday heating",
    [0, 1, 2, 3, 4],
    [
      [
        390,
        [
          A("climate.set_temperature", "climate.living_room_ac", {
            temperature: 21,
            hvac_mode: "heat",
          }),
          A("climate.set_fan_mode", "climate.living_room_ac", { fan_mode: "low" }),
        ],
      ],
      [510, [A("climate.turn_off", "climate.living_room_ac")]],
      [
        1020,
        [
          A("climate.set_temperature", "climate.living_room_ac", {
            temperature: 21,
            hvac_mode: "heat",
          }),
        ],
      ],
      [1320, [A("climate.turn_off", "climate.living_room_ac")]],
    ],
  );
  seed(
    "Desk light, warm evening",
    [0, 1, 2, 3, 4, 5, 6],
    [
      [1170, [A("light.turn_on", "light.strip", { brightness_pct: 40, color_temp_kelvin: 2700 })]],
      [1380, [A("light.turn_off", "light.strip")]],
    ],
  );
  seed("Garden lights", [1, 3, 5], [[1200, [A("switch.turn_on", "switch.garden")]]]);
  seed(
    "Close garage at night",
    [0, 1, 2, 3, 4, 5, 6],
    [[1350, [A("cover.close_cover", "cover.garage")]]],
  );
  seed(
    "Guests arriving",
    [],
    [
      [
        960,
        [
          A("climate.set_temperature", "climate.living_room_ac", {
            temperature: 23,
            hvac_mode: "heat",
          }),
        ],
      ],
    ],
    { mode: "once" },
  );
}

type Cfg = Record<string, unknown>;
const presets: Record<string, Cfg> = {
  "All schedules": { type: "custom:universal-scheduler-card" },
  "One device": { type: "custom:universal-scheduler-card", entity: "climate.living_room_ac" },
  "Some devices": {
    type: "custom:universal-scheduler-card",
    entities: ["light.lamp", "light.strip", "switch.garden"],
  },
  "Alarm rows": { type: "custom:universal-scheduler-card", row_style: "alarm" },
  "One line": {
    type: "custom:universal-scheduler-card",
    row_style: "one_line",
    show_next_run: false,
    day_bar: false,
    days: "text",
  },
  "View only": { type: "custom:universal-scheduler-card", read_only: true },
  "With skip rule": {
    type: "custom:universal-scheduler-card",
    guards: [
      {
        label: "Skip while on holiday",
        entity: "input_boolean.holiday_mode",
        state: "off",
      },
    ],
  },
};

const stage = $("stage");
function mount(cfg: Cfg) {
  stage.replaceChildren();
  const col = document.createElement("div");
  col.className = "col";
  const card = document.createElement("universal-scheduler-card") as HTMLElement & {
    setConfig(c: unknown): void;
    hass: unknown;
  };
  const ta = document.createElement("textarea");
  const err = document.createElement("div");
  err.className = "err";
  ta.value = JSON.stringify(cfg, null, 2);
  const apply = () => {
    try {
      card.setConfig(JSON.parse(ta.value));
      err.textContent = "";
    } catch (e) {
      err.textContent = (e as Error).message;
    }
  };
  ta.oninput = apply;
  card.setConfig(cfg);
  card.hass = hass;
  const h = document.createElement("h3");
  h.textContent = "Card";
  const h2 = document.createElement("h3");
  h2.textContent = "Card configuration (JSON)";
  col.append(h, card, h2, ta, err);
  stage.append(col);
}

const bar = $("bar");
const sel = document.createElement("select");
for (const k of Object.keys(presets)) sel.append(new Option(k, k));
sel.onchange = () => mount(presets[sel.value] as Cfg);
const mk = (label: string, fn: () => void) => {
  const b = document.createElement("button");
  b.textContent = label;
  b.onclick = fn;
  return b;
};
bar.append(
  sel,
  mk(
    "Light / dark",
    () =>
      (document.documentElement.dataset.theme =
        document.documentElement.dataset.theme === "dark" ? "light" : "dark"),
  ),
  mk("Admin / non-admin", () => {
    hs.user.is_admin = !hs.user.is_admin;
    (stage.querySelector("universal-scheduler-card") as HTMLElement | null)?.dispatchEvent(
      new Event("x"),
    );
  }),
  mk("Fail next save", () => {
    hass.failNext.add = "The component rejected this schedule.";
    hass.failNext.edit = "The component rejected this schedule.";
  }),
);
const preset = q.get("preset");
if (preset && presets[preset]) sel.value = preset;
mount(presets[sel.value] as Cfg);
