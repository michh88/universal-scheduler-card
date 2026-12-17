import { describe, expect, it } from "vitest";
import { normalizeConfig } from "../src/cards/config";
import { fromFormData, schema, toFormData } from "../src/cards/editor-form";

describe("card settings form", () => {
  it("round-trips a config", () => {
    const c = normalizeConfig({
      type: "custom:universal-scheduler-card",
      entities: ["light.a", "light.b"],
      row_style: "alarm",
      title: "Lights",
      guards: [{ label: "Skip", entity: "binary_sensor.x", state: "off" }],
    });
    expect(fromFormData(toFormData(c), c)).toEqual(c);
  });
  it("switching to one device keeps only that device, and back to all clears devices", () => {
    const c = normalizeConfig({ entities: ["light.a"] });
    const one = fromFormData({ ...toFormData(c), scope: "one", entity: "climate.x" }, c);
    expect(one.entity).toBe("climate.x");
    expect(one.entities).toBeUndefined();
    const all = fromFormData({ ...toFormData(one), scope: "all" }, one);
    expect(all.entity).toBeUndefined();
    expect(all.entities).toBeUndefined();
  });
  it("the skip rule is off unless the person turns it on, and needs an entity they choose", () => {
    const c = normalizeConfig({});
    expect(toFormData(c).skip_on).toBe(false);
    expect(() => fromFormData({ ...toFormData(c), skip_on: true }, c)).toThrow(/Choose the entity/);
    const on = fromFormData(
      { ...toFormData(c), skip_on: true, skip_entity: "input_boolean.holiday_mode" },
      c,
    );
    expect(on.guards).toEqual([
      { label: "Skip rule", entity: "input_boolean.holiday_mode", state: "off" },
    ]);
    expect(fromFormData({ ...toFormData(on), skip_on: false }, on).guards).toEqual([]);
  });
  it("only asks for a device when the scope needs one", () => {
    const names = (scope: "all" | "some" | "one") =>
      schema({ ...toFormData(normalizeConfig({})), scope }).map(
        (s) => (s as { name: string }).name,
      );
    expect(names("all")).not.toContain("entity");
    expect(names("one")).toContain("entity");
    expect(names("some")).toContain("entities");
  });
});

describe("card settings: This card shows", () => {
  it("lets the choice change before a device is picked", async () => {
    await import("../src/cards/scheduler-card-editor");
    const el = document.createElement("universal-scheduler-card-editor") as HTMLElement & {
      setConfig(c: unknown): void;
      updateComplete: Promise<boolean>;
    };
    document.body.append(el);
    el.setConfig({ type: "custom:universal-scheduler-card" });
    await el.updateComplete;
    const form = () =>
      el.shadowRoot?.querySelector("ha-form") as unknown as HTMLElement & {
        data: { scope: string };
      };
    expect(form().data.scope).toBe("all");
    const change = async (scope: string) => {
      const v = { ...form().data, scope };
      form().dispatchEvent(new CustomEvent("value-changed", { detail: { value: v } }));
      // Home Assistant hands the saved config back to the editor after each change.
      el.setConfig({ type: "custom:universal-scheduler-card" });
      await el.updateComplete;
    };
    await change("one");
    expect(form().data.scope).toBe("one");
    await change("some");
    expect(form().data.scope).toBe("some");
    await change("all");
    expect(form().data.scope).toBe("all");
    el.remove();
  });
});

describe("card settings: skip rule", () => {
  it("keeps the switch on while no entity is chosen yet, and saves once one is", async () => {
    await import("../src/cards/scheduler-card-editor");
    const el = document.createElement("universal-scheduler-card-editor") as HTMLElement & {
      setConfig(c: unknown): void;
      updateComplete: Promise<boolean>;
    };
    document.body.append(el);
    el.setConfig({ type: "custom:universal-scheduler-card" });
    await el.updateComplete;
    const form = () =>
      el.shadowRoot?.querySelector("ha-form") as unknown as HTMLElement & {
        data: { skip_on: boolean; skip_entity: string };
      };
    const saved: unknown[] = [];
    el.addEventListener("config-changed", (e) => saved.push((e as CustomEvent).detail.config));
    const change = async (v: object) => {
      form().dispatchEvent(
        new CustomEvent("value-changed", { detail: { value: { ...form().data, ...v } } }),
      );
      await el.updateComplete;
    };
    await change({ skip_on: true });
    expect(form().data.skip_on).toBe(true);
    expect(saved).toHaveLength(0);
    expect(el.shadowRoot?.textContent).toContain("Choose the entity");
    await change({ skip_entity: "input_boolean.holiday_mode" });
    expect(saved).toHaveLength(1);
    el.remove();
  });
});
