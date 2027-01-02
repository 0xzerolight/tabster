# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/), and this project adheres to [Semantic Versioning](https://semver.org/).

## [Unreleased]

### Added

- **Select notes in the editor.** Shift+click, or Shift with the left and right arrow keys, selects the beats from the caret on, over bar lines too, and Ctrl+A the whole track. Every duration, technique and Delete then works on everything selected, and one Undo takes it back. Escape or a plain click ends the selection.
- **Copy, cut and paste selected notes.** With notes selected, Ctrl+C and Ctrl+X take only those, and cut leaves rests in their place. Ctrl+V puts them in at the caret, or over whatever is selected then. Without a selection they work on bars, as before.
- **More keys in the editor.** Home and End go to the first and last beat of the bar, Ctrl+← and Ctrl+→ to the bar before and after, Ctrl+Home and Ctrl+End to the start and end of the song; with Shift they select on the way. Shift+↑ and Shift+↓ move the note, or everything selected, one fret up or down, and Ctrl+↑ and Ctrl+↓ put it on the next string at the same pitch.
- **Hear notes as you type.** A fret or a drum hit put in with the keys sounds at once in the editor, and so does a note you click, with the track's own sound, volume and mute. Nothing sounds over a song that is playing.

### Changed

- **Let ring and palm mute go on the whole chord.** They no longer have to be set on each string.
- **X on an empty string writes a dead note.** It no longer needs a fret there first.
- **Delete on a rest removes the beat.** A held key deletes one thing only.
- **0 takes an open string off again.** Pressed on an open string in the editor, it removes the note it put there.
- **The library remembers its filters.** It opens with the instrument, tuning, difficulty, learned and favourites filters you last chose, in every browser, until you change or clear them.
- **The tuner is a dial.** A needle swings left for flat and right for sharp around the note's name, glides instead of jumping, and turns green with the note when the string is in tune. The last reading stays for a moment, dimmed, after the sound has gone, and the cents no longer flicker between two numbers. The strings, the Start button and the settings sit in one card with it.
- **A learned tab's tick stands out.** It is a filled circle in the highlight colour, as a favourite's star is filled.
- **A button for every step of the speed slider.** 15% to 200%, in three rows: 58%, 67%, 83%, 92% and the rest are now one click away, as 50% and 75% were.

### Fixed

- **The cursor stays on its note after an edit during playback.** It could end up a hundredth of a second past it.
- **Back online, a tab shows its latest version sooner.** The page could show its old copy for up to 15 seconds after a change you made had already been saved.

## [1.3.0] - 2026-12-27

The player gets Solo and Mute buttons for the track shown, a wood block for its clicks, room at the sides of the tab and a speed slider with Songsterr's old steps. My tabs is down to favourites, learned tabs and playlists, which now open in place.

### Added

- **Solo and Mute buttons in the player.** They stand beside Speed at the bottom and act on the track shown, as Alt+M and M do; on a phone they are in the player controls. The Mixer still has every track's.

### Changed

- **The metronome and the count-in click with a real wood block.** A recording takes the place of a drum machine's blip, and beat 1 of each bar is higher and a little stronger. Click volume works as before.
- **Room at the sides of the tab.** The notation no longer fills the window from edge to edge: it keeps about the margins Songsterr does, less on a narrow window and none extra on a phone.
- **Playlists open in place in My tabs.** A click on a playlist shows its tabs under its name, with everything its own page had; that page is gone, and its old address no longer works.
- **The speed slider moves in Songsterr's old steps.** 50, 58, 67, 75, 83, 92, 100% and so on, then by 25% above full speed, by dragging or with the arrow keys. The 1% buttons and the tempo still set any speed.

### Removed

- **History in My tabs.** The library still shows when a tab was last opened and sorts by it.
- **Created or edited here in My tabs.** Those tabs are in the library with the rest.

### Fixed

- **Switching tracks clears Solo on the others.** Solo on the new track now plays that track alone, not the one soloed before as well.

## [1.2.0] - 2026-12-26

Palm mutes, slurs, slides, bends and vibrato sound like a hand on the strings: the palm mutes are recordings, and the rest is timed and levelled after measured playing. The track selector moves to the bottom of the player and names each track's instrument; the Sound choice and the library search leave the player. A second full audit of the app is behind most of the fixes.

### Added

- **A finger is heard on the strings.** Sliding along the thick, wound strings of a steel or electric guitar makes the faint scrape a real finger makes.

### Changed

- **Palm mutes are recordings of real ones.** Guitars, the muted guitar and the finger and pick basses play notes a player really muted with the hand, in place of an ordinary note cut short. They ring as long as a real palm mute does, and a repeated one is not the same recording twice. A nylon guitar plays a steel guitar's mutes in its own tone. The sound file every song loads is 6 MB larger.
- **Hammer-ons, pull-offs, taps and trills flow.** The string's sound goes on into the new note, at its own loudness, instead of being struck again.
- **Slides cross the frets one by one,** as on a real neck, and the note fades a little on the way.
- **Bends and vibrato move at a hand's pace.** A bend takes the time a finger needs, and vibrato keeps its natural speed when you slow the song down.
- **The whammy bar moves every ringing string,** not only the note it is written on.
- **The track selector is at the bottom of the player.** It stands beside the play button and the time, and its list opens upwards; on a phone too.
- **Tracks show their instrument.** The track button and its list say what plays, such as Overdriven Guitar, in place of the tuning; a capo still shows after it. On a phone the button has only the track's name.
- **Pitch shift is a small button over the tuning letters.** It stands at the start of the first line, scrolls with the notation and shows the shift when there is one, such as +2.
- **Tab, Sheet and Both are in the View menu.** They are its first row; Shift+N still steps through them.

