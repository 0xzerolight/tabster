# Architecture

How Tabster is put together, for contributors. Start with [CONTRIBUTING.md](CONTRIBUTING.md) for setup and the test commands.

## Overview

```
browser                                      server (one Node process)
┌───────────────────────────────┐            ┌──────────────────────────────────┐
│ SvelteKit pages               │  HTTP/JSON │ SvelteKit routes                 │
│ alphaTab: draw, play, export  │ ◄────────► │  pages, /api/*, /s/* (shares)    │
│  └ worker: synth + effects    │            │ src/lib/server: library logic    │
│ service worker: offline copies│            │  ├ tabster.db  (SQLite)          │
└───────────────────────────────┘            │  ├ blobs/      (files by hash)   │
                                             │  └ archive/    (removed files)   │
                                             └──────────────────────────────────┘
```

One process, one database file and the files beside it, all under the data directory (`TABSTER_DATA_DIR`, `./data` by default). The server stores and serves files; reading, drawing, playing, editing and exporting tabs happen in the browser, through [alphaTab](https://www.alphatab.net/). The server runs alphaTab too, in a worker thread, but only to check and describe a file before storing it.

SvelteKit 3 has no `svelte.config.js`: its options live in the `sveltekit({...})` call in `vite.config.ts`, beside the alphaTab Vite plugin and Tabster's own plugin for the synthesizer worker.

## Repository layout

| Path                                 | What lives there                                                                           |
| ------------------------------------ | ------------------------------------------------------------------------------------------ |
| `src/routes/`                        | Pages (`+page.svelte`, `+page.server.ts`) and JSON endpoints (`+server.ts`, under `api/`). |
| `src/lib/server/`                    | Everything that touches the database or the disk. Never imported from browser code.        |
| `src/lib/player/`                    | The alphaTab wrapper and everything the player does: notation, cursor, sound, exports.     |
| `src/lib/editor/`                    | The tab editor: commands, caret, undo, drafts.                                             |
| `src/lib/components/`                | Svelte components.                                                                         |
| `src/lib/tuner/`, `src/lib/offline/` | The tuner; the service worker's rules and the offline notice.                              |
| `src/lib/*.ts`                       | Code shared by browser and server: types, music names, tunings, library URL parameters.    |
| `src/service-worker/`                | The service worker, with its own tsconfig.                                                 |
| `src/app.css`                        | Design tokens and base element styles.                                                     |
| `e2e/`                               | Browser tests and their alphaTex fixtures.                                                 |
| `scripts/sounds/`                    | The SoundFont build and the listening bench.                                               |
| `scripts/screenshots/`               | The README's screenshots.                                                                  |

Imports from `src/lib` use the `#lib/...` alias.

## Storage

A **tab** has **revisions**; a revision is one file, stored once under its content hash in `blobs/`. An upload is revision 1, each editor save or restore the next one. Revision numbers are never reused, and deleting a revision never deletes the last one.

| Thing                                                                            | Where                                            |
| -------------------------------------------------------------------------------- | ------------------------------------------------ |
| Tabs, revisions, metadata, marks (favourite, learned, difficulty)                | `server/tabs.ts`, `revisions.ts`, `marks.ts`     |
| One editor draft per tab (a GP7 file), with the editor session that wrote it     | `server/drafts.ts`                               |
| Audio attached to a tab: a file (a blob) or a YouTube link, with its sync points | `server/audio.ts`                                |
| When tabs were last opened, playlists, share links                               | `server/history.ts`, `playlists.ts`, `shares.ts` |
| Per-tab player state and the preferences (player, tuner, appearance, library)    | `server/player-state.ts`, JSON documents         |
| Files by hash                                                                    | `server/blobs.ts`                                |

- **Uploads are untrusted.** A file is stored only after alphaTab has parsed it; `server/score.ts` reads title, artist, tracks and tunings from the result. The parsing runs in one worker thread with a memory and a time limit (`server/score-thread.ts`), so a file built to exhaust either is refused and the server goes on. A write that needs something the thread has not worked out yet rolls back, waits for it and runs again (`server/file-facts.ts`), so every check happens inside the writing transaction. Names on disk are hashes, never the uploaded name.
- **Migrations** are numbered SQL files in `server/migrations/`, run by `server/db.ts` when the library opens: all pending ones in one transaction, after a copy of an existing database is written beside it (`tabster.before-migration-NNN.db`). A schema change is a new file. `db.ts` also gives SQLite the functions some migrations and the search call (`plain_text`, `nfc`, `name_tuning`, `respell_tuning`). What SQL cannot tell without the file, a migration leaves to the server: it lists the tabs in `tracks_to_read`, and `server/revisions.ts` `rereadTracks` reads their files again after the start.
- **Search** matches each word anywhere in title, artist or album, both sides reduced to plain letters (`server/tabs.ts`); there is no full-text index.
- **Backup.** `GET /api/backup` streams a `.tar` of a consistent copy of the database and every blob (`server/backup.ts`, `tar.ts`). At start, `server/leftovers.ts` removes half-written files; it never moves or deletes a stored file.
- **Archive.** Deleting a tab, a revision or an audio file copies every blob nothing refers to any more into `archive/<Artist - Title (tab N)>/`, inside the same transaction; a failed copy rolls the deletion back. Drafts are not archived. The owner empties the folder by hand.
- **Player state** is a JSON document per tab and per preference set, so a new remembered field needs no migration: add it with its default and validation rule in `player/state.ts`.

## Server

- **Endpoints** live under `src/routes/api/` and answer JSON; errors are `{ message }`. File endpoints send an ETag (the hash), and audio supports Range requests (`server/http.ts`).
- **Host and cross-site checks** (`hooks.server.ts`, `server/csrf.ts`) replace SvelteKit's own, which refused every form over plain `http`. A request whose `Host` is not an IP address, `localhost`, a one-label name, a `.local`/`.lan`/`.home.arpa`/`.internal`/`.test` name or `ORIGIN`'s host name gets a 403, so a page using DNS rebinding cannot reach the library.
- **Folder import** (`server/folder-import.ts`) copies tab files from `TABSTER_IMPORT_DIR` as one in-memory job that the browser polls.
- **Share links** (`/s/[token]`) open a read-only player for one tab and serve only its file and audio; they use no `/api/` endpoint.
- **Framing.** Every answer of the server code carries `Content-Security-Policy: frame-ancestors 'self'`, and the upload limit is `BODY_SIZE_LIMIT` (the Node adapter's 512 KB when it is not set), read once in `hooks.server.ts` and handed to the pages.
- **`/healthz`** answers when the server and its database do; the Docker image's health check calls it.

## Player

The player screen is `components/TabPlayerView.svelte`, mounted once per tab. `player/player.svelte.ts` (`TabPlayer`) owns alphaTab's `AlphaTabApi`, created in `onMount` and destroyed on the way out. Keep that instance in a plain field, never in `$state`: Svelte would wrap alphaTab's internals in a deep proxy.

- **Notation.** alphaTab draws staves, numbers and effects. Tabster draws the rest in `NotationOverlay.svelte` from alphaTab's layout (`player/overlay.ts`): rhythm under the tab (`rhythm.ts`), lyrics (`lyrics.ts`), detected chord names (`chord-labels.ts`). `beaming.ts` gives every bar the note groups of its own metre, and `empty-bars.ts` makes bars as wide as their words and chord names need. `labels.ts` rewrites alphaTab's effect texts, and `notation.ts` holds the view settings, restoring the file's own when exporting. Colours come from the theme (`paper.ts`). The pitch button is drawn over the notation by `TabPlayerView.svelte`, above the tuning letters, at the place `pitch-place.ts` works out from alphaTab's layout; `player.svelte.ts` `#leaveRoom` leaves room for it above the first line. It is never printed.
- **Cursor and loops.** `cursor.ts` replaces alphaTab's cursor (a bar tint and a beat marker); `loop.ts` turns selections into whole-bar loops; `scroll.ts` decides when the notation scrolls with the cursor (alphaTab's own scrolling is off); `touch.ts` adds long press and double tap on phones.
- **Keys.** `keys.ts` maps keys to actions, as Songsterr does. The page runs the actions.
- **Remembered state.** The shown track, speed, pitch, notation, mixer and loop are saved per tab, the rest as preferences (`persist.ts`, debounced; a change the server did not take waits and goes out with the next one, on Try again or when the connection is back). Every browser sees the same.
- **Audio sources.** A tab plays from the synthesizer, from audio inside a Guitar Pro file, or from an attached recording or YouTube video. Recordings run alphaTab in its external-media mode, driven by `media.ts` (`youtube-media.ts` loads the YouTube player on demand); `sync.ts` holds the sync points between bars and the recording, which the owner places in `SyncEditor.svelte`. `sync-save.ts` saves them, and refuses to overwrite points changed in another window. When another revision becomes current, `server/sync-remap.ts` moves each point to where its bar is in that file (bars aligned by what the tracks play, as `editor/compare.ts` fingerprints them).
- **Exports.** `export.ts` lists the downloads. Guitar Pro goes through `gp7.ts`. WAV and MP3 render the tab in a worker (`synth-export.worker.ts`), and MP3 is encoded in another (`mp3.worker.ts`, LAME compiled to WebAssembly). MIDI is alphaTab's own.
- **Chords and auto-switch.** `chords.ts` names the chord under each beat from every pitched track, and `chord-sheet.ts` builds the chords view. `autoswitch.ts` plans which track to show while the chosen one rests.

## Sound

Tabster's SoundFont (`static/sounds/`) is built from free sound banks by `scripts/sounds/build.ts`, following `scripts/sounds/tabster.json`. The palm mutes of the guitars and of the finger and pick basses are recordings of real ones, which `scripts/sounds/mutes.ts` prepares for the build. The same inputs always give the same bytes. It is written as one file every song loads (guitars, basses, the standard drum kit and what no pack holds), a small one of the metronome's and the count-in's clicks, which every song loads too, and packs, each holding some programs or another drum kit (`player/banks.ts` `KITS`). The build also writes `player/sound-set.ts`, which names the files, lists each program's takes and technique sounds, and must match them.

alphaTab is given no SoundFont of its own to load. `player/sound-files.ts` works out the files a song needs from the programs and kits its MIDI changes to, and `player/sound-loader.ts` hands them to the synthesizer in order (the first file replacing what it had, each pack added), for every synthesizer alphaTab makes; the player is ready once all of them are loaded. Exports fetch the same files.

Before playback, the MIDI alphaTab generates is rewritten (`api.midiLoad`) so that it sounds played rather than sequenced, the same way every time:

- `families.ts` names the kind of instrument each General MIDI program is; the three below and the effects follow it.
- `bends.ts` joins slides and ties into single notes and writes their pitch: slides fret by fret, bends in the time a hand takes, a whammy bar on every string of its track, and vibrato at a guitarist's rate, or around the note for a voice, a bow or a wind instrument.
- `moves.ts` holds what was measured of a fretting hand (how fast a slide crosses frets, what it takes of the string's sound, how a vibrato wavers) and packs into controllers of Tabster's own (`banks.ts` `CONTROLLERS`) what MIDI cannot say.
- `realism.ts` picks a sample bank for each note: plain, palm mute, dead note or harmonic, plus the take, from `banks.ts`. Hammer-ons, pull-offs, taps and a trill's later notes play the plain sound, marked for the synthesizer with the note their string sounded before. It lets palm mutes last as long as they are written, the acoustic and clean guitars ring until the next note on the same string, and notes under a sustain pedal until the pedal is lifted.
- A track may play a sound no file can name: its strings in pairs (a twelve-string guitar, a mandolin) or a ukulele, kept in the last banks (`banks.ts` `EXTRAS`). `realism.ts` `usualSound` tells one from the track's name or tuning, for playback, exports and share links; there is no choice by hand, and a `sounds` field in an older saved state is ignored.
- `program.ts` `openingProgram` gives the instrument a track starts with, which is not always the one its file names. The track selector, auto-switch, the Guitar Pro writer and the editor go by it. `banks.ts` `leaveDrumChannel`, called when a score is parsed, gives every melodic track channels of its own, never the drums'.
- `performance.ts` varies takes, strums a guitar's chords slightly late, strikes a keyboard's a few milliseconds apart and sets each note's strength; `drum-feel.ts` accents and varies the drums. All of it is seeded by track, string and position.

alphaTab's synthesizer runs in its own worker. `player/effects/hook.ts` patches it there (installed by a plugin in `vite.config.ts`, as are `player/count-in.ts`, which makes the count-in click at the right tempo and volume, and `player/clicks.ts`, which gives it and the metronome their sound and beat 1 its own): each track gets its own bus, with what `voicings.ts` gives its instrument: electric guitars go through an amp model (`amp.ts`), electric pianos and pads through a chorus (`chorus.ts`); `rotary.ts` is a rotating speaker for organs whose samples have none (those installed were recorded through one). The buses then share a room and a hall (`reverb.ts`) and a limiter (`limiter.ts`). Before a voice reaches its bus, `effects/slur.ts` joins a hammered or pulled note to its string's sound (as far into its sample, at the matching point of the wave, at the string's level), and `effects/strings.ts` moves a sounding note: what a slide takes of it, its scrape over the frets of a wound string, and vibrato, in seconds whatever the playback speed. The scrape is set beside the note's top end at the pitch it was struck at, and a slur in a run or on a dying string has its own lowest level (`slur.ts` `leastOn`). WAV and MP3 exports run the same chain.

## Editor

The editor edits the loaded score in place; `player.refresh()` then redraws from the first changed bar and reloads the sound.

- **Core** (`editor/`, no DOM): `editor.ts` holds the caret and the selection (`selection.ts`) and runs commands on them (`commands.ts`, `actions.ts`, keys in `keys.ts`). Undo keeps copies of the bars around a change (`snapshot.ts`); whole-score changes (bars, time signature, tempo, repeats, tracks) are steps with apply and revert (`structure.ts`, `tracks.ts`). `clipboard.ts` copies and pastes bars and selected beats.
- **Session** (`session.svelte.ts`): opens and closes the editor, autosaves the draft as you edit (`draft.ts`; the file is written in a worker, `draft-file.ts` and `draft.worker.ts`), and saves it as the next revision or discards it. Each session has a writer id: a draft another session wrote is not overwritten, the server answers 409 and the editor asks which version stays. Before it opens on a tab whose file holds what a GP7 save drops (`lost.ts`), it asks.
- **Sound while editing.** An edit redraws at once; the song's MIDI is made again when typing pauses or when something needs it (`player/postponed.ts`, `player.renewMidi()`). A note typed or clicked sounds by itself (`player.preview()`, its MIDI from `player/preview.ts`): the synthesizer plays it in place of the song and must not be told to seek meanwhile, so the song's MIDI counts as waiting until the note is over.
- **Drums** (`drums.ts`): the caret moves over the kit's pieces and a hit is added or removed; only the commands named in `ON_DRUMS` work on a drum track.
- **Limits:** the first staff and first voice of a track.

`editor/compare.ts` powers the revisions screen: it round-trips both revisions through GP7 and lines up their bars to find the changed ones.

## Offline and phones

- **Service worker** (`src/service-worker/index.ts`): caches the app, the pages and data the owner opened, the media, and the sounds across versions (each file once a tab needed it). Its rules are pure functions in `offline/strategy.ts`: the network is asked first and given four seconds where a copy exists; a page shown from a copy that turns out to be old loads itself again, unless the editor is open; a draft and the backup are never answered from a copy; a deletion through the app, or the server's own "not found", drops the matching offline copies. The worker sends the saves itself and then renews the stored copies they show in (`changedBy`), also when the window has closed; a window showing a copy asks for its page again as soon as any window hears the server. Service workers and the microphone need HTTPS or `localhost`; `offline/connection.svelte.ts` says so when they are missing.
- **Phone layout:** below 640 pixels wide or 500 high, the player and editor switch to a compact layout with a sheet for the other controls.

## Tuner

`tuner/pitch.ts` detects the pitch of microphone frames (YIN). `notes.ts` finds the nearest note or string and smooths the reading, `tone.ts` plays a string's note, and `settings.ts` holds the modes and tunings, saved as the tuner preferences. `needle.ts` is how the dial (`components/TunerDial.svelte`) moves: the needle's glide and the cents that keep still.

## Tests

Unit tests sit beside the code and run in Node with Vitest. Browser tests (`e2e/`) run Playwright against the production build with a throwaway data directory. Components expose their state as `data-*` attributes on `.player` and named regions and dialogs, so the tests can read them. The commands are in [CONTRIBUTING.md](CONTRIBUTING.md#tests).
