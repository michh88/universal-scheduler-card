import { buildActions, type Choice, isOffAction, parseActions } from "./actions";
import { capsOf, customStart, type DeviceCaps, domainOf, type HassState } from "./caps";
import { type Draft, type DraftSlot, draftFromSchedule, emptyDraft, newSlot } from "./draft";
import type { SlotTime } from "./time";
import type { Action, Condition, Schedule } from "./types";

/**
 * Everything the editor dialog edits: a Draft plus the simple choices behind each slot's actions.
 * The draft's slot actions are always derived from these (see `regenerate`), except in `raw` mode,
 * where a schedule built elsewhere keeps its actions exactly as stored.
 */
export type ExtraMode = "follow" | "opposite" | "on" | "off";

export interface ExtraDevice {
  entity: string;
  mode: ExtraMode;
}

export interface CustomAction {
  service: string;
  data: Record<string, unknown>;
}

export interface GuardConfig {
  label: string;
  entity: string;
  /** The state that lets a run go ahead (run only while the entity is in this state). */
  state: string;
}

export interface EditorModel {
  draft: Draft;
  /** Main device. */
  entity: string;
  /** Parallel to draft.slots. */
  choices: (Choice | null)[];
  extras: ExtraDevice[];
  custom: CustomAction | null;
  /** The stored actions are something the simple editor cannot show: they are kept untouched. */
  raw: boolean;
  /** Slots have different conditions: the conditions page is read-only. */
  condsMixed: boolean;
  /** Name as stored, to warn about renames. */
  origName: string;
}

export const ON_OFF_DOMAINS = ["light", "switch", "fan", "input_boolean"];

export const stateOf = (states: Record<string, HassState>, id: string): HassState =>
  states[id] ?? { entity_id: id, state: "unknown", attributes: {} };

/** Natural first choice for a device (what a new slot starts as). */
export function defaultChoice(
  caps: DeviceCaps,
  entity: string,
  previous?: Choice | null,
): Choice | null {
  switch (caps.kind) {
    case "switch":
      return { kind: "switch", on: previous?.kind === "switch" ? !previous.on : true };
    case "scene":
      return { kind: "scene" };
    case "light":
      return { kind: "light", on: previous?.kind === "light" ? !previous.on : true };
    case "cover":
      return {
        kind: "cover",
        command: previous?.kind === "cover" && previous.command === "open" ? "close" : "open",
      };
    case "climate": {
      if (previous?.kind === "climate" && previous.mode !== "off")
        return { kind: "climate", mode: "off" };
      const mode = caps.modes.includes("cool") ? "cool" : (caps.modes[0] ?? "off");
      if (mode === "off") return { kind: "climate", mode };
      const t = Math.max(caps.tempRange.min, Math.min(caps.tempRange.max, 22));
      return caps.targetTemp && mode !== "fan_only" && mode !== "dry"
        ? { kind: "climate", mode, temperature: t }
        : { kind: "climate", mode };
    }
    default:
      void entity;
      return null;
  }
}

/** True when the choice turns something on / sets it up (used for "follow" and "opposite" on extra devices). */
export function choiceIsOn(c: Choice | null): boolean {
  if (!c) return true;
  switch (c.kind) {
    case "switch":
    case "light":
      return c.on;
    case "scene":
      return true;
    case "cover":
      return c.command !== "close";
    case "climate":
      return c.mode !== "off";
  }
}

const extraOn = (mode: ExtraMode, primaryOn: boolean): boolean =>
  mode === "follow" ? primaryOn : mode === "opposite" ? !primaryOn : mode === "on";

function extraActions(
  states: Record<string, HassState>,
  x: ExtraDevice,
  primaryOn: boolean,
): Action[] {
  const on = extraOn(x.mode, primaryOn);
  const caps = capsOf(stateOf(states, x.entity));
  const choice: Choice =
    domainOf(x.entity) === "light" ? { kind: "light", on } : { kind: "switch", on };
  return buildActions(x.entity, caps, choice);
}

