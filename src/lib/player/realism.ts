// Playing realism for the synthesizer. alphaTab plays every note with its
// track's sound and cuts it at its written length; this rewrites the MIDI it
// generated so that
//
// - the bends of notes that ties and legato slides carry on to bend the note
//   that sounds them, and vibratos keep a guitarist's rate and bend only up
//   (bends.ts);
// - palm-muted, dead and harmonic notes play the technique sounds Tabster's
//   SoundFont holds for their program, in banks of their own
//   (scripts/sounds/build.ts): the channel switches to the bank just for the
//   note's start, so the other notes of a chord and the mixer are untouched;
// - hammered-on, pulled-off and tapped notes and the later notes of a trill
//   play their string's own sound, and tell the synthesizer which note it
//   carries on from (effects/slur.ts);
// - a note the SoundFont holds several takes of plays the one performance.ts
//   picks, in the same way: each take is a bank;
// - a chord's strings start one after the other, as a pick crosses them, the
//   keys of a chord on a piano a few milliseconds apart, and every note is
//   struck a little harder or softer than the last (performance.ts): only
//   ever later than written, so that a note still sounds when playback starts
//   or loops at its beat;
// - notes sound on while the sustain pedal is down, to where it is lifted:
//   alphaTab draws the pedal and plays nothing for it;
// - drum hits get a drummer's accents (drum-feel.ts);
// - notes on clean and acoustic guitars ring until their string plays again,
//   a rest, a slap on the dead strings, or the end of the bar, as a real
//   guitar's do; a note held on by ties or legato slides rings from the last
//   of them;
// - each channel says which track it belongs to, for the synthesizer's effects
//   (effects/hook.ts): alphaTab plays a track's bent notes on a second channel;
// - a track plays its program whatever sound bank its file names: the
//   SoundFont's banks are its own takes and technique sounds, and alphaTab's
//   synthesizer plays nothing for a bank a SoundFont lacks.
//
// Each note-on is traced back to its note through the tick lookup: the bar
// it falls in (repeats played out), the beats of the track that owns its
// channel, and its key. One the lookup cannot place stays as alphaTab made it.
//
// Pure (no DOM): used for playback (the API's midiLoad) and audio exports
// (synth-export.ts), so it imports alphaTab's core module, as that does.

import * as alphaTab from '@coderline/alphatab/core';
import {
	CONTROLLERS,
	DRUM_CHANNEL,
	isKit,
	KITS,
	SLUR_FROM,
	STRING_SOUNDS,
	type Extra,
	type Kit,
	type Slur,
	type StringSound,
	type TrackSound
} from './banks';
import { barOf, bendsOf, chainOf, rewriteBends, type TempoAt } from './bends';
import { feelDrums } from './drum-feel';
import { familyOf, touchOf, touchSensitive, type Family } from './families';
import { Performer, type Chord } from './performance';
import { openingProgram } from './program';
import { playedBar } from './simile';

type Beat = alphaTab.model.Beat;
type Note = alphaTab.model.Note;
type Track = alphaTab.model.Track;
type MidiEvent = alphaTab.midi.MidiEvent;
type BarLookup = alphaTab.midi.MasterBarTickLookup;

export type Technique = 'palmMute' | 'dead' | 'harmonic' | 'legato';
/** The techniques the SoundFont has sounds for: what the fretting hand sounds plays the plain one. */
type Sampled = Exclude<Technique, 'legato'>;

/** A program's sounds in Tabster's SoundFont beyond its own, in bank 0. */
export interface ProgramSounds {
	/** Seconds each take of a note lasts at most, the first being bank 0's; absent for a single take. */
	readonly tails?: readonly number[];
	/**
	 * The bank of each take of the plain sound and of each technique sound it
	 * has. A sound with fewer takes than the program plays its first for the rest.
	 */
	readonly banks: Readonly<Partial<Record<'plain' | Sampled, readonly number[]>>>;
	/** Seconds each take of a technique sound recorded as such lasts: it has takes of its own, not the program's. */
	readonly recorded?: Readonly<Partial<Record<Sampled, readonly number[]>>>;
	/**
	 * The lowest velocity of each layer of samples above its softest, when it
	 * has several: a note struck harder or softer than written stays in the
	 * layer of its written dynamic.
	 */
	readonly layers?: readonly number[];
	/**
	 * The sounds a track may be told to play in the program's place (banks.ts
	 * `EXTRAS`), each with the bank and length of each of its takes and its own
	 * layers. Its muted and dead notes and its harmonics are the program's own.
	 */
	readonly extras?: Readonly<
		Partial<
			Record<
				Extra,
				{
					readonly tails: readonly number[];
					readonly banks: readonly number[];
					readonly layers?: readonly number[];
				}
			>
		>
	>;
}

