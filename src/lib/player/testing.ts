// Helpers for the tests of the player's MIDI (realism.ts, bends.ts): the MIDI
// alphaTab's player makes for a one-track alphaTex tab, rewritten as playback
// rewrites it, and what the synthesizer then plays. And, for the tests of what
// the page draws over the notation, where alphaTab puts the bars and beats.

import * as alphaTab from '@coderline/alphatab';
import type { TrackSound } from './banks';
import { BEND_CENTRE, SEMITONE, WHEEL_CENTRE, WHEEL_SEMITONE } from './bends';
import { lyricLines, lyricStaff } from './lyrics';
import { readOverlay, roomUnder, showsRhythmRow, type Overlay } from './overlay';
import { applyLettering, HIDDEN_ELEMENTS } from './paper';
import { rewriteMidi, type SoundTable, type TrackSounds } from './realism';

const TECHNIQUES = { palmMute: [101], dead: [102], harmonic: [103], legato: [104] };

/** A SoundFont's table with one take of everything: steel, clean and distorted guitars with technique sounds. */
export const SOUNDS: SoundTable = {
	25: { banks: { plain: [0], ...TECHNIQUES } },
	27: { banks: { plain: [0], ...TECHNIQUES } },
	30: { banks: { plain: [0], ...TECHNIQUES } }
};

/**
 * The same with takes, as Tabster's has them: four of the clean guitar's
 * notes, the last two short, with palm mutes and legato notes of each and one
 * harmonic, in two layers of samples.
 */
export const TAKES: SoundTable = {
	27: {
		tails: [6, 6, 3, 3],
		banks: {
			plain: [0, 71, 72, 73],
			palmMute: [80, 81, 82, 83],
			harmonic: [100],
			legato: [110, 111, 112, 113]
		},
		layers: [72]
	}
};

/**
 * The sounds a track may be told to play, as Tabster's has them: a ukulele in
 * the nylon guitar's place, the steel guitar's strings in pairs.
 */
export const VOICED: SoundTable = {
	24: {
		banks: { plain: [0], ...TECHNIQUES },
		extras: { ukulele: { tails: [3, 3], banks: [126, 127] } }
	},
	25: {
		tails: [6, 6, 6],
		banks: { plain: [0, 71, 72], ...TECHNIQUES },
		extras: {
			unison: { tails: [6, 6, 6], banks: [120, 121, 122] },
			octave: { tails: [6, 6, 6], banks: [123, 124, 125] }
		}
	}
};

/** A quarter note, in MIDI ticks. */
export const Q = 960;

/**
 * The player's MIDI for an alphaTex tab: rewritten for a SoundFont with these
 * `sounds`, or as alphaTab makes it (null); `trackSounds` are the sounds its
 * tracks are told to play.
 */
export function midiOf(
	tex: string,
	sounds: SoundTable | null = SOUNDS,
	trackSounds: TrackSounds = {}
): alphaTab.midi.MidiFile {
	const settings = new alphaTab.Settings();
	const score = alphaTab.importer.ScoreLoader.loadAlphaTex(tex, settings);
	const midi = new alphaTab.midi.MidiFile();
	const generator = new alphaTab.midi.MidiFileGenerator(
		score,
		settings,
		new alphaTab.midi.AlphaSynthMidiFileHandler(midi)
	);
	generator.applyTranspositionPitches = false;
	generator.generate();
	if (sounds) rewriteMidi(midi, score, generator.tickLookup, sounds, trackSounds);
	return midi;
}

/** The player's MIDI for a one-track guitar tab, rewritten. */
export function rewrittenMidi(
	program: number,
	notes: string,
	{
		sounds = SOUNDS,
		bank = 0,
		tempo = 120,
		told
	}: { sounds?: SoundTable | null; bank?: number; tempo?: number; told?: TrackSound } = {}
): alphaTab.midi.MidiFile {
	return midiOf(
		`\\tempo ${tempo}
\\track "Guitar" { instrument ${program} bank ${bank} }
\\staff { tabs }
\\tuning (E4 B3 G3 D3 A2 E2)
${notes}`,
		sounds,
		{ 0: told }
	);
}

/** A one-track drum tab's alphaTex, its notes named as alphaTab names a kit's pieces (HiHatClosed, KickHit, SnareHit). */
export function drumTab(notes: string, tempo = 120): string {
	return `\\tempo ${tempo}
\\track "Drums" { instrument percussion }
\\staff { score }
\\clef neutral
\\articulation defaults
${notes}`;
}

