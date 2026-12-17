import type { ClimateCaps, CoverCaps, DeviceCaps, LightCaps } from "./caps";
import type { Action } from "./types";

/** What the person picked for one device in one slot. Turned into backend actions and back. */
export type Choice =
  | { kind: "switch"; on: boolean }
  | {
      kind: "light";
      on: boolean;
      brightness?: number; // percent
      kelvin?: number;
      hs?: [number, number];
      transition?: number; // seconds
    }
  | {
      kind: "climate";
      /** hvac mode as the entity reports it, or "off" */
      mode: string;
      temperature?: number;
      fan?: string;
    }
  | { kind: "cover"; command: "open" | "close" | "position"; position?: number; tilt?: number }
  | { kind: "scene" };

const act = (service: string, entity_id: string, data?: Record<string, unknown>): Action => {
  const a: Action = { service, entity_id };
  if (data && Object.keys(data).length > 0) a.service_data = data;
  return a;
};

/** Choice to backend actions for one device. The main action always comes first. */
export function buildActions(entityId: string, caps: DeviceCaps, c: Choice): Action[] {
  switch (c.kind) {
    case "switch": {
      const domain = entityId.split(".")[0];
      return [act(`${domain}.${c.on ? "turn_on" : "turn_off"}`, entityId)];
    }
    case "scene":
      return [act(entityId.startsWith("script.") ? "script.turn_on" : "scene.turn_on", entityId)];
    case "light": {
      if (!c.on) {
        return [act("light.turn_off", entityId, c.transition ? { transition: c.transition } : {})];
      }
      const l = caps.kind === "light" ? (caps as LightCaps) : null;
      const data: Record<string, unknown> = {};
      if (l?.brightness && c.brightness !== undefined) data.brightness_pct = c.brightness;
      if (c.hs && l?.color) data.hs_color = c.hs;
      else if (c.kelvin !== undefined && l?.colorTemp) data.color_temp_kelvin = c.kelvin;
      if (l?.transition && c.transition) data.transition = c.transition;
      return [act("light.turn_on", entityId, data)];
    }
    case "climate": {
      const cl = caps.kind === "climate" ? (caps as ClimateCaps) : null;
      if (c.mode === "off") return [act("climate.turn_off", entityId)];
      const out: Action[] = [];
      if (c.temperature !== undefined && cl?.targetTemp) {
        out.push(
          act("climate.set_temperature", entityId, {
            temperature: c.temperature,
            hvac_mode: c.mode,
          }),
        );
      } else {
        out.push(act("climate.set_hvac_mode", entityId, { hvac_mode: c.mode }));
      }
      if (c.fan && cl && cl.fanModes.length > 0)
        out.push(act("climate.set_fan_mode", entityId, { fan_mode: c.fan }));
      return out;
    }
    case "cover": {
      const cv = caps.kind === "cover" ? (caps as CoverCaps) : null;
      if (c.command === "open") return [act("cover.open_cover", entityId)];
      if (c.command === "close") return [act("cover.close_cover", entityId)];
      const out: Action[] = [];
      if (cv?.position && c.position !== undefined)
        out.push(act("cover.set_cover_position", entityId, { position: c.position }));
      if (cv?.tilt && c.tilt !== undefined)
        out.push(act("cover.set_cover_tilt_position", entityId, { tilt_position: c.tilt }));
      return out;
    }
  }
}

/**
 * Read a slot's actions for one entity back into a Choice. Returns null when the actions are not
 * something the simple editor can show faithfully (the slot then belongs to the Custom action page).
 */
