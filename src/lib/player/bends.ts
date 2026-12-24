// Per-note pitch bends alphaTab's MIDI sends to a note that does not sound,
// moved to the one that does (realism.ts runs this before its own rewrite),
// and every bend made as smooth as a hand's.
//
// A note reached by a tie or a legato slide plays no note-on of its own: the
// note the chain started from goes on sounding. alphaTab still writes each
// such note's bends (a slide on to the next note, a vibrato, a bend) under its
// own key, and the synthesizer bends notes by channel and key, so a chain of
// legato slides stops at its first target and a target's vibrato is never
// heard. Each link's bends move to the sounding note's channel and key, raised
// by the interval between the two.
//
// Vibrato is written anew: alphaTab times it in ticks, so it shakes faster the
// faster the tab (8 Hz on average in real tabs, where a guitarist's is about
// 5), and swings below the note as far as above it, from the note's first
// moment. Here it keeps a guitarist's rate at any tempo, only bends up from
// the note, as pushing a string does, and starts a moment into the note, once
// the note stands; it runs on through the notes tied to it; and no two notes
// shake quite alike (each differs by where it stands in the tab, so a tab
// sounds the same on every play). That is a fretted string's; a voice, a bow
// and a wind instrument shake around the note, and less far (families.ts).
//
// A slide's glide is as long as a hand takes for its distance, at most:
// alphaTab glides through half of a note that slides on to the next, however
// long the note is.
//
// A whammy bar and a beat's vibrato bend a whole channel: the track's second
// one, where alphaTab plays the notes they start on or a tie carries on to
// them. A note a legato slide carries on to one is moved there here. And
// alphaTab leaves the channel where a dive ends, so a note that starts there
// later first brings it back. Where a bar starts off its rest, alphaTab bends
// both the channel and each note that far: the note's own bend is taken out.
// A legato slide out of a dive has no bends of alphaTab's at all: here the dive
// reaches its depth a glide early, and the finger and the bar both arrive with
// the next note.
//
// Last, every bend is smoothed: alphaTab writes a bend, a slide or a whammy
// bar's dive as steps of a sixth of a semitone, with a corner wherever its
// line turns, and the synthesizer plays each step as a jump. They are written
// again as the line through alphaTab's steps, its corners rounded, in steps
// too small to hear.
//
// The numbers are measured on a guitarist's playing
// (scripts/sounds/reference.ts).
//
// Pure (no DOM): imports alphaTab's core module, as realism.ts does.

import * as alphaTab from '@coderline/alphatab/core';
import { familyOf, type Family } from './families';
import { chance } from './performance';
import type { Played } from './realism';
import { playedBar } from './simile';

type Note = alphaTab.model.Note;
type MidiEvent = alphaTab.midi.MidiEvent;
type NoteBendEvent = alphaTab.midi.NoteBendEvent;
type PitchBendEvent = alphaTab.midi.PitchBendEvent;
type NoteOnEvent = alphaTab.midi.NoteOnEvent;
type BarLookup = alphaTab.midi.MasterBarTickLookup;

/** A per-note bend's value for an unbent note: alphaTab writes its ±16-semitone wheel on a 32-bit scale. */
export const BEND_CENTRE = 2 ** 31;
/** How much a per-note bend's value rises per semitone. */
export const SEMITONE = 2 ** 32 / 32;
/** The pitch wheel's value of a channel that is not bent. */
export const WHEEL_CENTRE = 8192;
/** How much a channel's pitch wheel (a whammy bar's bends) rises per semitone. */
export const WHEEL_SEMITONE = WHEEL_CENTRE / 16;

const { SlideInType, SlideOutType, VibratoType, NoteOrnament } = alphaTab.model;

/** How fast a vibrato shakes and how far, from its lowest pitch to its highest. */
interface Shaking {
	hertz: number;
	semitones: number;
}

/** How fast and how far up each vibrato of a fretted string shakes: a finger can only bend it sharp, */
export const VIBRATO = {
	slight: { hertz: 5.2, semitones: 0.5 },
	wide: { hertz: 5, semitones: 1 }
} as const;
/** and by what share of that one note's differs from another's, at most, either way. */
export const VIBRATO_SPREAD = { hertz: 0.06, semitones: 0.15 } as const;

/**
 * The vibratos of what is not fretted go as far under the note as over it,
 * and less far: a bow's finger rocks, a singer's and a wind player's breath
 * swells. A voice's is the widest, a wind's the narrowest.
 */
export const VIBRATO_AROUND = {
	bowed: { slight: { hertz: 5.6, semitones: 0.35 }, wide: { hertz: 5.8, semitones: 0.6 } },
	voice: { slight: { hertz: 5.3, semitones: 0.5 }, wide: { hertz: 5.5, semitones: 0.9 } },
	wind: { slight: { hertz: 5, semitones: 0.25 }, wide: { hertz: 5, semitones: 0.45 } },
	other: { slight: { hertz: 5.2, semitones: 0.3 }, wide: { hertz: 5.2, semitones: 0.6 } }
} as const;

