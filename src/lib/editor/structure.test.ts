import * as alphaTab from '@coderline/alphatab';
import { describe, expect, it } from 'vitest';
import { applyNotation } from '#lib/player/notation.js';
import { midiOfScore, played } from '#lib/player/testing.js';
import { fixtureText } from '#lib/server/testing.js';
import type { Editor } from './editor';
import { barFill, type Score } from './model';
import { barInfo, beamingAt, tempoAt, TRIPLET_FEELS } from './structure';
import { describeScore, describeStaff, editorFor, guitarTex, saved, serialised } from './testing';

const { TripletFeel } = alphaTab.model;

/** Puts the caret on a bar and beat (from 0) and a string as alphaTex counts it (1 the highest). */
function at(editor: Editor, bar: number, beat = 0, string = 1): Editor {
	editor.caret = { ...editor.caret, bar, beat, string: 7 - string };
	return editor;
}

/** Every track's bars, so a change in one track's shape shows. */
function everything(score: Score): string[] {
	return score.tracks.map((track) =>
		track.staves.map((staff) => `${staff.bars.length}: ${describeStaff(staff)}`).join(' / ')
	);
}

/** A pickup of a quarter note, and a second track that rests in it. */
const PICKUP = `\\track "A" \\staff { tabs } \\ac :4 0.1 | :1 1.1 | 3.1
\\track "B" \\staff { tabs } r.1 | r | r`;

/** When the notes of the first track play, in ticks. */
const noteTicks = (score: Score) => played(midiOfScore(score)).map((note) => note.tick);

const ode = () => editorFor(fixtureText('ode-to-joy'));

function roundTrip(score: Score): Score {
	const bytes = new alphaTab.exporter.Gp7Exporter().export(score, null);
	return alphaTab.importer.ScoreLoader.loadScoreFromBytes(bytes);
}

