// One note by itself, as the song plays it: what the editor sounds when a note
// is typed or clicked (player.svelte.ts `preview`). alphaTab's own `playNote`
// hands the synthesizer its MIDI as made, past realism.ts, so with another sound
// than the song's; it leaves out the instrument changes before the note, and is
// silent for a note that a tie or a legato slide carries on to.
//
// The same note makes the same MIDI every time. Its ticks count from the note's
// beat, whichever bar that is in.
//
// Pure (no DOM): imports alphaTab's core module, as realism.ts does.

import * as alphaTab from '@coderline/alphatab/core';
import { DRUM_CHANNEL } from './banks';
import { WHEEL_CENTRE } from './bends';
import { programAt } from './program';
import { kitsOf, programsOf, rewriteMidi, type SoundTable, type TrackSounds } from './realism';

type Note = alphaTab.model.Note;
type MidiFile = alphaTab.midi.MidiFile;

/** alphaTab's MIDI ticks per quarter note. */
const QUARTER = 960;
/** Seconds a note sounds at most, */
const LONGEST = 0.7;
/** and those left for it to die away: the synthesizer cuts off what still sounds at the end of the MIDI. */
const DYING = 0.3;
/** Seconds a preview takes at most. */
export const PREVIEW_SECONDS = LONGEST + DYING;

/**
 * The MIDI of one note, `trackSounds` being the sounds the song's tracks are
 * told to play and `speed` the speed the synthesizer plays at (1 for 100%).
 */
export function previewMidi(
	note: Note,
	settings: alphaTab.Settings,
	sounds: SoundTable,
	trackSounds: TrackSounds,
	speed = 1
): MidiFile {
	const { beat } = note;
	const { masterBar, staff } = beat.voice.bar;
	const { track } = staff;
	const midi = new alphaTab.midi.MidiFile();
	const generator = new alphaTab.midi.MidiFileGenerator(
		track.score,
		settings,
		new alphaTab.midi.AlphaSynthMidiFileHandler(midi)
	);
	generator.applyTranspositionPitches = false;
	// alphaTab strikes no note that another carries on to, and fails on a
	// rasgueado's without the rest of its beat.
	const plain = Object.create(beat, { hasRasgueado: { value: false } }) as Note['beat'];
	const struck = Object.create(note, {
		isTieDestination: { value: false },
		slideOrigin: { value: null },
		beat: { value: plain }
	}) as Note;
	generator.generateSingleNote(struck);

	const [{ events }] = midi.tracks;
	const program = programAt(beat);
	const { primaryChannel, secondaryChannel } = track.playbackInfo;
	// A whammy bar heard before may have left a channel bent.
	const centred = [primaryChannel, secondaryChannel].map(
		(channel) => new alphaTab.midi.PitchBendEvent(track.index, 0, channel, WHEEL_CENTRE)
	);
	const own = events.filter((event) => !(event instanceof alphaTab.midi.TimeSignatureEvent));
	// Without its time signature the synthesizer has no beats to click the metronome on.
	events.splice(0, events.length, ...centred, ...own);
	for (const event of events) {
		// alphaTab writes some of them for the first track, whose drums would take them for theirs.
		event.track = track.index;
		if (event instanceof alphaTab.midi.ProgramChangeEvent) event.program = program;
	}

	const lookup = new alphaTab.midi.MidiTickLookup();
	const bar = new alphaTab.midi.MasterBarTickLookup();
	bar.masterBar = masterBar;
	bar.start = -beat.playbackStart;
	bar.end = bar.start + masterBar.calculateDuration();
	lookup.addMasterBar(bar);
	rewriteMidi(midi, track.score, lookup, sounds, trackSounds);

	const tempo = events.find((event) => event instanceof alphaTab.midi.TempoChangeEvent);
	const ticks = (seconds: number) =>
		Math.round((seconds * speed * (tempo?.beatsPerMinute ?? track.score.tempo) * QUARTER) / 60);
	shorten(midi, ticks(LONGEST));
	const end = events[events.length - 1].tick + ticks(DYING);
	events.push(new alphaTab.midi.EndOfTrackEvent(track.index, end));
	return midi;
}

/** Ends what sounds at a tick there, and leaves out what comes later. */
function shorten(midi: MidiFile, end: number): void {
	const [{ events }] = midi.tracks;
	const isOff = (event: alphaTab.midi.MidiEvent) => event instanceof alphaTab.midi.NoteOffEvent;
	const kept = events.filter((event) => event.tick < end || isOff(event));
	for (const event of kept) event.tick = Math.min(event.tick, end);
	events.splice(0, events.length, ...kept);
}

/**
 * What a MIDI file needs the samples of, by name: programs, kits and drum keys.
 * alphaTab's synthesizer decodes those of the song it is given and no others.
 */
export function samplesOf(midi: MidiFile): Set<string> {
	const samples = new Set<string>();
	for (const program of programsOf(midi)) samples.add(`program ${program}`);
	for (const kit of kitsOf(midi)) samples.add(`kit ${kit}`);
	for (const event of midi.events) {
		if (event instanceof alphaTab.midi.NoteOnEvent && event.channel === DRUM_CHANNEL)
			samples.add(`drum ${event.noteKey}`);
	}
	return samples;
}
