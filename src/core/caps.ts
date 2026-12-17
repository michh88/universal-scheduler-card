/** What a device can do, read from its state attributes (never hard-coded, never guessed). */

export interface HassState {
  entity_id: string;
  state: string;
  attributes: Record<string, unknown>;
}

const LIGHT_BRIGHTNESS_MODES = [
  "brightness",
  "color_temp",
  "hs",
  "xy",
  "rgb",
  "rgbw",
  "rgbww",
  "white",
];
const LIGHT_COLOR_MODES = ["hs", "xy", "rgb", "rgbw", "rgbww"];
const GUARDED_COVER_CLASSES = ["garage", "door", "gate"];

export interface SwitchCaps {
  kind: "switch";
  domain: string;
}
export interface LightCaps {
  kind: "light";
  brightness: boolean;
  colorTemp: boolean;
  kelvin: { min: number; max: number };
  color: boolean;
  transition: boolean;
}
export interface ClimateCaps {
  kind: "climate";
  /** HVAC modes except "off", exactly as the entity reports them. */
  modes: string[];
  targetTemp: boolean;
  tempRange: { min: number; max: number; step: number };
  fanModes: string[];
}
export interface CoverCaps {
  kind: "cover";
  open: boolean;
  close: boolean;
  position: boolean;
  tilt: boolean;
  deviceClass: string | null;
  /** True for garage doors, doors and gates: opening them unattended needs a plain warning. */
  caution: boolean;
}
export interface SceneCaps {
  kind: "scene";
}
export interface UnsupportedCaps {
  kind: "unsupported";
}
export type DeviceCaps =
  SwitchCaps | LightCaps | ClimateCaps | CoverCaps | SceneCaps | UnsupportedCaps;

export const domainOf = (entityId: string): string => entityId.split(".")[0] ?? "";

/** Devices with plain "turn on / turn off" services (the same buttons as a switch). */
export const SWITCH_LIKE = [
  "switch",
  "input_boolean",
  "fan",
  "humidifier",
  "automation",
  "media_player",
  "siren",
  "water_heater",
  "remote",
];
/** Devices with their own buttons in the editor. */
const NATIVE = ["light", "climate", "cover", "scene", "script"];
/**
 * Other devices Home Assistant can control. They have no ready-made buttons, so the editor starts them
 * on a custom action with this service, which the person can change.
 */
export const CUSTOM_START: Record<string, string> = {
  lock: "lock.lock",
  vacuum: "vacuum.start",
  lawn_mower: "lawn_mower.start_mowing",
  button: "button.press",
  input_button: "input_button.press",
  valve: "valve.open_valve",
  number: "number.set_value",
  input_number: "input_number.set_value",
  select: "select.select_option",
  input_select: "input_select.select_option",
};
/** Every kind of device the card can schedule. */
export const CONTROLLABLE = [...NATIVE, ...SWITCH_LIKE, ...Object.keys(CUSTOM_START)];

/** The custom action a device without ready-made buttons starts with, or null if it has buttons. */
export function customStart(
  state: HassState,
): { service: string; data: Record<string, unknown> } | null {
  const domain = domainOf(state.entity_id);
  const service = CUSTOM_START[domain];
  if (!service) return null;
  const data: Record<string, unknown> = {};
  const cur = state.state;
  if (domain === "number" || domain === "input_number") {
    const n = Number(cur);
    data.value = Number.isFinite(n) && cur.trim() !== "" ? n : 0;
  } else if (domain === "select" || domain === "input_select") {
    const opts = state.attributes.options;
    data.option =
      typeof cur === "string" && Array.isArray(opts) && opts.includes(cur)
        ? cur
        : ((opts as string[] | undefined)?.[0] ?? "");
  }
  return { service, data };
}

const strings = (v: unknown): string[] =>
  Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
const num = (v: unknown, fallback: number): number =>
  typeof v === "number" && Number.isFinite(v) ? v : fallback;
const feature = (state: HassState, bit: number): boolean =>
  (num(state.attributes.supported_features, 0) & bit) !== 0;

export function capsOf(state: HassState): DeviceCaps {
  const a = state.attributes;
  const domain = domainOf(state.entity_id);
  switch (domain) {
    case "switch":
    case "input_boolean":
    case "fan":
    case "humidifier":
    case "automation":
    case "media_player":
    case "siren":
    case "water_heater":
    case "remote":
      return { kind: "switch", domain };
    case "scene":
    case "script":
      return { kind: "scene" };
    case "light": {
      const modes = strings(a.supported_color_modes);
      return {
        kind: "light",
        brightness: modes.some((m) => LIGHT_BRIGHTNESS_MODES.includes(m)),
        colorTemp: modes.includes("color_temp"),
        kelvin: {
          min: num(a.min_color_temp_kelvin, 2000),
          max: num(a.max_color_temp_kelvin, 6500),
        },
        color: modes.some((m) => LIGHT_COLOR_MODES.includes(m)),
        transition: feature(state, 32),
      };
    }
    case "climate": {
      const min = num(a.min_temp, 7);
      const max = num(a.max_temp, 35);
      return {
        kind: "climate",
        modes: strings(a.hvac_modes).filter((m) => m !== "off"),
        targetTemp: feature(state, 1),
        tempRange: { min, max, step: num(a.target_temp_step, num(a.precision, 1)) },
        fanModes: feature(state, 8) ? strings(a.fan_modes) : [],
      };
    }
    case "cover": {
      const deviceClass = typeof a.device_class === "string" ? a.device_class : null;
      return {
        kind: "cover",
        open: feature(state, 1),
        close: feature(state, 2),
        position: feature(state, 4),
        tilt: feature(state, 128),
        deviceClass,
        caution: deviceClass !== null && GUARDED_COVER_CLASSES.includes(deviceClass),
      };
    }
    default:
      return { kind: "unsupported" };
  }
}