/** The sounds of each program that has any (sound-set.ts `SOUNDS`). */
export type SoundTable = Readonly<Record<number, ProgramSounds>>;

/** The sound of each track that is told one, by the track's index. */
export type TrackSounds = Readonly<Record<number, TrackSound | null | undefined>>;

/** The sounds a string track of this program may be told to play: those the SoundFont has for it. */
export function soundsOf(program: number, sounds: SoundTable): StringSound[] {
	const extras = (sounds[program] as ProgramSounds | undefined)?.extras ?? {};
	return STRING_SOUNDS.filter((sound) =>
		sound === 'twelve' ? extras.unison && extras.octave : extras[sound]
	);
}

/** The open strings of the instruments a track's tuning tells from a guitar, from the highest: a ukulele (its fourth string high or low) and a mandolin. */
const TUNINGS: readonly (readonly [StringSound, readonly number[]])[] = [
	['ukulele', [69, 64, 60, 67]],
	['ukulele', [69, 64, 60, 55]],
	['unison', [76, 69, 62, 55]]
];

/** What a track's name tells of its instrument. */
const NAMES: readonly (readonly [StringSound, RegExp])[] = [
	['twelve', /\b(12|twelve)[\s-]*str/i],
	['unison', /mandolin/i],
	['ukulele', /ukulele|\buke\b/i]
];

/** What a drum track's name tells of its kit. */
const KIT_NAMES: readonly (readonly [Kit, RegExp])[] = [
	['brush', /\bbrush/i],
	['jazz', /\bjazz/i]
];

/**
 * The sound a track plays: its program's own, unless its name or its strings'
 * tuning say it is a twelve-string guitar, a mandolin or a ukulele and the
 * SoundFont has that sound for the program it starts with. A drum track plays
 * the kit its file says, unless its name says brushes or jazz.
 */
export function usualSound(track: Track, sounds: SoundTable): TrackSound | null {
	if (track.isPercussion) return KIT_NAMES.find(([, name]) => name.test(track.name))?.[0] ?? null;
	const tuning = track.staves[0]?.tuning ?? [];
	const found =
		NAMES.find(([, name]) => name.test(track.name))?.[0] ??
		TUNINGS.find(
			([, strings]) =>
				strings.length === tuning.length && strings.every((key, i) => key === tuning[i])
		)?.[0];
	if (!found) return null;
	return soundsOf(openingProgram(track), sounds).includes(found) ? found : null;
}

/** Every track's usual sound (`usualSound`). */
export function usualSounds(score: alphaTab.model.Score, sounds: SoundTable): TrackSounds {
	return Object.fromEntries(score.tracks.map((track) => [track.index, usualSound(track, sounds)]));
}

/** alphaTab's MIDI ticks per quarter note. */
const QUARTER = 960;
/** How much softer alphaTab plays a note for each dynamic it is under another, in velocity. */
const DYNAMIC = 16;

/** The instruments whose strings a finger can hammer on to or pull off. */
const SLURRED: ReadonlySet<Family> = new Set(['guitar', 'bass', 'plucked']);

/** Programs whose notes ring on: nylon, steel, jazz and clean electric guitars. */
export const RINGING_PROGRAMS: ReadonlySet<number> = new Set([24, 25, 26, 27]);

/** A note-on traced back to the note it plays, in one pass of its bar. */
export interface Played {
	note: Note;
	beat: Beat;
	bar: BarLookup;
}

/** The technique sound a note asks for, if any. */
export function techniqueOf(note: Note): Technique | null {
	if (note.isDead) return 'dead';
	if (note.harmonicType !== alphaTab.model.HarmonicType.None) return 'harmonic';
	if (note.isPalmMute) return 'palmMute';
	// Sounded by the fretting hand, or by a finger of the other on the fretboard: not picked.
	if (note.isHammerPullDestination || note.isLeftHandTapped || note.beat.tap) return 'legato';
	return null;
}

/**
 * The programs a MIDI file changes to on its melodic channels: those alphaTab's
 * synthesizer decodes the samples of, in every bank.
 */
