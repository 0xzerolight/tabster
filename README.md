<h1 align="center">
  <img src="static/icons/icon-192.png" height="76" align="absmiddle" alt=""> Tabster
</h1>

<p align="center">
<a href="https://github.com/0xzerolight/tabster/releases/latest"><img src="https://img.shields.io/github/v/release/0xzerolight/tabster.svg" alt="Latest release"></a>
<a href="https://github.com/0xzerolight/tabster/actions/workflows/ci.yml"><img src="https://github.com/0xzerolight/tabster/actions/workflows/ci.yml/badge.svg" alt="CI"></a>
<a href="https://github.com/0xzerolight/tabster/pkgs/container/tabster"><img src="https://img.shields.io/endpoint?url=https%3A%2F%2Fraw.githubusercontent.com%2F0xzerolight%2Ftabster%2Fbadges%2Fdownloads.json" alt="Docker pulls"></a>
<a href="https://www.gnu.org/licenses/agpl-3.0"><img src="https://img.shields.io/badge/License-AGPL_v3-blue.svg" alt="License: AGPL v3"></a>
<a href="https://github.com/0xzerolight/tabster/stargazers"><img src="https://img.shields.io/github/stars/0xzerolight/tabster?style=social" alt="GitHub stars"></a>
</p>

<p align="center">
Self-hosted guitar tab library, player, and editor.
</p>

<p align="center">
Please leave a ⭐ star if Tabster helped you - it helps others find it :).
</p>

# <p align="center">Demo</p>

![Tabster playing a tab](.github/screenshots/player.png)

### More screens

| ![Library](.github/screenshots/library.png) | ![Editor](.github/screenshots/editor.png) | ![Revisions](.github/screenshots/revisions.png) |
| :-----------------------------------------: | :---------------------------------------: | :---------------------------------------------: |
|                   Library                   |                  Editor                   |                    Revisions                    |

## Installation

### Requirements

- **Docker** with Compose. Images are built for `amd64` and `arm64`.

Put the compose file in a folder of its own and start it. It runs the latest release.

```bash
mkdir tabster && cd tabster
curl -O https://raw.githubusercontent.com/0xzerolight/tabster/main/compose.yml
docker compose up -d
```

Then open <http://localhost:3000>. The library lives in `./data`, beside the compose file.

<details>
<summary><strong>Opening it from other devices</strong></summary>

Tabster has no accounts and no sign-in: anyone who can reach it can edit and delete your library. That is why the compose file listens on this computer only (`127.0.0.1`).

- **Other devices on your network**: change the port line in `compose.yml` to `'3000:3000'`, then open `http://<this computer's address>:3000`. Playback works over plain `http://`; offline use, installing it as an app and the tuner's microphone need HTTPS or `localhost`.
- **Behind a reverse proxy**: give Tabster a host name of its own (a sub-path does not work), set `ORIGIN=https://tabs.example.com` in a `.env` file beside `compose.yml`, and raise the proxy's upload limit to 50 MB (nginx: `client_max_body_size 50m;`). If the proxy is reachable from the internet, put its own sign-in in front of Tabster.
- **Host names**: Tabster answers to IP addresses, `localhost`, one-word names (`nas`), names ending in `.local`, `.lan`, `.home.arpa`, `.internal` or `.test`, and the host name in `ORIGIN`. Any other name gets an error page, which keeps web pages using DNS rebinding away from your library.

</details>

<details>
<summary><strong>Configuration</strong></summary>

Every setting is optional. Put them in a `.env` file beside `compose.yml`; [.env.example](.env.example) lists them.

| Variable             | Default | What it does                                                                                                                           |
| -------------------- | ------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| `ORIGIN`             | none    | The address Tabster is opened at behind a reverse proxy, e.g. `https://tabs.example.com`.                                              |
| `TABSTER_IMPORT_DIR` | none    | A folder Library -> Add tabs -> Import a server folder copies tabs from. Mount it in `compose.yml` first (a commented line shows how). |
| `BODY_SIZE_LIMIT`    | `50M`   | The largest file you can upload, tab or audio (`200M`, `1G`). A reverse proxy's own limit must allow as much.                          |
| `PUID` / `PGID`      | `1000`  | The user and group Tabster runs as, which own `./data`.                                                                                |

