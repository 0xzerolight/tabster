// Helpers for the tests of the player's MIDI (realism.ts, bends.ts): the MIDI
// alphaTab's player makes for a one-track alphaTex tab, rewritten as playback
// rewrites it, and what the synthesizer then plays. For the tests of what
// the page draws over the notation, where alphaTab puts the bars and beats.
// And for the tests of its effects (effects/hook*.test.ts): songs rendered
// with Tabster's sounds.

import * as alphaTab from '@coderline/alphatab';
import { readFileSync } from 'node:fs';
import { DRUM_CHANNEL, DRUM_TRACKS, type TrackSound } from './banks';
import { BEND_CENTRE, SEMITONE, WHEEL_CENTRE, WHEEL_SEMITONE } from './bends';
import { silentOutput } from './effects/hook';
import { lyricLines, lyricStaff } from './lyrics';
import { readOverlay, roomUnder, showsRhythmRow, type Overlay } from './overlay';
import { applyLettering, HIDDEN_ELEMENTS } from './paper';
import { rewriteMidi, type SoundTable, type TrackSounds } from './realism';
import { SOUNDFONT, SOUNDS as TABSTER_SOUNDS } from './sound-set';
import { ALL_KEYS, readShake, SHAKE_CONTROLLER, Shaking, type Shake } from './moves';
import { songExporter, type SongExporter } from './synth-export';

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
	const score = alphaTab.importer.ScoreLoader.loadAlphaTex(tex, new alphaTab.Settings());
	return midiOfScore(score, sounds, trackSounds);
}

