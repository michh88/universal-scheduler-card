import { html, LitElement, nothing, type TemplateResult } from "lit";
import type { HassLike } from "../api/hass";
import type { SchedulerStore } from "../api/store";
import type { CardConfig } from "../cards/config";
import {
  addSlot,
  buildPayload,
  type Choice,
  type Condition,
  capsOf,
  choiceIsOn,
  DAY_LETTER,
  DAY_NAMES,
  describeDays,
  displaySlotTime,
  displayTime,
  domainOf,
  type EditorModel,
  findConflicts,
  footprintOf,
  footprintOfDraft,
  type HassState,
  hasGuard,
  modelFromSchedule,
  newModel,
  nextOccurrence,
  ON_OFF_DOMAINS,
  ownConditions,
  parseTimeInput,
  regenerate,
  removeSlot,
  resolveMinutes,
  type Schedule,
  type SlotTime,
  setChoice,
  setEntity,
  setGuard,
  setOwnConditions,
  setSlotTime,
  stateOf,
  validateDraft,
  ymd,
} from "../core";
import {
  actionOptions,
  COLORS,
  chooseAction,
  FADES,
  lightSummary,
  selectedKey,
} from "./actions-ui";
import { icon } from "./icons";
import {
  cap,
  choiceText,
  conditionText,
  dateLabel,
  friendlyName,
  iconFor,
  use24h as is24h,
  shortDate,
  ymdLabel,
} from "./labels";
import { uscStyles } from "./styles";
import { sunEstimates } from "./sun";
import "./time-wheel";
import { openConfirm } from "./confirm";
import { parseYamlLite, stringifyYamlLite } from "./yaml-lite";

type Sub = "" | "cond" | "extra" | "custom" | "device";
const DEVICE_LIMIT = 80;
const FIRST_CHOICE = ["light", "switch", "climate", "cover", "fan", "input_boolean"];
const COMMON_SERVICES = [
  "light.turn_on",
  "light.turn_off",
  "climate.set_temperature",
  "cover.set_cover_tilt_position",
  "scene.turn_on",
  "script.turn_on",
];
const DOMAIN_LABEL: Record<string, string> = {
  climate: "Climate",
  light: "Lights",
  switch: "Switches",
  cover: "Covers",
  fan: "Fans",
  input_boolean: "Switches",
  scene: "Scenes",
  script: "Scripts",
  automation: "Automations",
  media_player: "Media players",
  siren: "Sirens",
  water_heater: "Water heaters",
  remote: "Remotes",
  lock: "Locks",
  vacuum: "Vacuums",
  lawn_mower: "Lawn mowers",
  button: "Buttons",
  input_button: "Buttons",
  valve: "Valves",
  number: "Numbers",
  input_number: "Numbers",
  select: "Selects",
  input_select: "Selects",
  humidifier: "Humidifiers",
};

/** The new / edit schedule dialog. Shown in the top layer by the card (see ui/layer.ts). Fires `usc-close` and `usc-saved`. */
export class UscEditor extends LitElement {
  static override properties = {
    hass: { attribute: false },
    config: { attribute: false },
    store: { attribute: false },
    schedule: { attribute: false },
    entities: { attribute: false },
    m: { state: true },
    sel: { state: true },
    sub: { state: true },
    moreOpen: { state: true },
    lightOpen: { state: true },
    saving: { state: true },
    saveErr: { state: true },
    heroText: { state: true },
    inline: { type: Boolean, reflect: true },
    yamlText: { state: true },
    lastDays: { state: true },
  };
  declare hass: HassLike;
  declare config: CardConfig;
  declare store: SchedulerStore;
  /** null = a new schedule. */
  declare schedule: Schedule | null;
  /** Devices that can be picked. */
  declare entities: string[];
  declare m: EditorModel;
  declare sel: number;
  declare sub: Sub;
  declare moreOpen: boolean;
  declare lightOpen: boolean;
  declare saving: boolean;
  declare saveErr: string;
  declare heroText: string | null;
  /** Shown inside the card instead of over the page (used in the card settings preview). */
  declare inline: boolean;
  declare yamlText: string | null;
  declare lastDays: number[];
  private initial = "";
  static override styles = uscStyles;

  constructor() {
    super();
    this.sel = 0;
    this.sub = "";
    this.moreOpen = false;
    this.lightOpen = false;
    this.saving = false;
    this.saveErr = "";
    this.heroText = null;
    this.inline = false;
    this.yamlText = null;
    this.lastDays = [0, 1, 2, 3, 4, 5, 6];
  }

  /* ------------------------------------------------------------------ setup */
  private get states(): Record<string, HassState> {
    return this.hass.states;
  }
  private get sun() {
    return sunEstimates(this.states);
  }
  private get fmt() {
    return {
      use24h: is24h(
        (this.hass as unknown as { locale?: { time_format?: string; language?: string } }).locale,
      ),
      unit: this.unit,
      now: new Date(),
    };
  }
  private get unit(): string {
    const cfg = (this.hass as unknown as { config?: { unit_system?: { temperature?: string } } })
      .config;
    return cfg?.unit_system?.temperature ?? "°C";
  }
  private get isAdmin(): boolean {
    return this.hass.user?.is_admin !== false;
  }
  private get advanced(): boolean {
    return this.config.advanced === "everyone" || this.isAdmin;
  }
  private get isNew(): boolean {
    return this.schedule === null;
  }

  override connectedCallback(): void {
    super.connectedCallback();
    if (!this.m) {
      if (this.schedule) {
        this.m = modelFromSchedule(this.schedule, this.states);
        if (this.m.draft.mode === "weekly") this.lastDays = [...this.m.draft.days];
      } else {
        const entity =
          this.entities.find((e) => FIRST_CHOICE.includes(domainOf(e))) ?? this.entities[0] ?? "";
        this.m = newModel(entity, this.states, { kind: "clock", minutes: this.defaultMinutes() });
      }
      this.initial = this.snapshot();
    }
    document.addEventListener("keydown", this.onKey);
    this.addEventListener("keydown", this.keepKeys);
    this.addEventListener("keyup", this.keepKeys);
  }
  override disconnectedCallback(): void {
    super.disconnectedCallback();
    document.removeEventListener("keydown", this.onKey);
    this.removeEventListener("keydown", this.keepKeys);
    this.removeEventListener("keyup", this.keepKeys);
  }
  private onKey = (e: KeyboardEvent) => {
    if (e.key === "Escape") void this.close();
  };
  /** Home Assistant has single-key shortcuts (a, c, e, m). Typing "3:30 am" must not trigger them. */
  private keepKeys = (e: KeyboardEvent) => {
    if (e.key !== "Escape") e.stopPropagation();
  };

  private defaultMinutes(): number {
    const now = new Date();
    const next = (Math.floor((now.getHours() * 60 + now.getMinutes()) / 30) + 1) * 30;
    return next >= 1440 ? 7 * 60 : next;
  }
  private snapshot(): string {
    return JSON.stringify([this.m.draft, this.m.entity, this.m.extras, this.m.custom]);
  }
  private get dirty(): boolean {
    return this.snapshot() !== this.initial;
  }

