import * as alphaTab from '@coderline/alphatab';
import { describe, expect, it } from 'vitest';
import { rewriteMidi, type VariantTable } from './realism';

const VARIANTS: VariantTable = {
	25: { palmMute: 101, dead: 102, harmonic: 103 },
	27: { palmMute: 101, dead: 102, harmonic: 103 },
	30: { palmMute: 101, dead: 102, harmonic: 103 }
};

/** A quarter note, in MIDI ticks. */
const Q = 960;

/** The MIDI alphaTab's player makes for a one-track tab, rewritten. */
function rewritten(program: number, notes: string, variants = VARIANTS, bank = 0) {
	const tex = `\\track "Guitar" { instrument ${program} bank ${bank} }
\\staff { tabs }
\\tuning (E4 B3 G3 D3 A2 E2)
${notes}`;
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
	rewriteMidi(midi, score, generator.tickLookup, variants);
	return played(midi);
}

/** Each note as the synthesizer plays it: when, which key, with which bank and program, until when. */
function played(midi: alphaTab.midi.MidiFile) {
	const banks = new Map<number, number>();
	const programs = new Map<number, number>();
	const notes: {
		tick: number;
		key: number;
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
		const notes = rewritten(30, ':4 0.6{pm} x.6 0.6 0.6 |', VARIANTS, 1);
		expect(banksOf(notes)).toEqual([1, 1, 1, 1]);
	});

	it('leaves a tab untouched when nothing applies', () => {
		const notes = rewritten(0, ':4 0.6{pm} x.5 0.4 0.3 |', {});
		expect(banksOf(notes)).toEqual([0, 0, 0, 0]);
		expect(notes.map((note) => note.end)[3]).toBe(4 * Q);
	});
});
