import * as alphaTab from '@coderline/alphatab';
import { describe, expect, it } from 'vitest';
import { BUS_CONTROLLER } from './effects/voicings';
import { played, Q, rewrittenMidi, SOUNDS, TAKES } from './testing';

/** Each note of a one-track tab as the synthesizer plays it, after the rewrite. */
const rewritten = (program: number, notes: string, sounds = SOUNDS, bank = 0, tempo = 120) =>
	played(rewrittenMidi(program, notes, { sounds, bank, tempo }));

const banksOf = (notes: { bank: number }[]) => notes.map((note) => note.bank);

describe('rewriteMidi: technique sounds', () => {
	it('plays palm-muted, dead and harmonic notes with their sounds, the rest with the track’s', () => {
		const notes = rewritten(30, ':4 0.6{pm} x.6 12.3{nh} 3.6 |');
		expect(banksOf(notes)).toEqual([101, 102, 103, 0]);
		expect(notes.every((note) => note.program === 30)).toBe(true);
	});

	it('switches only the palm-muted note of a chord', () => {
		const notes = rewritten(30, ':2 (0.6{pm} 2.5 2.4) (0.6 2.5{pm} 2.4) |');
		const bank = (tick: number, key: number) =>
			notes.find((note) => note.tick === tick && note.key === key)?.bank;
		expect([bank(0, 40), bank(0, 47), bank(0, 52)]).toEqual([101, 0, 0]);
		expect([bank(2 * Q, 40), bank(2 * Q, 47), bank(2 * Q, 52)]).toEqual([0, 101, 0]);
	});

	it('follows instrument changes, and leaves programs without the sounds alone', () => {
		const notes = rewritten(
			30,
			':4 0.6{pm} 0.6{pm}{instrument 25} 0.6{pm}{instrument 0} 0.6{pm} |'
		);
		expect(notes.map((note) => [note.program, note.bank])).toEqual([
			[30, 101],
			[25, 101],
			[0, 0],
			[0, 0]
		]);
	});

	it('finds brushed, swung, grace and tremolo-picked notes', () => {
		const brushed = rewritten(30, ':4 (0.6{pm} 2.5{pm} 2.4{pm}){bd 240} r r r |');
		expect(brushed.map((note) => note.tick)).toEqual([0, expect.any(Number), expect.any(Number)]);
		expect(new Set(brushed.map((note) => note.tick)).size).toBe(3);
		expect(banksOf(brushed)).toEqual([101, 101, 101]);

		const swung = rewritten(
			30,
			'\\tf triplet-8th :8 0.6 0.6{pm} 0.6 0.6{pm} 0.6 0.6{pm} 0.6 0.6{pm} |'
		);
		expect(swung[1].tick).toBeGreaterThan(Q / 2);
		expect(banksOf(swung)).toEqual([0, 101, 0, 101, 0, 101, 0, 101]);

		const grace = rewritten(30, ':4 2.6{gr} 3.6{pm} 3.6 3.6 3.6 |');
		expect(grace[0].tick).toBeLessThan(0);
		expect(banksOf(grace)).toEqual([0, 101, 0, 0, 0]);

		const tremolo = rewritten(30, ':4 12.3{nh tp 2} r r r |');
		expect(tremolo.map((note) => note.tick)).toEqual([0, Q / 4, Q / 2, (3 * Q) / 4]);
		expect(banksOf(tremolo)).toEqual([103, 103, 103, 103]);

		const tied = rewritten(30, ':4 0.6{pm} -.6 0.6 0.6 |');
		expect(banksOf(tied)).toEqual([101, 0, 0]);
	});

	it('rewrites every pass of a repeat', () => {
		const notes = rewritten(30, '\\ro :4 0.6{pm} 0.6 0.6 0.6 | \\rc 2 :4 0.6 0.6 0.6 0.6 |');
		const muted = notes.filter((note) => note.bank === 101).map((note) => note.tick);
		expect(muted).toEqual([0, 8 * Q]);
	});
});

