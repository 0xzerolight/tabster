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
function bendsOf(note: Note): 'bend' | 'slide' | 'vibrato' | null {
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

/** The per-note bends and note-ons of each channel and key, in the MIDI's order. */
class Lanes {
	readonly #bends = new Map<number, NoteBendEvent[]>();
	readonly #starts = new Map<number, Set<number>>();
	readonly #moved = new Set<NoteBendEvent>();

	constructor(events: readonly MidiEvent[]) {
		for (const event of events) {
			if (event instanceof alphaTab.midi.NoteBendEvent) {
				const lane = laneOf(event.channel, event.noteKey);
				this.#bends.set(lane, [...(this.#bends.get(lane) ?? []), event]);
			} else if (event instanceof alphaTab.midi.NoteOnEvent && event.noteVelocity > 0) {
				const lane = laneOf(event.channel, event.noteKey);
				this.#starts.set(lane, (this.#starts.get(lane) ?? new Set()).add(event.tick));
			}
		}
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
			if (event.tick < start || this.#moved.has(event)) continue;
			if (event.tick > end) break;
			if (event.tick > start && starts?.has(event.tick)) {
				if (onTime && !taken.some((mine) => mine.tick === event.tick)) taken.push(event);
				break;
			}
			taken.push(event);
		}
		for (const event of taken) this.#moved.add(event);
		return taken;
	}
}

/** Moves the bends of every note a note-on carries on to, in place (see the top of the file). */
export function rewriteBends(
	events: readonly MidiEvent[],
	heads: ReadonlyMap<NoteOnEvent, Played>,
	tickShift: number
): void {
	const lanes = new Lanes(events);
	for (const [on, { note, bar: headBar }] of heads) {
		const chain = chainOf(note);
		const { primaryChannel, secondaryChannel } = note.beat.voice.bar.staff.track.playbackInfo;
		let bar: BarLookup | null = headBar;
		for (const link of chain.slice(1)) {
			bar = bar && barOf(bar, link);
			if (!bar) break;
			if (!bendsOf(link)) continue;
			const key = link.calculateRealValue(false, true);
			const start = bar.start + link.beat.playbackStart + tickShift;
			const end = start + link.beat.playbackDuration;
			for (const channel of new Set([primaryChannel, secondaryChannel])) {
				if (channel === on.channel && key === on.noteKey) continue;
				for (const bend of lanes.take(laneOf(channel, key), start, end, endsOnTime(link))) {
					bend.channel = on.channel;
					bend.noteKey = on.noteKey;
					bend.value += (key - on.noteKey) * SEMITONE;
				}
			}
		}
	}
}