  private update_(m: EditorModel): void {
    this.m = m;
    this.saveErr = "";
  }
  private edit(fn: (m: EditorModel) => EditorModel): void {
    this.update_(fn(this.m));
  }
  private draftPatch(p: Partial<EditorModel["draft"]>): void {
    this.update_({ ...this.m, draft: { ...this.m.draft, ...p } });
  }

  private async confirmDiscard(): Promise<boolean> {
    if (this.saving) return false;
    if (!this.dirty) return true;
    return openConfirm(
      {
        title: "Discard changes?",
        text: "Your changes to this schedule have not been saved.",
        confirm: "Discard",
        danger: true,
      },
      this.renderRoot,
    );
  }

  private async close(): Promise<void> {
    if (await this.confirmDiscard()) this.dispatchEvent(new CustomEvent("usc-close"));
  }

  /** Leave this editor and open the schedule it clashes with. */
  private async openOther(id: string): Promise<void> {
    if (await this.confirmDiscard()) {
      this.dispatchEvent(new CustomEvent("usc-open-schedule", { detail: { id } }));
    }
  }

  /* ------------------------------------------------------------------ derived */
  private get caps() {
    return capsOf(stateOf(this.states, this.m.entity));
  }
  private get curSlot() {
    return this.m.draft.slots[this.sel] ?? this.m.draft.slots[0];
  }
  private get order(): number[] {
    const sun = this.sun;
    return this.m.draft.slots
      .map((_, i) => i)
      .sort(
        (a, b) =>
          (resolveMinutes(this.m.draft.slots[a]?.time as SlotTime, sun) ?? 9999) -
          (resolveMinutes(this.m.draft.slots[b]?.time as SlotTime, sun) ?? 9999),
      );
  }
  private slotLabel(t: SlotTime): string {
    return displaySlotTime(t, this.fmt.use24h);
  }
  private get others(): Schedule[] {
    return [...this.store.snapshot.schedules.values()];
  }
  private get conflicts() {
    const sun = this.sun;
    return findConflicts(
      footprintOfDraft(this.m.draft, new Date(), sun),
      this.others.map((s) => footprintOf(s, sun)),
    );
  }
  private get customBad(): boolean {
    return !!this.m.custom && !/^[a-z0-9_]+\.[a-z0-9_]+$/.test(this.m.custom.service);
  }
  private get issues() {
    return validateDraft(this.m.draft, this.sun);
  }
  private get blocked(): boolean {
    const hard = this.issues.length > 0 || this.customBad || !this.m.entity;
    return hard || (this.config.overlap === "block" && this.conflicts.length > 0);
  }
  private guardOf(i: number) {
    return this.config.guards[i];
  }

  /* ------------------------------------------------------------------ save */
  private async save(): Promise<void> {
    this.commitHero(); // Safari and Firefox on a Mac do not blur the field when a button is clicked
    if (this.blocked || this.saving) return;
    this.saving = true;
    this.saveErr = "";
    try {
      const payload = buildPayload(this.m.draft, new Date(), this.sun);
      const saved =
        "schedule_id" in payload
          ? await this.store.edit(payload)
          : await this.store.create(payload);
      this.dispatchEvent(
        new CustomEvent("usc-saved", {
          detail: { schedule: saved, created: !("schedule_id" in payload) },
        }),
      );
    } catch (e) {
      this.saveErr = e instanceof Error ? e.message : "Something went wrong.";
    } finally {
      this.saving = false;
    }
  }

  /* ------------------------------------------------------------------ render */
  override render() {
    if (!this.m) return nothing;
    if (this.sub) return this.renderSub();
    const title = this.isNew ? "New schedule" : "Edit schedule";
    const only = this.config.entity !== undefined;
    const at = html`${this.renderAt()}<div class="usc-conf">${this.renderConflict()}</div>`;
    const dev = only ? nothing : this.renderDevice();
    const what = this.renderWhat();
    const days = this.renderDays();
    const body =
      this.config.editor.order === "device_first"
        ? html`${dev}${what}${at}${days}`
        : html`${at}${dev}${what}${days}`;
    const dup = this.issues.some((i) => i.code === "duplicate-time");
    const sm = this.summary();
    return html`<div class="usc-scrim" @click=${(e: Event) => {
      if (e.target === e.currentTarget) void this.close();
    }}>
      <div class="usc-dialog" role="dialog" aria-modal="true" aria-label=${title}>
        <div class="usc-grab"></div>
        <div class="usc-dh">
          <button class="usc-iconbtn" aria-label="Close" @click=${() => this.close()}>${icon("close")}</button>
          <h2>${title}</h2>
          <button class="usc-btn sm" ?disabled=${this.blocked || this.saving} @click=${() => this.save()}>
            ${this.saving ? html`<span class="usc-spin"></span>Saving…` : "Save"}
          </button>
        </div>
        <div class="usc-db">
          ${this.saveErr ? html`<div class="usc-banner err">${icon("alert")}<span><b>Couldn’t save. </b>${this.saveErr} Your changes are still here.</span></div>` : nothing}
          ${body}
          ${dup ? html`<div class="usc-banner err">${icon("alert")}<span>Two times are the same. Change one to save.</span></div>` : nothing}
          ${this.renderName()} ${this.renderGuards()} ${this.renderMore()}
        </div>
        <div class="usc-df nobtn"><div class="sum"><div class="a">${sm.a}</div><div class="b">${sm.b}</div></div></div>
      </div>
    </div>`;
  }

  /* ---- At */
  private renderAt() {
    const s = this.curSlot;
    if (!s) return nothing;
    const t = s.time;
    const kinds: [string, string][] = [
      ["clock", "Time"],
      ["sunrise", "Sunrise"],
      ["sunset", "Sunset"],
    ];
    const kindNow = t.kind === "clock" ? "clock" : t.event;
    const seg = html`<div class="usc-seg sm" role="radiogroup" aria-label="Time is">
      ${kinds.map(([k, l]) => html`<button role="radio" aria-checked=${kindNow === k} @click=${() => this.setKind(k)}>${l}</button>`)}
    </div>`;
    let body: TemplateResult;
    if (t.kind === "clock") {
      const text = this.heroText ?? displayTime(t.minutes, this.fmt.use24h);
      body = html`<div>
          <input class="usc-heroin" aria-label="Time. Type it, or use the wheel below" autocomplete="off" .value=${text}
            @focus=${(e: Event) => (e.target as HTMLInputElement).select()}
            @input=${(e: Event) => (this.heroText = (e.target as HTMLInputElement).value)}
            @keydown=${(e: KeyboardEvent) => e.key === "Enter" && (e.target as HTMLInputElement).blur()}
            @blur=${() => this.commitHero()} />
          <div class="usc-hint">Tap the time to type, or scroll</div>
        </div>
        <usc-time-wheel .minutes=${t.minutes} .use24h=${this.fmt.use24h} @change=${(e: CustomEvent<number>) => this.setClock(e.detail)}></usc-time-wheel>`;
    } else {
      const est = resolveMinutes(t, this.sun);
      body = html`<div class="usc-info">
          <div class="usc-heroin" style="font-size:28px;pointer-events:none">${this.slotLabel(t)}</div>
          <div class="usc-hint">${est === null ? "" : `≈ ${displayTime(est, this.fmt.use24h)} today`}</div>
        </div>
        <div class="usc-stepper">
          <div class="lbl">Offset</div>
          <button class="usc-step" aria-label="5 minutes earlier" @click=${() => this.offset(-5)}>${icon("minus")}</button>
          <div class="val" style="min-width:110px;font-size:22px">${t.offset === 0 ? `At ${t.event}` : `${t.offset > 0 ? "+" : "−"}${Math.abs(t.offset)} min`}</div>
          <button class="usc-step" aria-label="5 minutes later" @click=${() => this.offset(5)}>${icon("plus")}</button>
        </div>`;
    }
    return html`<div class="usc-field"><div class="usc-label">At</div>
      <div class="usc-tcard">
        ${this.renderStrip()} ${seg} ${body}
        ${this.m.draft.slots.length === 1 ? html`<div><button class="usc-link" @click=${() => this.add()}>${icon("plusCircle", "s20")}Add another time</button></div>` : nothing}
      </div></div>`;
  }