export function programsOf(midi: alphaTab.midi.MidiFile): Set<number> {
	const programs = new Set<number>();
	for (const event of midi.events) {
		if (event instanceof alphaTab.midi.ProgramChangeEvent && event.channel !== DRUM_CHANNEL)
			programs.add(event.program);
	}
	return programs;
}

/**
 * The kits a MIDI file changes to on the drum channel, by their programs:
 * those its tracks say and those they are told to play (`rewriteMidi`).
 */
export function kitsOf(midi: alphaTab.midi.MidiFile): Set<number> {
	const kits = new Set<number>();
	for (const event of midi.events) {
		if (event instanceof alphaTab.midi.ProgramChangeEvent && event.channel === DRUM_CHANNEL)
			kits.add(event.program);
	}
	return kits;
}

/**
 * Rewrites a MIDI file alphaTab generated for `score` (with `lookup`, its
 * generator's tick lookup). `trackSounds` says which tracks play another
 * sound than their program's, or another kit than their file's.
 */
export function rewriteMidi(
	midi: alphaTab.midi.MidiFile,
	score: alphaTab.model.Score,
	lookup: alphaTab.midi.MidiTickLookup,
	sounds: SoundTable,
	trackSounds: TrackSounds = {}
): void {
	const owners = new Map<number, Track>();
	const drums = new Set<number>();
	/** The program of the kit each drum track is told to play, by the track's index. */
	const kits = new Map<number, number>();
	for (const track of score.tracks) {
		const { primaryChannel, secondaryChannel } = track.playbackInfo;
		if (track.isPercussion) {
			drums.add(primaryChannel).add(secondaryChannel);
			const told = trackSounds[track.index];
			if (told && isKit(told)) kits.set(track.index, KITS[told]);
			continue;
		}
		owners.set(primaryChannel, track);
		owners.set(secondaryChannel, track);
	}
	const tempos = midi.events.filter(
		(event): event is alphaTab.midi.TempoChangeEvent =>
			event instanceof alphaTab.midi.TempoChangeEvent
	);
	const tempoAt = (tick: number) =>
		tempos.findLast((tempo) => tempo.tick <= tick)?.beatsPerMinute ?? score.tempo;
	/** Seconds from one MIDI tick to a later one, at full speed. */
	const seconds = (from: number, to: number) => {
		let sum = 0;
		let at = from;
		for (const tempo of tempos) {
			if (tempo.tick <= at) continue;
			if (tempo.tick >= to) break;
			sum += ((tempo.tick - at) / QUARTER) * (60 / tempoAt(at));
			at = tempo.tick;
		}
		return sum + ((to - at) / QUARTER) * (60 / tempoAt(at));
	};
	const performers = new Map(score.tracks.map((track) => [track, new Performer(track.index)]));
	const pedals = new Map<Track, Span[]>();
	for (const track of owners.values()) {
		const spans = pedalSpans(track, lookup.masterBars);
		if (spans.length > 0) pedals.set(track, spans);
	}
	const context: Context = {
		tickShift: midi.tickShift,
		owners,
		lookup,
		sounds,
		tempoAt,
		seconds,
		performers,
		pedals,
		trackSounds
	};
	midi.tracks.forEach((track, index) => {
		for (const event of track.events) {
			// A drum track told a kit plays it wherever its file names one.
			if (event instanceof alphaTab.midi.ProgramChangeEvent && event.channel === DRUM_CHANNEL)
				event.program = kits.get(event.track) ?? event.program;
			if (event instanceof alphaTab.midi.ControlChangeEvent && owners.has(event.channel)) {
				const { BankSelectCoarse, BankSelectFine } = alphaTab.midi.ControllerType;
				if (event.controller === BankSelectCoarse || event.controller === BankSelectFine)
					event.value = 0;
			}
		}
		feelDrums(track.events, drums, lookup.masterBars, midi.tickShift);
		const events = rewriteEvents(track.events, context);
		track.events.length = 0;
		if (index === 0) track.events.push(...busEvents(score), ...kitEvents(score, kits));
		for (const event of events) track.events.push(event);
	});
}

/** Each channel of each track told, before anything plays, which channel its track's sound gathers on. */
function busEvents(score: alphaTab.model.Score): MidiEvent[] {
	return score.tracks.flatMap((track) => {
		const { primaryChannel, secondaryChannel } = track.playbackInfo;
		return [...new Set([primaryChannel, secondaryChannel])].map(
			(channel) =>
				new alphaTab.midi.ControlChangeEvent(
					track.index,
					0,
					channel,
					CONTROLLERS.bus as alphaTab.midi.ControllerType,
					primaryChannel
				)
		);
	});
}

