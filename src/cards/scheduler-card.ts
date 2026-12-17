import { html, LitElement, nothing } from "lit";
import type { HassLike } from "../api/hass";
import { type SchedulerStore, type StoreState, storeFor } from "../api/store";
import {
  CONTROLLABLE,
  CUSTOM_START,
  capsOf,
  devicesOf,
  domainOf,
  groupOf,
  inScope,
  nextRun,
  payloadFromSchedule,
  type Schedule,
} from "../core";
import { openConfirm } from "../ui/confirm";
import { type IconName, icon } from "../ui/icons";
import { friendlyName, iconFor, type RowView, rowView, use24h } from "../ui/labels";
import { mountOnTop } from "../ui/layer";
import { openMenu } from "../ui/menu";
import type { UscEditor } from "../ui/schedule-editor";
import "../ui/schedule-editor";
import "./scheduler-card-editor";
import { uscStyles } from "../ui/styles";
import { CARD_TYPE, type CardConfig, normalizeConfig, scopeOf } from "./config";

interface Toast {
  text: string;
  err?: boolean;
  undo?: () => void;
}

const TABS: [string, string][] = [
  ["all", "All"],
  ["climate", "Climate"],
  ["light", "Lights"],
  ["other", "Other"],
];

type HassWithCfg = HassLike & {
  locale?: { time_format?: string; language?: string };
  config?: { unit_system?: { temperature?: string } };
};

export class UniversalSchedulerCard extends LitElement {
  static override properties = {
    _config: { state: true },
    _data: { state: true },
    _tab: { state: true },
    _toast: { state: true },
    _inlineEl: { state: true },
    _tick: { state: true },
  };
  declare _config: CardConfig | undefined;
  declare _data: StoreState;
  declare _tab: string;
  declare _toast: Toast | null;
  declare _inlineEl: UscEditor | undefined;
  declare _tick: number;
  static override styles = uscStyles;

  private _hass: HassWithCfg | undefined;
  private _store: SchedulerStore | undefined;
  private _release: (() => void) | undefined;
  private _clock: ReturnType<typeof setInterval> | undefined;
  private _toastTimer: ReturnType<typeof setTimeout> | undefined;
  private _editor: UscEditor | undefined;

  constructor() {
    super();
    this._data = { status: "loading", error: null, schedules: new Map() };
    this._tab = "all";
    this._toast = null;
    this._tick = 0;
  }

  /* ------------------------------------------------------------------ Home Assistant hooks */
  setConfig(raw: unknown): void {
    this._config = normalizeConfig(raw);
  }

  set hass(h: HassWithCfg) {
    this._hass = h;
    this.attach();
    this.requestUpdate();
  }
  get hass(): HassWithCfg | undefined {
    return this._hass;
  }

  getCardSize(): number {
    return 1 + Math.min(this.rows().length, 6) * 2;
  }
  getGridOptions() {
    return { columns: 12, min_columns: 6, min_rows: 2 };
  }
  static getStubConfig(): Record<string, unknown> {
    return { type: `custom:${CARD_TYPE}` };
  }
  static async getConfigElement(): Promise<HTMLElement> {
    return document.createElement(`${CARD_TYPE}-editor`);
  }

  override connectedCallback(): void {
    super.connectedCallback();
    this.attach();
    this._clock = setInterval(() => this._tick++, 60_000);
  }
  override disconnectedCallback(): void {
    super.disconnectedCallback();
    this._release?.();
    this._release = undefined;
    clearInterval(this._clock);
    clearTimeout(this._toastTimer);
    this._editor?.remove();
  }

  private attach(): void {
    if (this._release || !this._hass || !this.isConnected) return;
    this._store = storeFor(this._hass);
    this._release = this._store.acquire((s) => {
      this._data = s;
    });
  }

  /* ------------------------------------------------------------------ data */
  private get states() {
    return this._hass?.states ?? {};
  }
  private fmt() {
    const unit = this._hass?.config?.unit_system?.temperature ?? "°C";
    return { use24h: use24h(this._hass?.locale), unit, now: new Date() };
  }
  private get readOnly(): boolean {
    return this._config?.read_only === true;
  }

  private visible(): Schedule[] {
    const cfg = this._config;
    if (!cfg) return [];
    const scope = scopeOf(cfg);
    const all = [...this._data.schedules.values()].filter((s) => inScope(s, scope));
    const rank = (s: Schedule) => nextRun(s)?.getTime() ?? Number.MAX_SAFE_INTEGER;
    return all.sort(
      (a, b) =>
        Number(b.enabled) - Number(a.enabled) ||
        rank(a) - rank(b) ||
        (a.name ?? "").localeCompare(b.name ?? ""),
    );
  }