  private renderStrip() {
    const d = this.m.draft;
    if (d.slots.length < 2) return nothing;
    const sun = this.sun;
    const pts = d.slots
      .map((sl, i) => ({
        i,
        at: resolveMinutes(sl.time, sun) ?? 0,
        on: choiceIsOn(this.m.choices[i] ?? null),
      }))
      .sort((a, b) => a.at - b.at);
    const segs: { from: number; to: number; on: boolean }[] = [];
    let prev = 0;
    let on = false;
    for (const p of pts) {
      if (p.at > prev) segs.push({ from: prev, to: p.at, on });
      prev = p.at;
      on = p.on;
    }
    segs.push({ from: prev, to: 1440, on });
    return html`<div>
        <div class="usc-tl">
          <div class="usc-bar" role="img" aria-label="Changes through the day">${segs.filter((g) => g.to > g.from).map((g) => html`<i class=${g.on ? "on" : ""} style="flex:${g.to - g.from}"></i>`)}</div>
          ${d.slots.map((sl, i) => html`<span class="mk ${i === this.sel ? "sel" : ""}" style="left:${(resolveMinutes(sl.time, sun) ?? 0) / 14.4}%"></span>`)}
        </div>
        <div class="usc-bar-l"><span>0:00</span><span>6:00</span><span>12:00</span><span>18:00</span><span>24:00</span></div>
      </div>
      <div class="usc-slots" role="radiogroup" aria-label="Times">
        ${this.order.map((i) => {
          const sl = d.slots[i];
          return html`<button class="usc-chip" role="radio" aria-checked=${i === this.sel} @click=${() => {
            this.commitHero();
            this.sel = i;
            this.heroText = null;
          }}>
            ${sl ? this.slotLabel(sl.time) : ""} · ${this.choiceShort(i)}</button>`;
        })}
        <button class="usc-chip add" @click=${() => this.add()}>${icon("plus", "s18")}Add</button>
        <button class="usc-chip rm" @click=${() => this.removeCur()}>${icon("minus", "s18")}Remove ${this.curSlot ? this.slotLabel(this.curSlot.time) : ""}</button>
      </div>`;
  }

  private choiceShort(i: number): string {
    const c = this.m.choices[i];
    if (this.m.custom) return "Custom";
    return c ? (choiceText(c, this.unit).split(" · ")[0] ?? "") : "Custom";
  }

  private setKind(k: string): void {
    this.commitHero();
    const s = this.sel;
    const cur = this.curSlot?.time;
    if (!cur) return;
    if (k === "clock") {
      const est = resolveMinutes(cur, this.sun);
      this.edit((m) => setSlotTime(m, s, { kind: "clock", minutes: est ?? 420 }));
    } else {
      this.edit((m) =>
        setSlotTime(m, s, {
          kind: "sun",
          event: k as "sunrise" | "sunset",
          offset: cur.kind === "sun" ? cur.offset : 0,
        }),
      );
    }
    this.heroText = null;
  }
  private offset(d: number): void {
    const t = this.curSlot?.time;
    if (t?.kind !== "sun") return;
    const next = Math.max(-300, Math.min(300, t.offset + d));
    this.edit((m) => setSlotTime(m, this.sel, { ...t, offset: next }));
  }
  private setClock(minutes: number): void {
    this.heroText = null;
    this.edit((m) => setSlotTime(m, this.sel, { kind: "clock", minutes }));
  }
  private commitHero(): void {
    const t = this.curSlot?.time;
    if (this.heroText === null || !t || t.kind !== "clock") return;
    const v = parseTimeInput(this.heroText, t.minutes >= 720);
    this.heroText = null;
    if (v !== null) this.setClock(v);
  }
  private add(): void {
    this.commitHero();
    const sun = this.sun;
    const last = Math.max(...this.m.draft.slots.map((s) => resolveMinutes(s.time, sun) ?? 0));
    const mins = last + 60 >= 1440 ? Math.max(0, last - 60) : last + 60;
    this.edit((m) => addSlot(m, { kind: "clock", minutes: mins }, this.states));
    this.sel = this.m.draft.slots.length - 1;
    this.heroText = null;
  }
  private removeCur(): void {
    this.heroText = null;
    this.edit((m) => removeSlot(m, this.sel, this.states));
    this.sel = 0;
    this.heroText = null;
  }

  private renderConflict() {
    const c = this.conflicts[0];
    if (!c) return nothing;
    const warn = this.config.overlap === "warn";
    const fmtM = (n: number) => displayTime(n, this.fmt.use24h);
    const when =
      c.theirs[1] > c.theirs[0]
        ? `from ${fmtM(c.theirs[0])} to ${fmtM(c.theirs[1])}`
        : `at ${fmtM(c.theirs[0])}`;
    return html`<div class="usc-banner ${warn ? "warn" : "err"}">${icon("alert")}<span><b>${warn ? "Heads up: " : "Already scheduled. "}</b>“${c.name || "Another schedule"}” runs ${describeDays(new Set(c.days))} ${when} for ${friendlyName(this.states, c.devices[0] ?? "")}. ${warn ? "Both will run." : "Change the time or days to save."}</span>${c.id ? html`<button class="usc-linkbtn" @click=${() => this.openOther(c.id as string)}>Open it</button>` : nothing}</div>`;
  }

  /* ---- Device */
  private renderDevice() {
    return html`<div class="usc-field"><label class="usc-label" for="dev">Device</label>
      <div class="usc-select-wrap lead">${icon(iconFor(this.states, this.m.entity, this.m.choices[0] ?? null), "lead-i")}
        <button class="usc-select usc-pickbtn" id="dev" @click=${() => this.openDevicePage()}>
          <span class="nm">${friendlyName(this.states, this.m.entity)}</span></button>${icon("search")}</div></div>`;
  }

  private devQuery = "";

  private openDevicePage(): void {
    this.devQuery = "";
    this.sub = "device";
    void this.updateComplete.then(() =>
      (this.renderRoot.querySelector("#devq") as HTMLInputElement | null)?.focus(),
    );
  }

  /** Every device the card may schedule, plus the current one so an edit never loses it. */
  private devicePool(): string[] {
    const own = new Set(this.others.map((s) => s.entity_id));
    const all = new Set(this.entities.filter((e) => !own.has(e)));
    if (this.m.entity) all.add(this.m.entity);
    return [...all];
  }