describe('insert and delete bars', () => {
	it('inserts an empty bar in every track, before or after the caret bar', () => {
		const editor = at(ode(), 1, 2);
		const original = everything(editor.score);
		expect(editor.insertBar('after')).toMatchObject({ caret: { bar: 2, beat: 0 } });
		expect(editor.score.masterBars).toHaveLength(9);
		for (const track of editor.score.tracks) {
			expect(track.staves[0].bars).toHaveLength(9);
			expect(track.staves[0].bars[2].voices[0].beats[0].isEmpty).toBe(true);
		}
		expect(describeScore(editor.score, 0).split(' | ').slice(1, 4)).toEqual([
			'4:3.1, 4:1.1, 4:0.1, 4:3.2',
			'1:e',
			'4:1.2, 4:1.2, 4:3.2, 4:0.1'
		]);
		at(editor, 0).insertBar('before');
		expect(editor.score.masterBars).toHaveLength(10);
		expect(describeScore(editor.score, 1).split(' | ').slice(0, 2)).toEqual([
			'1:e',
			'2:3.3, 2:3.3'
		]);
		// The song still starts at its tempo.
		expect(editor.score.tempo).toBe(120);
		expect(editor.score.masterBars[1].tempoAutomations).toHaveLength(0);

		const inserted = everything(editor.score);
		editor.undo();
		editor.undo();
		expect(everything(editor.score)).toEqual(original);
		expect(editor.score.masterBars.map((bar) => bar.index)).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
		editor.redo();
		editor.redo();
		expect(everything(editor.score)).toEqual(inserted);
		expect(editor.caret).toMatchObject({ bar: 0, beat: 0 });
	});

	it('gives a new bar the time signature of the bar it is inserted beside', () => {
		const editor = at(editorFor(guitarTex('\\ts 3 4 :4 0.1 0.1 0.1 | \\ts 4 4 :1 0.1')), 0);
		editor.insertBar('after');
		expect(editor.score.masterBars.map((bar) => bar.timeSignatureNumerator)).toEqual([3, 3, 4]);
	});

	it('deletes the caret bar in every track and brings it back on undo', () => {
		const editor = at(ode(), 3, 1);
		const original = everything(editor.score);
		const playbackStarts = () =>
			editor.score.tracks[0].staves[0].bars[4].voices[0].beats.map(
				(beat) => beat.absolutePlaybackStart
			);
		const before = playbackStarts();
		expect(editor.deleteBar()).toMatchObject({ caret: { bar: 3, beat: 0 } });
		expect(editor.score.masterBars).toHaveLength(7);
		expect(editor.score.tracks.map((track) => track.staves[0].bars.length)).toEqual([7, 7, 7]);
		expect(describeScore(editor.score, 0).split(' | ')[3]).toBe('4:0.1, 4:0.1, 4:1.1, 4:3.1');
		editor.undo();
		expect(everything(editor.score)).toEqual(original);
		expect(playbackStarts()).toEqual(before);
		editor.redo();
		expect(editor.score.masterBars).toHaveLength(7);
	});

	it('keeps the opening tempo when the first bar goes, and never deletes the only bar', () => {
		const editor = at(editorFor(guitarTex(':1 0.1 | :1 3.1', '\\tempo 90')), 0);
		expect(editor.score.tempo).toBe(90);
		editor.deleteBar();
		expect(editor.score.tempo).toBe(90);
		expect(describeScore(editor.score)).toBe('1:3.1');
		expect(editor.deleteBar()).toBeNull();
		editor.undo();
		expect(describeScore(editor.score)).toBe('1:0.1 | 1:3.1');
		expect(editor.score.masterBars[0].tempoAutomations[0].value).toBe(90);
		expect(editor.score.masterBars[1].tempoAutomations).toHaveLength(0);
	});

	it('keeps the tempo set in a deleted bar, in the bar that takes its place', () => {
		const editor = at(editorFor(guitarTex(':1 0.1 | 0.1 | 0.1 | 0.1 | 0.1')), 2);
		const tempos = () => [0, 1, 2, 3, 4].map((bar) => tempoAt(editor.score, bar));
		editor.setTempo(180);
		editor.deleteBar();
		expect(tempos()).toEqual([120, 120, 180, 180, 180]);
		expect(barInfo(roundTrip(editor.score), 2)).toMatchObject({ tempo: 180, tempoChange: true });
		editor.undo();
		expect(tempos()).toEqual([120, 120, 180, 180, 180]);
		expect(editor.score.masterBars.map((bar) => bar.tempoAutomations.length)).toEqual([
			1, 0, 1, 0, 0
		]);
		// The next bar's own tempo stays.
		at(editor, 3).setTempo(60);
		at(editor, 2).deleteBar();
		expect(tempos().slice(0, 4)).toEqual([120, 120, 60, 60]);
		expect(editor.score.masterBars[2].tempoAutomations).toHaveLength(1);
		// The last of several counts, also in the first bar.
		const several = editorFor(guitarTex('\\tempo (90 0) \\tempo (200 0.5) :1 0.1 | 0.1 | 0.1'));
		several.deleteBar();
		expect(several.score.tempo).toBe(200);
		// The last bar has none after it.
		at(several, 1).setTempo(70);
		several.deleteBar();
		expect(tempoAt(several.score, 0)).toBe(200);
	});

	it('keeps the name of a section whose first bar is deleted, unless another starts there', () => {
		const editor = at(editorFor(guitarTex(':1 0.1 | 1.1 | 3.1 | 5.1')), 1);
		editor.setSection('Chorus');
		at(editor, 3).setSection('Verse');
		const before = serialised(editor.score);
		const sections = () =>
			editor.score.masterBars.map((_, bar) => barInfo(editor.score, bar).section);
		at(editor, 1).deleteBar();
		expect(sections()).toEqual(['', 'Chorus', 'Verse']);
		at(editor, 1).deleteBar();
		expect(sections()).toEqual(['', 'Verse']);
		editor.undo();
		editor.undo();
		expect(serialised(editor.score)).toBe(before);
	});

	it('makes a pickup bar a full one when a bar goes in before it', () => {
		// Guitar Pro keeps a pickup as the first bar only.
		const editor = at(editorFor(PICKUP), 0);
		const before = serialised(editor.score);
		editor.insertBar('before');
		const inserted = noteTicks(editor.score);
		expect(inserted).toEqual([3840, 7680, 11520]);
		expect(noteTicks(saved(editor.score))).toEqual(inserted);
		editor.undo();
		expect(noteTicks(editor.score)).toEqual([0, 960, 4800]);
		expect(serialised(editor.score)).toBe(before);
		editor.redo();
		expect(noteTicks(editor.score)).toEqual(inserted);
	});

	it('plays a pickup bar as long as its notes, whatever they were before', () => {
		const editor = at(editorFor(PICKUP), 0);
		const starts = [noteTicks(editor.score)];
		for (const duration of [8, 2, 4]) {
			editor.run('setDuration', duration);
			starts.push(noteTicks(editor.score));
			expect(noteTicks(saved(editor.score))).toEqual(starts.at(-1));
			expect(editor.score.masterBars.map((bar) => bar.start)).toEqual(starts.at(-1));
			// The other track rests for as long.
			const [rest] = editor.score.tracks[1].staves[0].bars[0].voices[0].beats;
			expect(rest.playbackDuration).toBe(starts.at(-1)![1]);
		}
		expect(starts.map(([, second]) => second)).toEqual([960, 480, 1920, 960]);
		at(editor, 1).setSection('Verse');
		at(editor, 0).run('setDuration', 2);
		at(editor, 1).setSection('Chorus');
		expect(noteTicks(editor.score)).toEqual([0, 1920, 5760]);
		while (editor.history.canUndo) editor.undo();
		expect(noteTicks(editor.score)).toEqual([0, 960, 4800]);
	});

	it('starts a repeat at the next bar when its first bar is deleted', () => {
		const order = (score: Score) =>
			played(midiOfScore(score))
				.map((note) => note.key - 64)
				.join(' ');
		const editor = at(editorFor(guitarTex(':1 0.1 | \\ro 1.1 | 3.1 | \\rc 2 5.1 | 7.1')), 1);
		const before = serialised(editor.score);
		expect(order(editor.score)).toBe('0 1 3 5 1 3 5 7');
		editor.deleteBar();
		expect(order(editor.score)).toBe('0 3 5 3 5 7');
		// Two bars become one, repeated by itself; the last one takes the repeat with it.
		editor.deleteBar();
		for (const score of [editor.score, roundTrip(editor.score)])
			expect(order(score)).toBe('0 5 5 7');
		editor.deleteBar();
		expect(order(editor.score)).toBe('0 7');
		expect(barInfo(editor.score, 1).repeatStart).toBe(false);
		for (let step = 0; step < 3; step++) editor.undo();
		expect(serialised(editor.score)).toBe(before);
	});

	it('mixes with note edits in one undo history', () => {
		const editor = at(ode(), 0, 0);
		const original = everything(editor.score);
		editor.run('setFret', 5);
		editor.insertBar('before');
		editor.run('setFret', 7);
		at(editor, 2, 1).run('rest');
		editor.deleteBar();
		const edited = everything(editor.score);
		for (let step = 0; step < 5; step++) expect(editor.undo()).not.toBeNull();
		expect(everything(editor.score)).toEqual(original);
		for (let step = 0; step < 5; step++) expect(editor.redo()).not.toBeNull();
		expect(everything(editor.score)).toEqual(edited);
	});
});