  private rows(): { s: Schedule; v: RowView }[] {
    const cfg = this._config;
    if (!cfg) return [];
    const f = this.fmt();
    const list = this.visible()
      .filter((s) => cfg.entity || cfg.entities || this._tab === "all" || tabOf(s) === this._tab)
      .map((s) => ({ s, v: rowView(s, this.states, f, { days: cfg.days, guards: cfg.guards }) }));
    return list;
  }

  private pickable(): string[] {
    const cfg = this._config;
    if (!cfg) return [];
    const own = new Set([...this._data.schedules.values()].map((s) => s.entity_id));
    // Everything Home Assistant can control. Devices without ready-made buttons start on a custom
    // action, which is an advanced feature, so the card hides them from people who may not use it.
    const advanced = this._config?.advanced === "everyone" || this.hass?.user?.is_admin !== false;
    const supported = (e: string) =>
      CONTROLLABLE.includes(domainOf(e)) && (advanced || !(domainOf(e) in CUSTOM_START));
    const base = cfg.entity
      ? [cfg.entity]
      : cfg.entities && cfg.entities.length > 0
        ? cfg.entities
        : Object.keys(this.states).filter((e) => !own.has(e));
    return base
      .filter(supported)
      .sort((a, b) => friendlyName(this.states, a).localeCompare(friendlyName(this.states, b)));
  }

  /* ------------------------------------------------------------------ actions */
  private say(text: string, extra: Partial<Toast> = {}): void {
    clearTimeout(this._toastTimer);
    this._toast = { text, ...extra };
    this._toastTimer = setTimeout(() => (this._toast = null), extra.undo ? 8000 : 4000);
  }

  private openEditor(schedule: Schedule | null): void {
    if (!this._hass || !this._store || !this._config) return;
    const entities = this.pickable();
    if (!schedule && entities.length === 0) {
      this.say("No devices to schedule yet.", { err: true });
      return;
    }
    {
      const el = document.createElement("universal-scheduler-editor") as UscEditor;
      el.hass = this._hass as HassLike;
      el.config = this._config as CardConfig;
      el.store = this._store as SchedulerStore;
      el.schedule = schedule;
      el.entities = schedule ? [...new Set([...entities, ...devicesOf(schedule)])] : entities;
      el.addEventListener("usc-close", () => this.closeEditor());
      el.addEventListener("usc-open-schedule", (e) => {
        const other = this._data.schedules.get((e as CustomEvent<{ id: string }>).detail.id);
        this.closeEditor();
        if (other) this.openEditor(other);
      });
      el.addEventListener("usc-saved", (e) => {
        const d = (e as CustomEvent<{ schedule: Schedule; created: boolean }>).detail;
        this.closeEditor();
        this.say(d.created ? "Schedule created" : "Schedule saved");
      });
      this._editor = el;
      if (this.inPreview()) {
        // In the card settings preview the editor opens inside the card, so the settings stay visible.
        el.inline = true;
        this._inlineEl = el;
      } else mountOnTop(el, this.renderRoot);
    }
  }
  private closeEditor(): void {
    if (this._inlineEl) this._inlineEl = undefined;
    else this._editor?.remove();
    this._editor = undefined;
  }

  /** True when this card is the live preview inside Home Assistant's card settings dialog. */
  private inPreview(): boolean {
    let n: Node | null = this;
    while (n) {
      if (
        n instanceof Element &&
        (n.localName === "hui-card-preview" || n.localName === "hui-dialog-edit-card")
      )
        return true;
      n = n.parentNode ?? (n as ShadowRoot).host ?? null;
    }
    return false;
  }

  private async toggle(s: Schedule, on: boolean): Promise<void> {
    try {
      await this._store?.setEnabled(s.entity_id, on);
    } catch (e) {
      this.say(errText(e), { err: true });
    }
  }

  private async duplicate(s: Schedule): Promise<void> {
    try {
      const body = payloadFromSchedule(s);
      body.name = `${s.name ?? "Schedule"} copy`;
      const made = await this._store?.create(body);
      if (made && !s.enabled) await this._store?.setEnabled(made.entity_id, false);
      this.say("Schedule duplicated");
    } catch (e) {
      this.say(errText(e), { err: true });
    }
  }