export function parseActions(entityId: string, actions: readonly Action[]): Choice | null {
  const mine = actions.filter((a) => a.entity_id === entityId);
  if (mine.length === 0) return null;
  const first = mine[0];
  if (!first) return null;
  const data = (a: Action) => a.service_data ?? {};
  const extraKeys = (a: Action, allowed: string[]) =>
    Object.keys(data(a)).every((k) => allowed.includes(k));
  const [domain, service] = first.service.split(".");
  switch (domain) {
    case "switch":
    case "input_boolean":
    case "fan":
    case "humidifier":
      if (
        mine.length === 1 &&
        Object.keys(data(first)).length === 0 &&
        (service === "turn_on" || service === "turn_off")
      )
        return { kind: "switch", on: service === "turn_on" };
      return null;
    case "scene":
    case "script":
      return mine.length === 1 && service === "turn_on" ? { kind: "scene" } : null;
    case "light": {
      if (mine.length !== 1) return null;
      if (service === "turn_off") {
        if (!extraKeys(first, ["transition"])) return null;
        const t = data(first).transition;
        return typeof t === "number"
          ? { kind: "light", on: false, transition: t }
          : { kind: "light", on: false };
      }
      if (
        service !== "turn_on" ||
        !extraKeys(first, ["brightness_pct", "color_temp_kelvin", "hs_color", "transition"])
      )
        return null;
      const d = data(first);
      const c: Choice = { kind: "light", on: true };
      if (typeof d.brightness_pct === "number") c.brightness = d.brightness_pct;
      if (typeof d.color_temp_kelvin === "number") c.kelvin = d.color_temp_kelvin;
      if (Array.isArray(d.hs_color) && d.hs_color.length === 2)
        c.hs = [Number(d.hs_color[0]), Number(d.hs_color[1])];
      if (typeof d.transition === "number") c.transition = d.transition;
      return c;
    }
    case "climate": {
      const fanAct = mine.find((a) => a.service === "climate.set_fan_mode");
      const main = mine.find((a) => a.service !== "climate.set_fan_mode");
      if (!main || mine.length !== (fanAct ? 2 : 1)) return null;
      const fan =
        fanAct && typeof data(fanAct).fan_mode === "string"
          ? (data(fanAct).fan_mode as string)
          : undefined;
      let c: Choice | null = null;
      if (main.service === "climate.turn_off") c = { kind: "climate", mode: "off" };
      else if (
        main.service === "climate.set_hvac_mode" &&
        extraKeys(main, ["hvac_mode"]) &&
        typeof data(main).hvac_mode === "string"
      )
        c = { kind: "climate", mode: data(main).hvac_mode as string };
      else if (
        main.service === "climate.set_temperature" &&
        extraKeys(main, ["temperature", "hvac_mode"]) &&
        typeof data(main).temperature === "number" &&
        typeof data(main).hvac_mode === "string"
      )
        c = {
          kind: "climate",
          mode: data(main).hvac_mode as string,
          temperature: data(main).temperature as number,
        };
      if (!c) return null;
      if (fan !== undefined && c.kind === "climate") c.fan = fan;
      return c;
    }
    case "cover": {
      if (service === "open_cover" && mine.length === 1) return { kind: "cover", command: "open" };
      if (service === "close_cover" && mine.length === 1)
        return { kind: "cover", command: "close" };
      const pos = mine.find((a) => a.service === "cover.set_cover_position");
      const tilt = mine.find((a) => a.service === "cover.set_cover_tilt_position");
      if (!pos && !tilt) return null;
      if (mine.length !== (pos ? 1 : 0) + (tilt ? 1 : 0)) return null;
      const c: Choice = { kind: "cover", command: "position" };
      if (pos && typeof data(pos).position === "number") c.position = data(pos).position as number;
      if (tilt && typeof data(tilt).tilt_position === "number")
        c.tilt = data(tilt).tilt_position as number;
      return c;
    }
    default:
      return null;
  }
}

/** True for "switch it off" actions. Used by the overlap rule (off slots are points in time). */
export function isOffAction(a: Action): boolean {
  if (a.service.endsWith(".turn_off")) return true;
  if (a.service === "climate.set_hvac_mode" && a.service_data?.hvac_mode === "off") return true;
  return false;
}

export function isOffSlot(actions: readonly Action[]): boolean {
  return actions.length > 0 && actions.every(isOffAction);
}
