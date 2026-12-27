# Contributing to Tabster

Thanks for helping out. Tabster is a solo-maintained, self-hosted guitar tab library, player and editor, and contributions of any size are welcome: bug reports, fixes, sound and notation polish, doc improvements.

## Before you start

- Bugs and feature requests: open an [Issue](https://github.com/0xzerolight/tabster/issues) using the appropriate template.
- General questions and chat: use [Discussions](https://github.com/0xzerolight/tabster/discussions).
- Security vulnerabilities: see [SECURITY.md](SECURITY.md). Do not open a public issue.
- Code of Conduct: see [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md).

## What Tabster is not

Requests and pull requests for these are out of scope:

- **Accounts.** Tabster is for one person: no sign-in and no per-user data.
- **AI features.** No transcription, no assistant, no stem separation.
- **A tab catalogue.** Tabs come from your own files and the editor; Tabster never fetches them from Songsterr, Ultimate Guitar or any other site.

## Development setup

```bash
git clone https://github.com/0xzerolight/tabster.git
cd tabster
npm install            # also runs `svelte-kit sync`
make dev               # http://localhost:5173, library in ./data
```

Tabster needs Node.js 22.17 or newer; CI and the Docker image use Node 26. It is SvelteKit 3 and Svelte 5 (TypeScript) on the Node adapter, [alphaTab](https://www.alphatab.net/) 1.9 for notation and playback, and SQLite through better-sqlite3. SvelteKit 3 and alphaTab 1.9 are newer than most examples online: read their current docs before using an API.

`./data` is your own library. Tests never touch it.

## Workflow

1. Fork the repo and create a branch from `main`.
2. Keep PRs focused: one feature or fix per PR.
3. Run `make ci` and get it green. See [Tests](#tests).
4. Add an entry under `## [Unreleased]` in [CHANGELOG.md](CHANGELOG.md).
5. Open the PR against `main`. The PR template will populate automatically.

## Code style

- **Prettier** formats everything (tabs, single quotes, 100 columns): `npm run format`. `make check` only checks.
- **ESLint** and **svelte-check** must pass; `make check` runs them, and type-checks the service worker.
- British spelling in UI text and code: `favourite`, `colour`, `behaviour`.
- The name is Tabster in prose, UI text and comments; lowercase only in identifiers.
- Imports from `src/lib` use the `#lib/...` alias. Every link uses `resolve()` from `$app/paths`.
- Every colour, radius and font comes from the variables in `src/app.css`. Check a screen in both the light and the dark theme.
- A schema change is a new numbered file in `src/lib/server/migrations/`; never edit a committed one.
- A new dependency needs a reason in its commit, and a licence compatible with AGPL-3.0-or-later. Prefer what alphaTab, SvelteKit, the browser and Node already provide.
- Conventional Commits are preferred (`feat:`, `fix:`, `docs:`, `test:`, `build:`, `ci:`, `chore:`).

## Tests

```bash
make ci                                  # the gate: check + test + e2e
make check                               # svelte-kit sync, prettier --check, eslint, svelte-check
make test                                # unit tests (Vitest)
make e2e                                 # production build, then the browser tests (Playwright)
npx vitest run src/lib/server            # one folder of unit tests
npx playwright test e2e/smoke.e2e.ts     # one browser test (run `npm run build` first)
```

- **Unit tests** sit beside the code as `*.test.ts` and run in Node. `src/lib/server/testing.ts` gives a temporary library and the fixture loaders.
- **Browser tests** are `e2e/*.e2e.ts`. They run against the production build (`node build` on port 4173), never the dev server: alphaTab's worker, audio worklet, font and SoundFont paths are what a build breaks. A feature that works only under `make dev` is not done.
- `make e2e` uses Chromium. GitHub's CI then runs the smoke tests and the tests with `@every-browser` in their title in Firefox and WebKit (Safari's engine).
- One server and one database (`.e2e-data/`, wiped at every start) serve every browser test, one test at a time. A test creates what it needs and does not depend on another's leftovers.
- **No copyrighted tabs in the repo.** Fixtures are short pieces written by hand from public-domain tunes, in alphaTex (`e2e/fixtures/`). Test audio is generated in code.
- Playback must also work over plain `http://` on a LAN address, where the browser offers no AudioWorklet. The browser tests reach the server as `tabster.test` for that.

## Sounds

Tabster plays tabs with its own SoundFont, built from free sound banks by the scripts in `scripts/sounds/`. It is split into files in `static/sounds/`: `tabster-<hash>.sf3` and `clicks-<hash>.sf3`, which every tab needs, and packs (`keys`, `orchestra`, `synths`, `jazz` and `brush`, each `<pack>-<hash>.sf3`), which the player loads only for a tab that uses their sounds. They are committed; rebuild them only when you change the recipe (`scripts/sounds/tabster.json`) or its sources (`sources.json`).

```bash
# Once, before the first build: the sources kept as folders on GitHub.
node scripts/sounds/run.js fetch vsco2 vcsl meatbass swirly virtuosity
node scripts/sounds/run.js build    # needs 7z, tar and ffmpeg; downloads the other sources
node scripts/sounds/run.js check    # measured facts about the built SoundFont
```

Both downloads go to `.sounds-cache/`. The build also writes `src/lib/player/sound-set.ts` and `static/sounds/CREDITS.txt`; never edit those by hand. A new source needs a licence that lets Tabster redistribute it, and a line in `CREDITS.txt` through `sources.json`. [ARCHITECTURE.md](ARCHITECTURE.md#sound) explains how the sounds are played.

## Screenshots

The README's pictures in `.github/screenshots/` come from `make screenshots`, which builds Tabster and shoots a library of public-domain pieces (`scripts/screenshots/`). Run it when a screen they show changes, and look at every picture before committing it.

## Changelog

Add an entry under `## [Unreleased]` in `CHANGELOG.md` using the [Keep a Changelog](https://keepachangelog.com/) sections (Added / Changed / Fixed / Removed). Say what changed for someone using Tabster, in the names its screens show.

## Architecture

How the pieces fit together is in [ARCHITECTURE.md](ARCHITECTURE.md). Worth a skim before any contribution larger than a one-file change.