  private async deleteSchedule(s: Schedule, v: RowView): Promise<void> {
    const ok = await openConfirm(
      {
        title: "Delete this schedule?",
        text: `“${v.name}” will be removed. You can undo this for a few seconds.`,
        confirm: "Delete",
        danger: true,
      },
      this.renderRoot,
    );
    if (!ok) return;
    try {
      const old = await this._store?.remove(s.schedule_id);
      if (!old) return;
      this.say(`Deleted “${v.name}”`, {
        undo: () => {
          this._toast = null;
          this._store
            ?.create(payloadFromSchedule(old))
            .then((made) =>
              old.enabled ? undefined : this._store?.setEnabled(made.entity_id, false),
            )
            .then(() => this.say("Restored"))
            .catch((e) => this.say(errText(e), { err: true }));
        },
      });
    } catch (e) {
      this.say(errText(e), { err: true });
    }
  }

  /* ------------------------------------------------------------------ render */
  override render() {
    const cfg = this._config;
    if (!cfg) return nothing;
    const single = cfg.entity;
    const ro = this.readOnly;
    const title = cfg.title ?? (single ? friendlyName(this.states, single) : "Schedules");
    const headIcon: IconName = single ? iconFor(this.states, single, null) : "calClock";
    const st = this._data.status;
    const rows = this.rows();
    const allCount = this.visible().length;
    if (this._inlineEl) return html`<ha-card class="usc-card list">${this._inlineEl}</ha-card>`;
    return html`<ha-card class="usc-card list">
      <div class="usc-head">
        <div class="t">${icon(headIcon)}<span>${title}</span></div>
        ${
          ro || st !== "ready"
            ? nothing
            : html`<button class="usc-iconbtn tonal" aria-label="Add schedule" @click=${(
                e: Event,
              ) => {
                e.stopPropagation();
                this.openEditor(null);
              }}>${icon("plus")}</button>`
        }
      </div>
      ${!single && !cfg.entities && st === "ready" && allCount > 0 ? html`<div class="usc-tabs" role="tablist">${TABS.map(([k, l]) => html`<button class="usc-tab" role="tab" aria-selected=${this._tab === k} @click=${() => (this._tab = k)}>${l}</button>`)}</div>` : nothing}
      ${ro ? html`<div class="usc-ro">${icon("lock", "s18")}View only. You can switch schedules on or off.</div>` : nothing}
      <div class="usc-list">${this.renderBody(rows, allCount)}</div>
      ${this._toast ? html`<div class="usc-toast ${this._toast.err ? "err" : ""}" role="status">${icon(this._toast.err ? "alert" : "check")}<span>${this._toast.text}</span>${this._toast.undo ? html`<button class="usc-link" @click=${this._toast.undo}>Undo</button>` : nothing}</div>` : nothing}
    </ha-card>`;
  }

  private renderBody(rows: { s: Schedule; v: RowView }[], allCount: number) {
    const st = this._data.status;
    if (st === "loading")
      return html`${[0, 1, 2].map(() => html`<div class="usc-skel"><i></i><i></i><i></i></div>`)}`;
    if (st === "error")
      return html`<div class="usc-state">${icon("cloudOff")}<div class="h">Can’t reach the Scheduler</div><div class="p">${this._data.error ?? "The Scheduler component did not answer."} Check it is installed and that Home Assistant is running.</div>
        <button class="usc-btn outline" @click=${() => this._store?.reload()}>${icon("refresh")}Try again</button></div>`;
    if (rows.length === 0) {
      const filtered = allCount > 0;
      return html`<div class="usc-state">${icon("calPlus")}<div class="h">${filtered ? "Nothing here" : "No schedules yet"}</div>
        <div class="p">${filtered ? "No schedules match this view." : this.readOnly ? "Nothing is scheduled." : "Create one to switch a device on or off at set times."}</div>
        ${this.readOnly ? nothing : html`<button class="usc-btn" @click=${() => this.openEditor(null)}>${icon("plus")}Add schedule</button>`}</div>`;
    }
    return html`${rows.map(({ s, v }) => this.renderRow(s, v))}`;
  }