describe('time signature', () => {
	const beamed = (score: Score) => {
		applyNotation(score, 'both');
		// As alphaTab's worker draws it: from a copy that finds the groups in force itself.
		const { JsonConverter } = alphaTab.model;
		const drawn = JsonConverter.jsObjectToScore(
			JsonConverter.scoreToJsObject(score),
			new alphaTab.Settings()
		);
		return [drawn, saved(score)].map((each) =>
			each.masterBars.map((bar) => beamingAt(bar)?.groups.get(8)?.join('+'))
		);
	};
	const both = (groups: unknown[]) => [groups, groups];
	const eighths = (count: number) => Array(count).fill('0.1.8').join(' ');
	const [six, seven, eight] = [6, 7, 8].map(eighths);

	it('changes the bars up to the next change, and marks bars that no longer add up', () => {
		const editor = at(
			editorFor(
				guitarTex(':4 0.1 0.1 0.1 0.1 | 0.1 0.1 0.1 0.1 | \\ts 3 4 0.1 0.1 0.1 | 0.1 0.1 0.1')
			),
			1
		);
		const signatures = () =>
			editor.score.masterBars.map(
				(bar) => `${bar.timeSignatureNumerator}/${bar.timeSignatureDenominator}`
			);
		expect(editor.setTimeSignature({ numerator: 6, denominator: 8 })).not.toBeNull();
		expect(signatures()).toEqual(['4/4', '6/8', '3/4', '3/4']);
		const bars = editor.score.tracks[0].staves[0].bars;
		expect(barFill(bars[1])).toBe('long');
		expect(editor.score.masterBars[2].start).toBe(3840 + 2880);
		expect(editor.setTimeSignature({ numerator: 6, denominator: 8 })).toBeNull();
		expect(editor.setTimeSignature({ numerator: 0, denominator: 4 })).toBeNull();
		expect(editor.setTimeSignature({ numerator: 4, denominator: 3 })).toBeNull();
		editor.undo();
		expect(signatures()).toEqual(['4/4', '4/4', '3/4', '3/4']);
		at(editor, 2).setTimeSignature({ numerator: 2, denominator: 2 });
		expect(signatures()).toEqual(['4/4', '4/4', '2/2', '2/2']);
		expect(barInfo(editor.score, 3)).toMatchObject({ numerator: 2, denominator: 2 });
	});

	it('joins the notes as the new metre does where the file says how to join them', () => {
		// As most Guitar Pro files do: eighths in twos from bar 1 on. Bar 4 only follows that.
		const bars = Array(6).fill('0.1.8 0.1.8 0.1.8 0.1.8 0.1.8 0.1.8 0.1.8 0.1.8');
		bars[0] = `\\beaming (8 2 2 2 2) ${bars[0]}`;
		bars[3] = `\\ts 3 4 ${bars[3]}`;
		const editor = at(editorFor(guitarTex(bars.join(' | '))), 0);
		const groups = (score: Score) =>
			score.masterBars.map((bar) =>
				[...(beamingAt(bar)?.groups ?? [])]
					.map(([value, sizes]) => `${value}: ${sizes.join('+')}`)
					.join()
			);
		const [twos, before] = ['8: 2+2+2+2', serialised(editor.score)];
		expect(groups(editor.score)).toEqual(Array(6).fill(twos));

		editor.setTimeSignature({ numerator: 6, denominator: 8 });
		const threes = [...Array<unknown>(3).fill('8: 3+3'), ...Array<unknown>(3).fill(twos)];
		expect(groups(editor.score)).toEqual(threes);
		// A save gives the 3/4 bars after them their own metre's groups (beaming.ts).
		const kept = Array<unknown>(3).fill('8: 2+2+2');
		expect(groups(saved(editor.score))).toEqual([...threes.slice(0, 3), ...kept]);
		// A second change further on, and odd metres.
		at(editor, 1).setTimeSignature({ numerator: 7, denominator: 8 });
		const odd = ['8: 3+3', '8: 4+3', '8: 4+3', ...kept];
		expect(groups(editor.score)).toEqual(odd);
		expect(groups(saved(editor.score))).toEqual(odd);
		at(editor, 3).setTimeSignature({ numerator: 5, denominator: 16 });
		expect(groups(editor.score).slice(3)).toEqual(Array(3).fill('16: 3+2'));

		for (let step = 0; step < 3; step++) editor.undo();
		expect(serialised(editor.score)).toBe(before);
		expect(groups(editor.score)).toEqual(Array(6).fill(twos));
		editor.redo();
		expect(groups(editor.score)).toEqual(threes);
	});

	it('joins the notes after a deleted bar as that one said, on screen and in the file', () => {
		const twosThenThrees = `\\ts 6 8 \\beaming (8 2 2 2) ${six} | \\beaming (8 3 3) ${six} | ${six}`;
		const oddAround34 = `\\ts 7 8 \\beaming (8 2 2 3) ${seven} | \\ts 3 4 ${six} | \\ts 7 8 ${seven}`;
		const ownNext = `\\ts 4 4 \\beaming (8 4 4) ${eight} | \\beaming (8 2 2 2 2) ${eight}`;
		for (const [bars, deleted, before, after] of [
			[twosThenThrees, 1, ['2+2+2', '3+3', '3+3'], ['2+2+2', '3+3']],
			[oddAround34, 0, ['2+2+3', '2+2+2', '2+2+3'], [undefined, '2+2+3']],
			[ownNext, 0, ['4+4', '2+2+2+2'], ['2+2+2+2']]
		] as const) {
			const editor = at(editorFor(guitarTex(bars)), 0);
			expect(beamed(editor.score)).toEqual(both([...before]));
			at(editor, deleted).deleteBar();
			expect(beamed(editor.score)).toEqual(both([...after]));
			editor.undo();
			expect(beamed(editor.score)).toEqual(both([...before]));
			editor.redo();
			expect(beamed(editor.score)).toEqual(both([...after]));
		}
	});

	it('joins the notes of an inserted bar as those of the bar it is made from', () => {
		const odd = `\\ts 7 8 \\beaming (8 2 2 3) ${seven} | ${seven}`;
		const changes = `\\ts 7 8 ${seven} | \\ts 6 8 \\beaming (8 2 2 2) ${six} | \\ts 7 8 ${seven}`;
		// Guitar Pro's groups of 4/4, which no bar of 3/4 can follow.
		const misfit = `\\ts 3 4 \\beaming (8 2 2 2 2) ${six} | ${six}`;
		for (const [bars, bar, before, after] of [
			[odd, 0, ['2+2+3', '2+2+3'], ['2+2+3', '2+2+3', '2+2+3']],
			[changes, 1, [undefined, '2+2+2', '4+3'], [undefined, '2+2+2', '2+2+2', '4+3']],
			[misfit, 0, ['2+2+2', '2+2+2'], ['2+2+2', '2+2+2', '2+2+2']]
		] as const) {
			for (const where of ['before', 'after'] as const) {
				const editor = at(editorFor(guitarTex(bars)), bar);
				expect(beamed(editor.score)).toEqual(both([...before]));
				const original = serialised(editor.score);
				editor.insertBar(where);
				expect(beamed(editor.score)).toEqual(both([...after]));
				editor.undo();
				expect(beamed(editor.score)).toEqual(both([...before]));
				expect(serialised(editor.score)).toBe(original);
				editor.redo();
				expect(beamed(editor.score)).toEqual(both([...after]));
			}
		}
	});

	it('leaves the joining to alphaTab in a file that says nothing of it', () => {
		const editor = at(editorFor(guitarTex(':1 0.1 | 0.1')), 0);
		editor.setTimeSignature({ numerator: 6, denominator: 8 });
		expect(editor.score.masterBars.map(beamingAt)).toEqual([undefined, undefined]);
	});
});