/** Write every slot's actions from the simple choices (no-op in raw mode). */
export function regenerate(m: EditorModel, states: Record<string, HassState>): EditorModel {
  if (m.raw) return m;
  const caps = capsOf(stateOf(states, m.entity));
  const slots = m.draft.slots.map((slot, i) => {
    if (m.custom) {
      const a: Action = { service: m.custom.service, entity_id: m.entity };
      if (Object.keys(m.custom.data).length > 0) a.service_data = m.custom.data;
      return { ...slot, actions: [a] };
    }
    const choice = m.choices[i] ?? null;
    const main = choice ? buildActions(m.entity, caps, choice) : [];
    const extras = m.extras.flatMap((x) => extraActions(states, x, choiceIsOn(choice)));
    return { ...slot, actions: [...main, ...extras] };
  });
  return { ...m, draft: { ...m.draft, slots } };
}

export function newModel(
  entity: string,
  states: Record<string, HassState>,
  time: SlotTime,
): EditorModel {
  const caps = capsOf(stateOf(states, entity));
  const custom = customStart(stateOf(states, entity));
  const choice = custom ? null : defaultChoice(caps, entity);
  const draft: Draft = { ...emptyDraft(), slots: [newSlot(time)] };
  return regenerate(
    {
      draft,
      entity,
      choices: [choice],
      extras: [],
      custom,
      raw: false,
      condsMixed: false,
      origName: "",
    },
    states,
  );
}

const sameJson = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** Read a stored schedule into the editor. Anything that cannot be shown faithfully sets `raw` or `custom`. */
export function modelFromSchedule(s: Schedule, _states: Record<string, HassState>): EditorModel {
  const draft = draftFromSchedule(s);
  const first = s.timeslots[0]?.actions.find((a) => a.entity_id)?.entity_id ?? "";
  const base: EditorModel = {
    draft,
    entity: first,
    choices: draft.slots.map(() => null),
    extras: [],
    custom: null,
    raw: false,
    condsMixed: !draft.slots.every((sl) => sameJson(sl.conditions, draft.slots[0]?.conditions)),
    origName: s.name ?? "",
  };
  if (!first) return { ...base, raw: true };
  const choices = draft.slots.map((sl) => parseActions(first, sl.actions));
  const others = (sl: DraftSlot) =>
    [...new Set(sl.actions.map((a) => a.entity_id).filter((e) => e && e !== first))] as string[];
  const otherSets = draft.slots.map(others);
  const sameExtras = otherSets.every((o) => sameJson(o, otherSets[0]));

  if (choices.every((c) => c !== null) && sameExtras) {
    const extras = tryExtras(first, draft.slots, otherSets[0] ?? [], choices as Choice[]);
    if (extras) return { ...base, choices, extras };
  }
  // One identical single action on the main device in every slot: show it as a custom action.
  const only = draft.slots.map((sl) => sl.actions);
  if (only.every((a) => a.length === 1 && sameJson(a[0], only[0]?.[0])) && only[0]?.[0]) {
    const a = only[0][0] as Action;
    return { ...base, custom: { service: a.service, data: { ...(a.service_data ?? {}) } } };
  }
  return { ...base, raw: true };
}

function tryExtras(
  primary: string,
  slots: DraftSlot[],
  entities: string[],
  choices: Choice[],
): ExtraDevice[] | null {
  const out: ExtraDevice[] = [];
  for (const entity of entities) {
    if (!ON_OFF_DOMAINS.includes(domainOf(entity))) return null;
    const ons: boolean[] = [];
    for (const sl of slots) {
      const mine = sl.actions.filter((a) => a.entity_id === entity);
      if (mine.length !== 1 || !mine[0]) return null;
      const a = mine[0];
      const plain = !a.service_data || Object.keys(a.service_data).length === 0;
      if (!plain || !(a.service.endsWith(".turn_on") || a.service.endsWith(".turn_off")))
        return null;
      ons.push(!isOffAction(a));
    }
    const prim = choices.map(choiceIsOn);
    const mode: ExtraMode = ons.every((o, i) => o === prim[i])
      ? "follow"
      : ons.every((o, i) => o !== prim[i])
        ? "opposite"
        : ons.every(Boolean)
          ? "on"
          : ons.every((o) => !o)
            ? "off"
            : (null as unknown as ExtraMode);
    if (!mode) return null;
    out.push({ entity, mode });
  }
  void primary;
  return out;
}

