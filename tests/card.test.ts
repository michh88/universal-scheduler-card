import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import "../src/main";
import { sampleStates } from "../dev/sample-states";
import type { UniversalSchedulerCard } from "../src/cards/scheduler-card";
import { buildPayload, emptyDraft, newSlot, type SchedulePayload } from "../src/core";
import { MockHass } from "../src/mock/mock-hass";

const NOW = new Date(2026, 11, 15, 10, 0);

beforeAll(() => {
  if (!customElements.get("ha-card"))
    customElements.define("ha-card", class extends HTMLElement {});
});
afterEach(() => {
  document.body.replaceChildren();
});

async function mount(
  config: Record<string, unknown>,
  seed: (h: MockHass) => Promise<void> = async () => {},
  opts: { isAdmin?: boolean } = {},
) {
  const hass = new MockHass({ now: () => NOW, isAdmin: opts.isAdmin ?? true });
  hass.states = sampleStates();
  await seed(hass);
  const card = document.createElement("universal-scheduler-card") as UniversalSchedulerCard;
  card.setConfig({ type: "custom:universal-scheduler-card", ...config });
  card.hass = hass as never;
  document.body.append(card);
  await vi.waitFor(() =>
    expect((card as unknown as { _data: { status: string } })._data.status).not.toBe("loading"),
  );
  await card.updateComplete;
  return { hass, card, root: card.shadowRoot as ShadowRoot };
}

const add = (
  h: MockHass,
  name: string,
  entity: string,
  service: string,
  hour: number,
  days = [0, 1, 2, 3, 4, 5, 6],
) =>
  h.callApi(
    "POST",
    "scheduler/add",
    buildPayload(
      {
        ...emptyDraft(),
        name,
        days,
        slots: [newSlot({ kind: "clock", minutes: hour * 60 }, [{ service, entity_id: entity }])],
      },
      NOW,
    ) as SchedulePayload,
  );