describe('tempo', () => {
	it('sets the tempo at a bar, and removes a change that matches the tempo before it', () => {
		const editor = at(editorFor(guitarTex(':1 0.1 | :1 0.1 | :1 0.1')), 1);
		expect(editor.setTempo(90)).not.toBeNull();
		expect(barInfo(editor.score, 1)).toMatchObject({ tempo: 90, tempoChange: true });
		expect(barInfo(editor.score, 2)).toMatchObject({ tempo: 90, tempoChange: false });
		expect(tempoAt(editor.score, 0)).toBe(120);
		expect(editor.setTempo(90)).toBeNull();
		expect(editor.setTempo(10)).toBeNull();
		expect(editor.setTempo(500)).toBeNull();
		editor.setTempo(120);
		expect(editor.score.masterBars[1].tempoAutomations).toHaveLength(0);
		editor.undo();
		expect(barInfo(editor.score, 1).tempo).toBe(90);
		// The first bar holds the song's tempo.
		at(editor, 0).setTempo(100);
		expect(editor.score.tempo).toBe(100);
		expect(barInfo(editor.score, 0)).toMatchObject({ tempo: 100, tempoChange: true });
		editor.undo();
		editor.undo();
		expect(editor.score.masterBars.map((bar) => bar.tempoAutomations.length)).toEqual([1, 0, 0]);
	});
});