/** Each note as the synthesizer plays it: when, which key, how hard, with which bank and program, until when. */
export function played(midi: alphaTab.midi.MidiFile) {
	const banks = new Map<number, number>();
	const programs = new Map<number, number>();
	const notes: {
		tick: number;
		key: number;
		velocity: number;
		bank: number;
		program: number;
		end: number;
		channel: number;
	}[] = [];
	for (const event of midi.events) {
		if (event instanceof alphaTab.midi.ProgramChangeEvent)
			programs.set(event.channel, event.program);
		else if (event instanceof alphaTab.midi.ControlChangeEvent) {
			// As alphaTab's synthesizer reads bank selects: coarse alone, or coarse * 128 + fine.
			const state = banks.get(event.channel) ?? 0;
			const { BankSelectCoarse, BankSelectFine } = alphaTab.midi.ControllerType;
			if (event.controller === BankSelectCoarse) banks.set(event.channel, 0x8000 | event.value);
			if (event.controller === BankSelectFine) {
				banks.set(event.channel, (state & 0x8000 ? (state & 127) << 7 : 0) | event.value);
			}
		} else if (event instanceof alphaTab.midi.NoteOnEvent && event.noteVelocity > 0) {
			notes.push({
				tick: event.tick - midi.tickShift,
				key: event.noteKey,
				velocity: event.noteVelocity,
				bank: (banks.get(event.channel) ?? 0) & 2047,
				program: programs.get(event.channel) ?? 0,
				end: -1,
				channel: event.channel
			});
		} else if (event instanceof alphaTab.midi.NoteEvent) {
			const open = notes.find(
				(note) => note.end < 0 && note.channel === event.channel && note.key === event.noteKey
			);
			if (open) open.end = event.tick - midi.tickShift;
		}
	}
	return notes;
}

/**
 * The pitches (in semitones, to the hundredth) of the notes sounding at a
 * tick, lowest first, as alphaTab's synthesizer tunes them: each note-on's key
 * moved by the latest per-note bend of its channel and key, which a note-off
 * of that key clears, and by the latest bend of its whole channel (a whammy
 * bar's), which stays until the next one.
 */
export function pitchesAt(midi: alphaTab.midi.MidiFile, tick: number): number[] {
	const lane = (channel: number, key: number) => `${channel}:${key}`;
	const wheels = new Map<string, number>();
	const channels = new Map<number, number>();
	const sounding: { channel: number; key: number }[] = [];
	for (const event of midi.events) {
		if (event.tick - midi.tickShift > tick) break;
		if (event instanceof alphaTab.midi.NoteBendEvent) {
			wheels.set(lane(event.channel, event.noteKey), event.value);
		} else if (event instanceof alphaTab.midi.PitchBendEvent) {
			channels.set(event.channel, event.value);
		} else if (event instanceof alphaTab.midi.NoteOnEvent && event.noteVelocity > 0) {
			sounding.push({ channel: event.channel, key: event.noteKey });
		} else if (event instanceof alphaTab.midi.NoteEvent) {
			const index = sounding.findIndex(
				(note) => note.channel === event.channel && note.key === event.noteKey
			);
			if (index >= 0) sounding.splice(index, 1);
			wheels.delete(lane(event.channel, event.noteKey));
		}
	}
	return sounding
		.map((note) => {
			const wheel = wheels.get(lane(note.channel, note.key)) ?? BEND_CENTRE;
			const own = (wheel - BEND_CENTRE) / SEMITONE;
			const whole = ((channels.get(note.channel) ?? WHEEL_CENTRE) - WHEEL_CENTRE) / WHEEL_SEMITONE;
			return Math.round((note.key + own + whole) * 100) / 100;
		})
		.sort((a, b) => a - b);
}

/** The per-note bend events left on a channel and key. */
export function bendsOn(midi: alphaTab.midi.MidiFile, channel: number, key: number) {
	return midi.events.filter(
		(event): event is alphaTab.midi.NoteBendEvent =>
			event instanceof alphaTab.midi.NoteBendEvent &&
			event.channel === channel &&
			event.noteKey === key
	);
}

/** The width of a word in the tests: six pixels a letter. */
export const wordWidth = (text: string) => text.length * 6;

/** What alphaTab drew: where the bars and beats are, and what the page draws over them. */
export interface Drawn {
	lookup: alphaTab.rendering.BoundsLookup;
	overlay: Overlay;
}

/**
 * Draws one track of a score as the player's page does, at 100% zoom, and
 * reads the overlay from it. As in the browser, alphaTab draws a copy of the
 * score sent as JSON, and the places come back for the score itself.
 */
export function drawn(
	score: alphaTab.model.Score,
	{ track = 0, width = 1100 }: { track?: number; width?: number } = {}
): Drawn {
	const settings = new alphaTab.Settings();
	settings.fillFromJson({
		core: { engine: 'svg', enableLazyLoading: false },
		notation: {
			rhythmMode: alphaTab.TabRhythmMode.Hidden,
			elements: new Map(HIDDEN_ELEMENTS.map((hidden) => [hidden, false]))
		},
		display: { layoutMode: alphaTab.LayoutMode.Page, padding: [20, 20] }
	});
	applyLettering(settings.display.resources, 'sans-serif');
	const room = roomUnder(score.tracks[track].staves.some(showsRhythmRow), 0);
	const lyrics = lyricStaff(score, track);
	settings.display.notationStaffPaddingBottom = room;
	settings.display.lastNotationStaffPaddingBottom = room;
	settings.display.systemPaddingBottom += roomUnder(false, lyrics ? lyricLines(lyrics).length : 0);

	const renderer = new alphaTab.rendering.ScoreRenderer(settings);
	renderer.width = width;
	renderer.error.on((error) => {
		throw error;
	});
	const { JsonConverter } = alphaTab.model;
	const copy = JsonConverter.jsObjectToScore(JsonConverter.scoreToJsObject(score), settings);
	renderer.renderScore(copy, [track]);
	const lookup = alphaTab.rendering.BoundsLookup.fromJson(renderer.boundsLookup!.toJson(), score)!;
	return { lookup, overlay: readOverlay(lookup, { scale: 1, room, lyrics, wordWidth }) };
}