### Removed

- **The Sound and Kit choices in the Tracks menu.** Every track plays as written. A track named or tuned as a twelve-string guitar, a mandolin or a ukulele, and a drum track named jazz or brushes, still gets that sound by itself. Choices made before are ignored.
- **Library search in the player.** The search button and the `/` key are gone from the player; the library keeps its own search.

### Fixed

- **Fast palm mutes on a distorted guitar ran together.** The distortion is turned down, so each hit dies away before the next. Long single notes fade a little sooner.
- **The Horizontal layout opens at the very start.** It used to open slightly scrolled to the right, which cut off the tuning letters.
- **Pausing in a repeat jumped back to its first time through.** A pause while bars played for the second time put the cursor, and a recording, back to the first time, and Play went through the repeat again; now the song stops and goes on where it is.
- **The count-in was often silent.** Played as soon as a tab was ready, as the next song of a playlist, or with Click volume moved meanwhile, it waited a bar without a click; now it always clicks, at the volume set.
- **The right arrow key never got past a repeat.** It went round the repeated bars for ever; Left and Right now follow the song as it plays, the second time through and on.
- **The count-in clicked at the wrong tempo before a tempo change.** Starting on the bar where the tempo changes, it counted at the tempo before it; now at the tempo the bar is played at.
- **Some tracks of a MIDI download played as another track's instrument.** In songs with many tracks the vocals could sound as a guitar or a bass; each track now has its own channel in the file.
- **A loop of selected bars came round too early.** The first beat came sooner on every pass, more so at slow speeds; the loop now keeps time.
- **A deleted track that came back had lost its mixer settings.** After Undo or Discard draft its volume was at 100 and its mute off, for good; now it is mixed as it was.
- **Turning Count-in off while it clicked did not stop it.** The song still waited for the rest of the bar, in silence; now it starts at once.
- **A double-click while the sounds loaded did not play.** It only moved the cursor; now the tab plays from there once the sounds are ready.
- **The notation jumped at every new line, even when that line and the next were already on screen.** It scrolls only when one of the two is out of view, so you can read ahead.
- **Play, Backspace, the arrow keys and the end of a song could leave the cursor off the screen.** The notation goes to it, and a tab opened at a bar or with bars to loop shows them.
- **A playlist dropped out of full screen each time the next song started.** It stays full screen until you leave it.
- **Holding Space a moment too long also pressed the button clicked last,** switching off Loop or the metronome as the song started. It only plays now.
- **After Shift+Space scrolled up, the notation went back to the cursor.** It stays there until Play, as after Page Up.
- **In the chords view, dragging the scrollbar while a song played was undone.** The view stays where you put it until Play or a jump.
- **The speed slider's knob did not stand at the speed when it was not a multiple of 5.** It does, and the slider moves by 1%.
- **On a narrow phone the Mixer's Solo buttons were off the edge of the panel.** Long track names give way, and every button fits.
- **On a phone, Escape did not close the player's controls after Download was opened.** It does.
- **Every chord in the chords view had the same finger diagram.** Songs that name their chords stored a hidden placeholder for each one. Each chord now shows its usual shape.
- **Notes were grouped wrongly in long and odd metres.** Drums, piano and every sheet view joined the first notes of a 12/8, 5/4 or 13/8 bar in pairs and left the rest single, and a saved 6/8 bar passed its groups on to later 3/4 bars. Every bar is now grouped by its own metre.
- **The chords view was in the wrong key for a guitar with a capo.** It took the shapes above the capo for what sounds. It now opens at the file's capo with the chords as written, and No capo shows what is heard.
- **Detected chord names were printed over each other.** Above bars a track rests through they ran into an unreadable smear. Each name now has its own place, and resting bars are as wide as their names need.
- **Bar numbers were one off in songs with a pickup bar.** The page left the pickup out of its count while the player counted it. The page now numbers it as bar 1 too.
- **Some singers, violins and bagpipes were drawn as guitar tab.** Their file held a guitar or banjo tuning nobody asked to see. They are now drawn as notes on a staff, as the file has them.
- **The chords view guessed chords the file names on another guitar.** It read only the first track with names. It now takes the names of every track before it detects the rest.
- **Words ran off the right edge under long notes.** Bars with a held note and many syllables were too narrow for them. Such bars are now as wide as their words.
- **Drum staves showed a key signature.** A lone sharp or flat stood after the clef in some songs. Drums are now drawn without one.
- **Words showed signs from the file.** Lyrics read 'might+hurt' or 'Aaah_'. They now read as words, under the tab, in the chords view and on a printed tab.
- **Bars with a repeat-the-previous-bar sign had no chords.** The chords view left them empty, so the wrong chord seemed to go on. They now show the chords of the bars they repeat.
- **One chord could have two names in the same line.** Detected chords came in sharps beside a file's own flats, such as D#5 next to Eb5. They are now spelt as the file spells its names.
- **Passing diminished chords had a misleading name in flat keys.** F#dim in F major was called Gbdim. It is now named for the chord it leads to.
- **The second of two one-bar repeats lost its ending mark in the chords view.** Both now show it.
- **Compare marked most of the song as changed after one edited note.** Only the bars that differ are marked now, and the sync points of a recording stay on their bars when an edited note and an inserted bar are saved together.
- **The editor's caret walked off the screen.** The page now scrolls to it when it moves out of view, and when something is typed or undone out of sight.
- **Choosing another instrument in Track settings did nothing in some songs.** Where a track switches its sound on its first beat, Tabster now shows and changes the instrument that plays, and keeps the choice in the saved revision.
- **Jumping to a section left the editor's caret behind.** The next key changed the old bar; the caret now goes to the section too.
- **A bar inserted before a pickup bar left a gap only after saving.** The old pickup now becomes a full bar at once, in the editor as in the saved revision.
- **Editing a note in a pickup bar left a gap or an overlap in playback until the tab was reloaded.** The bar is now as long as its notes after every edit and undo.
- **Deleting the first bar of a repeat made it go back to the start of the song.** The repeat now begins at the next bar.
- **A changed time signature kept the old note groups in Sheet view.** 6/8 is now joined in threes, and every other metre in its own groups.
- **Edit failed with a 404 after the draft was discarded in another window.** The editor now opens on the current revision, also when the other window saved the draft as one.
- **Discarded edits could come back when the saved revision failed to load.** The editor now closes with the reason, and Edit loads the revision first.
- **The last edit could be lost when the page was closed during a slow draft save.** It is now sent at once, without waiting for the save before it.
- **A piano track changed to a guitar could not be edited until it was saved and reopened.** It now gets its strings and frets at once, through Track settings or an instrument change at bar 1.
- **The Bend menu hid its largest bends on a narrow phone.** Every size is in view now.
- **A backup unpacked as root kept the Docker container from starting.** It now puts right the owner of every file in the data folder, not only of the folder.
- **Singers were listed as Reed, Brass or Pipe.** They are now Vocals in the lists, the instrument filter and the track selector.
- **A mistake in an alphaTex file could be reported as a hint about another line.** The upload list now names the error itself.
- **A track number in a file name became the artist.** “05 - Track.gp5” is now just “Track”, and “05 - Artist - Title.gp5” gives both names.
- **An alphaTex file saved as “Unicode” in Windows Notepad was kept as MusicXML.** It stays alphaTex, also when you download it.
- **The folder import could not read files with names from old archives, and said they did not exist.** It now imports them; letters it cannot read show as �.
- **Two windows syncing the same recording overwrote each other's sync points.** The second one now shows the other's points and says that its own change was not saved.
- **Started without `BODY_SIZE_LIMIT`, Tabster refused a small file as “larger than 50 MB”.** It now names the real limit, 0.5 MB.
- **A filter chosen while the library was still loading another one replaced it.** Filters, the search and the order chosen in quick succession on a slow connection now all apply, and the menus show what is listed.
- **Opening a tab right after typing in the library's search led back to the library.** The tab, or the page, now stays open.
- **With the browser's text at twice its size, buttons of the library, the revisions and the player lay outside the window.** Large text now gets the layouts for narrow windows.
- **The keyboard focus was lost after a bulk change, deleting a tab, removing one from a playlist, clearing the selected bars or leaving the chords view.** It now stays on the nearest button, so Tab goes on from there.
- **With very large text on a phone the library's search ran past the edge and the Tuner link was out of sight.** The search now fits, and the links have a line of their own.
- **On a phone held sideways the Appearance menu was cut off above "About Tabster…".** Menus now use the height the window leaves them.
- **Bar numbers were too pale in the light theme.** They are darker now, and so is the red of the delete buttons by a shade.
- **The preset speeds stuck out of line in the speed panel.** They now stand in even columns under the slider.
- **Deleting a revision was confirmed with a blue button.** It is red now, as every other delete is.
- **Some tick boxes were smaller than others and did not grow with the text.** They all have one size now.
- **In a released image, a tab opened once stayed on "Loading the tab…" offline, and again after each update.** The music font is now stored with the app, so it is drawn.
- **After an update with new sounds, tabs with a piano, an orchestra or a synthesizer could not play offline.** The update now brings every sound file the device had.
- **Offline, a tab opened from the library could not be opened from a playlist, nor the other way round.** A tab opened once on a device now opens there from either.
- **Offline, Tuner in a tab's menu said the tuner had never been opened.** Opened once, it now opens from every tab, on that tab's tuning.
- **Offline, a tab saved in the editor opened as it was before the edit, and the speed and marks were the old ones.** What is saved is now also in the copy that opens offline.
- **Switching wifi off and on removed the "Offline" notice although Tabster was still away.** The notice now stays until Tabster itself answers.
- **On a network that never answers, a stored tab took over eight seconds to draw.** Tabster now waits about four seconds once, and takes the rest from the stored copies at once.
- **A page opened offline went on showing its old copy once Tabster was back.** It now shows the current state by itself, without stopping a tab that plays.
- **A newer version of a tab found while its editor was open did not load when the editor closed.** It now does.
- **On a phone the playlist bar broke "2 of 4" over several lines and cut the next song to a letter.** It is now one line: the playlist's name, the place in it and two arrows.
- **The tuner went on saying "Play a string" after the microphone was unplugged.** It now says the microphone was disconnected and can be started again.
- **On a phone the tuner cut off the chosen tuning's string names.** The tuning now has a row of its own.
- **In a tab with five or more melodic tracks, the bent notes of the fifth were played on the drums' channel.** Every track now has channels of its own.
- **The controls at the bottom of the player folded into two rows in a narrow window with a recording or selected bars.** They stay on one row at every width; what works only with the synth is hidden there while a recording plays.
- **"Switch tracks automatically" did not move between singers whose file gave them different instruments.** Vocal tracks now stand in for each other, as the lists group them.
- **After saving a draft from the Share dialog on a failing connection, Edit could open the old notes as the new revision.** The editor stays closed until the page is reloaded.
- **Deleting a bar could change how the notes after it are joined.** They keep the grouping the file gave them.
- **Pressing Next or Previous in the library while a filter was still loading dropped the filter.** The page now opens with the filter on.
- **Offline, a player setting such as the metronome or the zoom was up to date only in the tab where it was changed.** Every tab stored for offline use now has it.
- **Offline, a change made just before closing Tabster was missing.** It is now in the offline copy too.
- **With two windows open, one could keep showing an old offline copy after the server was back.** Both now show what is new.
- **Tabs added with an older version could still list a guitar tuning for a singer or a violin, and be found by it.** Their files are read again once after the update.
- **The library shows the instrument a track starts with.** A track that names one guitar but changes to another on its first note was listed and filtered under the wrong one; tabs already stored are read again after the update.
- **Offline pages keep your latest theme, highlight colour and tuner settings.** Pages stored for offline use could still show the earlier choice.
- **A new title or favourite mark shows in every list offline.** The stored library, My tabs, playlists and revisions pages kept the old one until they were opened again online.
- **The notation no longer jumps while the sounds load.** The dock keeps its height, with the loading notice on one line.
- **The cursor stays on the screen in bars wider than the window.** In the horizontal layout the notation now scrolls on within such a bar, on a phone above all.
- **A ukulele, mandolin or 12-string sounds like one whatever instrument its file names.** Tabster now goes by the instrument the track starts with, as the track list already did.
- **A bar inserted in the editor joins its notes like the bars beside it.** One put before the bar that sets the file's own grouping used to get the usual groups of its metre.
- **Offline, the lists did not show the latest changes.** New and deleted tabs, new revisions, playlist changes and the play history are now in the library, My tabs and the playlists without opening them again first.
- **Offline, a renamed tab kept its old title in the playlist's Previous and Next links.** They show the new one.