describe('repeats', () => {
	it('starts and ends repeats; the synthesizer plays the section again', () => {
		const editor = at(editorFor(guitarTex(':1 0.1 | :1 1.1 | :1 3.1')), 1);
		editor.toggleRepeatStart();
		at(editor, 2).setRepeatEnd(3);
		expect(barInfo(editor.score, 1)).toMatchObject({ repeatStart: true, repeatCount: 0 });
		expect(barInfo(editor.score, 2)).toMatchObject({ repeatStart: false, repeatCount: 3 });
		expect(editor.score.masterBars[1].repeatGroup).toBe(editor.score.masterBars[2].repeatGroup);
		expect(editor.setRepeatEnd(1)).toBeNull();
		expect(editor.setRepeatEnd(3)).toBeNull();

		const midi = new alphaTab.midi.MidiFile();
		const generator = new alphaTab.midi.MidiFileGenerator(
			editor.score,
			null,
			new alphaTab.midi.AlphaSynthMidiFileHandler(midi)
		);
		generator.generate();
		// Bar 1 once, bars 2 and 3 three times: seven whole notes.
		expect(
			midi.tracks
				.flatMap((track) => track.events)
				.filter((e) => e.type === alphaTab.midi.MidiEventType.NoteOn)
		).toHaveLength(7);

		editor.setRepeatEnd(0);
		expect(barInfo(editor.score, 2).repeatCount).toBe(0);
		editor.undo();
		editor.undo();
		at(editor, 1).toggleRepeatStart();
		expect(editor.score.masterBars.some((bar) => bar.isRepeatStart || bar.repeatCount)).toBe(false);
		editor.undo();
		expect(barInfo(editor.score, 1).repeatStart).toBe(true);
	});
});