  /** Searches names, ids and device types, the way Home Assistant's own picker does: every word must match. */
  private deviceMatches(query: string): string[] {
    const words = query.toLowerCase().split(/\s+/).filter(Boolean);
    const name = (e: string) => friendlyName(this.states, e).toLowerCase();
    const hay = (e: string) =>
      `${name(e)} ${e.toLowerCase()} ${(DOMAIN_LABEL[domainOf(e)] ?? "").toLowerCase()}`;
    const rank = (e: string) => (words.length && name(e).startsWith(words[0] as string) ? 0 : 1);
    return this.devicePool()
      .filter((e) => words.every((w) => hay(e).includes(w)))
      .sort((a, b) => rank(a) - rank(b) || name(a).localeCompare(name(b)));
  }

  private renderDevicePage() {
    const found = this.deviceMatches(this.devQuery);
    const shown = found.slice(0, DEVICE_LIMIT);
    const pick = (e: string) => {
      if (e !== this.m.entity) this.edit((m) => setEntity(m, e, this.states));
      this.sub = "";
    };
    return html`<div class="usc-field"><div class="usc-select-wrap lead">${icon("search", "lead-i")}
        <input class="usc-input" id="devq" type="search" placeholder="Search devices" autocomplete="off" autocapitalize="off" spellcheck="false" aria-label="Search devices"
          style="padding-left:52px" .value=${this.devQuery}
          @input=${(e: Event) => {
            this.devQuery = (e.target as HTMLInputElement).value;
            this.requestUpdate();
          }}></div></div>
      ${
        shown.length
          ? html`<div class="usc-opts" role="listbox" aria-label="Devices">${shown.map(
              (
                e,
              ) => html`<button class="o usc-devrow" role="option" aria-selected=${e === this.m.entity} @click=${() => pick(e)}>
                ${icon(iconFor(this.states, e, null))}<span class="tx"><span class="nm">${friendlyName(this.states, e)}</span><span class="id">${e}</span></span>
                ${e === this.m.entity ? icon("check", "ck") : html`<span class="kind">${DOMAIN_LABEL[domainOf(e)] ?? domainOf(e)}</span>`}</button>`,
            )}</div>
            ${found.length > shown.length ? html`<div class="usc-help">Showing ${shown.length} of ${found.length}. Keep typing to narrow it down.</div>` : nothing}`
          : html`<div class="usc-banner">${icon("info")}<span>No device matches “${this.devQuery}”. Search by name, by entity id such as light.kitchen, or by type such as lights.</span></div>`
      }`;
  }

  /* ---- What */
  private renderWhat() {
    const caps = this.caps;
    const name = friendlyName(this.states, this.m.entity);
    if (this.m.raw) {
      return html`<div class="usc-field"><div class="usc-label">What should it do?</div>
        <div class="usc-card2"><div class="hd">${icon("code", "s20")}<div class="grow"><div class="usc-lab">Made outside this card</div><div class="sent">The actions are kept exactly as they are. You can still change the times, days and name.</div></div></div></div></div>`;
    }
    if (this.m.custom) {
      return html`<div class="usc-field"><div class="usc-label">What should it do?</div>
        <div class="usc-card2"><div class="hd">${icon("code", "s20")}<div class="grow"><div class="usc-lab">Custom action</div><div class="sent">${this.m.custom.service || "No service yet"} on ${name}</div></div></div>
        <div style="display:flex;gap:6px;flex-wrap:wrap"><button class="usc-btn outline" style="height:36px" @click=${() => (this.sub = "custom")}>Edit</button>
        ${caps.kind === "unsupported" ? nothing : html`<button class="usc-btn ghost" style="height:36px" @click=${() => this.edit((m) => regenerate({ ...m, custom: null, choices: m.draft.slots.map((_, i) => m.choices[i] ?? null) }, this.states))}>Back to the simple buttons</button>`}</div></div></div>`;
    }
    const opts = actionOptions(caps, caps.kind === "cover" && caps.deviceClass === "garage");
    const choice = this.m.choices[this.sel] ?? null;
    const key = selectedKey(choice);
    const set = (k: string) =>
      this.edit((m) =>
        setChoice(m, this.sel, chooseAction(caps, m.choices[this.sel] ?? null, k), this.states),
      );
    const label = opts.length === 1 ? "What happens" : "What should it do?";
    let pick: TemplateResult;
    if (opts.length === 1)
      pick = html`<div class="usc-opts"><div class="o">${icon(opts[0]?.icon ?? "play")}<span class="tx">${opts[0]?.label} ${name}</span>${icon("check", "ck")}</div></div>`;
    else if (this.config.editor.actions === "list")
      pick = html`<div class="usc-opts" role="radiogroup">${opts.map((o) => html`<button class="o" role="radio" aria-checked=${o.key === key} @click=${() => set(o.key)}>${icon(o.icon)}<span class="tx">${o.label}</span>${o.key === key ? icon("check", "ck") : nothing}</button>`)}</div>`;
    else
      pick = html`<div class="usc-chips" role="radiogroup">${opts.map((o) => html`<button class="usc-chip" role="radio" aria-checked=${o.key === key} @click=${() => set(o.key)}>${icon(o.icon)}${o.label}</button>`)}</div>`;
    return html`<div class="usc-field"><div class="usc-label">${label}</div>${pick}${this.renderSettings(choice)}</div>`;
  }

  private patch(p: Partial<Choice>): void {
    const c = this.m.choices[this.sel];
    if (!c) return;
    this.edit((m) => setChoice(m, this.sel, { ...c, ...p } as Choice, this.states));
  }