/**
 * Each drum track told its kit, before anything plays: they have a channel
 * each in the synthesizer (banks.ts `DRUM_TRACKS`), and alphaTab, which
 * counts on one for all, leaves out a kit that another of them has set.
 */
function kitEvents(score: alphaTab.model.Score, kits: ReadonlyMap<number, number>): MidiEvent[] {
	return score.tracks
		.filter((track) => track.playbackInfo.primaryChannel === DRUM_CHANNEL)
		.map(
			({ index, playbackInfo }) =>
				new alphaTab.midi.ProgramChangeEvent(
					index,
					0,
					DRUM_CHANNEL,
					kits.get(index) ?? playbackInfo.program
				)
		);
}

/** What rewriting a track's events needs to know of the song. */
interface Context {
	tickShift: number;
	/** The track each melodic channel belongs to. */
	owners: Map<number, Track>;
	lookup: alphaTab.midi.MidiTickLookup;
	sounds: SoundTable;
	tempoAt: TempoAt;
	seconds: (from: number, to: number) => number;
	performers: Map<Track, Performer>;
	/** The spans each track's sustain pedal is down for, of the tracks that have one. */
	pedals: Map<Track, Span[]>;
	trackSounds: TrackSounds;
}

/** From one tick of the score to another, as the bars play. */
type Span = readonly [from: number, to: number];

/**
 * The spans a track's sustain pedal is down for, in the order its bars play.
 * A jump (a repeat, a coda) lifts it, unless the bar it lands in holds it on.
 */
function pedalSpans(track: Track, bars: readonly BarLookup[]): Span[] {
	const spans: [number, number][] = [];
	const add = (from: number, to: number) => {
		const last = spans[spans.length - 1];
		if (last && last[1] === from) last[1] = to;
		else if (to > from) spans.push([from, to]);
	};
	for (const staff of track.staves) {
		if (!staff.bars.some((bar) => bar.sustainPedals.length > 0)) continue;
		let down: number | null = null;
		let last: BarLookup | null = null;
		for (const bar of bars) {
			if (down !== null && last && bar.masterBar.index !== last.masterBar.index + 1) {
				add(down, bar.start);
				down = null;
			}
			const written = staff.bars[bar.masterBar.index] as alphaTab.model.Bar | undefined;
			// A bar that repeats another works the pedal as that one does, unless
			// it says itself what the pedal does (alphaTab marks it held on there).
			const markers = written?.sustainPedals.length
				? written.sustainPedals
				: written && playedBar(written).sustainPedals;
			for (const marker of markers ?? []) {
				const tick = bar.start + Math.round(marker.ratioPosition * (bar.end - bar.start));
				if (marker.pedalType !== alphaTab.model.SustainPedalMarkerType.Up) down ??= tick;
				else if (down !== null) {
					add(down, tick);
					down = null;
				}
			}
			last = bar;
		}
		if (down !== null && last) add(down, last.end);
	}
	return spans;
}