/** Change what one slot does. */
export function setChoice(
  m: EditorModel,
  i: number,
  c: Choice | null,
  states: Record<string, HassState>,
): EditorModel {
  const choices = [...m.choices];
  choices[i] = c;
  return regenerate({ ...m, choices }, states);
}

/** Switch the main device. Slots start again from sensible defaults for the new device. */
export function setEntity(
  m: EditorModel,
  entity: string,
  states: Record<string, HassState>,
): EditorModel {
  const caps = capsOf(stateOf(states, entity));
  const custom = customStart(stateOf(states, entity));
  let prev: Choice | null = null;
  const choices = m.draft.slots.map(() => {
    const c = custom ? null : defaultChoice(caps, entity, prev);
    prev = c;
    return c;
  });
  const extras = m.extras.filter((x) => x.entity !== entity);
  return regenerate({ ...m, entity, choices, extras, custom }, states);
}

export function addSlot(
  m: EditorModel,
  time: SlotTime,
  states: Record<string, HassState>,
): EditorModel {
  const caps = capsOf(stateOf(states, m.entity));
  const last = m.choices[m.choices.length - 1] ?? null;
  const like = m.draft.slots[0];
  const slot = newSlot(time, [], like);
  const draft = { ...m.draft, slots: [...m.draft.slots, slot] };
  const choice = m.custom ? null : defaultChoice(caps, m.entity, last);
  const next = { ...m, draft, choices: [...m.choices, choice] };
  if (m.raw && like) {
    // keep the selected pattern: copy the actions of the last slot
    const copy = m.draft.slots[m.draft.slots.length - 1];
    slot.actions = copy ? copy.actions.map((a) => ({ ...a })) : [];
    return next;
  }
  return regenerate(next, states);
}

export function removeSlot(
  m: EditorModel,
  i: number,
  states: Record<string, HassState>,
): EditorModel {
  if (m.draft.slots.length <= 1) return m;
  const slots = m.draft.slots.filter((_, j) => j !== i);
  const choices = m.choices.filter((_, j) => j !== i);
  return regenerate({ ...m, draft: { ...m.draft, slots }, choices }, states);
}

export function setSlotTime(m: EditorModel, i: number, time: SlotTime): EditorModel {
  const slots = m.draft.slots.map((s, j) => (j === i ? { ...s, time } : s));
  return { ...m, draft: { ...m.draft, slots } };
}

/* ---------- conditions and the optional skip rule ---------- */

const isGuard = (c: Condition, g: GuardConfig) =>
  c.entity_id === g.entity && String(c.value) === g.state && c.match_type === "is";

export function hasGuard(m: EditorModel, g: GuardConfig): boolean {
  return (
    m.draft.slots.length > 0 && m.draft.slots.every((s) => s.conditions.some((c) => isGuard(c, g)))
  );
}

export function setGuard(m: EditorModel, g: GuardConfig, on: boolean): EditorModel {
  const slots = m.draft.slots.map((s) => {
    const rest = s.conditions.filter((c) => !isGuard(c, g));
    return {
      ...s,
      conditions: on
        ? [...rest, { entity_id: g.entity, value: g.state, match_type: "is" as const }]
        : rest,
    };
  });
  return { ...m, draft: { ...m.draft, slots } };
}

/** The person's own conditions (without the skip-rule condition). */
export function ownConditions(m: EditorModel, guards: readonly GuardConfig[]): Condition[] {
  const first = m.draft.slots[0]?.conditions ?? [];
  return first.filter((c) => !guards.some((g) => isGuard(c, g)));
}

/** Same conditions on every slot; the skip-rule conditions are kept as they are. */
export function setOwnConditions(
  m: EditorModel,
  guards: readonly GuardConfig[],
  conds: Condition[],
  type: "and" | "or",
  track: boolean,
): EditorModel {
  if (m.condsMixed) return m;
  const slots = m.draft.slots.map((s) => {
    const kept = s.conditions.filter((c) => guards.some((g) => isGuard(c, g)));
    const all = [...conds, ...kept];
    return {
      ...s,
      conditions: all,
      conditionType: type,
      trackConditions: all.length > 0 ? track : false,
    };
  });
  return { ...m, draft: { ...m.draft, slots } };
}
