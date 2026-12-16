// A drummer's touch for the drum hits of alphaTab's MIDI, which plays every
// hit of a dynamic at one velocity: sixteen hi-hats in a bar are then the same
// recording sixteen times.
//
// - Hi-hat and ride hits between the beats are played a little softer than
//   those on them, as a drummer's hand does.
// - Every hit's velocity moves by a step or two, and never repeats the last
//   one of its drum: Tabster's kit gives neighbouring velocities different
//   recordings (scripts/sounds/build.ts `keepStrengths`), so no two hits
//   running are the same, at a level change nobody hears (under 0.2 dB).
//
// Both follow from where the hit stands in the tab, so they are the same on
// every play. It works on the MIDI alone: the drum channels' note-ons and the
// bars' starts.
//
// Pure (no DOM): imports alphaTab's core module, as realism.ts does.

import * as alphaTab from '@coderline/alphatab/core';
import { chance } from './performance';

type MidiEvent = alphaTab.midi.MidiEvent;
type BarLookup = alphaTab.midi.MasterBarTickLookup;

/** General MIDI's drum keys a hand keeps time on: closed and open hi-hat, the two rides. */
const TIMEKEEPERS: ReadonlySet<number> = new Set([42, 46, 51, 59]);

/** How much softer a timekeeper is off the beat, as a gain: on the "and", and anywhere else. */
const OFF_BEAT = 10 ** (-1 / 20);
const BETWEEN = 10 ** (-2 / 20);

/** The widest step a hit's velocity moves by. */
const SPREAD = 2;

/** alphaTab's MIDI ticks per quarter note. */
const QUARTER = 960;

/** The ticks of one beat of a bar: a dotted quarter in compound time (6/8, 9/8, 12/8), else its denominator. */
function beatTicks(bar: alphaTab.model.MasterBar): number {
	const unit = (QUARTER * 4) / bar.timeSignatureDenominator;
	const compound =
		bar.timeSignatureDenominator === 8 &&
		bar.timeSignatureNumerator % 3 === 0 &&
		bar.timeSignatureNumerator > 3;
	return compound ? unit * 3 : unit;
}

/** How loud a timekeeper's hit is played for where it stands in its beat, as a gain. */
function accent(bars: readonly BarLookup[], tick: number): number {
	let low = 0;
	let high = bars.length;
	while (low < high) {
		const middle = (low + high) >> 1;
		if (bars[middle].start <= tick) low = middle + 1;
		else high = middle;
	}
	const bar = bars[low - 1];
	if (!bar) return 1;
	const beat = beatTicks(bar.masterBar);
	const place = ((tick - bar.start) % beat) / beat;
	if (place === 0) return 1;
	// The "and" of a beat, straight or swung.
	return place >= 0.4 && place <= 0.7 ? OFF_BEAT : BETWEEN;
}

/**
 * Gives the hits on the drum channels their accents and their small steps of
 * velocity, in place. `bars` is the tick lookup's bars (repeats played out),
 * whose ticks are the events' less `tickShift`.
 */
export function feelDrums(
	events: readonly MidiEvent[],
	channels: ReadonlySet<number>,
	bars: readonly BarLookup[],
	tickShift: number
): void {
	/** The velocity each drum was last hit with. */
	const last = new Map<number, number>();
	for (const event of events) {
		if (!(event instanceof alphaTab.midi.NoteOnEvent) || event.noteVelocity === 0) continue;
		if (!channels.has(event.channel)) continue;
		const tick = event.tick - tickShift;
		const key = event.noteKey;
		const written = TIMEKEEPERS.has(key)
			? Math.round(event.noteVelocity * accent(bars, tick))
			: event.noteVelocity;
		const step = Math.floor(chance(key, tick) * (2 * SPREAD + 1)) - SPREAD;
		let velocity = Math.min(127, Math.max(1, written + step));
		if (velocity === last.get(key)) velocity += velocity < 127 ? 1 : -1;
		last.set(key, velocity);
		event.noteVelocity = velocity;
	}
}