function rewriteEvents(events: readonly MidiEvent[], context: Context): MidiEvent[] {
	const { tickShift, owners, lookup, sounds, tempoAt, seconds, performers, pedals } = context;
	const { trackSounds } = context;
	const traced = new Map<alphaTab.midi.NoteOnEvent, Played>();
	/** The note-ons of the beats slapped on dead strings. */
	const slaps = new Set<MidiEvent>();
	for (const event of events) {
		if (!(event instanceof alphaTab.midi.NoteOnEvent) || event.noteVelocity === 0) continue;
		const track = owners.get(event.channel);
		const played = track && find(lookup, track, event.tick - tickShift, event.noteKey);
		if (played === 'slap') slaps.add(event);
		else if (played) traced.set(event, played);
	}
	events = rewriteBends(events, traced, tickShift, tempoAt);

	const programs = new Map<number, number>();
	/** Bank and program to switch to around a note-on, by its index. */
	const switches = new Map<number, { bank: number; program: number }>();
	/** The notes the fretting hand sounds: how, and the key their string sounded before less their own (null: none). */
	const slurs = new Map<number, { kind: Slur; up: number | null }>();
	/** The note-on each string sounded last, by its index, for each track. */
	const sounding = new Map<Track, Map<number, number>>();
	/** Note-offs moved later, which go before anything else at their new tick. */
	const moved = new Set<MidiEvent>();
	/** The trills that have started, by note and pass of its bar: their later notes are not picked. */
	const trilling = new Set<string>();

	events.forEach((event, index) => {
		if (event instanceof alphaTab.midi.ProgramChangeEvent) {
			programs.set(event.channel, event.program);
		} else if (event instanceof alphaTab.midi.NoteOnEvent && event.noteVelocity > 0) {
			const pedal = pedals.get(owners.get(event.channel)!);
			if (pedal) sustain(events, index, pedal, tickShift, moved);
			const program = programs.get(event.channel) ?? 0;
			const dead = slaps.has(event) && (sounds[program] as ProgramSounds | undefined)?.banks.dead;
			if (dead) switches.set(index, { bank: dead[0], program });
			const played = traced.get(event);
			if (!played) return;
			const end = (RINGING_PROGRAMS.has(program) ? ringEnd(played) : null) ?? muteEnd(played);
			if (end !== null) ring(events, index, end + tickShift, moved);
			const { note, beat, bar } = played;
			const performer = performers.get(note.beat.voice.bar.staff.track)!;
			const off = noteOff(events, index)?.tick ?? event.tick;
			const trill = `${bar.start}:${note.id}`;
			const picked = !note.isTrill || !trilling.has(trill);
			trilling.add(trill);
			const mine = sounds[program] as ProgramSounds | undefined;
			const family = familyOf(program);
			const touch = touchOf(family);
			/** The velocity layers of the sound the note plays. */
			let layers = mine?.layers;
			const sound = techniqueOf(note) ?? (picked ? 'plain' : 'legato');
			let slur: { kind: Slur; up: number | null } | null = null;
			if (note.isStringed) {
				const track = note.beat.voice.bar.staff.track;
				const strings = sounding.get(track) ?? new Map<number, number>();
				sounding.set(track, strings);
				const last = strings.get(note.string);
				strings.set(note.string, index);
				if (sound === 'legato' && SLURRED.has(family)) {
					const before = last === undefined ? null : (events[last] as alphaTab.midi.NoteOnEvent);
					const rings = before && (noteOff(events, last!)?.tick ?? 0) >= event.tick;
					const up = rings ? before.noteKey - event.noteKey : null;
					const origin = note.isTrill ? undefined : note.hammerPullOrigin;
					const falls = origin ? note.realValue < origin.realValue : (up ?? 0) > 0;
					slur = { kind: beat.tap ? 'hammer' : falls && up !== null ? 'pull' : 'hammer', up };
					slurs.set(index, slur);
				}
			}
			if (mine) {
				// What the fretting hand sounds goes on with the string's own sound.
				const kind = sound === 'legato' ? 'plain' : sound;
				const told = trackSounds[note.beat.voice.bar.staff.track.index];
				const other =
					kind === 'plain' && told && !isKit(told) ? mine.extras?.[extraOf(told, note)] : undefined;
				const takes = other ? other.banks : mine.banks[kind];
				const tails = other
					? other.tails
					: (kind !== 'plain' && mine.recorded?.[kind]) || mine.tails;
				if (other) layers = other.layers;
				const take = tails
					? performer.take(
							note.isStringed ? note.string : -event.noteKey,
							event.tick - tickShift,
							seconds(event.tick, off),
							tails,
							!!slur && slur.up !== null
						)
					: 0;
				const bank = takes?.[take] ?? takes?.[0] ?? 0;
				if (bank !== 0) switches.set(index, { bank, program });
			}
			// The hand: last, so that everything above saw the note where it is written.
			const tick = event.tick - tickShift;
			/** What tells the note from the others of its beat: its string, or its key. */
			const place = note.isStringed ? note.string : -event.noteKey;
			const chord =
				picked && !slur && touch === 'strummed' && note.isStringed
					? chordOf(played, tick, (ticks) => seconds(event.tick, event.tick + ticks))
					: null;
			let stroke = { delay: 0, gain: 0 };
			if (chord) stroke = performer.strum(chord, note.string);
			else if (picked && touch === 'struck' && struckTogether(beat)) {
				stroke.delay = performer.spread(place, tick);
			}
			if (!touchSensitive(family)) return;
			const gain =
				stroke.gain + performer.strength(place, tick, beat.playbackStart === 0, !!chord?.up);
			// alphaTab plays a hammered note a dynamic softer; here the string it sounds on says how loud.
			const slack = note.isHammerPullDestination && slur ? DYNAMIC : 0;
			event.noteVelocity = struck(Math.min(127, event.noteVelocity + slack), gain, layers);
			// Its own bends are written from its beat on: it stays with them.
			if (stroke.delay === 0 || bendsOf(note) || beat.hasWhammyBar) return;
			const ticks = Math.round((stroke.delay * tempoAt(event.tick) * QUARTER) / 60);
			event.tick += Math.min(ticks, Math.floor((off - event.tick) / 2));
		}
	});

	const out: { event: MidiEvent; order: number }[] = [];
	const add = (event: MidiEvent) => {
		out.push({ event, order: moved.has(event) ? -1 : out.length });
	};
	events.forEach((event, index) => {
		const change = switches.get(index);
		const slur = slurs.get(index);
		const on = event as alphaTab.midi.NoteOnEvent;
		if (change) select(on, change.bank, change.program).forEach(add);
		if (slur) {
			add(
				new alphaTab.midi.ControlChangeEvent(
					on.track,
					on.tick,
					on.channel,
					CONTROLLERS[slur.kind] as alphaTab.midi.ControllerType,
					slur.up === null ? 0 : Math.max(1, Math.min(127, SLUR_FROM + slur.up))
				)
			);
		}
		add(event);
		if (change) select(on, 0, change.program).forEach(add);
	});
	return out
		.sort((a, b) => a.event.tick - b.event.tick || a.order - b.order)
		.map((item) => item.event);
}

