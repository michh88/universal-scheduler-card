import type { Choice, ClimateCaps, CoverCaps, DeviceCaps } from "../core";
import type { IconName } from "./icons";
import { MODE_ICON, modeLabel } from "./labels";

/** The buttons offered for "What should it do?", from what the device really supports. */
export interface ActionOption {
  key: string;
  label: string;
  icon: IconName;
}

export function actionOptions(caps: DeviceCaps, garage: boolean): ActionOption[] {
  switch (caps.kind) {
    case "climate":
      return [
        ...caps.modes.map((m) => ({
          key: m,
          label: modeLabel(m),
          icon: MODE_ICON[m] ?? ("ac" as IconName),
        })),
        { key: "off", label: "Turn off", icon: "power" as IconName },
      ];
    case "cover": {
      const out: ActionOption[] = [];
      if (caps.open !== false)
        out.push({ key: "open", label: "Open", icon: garage ? "garageOpen" : "shutterOpen" });
      if (caps.close !== false)
        out.push({ key: "close", label: "Close", icon: garage ? "garage" : "shutter" });
      if (caps.position || caps.tilt)
        out.push({ key: "position", label: "Set position", icon: "updown" });
      return out;
    }
    case "scene":
      return [{ key: "scene", label: "Activate", icon: "play" }];
    case "light":
    case "switch":
      return [
        { key: "on", label: "Turn on", icon: "toggle" },
        { key: "off", label: "Turn off", icon: "power" },
      ];
    default:
      return [];
  }
}

export function selectedKey(c: Choice | null): string {
  if (!c) return "";
  switch (c.kind) {
    case "climate":
      return c.mode;
    case "cover":
      return c.command;
    case "scene":
      return "scene";
    default:
      return c.on ? "on" : "off";
  }
}

const TEMP_MODES = ["cool", "heat", "heat_cool", "auto"];

/** Pick an action key and keep the settings that still make sense. */
export function chooseAction(caps: DeviceCaps, prev: Choice | null, key: string): Choice | null {
  switch (caps.kind) {
    case "climate": {
      const cl = caps as ClimateCaps;
      if (key === "off") return { kind: "climate", mode: "off" };
      const c: Choice = { kind: "climate", mode: key };
      if (cl.targetTemp && TEMP_MODES.includes(key)) {
        const before = prev?.kind === "climate" ? prev.temperature : undefined;
        c.temperature = before ?? Math.max(cl.tempRange.min, Math.min(cl.tempRange.max, 22));
      }
      if (prev?.kind === "climate" && prev.fan && cl.fanModes.includes(prev.fan)) c.fan = prev.fan;
      return c;
    }
    case "cover": {
      const cv = caps as CoverCaps;
      if (key === "position")
        return {
          kind: "cover",
          command: "position",
          ...(cv.position ? { position: 50 } : { tilt: 50 }),
        };
      return { kind: "cover", command: key === "open" ? "open" : "close" };
    }
    case "scene":
      return { kind: "scene" };
    case "light":
      return key === "on" ? { kind: "light", on: true } : { kind: "light", on: false };
    case "switch":
      return { kind: "switch", on: key === "on" };
    default:
      return null;
  }
}

export const COLORS: { name: string; hs: [number, number] }[] = [
  { name: "Red", hs: [0, 100] },
  { name: "Orange", hs: [30, 100] },
  { name: "Green", hs: [120, 100] },
  { name: "Blue", hs: [210, 100] },
  { name: "Purple", hs: [280, 100] },
  { name: "Pink", hs: [330, 60] },
];

export const FADES: [number, string][] = [
  [0, "Off"],
  [10, "10 s"],
  [60, "1 min"],
  [300, "5 min"],
];

export function lightSummary(c: Choice | null): string {
  if (c?.kind !== "light" || !c.on) return "Keep current";
  const a: string[] = [];
  if (c.kelvin !== undefined) a.push(`${c.kelvin}K`);
  if (c.hs) a.push(COLORS.find((x) => x.hs[0] === c.hs?.[0])?.name ?? "Colour");
  if (c.brightness !== undefined) a.push(`${c.brightness}%`);
  if (c.transition)
    a.push(`fade ${c.transition >= 60 ? `${c.transition / 60} min` : `${c.transition} s`}`);
  return a.join(" | ") || "Keep current";
}