  private renderSettings(c: Choice | null) {
    const caps = this.caps;
    if (!c) return nothing;
    if (c.kind === "climate" && caps.kind === "climate") {
      const r = caps.tempRange;
      const out = [];
      if (c.temperature !== undefined) {
        const t = c.temperature;
        const step = (d: number) =>
          this.patch({
            temperature: Math.max(r.min, Math.min(r.max, Math.round((t + d * r.step) * 10) / 10)),
          });
        out.push(html`<div style="display:grid;gap:10px"><div class="usc-stepper"><div class="lbl">Temperature</div>
          <button class="usc-step" aria-label="Lower" ?disabled=${t <= r.min} @click=${() => step(-1)}>${icon("minus")}</button>
          <div class="val"><span>${t}</span><small>${this.unit}</small></div>
          <button class="usc-step" aria-label="Higher" ?disabled=${t >= r.max} @click=${() => step(1)}>${icon("plus")}</button></div>
          <div class="usc-range-note">${r.min}–${r.max} ${this.unit} · from ${friendlyName(this.states, this.m.entity)}</div></div>`);
      }
      if (c.mode !== "off" && caps.fanModes.length > 0) {
        out.push(html`<div class="usc-field"><div class="usc-label">Fan speed</div>
          <div class="usc-chips">${caps.fanModes.map(
            (f) =>
              html`<button class="usc-chip" aria-pressed=${c.fan === f} @click=${() => {
                const next = { ...c } as Choice & { fan?: string };
                if (c.fan === f) delete next.fan;
                else next.fan = f;
                this.edit((m) => setChoice(m, this.sel, next as Choice, this.states));
              }}>${cap(f)}</button>`,
          )}</div>
          <div class="usc-help">${c.fan ? "" : "Not set: keeps its current fan speed."}</div></div>`);
      }
      return html`${out}`;
    }
    if (
      c.kind === "light" &&
      c.on &&
      caps.kind === "light" &&
      (caps.brightness || caps.colorTemp || caps.color || caps.transition)
    )
      return this.renderLight(c, caps);
    if (c.kind === "cover" && caps.kind === "cover") {
      const out = [];
      if (caps.caution && c.command === "open") {
        const t = this.curSlot ? this.slotLabel(this.curSlot.time) : "that time";
        out.push(
          html`<div class="usc-banner warn">${icon("alert")}<span><b>This will open ${friendlyName(this.states, this.m.entity)} at ${t}, whether or not anyone is home. </b>Check that is what you want. Closing at a set time is usually the safer schedule.</span></div>`,
        );
      }
      if (c.command === "position") {
        if (caps.position)
          out.push(
            html`<div class="usc-sl"><div class="r"><span>Position</span><b>${c.position ?? 50}% open</b></div><input type="range" min="0" max="100" step="5" .value=${String(c.position ?? 50)} aria-label="Position" @input=${(e: Event) => this.patch({ position: Number((e.target as HTMLInputElement).value) })} /></div>`,
          );
        if (caps.tilt)
          out.push(
            html`<div class="usc-sl"><div class="r"><span>Tilt</span><b>${c.tilt ?? 50}%</b></div><input type="range" min="0" max="100" step="5" .value=${String(c.tilt ?? 50)} aria-label="Tilt" @input=${(e: Event) => this.patch({ tilt: Number((e.target as HTMLInputElement).value) })} /></div>`,
          );
      }
      return html`${out}`;
    }
    return nothing;
  }

  private renderLight(
    c: Extract<Choice, { kind: "light" }>,
    caps: Extract<ReturnType<typeof capsOf>, { kind: "light" }>,
  ) {
    const open = this.lightOpen;
    const set = (p: Partial<Extract<Choice, { kind: "light" }>>) =>
      this.patch(p as Partial<Choice>);
    const clear = () =>
      this.edit((m) => setChoice(m, this.sel, { kind: "light", on: true }, this.states));
    const swatch = c.hs
      ? `hsl(${c.hs[0]} ${Math.max(40, c.hs[1])}% 50%)`
      : "var(--secondary-text-color)";
    return html`<div class="usc-sset ${open ? "open" : ""}">
      <button class="hd" aria-expanded=${open} @click=${() => (this.lightOpen = !this.lightOpen)}>
        <div class="tx"><div class="t">Light settings</div><div class="v"><span class="sw" style="background:${swatch}"></span><span>${lightSummary(c)}</span></div></div>${icon("right", "chev")}
      </button>
      ${
        open
          ? html`<div class="bd">
        ${caps.brightness ? html`<div class="usc-sl"><div class="r"><span>Brightness</span><b>${c.brightness ?? 100}%</b></div><input type="range" min="1" max="100" .value=${String(c.brightness ?? 100)} aria-label="Brightness" @input=${(e: Event) => set({ brightness: Number((e.target as HTMLInputElement).value) })} /></div>` : nothing}
        ${caps.colorTemp && !c.hs ? html`<div class="usc-sl"><div class="r"><span>Colour temperature</span><b>${c.kelvin ?? caps.kelvin.min}K</b></div><input class="kel" type="range" min=${caps.kelvin.min} max=${caps.kelvin.max} step="100" .value=${String(c.kelvin ?? caps.kelvin.min)} aria-label="Colour temperature" @input=${(e: Event) => set({ kelvin: Number((e.target as HTMLInputElement).value) })} /></div>` : nothing}
        ${
          caps.color
            ? html`<div class="usc-field"><div class="usc-label">Colour</div><div class="usc-swatches">
          <button class="wh" aria-label="White" title="White" aria-pressed=${!c.hs} @click=${() => {
            const n = { ...c } as Record<string, unknown>;
            delete n.hs;
            this.edit((m) => setChoice(m, this.sel, n as Choice, this.states));
          }}></button>
          ${COLORS.map(
            (x) =>
              html`<button style="background:hsl(${x.hs[0]} ${Math.max(40, x.hs[1])}% 50%)" aria-label=${x.name} aria-pressed=${c.hs?.[0] === x.hs[0]} @click=${() => {
                const n = { ...c, hs: x.hs } as Record<string, unknown>;
                delete n.kelvin;
                this.edit((m) => setChoice(m, this.sel, n as Choice, this.states));
              }}></button>`,
          )}
        </div></div>`
            : nothing
        }
        ${
          caps.transition
            ? html`<div class="usc-field"><div class="usc-label">Fade in over</div><div class="usc-chips">${FADES.map(
                ([s, l]) =>
                  html`<button class="usc-chip" aria-pressed=${(c.transition ?? 0) === s} @click=${() => {
                    const n = { ...c } as Record<string, unknown>;
                    if (s) n.transition = s;
                    else delete n.transition;
                    this.edit((m) => setChoice(m, this.sel, n as Choice, this.states));
                  }}>${l}</button>`,
              )}</div></div>`
            : nothing
        }
        <div><button class="usc-link" @click=${clear}>Keep the light’s current settings</button></div></div>`
          : nothing
      }
    </div>`;
  }

  /* ---- Days */
  private renderDays() {
    const d = this.m.draft;
    const once = d.mode === "once";
    const byDate = d.onceDate !== null;
    const sun = this.sun;
    const circles = html`<div class="usc-daybar" role="group" aria-label="Days">${DAY_NAMES.map((n, i) => html`<button class="usc-day ${byDate ? "dis" : ""}" aria-pressed=${d.days.includes(i)} aria-label=${n} @click=${() => this.toggleDay(i)}><span class="s">${DAY_LETTER[i]}</span><span class="l">${n.slice(0, 3)}</span></button>`)}</div>`;
    const seg = html`<div class="usc-seg sm" role="radiogroup" aria-label="How often">
      <button role="radio" aria-checked=${!once} @click=${() => this.setMode("weekly")}>Repeats weekly</button>
      <button role="radio" aria-checked=${once} @click=${() => this.setMode("once")}>Runs once</button></div>`;
    const first = Math.min(...d.slots.map((s) => resolveMinutes(s.time, sun) ?? 1440));
    let caption: TemplateResult;
    if (!once) caption = html`<b>${describeDays(new Set(d.days))}</b>, every week`;
    else if (byDate) caption = html`<b>Runs once on ${ymdLabel(d.onceDate as string)}</b>`;
    else if (d.days.length === 0) {
      const next = nextOccurrence(new Date(), first, new Set([0, 1, 2, 3, 4, 5, 6]));
      caption = html`<b>Runs once, ${next ? dateLabel(next, new Date()).toLowerCase() : "next time"}</b>. Pick days to choose which.`;
    } else {
      const dates = d.days
        .map((x) => nextOccurrence(new Date(), first, new Set([x])))
        .filter((x): x is Date => x !== null)
        .sort((a, b) => a.getTime() - b.getTime());
      const txt = dates.map((x) => ymdLabel(ymd(x))).join(", ");
      caption = html`<b>Runs once on ${d.days.length > 1 ? "each: " : ""}${txt}</b>${d.days.length > 1 ? html`, then ${d.keepOff ? "it stays, switched off" : "the schedule is removed"}` : nothing}`;
    }
    const link = html`<button class="usc-link" @click=${() => this.toggleDateMode()}>${byDate ? html`${icon("calToday", "s20")}Use days instead` : html`${icon("calMonth", "s20")}Pick a date instead`}</button>`;
    const today = ymd(new Date());
    return html`<div class="usc-field usc-days"><div class="usc-label">Days</div>
      <div class="usc-daysbox">${byDate ? nothing : circles}${seg}</div>
      <div class="usc-cap"><span>${caption}</span> ${link}</div>
      ${byDate ? html`<div class="usc-field"><label class="usc-label" for="odate">Date</label><input class="usc-input" type="date" id="odate" .value=${d.onceDate ?? today} min=${today} @change=${(e: Event) => this.draftPatch({ onceDate: (e.target as HTMLInputElement).value || null })} /></div>` : nothing}
      ${
        once
          ? html`<div class="usc-field"><div class="usc-label">When it has finished</div><div class="usc-seg sm" role="radiogroup">
        <button role="radio" aria-checked=${!d.keepOff} @click=${() => this.draftPatch({ keepOff: false })}>Remove it</button>
        <button role="radio" aria-checked=${d.keepOff} @click=${() => this.draftPatch({ keepOff: true })}>Keep, switched off</button></div></div>`
          : nothing
      }
    </div>`;
  }