## [1.1.0] - 2026-12-24

Recorded sounds for every instrument, with effects, a jazz and a brush kit and paired-string guitars. The editor writes drum tracks, more techniques, endings, section and chord names and lyrics. The player gains a speed trainer, section jumps, library search and media keys; the library gains bulk edit and a backup download. A full audit of the app is behind most of the fixes.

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
- **Pick the string to tune, and hear its note (Tuner).** A click on a string plays its note and holds it as the target, so a new or very slack string is no longer measured against its neighbour; another click goes back to the nearest string. The notes also play over plain http, where browsers do not offer the microphone.
- **Undo in the sync editor.** It takes back the last change of the sync points, then the one before it, so a "Bar 1 starts now" pressed in the wrong place no longer costs the points you had set.
- **Several tabs can be changed at once.** Tick rows in the library (Shift+click for a range, or the box at the top for all shown), then set the artist or album, set the difficulty, add them to a playlist or delete them from the bar at the bottom. It counts as it goes and names any tab that failed.
- **About Tabster.** The Appearance menu in the header opens a window with the version, the source code, the licence and the credits.
- **Offline copies can be seen and cleared.** Appearance shows the space Tabster takes in this browser, and Clear removes the stored tabs, pages and recordings. Installed as an app, Tabster asks the browser to keep them when space is short. Clear waits until Tabster can be reached.
- **Repeats, endings and jumps in the chords view.** The bars show where to go back, how many times, and which ending follows.
- **Chord diagrams in the chords view.** The song's chords are drawn at the top of the sheet, for the capo you choose, and print with it.
- **Write on past the last bar.** In the editor, Right at the end of a full last bar adds a new one.
- **Upload a corrected file as a new revision.** The Revisions page has "Upload a new revision…"; the tab keeps its history, marks and playlists.
- **The editor has grace notes, trills, tremolo picking, staccato, pick strokes and strums.** They are in the new Other menu of the techniques, and G adds a grace note.
- **The editor writes first and second endings, swing and tuplets of 5, 6 and 7.** Endings and triplet feel are in the Bar menu, the tuplets beside Triplet.
- **The editor names sections and chords and writes lyrics.** Section name and Chord name are in the Bar menu, Lyrics in the Track menu; the chords view shows them too.
- **Drum tracks can be edited.** In the tab editor the caret moves over the kit's pieces and X adds or removes a hit; note lengths, bars, copy and paste and undo work as on a guitar. On a phone there is a Hit button.
- **New drum tracks.** Track -> Add track and New blank tab offer Drums as the instrument.
- **An update keeps a copy of the library first.** Before a new version changes the database, the old one is saved beside it, so you can go back; an update that fails half-way leaves the library as it was.
- **Download backup.** The Appearance menu saves the whole library as one .tar file, while Tabster keeps running.
- **Tuning presets for C# standard, B standard and Drop A** on six strings, in the tuner and for new tabs.
- **Speed up while looping.** Select bars and Tabster raises the speed a step after every few repeats, from a start speed to a target you choose (Speed panel). Not available with a YouTube video.
- **Jump to a section, or loop it.** When a file marks its sections (Intro, Verse, Solo…), the player has a Sections menu.
- **Search the library from the player.** The search button in the top bar, or the / key, finds another tab without going back to the library.
- **Media keys play and pause the tab.** The browser is told the tab's title and artist, so play/pause works from media keys and, where the browser shows it, the lock screen.
- **A warning before an edit that would lose something.** The editor saves as Guitar Pro 7, which leaves out volume and balance changes inside a track; a tab that has them now says so before it opens, and the original stays in Revisions.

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