/** How a family's vibrato shakes, and whether around the note (or up from it). */
export function vibratoOf(family: Family, wide: boolean): Shaking & { around: boolean } {
	const pick = (kind: { slight: Shaking; wide: Shaking }) => (wide ? kind.wide : kind.slight);
	switch (family) {
		case 'guitar':
		case 'bass':
		case 'plucked':
			return { ...pick(VIBRATO), around: false };
		case 'bowed':
		case 'ensemble':
			return { ...pick(VIBRATO_AROUND.bowed), around: true };
		case 'voice':
			return { ...pick(VIBRATO_AROUND.voice), around: true };
		case 'wind':
		case 'brass':
		case 'freeReed':
			return { ...pick(VIBRATO_AROUND.wind), around: true };
		default:
			return { ...pick(VIBRATO_AROUND.other), around: true };
	}
}

/** Seconds a note stands still before its vibrato starts; a short note's starts after a third of it. */
export const VIBRATO_DELAY = 0.3;

/**
 * Seconds a slide glides at most, for each semitone it crosses: one across
 * several takes the root of their number as long (a hand crosses twelve frets
 * in little more than twice the time it takes for two).
 */
export const GLIDE = 0.05;

/**
 * The step a smoothed bend moves by at most, in cents, unless that would need
 * steps closer than `STEP_SECONDS`: the synthesizer moves a pitch once every
 * 64 samples.
 */
const STEP_CENTS = 3;
const STEP_SECONDS = 0.0015;
/** Seconds over which a corner in a bend's line is rounded. */
const CORNER = 0.03;
/** Seconds between two bends above which they are not one line, unless they hold one pitch: alphaTab writes a bend at least every 150 ms. */
const APART = 0.165;

/** alphaTab's MIDI ticks per quarter note. */
const QUARTER = 960;

/** The tempo, in quarter notes per minute, at a MIDI tick. */
export type TempoAt = (tick: number) => number;

/** The notes one note-on plays: its own, then each one a tie or a legato slide carries it on to. */
export function chainOf(note: Note): Note[] {
	const chain = [note];
	for (;;) {
		const last = chain[chain.length - 1];
		const next = last.isTieOrigin
			? last.tieDestination
			: last.slideOutType === SlideOutType.Legato
				? last.slideTarget
				: null;
		if (!next || chain.includes(next)) return chain;
		chain.push(next);
	}
}

/**
 * The lookup of a note's bar as playing on from `from` reaches it, or null
 * when a repeat or an ending jumps elsewhere first.
 */
export function barOf(from: BarLookup, note: Note): BarLookup | null {
	const { staff, index } = note.beat.voice.bar;
	const plays = (bar: BarLookup) => playedBar(staff.bars[bar.masterBar.index]).index;
	let bar = from;
	while (plays(bar) < index) {
		const next = bar.nextMasterBar;
		if (!next || next.masterBar.index <= bar.masterBar.index) return null;
		bar = next;
	}
	return plays(bar) === index ? bar : null;
}

/** Which bends alphaTab writes for a note, as MidiFileGenerator picks them. */
export function bendsOf(note: Note): 'bend' | 'slide' | 'vibrato' | null {
	const beat = note.beat;
	if (restruck(note)) return null;
	if (note.hasBend) return 'bend';
	// A whammy bar bends the whole channel instead.
	if (beat.hasWhammyBar && note.index === 0) return null;
	if (note.slideInType !== SlideInType.None || note.slideOutType !== SlideOutType.None) {
		return 'slide';
	}
	if (note.vibrato !== VibratoType.None) return 'vibrato';
	if (note.isTieDestination && note.tieOrigin?.vibrato !== VibratoType.None) return 'vibrato';
	return null;
}

/** Whether alphaTab plays a note as several strokes, which it writes no bends for. */
function restruck(note: Note): boolean {
	return (
		note.beat.hasRasgueado ||
		note.ornament !== NoteOrnament.None ||
		note.isTrill ||
		note.beat.isTremolo
	);
}

/** Whether alphaTab plays a beat's whammy bar: its first note writes its bends, unless it has its own. */
function movesBar(beat: Note['beat']): boolean {
	const first = beat.notes.at(0);
	return beat.hasWhammyBar && !!first && !first.hasBend && !restruck(first);
}

/** Whether alphaTab bends the track's whole second channel during a beat. */
const bendsChannel = (beat: Note['beat']) => beat.vibrato !== VibratoType.None || movesBar(beat);

/** Whether a note's bends end with one exactly at its end, as a vibrato's and a slide's do. */
function endsOnTime(note: Note): boolean {
	const kind = bendsOf(note);
	if (kind === 'vibrato') return true;
	return (
		kind === 'slide' &&
		note.slideOutType >= SlideOutType.Shift &&
		note.slideOutType <= SlideOutType.OutDown
	);
}

/** The channel's bend for a whammy bar's position, in quarter tones. */
const wheelAt = (position: number) => WHEEL_CENTRE + (position / 2) * WHEEL_SEMITONE;

const laneOf = (channel: number, key: number) => channel * 128 + key;

/** The per-note bends, note-ons and note-offs of each channel and key, in the MIDI's order. */
class Lanes {
	readonly #bends = new Map<number, NoteBendEvent[]>();
	readonly #starts = new Map<number, Set<number>>();
	readonly #ends = new Map<number, number[]>();
	readonly #taken = new Set<NoteBendEvent>();

