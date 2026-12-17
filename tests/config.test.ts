import { describe, expect, it } from "vitest";
import { normalizeConfig, scopeOf } from "../src/cards/config";

describe("card config", () => {
  it("fills in the defaults", () => {
    const c = normalizeConfig({ type: "custom:universal-scheduler-card" });
    expect(c).toMatchObject({
      row_style: "classic",
      days: "smart",
      show_next_run: true,
      day_bar: true,
      overlap: "block",
      read_only: false,
      advanced: "admin_only",
      guards: [],
    });
    expect(c.editor).toEqual({ order: "time_first", actions: "chips" });
    expect(scopeOf(c)).toEqual({ kind: "all" });
  });
  it("reads one device and some devices", () => {
    expect(scopeOf(normalizeConfig({ entity: "climate.a" }))).toEqual({
      kind: "devices",
      entities: ["climate.a"],
    });
    expect(scopeOf(normalizeConfig({ entities: ["light.a", "light.b"] }))).toEqual({
      kind: "devices",
      entities: ["light.a", "light.b"],
    });
  });
  it("never turns a skip rule on by itself: guards are empty unless written", () => {
    expect(normalizeConfig({}).guards).toEqual([]);
    expect(
      normalizeConfig({ guards: [{ label: "Skip", entity: "binary_sensor.x" }] }).guards,
    ).toEqual([{ label: "Skip", entity: "binary_sensor.x", state: "off" }]);
  });
  it("explains mistakes in plain words", () => {
    expect(() => normalizeConfig({ row_style: "big" })).toThrow(/row_style.*classic/);
    expect(() => normalizeConfig({ entity: ["a"] })).toThrow(/one entity id/);
    expect(() => normalizeConfig({ entity: "a.b", entities: ["a.c"] })).toThrow(/not both/);
    expect(() => normalizeConfig({ read_only: "yes" })).toThrow(/true or false/);
    expect(() => normalizeConfig({ guards: [{ entity: "x.y" }] })).toThrow(/label/);
    expect(() => normalizeConfig(null)).toThrow(/missing/);
  });
});