describe("the card", () => {
  it("shows an empty state with a first step, and never writes on load", async () => {
    const { hass, root } = await mount({});
    expect(root.querySelector(".usc-state .h")?.textContent).toBe("No schedules yet");
    expect(root.querySelector(".usc-state .usc-btn")?.textContent).toContain("Add schedule");
    expect(hass.writes).toEqual([]);
  });

  it("lists schedules with name, what it does, days and next run", async () => {
    const { root } = await mount({}, async (h) => {
      await add(h, "Garden lights", "switch.garden", "switch.turn_on", 20, [1, 3, 5]);
    });
    const row = root.querySelector(".usc-row") as HTMLElement;
    expect(row.querySelector(".usc-name")?.textContent).toBe("Garden lights");
    expect(row.querySelector(".usc-sub")?.textContent).toContain("Turn on");
    expect(row.querySelectorAll(".usc-dd.on")).toHaveLength(3); // custom days use circles in Smart mode
    expect(row.querySelector(".usc-next")?.textContent).toMatch(/^Next: /);
    expect(row.querySelector(".usc-time")?.textContent).toBe("8:00 pm");
  });

  it("a one-device card only shows that device and has no tabs", async () => {
    const { root } = await mount({ entity: "switch.garden" }, async (h) => {
      await add(h, "Garden lights", "switch.garden", "switch.turn_on", 20);
      await add(h, "Lamp", "light.lamp", "light.turn_on", 18);
    });
    expect(root.querySelectorAll(".usc-row")).toHaveLength(1);
    expect(root.querySelector(".usc-tabs")).toBeNull();
    expect(root.querySelector(".usc-head .t span")?.textContent).toBe("garden");
  });

  it("filter tabs on the all-schedules card", async () => {
    const { root, card } = await mount({}, async (h) => {
      await add(h, "Garden lights", "switch.garden", "switch.turn_on", 20);
      await add(h, "Lamp", "light.lamp", "light.turn_on", 18);
    });
    expect(root.querySelectorAll(".usc-row")).toHaveLength(2);
    (root.querySelectorAll(".usc-tab")[2] as HTMLElement).click(); // Lights
    await card.updateComplete;
    expect([...root.querySelectorAll(".usc-name")].map((n) => n.textContent)).toEqual(["Lamp"]);
  });

  it("view-only hides add, edit and delete but keeps the switch", async () => {
    const { root } = await mount({ read_only: true }, async (h) => {
      await add(h, "Garden lights", "switch.garden", "switch.turn_on", 20);
    });
    expect(root.querySelector("[aria-label='Add schedule']")).toBeNull();
    expect(root.querySelector(".usc-iconbtn[aria-haspopup]")).toBeNull();
    expect(root.querySelector(".usc-switch")).not.toBeNull();
    expect(root.querySelector(".usc-ro")?.textContent).toContain("View only");
  });

  it("the switch turns a schedule off through its entity, and the row follows", async () => {
    const { root, card, hass } = await mount({}, async (h) => {
      await add(h, "Garden lights", "switch.garden", "switch.turn_on", 20);
    });
    (root.querySelector(".usc-switch") as HTMLElement).click();
    await vi.waitFor(() => expect(root.querySelector(".usc-row.disabled")).not.toBeNull());
    expect(hass.writes.at(-1)?.path).toBe("services/switch/turn_off");
    expect(card.shadowRoot?.querySelector(".usc-next")?.textContent).toBe("Off");
  });

  it("the row menu opens in the top layer inside the card (so the card edge cannot cut it off) and Delete works", async () => {
    const { root, hass } = await mount({}, async (h) => {
      await add(h, "Garden lights", "switch.garden", "switch.turn_on", 20);
    });
    (root.querySelector(".usc-iconbtn[aria-haspopup]") as HTMLElement).click();
    const menu = await vi.waitFor(() => {
      const m = root.querySelector("usc-pop-menu");
      expect(m).not.toBeNull();
      return m as HTMLElement;
    });
    expect(menu.getAttribute("popover")).toBe("manual");
    const items = [...(menu.shadowRoot?.querySelectorAll("[role=menuitem]") ?? [])];
    expect(items.map((i) => i.textContent?.trim())).toEqual(["Edit", "Duplicate", "Delete"]);
    (items[2] as HTMLElement).click();
    await vi.waitFor(() => expect(root.querySelector("usc-confirm")).not.toBeNull());
    const ok = root.querySelector("usc-confirm")?.shadowRoot?.querySelector(".usc-btn.danger");
    (ok as HTMLElement).click();
    await vi.waitFor(() =>
      expect(hass.writes.some((w) => w.path === "scheduler/remove")).toBe(true),
    );
    expect(root.querySelector("usc-pop-menu")).toBeNull();
  });

  it("Undo after Delete brings back a switched-off schedule still switched off", async () => {
    const { root, hass } = await mount({}, async (h) => {
      await add(h, "Garden lights", "switch.garden", "switch.turn_on", 20);
    });
    (root.querySelector(".usc-switch") as HTMLElement).click(); // switch it off
    await vi.waitFor(() => expect(root.querySelector(".usc-row.disabled")).not.toBeNull());
    (root.querySelector(".usc-iconbtn[aria-haspopup]") as HTMLElement).click();
    const menu = await vi.waitFor(() => {
      const m = root.querySelector("usc-pop-menu");
      expect(m).not.toBeNull();
      return m as HTMLElement;
    });
    (menu.shadowRoot?.querySelector("[role=menuitem].danger") as HTMLElement | null)?.click();
    await vi.waitFor(() => expect(root.querySelector("usc-confirm")).not.toBeNull());
    (
      root
        .querySelector("usc-confirm")
        ?.shadowRoot?.querySelector(".usc-btn.danger") as HTMLElement | null
    )?.click();
    await vi.waitFor(() => expect(root.querySelector(".usc-toast .usc-link")).not.toBeNull());
    (root.querySelector(".usc-toast .usc-link") as HTMLElement).click();
    await vi.waitFor(() => expect(root.querySelector(".usc-row")).not.toBeNull());
    await vi.waitFor(() => expect(root.querySelector(".usc-row.disabled")).not.toBeNull());
    expect(hass.writes.filter((w) => w.path === "scheduler/add")).toHaveLength(2);
  });

  it("inside the card settings preview the editor opens inside the card, not over the page", async () => {
    const hass = new MockHass({ now: () => NOW, isAdmin: true });
    hass.states = sampleStates();
    const preview = document.createElement("hui-card-preview");
    document.body.append(preview);
    const card = document.createElement("universal-scheduler-card") as UniversalSchedulerCard;
    card.setConfig({ type: "custom:universal-scheduler-card" });
    card.hass = hass as never;
    preview.append(card);
    await vi.waitFor(() =>
      expect((card as unknown as { _data: { status: string } })._data.status).toBe("ready"),
    );
    await card.updateComplete;
    (card.shadowRoot?.querySelector("[aria-label='Add schedule']") as HTMLElement | null)?.click();
    await card.updateComplete;
    const ed = card.shadowRoot?.querySelector("ha-card universal-scheduler-editor") as HTMLElement;
    expect(ed).not.toBeNull();
    expect(ed.hasAttribute("popover")).toBe(false);
    expect(ed.hasAttribute("inline")).toBe(true);
    expect(card.shadowRoot?.querySelector(".usc-head")).toBeNull(); // the list is replaced
    (ed.shadowRoot?.querySelector("[aria-label='Close']") as HTMLElement | null)?.click();
    await vi.waitFor(() => expect(card.shadowRoot?.querySelector(".usc-head")).not.toBeNull());
    expect(card.shadowRoot?.querySelector("universal-scheduler-editor")).toBeNull();
  });

  it("rejects a bad configuration with a clear message", () => {
    const card = document.createElement("universal-scheduler-card") as UniversalSchedulerCard;
    expect(() => card.setConfig({ row_style: "huge" })).toThrow(/row_style/);
  });

  it("shows the error state and recovers with Try again", async () => {
    const hass = new MockHass({ now: () => NOW });
    hass.states = sampleStates();
    hass.failNext.list = "No answer";
    const card = document.createElement("universal-scheduler-card") as UniversalSchedulerCard;
    card.setConfig({});
    card.hass = hass as never;
    document.body.append(card);
    await vi.waitFor(() =>
      expect(card.shadowRoot?.querySelector(".usc-state .h")?.textContent).toBe(
        "Can’t reach the Scheduler",
      ),
    );
    (card.shadowRoot?.querySelector(".usc-btn.outline") as HTMLElement | null)?.click();
    await vi.waitFor(() =>
      expect(card.shadowRoot?.querySelector(".usc-state .h")?.textContent).toBe("No schedules yet"),
    );
  });
});
