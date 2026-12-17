import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import "../src/main";
import { sampleStates } from "../dev/sample-states";
import type { UniversalSchedulerCard } from "../src/cards/scheduler-card";
import { buildPayload, emptyDraft, newSlot, type SchedulePayload } from "../src/core";
import { MockHass } from "../src/mock/mock-hass";
import type { UscEditor } from "../src/ui/schedule-editor";

const NOW = new Date(2026, 11, 15, 10, 0);
beforeAll(() => {
  if (!customElements.get("ha-card"))
    customElements.define("ha-card", class extends HTMLElement {});
});
afterEach(() => document.body.replaceChildren());

async function openNew(
  config: Record<string, unknown> = {},
  opts: { isAdmin?: boolean; seed?: (h: MockHass) => Promise<void> } = {},
) {
  const hass = new MockHass({ now: () => NOW, isAdmin: opts.isAdmin ?? true });
  hass.states = sampleStates();
  await opts.seed?.(hass);
  const card = document.createElement("universal-scheduler-card") as UniversalSchedulerCard;
  card.setConfig({ type: "custom:universal-scheduler-card", ...config });
  card.hass = hass as never;
  document.body.append(card);
  await vi.waitFor(() =>
    expect((card as unknown as { _data: { status: string } })._data.status).toBe("ready"),
  );
  await card.updateComplete;
  (card.shadowRoot?.querySelector("[aria-label='Add schedule']") as HTMLElement | null)?.click();
  const ed = await vi.waitFor(() => {
    const e = card.shadowRoot?.querySelector("universal-scheduler-editor") as UscEditor | null;
    expect(e).not.toBeNull();
    return e as UscEditor;
  });
  await ed.updateComplete;
  const root = ed.shadowRoot as ShadowRoot;
  const click = async (sel: string, text?: string) => {
    const els = [...root.querySelectorAll<HTMLElement>(sel)];
    const el = text ? els.find((x) => x.textContent?.trim().startsWith(text)) : els[0];
    if (!el) throw new Error(`nothing matches ${sel} ${text ?? ""}`);
    el.click();
    await ed.updateComplete;
  };
  const saveBtn = () => root.querySelector(".usc-dh .usc-btn") as HTMLButtonElement;
  return { hass, card, ed, root, click, saveBtn };
}

