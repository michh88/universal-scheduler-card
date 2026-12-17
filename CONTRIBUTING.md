# Contributing

Thanks for helping. Bug reports, ideas and pull requests are all welcome.

## Reporting a problem

Open an [issue](https://github.com/michh88/universal-scheduler-card/issues/new/choose) and include:

- Home Assistant, Scheduler component and card versions, and your browser.
- What you did, what you expected, what happened.
- A screenshot or the browser console output if there is an error.

Please remove private details (names, addresses, tokens, entity ids you would rather not share) from anything
you paste. **Never post an access token.**

## Working on the code

```sh
npm install
npm run dev        # the real card on a mock Home Assistant: /dev/index.html
npm test           # unit tests
npm run lint       # Biome (format and lint)
npm run typecheck
npm run build      # dist/universal-scheduler-card.js (limit 200 KB)
```

Before opening a pull request, run `npm run lint`, `npm run typecheck`, `npm test` and `npm run build`. CI runs
the same.

Guidelines:

- Keep the card a **front end only**. It must not add helpers, automations or services, and it must only talk
  to Home Assistant through the Scheduler component's API.
- Put logic in `src/core` (pure, tested) and keep `src/ui` and `src/cards` thin. See
  [docs/how-it-works.md](docs/how-it-works.md).
- Add a test for a bug fix or a new behaviour. The mock in `src/mock/mock-hass.ts` can reproduce how the
  Scheduler behaves.
- Plain, friendly wording in the interface. No jargon where a normal word works.
- Do not commit real entity names, addresses, tokens or screenshots of a real home. Use made-up data.

## Licence

By contributing you agree that your work is released under the [MIT licence](LICENSE).
