# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/), and this project adheres to [Semantic Versioning](https://semver.org/).

## [Unreleased]

### Added

- **The sustain pedal plays.** Notes of a track with pedal marks ring on while the pedal is down, to where it is lifted or their key is struck again.
- **Effects for the instruments beyond guitars.** Electric pianos, pads and synthesizer strings play through a chorus, and strings, choirs, pads and the church organ ring in a hall. A WAV or MP3 lasts until the hall has died away.
- **Recorded sounds for keyboards, orchestra and synthesizers.** A grand piano in four strengths, a Rhodes and an FM electric piano, a harpsichord, drawbar, percussive, rock and church organs, an accordion and a harmonica; glockenspiel, vibraphone, marimba and xylophone; a solo violin, a contrabass, string sections (bowed, tremolo and plucked) and a harp; trumpet, muted trumpet, trombone, tuba and French horn; tenor saxophone, oboe, bassoon, clarinet, piccolo, flute, recorder and ocarina; synthesizer basses, strings, leads and pads; a plucked upright bass. All from free libraries (CC0 or CC BY), credited in `/sounds/CREDITS.txt`.
- **Hand percussion.** The kit's clap, tambourine, cowbell, vibraslap, bongos, congas, agogo bells, cabasa, maracas, guiro, claves, woodblocks, triangles and shaker are recordings, each in up to three strengths.
- **Twelve-string guitar, mandolin and ukulele (Tracks).** A steel-string or clean electric guitar track can play with its strings in pairs, as a twelve-string guitar or a mandolin does, and a nylon guitar track as a ukulele. Tabster picks the sound from the track's name or tuning; the Tracks menu changes it for each track. The choice is remembered per tab and plays in WAV and MP3 downloads and on a share link.
- **Jazz and brush drum kits (Tracks).** A drum track can play a jazz kit or a kit played with brushes in place of the standard one. The Tracks menu has a Kit choice for each drum track, and a track whose name says jazz or brushes picks its kit by itself. The choice is remembered per tab and plays in WAV and MP3 downloads and on a share link; each kit is a 4 MB file, fetched and kept for offline use the first time a tab plays it.
- **Guitar harmonics as an instrument.** A track written for General MIDI's guitar harmonics plays the electric guitar's harmonics through the distortion amp.
- **Bass tunings drop C and B standard** for a four-string bass, in the new-tab and track dialogs.
- **The mixer and the loop are remembered per tab.** Each track's volume, mute and solo, the selected bars and whether they loop come back when the tab is opened again, with the cursor on the first selected bar.
- **Click volume (Mixer).** One slider for the metronome and the count-in, remembered for every tab.
- **The tempo beside the speed (Speed).** The speed panel shows the beats per minute the tab plays at, through tempo changes.
- **Keys for zoom and full screen, and a list of the player's keys (More -> Player keys, or `?`).** `+` and `-` step the zoom; `F` puts the player over the whole screen, as does View -> Full screen.
- **The screen stays on while a tab plays,** on HTTPS or localhost, where browsers offer it.
- **A playlist plays through.** When a song opened from a playlist ends, the next one opens and starts.
- **Links to a bar.** `/tab/<id>?bar=12` opens the tab at bar 12.
- **An artist's tabs, and sorting by last opened and by difficulty (Library).** An artist's name in the table narrows the library to that artist; the Difficulty column and a new Opened column sort the table.
- **The chords view follows the song and remembers its capo (View -> Chords view).** The playing bar stays in view until the sheet is scrolled by hand; the capo is kept per tab.

### Changed

- **Keyboards are played by hands.** The keys of a piano chord land a few milliseconds apart (never early), and every note of an instrument that answers to touch is a little harder or softer than the last, the first of a bar the hardest; an organ's stay even. The same on every play.
- **Vibrato fits the instrument.** A voice, bowed strings, brass and winds shake around the note and less far than a guitar string, which still only bends up.
- **Dynamics show with sheet music.** In Sheet and Both, and for instruments that have no tablature, the file's dynamics (p, mf, ff) are drawn; the tab view stays without them.
- **Scrolling by hand pauses the follow-scroll.** While a tab plays, the notation stays where it was scrolled to until Play is pressed again or the cursor is moved.