  private toggleDay(i: number): void {
    const d = this.m.draft;
    const days = d.days.includes(i)
      ? d.days.filter((x) => x !== i)
      : [...d.days, i].sort((a, b) => a - b);
    if (d.mode === "weekly" && days.length === 0) {
      this.lastDays = d.days.length > 0 ? d.days : this.lastDays;
      this.draftPatch({ days: [], mode: "once", startDate: null, endDate: null });
      return;
    }
    if (d.mode === "weekly") this.lastDays = days;
    this.draftPatch({ days });
  }
  private setMode(mode: "weekly" | "once"): void {
    const d = this.m.draft;
    if (d.mode === mode) return;
    if (mode === "once") {
      this.lastDays = d.days.length > 0 ? d.days : this.lastDays;
      this.draftPatch({ mode: "once", days: [], onceDate: null, startDate: null, endDate: null });
    } else {
      this.draftPatch({
        mode: "weekly",
        days: this.lastDays.length > 0 ? this.lastDays : [0, 1, 2, 3, 4, 5, 6],
        onceDate: null,
        keepOff: false,
      });
    }
  }
  private toggleDateMode(): void {
    const d = this.m.draft;
    if (d.onceDate !== null) this.draftPatch({ onceDate: null });
    else
      this.draftPatch({
        mode: "once",
        days: [],
        onceDate: ymd(new Date(Date.now() + 86_400_000)),
        startDate: null,
        endDate: null,
      });
  }

  /* ---- skip rules and More options */
  private renderGuards() {
    return html`${this.config.guards.map((g, i) => {
      const on = hasGuard(this.m, g);
      return html`<div class="usc-switchrow"><div class="tx"><div class="a">${g.label}</div><div class="b">${on ? "If it is due then, it is skipped" : "Off: runs every time it is due"}</div></div>
        <button class="usc-switch" role="switch" aria-checked=${on} aria-label=${g.label} @click=${() => this.edit((m) => setGuard(m, this.guardOf(i) ?? g, !on))}></button></div>`;
    })}`;
  }

  /** The name is on the main form: people look for it there. */
  private renderName() {
    const d = this.m.draft;
    const warnRen = !this.isNew && d.name.trim() !== "" && d.name.trim() !== this.m.origName;
    return html`<div class="usc-field"><label class="usc-label" for="nm">Name (optional)</label>
      <input class="usc-input" id="nm" .value=${d.name} placeholder=${`Auto: “${this.autoName()}”`} @input=${(e: Event) => this.draftPatch({ name: (e.target as HTMLInputElement).value })} />
      ${warnRen ? html`<div class="usc-banner warn">${icon("alert")}<span>Renaming is saved, but Home Assistant may keep the old entity id.</span></div>` : nothing}</div>`;
  }

  private renderMore() {
    const d = this.m.draft;
    const adv = this.advanced;
    const link = (sub: Sub, ic: "shield" | "plusCircle" | "code", text: string, badge?: number) =>
      html`<button class="usc-link" style="justify-content:flex-start" @click=${() => (this.sub = sub)}>${icon(ic, "s20")}${text}${badge ? html` <span class="badge">${badge}</span>` : nothing}</button>`;
    const nc = ownConditions(this.m, this.config.guards).length;
    const nx = this.m.extras.length;
    const once = d.mode === "once";
    let range: TemplateResult;
    if (once)
      range = html`<div class="usc-help">${icon("calRange", "s18")} “Only between dates” is not needed for a run-once schedule: its own date is the window.</div>`;
    else if (!d.startDate && !d.endDate)
      range = html`<button class="usc-link" style="justify-content:flex-start" @click=${() => this.draftPatch({ startDate: ymd(new Date()), endDate: ymd(new Date(Date.now() + 30 * 86_400_000)) })}>${icon("calRange", "s20")}Only between dates</button>`;
    else
      range = html`<div class="usc-range"><div class="usc-label">Only between these dates</div>
        <div class="two"><input class="usc-input" type="date" aria-label="From" .value=${d.startDate ?? ""} @change=${(e: Event) => this.draftPatch({ startDate: (e.target as HTMLInputElement).value || null })} />
        <input class="usc-input" type="date" aria-label="To" .value=${d.endDate ?? ""} @change=${(e: Event) => this.draftPatch({ endDate: (e.target as HTMLInputElement).value || null })} /></div>
        ${this.issues.some((i) => i.code === "date-order") ? html`<div class="usc-help err">The first date must come before the last.</div>` : nothing}
        <div class="usc-help">Outside these dates it stays in your list but does nothing. It is not deleted.</div>
        <div><button class="usc-link" @click=${() => this.draftPatch({ startDate: null, endDate: null })}>Remove the date limit</button></div></div>`;
    return html`<div class="usc-group usc-more"><div class="usc-lr ${this.moreOpen ? "open" : ""}">
      <button class="hd" aria-expanded=${this.moreOpen} @click=${() => (this.moreOpen = !this.moreOpen)}>${icon("cog")}<span class="t">More options</span><span class="v">${adv ? "Dates, conditions…" : "Dates"}</span>${icon("down", "chev")}</button>
      <div class="bd">
        ${range}
        ${
          adv
            ? html`${link("cond", "shield", nc ? "Conditions" : "Add a condition", nc)}${this.entityPool("extra").length || nx ? link("extra", "plusCircle", nx ? "Also controls" : "Also control another device", nx) : nothing}${
                this.m.custom || this.m.raw
                  ? nothing
                  : html`<button class="usc-link" style="justify-content:flex-start" @click=${() => {
                      this.edit((m) =>
                        regenerate({ ...m, custom: { service: "", data: {} } }, this.states),
                      );
                      this.yamlText = null;
                      this.sub = "custom";
                    }}>${icon("code", "s20")}Use a custom action</button>`
              }`
            : nothing
        }
      </div></div></div>`;
  }