describe('alternate endings', () => {
	/** The notes in the order the synthesizer plays them, as frets of the top string. */
	const order = (score: Score) =>
		played(midiOfScore(score))
			.map((note) => note.key - 64)
			.join(' ');

	/** Bars of frets 0 1 3 5 7; bars 1 to 3 are a repeat played `count` times. */
	function repeated(count: number): Editor {
		const editor = at(editorFor(guitarTex(':1 0.1 | 1.1 | 3.1 | 5.1 | 7.1')), 0);
		editor.toggleRepeatStart();
		at(editor, 2).setRepeatEnd(count);
		return editor;
	}

	it('plays a first and a second ending, and keeps them in a Guitar Pro file', () => {
		const editor = repeated(2);
		expect(order(editor.score)).toBe('0 1 3 0 1 3 5 7');
		at(editor, 2).setEndings([1]);
		at(editor, 3).setEndings([2]);
		expect(barInfo(editor.score, 2).endings).toEqual([1]);
		expect(barInfo(editor.score, 3).endings).toEqual([2]);
		for (const score of [editor.score, roundTrip(editor.score)]) {
			expect(order(score)).toBe('0 1 3 0 1 5 7');
			expect(barInfo(score, 2)).toMatchObject({ endings: [1], repeatCount: 2 });
			expect(barInfo(score, 3).endings).toEqual([2]);
		}
		editor.undo();
		editor.undo();
		expect(order(editor.score)).toBe('0 1 3 0 1 3 5 7');
		editor.redo();
		expect(barInfo(editor.score, 2).endings).toEqual([1]);
	});

	it('gives several passes one ending, and takes it off again', () => {
		const editor = repeated(3);
		at(editor, 2).setEndings([2, 1, 2]);
		at(editor, 3).setEndings([3]);
		expect(barInfo(roundTrip(editor.score), 2).endings).toEqual([1, 2]);
		expect(order(editor.score)).toBe('0 1 3 0 1 3 0 1 5 7');
		expect(at(editor, 2).setEndings([1, 2])).toBeNull();
		expect(editor.setEndings([9])).toBeNull();
		editor.setEndings([]);
		expect(barInfo(editor.score, 2).endings).toEqual([]);
	});

	it('starts at the next bar when its first bar is deleted', () => {
		const editor = at(editorFor(guitarTex(':1 0.1 | 1.1 | 3.1 | 5.1 | 7.1 | 8.1')), 0);
		editor.toggleRepeatStart();
		at(editor, 3).setRepeatEnd(2);
		at(editor, 2).setEndings([1]);
		at(editor, 4).setEndings([2]);
		expect(order(editor.score)).toBe('0 1 3 5 0 1 7 8');
		const before = serialised(editor.score);
		at(editor, 2).deleteBar();
		expect(barInfo(editor.score, 2)).toMatchObject({ endings: [1], repeatCount: 2 });
		for (const score of [editor.score, roundTrip(editor.score)])
			expect(order(score)).toBe('0 1 5 0 1 7 8');
		editor.undo();
		expect(serialised(editor.score)).toBe(before);
		editor.redo();
		expect(order(editor.score)).toBe('0 1 5 0 1 7 8');
		editor.undo();

		// Another ending starts at the next bar already, or this one went with the repeat's end.
		at(editor, 3).setEndings([1, 2]);
		at(editor, 2).deleteBar();
		expect(barInfo(editor.score, 2).endings).toEqual([1, 2]);
		at(editor, 3).setEndings([]);
		at(editor, 2).deleteBar();
		expect(barInfo(editor.score, 2).endings).toEqual([]);
	});

	it('does not run on into a repeat that starts at the next bar', () => {
		const editor = repeated(2);
		at(editor, 2).setEndings([1]);
		at(editor, 3).setEndings([2]);
		at(editor, 4).toggleRepeatStart();
		editor.setRepeatEnd(2);
		expect(order(editor.score)).toBe('0 1 3 0 1 5 7 7');
		at(editor, 3).deleteBar();
		expect(order(editor.score)).toBe('0 1 3 0 1 7 7');
	});
});