/** The sound of banks.ts `EXTRAS` a note plays on a track told to play another sound than its program's. */
function extraOf(told: StringSound, note: Note): Extra {
	if (told !== 'twelve') return told;
	// alphaTab counts strings from the lowest: all but the two highest are an octave apart.
	const strings = note.beat.voice.bar.staff.tuning.length;
	return note.isStringed && note.string <= strings - 2 ? 'octave' : 'unison';
}

/** A bank select and program change on a note-on's channel, at its tick. */
function select(on: alphaTab.midi.NoteOnEvent, bank: number, program: number): MidiEvent[] {
	return [
		new alphaTab.midi.ControlChangeEvent(
			on.track,
			on.tick,
			on.channel,
			alphaTab.midi.ControllerType.BankSelectCoarse,
			bank
		),
		new alphaTab.midi.ProgramChangeEvent(on.track, on.tick, on.channel, program)
	];
}

/**
 * The note a note-on at `tick` (the score's ticks) plays on a track, if the
 * lookup can tell, or 'slap' for a beat slapped on dead strings: that has no
 * notes, and alphaTab plays each of the open strings for it.
 */
function find(
	lookup: alphaTab.midi.MidiTickLookup,
	track: Track,
	tick: number,
	key: number
): Played | 'slap' | null {
	const bars = lookup.masterBars;
	let low = 0;
	let high = bars.length;
	while (low < high) {
		const middle = (low + high) >> 1;
		if (bars[middle].start <= tick) low = middle + 1;
		else high = middle;
	}
	let best: Played | 'slap' | null = null;
	let bestDistance = Infinity;
	// The bar the tick falls in, and the next one: a grace note before its
	// bar's first beat sounds before the bar starts.
	for (const bar of [bars[low - 1], bars[low]]) {
		if (!bar) continue;
		for (const staff of track.staves) {
			const written = staff.bars[bar.masterBar.index] as alphaTab.model.Bar | undefined;
			for (const voice of written ? playedBar(written).voices : []) {
				for (const beat of voice.beats) {
					if (beat.isRest) continue;
					// A brush, triplet feel or grace note moves a note-on within its beat's span.
					const distance = tick - (bar.start + beat.playbackStart);
					if (Math.abs(distance) >= Math.max(beat.playbackDuration, 1)) continue;
					if (beat.deadSlapped) {
						if (Math.abs(distance) >= bestDistance || !staff.tuning.includes(key)) continue;
						best = 'slap';
						bestDistance = Math.abs(distance);
						continue;
					}
					for (const note of beat.notes) {
						if (Math.abs(distance) >= bestDistance) continue;
						// A trill plays its note and the one it trills with, turn about.
						const trilled = note.isTrill && note.stringTuning + note.trillFret === key;
						if (note.calculateRealValue(false, true) !== key && !trilled) continue;
						best = { note, beat, bar };
						bestDistance = Math.abs(distance);
					}
				}
			}
		}
	}
	return best;
}