- **A smaller Docker image.** It no longer carries about 40 MB of build tools that Tabster never used.
- **A running download stays in sight.** Making a WAV or MP3 shows its progress under the top bar with a Cancel button, also after the Download menu closes, and says there if it fails. Leaving the tab stops it.
- **WAV downloads are lighter.** The file is put together while the song renders, so the page no longer freezes at the end and a long song needs far less memory.
- **The Download menu says what an audio file holds.** WAV and MP3 are the whole song at 100% speed, whatever speed or bars you are practising.
- **Offline use is ready sooner.** The first page opened no longer downloads the 31 MB of sounds; the first tab that plays them does.
- **The chords view is a song sheet.** Each chord stands over the syllable it falls on, split words read whole, and all verses are listed.
- **Play works while the sounds load.** Pressed early, the tab starts by itself as soon as they are ready, and the dock says "Preparing sounds…" once the download is over.
- **Space presses a button you reached with Tab.** After a mouse click it still plays or pauses.
- **Choosing another sound for a track no longer stops playback.** The song goes on from the same place, and a recording plays on without a break.
- **The editor keeps the rhythm you are writing in.** New beats and the first note in an empty bar take the last duration, dot and triplet used.
- **Jumps and loops late in a long song take less work.** The sound effects are cleared once for each jump, where it used to happen many times over.
- **A muted electric guitar costs next to no processor time.** Its amp rests while the track is muted, turned down to nothing or silenced by another track's solo.
- **The last chord's echo fades away at the end of a song.** The player used to cut it off; it now ends as a WAV or MP3 download does, and a playlist's next song starts after it.
- **The editor on a phone has Done, Undo and Redo in reach.** Done closes the editor from its first line; Undo and Redo are beside the fret pad instead of at the end of the scrolling tools.
- **Clear history asks first.** My tabs -> Clear history shows a question before the list is emptied.
- **Small buttons are easier to hit with a finger.** On touch screens they also take taps just beside them; nothing looks different.
- **The share dialog says when your draft is not in the link.** It names the revision people will see and offers "Save revision".
- **Leaving the editor saves your last edits.** Tabster asks only when they could not be saved; switching to another app or tab saves them too.
- **Search finds a word anywhere in a name.** "bird" finds "Freebird" and 前世 finds 前前前世.
- **Set the practice tempo in BPM.** The Speed panel takes a tempo as well as a percent, moves in steps of 1%, and goes down to 15%.
- **Typing in a long song is quicker.** The sound of an edited tab is made when you pause or press Play, not at every key, and the draft is saved without holding up the page.
- **Detect chords rests while you edit.** The names are hidden in the tab editor and come back, worked out afresh, when you close it.
- **Add beat and Remove beat moved to the editor's first row**, beside Bar and Track, so the note lengths and techniques fit in the second row on a laptop.