describe('triplet feel', () => {
	const ticks = (score: Score) => played(midiOfScore(score)).map((note) => note.tick);
	const eighths = ':8 0.1 1.1 3.1 5.1 0.1 1.1 3.1 5.1';

	it('swings the eighths from the bar on, up to the next change of feel', () => {
		const editor = at(editorFor(guitarTex(Array(4).fill(eighths).join(' | '))), 3);
		editor.setTripletFeel(TripletFeel.Dotted8th);
		at(editor, 1).setTripletFeel(TripletFeel.Triplet8th);
		const feels = (score: Score) => score.masterBars.map((_, bar) => barInfo(score, bar).feel);
		const { NoTripletFeel, Triplet8th, Dotted8th } = TripletFeel;
		for (const score of [editor.score, roundTrip(editor.score)]) {
			expect(feels(score)).toEqual([NoTripletFeel, Triplet8th, Triplet8th, Dotted8th]);
			// Straight, then long-short in threes, then in fours.
			expect(ticks(score).slice(0, 4)).toEqual([0, 480, 960, 1440]);
			expect(ticks(score).slice(8, 12)).toEqual([3840, 4480, 4800, 5440]);
			expect(ticks(score).slice(24, 26)).toEqual([11520, 12240]);
		}
		expect(editor.setTripletFeel(TripletFeel.Triplet8th)).toBeNull();
		editor.undo();
		expect(feels(editor.score)).toEqual([0, 0, 0, Dotted8th]);
	});

	it('keeps every feel the dialog offers in a Guitar Pro file', () => {
		const editor = at(editorFor(guitarTex(eighths)), 0);
		for (const { feel } of TRIPLET_FEELS.toReversed()) {
			expect(editor.setTripletFeel(feel)).not.toBeNull();
			expect(barInfo(roundTrip(editor.score), 0).feel).toBe(feel);
		}
	});
});

describe('Guitar Pro round trip of the bar structure', () => {
	it('keeps inserted bars, time signatures, tempo changes and repeats', () => {
		const editor = at(ode(), 1);
		editor.insertBar('after');
		editor.setTimeSignature({ numerator: 3, denominator: 4 });
		editor.setTempo(80);
		editor.toggleRepeatStart();
		at(editor, 4).setRepeatEnd(2);
		const reread = roundTrip(editor.score);
		expect(reread.masterBars).toHaveLength(9);
		expect(reread.masterBars.map((bar) => bar.timeSignatureNumerator)).toEqual([
			4, 4, 3, 3, 3, 3, 3, 3, 3
		]);
		expect(barInfo(reread, 2)).toMatchObject({ tempo: 80, repeatStart: true });
		expect(barInfo(reread, 4).repeatCount).toBe(2);
		expect(reread.tempo).toBe(120);
		// An empty bar's placeholder beat comes back as a quarter: still an empty bar.
		const bars = (score: Score) => describeScore(score, 0).replace(/\d+:e/g, 'e');
		expect(bars(reread)).toBe(bars(editor.score));
	});
});