/** The notes of a beat a pick strikes: those on a string that do not carry on a tied one. */
const strings = (beat: Beat) =>
	beat.notes.filter((note) => note.isStringed && !note.isTieDestination);

/**
 * Whether a beat is a chord a hand strums as it likes: one with no stroke
 * written out for it (a brush or an arpeggio, which alphaTab plays itself, a
 * rasgueado, tremolo picking, a trill, a grace beat).
 */
function strummed(beat: Beat): boolean {
	return (
		!beat.isRest &&
		beat.graceType === alphaTab.model.GraceType.None &&
		beat.brushType === alphaTab.model.BrushType.None &&
		!beat.isTremolo &&
		!beat.hasRasgueado &&
		!beat.notes.some((note) => note.isTrill) &&
		strings(beat).length >= 2
	);
}

/** Whether a beat is a chord hands strike as written: several keys at once, no stroke or roll written out for them. */
const struckTogether = (beat: Beat) =>
	beat.graceType === alphaTab.model.GraceType.None &&
	beat.brushType === alphaTab.model.BrushType.None &&
	!beat.isTremolo &&
	beat.notes.filter((note) => !note.isTieDestination).length >= 2;

/** The strings from which a chord is one of a strumming hand's, when the chords beside it are too. */
const STRUMMING = 3;
/** The ticks between chords up to which the hand comes back up on every other one: eighths. Slower chords are all struck down. */
const SWUNG = QUARTER / 2;

/**
 * A note's chord as a hand strums it (performance.ts), if it does. A chord
 * with others beside it is one of a run: the hand goes down and up in time,
 * and in eighths or faster strikes down on the count and up between, unless
 * the tab says how.
 */
function chordOf(
	{ beat }: Played,
	tick: number,
	secondsOf: (ticks: number) => number
): Chord | null {
	if (!strummed(beat)) return null;
	const struckStrings = strings(beat).map((note) => note.string);
	const run = (other: Beat | null) =>
		other && other.voice === beat.voice && strummed(other) && strings(other).length >= STRUMMING;
	const gaps = [beat.previousBeat, beat.nextBeat]
		.filter((other) => struckStrings.length >= STRUMMING && run(other))
		.map((other) => Math.abs(other!.playbackStart - beat.playbackStart))
		.filter((gap) => gap > 0);
	const gap = gaps.length > 0 ? Math.min(...gaps) : 0;
	const { Up, Down } = alphaTab.model.PickStroke;
	const up =
		beat.pickStroke === Up ||
		(beat.pickStroke !== Down &&
			gap > 0 &&
			gap <= SWUNG &&
			Math.round(beat.playbackStart / gap) % 2 === 1);
	return { tick, strings: struckStrings, spacing: gap > 0 ? secondsOf(gap) : 0, up };
}

/**
 * A velocity some decibels louder (alphaTab's synthesizer plays a velocity as
 * a gain), kept within the layer of samples it is in (`layers`, the lowest
 * velocity of each above the softest): harder or softer, but the same layer.
 */
function struck(velocity: number, decibels: number, layers: readonly number[] = []): number {
	const moved = Math.round(velocity * 10 ** (decibels / 20));
	const min = layers.findLast((from) => from <= velocity) ?? 1;
	const max = (layers.find((from) => from > velocity) ?? 128) - 1;
	return Math.max(min, Math.min(max, moved));
}

/**
 * Where a plainly picked note stops ringing, in the score's ticks: when its
 * voice next plays its string, slaps the dead strings or rests, else at the
 * end of its bar. A note
 * that ties or legato slides carry on rings from the chain's last note. Null
 * for notes whose length is part of how they are played (dead, staccato, let
 * ring, bent, slid off, trilled, tremolo picked, strummed rasgueado), and for
 * notes on a beat with a whammy bar or vibrato, whose bends move the whole
 * channel and so would bend a note still ringing from it.
 */
function ringEnd({ note, bar }: Played): number | null {
	const chain = chainOf(note);
	const { None, Legato } = alphaTab.model.SlideOutType;
	const held = chain.every(
		(link, i) =>
			!link.isDead &&
			!link.isStaccato &&
			!link.isLetRing &&
			!link.hasBend &&
			(link.slideOutType === None ||
				(link.slideOutType === Legato && chain[i + 1] === link.slideTarget)) &&
			!link.isTrill &&
			!link.beat.isTremolo &&
			!link.beat.hasRasgueado &&
			!link.beat.hasWhammyBar &&
			link.beat.vibrato === alphaTab.model.VibratoType.None &&
			link.isStringed
	);
	const last = chain[chain.length - 1];
	const lastBar = held ? barOf(bar, last) : null;
	if (!lastBar) return null;
	const beat = last.beat;
	for (let next = beat.nextBeat; next && next.voice === beat.voice; next = next.nextBeat) {
		if (next.isRest || next.deadSlapped || next.hasNoteOnString(last.string))
			return lastBar.start + next.playbackStart;
	}
	return lastBar.end;
}