/** The same for a score. */
export function midiOfScore(
	score: alphaTab.model.Score,
	sounds: SoundTable | null = SOUNDS,
	trackSounds: TrackSounds = {}
): alphaTab.midi.MidiFile {
	const settings = new alphaTab.Settings();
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
	/** By channel, and for drums by track: each drum track has a channel of its own there. */
	const programs = new Map<number, number>();
	const lane = ({ channel, track }: { channel: number; track: number }) =>
		channel === DRUM_CHANNEL ? DRUM_TRACKS + track : channel;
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
		if (event instanceof alphaTab.midi.ProgramChangeEvent) programs.set(lane(event), event.program);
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
				program: programs.get(lane(event)) ?? 0,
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
	/** Each vibrato still shaking (moves.ts), with the tick it started at. */
	const shakes = new Map<string, { shake: Shake; from: number }>();
	const { beatsPerMinute } = midi.events.find(
		(event) => event instanceof alphaTab.midi.TempoChangeEvent
	) as alphaTab.midi.TempoChangeEvent;
	const sounding: { channel: number; key: number }[] = [];
	for (const event of midi.events) {
		if (event.tick - midi.tickShift > tick) break;
		if (event instanceof alphaTab.midi.NoteBendEvent) {
			wheels.set(lane(event.channel, event.noteKey), event.value);
		} else if (event instanceof alphaTab.midi.PitchBendEvent) {
			channels.set(event.channel, event.value);
		} else if (event instanceof alphaTab.midi.ControlChangeEvent) {
			if ((event.controller as number) !== SHAKE_CONTROLLER) continue;
			const shake = readShake(event.value);
			const mine = lane(event.channel, shake.key);
			if (shake.hertz > 0) shakes.set(mine, { shake, from: event.tick - midi.tickShift });
			else shakes.delete(mine);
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
			const shaking =
				shakes.get(lane(note.channel, note.key)) ?? shakes.get(lane(note.channel, ALL_KEYS));
			const shaken = shaking
				? new Shaking(shaking.shake).move(((tick - shaking.from) / Q) * (60 / beatsPerMinute)) / 100
				: 0;
			return Math.round((note.key + own + whole + shaken) * 100) / 100;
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
	{
		track = 0,
		width = 1100,
		noteBounds = false
	}: { track?: number; width?: number; noteBounds?: boolean } = {}
): Drawn {
	const settings = new alphaTab.Settings();
	settings.fillFromJson({
		core: { engine: 'svg', enableLazyLoading: false, includeNoteBounds: noteBounds },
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

// --- Sound -------------------------------------------------------------------

export const SAMPLE_RATE = 44100;

const soundFiles = new Map<string, Uint8Array>();

/** One of the files the app serves its sounds from (sound-files.ts), read once. */
export function soundFile(url: string): Uint8Array {
	let bytes = soundFiles.get(url);
	if (!bytes) {
		bytes = new Uint8Array(readFileSync(new URL(`../../../static${url}`, import.meta.url)));
		soundFiles.set(url, bytes);
	}
	return bytes;
}

/** Every track at full volume and its own pitch. */
export const MIX = {
	sampleRate: SAMPLE_RATE,
	masterVolume: 1,
	trackVolume: new Map<number, number>(),
	trackPitch: new Map<number, number>()
};

/** A distorted guitar's track, up to its bars. */
export const GUITAR = `\\track "Guitar" { instrument 30 }
\\staff { tabs }
\\tuning (E4 B3 G3 D3 A2 E2)
`;
const BASS = `\\track "Bass" { instrument 33 }
\\staff { tabs }
\\tuning (G2 D2 A1 E1)
`;
/** A bar of a guitar over a bass, a bent note among the guitar's. */
export const DUO = `\\tempo 120
${GUITAR}:4 (0.6 2.5 2.4) 5.3{b (0 4)} (3.6 5.5) r |
${BASS}:4 0.4 0.4 3.4 r |`;
/** The same, the guitar an acoustic one: no amp, so nothing but the effects' own doing changes its sound. */
export const ACOUSTIC_DUO = DUO.replace('instrument 30', 'instrument 25');

export function song(alphaTex: string) {
	const settings = new alphaTab.Settings();
	return { settings, score: alphaTab.importer.ScoreLoader.loadAlphaTex(alphaTex, settings) };
}

/** A tab rendered as a download is, with the sounds every song loads; `dry` leaves out the room and the limiter. */
export function exporterOf(alphaTex: string, dry = false, volume = 1): SongExporter {
	const { score, settings } = song(alphaTex);
	return songExporter(
		score,
		settings,
		[soundFile(SOUNDFONT)],
		{ ...MIX, masterVolume: volume },
		TABSTER_SOUNDS,
		{ dry }
	);
}

export function join(chunks: Float32Array[]): Float32Array {
	const out = new Float32Array(chunks.reduce((sum, chunk) => sum + chunk.length, 0));
	let at = 0;
	for (const chunk of chunks) {
		out.set(chunk, at);
		at += chunk.length;
	}
	return out;
}

/** Everything an exporter has left to render: interleaved stereo. */
export function rendered(exporter: SongExporter): Float32Array {
	const chunks: Float32Array[] = [];
	for (let chunk = exporter.render(500); chunk; chunk = exporter.render(500)) {
		chunks.push(chunk.samples);
	}
	return join(chunks);
}

/**
 * alphaTab's player synthesizer, and what it plays from where it is to the
 * end: a request for each buffer the output has room for, as the player's
 * worker makes them. `heard` tells it that the output has played them.
 * `listened` is both as they go on in the browser: the output, once started,
 * asks for half a second ahead, plays for so long, and drops what it has yet
 * to play when it is told to.
 */
export function livePlayer() {
	const chunks: Float32Array[] = [];
	let waiting: Float32Array[] = [];
	let ready = () => {};
	let request = () => {};
	let samplesPlayed: (frames: number) => void = () => {};
	const none = { on: () => () => {}, off: () => {} };
	const output = {
		...silentOutput(SAMPLE_RATE),
		ready: { ...none, on: (handler: () => void) => ((ready = handler), () => {}) },
		sampleRequest: { ...none, on: (handler: () => void) => ((request = handler), () => {}) },
		samplesPlayed: {
			...none,
			on: (handler: (frames: number) => void) => ((samplesPlayed = handler), () => {})
		},
		addSamples: (samples: Float32Array) => {
			chunks.push(samples);
			if (samples.length > 0) waiting.push(samples);
		},
		resetSamples: () => (waiting = [])
	} as unknown as alphaTab.synth.ISynthOutput;
	const synth = new alphaTab.synth.AlphaSynth(output, 500);
	ready();
	/** What it plays from now on, for so many buffers at most. */
	const played = (buffers = Infinity) => {
		const from = chunks.length;
		if (!synth.play()) throw new Error('alphaTab does not play.');
		do request();
		while (chunks[chunks.length - 1].length > 0 && chunks.length - from < buffers);
		return join(chunks.slice(from));
	};
	const heard = (audio: Float32Array) => samplesPlayed(audio.length / 2);
	const listened = (seconds: number) => {
		const heardNow: Float32Array[] = [];
		for (let left = seconds * SAMPLE_RATE; left > 0;) {
			do request();
			while (chunks[chunks.length - 1].length > 0 && waiting.length < 11);
			const next = waiting.shift();
			if (!next) break;
			heardNow.push(next);
			left -= next.length / 2;
			heard(next);
		}
		return join(heardNow);
	};
	return { synth, played, heard, listened };
}

export const peak = (audio: Float32Array) =>
	audio.reduce((max, value) => Math.max(max, Math.abs(value)), 0);

/** The farthest two sounds are apart at any sample. */
export function farthest(a: Float32Array, b: Float32Array): number {
	let most = 0;
	for (let i = 0; i < Math.min(a.length, b.length); i++)
		most = Math.max(most, Math.abs(a[i] - b[i]));
	return most;
}

/** One side of interleaved stereo (0 left, 1 right). */
export const side = (audio: Float32Array, which: number) => audio.filter((_, i) => i % 2 === which);