describe("the editor dialog", () => {
  it("opens in the page body, and saving a new schedule writes one add and closes", async () => {
    const { hass, card, ed, click, saveBtn } = await openNew({ entity: "switch.garden" });
    // It lives in the card's own root (so it stays clickable inside Home Assistant's dialogs) and is
    // shown in the top layer (so it is drawn above them).
    expect(ed.getRootNode()).toBe(card.shadowRoot);
    expect(ed.getAttribute("popover")).toBe("manual");
    await click(".usc-chip", "Turn off");
    await click(".usc-day[aria-label='Monday']");
    await click(".usc-day[aria-label='Tuesday']");
    await click(".usc-day[aria-label='Wednesday']");
    await click(".usc-day[aria-label='Thursday']");
    await click(".usc-day[aria-label='Friday']");
    expect(saveBtn().disabled).toBe(false);
    saveBtn().click();
    await vi.waitFor(() =>
      expect(card.shadowRoot?.querySelector("universal-scheduler-editor")).toBeNull(),
    );
    const add = hass.writes.filter((w) => w.path === "scheduler/add");
    expect(add).toHaveLength(1);
    const body = add[0]?.body as SchedulePayload;
    expect(body).toMatchObject({
      repeat_type: "repeat",
      weekdays: ["sat", "sun"],
      start_date: null,
      end_date: null,
    });
    expect(body.timeslots[0]?.actions).toEqual([
      { service: "switch.turn_off", entity_id: "switch.garden" },
    ]);
    expect(body.timeslots[0]?.start).toMatch(/^\d\d:\d\d:00$/);
  });

  it("a typed time counts even if Save is clicked without leaving the field (Safari, Firefox on Mac)", async () => {
    const { hass, root, ed, saveBtn } = await openNew({ entity: "switch.garden" });
    const input = root.querySelector(".usc-heroin") as HTMLInputElement;
    input.focus();
    input.value = "3:30 am";
    input.dispatchEvent(new Event("input", { bubbles: true }));
    await ed.updateComplete;
    saveBtn().click(); // no blur first
    await vi.waitFor(() => expect(hass.writes.some((w) => w.path === "scheduler/add")).toBe(true));
    const body = hass.writes.find((w) => w.path === "scheduler/add")?.body as SchedulePayload;
    expect(body.timeslots[0]?.start).toBe("03:30:00");
  });

  it("typing in the editor does not reach Home Assistant's own key shortcuts", async () => {
    const { ed } = await openNew({ entity: "switch.garden" });
    const seen = vi.fn();
    document.addEventListener("keydown", seen);
    ed.shadowRoot
      ?.querySelector(".usc-heroin")
      ?.dispatchEvent(new KeyboardEvent("keydown", { key: "a", bubbles: true, composed: true }));
    document.removeEventListener("keydown", seen);
    expect(seen).not.toHaveBeenCalled();
  });

  it("deselecting every day makes it run once, and the payload says single", async () => {
    const { hass, click, saveBtn, root } = await openNew({ entity: "switch.garden" });
    for (const d of ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"])
      await click(`.usc-day[aria-label='${d}']`);
    expect(root.querySelector(".usc-cap")?.textContent).toContain("Runs once");
    saveBtn().click();
    await vi.waitFor(() => expect(hass.writes.some((w) => w.path === "scheduler/add")).toBe(true));
    expect(hass.writes.find((w) => w.path === "scheduler/add")?.body).toMatchObject({
      repeat_type: "single",
      weekdays: ["daily"],
      start_date: null,
      end_date: null,
    });
  });

  it("blocks saving when the same device already has a schedule running then, and says which", async () => {
    const { root, saveBtn } = await openNew(
      { entity: "switch.garden" },
      {
        seed: async (h) => {
          await h.callApi(
            "POST",
            "scheduler/add",
            buildPayload(
              {
                ...emptyDraft(),
                name: "Garden all day",
                slots: [
                  newSlot({ kind: "clock", minutes: 0 }, [
                    { service: "switch.turn_on", entity_id: "switch.garden" },
                  ]),
                  newSlot({ kind: "clock", minutes: 23 * 60 + 59 }, [
                    { service: "switch.turn_off", entity_id: "switch.garden" },
                  ]),
                ],
              },
              NOW,
            ) as SchedulePayload,
          );
        },
      },
    );
    expect(saveBtn().disabled).toBe(true);
    expect(root.querySelector(".usc-banner.err")?.textContent).toContain("Garden all day");
  });

  it("the clash banner can open the other schedule", async () => {
    const { root, card } = await openNew(
      { entity: "switch.garden" },
      {
        seed: async (h) => {
          await h.callApi(
            "POST",
            "scheduler/add",
            buildPayload(
              {
                ...emptyDraft(),
                name: "Garden all day",
                slots: [
                  newSlot({ kind: "clock", minutes: 0 }, [
                    { service: "switch.turn_on", entity_id: "switch.garden" },
                  ]),
                  newSlot({ kind: "clock", minutes: 23 * 60 + 59 }, [
                    { service: "switch.turn_off", entity_id: "switch.garden" },
                  ]),
                ],
              },
              NOW,
            ) as SchedulePayload,
          );
        },
      },
    );
    (root.querySelector(".usc-linkbtn") as HTMLElement | null)?.click();
    await vi.waitFor(() => {
      const eds = card.shadowRoot?.querySelectorAll("universal-scheduler-editor") ?? [];
      expect(eds.length).toBe(1);
      expect((eds[0] as UscEditor).schedule?.name).toBe("Garden all day");
    });
  });

  it("warn-only lets you save despite a clash", async () => {
    const { saveBtn, root } = await openNew(
      { entity: "switch.garden", overlap: "warn" },
      {
        seed: async (h) => {
          await h.callApi(
            "POST",
            "scheduler/add",
            buildPayload(
              {
                ...emptyDraft(),
                name: "Garden all day",
                slots: [
                  newSlot({ kind: "clock", minutes: 0 }, [
                    { service: "switch.turn_on", entity_id: "switch.garden" },
                  ]),
                  newSlot({ kind: "clock", minutes: 23 * 60 + 59 }, [
                    { service: "switch.turn_off", entity_id: "switch.garden" },
                  ]),
                ],
              },
              NOW,
            ) as SchedulePayload,
          );
        },
      },
    );
    expect(root.querySelector(".usc-banner.warn")?.textContent).toContain("Both will run");
    expect(saveBtn().disabled).toBe(false);
  });

  it("a failed save keeps the dialog open, shows the reason and keeps the edits", async () => {
    const { hass, saveBtn, root, ed, card } = await openNew({ entity: "switch.garden" });
    hass.failNext.add = "The component rejected this.";
    saveBtn().click();
    await vi.waitFor(() =>
      expect(root.querySelector(".usc-banner.err")?.textContent).toContain(
        "The component rejected this.",
      ),
    );
    expect(card.shadowRoot?.querySelector("universal-scheduler-editor")).toBe(ed);
    expect(saveBtn().disabled).toBe(false);
  });

  it("hides conditions and custom actions from non-admins when the card says admins only", async () => {
    const asNon = await openNew({ entity: "switch.garden" }, { isAdmin: false });
    await asNon.click(".usc-lr > .hd");
    expect(asNon.root.textContent).not.toContain("Add a condition");
    expect(asNon.root.textContent).not.toContain("custom action");
    document.body.replaceChildren();
    const asAdmin = await openNew({ entity: "switch.garden" }, { isAdmin: true });
    await asAdmin.click(".usc-lr > .hd");
    expect(asAdmin.root.textContent).toContain("Add a condition");
    expect(asAdmin.root.textContent).toContain("Use a custom action");
  });

  it("only offers what the device can do: no light settings for an on/off lamp, a caution for the garage", async () => {
    const lamp = await openNew({ entity: "light.lamp" });
    expect(lamp.root.textContent).not.toContain("Light settings");
    document.body.replaceChildren();
    const garage = await openNew({ entity: "cover.garage" });
    expect(garage.root.textContent).toContain("whether or not anyone is home");
    expect(
      [...garage.root.querySelectorAll(".usc-chip")].map((c) => c.textContent?.trim()),
    ).toEqual(["Open", "Close"]);
  });

  it("climate: modes come from the unit, heat_cool reads Auto, off clears the fan", async () => {
    const { root, click, hass, saveBtn } = await openNew({ entity: "climate.living_room_ac" });
    const labels = [
      ...(root.querySelectorAll(".usc-chips")[0]?.querySelectorAll(".usc-chip") ?? []),
    ].map((c) => c.textContent?.trim());
    expect(labels).toEqual(["Cool", "Dry", "Heat", "Auto", "Fan only", "Turn off"]);
    await click(".usc-chips .usc-chip", "Auto");
    await click(".usc-chips .usc-chip", "Low");
    saveBtn().click();
    await vi.waitFor(() => expect(hass.writes.some((w) => w.path === "scheduler/add")).toBe(true));
    const slot = (hass.writes[0]?.body as SchedulePayload | undefined)?.timeslots[0];
    expect(slot?.actions).toEqual([
      {
        service: "climate.set_temperature",
        entity_id: "climate.living_room_ac",
        service_data: { temperature: 22, hvac_mode: "heat_cool" },
      },
      {
        service: "climate.set_fan_mode",
        entity_id: "climate.living_room_ac",
        service_data: { fan_mode: "low" },
      },
    ]);
  });
});

describe("the device search", () => {
  const open = async (ed: UscEditor, click: (s: string, t?: string) => Promise<void>) => {
    await click("#dev");
    const q = ed.shadowRoot?.querySelector("#devq") as HTMLInputElement;
    expect(q).not.toBeNull();
    const type = async (v: string) => {
      q.value = v;
      q.dispatchEvent(new Event("input", { bubbles: true }));
      await ed.updateComplete;
    };
    const rows = () =>
      [...(ed.shadowRoot?.querySelectorAll(".usc-devrow") ?? [])].map(
        (r) => r.querySelector(".id")?.textContent ?? "",
      );
    return { type, rows };
  };

  it("lists every controllable device and narrows it by name, id or type", async () => {
    const { ed, click } = await openNew();
    const { type, rows } = await open(ed, click);
    const all = rows();
    expect(all.length).toBeGreaterThan(3);
    expect(all.every((e) => !e.startsWith("sensor."))).toBe(true);
    await type("garden");
    expect(rows()).toContain("switch.garden");
    expect(rows().length).toBeLessThan(all.length);
    await type("light.");
    expect(rows().every((e) => e.startsWith("light."))).toBe(true);
    await type("lights");
    expect(rows().every((e) => e.startsWith("light."))).toBe(true);
    await type("zzzz-nothing");
    expect(rows()).toHaveLength(0);
    expect(ed.shadowRoot?.textContent).toContain("No device matches");
  });

  it("changes the device when one is chosen and goes back to the dialog", async () => {
    const { ed, click, root } = await openNew();
    const { type } = await open(ed, click);
    await type("switch.garden");
    await click(".usc-devrow");
    expect(root.querySelector("#devq")).toBeNull();
    expect(root.querySelector("#dev .nm")?.textContent).toMatch(/garden/i);
    expect((ed as unknown as { m: { entity: string } }).m.entity).toBe("switch.garden");
  });
});