- **Smoother bends, slides and whammy bar dives.** Pitch moves in steps too small to hear instead of sixths of a semitone, a bend arrives on its note with a rounded corner, and a slide on a long note holds the note, then glides as fast as a hand does.
- **Vibrato like a guitarist's.** It starts a moment into the note, carries on through tied notes without starting again, and differs a little from note to note; the same on every play.
- **Hammer-ons and pull-offs follow their string.** They come in at the level the string has faded to since the note before, a pull-off a little softer, instead of at one level whatever came before.
- **Cleaner high notes through distortion.** The distortion sound's valves work at four times the sample rate, which removes the rough, off-pitch edge under notes high on the neck.
- **Sounds in a smaller first download, with packs for the other instruments.** Guitars, basses and drums load for every tab (31 MB, was 37 MB); the sounds of other instruments come in three packs (keyboards 16 MB, orchestra 18 MB, synthesizers 9 MB), each fetched and kept for offline use the first time a tab plays one of its instruments. A tab with several electric guitars needs a third less memory.
- **Electric guitars through a measured guitar cabinet.** The clean, overdriven and distorted sounds play through the response of a real speaker and microphone (a Celestion Vintage 30 by a Shure SM57, as Jester's Brutal Pack measured them, CC0): fuller mids, tighter lows and far less hiss on top of distortion.

The timings and levels of these are measured on the guitar recordings of the EG-IPT dataset (CC BY 4.0).

### Fixed

- **Play went silent after the cursor left the selected bars.** With bars selected, Left or Up at their first beat (or Right or Down at their last) put the cursor outside them; the next Play sounded the bars once, or not at all, and then ran on in silence without looping. The cursor now stays among the selected bars, and a link to a bar outside them (`?bar=`) drops the selection.
- **With `ORIGIN` set, uploads, deletes and marks were refused from the LAN address.** A page opened by the server's IP address or `localhost` got 403 for them, because Tabster compared the page's address with `ORIGIN` alone; it now also accepts the address the page was opened by.
- **Sync points drifted after bars were inserted or deleted.** When a draft is saved as a revision, or a revision is restored or deleted, each sync point of the tab's audio follows its bar into the new current revision; a point on a deleted bar goes.
- **The rhythm row missed triplets without a beam and the dots of dotted rests.** Triplets of quarter and half notes get their 3, a triplet with a rest in it one 3 instead of two, and a dotted rest its dot.
- **A failed save of the player's settings was silent, and the change was lost.** The player says so with a Try again button, and sends the change again with the next one and when the connection is back.
- **A track whose file names a sound bank was silent.** Some Guitar Pro files pick a variation of an instrument (a 12-string guitar, a mandolin) by its bank, which Tabster's sounds do not have: the track now plays its instrument.

## [1.0.0] - 2026-12-18

First public release. Tabster keeps a library of the owner's own tab files on their server and plays, edits and exports them in any browser, with the practice tools of an online tab player and no accounts. It ships as a Docker image for amd64 and arm64.

### Added

- **Tab library (Library).** Search by title, artist or album; sort by title, artist or date added; filter by instrument, tuning, difficulty, favourites and learned.
- **Imports of Guitar Pro, MusicXML, Capella and alphaTex files (Library -> Add tabs).** Upload files or a whole folder (picked or dropped), or import a folder on the server set by `TABSTER_IMPORT_DIR`. Every file is parsed before it is stored, and a file already in the library is reported as a duplicate.
- **Player with tab, sheet music or both, every track and a mixer.** Page or horizontal layout and zoom; the shown track, speed, pitch and notation are remembered per tab.
- **Practice tools.** Bar loops (drag across bars, long press on a phone, or Shift+arrows), speed from 25% to 200% at the same pitch, count-in, metronome, transposing up to an octave either way, and mute and solo per track.
- **Play-along with recordings and YouTube videos (Audio source -> Attach or manage audio).** Attach audio files or YouTube links to a tab and place sync points between bars and the recording (Sync). A Guitar Pro file's own audio plays until another source is chosen.
- **Recorded guitar, bass and drum sounds.** Tabster's own SoundFont, built from free sound banks: several takes per note, palm mutes, dead notes, harmonics, unpicked hammer-ons and pull-offs, strummed chords, an amp for electric guitars and a shared room. The same tab sounds the same on every play.
- **Detected chord names and a printable chords view (View).** Names are suggested from every pitched track and never saved into the file; the chords view follows a capo.
- **Auto-switch to a playing track of the same instrument family (Tracks).** While the shown track rests, the view moves to one that plays, and back.
- **Drum legend (Legend, or Alt+L).** The pieces the drum track plays, with their notation.
- **Keyboard shortcuts for the player and the editor.** The player's follow Songsterr's; the editor lists its own (Editor keys).
- **Tab editor (Edit, or E).** Notes, durations, techniques, bars, time signatures, tempo, repeats and tracks; drafts save as you go. Undo and redo, copy and paste of bars, and a fret pad on phones. Saving makes the next revision; drums cannot be edited yet.
- **Blank tabs (Library -> Add tabs -> New blank tab).** Four empty bars on one track, opened in the editor.
- **Revisions (More -> Revisions).** Compare bar by bar, restore, download or delete. Every upload, save and restore is a revision; the last one cannot be deleted.
- **Downloads as Guitar Pro, MIDI, WAV and MP3 (More -> Download).** WAV and MP3 are rendered with Tabster's sounds in the browser.
- **Printing of the notation or the chords view (More -> Print).** Always on light paper.
- **Favourites, learned marks, difficulty, history and playlists (My tabs).** Playlists can be reordered, and a tab opened from one steps to the previous or next. Saved on the server, so every browser sees the same.
- **Read-only share links (More -> Share).** A player for one tab and its audio, without the rest of the library; the link can be revoked.
- **Tuner with string and chromatic modes (Tuner).** Opens on the shown track's tuning from the player; needs the microphone, so HTTPS or localhost.
- **Offline use and installing as an app over HTTPS or on localhost.** Tabs opened once play without a connection. Over plain `http://` the header says why both are missing.
- **Phone layout with touch gestures.** Long press selects bars, double tap plays; the other controls move to a sheet.
- **System, light and dark themes with a blue, green or rust highlight (Appearance).** The notation follows the theme.
- **Deleted tab files and audio kept in `data/archive/`.** Named after the tab; empty the folder by hand.
- **Docker image for amd64 and arm64 (`ghcr.io/0xzerolight/tabster`).** Runs as `PUID`/`PGID` and fixes the data folder's owner at start. No sign-in, so the compose file listens on `127.0.0.1` only; host names a DNS-rebinding page could use are refused.

[Unreleased]: https://github.com/0xzerolight/tabster/compare/v1.0.0...HEAD
[1.0.0]: https://github.com/0xzerolight/tabster/releases/tag/v1.0.0
