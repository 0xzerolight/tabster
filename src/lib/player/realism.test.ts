import * as alphaTab from '@coderline/alphatab';
import { describe, expect, it } from 'vitest';
import { CONTROLLERS, SLUR_FROM } from './banks';
import { soundsOf, usualSound, type TrackSounds } from './realism';
import {
	drumTab,
	midiOf,
	pitchesAt,
	played,
	Q,
	rewrittenMidi,
	SOUNDS,
	TAKES,
	VOICED
} from './testing';

/** Each note of a one-track tab as the synthesizer plays it, after the rewrite. */
const rewritten = (program: number, notes: string, sounds = SOUNDS, bank = 0, tempo = 120) =>
	played(rewrittenMidi(program, notes, { sounds, bank, tempo }));

const banksOf = (notes: { bank: number }[]) => notes.map((note) => note.bank);

/** The ticks of a tab's note-ons as alphaTab makes them and after the rewrite. */
const midiTicks = (program: number, notes: string) => ({
	plain: played(rewrittenMidi(program, notes, { sounds: null })).map((note) => note.tick),
	rewritten: rewritten(program, notes).map((note) => note.tick)
});

describe('rewriteMidi: technique sounds', () => {
	it('plays palm-muted, dead and harmonic notes with their sounds, the rest with the track’s', () => {
		const notes = rewritten(30, ':4 0.6{pm} x.6 12.3{nh} 3.6 |');
		expect(banksOf(notes)).toEqual([101, 102, 103, 0]);
		expect(notes.every((note) => note.program === 30)).toBe(true);
	});

	it('switches only the palm-muted note of a chord', () => {
		const notes = rewritten(30, ':2 (0.6{pm} 2.5 2.4) (0.6 2.5{pm} 2.4) |');
		// A strum starts each string a little after the last: by the half bar, then.
		const bank = (half: number, key: number) =>
			notes.find((note) => Math.floor(note.tick / (2 * Q)) === half && note.key === key)?.bank;
		expect([bank(0, 40), bank(0, 47), bank(0, 52)]).toEqual([101, 0, 0]);
		expect([bank(1, 40), bank(1, 47), bank(1, 52)]).toEqual([0, 101, 0]);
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

describe('rewriteMidi: a bar that repeats the one before', () => {
	/** What each bar of a tab plays, from its own start: all but how hard, which differs from note to note. */
	const bars = (program: number, notes: string) => {
		const all = rewritten(program, notes);
		const last = Math.floor(all[all.length - 1].tick / (4 * Q));
		return Array.from({ length: last + 1 }, (_, i) =>
			all
				.filter((note) => Math.floor(note.tick / (4 * Q)) === i)
				.map(({ tick, key, bank, end }) => ({
					tick: tick - i * 4 * Q,
					key,
					bank,
					end: end - i * 4 * Q
				}))
		);
	};
	const MUTED = ':4 0.6{pm} x.6 12.3{nh} 3.6';
	const SLURRED = ':4 5.3{h} 7.3 0.4 r';

	it('plays the technique sounds of the bar it repeats', () => {
		const [first, second, third] = bars(30, `${MUTED} | \\simile simple | \\simile simple |`);
		expect(banksOf(first)).toEqual([101, 102, 103, 0]);
		expect(second).toEqual(first);
		expect(third).toEqual(first);
	});

	it('plays those of the two bars two bars repeat, as often as they do', () => {
		const [first, second, ...rest] = bars(
			30,
			`${MUTED} | ${SLURRED} | ${'\\simile firstofdouble | \\simile secondofdouble | '.repeat(2)}`
		);
		expect(banksOf(second)).toEqual([0, 0, 0]);
		expect(rest).toEqual([first, second, first, second]);
	});

	it('rings, ties and slides its notes as in the bar it repeats', () => {
		const tab = ':8 5.3{sl} 7.3 0.4 -.4 :4 3.2 0.1 | \\simile simple |';
		const [first, second] = bars(27, tab);
		expect(first.map((note) => note.end)).toEqual([4 * Q, 4 * Q, 4 * Q, 4 * Q]);
		expect(second).toEqual(first);
		// The slide arrives where the first bar's does.
		const midi = rewrittenMidi(27, tab);
		expect(pitchesAt(midi, 0.75 * Q)).toEqual([62]);
		expect(pitchesAt(midi, 4.75 * Q)).toEqual([62]);
	});
});

describe('rewriteMidi: a slap on dead strings', () => {
	const strings = [40, 45, 50, 55, 59, 64];

	it('plays the dead sound of every string, where the program has one', () => {
		const notes = rewritten(25, ':4 3.6 r{ds} 3.6 r |');
		const slap = notes.filter((note) => note.tick === Q);
		expect(slap.map((note) => note.key).sort()).toEqual(strings);
		expect(banksOf(slap)).toEqual(Array(6).fill(102));
		expect(banksOf(notes.filter((note) => note.tick !== Q))).toEqual([0, 0]);
		expect(banksOf(rewritten(0, ':4 r{ds} r r r |'))).toEqual(Array(6).fill(0));
	});

	it('is told from a note of the same key right after it', () => {
		const notes = rewritten(25, ':16 r{ds} :2 0.1 r |');
		expect(banksOf(notes.filter((note) => note.tick === 0))).toEqual(Array(6).fill(102));
		expect(banksOf(notes.filter((note) => note.tick > 0))).toEqual([0]);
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

	it('takes turns with every take of a recorded technique, however many the track’s own sound has', () => {
		const recorded = {
			30: { banks: { plain: [0], palmMute: [80, 81, 82] }, recorded: { palmMute: [1, 1, 1] } }
		};
		const banks = banksOf(
			rewritten(30, ':8 0.6{pm} 0.6{pm} 0.6{pm} 0.6{pm} | '.repeat(8), recorded)
		);
		expect(banks.every((bank, i) => bank !== banks[i - 1])).toBe(true);
		expect(new Set(banks)).toEqual(new Set([80, 81, 82]));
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

describe('rewriteMidi: a track told its sound', () => {
	const STRINGS = ':8 0.1 0.2 0.3 0.4 0.5 0.6 r r | ';
	const told = (program: number, notes: string, sound: 'twelve' | 'unison' | 'ukulele') =>
		played(rewrittenMidi(program, notes, { sounds: VOICED, told: sound }));

	it('plays a ukulele’s plain notes with the ukulele, never the same take twice running', () => {
		const notes = told(24, ':8 0.1 0.1 0.1 0.1 0.1 0.1 0.1 0.1 | '.repeat(4), 'ukulele');
		const banks = banksOf(notes);
		expect(new Set(banks)).toEqual(new Set([126, 127]));
		expect(banks.every((bank, i) => bank !== banks[i - 1])).toBe(true);
		expect(notes.every((note) => note.program === 24)).toBe(true);
	});

	it('keeps the program’s own muted, dead and harmonic notes, and hammers on its own', () => {
		const notes = told(24, ':8 0.1 0.1{pm} x.1 12.3{nh} 0.2 2.2{h} 3.2 r |', 'ukulele');
		expect(banksOf(notes).map((bank) => (bank >= 126 ? 'ukulele' : bank))).toEqual([
			'ukulele',
			101,
			102,
			103,
			'ukulele',
			'ukulele',
			'ukulele'
		]);
	});

	it('pairs a twelve-string’s two highest strings in unison, the others an octave apart', () => {
		const notes = told(25, STRINGS.repeat(4), 'twelve');
		// Open strings from the highest: E4 B3 G3 D3 A2 E2.
		const of = (key: number) => notes.filter((note) => note.key === key).map((note) => note.bank);
		for (const key of [64, 59]) expect(of(key).every((b) => b >= 120 && b <= 122)).toBe(true);
		for (const key of [55, 50, 45, 40]) {
			expect(of(key).every((b) => b >= 123 && b <= 125)).toBe(true);
			expect(of(key).every((bank, i, all) => bank !== all[i - 1])).toBe(true);
		}
	});

	it('pairs every string of a mandolin in unison', () => {
		const banks = banksOf(told(25, STRINGS.repeat(2), 'unison'));
		expect(banks).toHaveLength(12);
		expect(banks.every((bank) => bank >= 120 && bank <= 122)).toBe(true);
	});

	it('keeps a note in the layer of the sound it plays', () => {
		// A bar's first note is struck harder than mezzo-forte (79) is written: past a layer that starts at 80.
		const steel = VOICED[25];
		const octave = { ...steel.extras!.octave!, layers: [80] };
		const layered = { 25: { ...steel, extras: { ...steel.extras, octave } } };
		const firsts = (sounds: typeof VOICED) =>
			played(
				rewrittenMidi(25, '\\ro :8 0.6{dy mf} r r r r r r r | \\rc 30 r |', {
					sounds,
					told: 'twelve'
				})
			).map((note) => note.velocity);
		expect(Math.max(...firsts(VOICED))).toBeGreaterThan(79);
		expect(Math.max(...firsts(layered))).toBe(79);
	});

	it('plays a track told a sound its program lacks, or told nothing, as written', () => {
		expect(banksOf(told(25, STRINGS, 'ukulele')).every((bank) => bank < 120)).toBe(true);
		const plain = played(rewrittenMidi(25, STRINGS, { sounds: VOICED }));
		expect(banksOf(plain).every((bank) => bank < 120)).toBe(true);
		expect(banksOf(told(30, STRINGS, 'twelve'))).toEqual([0, 0, 0, 0, 0, 0]);
	});
});

describe('usualSound', () => {
	const track = (name: string, program: number, tuning = 'E4 B3 G3 D3 A2 E2') =>
		alphaTab.importer.ScoreLoader.loadAlphaTex(
			`\\track "${name}" { instrument ${program} }
\\staff { tabs }
\\tuning (${tuning})
:4 0.1 0.1 0.1 0.1 |`,
			new alphaTab.Settings()
		).tracks[0];

	it('tells a ukulele and a mandolin by their strings', () => {
		expect(usualSound(track('Guitar', 24, 'A4 E4 C4 G4'), VOICED)).toBe('ukulele');
		expect(usualSound(track('Guitar', 24, 'A4 E4 C4 G3'), VOICED)).toBe('ukulele');
		expect(usualSound(track('Guitar', 25, 'E5 A4 D4 G3'), VOICED)).toBe('unison');
		expect(usualSound(track('Guitar', 25), VOICED)).toBeNull();
		expect(usualSound(track('Bass', 33, 'G2 D2 A1 E1'), VOICED)).toBeNull();
	});

	it('tells a twelve-string guitar, a mandolin and a ukulele by the track’s name', () => {
		expect(usualSound(track('12-String Guitar', 25), VOICED)).toBe('twelve');
		expect(usualSound(track('Twelve string', 25), VOICED)).toBe('twelve');
		expect(usualSound(track('12 str. acoustic', 25), VOICED)).toBe('twelve');
		expect(usualSound(track('Mandolin', 25), VOICED)).toBe('unison');
		expect(usualSound(track('Uke', 24), VOICED)).toBe('ukulele');
		expect(usualSound(track('Track 12', 25), VOICED)).toBeNull();
	});

	it('offers only the sounds the SoundFont has for the track’s program', () => {
		expect(soundsOf(24, VOICED)).toEqual(['ukulele']);
		expect(soundsOf(25, VOICED)).toEqual(['twelve', 'unison']);
		expect(soundsOf(30, VOICED)).toEqual([]);
		expect(soundsOf(25, SOUNDS)).toEqual([]);
		// A ukulele written as a steel guitar, which has none: as written.
		expect(usualSound(track('Ukulele', 25, 'A4 E4 C4 G4'), VOICED)).toBeNull();
		expect(usualSound(track('12-string', 30), VOICED)).toBeNull();
	});

	it('goes by the instrument the track starts with, not the one it names', () => {
		const starting = (named: number, starts: number) => {
			const guitar = track('Guitar', named, 'A4 E4 C4 G4');
			const change = new alphaTab.model.Automation();
			change.type = alphaTab.model.AutomationType.Instrument;
			change.value = starts;
			guitar.staves[0].bars[0].voices[0].beats[0].automations = [change];
			return guitar;
		};
		expect(usualSound(starting(0, 24), VOICED)).toBe('ukulele');
		expect(usualSound(starting(24, 0), VOICED)).toBeNull();
	});

	it('tells a brush kit and a jazz kit by a drum track’s name', () => {
		const drums = (name: string) =>
			alphaTab.importer.ScoreLoader.loadAlphaTex(
				drumTab(':4 KickHit SnareHit KickHit SnareHit |').replace('"Drums"', `"${name}"`),
				new alphaTab.Settings()
			).tracks[0];
		expect(usualSound(drums('Drums'), VOICED)).toBeNull();
		expect(usualSound(drums('Drums (brushes)'), VOICED)).toBe('brush');
		expect(usualSound(drums('Jazz Kit'), VOICED)).toBe('jazz');
		// A guitar is no kit, whatever its name.
		expect(usualSound(track('Jazz guitar', 26), VOICED)).toBeNull();
	});
});

describe('rewriteMidi: drum kits', () => {
	const TWO = `${drumTab(':4 KickHit SnareHit KickHit SnareHit |')}
\\track "Percussion" { instrument percussion }
\\staff { score }
\\clef neutral
\\articulation defaults
:4 HiHatClosed HiHatClosed HiHatClosed HiHatClosed |`;
	const kits = (midi: alphaTab.midi.MidiFile) =>
		played(midi).map((note) => `${note.key}:${note.program}`);
	/** The program alphaTab gives an alphaTex drum track: no kit's, so the standard kit plays. */
	const WRITTEN = 25;

	it('plays a drum track as its file says until it is told a kit', () => {
		const tex = drumTab(':4 KickHit SnareHit KickHit SnareHit |');
		const hits = (kit: number) => [35, 38, 35, 38].map((key) => `${key}:${kit}`);
		expect(kits(midiOf(tex))).toEqual(hits(WRITTEN));
		expect(kits(midiOf(tex, SOUNDS, { 0: 'brush' }))).toEqual(hits(40));
		expect(kits(midiOf(tex, SOUNDS, { 0: 'standard' }))).toEqual(hits(0));
	});

	it('gives one drum track the kit it is told and leaves the other its own, though alphaTab plays both on a channel', () => {
		const hits = (kits: number[]) =>
			['35', '35', '38', '38', '42', '42', '42', '42'].map((key, i) => `${key}:${kits[i >> 2]}`);
		const told = (sounds: TrackSounds) => kits(midiOf(TWO, SOUNDS, sounds)).sort();
		expect(told({ 0: 'jazz' })).toEqual(hits([32, 0]));
		expect(told({ 1: 'jazz' })).toEqual(hits([WRITTEN, 32]));
		expect(told({ 0: 'brush', 1: 'brush' })).toEqual(hits([40, 40]));
	});

	it('leaves a track of strings told a kit, and a drum track told strings, as written', () => {
		const guitar = played(
			rewrittenMidi(25, ':4 0.6 2.5 2.4 2.3 |', { sounds: VOICED, told: 'brush' })
		);
		expect(guitar.every((note) => note.bank < 120 && note.program === 25)).toBe(true);
		const tex = drumTab(':4 KickHit SnareHit KickHit SnareHit |');
		expect(kits(midiOf(tex, VOICED, { 0: 'twelve' }))).toEqual(
			[35, 38, 35, 38].map((key) => `${key}:${WRITTEN}`)
		);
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

	it('stops at a slap on the dead strings, which the hand silences', () => {
		const notes = rewritten(25, ':4 3.6 r{ds} 0.1 r |');
		expect(notes.find((note) => note.key === 43)?.end).toBe(Q);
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

	it('rings every string of a pinch, whichever is written first', () => {
		// The bass rings to the rest, the treble until its string plays again.
		for (const pinch of ['(0.6 0.2)', '(0.2 0.6)']) {
			const notes = rewritten(25, `:8 ${pinch} 0.3 1.2 0.3 r r r r |`);
			const end = (key: number) => notes.find((note) => note.key === key)?.end;
			expect([end(40), end(59)]).toEqual([2 * Q, Q]);
		}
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
		// alphaTab plays every palm mute for a twelfth of a second, however long it is written.
		const muted = rewritten(30, ':4 0.6{pm} 0.5{pm st} :2 0.4{pm} |');
		expect(muted.map((note) => note.end)).toEqual([Q, expect.any(Number), 4 * Q]);
		expect(muted[1].end).toBeLessThan(2 * Q);
		expect(rewritten(27, ':4 x.6 0.5{st} 0.4 0.3 |')[1].end).toBe(Q + Q / 2);
	});

	it('holds a palm mute to the end of its tie, and lets a clean guitar’s ring under the palm', () => {
		const tied = rewritten(30, ':4 0.6 0.6 0.6 0.6{pm} | -.6{pm} 0.6 0.6 0.6 |');
		expect(tied[3].end).toBe(5 * Q);
		const clean = rewritten(27, ':4 0.6{pm} 0.5{pm} 0.6{pm} 0.4 |');
		expect(clean.map((note) => note.end)).toEqual([2 * Q, 4 * Q, 4 * Q, 4 * Q]);
	});

	it('plays a track whose file names another bank with the SoundFont’s own sounds', () => {
		// Tabster's SoundFont has no bank 8 (General MIDI's variations): it would be silent.
		const notes = rewritten(30, ':4 0.6{pm} x.6 0.6 0.6 |', SOUNDS, 8);
		expect(banksOf(notes)).toEqual([101, 102, 0, 0]);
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
				(event.controller as number) === CONTROLLERS.bus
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

describe('rewriteMidi: legato', () => {
	it('plays a hammered, pulled, tapped or trilled note with the sound its string has', () => {
		const slurs = ':8 5.3{h} 7.3{h} 5.3 7.3{lht} 5.3 5.3{tt} r r | :4 5.3{tr 7 16} 5.3 r r |';
		const notes = rewritten(30, slurs);
		expect(banksOf(notes).every((bank) => bank === 0)).toBe(true);
		expect(notes.every((note) => note.program === 30)).toBe(true);
	});

	it('keeps a muted note’s own sound when it is hammered on', () => {
		expect(banksOf(rewritten(30, ':4 5.3{h} 7.3{pm} r r |'))).toEqual([0, 101]);
	});

	it('keeps to the take its string sounds', () => {
		const run = ':8 5.3{h} 7.3{h} 5.3{h} 7.3{h} 5.3{h} 7.3{h} 5.3{h} 7.3 |';
		expect(new Set(banksOf(rewritten(27, run, TAKES))).size).toBe(1);
		const picked = rewritten(27, run.replaceAll('{h}', ''), TAKES);
		expect(new Set(banksOf(picked)).size).toBeGreaterThan(1);
	});

	it('takes one of the string’s own takes after a mute with more of them', () => {
		const sounds = {
			30: {
				tails: [6, 6],
				banks: { plain: [0, 71], palmMute: [80, 81, 82, 83, 84, 85] },
				recorded: { palmMute: [1, 1, 1, 1, 1, 1] }
			}
		};
		const banks = banksOf(
			rewritten(30, ':8 5.3{pm h} 7.3 5.3{pm h} 7.3 r r r r | '.repeat(8), sounds)
		);
		const muted = banks.filter((_, i) => i % 2 === 0);
		expect(new Set(muted).size).toBeGreaterThan(3);
		for (const bank of banks.filter((_, i) => i % 2 === 1)) expect([0, 71]).toContain(bank);
	});
});

/**
 * What a tab's MIDI tells the synthesizer of its slurred notes: the kind and
 * how much higher the string sounded before (null: it was still), each right
 * before the note-on it is about.
 */
function slurs(midi: alphaTab.midi.MidiFile) {
	return midi.events.flatMap((event, i) => {
		if (!(event instanceof alphaTab.midi.ControlChangeEvent)) return [];
		const kind = (['hammer', 'pull'] as const).find(
			(slur) => CONTROLLERS[slur] === (event.controller as number)
		);
		if (!kind) return [];
		const next = midi.events[i + 1];
		if (!(next instanceof alphaTab.midi.NoteOnEvent)) throw new Error('A slur without its note');
		expect([next.tick, next.channel]).toEqual([event.tick, event.channel]);
		return [[kind, event.value === 0 ? null : event.value - SLUR_FROM, next.noteKey]];
	});
}

describe('rewriteMidi: slurs', () => {
	it('says what the string sounded, right before each hammered or pulled note', () => {
		expect(slurs(rewrittenMidi(30, ':8 5.3{h} 7.3{h} 5.3 5.3 :4 7.3{h} 9.3 |'))).toEqual([
			['hammer', -2, 62],
			['pull', 2, 60],
			['hammer', -2, 64]
		]);
	});

	it('follows a string through a tie, a trill and a tap', () => {
		expect(slurs(rewrittenMidi(30, ':16 5.3 -.3{h} 7.3 r :4 r r r |'))).toEqual([
			['hammer', -2, 62]
		]);
		expect(slurs(rewrittenMidi(30, ':4 5.3{tr 7 16} r r r |'))).toEqual([
			['hammer', -2, 62],
			['pull', 2, 60],
			['hammer', -2, 62]
		]);
		expect(slurs(rewrittenMidi(30, ':8 5.3 12.3{tt h} 5.3 r :2 r |'))).toEqual([
			['hammer', -7, 67],
			['pull', 7, 60]
		]);
	});

	it('knows a string that was still, whatever the others do', () => {
		expect(slurs(rewrittenMidi(30, ':8 5.3 7.4{lht} r 9.3{tt} :2 r |'))).toEqual([
			['hammer', null, 57],
			['hammer', null, 64]
		]);
	});

	it('hammers a double stop’s notes together, each from its own string', () => {
		const midi = rewrittenMidi(30, ':8 (5.3{h} 5.2{h}) (7.3 7.2) r r :2 r |');
		expect(slurs(midi).map(([kind, up]) => [kind, up])).toEqual([
			['hammer', -2],
			['hammer', -2]
		]);
		const notes = played(midi).filter((note) => note.tick > Q / 4);
		expect(new Set(notes.map((note) => note.tick)).size).toBe(1);
	});

	it('says nothing of picked or muted notes', () => {
		expect(slurs(rewrittenMidi(30, ':8 5.3 7.3 5.3{h} 7.3{pm} r r r r |'))).toEqual([]);
	});

	it('plays a slurred note as loud as it is written: the string says how loud it is', () => {
		// alphaTab plays it a dynamic under forte (79); a picked note is within a decibel or two of 95.
		const run = ':8 5.3{h} 7.3{h} 5.3{h} 7.3{h} 5.3{h} 7.3{h} 5.3{h} 7.3 |';
		const plain = played(rewrittenMidi(30, run, { sounds: null }));
		expect(plain.slice(1).every((note) => note.velocity === 79)).toBe(true);
		for (const note of rewritten(30, run)) expect(note.velocity).toBeGreaterThan(84);
	});
});

/** A tick's worth of seconds at 120 beats a minute. */
const TICK = 60 / (120 * Q);
const E_MAJOR = '(0.6 2.5 2.4 1.3 0.2 0.1)';

describe('rewriteMidi: strums', () => {
	it('strikes a chord’s strings one after the other from the lowest, never before the beat', () => {
		const notes = rewritten(25, `:2 r ${E_MAJOR} |`);
		expect(notes.map((note) => note.key)).toEqual([40, 47, 52, 56, 59, 64]);
		const starts = notes.map((note) => note.tick - 2 * Q);
		expect(starts[0]).toBe(0);
		expect(starts.every((start, i) => i === 0 || start > starts[i - 1])).toBe(true);
		// Struck by itself: 8 to 15 ms across the six strings.
		const width = starts[5] * TICK;
		expect(width).toBeGreaterThanOrEqual(0.0075);
		expect(width).toBeLessThanOrEqual(0.0155);
		expect(notes.every((note) => note.end === 4 * Q)).toBe(true);
	});

	it('strums a run of chords down on the count and up between, more slowly', () => {
		const notes = rewritten(25, `:8 ${E_MAJOR} ${E_MAJOR} ${E_MAJOR} ${E_MAJOR} r r r r |`);
		const chord = (i: number) => notes.filter((note) => Math.floor(note.tick / (Q / 2)) === i);
		const byTime = (i: number) =>
			chord(i)
				.sort((a, b) => a.tick - b.tick)
				.map((note) => note.key);
		expect(byTime(0)).toEqual([40, 47, 52, 56, 59, 64]);
		expect(byTime(1)).toEqual([64, 59, 56, 52, 47, 40]);
		expect(byTime(2)).toEqual([40, 47, 52, 56, 59, 64]);
		// Eighths at 120: the hand's way down and up is half a second, 11% of it is over the 40 ms it takes at most.
		for (let i = 0; i < 4; i++) {
			const ticks = chord(i).map((note) => note.tick - (i * Q) / 2);
			expect(Math.min(...ticks)).toBe(0);
			expect(Math.max(...ticks) * TICK).toBeCloseTo(0.04, 3);
		}
	});

	it('strikes chords a quarter note apart all down', () => {
		const notes = rewritten(25, `:4 ${E_MAJOR} ${E_MAJOR} ${E_MAJOR} ${E_MAJOR} |`);
		for (let i = 0; i < 4; i++) {
			const chord = notes.filter((note) => Math.floor(note.tick / Q) === i);
			expect(chord.sort((a, b) => a.tick - b.tick).map((note) => note.key)).toEqual([
				40, 47, 52, 56, 59, 64
			]);
		}
	});

	it('crosses fewer strings in less time, and follows a written pick stroke', () => {
		const power = rewritten(30, ':8 (0.6 2.5 2.4) (0.6 2.5 2.4){su} r r r r r r |');
		const first = power.filter((note) => note.tick < Q / 2);
		const second = power.filter((note) => note.tick >= Q / 2);
		expect(Math.max(...first.map((note) => note.tick)) * TICK).toBeCloseTo(0.016, 3);
		expect(second.sort((a, b) => a.tick - b.tick).map((note) => note.key)).toEqual([52, 47, 40]);
	});

	it('leaves a chord with a written brush, an arpeggio or a bass’s to alphaTab', () => {
		const brushed = midiTicks(30, ':4 (0.6 2.5 2.4){bd 240} r r r |');
		expect(brushed.rewritten).toEqual(brushed.plain);
		const bass = rewritten(33, ':4 (0.4 2.3) r r r |');
		expect(bass.map((note) => note.tick)).toEqual([0, 0]);
	});

	it('switches a strummed note’s sound at the note’s own tick', () => {
		const midi = rewrittenMidi(27, `:2 (0.6{pm} 2.5{pm} 2.4{pm} 1.3 0.2 0.1) r |`, {
			sounds: TAKES
		});
		const notes = played(midi);
		expect(
			notes.filter((note) => note.bank >= 80 && note.bank <= 83).map((note) => note.key)
		).toEqual([40, 47, 52]);
		// Each switch to a bank sits with the note-on it is for.
		midi.events.forEach((event, index) => {
			if (!(event instanceof alphaTab.midi.ControlChangeEvent)) return;
			if (event.controller !== alphaTab.midi.ControllerType.BankSelectCoarse) return;
			if (event.value === 0) return;
			const on = midi.events[index + 2];
			expect(on).toBeInstanceOf(alphaTab.midi.NoteOnEvent);
			expect([midi.events[index + 1].tick, on.tick]).toEqual([event.tick, event.tick]);
		});
		expect(new Set(notes.map((note) => note.tick)).size).toBe(6);
	});

	it('keeps a bent note of a chord on the beat, with its bend', () => {
		const notes = rewritten(30, ':2 (0.6 2.5 2.4{b (0 4)}) r |');
		expect(notes.find((note) => note.key === 52)?.tick).toBe(0);
		expect(notes.find((note) => note.key === 47)?.tick).toBeGreaterThan(0);
	});
});

describe('rewriteMidi: strength', () => {
	const line = ':8 5.3 5.3 5.3 5.3 5.3 5.3 5.3 5.3 | 5.3 5.3 5.3 5.3 5.3 5.3 5.3 5.3 |';

	it('strikes no two notes quite alike, a bar’s first the hardest, the same every time', () => {
		const velocities = rewritten(30, line).map((note) => note.velocity);
		expect(new Set(velocities).size).toBeGreaterThan(3);
		// Forte is 95: within a decibel and a bit either way, the first of each bar a decibel up.
		expect(Math.min(...velocities)).toBeGreaterThanOrEqual(87);
		expect(Math.max(...velocities)).toBeLessThanOrEqual(116);
		const mean = (values: number[]) =>
			values.reduce((sum, value) => sum + value, 0) / values.length;
		const firsts = [velocities[0], velocities[8]];
		const others = velocities.filter((_, i) => i % 8 !== 0);
		expect(mean(firsts)).toBeGreaterThan(mean(others) + 5);
		expect(rewritten(30, line).map((note) => note.velocity)).toEqual(velocities);
	});

	it('plays an upstroke lighter and each string of a strum softer than the last', () => {
		const notes = rewritten(25, `:8 ${E_MAJOR} ${E_MAJOR} ${E_MAJOR} ${E_MAJOR} r r r r |`);
		const chord = (i: number) =>
			notes
				.filter((note) => Math.floor(note.tick / (Q / 2)) === i)
				.sort((a, b) => a.tick - b.tick)
				.map((note) => note.velocity);
		const mean = (values: number[]) =>
			values.reduce((sum, value) => sum + value, 0) / values.length;
		expect(mean(chord(2))).toBeGreaterThan(mean(chord(1)) + 8);
		expect(chord(2)[0]).toBeGreaterThan(chord(2)[5] + 10);
	});

	it('keeps a note in the layer of samples its written dynamic plays', () => {
		const soft = rewritten(
			27,
			`:8 ${E_MAJOR}{dy mp} ${E_MAJOR} ${E_MAJOR} ${E_MAJOR} r r r r |`,
			TAKES
		);
		const loud = rewritten(
			27,
			`:8 ${E_MAJOR}{dy mf} ${E_MAJOR} ${E_MAJOR} ${E_MAJOR} r r r r |`,
			TAKES
		);
		expect(soft.length).toBe(24);
		expect(soft.every((note) => note.velocity < 72)).toBe(true);
		expect(loud.every((note) => note.velocity >= 72)).toBe(true);
		expect(new Set(loud.map((note) => note.velocity)).size).toBeGreaterThan(1);
	});

	it('keeps a note in its layer when the samples have more than two', () => {
		const four = { 27: { ...TAKES[27], layers: [40, 72, 104] } };
		const at = (dynamic: string) =>
			rewritten(
				27,
				`:8 ${E_MAJOR}{dy ${dynamic}} ${E_MAJOR} ${E_MAJOR} ${E_MAJOR} r r r r |`,
				four
			).map((note) => note.velocity);
		expect(at('pp').every((velocity) => velocity < 40)).toBe(true);
		expect(at('mp').every((velocity) => velocity >= 40 && velocity < 72)).toBe(true);
		expect(at('f').every((velocity) => velocity >= 72 && velocity < 104)).toBe(true);
		expect(at('fff').every((velocity) => velocity >= 104)).toBe(true);
	});

	it('strikes a piano’s keys no two alike either, and plays an organ’s all the same', () => {
		const keys = (program: number) =>
			played(
				midiOf(
					`\\tempo 120\n\\track "Keys" { instrument ${program} }\n\\staff { score }\n:8 C4 C4 C4 C4 C4 C4 C4 C4 |`
				)
			).map((note) => note.velocity);
		const piano = keys(0);
		expect(new Set(piano).size).toBeGreaterThan(3);
		expect(piano[0]).toBeGreaterThan(Math.max(...piano.slice(1)));
		expect(keys(0)).toEqual(piano);
		expect(keys(16)).toEqual(Array(8).fill(95));
	});
});

/** The notes of a one-track tab on a standard staff, as the synthesizer plays them. */
const keyboard = (program: number, notes: string) =>
	played(
		midiOf(`\\tempo 120\n\\track "Keys" { instrument ${program} }\n\\staff { score }\n${notes}`)
	);

describe('rewriteMidi: hands on keys', () => {
	it('strikes the keys of a chord a few milliseconds apart, never early, the same every time', () => {
		const notes = keyboard(0, ':2 (C4 E4 G4 C5) (C4 E4 G4 C5) |');
		const first = notes.filter((note) => note.tick < 2 * Q).map((note) => note.tick);
		const second = notes.filter((note) => note.tick >= 2 * Q).map((note) => note.tick - 2 * Q);
		// 8 ms at 120 quarters a minute: 15 ticks.
		for (const tick of [...first, ...second]) {
			expect(tick).toBeGreaterThanOrEqual(0);
			expect(tick).toBeLessThanOrEqual(16);
		}
		expect(new Set(first).size).toBeGreaterThan(1);
		expect(first).not.toEqual(second);
		expect(keyboard(0, ':2 (C4 E4 G4 C5) (C4 E4 G4 C5) |').map((note) => note.tick)).toEqual(
			notes.map((note) => note.tick)
		);
	});

	it('leaves single notes, an organ’s chords and a bass’s where they are written', () => {
		expect(keyboard(0, ':4 C4 E4 G4 C5 |').map((note) => note.tick)).toEqual([0, Q, 2 * Q, 3 * Q]);
		expect(keyboard(16, ':2 (C4 E4 G4) (C4 E4 G4) |').map((note) => note.tick)).toEqual([
			0,
			0,
			0,
			2 * Q,
			2 * Q,
			2 * Q
		]);
		const bass = rewritten(33, ':2 (3.4 5.3) (3.4 5.3) |').map((note) => note.tick);
		expect(bass).toEqual([0, 0, 2 * Q, 2 * Q]);
	});

	it('spreads the chords of a piano written on strings as a piano’s, not as a strum', () => {
		const notes = rewritten(0, `:2 ${E_MAJOR} ${E_MAJOR} |`).filter((note) => note.tick < 2 * Q);
		expect(notes.length).toBe(6);
		expect(Math.max(...notes.map((note) => note.tick))).toBeLessThanOrEqual(16);
		// A strum's strings are softer one by one; hands differ a little, in no order.
		const byString = notes.map((note) => note.velocity);
		expect(Math.max(...byString) - Math.min(...byString)).toBeLessThan(12);
	});
});

describe('rewriteMidi: sustain pedal', () => {
	const ends = (notes: string) => keyboard(0, notes).map((note) => note.end);

	it('lets notes sound on to where the pedal is lifted', () => {
		expect(ends(':4 C4{spd} E4 G4 C5{spu} | C4 E4 G4 C5 |')).toEqual([
			3 * Q,
			3 * Q,
			3 * Q,
			4 * Q,
			5 * Q,
			6 * Q,
			7 * Q,
			8 * Q
		]);
	});

	it('ends a note where its key is struck again', () => {
		expect(ends(':4 C4{spd} E4 C4 G4{spu} |')).toEqual([2 * Q, 3 * Q, 3 * Q, 4 * Q]);
	});

	it('does not catch a note that ends as the pedal goes down', () => {
		expect(ends(':4 C4 E4{spd} G4 C5{spe} |')).toEqual([Q, 4 * Q, 4 * Q, 4 * Q]);
	});

	it('holds through the bars between down and up, and lifts where a repeat jumps back', () => {
		expect(ends(':1 C4{spd} | E4 | G4{spe} | C5 |')).toEqual([12 * Q, 12 * Q, 12 * Q, 16 * Q]);
		expect(ends('\\ro :2 C4 E4{spd} | \\rc 2 :1 G4 |')).toEqual([
			2 * Q,
			8 * Q,
			8 * Q,
			10 * Q,
			16 * Q,
			16 * Q
		]);
	});

	it('is worked in a bar that repeats the one before as in that bar', () => {
		expect(ends(':4 C4{spd} E4 G4{spu} C5 | \\simile simple |')).toEqual(
			[2, 2, 3, 4, 6, 6, 7, 8].map((beats) => beats * Q)
		);
		// Held on through the repeated bar, and lifted after it.
		expect(ends(':1 C4{spd} | \\simile simple | :2 E4{spu} G4 |')).toEqual(
			[4, 8, 10, 12].map((beats) => beats * Q)
		);
	});

	it('leaves a track without a pedal alone', () => {
		expect(ends(':4 C4 E4 G4 C5 |')).toEqual([Q, 2 * Q, 3 * Q, 4 * Q]);
	});
});