	constructor(events: readonly MidiEvent[]) {
		for (const event of events) {
			if (event instanceof alphaTab.midi.NoteBendEvent) {
				const lane = laneOf(event.channel, event.noteKey);
				if (!this.#bends.has(lane)) this.#bends.set(lane, []);
				this.#bends.get(lane)!.push(event);
			} else if (event instanceof alphaTab.midi.NoteEvent) {
				const lane = laneOf(event.channel, event.noteKey);
				if (event instanceof alphaTab.midi.NoteOnEvent && event.noteVelocity > 0) {
					this.#starts.set(lane, (this.#starts.get(lane) ?? new Set()).add(event.tick));
				} else {
					if (!this.#ends.has(lane)) this.#ends.set(lane, []);
					this.#ends.get(lane)!.push(event.tick);
				}
			}
		}
	}

	/** When the lane's first note-off after `tick` comes, if one does. */
	endAfter(lane: number, tick: number): number | undefined {
		return this.#ends.get(lane)?.find((end) => end > tick);
	}

	/** The first bend on a lane to a pitch, from `start` up to `end`, that no note has taken. */
	first(lane: number, start: number, end: number, value: number): NoteBendEvent | undefined {
		return this.#bends
			.get(lane)
			?.find(
				(event) =>
					event.tick >= start &&
					event.tick < end &&
					Math.abs(event.value - value) < 1 &&
					!this.#taken.has(event)
			);
	}

	/** Keeps a bend from being taken as any note's. */
	leave(bend: NoteBendEvent): void {
		this.#taken.add(bend);
	}

	/**
	 * A note's bends on a lane, from `start` to `end`. Where another note of
	 * the lane starts in between, it stops: at that tick, alphaTab wrote this
	 * note's last bend first, if it ends on time.
	 */
	take(lane: number, start: number, end: number, onTime: boolean): NoteBendEvent[] {
		const taken: NoteBendEvent[] = [];
		const starts = this.#starts.get(lane);
		for (const event of this.#bends.get(lane) ?? []) {
			if (event.tick < start || this.#taken.has(event)) continue;
			if (event.tick > end) break;
			if (event.tick > start && starts?.has(event.tick)) {
				if (onTime && !taken.some((mine) => mine.tick === event.tick)) taken.push(event);
				break;
			}
			taken.push(event);
		}
		for (const event of taken) this.#taken.add(event);
		return taken;
	}
}

/**
 * Moves each note that a legato slide carries on to a beat that bends the
 * second channel over to that channel, with the bends written for it.
 */
function moveToBentChannel(
	events: readonly MidiEvent[],
	heads: ReadonlyMap<NoteOnEvent, Played>
): void {
	/** The first channel's bends since the last note-off of their lane. */
	const waiting = new Map<number, NoteBendEvent[]>();
	/** The lanes of the notes being moved, and the channel each goes to. */
	const moving = new Map<number, number>();
	for (const event of events) {
		if (event instanceof alphaTab.midi.NoteBendEvent) {
			const lane = laneOf(event.channel, event.noteKey);
			const channel = moving.get(lane);
			if (channel !== undefined) event.channel = channel;
			else if (waiting.has(lane)) waiting.get(lane)!.push(event);
			else waiting.set(lane, [event]);
		} else if (event instanceof alphaTab.midi.NoteOnEvent && event.noteVelocity > 0) {
			const note = heads.get(event)?.note;
			if (!note) continue;
			const { secondaryChannel } = note.beat.voice.bar.staff.track.playbackInfo;
			if (event.channel === secondaryChannel) continue;
			if (!chainOf(note).some((link) => bendsChannel(link.beat))) continue;
			const lane = laneOf(event.channel, event.noteKey);
			for (const bend of waiting.get(lane) ?? []) {
				if (bend.tick === event.tick) bend.channel = secondaryChannel;
			}
			moving.set(lane, secondaryChannel);
			event.channel = secondaryChannel;
		} else if (event instanceof alphaTab.midi.NoteEvent) {
			const lane = laneOf(event.channel, event.noteKey);
			event.channel = moving.get(lane) ?? event.channel;
			moving.delete(lane);
			waiting.delete(lane);
		}
	}
}

/** A note of a chain where it is played: from when to when, and its key. */
interface Link {
	link: Note;
	starts: number;
	ends: number;
	key: number;
}

/** While a beat bends a channel: from the first of its bends to its end. */
interface Bending {
	channel: number;
	from: number;
	to: number;
}

/**
 * The events with every channel a beat has left bent brought back where a
 * note starts on it, unless another beat bends it then (a whammy bar moves
 * every string).
 */
function centred(events: readonly MidiEvent[], bendings: readonly Bending[]): MidiEvent[] {
	const out: MidiEvent[] = [];
	/** Each channel's bend, where it is off its centre. */
	const bent = new Map<number, PitchBendEvent>();
	/** The channels a note has started on at this tick. */
	const started = new Set<number>();
	events.forEach((event, i) => {
		out.push(event);
		if (event instanceof alphaTab.midi.PitchBendEvent) {
			if (event.value === WHEEL_CENTRE) bent.delete(event.channel);
			else bent.set(event.channel, event);
		} else if (event instanceof alphaTab.midi.NoteOnEvent && event.noteVelocity > 0) {
			started.add(event.channel);
		}
		// After all of the tick's events: a dive of another voice may end at it too.
		const { tick } = event;
		if (events[i + 1]?.tick === tick) return;
		for (const channel of started) {
			const bend = bent.get(channel);
			if (!bend) continue;
			if (bendings.some((b) => b.channel === channel && b.from <= tick && tick < b.to)) continue;
			out.push(new alphaTab.midi.PitchBendEvent(bend.track, tick, channel, WHEEL_CENTRE));
			bent.delete(channel);
		}
		started.clear();
	});
	return out;
}

/**
 * The bend a beat's dive arrives with when it goes on to the beat's end, among
 * all the channels' bends: the next beat's first one may share its tick.
 */
function arrivalOf(
	bends: readonly PitchBendEvent[],
	channel: number,
	{ beat }: Note,
	end: number
): PitchBendEvent | undefined {
	const value = wheelAt(beat.whammyBarPoints!.at(-1)!.value);
	const mine = bends.filter((bend) => bend.channel === channel);
	const i = mine.findIndex((bend) => bend.tick >= end);
	return i > 0 && mine[i].tick === end && mine[i].value === value && mine[i - 1].value !== value
		? mine[i]
		: undefined;
}

/** The cycle from which a vibrato is as deep as it gets: a finger starts it smaller. */
export const VIBRATO_GROWS = 2;

/** A vibrato as it goes on through the notes tied to it. */
interface Shake {
	hertz: number;
	/** How far it bends from its lowest pitch to its highest, as a bend's value. */
	depth: number;
	/** Whether it goes as far under the note as over it; if not, only up. */
	around: boolean;
	/** The tick its cycles count from. */
	from: number;
	/** The tick up to which it is written, and the bends that end there. */
	until: number;
	last: NoteBendEvent[];
}

/**
 * A vibrato's bends from `from` to `to` around `base` (a bend value): still
 * until its first cycle starts, then rising from the base and falling back
 * (to it, or as far under it), at a rate set in time, not ticks, a little
 * further each time at first; back on the base at the end.
 */
function vibrato(
	shake: Shake,
	from: number,
	to: number,
	base: number,
	ticksPerSecond: number
): { tick: number; value: number }[] {
	const bends: { tick: number; value: number }[] = [];
	if (shake.from > from) bends.push({ tick: from, value: base });
	const cents = (shake.depth / SEMITONE) * 100;
	// At its fastest it moves by pi times its depth in a cycle.
	const seconds = Math.max(STEP_SECONDS, STEP_CENTS / (Math.PI * cents * shake.hertz));
	const step = Math.max(1, seconds * ticksPerSecond);
	for (let tick = Math.max(from, shake.from); tick < to; tick += step) {
		const cycles = (shake.hertz * (tick - shake.from)) / ticksPerSecond;
		const depth = shake.depth * Math.min(1, (1 + cycles) / VIBRATO_GROWS);
		const rise = shake.around
			? (depth * Math.sin(2 * Math.PI * cycles)) / 2
			: (depth * (1 - Math.cos(2 * Math.PI * cycles))) / 2;
		bends.push({ tick: Math.round(tick), value: Math.round(base + rise) });
	}
	bends.push({ tick: to, value: base });
	return bends;
}

/** Ticks a hand takes to glide across this many semitones. */
const glideTicks = (semitones: number, ticksPerSecond: number) =>
	Math.round(GLIDE * Math.sqrt(semitones) * ticksPerSecond);

/** The bends of a glide that arrives at `end`, close enough to be smoothed as one line. */
function glideTo(
	end: number,
	ticks: number,
	from: number,
	to: number
): { tick: number; value: number }[] {
	return [0, 0.25, 0.5, 0.75, 1].map((share) => ({
		tick: end - Math.round(ticks * (1 - share)),
		value: Math.round(from + (to - from) * share)
	}));
}

/**
 * Shortens the glides of a slid note's bends (around `base`, the bend value
 * of its own pitch) to what a hand takes: a slide in still starts with the
 * note and reaches it sooner, a slide out or on to the next note still ends
 * where it did and starts later. Returns whether a bend moved.
 */
function capGlides(bends: NoteBendEvent[], base: number, ticksPerSecond: number): boolean {
	const most = (from: number, to: number) =>
		glideTicks(Math.abs(to - from) / SEMITONE, ticksPerSecond);
	const last = bends.length - 1;
	let moved = false;
	// A slide in: the note starts off its pitch (alphaTab writes its own pitch first, at the same tick).
	const off = bends.findIndex((bend) => bend.value !== base);
	const arrives =
		off >= 0 && bends[off].tick === bends[0].tick
			? bends.findIndex((bend, i) => i > off && bend.value === base)
			: -1;
	if (arrives > 0) {
		const start = bends[off].tick;
		const span = bends[arrives].tick - start;
		const glide = most(bends[off].value, base);
		if (span > glide) {
			for (let i = off + 1; i <= arrives; i++) {
				bends[i].tick = start + Math.round(((bends[i].tick - start) * glide) / span);
			}
			moved = true;
		}
	}
	const leaves =
		bends[last].value !== base ? bends.findLastIndex((bend) => bend.value === base) : -1;
	if (leaves >= Math.max(arrives, 0)) {
		const end = bends[last].tick;
		const span = end - bends[leaves].tick;
		const glide = most(base, bends[last].value);
		if (span > glide) {
			for (let i = leaves; i < last; i++) {
				bends[i].tick = end - Math.round(((end - bends[i].tick) * glide) / span);
			}
			moved = true;
		}
	}
	return moved;
}

/**
 * The events in order of their ticks, without the `dropped` ones and with
 * each list of `added` ones where the event it is kept under stands: before
 * whatever was written after that one at the same tick.
 */
function merged(
	events: readonly MidiEvent[],
	dropped: ReadonlySet<MidiEvent>,
	added: ReadonlyMap<MidiEvent, readonly MidiEvent[]>
): MidiEvent[] {
	const placed: { event: MidiEvent; order: number }[] = [];
	events.forEach((event, index) => {
		if (!dropped.has(event)) placed.push({ event, order: index });
		for (const [i, extra] of (added.get(event) ?? []).entries()) {
			placed.push({ event: extra, order: index + (i + 1) / 1e6 });
		}
	});
	return placed
		.sort((a, b) => a.event.tick - b.event.tick || a.order - b.order)
		.map((item) => item.event);
}

/**
 * Moves the bends of every note a note-on carries on to, writes its vibratos
 * anew, shortens its slides' glides, smooths every bend and brings a channel
 * back from where a dive left it (see the top of the file). Returns the
 * events in order.
 */
export function rewriteBends(
	events: readonly MidiEvent[],
	heads: ReadonlyMap<NoteOnEvent, Played>,
	tickShift: number,
	tempoAt: TempoAt
): MidiEvent[] {
	moveToBentChannel(events, heads);
	const lanes = new Lanes(events);
	const channelBends = events.filter(
		(event): event is PitchBendEvent => event instanceof alphaTab.midi.PitchBendEvent
	);
	const bendings: Bending[] = [];
	/** The bends written here, by the event they are kept under: a vibrato's by the first bend it replaces. */
	const written = new Map<MidiEvent, MidiEvent[]>();
	/** The ticks each channel's bar has come back at for a slide: a chord slides on several strings. */
	const returned = new Set<string>();
	const replaced = new Set<MidiEvent>();
	let moved = false;
	const marks: Marks = {
		shaken: new Set(),
		slid: new Set(),
		bent: new Set(),
		dived: new Set(),
		last: new Set()
	};

	for (const [on, { note, bar: headBar }] of heads) {
		const beat = note.beat;
		if (bendsOf(note) === 'bend' && note.bendPoints![0].value > 0) marks.bent.add(on);
		if (beat.hasWhammyBar && !beat.isContinuedWhammy && beat.whammyBarPoints![0].value > 0) {
			marks.dived.add(on);
		}
		const chain = chainOf(note);
		const track = note.beat.voice.bar.staff.track;
		const { primaryChannel, secondaryChannel } = track.playbackInfo;
		const ticksPerSecond = (tempoAt(on.tick) * QUARTER) / 60;
		const headLane = laneOf(on.channel, on.noteKey);
		const noted = on.tick + note.beat.playbackDuration;
		const sounds = (lanes.endAfter(headLane, on.tick) ?? noted) - on.tick;
		/** From where a vibrato of this note's may shake. */
		const stands = on.tick + Math.min(VIBRATO_DELAY * ticksPerSecond, sounds / 3);
		const seeds = [track.index, note.isStringed ? note.string : -on.noteKey, on.tick - tickShift];
		let shake: Shake | null = null;
		let bar: BarLookup | null = headBar;
		const links: Link[] = [];
		for (const [i, link] of chain.entries()) {
			if (i > 0) bar = bar && barOf(bar, link);
			if (!bar) break;
			const starts = bar.start + link.beat.playbackStart + tickShift;
			const ends = starts + link.beat.playbackDuration;
			const key = i === 0 ? on.noteKey : link.calculateRealValue(false, true);
			links.push({ link, starts, ends, key });
			if (!link.beat.hasWhammyBar || link.hasBend || restruck(link)) continue;
			// alphaTab starts the note's own bend where the bar stands.
			const off = (link.beat.whammyBarPoints![0].value / 2) * SEMITONE;
			const lane = laneOf(secondaryChannel, key);
			const own = lanes.first(lane, i === 0 ? on.tick : starts, ends, BEND_CENTRE + off);
			if (!own) continue;
			if (i > 0) {
				// A note carried on to keeps the bend it came with.
				lanes.leave(own);
				replaced.add(own);
			} else if (movesBar(link.beat)) {
				// The channel starts there too: the note must not add it again.
				own.value = BEND_CENTRE;
			}
		}
		/** Where the chain's last dive has left the bar, and since when. */
		let pulled = { value: WHEEL_CENTRE, since: on.tick };
		/** Whether a note starts on the channel in between, which brings the bar back (`centred`). */
		const struck = (from: number, to: number) =>
			events.some(
				(event) =>
					event instanceof alphaTab.midi.NoteOnEvent &&
					event.noteVelocity > 0 &&
					event.channel === secondaryChannel &&
					event.tick >= from &&
					event.tick < to
			);
		/** The slides from notes that move the bar, which alphaTab writes no bends for, and the bar's ways back. */
		const glides: MidiEvent[] = [];
		for (const [i, { link, starts, ends, key }] of links.entries()) {
			if (bendsChannel(link.beat)) {
				// A bar pushed from the start is bent a tick early.
				const first = channelBends.find(
					({ channel, tick }) => channel === secondaryChannel && tick >= starts - 1
				);
				if (first) bendings.push({ channel: secondaryChannel, from: first.tick, to: ends });
			}
			const arrival = movesBar(link.beat) && arrivalOf(channelBends, secondaryChannel, link, ends);
			if (arrival) marks.last.add(arrival);
			if (movesBar(link.beat)) {
				pulled = { value: wheelAt(link.beat.whammyBarPoints!.at(-1)!.value), since: ends };
			} else if (link.beat.vibrato !== VibratoType.None) {
				pulled = { value: WHEEL_CENTRE, since: ends };
			}
			const next = links.at(i + 1);
			if (next && !link.isTieOrigin) {
				const half = Math.round((ends - starts) / 2);
				if (movesBar(link.beat) && link.index === 0 && next.key !== key) {
					const glide = Math.min(half, glideTicks(Math.abs(next.key - key), ticksPerSecond));
					// From where the string's own bend has come to, which ends there.
					let from = { tick: on.tick, value: BEND_CENTRE };
					for (const bend of [...events, ...glides]) {
						if (!(bend instanceof alphaTab.midi.NoteBendEvent) || replaced.has(bend)) continue;
						if (bend.channel !== on.channel || bend.noteKey !== on.noteKey) continue;
						if (bend.tick < on.tick || bend.tick > ends) continue;
						if (bend.tick > ends - glide) replaced.add(bend);
						else if (bend.tick >= from.tick) from = bend;
					}
					const to = BEND_CENTRE + (next.key - on.noteKey) * SEMITONE;
					for (const { tick, value } of glideTo(ends, glide, from.value, to)) {
						glides.push(
							new alphaTab.midi.NoteBendEvent(on.track, tick, on.channel, on.noteKey, value)
						);
					}
					marks.slid.add(glides.at(-1)!);
					written.set(on, glides);
				}
				const { beat: target } = next.link;
				const rest = movesBar(target) ? wheelAt(target.whammyBarPoints![0].value) : WHEEL_CENTRE;
				const once = `${secondaryChannel}:${ends}`;
				if (
					pulled.value !== WHEEL_CENTRE &&
					pulled.value !== rest &&
					!returned.has(once) &&
					!struck(pulled.since, ends)
				) {
					returned.add(once);
					const semitones = Math.abs(rest - pulled.value) / WHEEL_SEMITONE;
					const glide = Math.min(half, glideTicks(semitones, ticksPerSecond));
					// The dive reaches its depth before the bar comes back, a corner's rounding ahead.
					const depth = ends - glide - Math.min(CORNER * ticksPerSecond, half / 2);
					const dive = channelBends.filter(
						({ channel, tick, value }) =>
							channel === secondaryChannel &&
							tick >= starts &&
							(tick < ends || (tick === ends && value === pulled.value))
					);
					const arrives = dive[dive.findLastIndex((bend) => bend.value !== pulled.value) + 1];
					const share = arrives ? Math.min(1, (depth - starts) / (arrives.tick - starts)) : 1;
					for (const bend of dive) {
						bend.tick = starts + Math.round((bend.tick - starts) * share);
						if (bend.tick > ends - glide) replaced.add(bend);
					}
					for (const { tick, value } of glideTo(ends, glide, pulled.value, rest)) {
						glides.push(new alphaTab.midi.PitchBendEvent(on.track, tick, secondaryChannel, value));
					}
					marks.slid.add(glides.at(-1)!);
					written.set(on, glides);
					bendings.push({ channel: secondaryChannel, from: ends - glide, to: ends });
				}
				pulled = { value: rest, since: ends };
			}
			const kind = bendsOf(link);
			let start: number;
			let end: number;
			let channels: number[];
			if (i === 0) {
				// The note-on's own bends are where they sound.
				if (!kind || kind === 'bend') continue;
				start = on.tick;
				end = kind === 'vibrato' && chain.length === 1 ? on.tick + sounds : noted;
				channels = [on.channel];
			} else {
				if (!kind) continue;
				start = starts;
				end = ends;
				channels = [...new Set([primaryChannel, secondaryChannel])];
			}
			const offset = (key - on.noteKey) * SEMITONE;
			for (const channel of channels) {
				const sounding = channel === on.channel && offset === 0;
				const taken = lanes.take(laneOf(channel, key), start, end, endsOnTime(link));
				if (taken.length === 0) continue;
				if (i > 0) marks.last.add(taken[taken.length - 1]);
				if (kind === 'vibrato') {
					const type = link.vibrato !== VibratoType.None ? link.vibrato : link.tieOrigin!.vibrato;
					let from = taken[0].tick;
					const last = taken[taken.length - 1];
					if (shake && start <= shake.until) {
						// It goes on from the note before: that one's does not come to rest.
						from = shake.until;
						marks.shaken.delete(shake.last.pop()!);
					} else {
						const { hertz, semitones, around } = vibratoOf(
							familyOf(track.playbackInfo.program),
							type === VibratoType.Wide
						);
						const off = (salt: number, share: number) =>
							1 + (2 * chance(...seeds, salt) - 1) * share;
						shake = {
							hertz: hertz * off(3, VIBRATO_SPREAD.hertz),
							depth: semitones * SEMITONE * off(4, VIBRATO_SPREAD.semitones),
							around,
							from: Math.max(from, stands),
							until: from,
							last: []
						};
					}
					const bends = vibrato(shake, from, last.tick, last.value + offset, ticksPerSecond).map(
						({ tick, value }) =>
							new alphaTab.midi.NoteBendEvent(on.track, tick, on.channel, on.noteKey, value)
					);
					shake.until = last.tick;
					shake.last = bends;
					written.set(taken[0], bends);
					for (const bend of bends) marks.shaken.add(bend);
					for (const bend of taken) replaced.add(bend);
					continue;
				}
				if (!sounding) {
					for (const bend of taken) {
						bend.channel = on.channel;
						bend.noteKey = on.noteKey;
						bend.value += offset;
					}
				}
				if (kind === 'slide') {
					for (const bend of taken) marks.slid.add(bend);
					if (capGlides(taken, BEND_CENTRE + offset, ticksPerSecond)) moved = true;
				}
			}
		}
	}

	return centred(
		smoothed(
			replaced.size > 0 || moved || written.size > 0
				? merged(events, replaced, written)
				: [...events],
			tempoAt,
			marks
		),
		bendings
	);
}

/** What the smoothing has to know of the bends it is given. */
interface Marks {
	/** The vibratos written here: smooth as they are. */
	shaken: Set<MidiEvent>;
	/** The slides' bends: a slide arrives where its last bend says, as a finger stops at a fret. */
	slid: Set<MidiEvent>;
	/**
	 * The note-ons alphaTab starts a tick late: a note that starts bent
	 * (`bent`), or one whose beat starts with the whammy bar pushed (`dived`),
	 * has its first bend one tick before it, among the bends of the note before.
	 */
	bent: Set<MidiEvent>;
	dived: Set<MidiEvent>;
	/**
	 * The last bend of a dive, or of a note carried on to: where it falls on the
	 * note's end, alphaTab writes it after the note-off.
	 */
	last: Set<MidiEvent>;
}

/** The line through a run of bends: its value at a tick, and the area under it up to there. */
class Line {
	readonly #ticks: number[];
	readonly #values: number[];
	readonly #areas: number[] = [0];

	constructor(bends: readonly { tick: number; value: number }[]) {
		this.#ticks = bends.map((bend) => bend.tick);
		this.#values = bends.map((bend) => bend.value);
		for (let i = 1; i < bends.length; i++) {
			const width = this.#ticks[i] - this.#ticks[i - 1];
			this.#areas.push(this.#areas[i - 1] + (width * (this.#values[i] + this.#values[i - 1])) / 2);
		}
	}

	/** The last bend at or before a tick. */
	#before(tick: number): number {
		let low = 0;
		let high = this.#ticks.length - 1;
		while (low < high) {
			const middle = (low + high + 1) >> 1;
			if (this.#ticks[middle] <= tick) low = middle;
			else high = middle - 1;
		}
		return low;
	}

	value(tick: number): number {
		const i = this.#before(tick);
		if (i === this.#ticks.length - 1) return this.#values[i];
		const share = (tick - this.#ticks[i]) / (this.#ticks[i + 1] - this.#ticks[i]);
		return this.#values[i] + (this.#values[i + 1] - this.#values[i]) * share;
	}

	area(tick: number): number {
		const i = this.#before(tick);
		return this.#areas[i] + ((tick - this.#ticks[i]) * (this.#values[i] + this.value(tick))) / 2;
	}
}

type Bend = NoteBendEvent | PitchBendEvent;

/** Bends that are one line, and the tick from which their lane is another's: where their note ends, the next one starts or a vibrato does. */
interface Run {
	bends: Bend[];
	until: number;
}

/**
 * The events with every bend smoothed. A run of bends is one note's (or, for
 * a whammy bar, one channel's from note to note), each within `APART` of the
 * last or holding its pitch; a vibrato written here ends a run. From a run's
 * first tick to where it comes to rest it is written again: the line through
 * its bends, averaged over `CORNER` around each moment (over less near its
 * ends, so that it starts and ends where it did), in steps of `STEP_CENTS`.
 * A line that arrives and holds comes to rest half a corner later, its
 * arrival rounded, unless it is a slide's. A note that starts off its pitch
 * (a pre-bend, a slide in) starts a run there, so it still starts there.
 */
function smoothed(events: MidiEvent[], tempoAt: TempoAt, marks: Marks): MidiEvent[] {
	const ticksPerSecond = (tick: number) => (tempoAt(tick) * QUARTER) / 60;
	const runs: Run[] = [];
	const open = new Map<number, Bend[]>();
	/** Each lane's last finished run. */
	const ended = new Map<number, Run>();
	const close = (lane: number, until: number) => {
		const bends = open.get(lane);
		if (!bends) return;
		const run = { bends, until };
		runs.push(run);
		ended.set(lane, run);
		open.delete(lane);
	};
	/**
	 * A note starts on a lane. Its bends are the ones alphaTab wrote just before
	 * its note-on: at its tick, after the note-off of the note before, and for
	 * an `early` one a tick sooner, before that note-off: that one is taken out
	 * of the run before and returned. What the lane held before them was another
	 * note's.
	 */
	const start = (lane: number, tick: number, early: boolean): Bend | undefined => {
		const bends = open.get(lane);
		let from = bends?.length ?? 0;
		while (from > 0 && bends![from - 1].tick >= tick - 1) from--;
		if (from > 0) {
			const own = bends!.splice(from);
			close(lane, tick - 1);
			if (own.length > 0) open.set(lane, own);
		}
		const before = early ? ended.get(lane)?.bends : undefined;
		return before?.at(-1)?.tick === tick - 1 ? before.pop() : undefined;
	};
	const add = (lane: number, bend: Bend) => {
		const before = ended.get(lane);
		if (marks.last.has(bend) && !open.has(lane) && before && before.until >= bend.tick - 1) {
			before.bends.push(bend);
			return;
		}
		const last = open.get(lane)?.at(-1);
		if (
			last &&
			last.value !== bend.value &&
			bend.tick - last.tick > APART * ticksPerSecond(last.tick)
		) {
			close(lane, bend.tick);
		}
		const bends = open.get(lane);
		if (bends) bends.push(bend);
		else open.set(lane, [bend]);
	};
	for (const event of events) {
		if (event instanceof alphaTab.midi.NoteBendEvent) {
			const lane = laneOf(event.channel, event.noteKey);
			if (marks.shaken.has(event)) close(lane, event.tick);
			else add(lane, event);
		} else if (event instanceof alphaTab.midi.PitchBendEvent) {
			// A whammy bar's: the whole channel's, kept apart from the notes' own.
			add(-1 - event.channel, event);
		} else if (event instanceof alphaTab.midi.NoteEvent) {
			const note = laneOf(event.channel, event.noteKey);
			const wheel = -1 - event.channel;
			if (event instanceof alphaTab.midi.NoteOnEvent && event.noteVelocity > 0) {
				// A note's early bend comes again at its own tick: the note-off in between forgets its key's bend.
				start(note, event.tick, marks.bent.has(event));
				const dive = start(wheel, event.tick, marks.dived.has(event));
				if (dive) open.set(wheel, [dive, ...(open.get(wheel) ?? [])]);
			} else {
				close(note, event.tick);
				close(wheel, event.tick);
			}
		}
	}
	for (const lane of [...open.keys()]) close(lane, Infinity);

	const dropped = new Set<MidiEvent>();
	const added = new Map<MidiEvent, MidiEvent[]>();
	for (const { bends, until } of runs) {
		if (bends.length < 2) continue;
		const first = bends[0];
		const last = bends[bends.length - 1];
		if (bends.every((bend) => bend.value === first.value)) continue;
		const rate = ticksPerSecond(first.tick);
		const corner = CORNER * rate;
		const spacing = Math.max(1, Math.ceil(STEP_SECONDS * rate));
		const perNote = first instanceof alphaTab.midi.NoteBendEvent;
		const most = (STEP_CENTS / 100) * (perNote ? SEMITONE : WHEEL_SEMITONE);
		// Where it comes to rest: half a corner past its last bend, if the lane stays its own that long.
		const rest = marks.slid.has(last) ? 0 : Math.ceil(corner / 2);
		const end = Math.max(last.tick, Math.min(last.tick + rest, until - 1));
		const line = new Line(end > last.tick ? [...bends, { tick: end, value: last.value }] : bends);
		const at = (tick: number) => {
			const width = Math.min(corner, 2 * (tick - first.tick), 2 * (end - tick));
			if (width <= 0) return line.value(tick);
			return (line.area(tick + width / 2) - line.area(tick - width / 2)) / width;
		};
		const bend = (tick: number, value: number) =>
			first instanceof alphaTab.midi.NoteBendEvent
				? new alphaTab.midi.NoteBendEvent(first.track, tick, first.channel, first.noteKey, value)
				: new alphaTab.midi.PitchBendEvent(first.track, tick, first.channel, value);
		const made: MidiEvent[] = [];
		// Where it stands: at first, on the last bend of its first tick.
		let value = line.value(first.tick);
		for (let tick = first.tick + spacing; tick <= end - spacing; tick += spacing) {
			const here = Math.round(at(tick));
			if (here === value) continue;
			// A step as large as may be, or the one that lands where the line comes to rest.
			const next = Math.round(tick + spacing < end ? at(tick + spacing) : last.value);
			if (Math.abs(next - value) <= most && next !== here) continue;
			value = here;
			made.push(bend(tick, here));
		}
		if (end > last.tick) made.push(bend(end, last.value));
		for (const old of bends) {
			if (old.tick > first.tick && old.tick < end) dropped.add(old);
		}
		added.set(first, made);
	}
	return dropped.size > 0 ? merged(events, dropped, added) : events;
}