### Fixed

- **Play went silent after the cursor left the selected bars.** With bars selected, Left or Up at their first beat (or Right or Down at their last) put the cursor outside them; the next Play sounded the bars once, or not at all, and then ran on in silence without looping. The cursor now stays among the selected bars, and a link to a bar outside them (`?bar=`) drops the selection.
- **With `ORIGIN` set, uploads, deletes and marks were refused from the LAN address.** A page opened by the server's IP address or `localhost` got 403 for them, because Tabster compared the page's address with `ORIGIN` alone; it now also accepts the address the page was opened by.
- **Sync points drifted after bars were inserted or deleted.** When a draft is saved as a revision, or a revision is restored or deleted, each sync point of the tab's audio follows its bar into the new current revision; a point on a deleted bar goes.
- **The rhythm row missed triplets without a beam and the dots of dotted rests.** Triplets of quarter and half notes get their 3, a triplet with a rest in it one 3 instead of two, and a dotted rest its dot.
- **A failed save of the player's settings was silent, and the change was lost.** The player says so with a Try again button, and sends the change again with the next one and when the connection is back.
- **A track whose file names a sound bank was silent.** Some Guitar Pro files pick a variation of an instrument (a 12-string guitar, a mandolin) by its bank, which Tabster's sounds do not have: the track now plays its instrument.
- **A capo turned chord names written with ♯ or ♭ into nonsense.** F♯m with a capo on fret 2 now shows as Em in the chords view, and Detect chords no longer suggests a chord the file already names that way.
- **One short passing note in the bass renamed the chord.** Detect chords now keeps C as C when the bass steps to another note for an eighth, and still shows C/E when the bass stays on the E.
- **Leaving the tuner while the browser asked for the microphone left it on.** The microphone is now switched off as soon as it opens if you have left the page.
- **The tuner flashed a wrong note when a string rang an octave high for a moment.** It now keeps the note it shows until several readings in a row agree on a new one.
- **The tuner called a low A on a bass in tune when it was flat, and did not hear lower notes.** It now reads them correctly, down to the low G# of a 10-string guitar.
- **A five-string bass with a high C was called "A Standard".** It is now called E Standard.
- **In the tab view, a septuplet's beam took in the first note of the next beat.** Septuplets and other uneven tuplets (9, 11 or 13 notes) are now beamed on their own, through the whole bar.
- **In the tab view, a pickup bar's notes were beamed as if the bar began on its first beat.** They are now joined towards the beat they lead into, as in the Sheet view.
- **In the tab view, 3/8, 5/8, 7/8 and the sixteenth metres were beamed in quarters.** They are now beamed in their own groups (7/8 as 4+3, 5/8 as 3+2, 6/16 as 3+3), and a grouping set in the file, such as 2+2+3, is followed.
- **Notes below or above an instrument's recorded range were silent.** A low vocal line written for a flute, an oboe or a trumpet lost its lowest notes. Every note now sounds, played from the nearest recording.
- **In a chord on a clean or acoustic guitar, one string could be cut off while another rang on.** Each string now rings until it is played again, a rest or the end of the bar, whatever order the tab lists them in.
- **Playing a song again started with the echo, and sometimes the bent pitch, left over from the last play.** Every play now starts clean and sounds the same as the first.
- **Bars marked "repeat the previous bar" lost their palm mutes, dead notes, hammer-ons and slides.** They now play exactly like the bar, or the two bars, they repeat, piano pedal included.
- **A slap on dead strings played the open strings as a short clear chord.** It now plays the muted thud on instruments that have that sound.
- **When discarding a draft failed, the editor said "Draft saved" although the latest edits had been dropped.** Those edits now wait to be saved again, and the editor says so.
- **An error message from the editor stayed after the problem was over, even with the editor closed.** It now goes when the next try or the next edit works.
- **When the connection dropped while a revision was being saved, trying again always failed, although the revision was stored.** Trying again now finds the stored revision and carries on from it.
- **Comparing revisions after a track was deleted or added marked every later track as changed.** Each track is now compared with itself, and a deleted track is listed last.
- **After the newest revision was deleted, the Save button named the wrong number for the next one.** It now shows the number the revision will really get.
- **Updating Tabster wiped the offline copies of the tabs opened before.** Every tab opened on a device stays available offline after an update.
- **Behind a reverse proxy, a stopped server showed the proxy's "Bad Gateway" page instead of the tab stored on the device.** The stored copy opens, with the offline notice, just as without a network.
- **With the browser's storage full, instrument sounds failed to load although they had been downloaded, and the loading percentage stood still during a download.** Sounds reach the player as they arrive, whether or not a copy can be stored.
- **A recording replaced from another device kept playing its old version offline.** The stored copy is replaced the next time the recording plays online.
- **A setting changed while the server was down was not saved when the server came back.** It is sent again by itself within a few seconds.
- **A missing tab or a wrong address showed two bare lines of text with no way back.** Error pages now say what is wrong in plain words and have a button back to the library. A share link that no longer works says so, without leading its visitor to your library.
- **On a phone, the Audio dialog was cut off at the right once audio was attached.** Its fields and buttons now fit the screen.
- **On a tablet, a phone on its side or a narrow window, the library could only be sorted by title.** The Sort menu now shows wherever the other columns do not fit.
- **Escape did not close the Add tabs and Appearance menus.** It now closes any open menu and returns to the button that opened it.
- **Dates and times were shown in UTC.** The library, the history and the revisions list now use your browser's time zone.
- **On a phone, the note about HTTPS pushed the theme button onto a second line.** The note now has its own line and the button stays at the top right.
- **Undoing a note edit and then a track, instrument, cut or paste change could put notes on the wrong string.** The tab could then no longer be saved, or was saved with wrong notes. Undo and redo now bring back exactly what was there, whatever the order of the edits.
- **Undoing Delete bar, Insert bar or Cut lost ties, hammer-ons, slides and slurs next to it.** They come back with the bar.
- **Pasting a track's first bar into another track changed that track's instrument, and cutting or deleting the first beat of a bar removed its instrument change.** Pasted bars now play with the target track's instrument, and an instrument change stays when its notes go.
- **After a bar was inserted before bar 1, a new track instrument played for one bar only.** It now plays up to the track's next instrument change.
- **Pasting bars with slurs broke the Sheet and Both views.** The bars are pasted without the slur and the notation draws.
- **Bars were missing from tabs saved with multi-bar rests.** Every resting bar is now drawn by itself, so its words and chords show, and the loop and the editor's caret can be seen in it. Downloads keep the file's own setting.
- **A printed tab had no rests.** Rests are now printed on the tab staff, so the bars add up on paper.
- **Only the first line of a song's lyrics was shown.** Every verse in the file now stands under the staff, one below the other, and in the chords view.
- **On a Dvorak keyboard the dot key closed the editor instead of dotting the note, and on a French one the comma muted the track.** A symbol key now does what the symbol says, whatever the keyboard layout.
- **On a French (AZERTY) keyboard the number row could not type frets.** It now does, with Shift for every digit. Without Shift it also works, except on 6 and 8: their symbols `-` and `_` still make the note longer.
- **A track added to a song with eight or more melodic tracks shared its sound, volume and mute with another track.** Each added track now has its own.
- **The Right arrow got stuck at the end of a bar with a little time left.** When no rest fits in what is left, it now goes on to the next bar.
- **Correct bars with septuplets, nonuplets or breves were marked as not full or too full.** They now count as full.
- **A new tab or recording could take over the number of a deleted one.** Another device still showing the deleted tab could then save its settings or draft into the new one. Numbers are now never used twice.
- **A share link sent more than the shared page shows.** The page's data also held your revision note, difficulty, favourite and learned marks, and dates. These are no longer sent.
- **A tab with a very long name could fail to open or download.** This happened when the name was cut in the middle of an emoji or a rare character. Names are now cut between characters.
- **Some uploaded Guitar Pro files could not be saved as a new revision once synced audio was attached.** The file held a sync point on a repeat that never plays. Saving, restoring and comparing revisions of such files now works.
- **A folder import that stopped on an error lost its list of refused files.** The list is now shown, and the message names the file the import stopped at.
- **Names starting with an accented letter were sorted after Z.** Ärzte now comes under A, Édith Piaf under E and Øystein under O.
- **After a whammy-bar dive, later bent notes on the track played out of tune.** Each note after a dive now starts at its own pitch, in playback and in WAV and MP3 downloads.
- **A whammy-bar dive on the note a slide leads into was not heard.** The note now slides to its pitch and dives from there; a vibrato made with the bar is heard there too.
- **A note that started with the whammy bar already pushed or pulled was moved twice as far as written.** A dive that returns on the next or tied note now comes back to the right pitch, and a note that starts with the bar down starts where the tab says.
- **A recording shorter than its tab stopped for good at its end.** With Loop on it now starts again from the first selected bar or the beginning, and in a playlist the next song starts.
- **With automatic track switching on, M, Alt+M and the arrow keys acted on the hidden track.** They now mute, solo and step through the track that is shown.
- **A tab whose file could not be loaded said "Loading sounds… 100%" for ever.** Only the error shows now, and it stays when the window is resized or the phone is turned.
- **Every edit in the tab editor, and every new sound for a track, sent playback back to bar 1.** Play now starts from the caret after an edit, and a track's new sound leaves the cursor where it was, with bars selected or a recording playing too.
- **Undoing an edit on another track left you typing into a track you could not see.** Undo and redo now show the track they change, with the caret on it.
- **Making the loop longer or shorter with Shift+Right or Shift+Left threw playback back to its first bar.** It now carries on from where it is, unless the loop ends before that point.
- **A tab you left before its file had arrived was still loaded in the background.** Leaving now stops the download, so it no longer slows down the tab opened next.
- **A setting changed just before opening the next song of a playlist was undone there.** The metronome, zoom, volumes and other player settings now carry over at once.
- **The drum legend called both bongos "Hand".** It now says Bongo high or Bongo low, with hit, mute or slap.
- **The tuner flooded screen readers.** The reading is now spoken at most once a second, with the note and its string, and only when it has changed.
- **The rhythm under a tab covers every voice.** A second voice, such as the bass under a fingerstyle melody, now has its stems, beams and rests in the row under the staff. Before, only the first voice did, and a bar where it rested showed nothing.
- **Words stay under the bars they are sung in.** Where the shown track rests while another one sings, the resting bars are now wide enough for the words, which used to run off the right edge of the page.
- **A note that dived with the whammy bar and then slid to another note stayed at the bottom of the dive.** The slide now arrives on the next note's pitch, in time.
- **A bent note tied into a whammy-bar dive dropped for a moment at the tie.** The bend now holds through the tie and the dive starts from there.
- **Dives, bends and slides out on a tied or slid-to note stopped just short of their pitch.** They now go all the way to the pitch the tab says.
- **A YouTube video keeps the speed shown.** Changing the speed twice in quick succession could leave the video at the first of the two.
- **Play past the end of a short recording ends the song.** It used to start the recording from its beginning.
- **The cursor stays when you change the audio source twice quickly.** Choosing another source, or closing the editor, before the last one was ready sent it back to the start.
- **Tunings stay on one line in the library.** A long title no longer breaks "E Standard" in two.
- **Away from home, a stored tab opens after about four seconds.** When the network stays silent instead of failing, Tabster no longer waits for the browser to give up: it opens the copy on the device and shows the offline notice.
- **The library says so when it opened without the server.** With Tabster stopped but the network up, the stored library page showed no offline notice.
- **What was deleted in another browser no longer opens offline here.** Once Tabster says a tab, recording or share link is gone, this browser drops its copies too.
- **A passing bass note no longer renames a chord in 6/8.** One short eighth note in the bass used to turn C into C/E for half a bar.
- **Detected chords are spelt by the key.** G#m in E major is no longer called Abm, and the chords view spells its names for a capo the same way.
- **Every section of the chords view starts with its chord.** A chorus that begins on the chord the verse ended with used to start blank.
- **Tab, Sheet and Both work in the chords view.** They lead back to the notation, and a "Back to the tab" button does too.
- **A failed sound download no longer needs a page reload.** The dock offers Try again, and the sounds are fetched again when the connection is back.
- **Space plays and pauses after you move a slider.** The volume, speed and mixer sliders used to swallow it.
- **The notation stays where you scroll it with the scrollbar or Page Up, Page Down, Home and End** while the tab plays, until Play or a jump.
- **Tracks for any instrument can be edited in E standard.** A new tab or track for banjo, violin, a synth and others opened without tablature and could not be edited.
- **Deleting a bar no longer changes how the rest of the song plays.** A tempo or instrument change in the deleted bar, a piano pedal mark, or the ending or section that started there, now carries on from the next bar.
- **No leftover arcs after cutting, pasting or deleting bars.** A hammer-on or slide arc from an earlier bar could stay on screen until the next full redraw.
- **An instrument change stays at the start of its bar** when a beat is inserted there.
- **A ringing guitar note stops at a slap on dead strings.** On clean and acoustic guitars it used to ring on through the slap.
- **Two drum tracks no longer share one volume, mute and solo.** Each drum track's row in the Mixer now works on that track alone, in the player and in WAV and MP3 downloads.
- **Closing a dialog keeps your place on the keyboard.** The focus returns to the button, or the menu, that opened it instead of the top of the page.
- **Small grey text is easier to read.** Hints, table heads, tunings and the position are darker in the light theme and lighter in the dark one, and the light highlight colours are slightly deeper.
- **Reordering a playlist by keyboard keeps its place.** The button you pressed stays focused, so a tab can be moved several steps in a row.
- **Titles stay readable with large text on a phone.** A library row puts its buttons under the title when there is little room, and the player shortens the track's name instead of cutting off its button.
- **Files dropped further down the library show what became of them.** The page scrolls to the Uploads list when an upload starts.
- **A favourite, learned mark or difficulty that could not be saved says so.** A message appears on the page instead of only in a tooltip.
- **The phone's player controls stay put.** A panel opens under its row of buttons without moving them, and Download scrolls its list into view.
- **Revision notes show on phones and in narrow windows.** Each note has a line of its own.
- **Comparing revisions says "bar 2", not "bars 2", when one bar changed.**
- **A broken or malicious tab file no longer takes the server down.** Files are read apart from the rest of Tabster, with a memory and time limit; one that goes over is refused with a reason.
- **Tabster keeps answering while it reads a large tab.** Playback and other pages no longer wait for an upload or a saved revision.
- **Editing a tab in two windows no longer overwrites one with the other.** The editor says that the tab changed elsewhere and asks which version stays.
- **Closing the editor after a lost connection shows the right revision.** If the save did reach the server, the tab opens on it.
- **A crash no longer leaves half-written files behind.** Tabster removes them at the next start.
- **BODY_SIZE_LIMIT really sets the largest upload.** Before, 50 MB stayed the limit whatever you set.
- **Other websites can no longer show Tabster in a hidden frame** and trick you into clicking its buttons.
- **Full-width names and names from Mac files are found by search.**
- **Playlists starting with an accented letter sort under that letter,** not after Z.
- **A deleted playlist's address is never given to a new one.**
- **A share link no longer tells when its audio was added.**
- **A tuning's notes match its name.** Drop C# reads C# G# C# F# A# D#, not Db Ab Db Gb Bb Eb.
- **The library's Tuning filter agrees with the player.** Five-string basses once stored as "A Standard" are now "E Standard".
- **An old draft can no longer replace a newer one.** On a slow connection the editor could open an older copy of your draft and save it over the newer one.
- **The editor no longer opens an older copy of a tab as the current one.** On a slow connection, saving could undo a revision made on another device. Tabster now asks you to reload the page first.
- **A page opened from an old copy on a slow connection updates itself.** It used to stay old, and could say that alphaTab could not read the file. With the editor open it stays as it is.
- **Detect chords repeated a chord the file already names.** A file that writes Abm no longer gets an extra G#m a bar later.
- **Changing the speed or going back during the count-in no longer stops the song from starting.** The count-in starts again, at the new speed, and the song follows from where the cursor is.
- **Deleting a soloed track no longer silences the others.** The tab plays on with the tracks that are left.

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

[Unreleased]: https://github.com/0xzerolight/tabster/compare/v1.3.0...HEAD
[1.3.0]: https://github.com/0xzerolight/tabster/compare/v1.2.0...v1.3.0
[1.2.0]: https://github.com/0xzerolight/tabster/compare/v1.1.0...v1.2.0
[1.1.0]: https://github.com/0xzerolight/tabster/compare/v1.0.0...v1.1.0
[1.0.0]: https://github.com/0xzerolight/tabster/releases/tag/v1.0.0