/**
 * Where a palm-muted note is let go, in the score's ticks: at the end of its
 * written length, that of the last note tied to it. alphaTab ends every one
 * after a twelfth of a second, which cuts a low string's off in its first
 * swings: the palm damps a string, and does not stop it. Null for any other
 * note, and for a staccato one.
 */
function muteEnd({ note, bar }: Played): number | null {
	if (!note.isPalmMute || note.isDead || note.isStaccato) return null;
	const chain = chainOf(note);
	const last = chain[chain.length - 1];
	const lastBar = barOf(bar, last);
	return lastBar && lastBar.start + last.beat.playbackStart + last.beat.playbackDuration;
}

/** The event that ends the note the note-on at `index` starts, if any does: its channel's next note-off of its key. */
function noteOff(events: readonly MidiEvent[], index: number): alphaTab.midi.NoteEvent | null {
	const on = events[index] as alphaTab.midi.NoteOnEvent;
	for (let i = index + 1; i < events.length; i++) {
		const event = events[i];
		if (!(event instanceof alphaTab.midi.NoteEvent)) continue;
		if (event.channel !== on.channel || event.noteKey !== on.noteKey) continue;
		if (event instanceof alphaTab.midi.NoteOffEvent || event.noteVelocity === 0) return event;
	}
	return null;
}

/**
 * Lets the note the note-on at `index` starts sound on while the sustain
 * pedal holds it: if it ends within one of the pedal's `spans` (the score's
 * ticks), it ends where the pedal is lifted, or where its key is struck again.
 */
function sustain(
	events: readonly MidiEvent[],
	index: number,
	spans: readonly Span[],
	tickShift: number,
	moved: Set<MidiEvent>
) {
	const on = events[index] as alphaTab.midi.NoteOnEvent;
	let off: alphaTab.midi.NoteEvent | null = null;
	let end = Infinity;
	for (let i = index + 1; i < events.length; i++) {
		const event = events[i];
		// Events stand in the order alphaTab wrote them: one moved later is no sign that the rest are.
		if (off && !moved.has(event) && event.tick > end) break;
		if (!(event instanceof alphaTab.midi.NoteEvent)) continue;
		if (event.channel !== on.channel || event.noteKey !== on.noteKey) continue;
		const isOff = event instanceof alphaTab.midi.NoteOffEvent || event.noteVelocity === 0;
		if (off) {
			if (!isOff) end = Math.min(end, event.tick);
			break;
		}
		if (!isOff) return;
		const tick = event.tick - tickShift;
		// One that ends as the pedal goes down is not caught by it.
		const span = spans.find(([from, to]) => from < tick && tick < to);
		if (!span) return;
		off = event;
		end = span[1] + tickShift;
	}
	if (off && end > off.tick) {
		off.tick = end;
		moved.add(off);
	}
}

/**
 * Moves the note-off of the note-on at `index` to `end`, when that is later,
 * but not past the channel's next note-on of the same key: a note-off ends
 * every voice of its key on the channel.
 */
function ring(events: readonly MidiEvent[], index: number, end: number, moved: Set<MidiEvent>) {
	const on = events[index] as alphaTab.midi.NoteOnEvent;
	let off: alphaTab.midi.NoteEvent | null = null;
	let limit = end;
	for (let i = index + 1; i < events.length; i++) {
		const event = events[i];
		// Events stand in the order alphaTab wrote them: one moved later is no sign that the rest are.
		if (!moved.has(event) && event.tick > limit) break;
		if (!(event instanceof alphaTab.midi.NoteEvent)) continue;
		if (event.channel !== on.channel || event.noteKey !== on.noteKey) continue;
		const isOff = event instanceof alphaTab.midi.NoteOffEvent || event.noteVelocity === 0;
		if (isOff && !off) off = event;
		else if (!isOff) limit = Math.min(limit, event.tick);
	}
	if (off && limit > off.tick) {
		off.tick = limit;
		moved.add(off);
	}
}
