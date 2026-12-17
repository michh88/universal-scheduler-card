import { CONTROLLABLE } from "../core";
import { type CardConfig, DEFAULT_GUARD, normalizeConfig } from "./config";

/** The card settings form (Home Assistant's own form component) and its mapping to the card config. */

type Option = { value: string; label: string };
const sel = (options: Option[]) => ({ select: { mode: "dropdown", options } });
const SUPPORTED = CONTROLLABLE;

export interface FormData {
  title: string;
  scope: "all" | "some" | "one";
  entity: string;
  entities: string[];
  row_style: string;
  days: string;
  show_next_run: boolean;
  day_bar: boolean;
  overlap: string;
  read_only: boolean;
  advanced: string;
  editor_order: string;
  editor_actions: string;
  skip_on: boolean;
  skip_label: string;
  skip_entity: string;
}

export function toFormData(c: CardConfig): FormData {
  const g = c.guards[0];
  return {
    title: c.title ?? "",
    scope: c.entity ? "one" : c.entities && c.entities.length > 0 ? "some" : "all",
    entity: c.entity ?? "",
    entities: c.entities ?? [],
    row_style: c.row_style,
    days: c.days,
    show_next_run: c.show_next_run,
    day_bar: c.day_bar,
    overlap: c.overlap,
    read_only: c.read_only,
    advanced: c.advanced,
    editor_order: c.editor.order,
    editor_actions: c.editor.actions,
    skip_on: g !== undefined,
    skip_label: g?.label ?? DEFAULT_GUARD.label,
    skip_entity: g?.entity ?? DEFAULT_GUARD.entity,
  };
}

export function fromFormData(d: FormData, prev: CardConfig): CardConfig {
  if (d.skip_on && !d.skip_entity) throw new Error("Choose the entity the skip rule should check.");
  const next: Record<string, unknown> = {
    type: prev.type,
    ...(d.title.trim() ? { title: d.title.trim() } : {}),
    ...(d.scope === "one" && d.entity ? { entity: d.entity } : {}),
    ...(d.scope === "some" && d.entities.length > 0 ? { entities: d.entities } : {}),
    row_style: d.row_style,
    days: d.days,
    show_next_run: d.show_next_run,
    day_bar: d.day_bar,
    overlap: d.overlap,
    read_only: d.read_only,
    advanced: d.advanced,
    editor: { order: d.editor_order, actions: d.editor_actions },
    guards: d.skip_on
      ? [
          {
            label: d.skip_label || DEFAULT_GUARD.label,
            entity: d.skip_entity || DEFAULT_GUARD.entity,
            state: prev.guards[0]?.state ?? DEFAULT_GUARD.state,
          },
          ...prev.guards.slice(1),
        ]
      : prev.guards.slice(1),
  };
  return normalizeConfig(next);
}

export function schema(d: FormData) {
  const entityOnly = { entity: { domain: SUPPORTED } };
  return [
    { name: "title", selector: { text: {} } },
    {
      name: "scope",
      selector: sel([
        { value: "all", label: "All schedules" },
        { value: "some", label: "Some devices" },
        { value: "one", label: "One device" },
      ]),
    },
    ...(d.scope === "one" ? [{ name: "entity", required: true, selector: entityOnly }] : []),
    ...(d.scope === "some"
      ? [
          {
            name: "entities",
            required: true,
            selector: { entity: { domain: SUPPORTED, multiple: true } },
          },
        ]
      : []),
    {
      type: "expandable",
      name: "",
      title: "Look",
      iconPath: "",
      schema: [
        {
          name: "row_style",
          selector: sel([
            { value: "classic", label: "Classic" },
            { value: "one_line", label: "One line" },
            { value: "alarm", label: "Alarm" },
          ]),
        },
        {
          name: "days",
          selector: sel([
            { value: "smart", label: "Smart (words, circles for custom days)" },
            { value: "circles", label: "Circles" },
            { value: "text", label: "Text" },
          ]),
        },
        { name: "show_next_run", selector: { boolean: {} } },
        { name: "day_bar", selector: { boolean: {} } },
      ],
    },
    {
      type: "expandable",
      name: "",
      title: "Behaviour",
      schema: [
        {
          name: "overlap",
          selector: sel([
            { value: "block", label: "Block saving" },
            { value: "warn", label: "Warn only" },
          ]),
        },
        { name: "read_only", selector: { boolean: {} } },
        {
          name: "advanced",
          selector: sel([
            { value: "admin_only", label: "Admins only" },
            { value: "everyone", label: "Everyone" },
          ]),
        },
      ],
    },
    {
      type: "expandable",
      name: "",
      title: "New schedule dialog",
      schema: [
        {
          name: "editor_order",
          selector: sel([
            { value: "time_first", label: "Time first" },
            { value: "device_first", label: "Device first" },
          ]),
        },
        {
          name: "editor_actions",
          selector: sel([
            { value: "chips", label: "Chips" },
            { value: "list", label: "List" },
          ]),
        },
      ],
    },
    {
      type: "expandable",
      name: "",
      title: "Skip rule (optional)",
      schema: [
        { name: "skip_on", selector: { boolean: {} } },
        ...(d.skip_on
          ? [
              { name: "skip_label", selector: { text: {} } },
              { name: "skip_entity", selector: { entity: {} } },
            ]
          : []),
      ],
    },
  ];
}

export const LABELS: Record<string, string> = {
  title: "Title",
  scope: "This card shows",
  entity: "Device",
  entities: "Devices",
  row_style: "Row style",
  days: "Days on each row",
  show_next_run: "Show the next run",
  day_bar: "Show the day bar for schedules with several times",
  overlap: "Overlapping schedules",
  read_only: "View only (hide add, edit and delete)",
  advanced: "Advanced options (conditions, other devices, custom actions)",
  editor_order: "Order",
  editor_actions: "Action picker",
  skip_on: "Offer a skip rule in the dialog",
  skip_label: "Name of the skip rule",
  skip_entity: "Entity to check (a run is skipped while it is on)",
};

export const HELPERS: Record<string, string> = {
  scope: "Schedules live in Home Assistant, so the same one can appear on more than one card.",
  overlap:
    "Block stops saving when the same device is already scheduled at that time on a shared day.",
  advanced:
    "This only hides the controls on the card. Home Assistant itself does not stop anyone from creating schedules.",
  skip_on: "Adds one switch to the dialog. It is never switched on for you.",
};