describe('rewriteMidi: takes', () => {
	const EIGHTHS = ':8 0.6 0.6 0.6 0.6 0.6 0.6 0.6 0.6 | ';

	it('never plays a string the same take twice running, and uses every take', () => {
		const banks = banksOf(rewritten(27, EIGHTHS.repeat(8), TAKES));
		expect(banks).toHaveLength(64);
		expect(banks.every((bank, i) => bank !== banks[i - 1])).toBe(true);
		expect(new Set(banks)).toEqual(new Set([0, 71, 72, 73]));
	});

	it('plays long notes with the takes that last them', () => {
		// A whole note at 60: four seconds, more than a short take has at a quarter of the speed.
		const banks = banksOf(rewritten(27, ':1 0.6 | 0.6 | 0.6 | 0.6 | 0.6 | 0.6 |', TAKES, 0, 60));
		expect(new Set(banks)).toEqual(new Set([0, 71]));
		expect(banks.every((bank, i) => bank !== banks[i - 1])).toBe(true);
	});

	it('counts a note as long as it rings, not as long as it is written', () => {
		// Each eighth rings to the end of its bar on its own string: up to 4 s at 60.
		const notes = rewritten(27, ':8 0.6 0.5 0.4 0.3 0.2 0.1 r r | '.repeat(8), TAKES, 0, 60);
		expect(
			notes.filter((note) => note.key === 40).every((note) => [0, 71].includes(note.bank))
		).toBe(true);
	});

	it('plays a technique sound in the note’s take, at the note’s own tick', () => {
		const notes = rewritten(
			27,
			':8 (0.6{pm} 2.5 2.4) (0.6{pm} 2.5 2.4) (0.6{pm} 2.5 2.4) (0.6{pm} 2.5 2.4) r r r r |'.repeat(
				4
			),
			TAKES
		);
		const muted = notes.filter((note) => note.key === 40);
		expect(muted.every((note) => note.bank >= 80 && note.bank <= 83)).toBe(true);
		expect(new Set(muted.map((note) => note.bank)).size).toBeGreaterThan(1);
		expect(
			notes.filter((note) => note.key !== 40).every((note) => [0, 71, 72, 73].includes(note.bank))
		).toBe(true);
		expect(notes.every((note) => note.program === 27)).toBe(true);
	});

	it('plays the first take of a sound that has fewer, and the plain sound for one the program lacks', () => {
		const harmonics = rewritten(27, ':8 12.3{nh} 12.3{nh} 12.3{nh} 12.3{nh} r r r r |', TAKES);
		expect(banksOf(harmonics)).toEqual([100, 100, 100, 100]);
		const dead = banksOf(rewritten(27, ':8 x.6 x.6 x.6 x.6 r r r r |', TAKES));
		expect(dead.every((bank) => [0, 71, 72, 73].includes(bank))).toBe(true);
	});

	it('is the same performance every time', () => {
		const banks = () => banksOf(rewritten(27, EIGHTHS.repeat(8), TAKES));
		expect(banks()).toEqual(banks());
	});
});

describe('rewriteMidi: ringing strings', () => {
	it('lets a clean guitar’s note ring until its string plays again, else to the bar’s end', () => {
		const notes = rewritten(27, ':4 0.6 0.5 0.4 3.6 |');
		expect(notes.map((note) => note.end)).toEqual([3 * Q, 4 * Q, 4 * Q, 4 * Q]);
	});

	it('stops at a rest', () => {
		const notes = rewritten(27, ':4 0.6 0.5 r 0.4 |');
		expect(notes.map((note) => note.end)).toEqual([2 * Q, 2 * Q, 4 * Q]);
	});

	it('stops a note when the same key plays on another string', () => {
		// A2 on the low E string, then the open A string.
		const notes = rewritten(27, ':4 5.6 0.5 r r |');
		expect(notes[0].end).toBe(Q);
	});

	it('rings a slid note from the note it slides to', () => {
		const notes = rewritten(27, ':4 5.3{sl} 7.3 0.2 r |');
		expect(notes.map((note) => note.end)).toEqual([3 * Q, 3 * Q]);
	});

	it('rings a tied note from the end of the tie, in the next bar', () => {
		const notes = rewritten(27, ':2 r 0.4 | :2 -.4 :4 0.5 r |');
		expect(notes[0].end).toBe(7 * Q);
	});

	it('keeps the written length of notes on a whammy or vibrato beat', () => {
		expect(rewritten(27, ':4 0.6{tb (0 4 0)} 0.5 r r |')[0].end).toBe(Q);
		expect(rewritten(27, ':4 (0.6){v} 0.5 r r |')[0].end).toBe(Q);
	});

	it('keeps the written length of distorted, muted and staccato notes', () => {
		expect(rewritten(30, ':4 0.6 0.5 0.4 0.3 |').map((note) => note.end)).toEqual([
			Q,
			2 * Q,
			3 * Q,
			4 * Q
		]);
		const muted = rewritten(27, ':4 0.6{pm} 0.5{st} 0.4 0.3 |');
		expect(muted[0].end).toBeLessThan(Q);
		expect(muted[1].end).toBe(Q + Q / 2);
	});

	it('leaves a track on another bank alone', () => {
		const notes = rewritten(30, ':4 0.6{pm} x.6 0.6 0.6 |', SOUNDS, 1);
		expect(banksOf(notes)).toEqual([1, 1, 1, 1]);
	});

	it('leaves a tab untouched when nothing applies', () => {
		const notes = rewritten(0, ':4 0.6{pm} x.5 0.4 0.3 |', {});
		expect(banksOf(notes)).toEqual([0, 0, 0, 0]);
		expect(notes.map((note) => note.end)[3]).toBe(4 * Q);
	});
});

describe('rewriteMidi: tracks', () => {
	it('tells the synthesizer which channel each channel’s track gathers on, before anything plays', () => {
		const midi = rewrittenMidi(30, ':4 5.3{b (0 4)} 7.3 r r |');
		const markers = midi.events.filter(
			(event): event is alphaTab.midi.ControlChangeEvent =>
				event instanceof alphaTab.midi.ControlChangeEvent &&
				(event.controller as number) === BUS_CONTROLLER
		);
		// The bent note plays on the track's second channel.
		expect(new Set(played(midi).map((note) => note.channel))).toEqual(new Set([0, 1]));
		expect(markers.map((marker) => [marker.tick, marker.channel, marker.value])).toEqual([
			[0, 0, 0],
			[0, 1, 0]
		]);
		const firstNote = midi.events.findIndex((event) => event instanceof alphaTab.midi.NoteOnEvent);
		expect(midi.events.indexOf(markers[1])).toBeLessThan(firstNote);
	});
});
