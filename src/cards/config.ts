import type { GuardConfig, Scope } from "../core";

export const CARD_TYPE = "universal-scheduler-card";

export interface CardConfig {
  type: string;
  /** One device: this card is locked to it. */
  entity?: string;
  /** Some devices: only schedules for these are shown. */
  entities?: string[];
  title?: string;
  row_style: "classic" | "one_line" | "alarm";
  days: "smart" | "circles" | "text";
  show_next_run: boolean;
  day_bar: boolean;
  overlap: "block" | "warn";
  read_only: boolean;
  advanced: "admin_only" | "everyone";
  editor: { order: "time_first" | "device_first"; actions: "chips" | "list" };
  /** Optional skip rules offered in the editor. Never switched on for the person. */
  guards: GuardConfig[];
}

/** The starting point for a skip rule. The entity is left empty on purpose: the person chooses what to check. */
export const DEFAULT_GUARD: GuardConfig = {
  label: "Skip rule",
  entity: "",
  state: "off",
};

const oneOf = <T extends string>(
  v: unknown,
  allowed: readonly T[],
  fallback: T,
  key: string,
): T => {
  if (v === undefined || v === null) return fallback;
  if (typeof v === "string" && (allowed as readonly string[]).includes(v)) return v as T;
  throw new Error(`"${key}" must be one of: ${allowed.join(", ")}.`);
};
const bool = (v: unknown, fallback: boolean, key: string): boolean => {
  if (v === undefined || v === null) return fallback;
  if (typeof v === "boolean") return v;
  throw new Error(`"${key}" must be true or false.`);
};

/** Validate the YAML a person (or the editor) wrote. Throws a plain sentence on a mistake. */
export function normalizeConfig(raw: unknown): CardConfig {
  if (!raw || typeof raw !== "object") throw new Error("The card configuration is missing.");
  const c = raw as Record<string, unknown>;
  if (c.entity !== undefined && typeof c.entity !== "string")
    throw new Error('"entity" must be one entity id, for example climate.living_room.');
  if (
    c.entities !== undefined &&
    (!Array.isArray(c.entities) || c.entities.some((e) => typeof e !== "string"))
  )
    throw new Error('"entities" must be a list of entity ids.');
  if (c.entity && c.entities)
    throw new Error('Use either "entity" (one device) or "entities" (some devices), not both.');
  if (c.title !== undefined && typeof c.title !== "string")
    throw new Error('"title" must be text.');
  const ed = (c.editor ?? {}) as Record<string, unknown>;
  if (typeof ed !== "object") throw new Error('"editor" must have "order" and "actions".');
  const guards: GuardConfig[] = [];
  if (c.guards !== undefined) {
    if (!Array.isArray(c.guards)) throw new Error('"guards" must be a list.');
    for (const g of c.guards as Record<string, unknown>[]) {
      if (!g || typeof g.entity !== "string" || typeof g.label !== "string")
        throw new Error('Each item in "guards" needs a "label" and an "entity".');
      guards.push({
        label: g.label,
        entity: g.entity,
        state: typeof g.state === "string" ? g.state : "off",
      });
    }
  }
  const cfg: CardConfig = {
    type: String(c.type ?? `custom:${CARD_TYPE}`),
    row_style: oneOf(c.row_style, ["classic", "one_line", "alarm"], "classic", "row_style"),
    days: oneOf(c.days, ["smart", "circles", "text"], "smart", "days"),
    show_next_run: bool(c.show_next_run, true, "show_next_run"),
    day_bar: bool(c.day_bar, true, "day_bar"),
    overlap: oneOf(c.overlap, ["block", "warn"], "block", "overlap"),
    read_only: bool(c.read_only, false, "read_only"),
    advanced: oneOf(c.advanced, ["admin_only", "everyone"], "admin_only", "advanced"),
    editor: {
      order: oneOf(ed.order, ["time_first", "device_first"], "time_first", "editor.order"),
      actions: oneOf(ed.actions, ["chips", "list"], "chips", "editor.actions"),
    },
    guards,
  };
  if (c.entity) cfg.entity = c.entity as string;
  if (c.entities && (c.entities as string[]).length > 0) cfg.entities = c.entities as string[];
  if (c.title) cfg.title = c.title as string;
  return cfg;
}

export function scopeOf(c: CardConfig): Scope {
  if (c.entity) return { kind: "devices", entities: [c.entity] };
  if (c.entities && c.entities.length > 0) return { kind: "devices", entities: c.entities };
  return { kind: "all" };
}