  private renderRow(s: Schedule, v: RowView) {
    const cfg = this._config as CardConfig;
    const ro = this.readOnly;
    const dev = cfg.entity ? "" : ` · ${v.deviceName}`;
    const extra = v.extra > 0 ? ` +${v.extra}` : "";
    const sw = html`<button class="usc-switch" role="switch" aria-checked=${v.enabled} aria-label=${`Enable ${v.name}`} @click=${(
      e: Event,
    ) => {
      e.stopPropagation();
      void this.toggle(s, !v.enabled);
    }}></button>`;
    const menu = ro
      ? nothing
      : html`<span class="usc-menu-wrap"><button class="usc-iconbtn sm" aria-label=${`More options for ${v.name}`} aria-haspopup="menu" @click=${(
          e: Event,
        ) => {
          e.stopPropagation();
          openMenu(
            e.currentTarget as HTMLElement,
            [
              { label: "Edit", icon: icon("pencil"), run: () => this.openEditor(s) },
              { label: "Duplicate", icon: icon("copy"), run: () => void this.duplicate(s) },
              {
                label: "Delete",
                icon: icon("trash"),
                danger: true,
                divider: true,
                run: () => void this.deleteSchedule(s, v),
              },
            ],
            this.renderRoot,
          );
        }}>${icon("dots")}</button></span>`;
    const dots = v.dots
      ? html`<div class="usc-daydots" role="img" aria-label=${`Repeats on ${v.days}`}>${["M", "T", "W", "T", "F", "S", "S"].map((l, i) => html`<span class="usc-dd ${v.dots?.includes(i) ? "on" : ""}">${l}</span>`)}</div>`
      : html`<span class="usc-text-days">${v.days}</span>`;
    const next = cfg.show_next_run ? html`<div class="usc-next">${v.next}</div>` : nothing;
    const bar =
      cfg.day_bar && v.bar
        ? html`<div class="usc-bar" role="img" aria-label="Changes through the day">${v.bar.map((g) => html`<i class=${g.on ? "on" : ""} style="flex:${g.to - g.from}"></i>`)}</div>`
        : nothing;
    const notes = v.notes.map(
      (n) =>
        html`<div class="usc-note ${n.warn ? "warn" : ""}">${icon(n.icon)}<span>${n.text}</span></div>`,
    );
    const open = ro ? undefined : () => this.openEditor(s);
    const key = (e: KeyboardEvent) => {
      if (open && (e.key === "Enter" || e.key === " ")) {
        e.preventDefault();
        open();
      }
    };
    const attrs = ro ? {} : { tabindex: 0, role: "button" };
    void attrs;
    const cls = v.enabled ? "" : " disabled";
    const time = v.timeLabel;
    if (cfg.row_style === "alarm") {
      const m = /^(\d{1,2}:\d{2})\s?(am|pm)$/.exec(time);
      const big =
        m && !v.sunTime
          ? html`<span class="big">${m[1]}</span><span class="ap">${m[2]}</span>${v.until ? html`<span class="until">to ${v.until}</span>` : nothing}`
          : html`<span class="big ${v.sunTime ? "sm" : ""}">${time}</span>`;
      return html`<div class="usc-row al${cls}" tabindex=${ro ? -1 : 0} role=${ro ? "listitem" : "button"} aria-label=${`Edit ${v.name}`} @click=${open} @keydown=${key}>
        <div class="al-t">${big}</div><div class="ctl">${sw}${menu}</div>
        <div class="al-m"><div class="al-n">${icon(v.icon)}<span>${v.name}</span></div><div class="usc-sub">${v.what}${dev}${extra}</div><div class="al-d">${dots}</div>${next}${bar}${notes}</div></div>`;
    }
    if (cfg.row_style === "one_line") {
      return html`<div class="usc-row line${cls}" tabindex=${ro ? -1 : 0} role=${ro ? "listitem" : "button"} aria-label=${`Edit ${v.name}`} @click=${open} @keydown=${key}>
        <div class="usc-tile">${icon(v.icon)}</div><div class="usc-main"><div class="usc-name">${v.name}</div><div class="usc-sub">${v.what} · ${v.days}</div></div>
        <div class="usc-when"><div class="usc-time">${time}</div></div><div class="ctl">${sw}${menu}</div>${notes}</div>`;
    }
    return html`<div class="usc-row${cls}" tabindex=${ro ? -1 : 0} role=${ro ? "listitem" : "button"} aria-label=${`Edit ${v.name}`} @click=${open} @keydown=${key}>
      <div class="usc-tile">${icon(v.icon)}</div>
      <div class="usc-main"><div class="usc-name">${v.name}</div><div class="usc-sub">${v.what}${dev}${extra}</div>${next}</div>
      <div class="usc-when"><div class="usc-time" style=${v.sunTime ? "font-size:16px" : ""}>${time}</div>${v.until ? html`<div class="usc-until">until ${v.until}</div>` : nothing}</div>
      <div class="usc-foot">${dots}<div class="ctl">${sw}${menu}</div></div>${bar}${notes}</div>`;
  }
}

const tabOf = (s: Schedule): string => {
  const g = groupOf(s);
  return g === "climate" || g === "light" ? g : "other";
};
const errText = (e: unknown): string => (e instanceof Error ? e.message : "Something went wrong.");

customElements.define(CARD_TYPE, UniversalSchedulerCard);