  private autoName(): string {
    const first = this.order[0] ?? 0;
    const sl = this.m.draft.slots[first];
    const c = this.m.choices[first];
    const what = this.m.custom
      ? this.m.custom.service
      : c
        ? (choiceText(c, this.unit).split(" · ")[0] ?? "")
        : "Schedule";
    return `${what}${sl ? ` at ${this.slotLabel(sl.time)}` : ""}${this.m.draft.slots.length > 1 ? ` + ${this.m.draft.slots.length - 1} more` : ""}`;
  }

  private summary(): { a: string; b: string } {
    const d = this.m.draft;
    const a = this.autoName();
    const once = d.mode === "once";
    const days = once
      ? d.onceDate
        ? `Once · ${ymdLabel(d.onceDate)}`
        : d.days.length
          ? `Once each · ${describeDays(new Set(d.days))}`
          : "Once"
      : describeDays(new Set(d.days));
    const range =
      !once && (d.startDate || d.endDate)
        ? ` · ${d.startDate ? shortDate(d.startDate) : "…"} – ${d.endDate ? shortDate(d.endDate) : "…"}`
        : "";
    const skip = this.config.guards.some((g) => hasGuard(this.m, g)) ? " · skip rule on" : "";
    const dev = this.config.entity ? "" : `${friendlyName(this.states, this.m.entity)} · `;
    return { a, b: `${dev}${days}${range}${skip}` };
  }

  /* ------------------------------------------------------------------ sub pages */
  private renderSub() {
    const titles = {
      cond: "Conditions",
      extra: "Also control",
      custom: "Custom action",
      device: "Choose a device",
    } as const;
    const title = titles[this.sub as "cond"];
    const body =
      this.sub === "cond"
        ? this.renderCond()
        : this.sub === "extra"
          ? this.renderExtra()
          : this.sub === "device"
            ? this.renderDevicePage()
            : this.renderCustom();
    return html`<div class="usc-scrim" @click=${(e: Event) => {
      if (e.target === e.currentTarget) this.sub = "";
    }}>
      <div class="usc-dialog" role="dialog" aria-modal="true" aria-label=${title}>
        <div class="usc-grab"></div>
        <div class="usc-dh"><button class="usc-iconbtn" aria-label="Back" @click=${() => (this.sub = "")}>${icon("left")}</button><h2>${title}</h2><button class="usc-btn sm" @click=${() => (this.sub = "")}>Done</button></div>
        <div class="usc-db">${body}</div></div></div>`;
  }

  private condEntities(): string[] {
    return Object.keys(this.states)
      .filter((e) => !this.others.some((s) => s.entity_id === e))
      .sort();
  }
  private condKind(entity: string): "num" | "state" {
    const d = domainOf(entity);
    const dc = this.states[entity]?.attributes.device_class;
    return d === "sensor" && dc !== "enum" && !Number.isNaN(Number(this.states[entity]?.state))
      ? "num"
      : d === "number" || d === "input_number"
        ? "num"
        : "state";
  }
  private stateChoices(entity: string): string[] {
    const st = this.states[entity];
    const d = domainOf(entity);
    const base =
      d === "person" || d === "device_tracker"
        ? ["home", "not_home"]
        : d === "input_select" || d === "select"
          ? ((st?.attributes.options as string[]) ?? [])
          : ["on", "off"];
    const cur =
      st?.state && !base.includes(st.state) && st.state !== "unknown" && st.state !== "unavailable"
        ? [st.state]
        : [];
    return [...base, ...cur];
  }

  private setConds(conds: Condition[], type?: "and" | "or", track?: boolean): void {
    const first = this.m.draft.slots[0];
    this.edit((m) =>
      setOwnConditions(
        m,
        this.config.guards,
        conds,
        type ?? first?.conditionType ?? "and",
        track ?? first?.trackConditions ?? false,
      ),
    );
  }

  private renderCond() {
    const conds = ownConditions(this.m, this.config.guards);
    const first = this.m.draft.slots[0];
    const type = first?.conditionType ?? "and";
    const track = first?.trackConditions === true;
    if (this.m.condsMixed)
      return html`<div class="usc-banner">${icon("info")}<span>The times in this schedule have different conditions, which this card cannot edit. They are kept as they are.</span></div>`;
    const list = this.condEntities();
    return html`<div class="usc-banner">${icon("info")}<span>Run only if these are true at the moment it is due. If not, that run is skipped. Nothing is undone later.</span></div>
      ${conds.map((c, i) => {
        const kind = this.condKind(c.entity_id);
        const ops = kind === "num" ? (["below", "above", "is"] as const) : (["is", "not"] as const);
        const upd = (p: Partial<Condition>) =>
          this.setConds(conds.map((x, j) => (j === i ? { ...x, ...p } : x)));
        const labels = { is: "is", not: "is not", below: "below", above: "above" };
        return html`<div class="usc-card2"><div class="hd"><div class="grow"><input class="usc-input" list="cond-ents" .value=${c.entity_id} placeholder="Pick or type an entity" aria-label="What to check" @change=${(e: Event) => upd({ entity_id: (e.target as HTMLInputElement).value.trim() })} /></div>
          <button class="usc-iconbtn sm" aria-label="Remove condition" @click=${() => this.setConds(conds.filter((_, j) => j !== i))}>${icon("trash")}</button></div>
          <div class="usc-seg" role="radiogroup">${ops.map((o) => html`<button role="radio" aria-checked=${c.match_type === o} @click=${() => upd({ match_type: o })}>${labels[o]}</button>`)}</div>
          ${
            kind === "num"
              ? html`<input class="usc-input" type="number" .value=${String(c.value)} aria-label="Value" @change=${(e: Event) => upd({ value: Number((e.target as HTMLInputElement).value) })} />`
              : html`<div class="usc-select-wrap"><select class="usc-select" aria-label="Value" @change=${(e: Event) => upd({ value: (e.target as HTMLSelectElement).value })}>${this.stateChoices(c.entity_id).map((v) => html`<option value=${v} ?selected=${v === String(c.value)}>${v}</option>`)}</select>${icon("down")}</div>`
          }
          <div class="sent">${conditionText(this.states, c)}</div></div>`;
      })}
      <datalist id="cond-ents">${list.map((e) => html`<option value=${e}>${friendlyName(this.states, e)}</option>`)}</datalist>
      <div><button class="usc-link" @click=${() => this.setConds([...conds, { entity_id: "", value: "on", match_type: "is" }])}>${icon("plusCircle", "s20")}Add a condition</button></div>
      ${conds.length > 1 ? html`<div class="usc-field"><div class="usc-label">Run when</div><div class="usc-seg sm" role="radiogroup"><button role="radio" aria-checked=${type === "and"} @click=${() => this.setConds(conds, "and")}>All are true</button><button role="radio" aria-checked=${type === "or"} @click=${() => this.setConds(conds, "or")}>Any is true</button></div></div>` : nothing}
      ${
        conds.length > 0 || this.config.guards.some((g) => hasGuard(this.m, g))
          ? html`<div class="usc-field"><div class="usc-label">If it is not true when due</div><div class="usc-seg sm" role="radiogroup"><button role="radio" aria-checked=${!track} @click=${() => this.setConds(conds, undefined, false)}>Skip this run</button><button role="radio" aria-checked=${track} @click=${() => this.setConds(conds, undefined, true)}>Wait until it is true</button></div>
        <div class="usc-help">${track ? "Waits only while the time window is still open. A change with no end time has a one-minute window." : "The run is dropped. The next scheduled time is checked fresh."}</div></div>`
          : nothing
      }
      <div class="usc-help">Applies to every time in this schedule. The condition looks at the entity’s state only. If a sensor it checks is unavailable, the schedule waits instead of skipping.</div>`;
  }

