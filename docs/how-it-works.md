# How the card works

Notes for contributors and curious users. The card is a front end only: the
[Scheduler component](https://github.com/nielsfaber/scheduler-component) (Apache-2.0) stores and runs every
schedule.

## Layers

```
src/core/    pure logic, no browser or Home Assistant: drafts, days, times, overlap, device capabilities,
             the editor's model and the payload sent to the Scheduler
src/api/     talks to Home Assistant: the Scheduler API wrapper and a shared store (one per connection)
src/ui/      the dialog, time wheel, menus and styles (Lit web components, one shared stylesheet)
src/cards/   the Lovelace card and its settings editor
src/mock/    a mock Home Assistant and Scheduler used by the tests and the dev page
```

Dependencies only point downward. `core` has the most tests.

## What the card talks to

| Purpose | Call |
|---|---|
| List schedules, and live updates | WebSocket `scheduler` (subscription) and `scheduler/item` |
| Create, edit, remove | `POST /api/scheduler/add`, `/edit`, `/remove` through `hass.callApi` |
| Turn a schedule on or off | `switch.turn_on` / `switch.turn_off` on the schedule's own switch entity |
| Work around the rename quirk | the `scheduler.reload_storage` action |

Nothing else is called. The card never writes to Home Assistant's storage or configuration.

## How schedules are stored

The Scheduler component's data model is reused as is, so schedules made in this card look right in the
Scheduler's own card and the other way round.

| In the card | Stored by the Scheduler |
|---|---|
| Weekly, on chosen days | `repeat_type: repeat` with weekday tokens |
| Run once, no days | `single` with `daily` and no dates |
| Run once on a date | `single`, start and end both set to that date |
| Run once on certain weekdays | `single` with those weekdays, start the earliest date, end the latest |
| Run once, keep switched off | `pause` (the schedule stays, switched off, after it has run) |
| Date limit | `start_date` and `end_date` |
| Sunrise or sunset | `sunrise+00:30:00` style times |
| Conditions | `conditions` with `match_type`, plus `condition_type` for skip or wait |
| Several devices | several actions per time |

A new schedule's name is optional. The Scheduler then shows it as an automatic name and the card builds a
readable summary from what it does.

## Quirks worth knowing

- **Renames.** After an edit that changes the name, Scheduler 3.3.9 stores the new values but removes the
  schedule's entity and serves the old values from its list until `scheduler.reload_storage` runs. An unnamed
  schedule counts as renamed if an empty name is sent, so the card only sends a name that really changed, and
  calls `scheduler.reload_storage` after a real rename.
- **Switching off through the entity** updates the stored `enabled` value but Home Assistant may not announce
  it, so the card re-reads the schedule instead of waiting for an event. If the value still has not changed
  it reloads the Scheduler's storage and tries once more.
- **Disabled entities.** `scheduler/item` returns nothing for a schedule whose entity is disabled in the entity
  registry.

## Browser notes

- Home Assistant dialogs are in the browser's top layer. The editor, menus and confirmations use the Popover
  API (`popover="manual"`) inside the card's own shadow root so they appear above those dialogs and stay
  clickable inside them.
- Safari and Firefox on macOS do not blur a text field when a button is clicked, so a typed time is committed
  when the person saves, adds a time or switches page.
- Home Assistant has single-key shortcuts that can catch typing that starts in a shadow root, so the editor
  stops key events except Escape.
- The card settings preview in Home Assistant shows the editor inline in the preview, because a fixed-position
  dialog would appear behind the settings panel.

## Testing

`npm test` runs Vitest with happy-dom against the mock Home Assistant (`src/mock/mock-hass.ts`). The mock
reproduces the quirks above so they stay covered. `npm run dev` serves a page that mounts the real card on the
mock, with light and dark themes and a few card configurations.

The mock is a reading of how the Scheduler behaves, not a copy. If you find a difference on a real system,
please open an issue.
