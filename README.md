# Universal Scheduler Card

[![CI](https://github.com/michh88/universal-scheduler-card/actions/workflows/ci.yml/badge.svg)](https://github.com/michh88/universal-scheduler-card/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
[![HACS: Custom](https://img.shields.io/badge/HACS-Custom-orange.svg)](https://hacs.xyz)

A Lovelace card for [Home Assistant](https://www.home-assistant.io) that makes schedules easy to create, read and
change. It is a friendly front end for the
[Scheduler component](https://github.com/nielsfaber/scheduler-component) by Niels Faber, which does all the
scheduling.

<p align="center">
  <img src="docs/images/list-light.png" alt="The schedule list" width="260">
  <img src="docs/images/editor-light.png" alt="The schedule editor" width="260">
  <img src="docs/images/device-search.png" alt="Searching for a device" width="260">
</p>
<p align="center">
  <img src="docs/images/list-dark.png" alt="The schedule list in a dark theme" width="260">
  <img src="docs/images/editor-dark.png" alt="The schedule editor in a dark theme" width="260">
</p>

<sub>Screenshots use made-up devices from the development page.</sub>

## What it is, and is not

- It is **only a card**. The Scheduler component runs every schedule; this card talks to it the way the
  Scheduler's own card does.
- It adds **no** helpers, automations, scripts, services or integrations, and it never edits files in your
  Home Assistant configuration.
- Schedules you make live in the Scheduler component. They are your data and stay there if you remove the card.

## Features

- **A readable list.** Each schedule shows what it does, when, on which days, and when it next runs. Three row
  styles (classic, one line, alarm), tabs by device type, and a switch to turn each schedule on or off.
- **Plain-language editor.** Choose a device, then what it should do. The choices adapt to what the device can
  actually do, read from its own attributes:
  - **Lights:** on, off, brightness, colour temperature, colour, transition.
  - **Climate:** mode, target temperature, fan mode.
  - **Covers:** open, close, position, tilt (with a caution for garage doors and gates).
  - **Switches, fans, input booleans, humidifiers, media players, sirens, remotes, water heaters,
    automations:** on and off.
  - **Scenes and scripts:** run.
  - **Locks, vacuums, lawn mowers, buttons, numbers, selects, valves:** start from a custom action.
- **Search every device.** The device picker searches by name, entity id or type across everything the card is
  allowed to schedule, not a short fixed list.
- **Several times in one schedule**, on any days of the week, or at sunrise and sunset (with an offset).
- **Run once.** Run once and delete the schedule afterwards, or keep it switched off.
- **Dates.** Limit a schedule to a date range. Outside the dates it stays in the list but does nothing.
- **Conditions.** Only run when something is true, and either skip the run or wait until it is.
- **Also control other devices** at the same times (same, opposite, always on, always off).
- **Overlap check.** Warns, or blocks saving, when the same device is already scheduled at the same time.
- **Skip rule (optional).** Offer one switch in the editor that skips runs while an entity of your choice is on
  (for example a holiday helper). It is never switched on for you.
- **Safe to use.** Edit, duplicate and delete with Undo; unsaved changes are protected; a read-only mode hides
  add, edit and delete.
- **Looks like Home Assistant.** Follows your theme, light or dark, and your 12 or 24 hour clock.
- **Custom action** (advanced, admins by default): any service call, as YAML or in a form.

## Requirements

- Home Assistant **2024.11** or newer (the Scheduler component's own minimum).
- The [Scheduler component](https://github.com/nielsfaber/scheduler-component) installed and set up
  (version 3.3.9 was used for testing).
- A current browser. The editor uses the browser's popover feature so it can sit above Home Assistant's
  dialogs (Chrome, Edge, Safari 17+, Firefox 125+).

## Installation

### HACS (custom repository)

1. In HACS, open the three-dot menu, then **Custom repositories**.
2. Add `https://github.com/michh88/universal-scheduler-card` with the type **Dashboard** (called *Lovelace* in
   older versions of HACS).
3. Find **Universal Scheduler Card** in HACS and download it.
4. Reload your browser (hard refresh).

HACS adds the resource for you.

### Manual

1. Download `universal-scheduler-card.js` from the [latest release](../../releases/latest).
2. Copy it to `/config/www/universal-scheduler-card/` on your Home Assistant.
3. Go to **Settings, Dashboards, three-dot menu, Resources** (turn on Advanced mode in your user profile if you
   do not see it) and add a resource:
   - URL: `/local/universal-scheduler-card/universal-scheduler-card.js`
   - Type: **JavaScript module**
4. Hard-refresh the browser.

When you update the file, change the URL to `.../universal-scheduler-card.js?v=2` (and `?v=3`, and so on) so the
browser fetches the new copy.

## Adding the card

Edit a dashboard, choose **Add card**, and search for **Universal Scheduler Card**. The settings form covers
every option below. You can also use YAML:

```yaml
type: custom:universal-scheduler-card
```

## Configuration

| Option | Default | What it does |
|---|---|---|
| `title` | none | A title above the list. |
| `entity` | none | Lock the card to **one device**. Only its schedules are shown and new ones are for it. |
| `entities` | none | Show only schedules for **these devices** (a list). Use either `entity` or `entities`. |
| `row_style` | `classic` | `classic`, `one_line` or `alarm`. |
| `days` | `smart` | How days are shown on each row: `smart` (words, circles for custom days), `circles` or `text`. |
| `show_next_run` | `true` | Show when each schedule next runs. |
| `day_bar` | `true` | Show the small day bar for schedules with several times. |
| `overlap` | `block` | `block` stops saving an overlapping schedule; `warn` only warns. |
| `read_only` | `false` | Hide add, edit and delete. |
| `advanced` | `admin_only` | Who sees conditions, other devices and custom actions: `admin_only` or `everyone`. |
| `editor.order` | `time_first` | Which comes first in the dialog: `time_first` or `device_first`. |
| `editor.actions` | `chips` | How actions are picked: `chips` or `list`. |
| `guards` | none | Optional skip rules (see below). |

`advanced: admin_only` only hides the controls on the card. Home Assistant itself does not stop anyone with
access from creating schedules, so do not rely on it as a security boundary.

### Skip rule

```yaml
type: custom:universal-scheduler-card
guards:
  - label: Skip while on holiday
    entity: input_boolean.holiday_mode
    state: "off"      # the schedule runs only while the entity is in this state
```

The editor then offers one switch, "Skip while on holiday". It is never turned on for you.

## Good to know

- **Renaming a schedule.** The Scheduler component (3.3.9) saves a rename but then drops the schedule's switch
  and keeps serving the old values until its storage is reloaded. The card calls `scheduler.reload_storage` for
  you after a rename. Home Assistant may keep the old entity id (it is based on the original name).
- **Run once** is stored the way the Scheduler component stores one-off schedules, so other tools that read the
  Scheduler (including its own card) show them correctly.
- **Language.** The card is in English only for now.
- **Your schedules are shared.** The same schedule can appear on more than one card or dashboard, because the
  list comes from the Scheduler component, not from the card.

## Troubleshooting

| What you see | Try |
|---|---|
| "Custom element doesn't exist: universal-scheduler-card" | The resource is missing or the URL is wrong. Check **Settings, Dashboards, Resources**, then hard-refresh. |
| The card shows an error about the Scheduler | The Scheduler component is not installed or not loaded. Install it first, then restart Home Assistant. |
| An old version still shows after an update | Change the resource URL's `?v=` number (manual install) and hard-refresh. |
| A new schedule has no switch after a rename | Call the `scheduler.reload_storage` action from Developer tools. The card normally does this itself. |
| Nothing happens when a schedule is due | Check the target device in the Scheduler component's own list. The card only creates and edits schedules; it does not run them. |

For anything else, please [open an issue](https://github.com/michh88/universal-scheduler-card/issues/new/choose).
Say which Home Assistant, Scheduler and browser versions you use, and remove any private names or addresses from
what you paste.

## Removing it

Remove the card from your dashboards, then uninstall it (HACS: **Remove**; manual: delete the resource and the
file). The card never created anything else in Home Assistant, so nothing else is left behind.

- Dashboards that still contain the card show an "unknown card" error until you remove it from them.
- Schedules you made with the card are ordinary Scheduler schedules and keep running. Delete them in the card
  **before** uninstalling, or use the Scheduler component's own tools afterwards.

## Development

```sh
npm install
npm test          # unit tests (core logic, mock backend, store, card, editor)
npm run lint
npm run build     # dist/universal-scheduler-card.js
npm run dev       # open /dev/index.html: the real card on a fake Home Assistant and fake Scheduler
```

The dev page and the tests use a mock Home Assistant and Scheduler. See [CONTRIBUTING.md](CONTRIBUTING.md) and
[docs/how-it-works.md](docs/how-it-works.md).

## Credits

- The [Scheduler component](https://github.com/nielsfaber/scheduler-component) and
  [Scheduler card](https://github.com/nielsfaber/scheduler-card) by Niels Faber (Apache-2.0) do the scheduling
  and set the data format this card uses. This project is independent and is not affiliated with or endorsed by
  Niels Faber or the Home Assistant project.
- Built with [Lit](https://lit.dev) and [Material Design Icons](https://pictogrammers.com/library/mdi/)
  (Apache-2.0).

## Licence

[MIT](LICENSE)