  private entityPool(_k: string): string[] {
    const used = new Set([this.m.entity, ...this.m.extras.map((x) => x.entity)]);
    const own = new Set(this.others.map((s) => s.entity_id));
    return Object.keys(this.states)
      .filter((e) => ON_OFF_DOMAINS.includes(domainOf(e)) && !used.has(e) && !own.has(e))
      .sort((a, b) => friendlyName(this.states, a).localeCompare(friendlyName(this.states, b)));
  }

  private renderExtra() {
    if (this.m.raw)
      return html`<div class="usc-banner">${icon("info")}<span>This schedule was made outside this card, so its devices are kept as they are.</span></div>`;
    const modes = [
      ["follow", "Same"],
      ["opposite", "Opposite"],
      ["on", "Always on"],
      ["off", "Always off"],
    ] as const;
    const pool = this.entityPool("extra");
    const main = friendlyName(this.states, this.m.entity);
    const setExtras = (extras: EditorModel["extras"]) =>
      this.edit((m) => regenerate({ ...m, extras }, this.states));
    const plan = [...this.m.draft.slots.keys()].sort(
      (a, b) =>
        (resolveMinutes(this.m.draft.slots[a]?.time as SlotTime, this.sun) ?? 0) -
        (resolveMinutes(this.m.draft.slots[b]?.time as SlotTime, this.sun) ?? 0),
    );
    return html`<div class="usc-banner">${icon("info")}<span>These devices change at the same times as ${main}. Lights, switches and fans can be added.</span></div>
      <div class="usc-card2"><div class="hd">${icon(iconFor(this.states, this.m.entity, this.m.choices[0] ?? null), "s20")}<div class="grow"><div class="usc-lab">${main}</div><div class="sent">Main device · set on the first page</div></div></div></div>
      ${this.m.extras.map(
        (
          x,
          i,
        ) => html`<div class="usc-card2"><div class="hd">${icon(iconFor(this.states, x.entity, null), "s20")}<div class="grow"><div class="usc-lab">${friendlyName(this.states, x.entity)}</div></div>
        <button class="usc-iconbtn sm" aria-label=${`Remove ${friendlyName(this.states, x.entity)}`} @click=${() => setExtras(this.m.extras.filter((_, j) => j !== i))}>${icon("trash")}</button></div>
        <div class="usc-seg" role="radiogroup">${modes.map(([k, l]) => html`<button role="radio" aria-checked=${x.mode === k} @click=${() => setExtras(this.m.extras.map((y, j) => (j === i ? { ...y, mode: k } : y)))}>${l}</button>`)}</div></div>`,
      )}
      ${
        pool.length
          ? html`<div class="usc-field"><label class="usc-label" for="xadd">Add a device</label><div class="usc-select-wrap"><select class="usc-select" id="xadd" @change=${(
              e: Event,
            ) => {
              const v = (e.target as HTMLSelectElement).value;
              if (v) setExtras([...this.m.extras, { entity: v, mode: "follow" }]);
              (e.target as HTMLSelectElement).value = "";
            }}><option value="">Choose…</option>${pool.map((e) => html`<option value=${e}>${friendlyName(this.states, e)}</option>`)}</select>${icon("down")}</div></div>`
          : nothing
      }
      <div class="usc-field"><div class="usc-label">What will happen</div><div class="usc-plan">${plan.map(
        (i) => {
          const sl = this.m.draft.slots[i];
          const on = choiceIsOn(this.m.choices[i] ?? null);
          const parts = [this.choiceShort(i)];
          for (const x of this.m.extras)
            parts.push(
              `${friendlyName(this.states, x.entity)} turns ${(x.mode === "follow" ? on : x.mode === "opposite" ? !on : x.mode === "on") ? "on" : "off"}`,
            );
          return html`<div class="ln"><b>${sl ? this.slotLabel(sl.time) : ""}</b><span>${parts.join(" · ")}</span></div>`;
        },
      )}</div></div>
      <div class="usc-help">The overlap rule is checked for every device here, not only the main one.</div>`;
  }

  private renderCustom() {
    const c = this.m.custom ?? { service: "", data: {} };
    const text = this.yamlText ?? stringifyYamlLite(c.data);
    const ck = parseYamlLite(text);
    const name = friendlyName(this.states, this.m.entity);
    const set = (service: string, data: Record<string, unknown>) =>
      this.edit((m) => regenerate({ ...m, custom: { service, data } }, this.states));
    return html`<div class="usc-banner warn">${icon("alert")}<span><b>For advanced use. </b>This replaces the buttons on the main page. Home Assistant does not check this data when you save, so a mistake only shows up when it runs.</span></div>
      <div class="usc-field"><label class="usc-label" for="svc">Service</label><input class="usc-input" id="svc" list="svcs" .value=${c.service} placeholder="domain.service" autocomplete="off" @input=${(e: Event) => set((e.target as HTMLInputElement).value.trim(), c.data)} /><datalist id="svcs">${COMMON_SERVICES.map((x) => html`<option value=${x}></option>`)}</datalist>
        ${this.m.custom && this.customBad ? html`<div class="usc-help err">Use the form domain.service, for example light.turn_on.</div>` : nothing}</div>
      <div class="usc-field"><div class="usc-label">Target</div><div class="usc-card2"><div class="hd">${icon(iconFor(this.states, this.m.entity, null), "s20")}<div class="grow"><div class="usc-lab">${name}</div><div class="sent">${this.m.entity} · change it on the main page</div></div></div></div></div>
      <div class="usc-field"><label class="usc-label" for="yaml">Data (one “name: value” per line)</label>
        <textarea class="usc-ta ${ck.ok ? "" : "err"}" id="yaml" spellcheck="false" placeholder="brightness_pct: 40" .value=${text}
          @input=${(e: Event) => {
            const v = (e.target as HTMLTextAreaElement).value;
            this.yamlText = v;
            const r = parseYamlLite(v);
            if (r.ok) set(c.service, r.data);
          }}></textarea>
        <div class="usc-help ${ck.ok ? "" : "err"}">${ck.message}</div></div>
      <div class="usc-help">Runs at every time in this schedule, with the same permissions as any automation.</div>
      <div><button class="usc-link" @click=${() => {
        this.yamlText = null;
        this.edit((m) => setEntity({ ...m, custom: null }, m.entity, this.states));
        this.sub = "";
      }}>${icon("trash", "s20")}Remove the custom action</button></div>`;
  }
}
customElements.define("universal-scheduler-editor", UscEditor);
