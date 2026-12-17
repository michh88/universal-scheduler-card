import type { HassState } from "../src/core/caps";

/** Made-up entities with the attributes real devices report. Used by the dev page and the tests. */
export function sampleStates(): Record<string, HassState> {
  const s = (
    entity_id: string,
    state: string,
    attributes: Record<string, unknown>,
  ): [string, HassState] => [
    entity_id,
    {
      entity_id,
      state,
      attributes: { friendly_name: entity_id.split(".")[1]?.replace(/_/g, " "), ...attributes },
    },
  ];
  return Object.fromEntries([
    s("climate.living_room_ac", "off", {
      hvac_modes: ["off", "cool", "dry", "heat", "heat_cool", "fan_only"],
      supported_features: 9,
      min_temp: 17,
      max_temp: 32,
      target_temp_step: 1,
      fan_modes: ["auto", "low", "medium", "high"],
    }),
    s("light.lamp", "off", { supported_color_modes: ["onoff"] }),
    s("light.strip", "on", {
      supported_color_modes: ["color_temp", "hs"],
      supported_features: 32,
      min_color_temp_kelvin: 2000,
      max_color_temp_kelvin: 6535,
    }),
    s("switch.garden", "off", {}),
    s("input_boolean.holiday_mode", "off", {}),
    s("cover.garage", "closed", { device_class: "garage", supported_features: 3 }),
    s("cover.blinds", "open", { device_class: "blind", supported_features: 143 }),
  ]);
}
