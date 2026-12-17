# Changelog

All notable changes to this project are listed here. The project follows [Semantic Versioning](https://semver.org).

## 0.1.8

- The card now takes its background, border and blur from Home Assistant's own card, so themes with see-through (glass) cards apply. Dialogs and menus use the theme's dialog colour.

## 0.1.7

- The device field in the schedule editor is now a search over every device the card is allowed to schedule
  (name, entity id or type), not a short fixed list.
- More device types: media players, sirens, remotes, water heaters, automations and humidifiers get on and off;
  locks, vacuums, lawn mowers, buttons, numbers, selects and valves start from a custom action.
- Card settings: "This card shows" now lets you pick "Some devices" or "One device" before choosing a device.
- Card settings: a skip rule needs an entity you choose. There is no built-in default entity.

## 0.1.6

- In the card settings preview the editor opens inside the preview.
- GitHub Actions updated to run on Node 24.

## 0.1.5

- The editor, menus and confirmations are shown above Home Assistant dialogs.
- Undo after deleting a schedule that was switched off keeps it switched off.

## 0.1.4

- Editing an unnamed schedule no longer changes its name (which made its switch disappear).
- Switching a schedule on or off re-checks the result and recovers if Home Assistant does not announce it.

## 0.1.0 to 0.1.3

First working versions: list, editor, run once, dates, conditions, other devices, custom action, overlap check,
Undo, settings form.