</details>

<details>
<summary><strong>Updating and backups</strong></summary>

```bash
docker compose pull && docker compose up -d
```

The database updates itself when Tabster starts, after saving a copy of it as `data/tabster.before-migration-NNN.db` (only the latest is kept). To go back to the version you had: stop Tabster, delete `tabster.db`, `tabster.db-wal` and `tabster.db-shm`, rename the copy to `tabster.db`, and start the older version (its tag in `compose.yml`). Changes made since the update are not in the copy, and tabs, revisions and audio you deleted since then are listed again but do not open: their files are in `data/archive/`.

To back up, use Appearance -> Download backup: one `.tar` file with the database and every tab file and recording, made while Tabster runs. It leaves out `data/archive/` and the import folder. To restore, unpack it into an empty `data` folder (`tar xf tabster-backup-2026-12-24.tar -C data`) and start Tabster.

Tab files and audio you delete are moved to `data/archive/`; empty it by hand.

</details>

<details>
<summary><strong>Install from source</strong></summary>

Needs Node.js 22.17 or newer.

```bash
git clone https://github.com/0xzerolight/tabster.git
cd tabster
npm ci
npm run build
HOST=127.0.0.1 BODY_SIZE_LIMIT=50M node build
```

It listens on port 3000 (`PORT`) and keeps the library in `./data` (`TABSTER_DATA_DIR`). Without `HOST=127.0.0.1` it listens on every network address. For development, see [CONTRIBUTING.md](CONTRIBUTING.md).

</details>

## Screens

- **Library** - every tab, with search, sorting and filters by instrument, tuning, difficulty, favourites and learned. Upload files or a folder, drop them on the page, import a folder on the server, or start a blank tab.
- **My tabs** - favourites, playlists, history, learned tabs, and tabs created or edited in Tabster.
- **Player** - tab, sheet music or both, every track, a mixer and the practice tools below.
- **Editor** - edit guitar, bass and drum tracks in place: notes, durations, techniques, bars, time signatures, tempo, repeats and endings, section and chord names, lyrics and tracks. Drafts save as you go; saving makes a new revision.
- **Revisions** - every upload and save, compared bar by bar; restore, download or delete any of them.
- **Tuner** - by string, for the tab's own tuning, or chromatic, through the microphone.
- **Shared tab** - a read-only player for one tab, at a link you hand out (More -> Share).

## Other Features

- Practice tools: loop bars, speed 15-200% without changing pitch, a speed trainer that speeds a loop up by itself, jumps to sections, count-in, metronome, transpose up to an octave either way, and mute or solo any track.
- Play along with a recording - attach audio files or YouTube links to a tab and sync them to its bars.
- Recorded guitars, basses and drums with palm mutes, dead notes, harmonics, hammer-ons, strummed chords and an amp for electric guitars.
- Chord names detected above the tab, and a printable chords view with capo.
- Auto-switch - while the shown track rests, the view moves to another track of the same instrument family.
- Downloads as Guitar Pro, MIDI, WAV or MP3, and printing.
- The same keyboard shortcuts as Songsterr.
- Works offline once a tab has been opened, installs as an app, and has a phone layout with touch gestures.
- System, light or dark theme with a blue, green or rust highlight; the notation follows it.
- Favourites, playlists, history and settings are saved on the server, so every browser sees the same.

## Contributing

Contributions of any kind are welcome.
If you want to support the project, please share it with others who may benefit from it.

- New here? Start with [CONTRIBUTING.md](CONTRIBUTING.md).
- Architecture overview: [ARCHITECTURE.md](ARCHITECTURE.md).
- Code of Conduct: [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md).
- Security: [SECURITY.md](SECURITY.md).

Bug reports and feature requests -> [Issues](https://github.com/0xzerolight/tabster/issues).
General questions and discussion -> [Discussions](https://github.com/0xzerolight/tabster/discussions).

## License

GNU Affero General Public License v3.0 or later. See [LICENSE](LICENSE). The sounds keep their own licences, listed in [CREDITS.txt](static/sounds/CREDITS.txt).
