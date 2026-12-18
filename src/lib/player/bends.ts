// Per-note pitch bends alphaTab's MIDI sends to a note that does not sound,
// moved to the one that does (realism.ts runs this before its own rewrite).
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
// 5 to 6), and swings below the note as far as above it. Here it keeps a
// guitarist's rate at any tempo and only bends up from the note, as pushing a
// string does.
//
// Pure (no DOM): imports alphaTab's core module, as realism.ts does.

import * as alphaTab from '@coderline/alphatab/core';
import type { Played } from './realism';

type Note = alphaTab.model.Note;
type MidiEvent = alphaTab.midi.MidiEvent;
type NoteBendEvent = alphaTab.midi.NoteBendEvent;
type NoteOnEvent = alphaTab.midi.NoteOnEvent;
type BarLookup = alphaTab.midi.MasterBarTickLookup;

/** A per-note bend's value for an unbent note: alphaTab writes its ±16-semitone wheel on a 32-bit scale. */
export const BEND_CENTRE = 2 ** 31;
/** How much a per-note bend's value rises per semitone. */
export const SEMITONE = 2 ** 32 / 32;

const { SlideInType, SlideOutType, VibratoType, NoteOrnament } = alphaTab.model;

/** How fast and how far up each vibrato shakes. */
export const VIBRATO = {
	slight: { hertz: 5.5, semitones: 0.5 },
	wide: { hertz: 5, semitones: 1 }
} as const;

/** Bends written per vibrato cycle. */
const VIBRATO_STEPS = 20;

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
	const index = note.beat.voice.bar.index;
	let bar = from;
	while (bar.masterBar.index < index) {
		const next = bar.nextMasterBar;
		if (!next || next.masterBar.index <= bar.masterBar.index) return null;
		bar = next;
	}
	return bar.masterBar.index === index ? bar : null;
}

/** Which bends alphaTab writes for a note, as MidiFileGenerator picks them. */
export function bendsOf(note: Note): 'bend' | 'slide' | 'vibrato' | null {
	const beat = note.beat;
	if (beat.hasRasgueado || note.ornament !== NoteOrnament.None || note.isTrill || beat.isTremolo) {
		return null;
	}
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

/** The cycle in which a vibrato reaches its depth: a finger starts it small. */
export const VIBRATO_GROWS = 3;

/**
 * A vibrato from `from` to `to` around `base` (a bend value): rising from it
 * and falling back, at a rate set in time, not ticks, a little further each
 * time at first.
 */
function vibrato(
	type: alphaTab.model.VibratoType,
	from: number,
	to: number,
	base: number,
	tempoAt: TempoAt
): { tick: number; value: number }[] {
	const { hertz, semitones } = type === VibratoType.Wide ? VIBRATO.wide : VIBRATO.slight;
	const ticksPerSecond = (tempoAt(from) * QUARTER) / 60;
	const step = ticksPerSecond / hertz / VIBRATO_STEPS;
	const bends: { tick: number; value: number }[] = [];
	for (let tick = from; tick < to; tick += step) {
		const cycles = (hertz * (tick - from)) / ticksPerSecond;
		const depth = semitones * SEMITONE * Math.min(1, (1 + cycles) / VIBRATO_GROWS);
		const rise = (depth * (1 - Math.cos(2 * Math.PI * cycles))) / 2;
		bends.push({ tick: Math.round(tick), value: Math.round(base + rise) });
	}
	bends.push({ tick: to, value: base });
	return bends;
}

/**
 * Moves the bends of every note a note-on carries on to, and writes its
 * vibratos anew (see the top of the file). Returns the events in order.
 */
export function rewriteBends(
	events: readonly MidiEvent[],
	heads: ReadonlyMap<NoteOnEvent, Played>,
	tickShift: number,
	tempoAt: TempoAt
): MidiEvent[] {
	const lanes = new Lanes(events);
	/** Vibratos written anew, each in place of alphaTab's bends that start with its key. */
	const vibratos = new Map<MidiEvent, NoteBendEvent[]>();
	const replaced = new Set<MidiEvent>();

	for (const [on, { note, bar: headBar }] of heads) {
		const chain = chainOf(note);
		const { primaryChannel, secondaryChannel } = note.beat.voice.bar.staff.track.playbackInfo;
		let bar: BarLookup | null = headBar;
		for (const [i, link] of chain.entries()) {
			const kind = bendsOf(link);
			let start: number;
			let end: number;
			let channels: number[];
			if (i === 0) {
				// The note-on's own bends are its own, but for a vibrato.
				if (kind !== 'vibrato') continue;
				start = on.tick;
				const lane = laneOf(on.channel, on.noteKey);
				const written = start + link.beat.playbackDuration;
				end = chain.length > 1 ? written : (lanes.endAfter(lane, start) ?? written);
				channels = [on.channel];
			} else {
				bar = bar && barOf(bar, link);
				if (!bar) break;
				if (!kind) continue;
				start = bar.start + link.beat.playbackStart + tickShift;
				end = start + link.beat.playbackDuration;
				channels = [...new Set([primaryChannel, secondaryChannel])];
			}
			const key = i === 0 ? on.noteKey : link.calculateRealValue(false, true);
			const offset = (key - on.noteKey) * SEMITONE;
			for (const channel of channels) {
				if (kind !== 'vibrato' && channel === on.channel && offset === 0) continue;
				const taken = lanes.take(laneOf(channel, key), start, end, endsOnTime(link));
				if (taken.length === 0) continue;
				if (kind === 'vibrato') {
					const type = link.vibrato !== VibratoType.None ? link.vibrato : link.tieOrigin!.vibrato;
					const last = taken[taken.length - 1];
					const bends = vibrato(type, taken[0].tick, last.tick, last.value + offset, tempoAt);
					vibratos.set(
						taken[0],
						bends.map(
							({ tick, value }) =>
								new alphaTab.midi.NoteBendEvent(on.track, tick, on.channel, on.noteKey, value)
						)
					);
					for (const bend of taken) replaced.add(bend);
					continue;
				}
				for (const bend of taken) {
					bend.channel = on.channel;
					bend.noteKey = on.noteKey;
					bend.value += offset;
				}
			}
		}
	}

	if (replaced.size === 0) return [...events];
	// A vibrato's bends go where alphaTab's first one was, so they come before
	// anything written after it at the same tick (the next note's first bend).
	const placed: { event: MidiEvent; order: number }[] = [];
	events.forEach((event, index) => {
		for (const [i, bend] of (vibratos.get(event) ?? []).entries()) {
			placed.push({ event: bend, order: index + i / 1e6 });
		}
		if (!replaced.has(event)) placed.push({ event, order: index });
	});
	return placed
		.sort((a, b) => a.event.tick - b.event.tick || a.order - b.order)
		.map((item) => item.event);
}
