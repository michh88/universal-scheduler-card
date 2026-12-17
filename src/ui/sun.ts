import { DEFAULT_SUN, type HassState, type SunEstimates } from "../core";

/** Today's rough sunrise and sunset (minutes after midnight) from `sun.sun`, used only to order and compare sun-based times. */
export function sunEstimates(states: Record<string, HassState>): SunEstimates {
  const a = states["sun.sun"]?.attributes;
  const toMin = (v: unknown): number | null => {
    if (typeof v !== "string") return null;
    const d = new Date(v);
    return Number.isNaN(d.getTime()) ? null : d.getHours() * 60 + d.getMinutes();
  };
  return {
    sunrise: toMin(a?.next_rising) ?? DEFAULT_SUN.sunrise,
    sunset: toMin(a?.next_setting) ?? DEFAULT_SUN.sunset,
  };
}
