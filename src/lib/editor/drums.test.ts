import * as alphaTab from '@coderline/alphatab';
import { describe, expect, it, vi } from 'vitest';
import { fixtureText } from '#lib/server/testing.js';
import { exportGp7 } from '#lib/player/gp7.js';
import { drawn } from '#lib/player/testing.js';
import { EDITOR_ACTIONS, performAction, type ActionInput, type EditorAction } from './actions';
import { COMMANDS, type CommandName } from './commands';
import { kitOf, ON_DRUMS, pieceName, pieceOf, pieceOffset } from './drums';
import type { Editor } from './editor';
import { DRUM_KEYS, editorBindingFor } from './keys';
import {
	describeScore,
	drumTex,
	editorFor,
	guitarTex,
	loadTex,
	reopened,
	saved,
	serialised
} from './testing';
import { blankScore, checkTrackSpec, type TrackSpec } from './tracks';

const drums = (bars: string) => editorFor(drumTex(bars));

function at(editor: Editor, bar: number, beat: number, piece?: string): Editor {
	const { beats } = editor.staff!.bars[bar].voices[0];
	editor.place(beats[beat], piece);
	return editor;
}

const names = (editor: Editor) => kitOf(editor.staff!.track).map(pieceName);

describe('the pieces the caret moves over', () => {
	it('are a drum kit, from the top of the staff down, and start at the snare', () => {
		const editor = drums(':1 r');
		expect(names(editor)).toEqual([
			...['China', 'Crash high', 'Splash', 'Crash medium', 'Hi-Hat (closed)', 'Hi-Hat (half)'],
			...['Hi-Hat (open)', 'Ride (middle)', 'Ride (bell)', 'Cowbell medium', 'High Floor Tom'],
			...['High Tom', 'Snare', 'Snare (side stick)', 'Snare (rim shot)', 'Hand Clap'],
			...['Tambourine', 'Mid Tom', 'Low Tom', 'Low Floor Tom', 'Very Low Tom', 'Kick'],
			'Pedal Hi-Hat'
		]);
		expect(editor.caret.piece).toBe('38');
		editor.move('down');
		expect(editor.caret.piece).toBe('37');
		editor.move('up');
		editor.move('up');
		expect(editor.caret.piece).toBe('48');
		for (let step = 0; step < 30; step++) editor.move('up');
		expect(editor.caret.piece).toBe('52');
		expect(editor.move('up')).toBeNull();
		for (let step = 0; step < 30; step++) editor.move('down');
		expect(editor.caret.piece).toBe('44');
	});

	it('are also those the track plays, in place of a piece of the kit that looks the same', () => {
		// Conga, maraca and General MIDI's other snare, which is drawn as the first.
		const editor = drums(':4 63 70 40 r');
		const kit = kitOf(editor.staff!.track);
		expect(kit[0]).toMatchObject({ key: '70', name: 'Left Maraca (hit)' });
		expect(kit.at(-1)).toMatchObject({ key: '63', name: 'Conga high (hit)' });
		expect(kit.filter(({ name }) => name === 'Snare (hit)').map(({ key }) => key)).toEqual(['40']);
		expect(editor.caret.piece).toBe('40');
	});

	it('keep the caret’s place when the last hit of a piece no kit has goes', () => {
		const editor = at(drums(':4 63 r r r'), 0, 0, '63');
		editor.run('hit');
		expect(editor.caret.piece).toBe('63');
		expect(editor.run('hit')).not.toBeNull();
		expect(describeScore(editor.score)).toBe('4:63, 4:r, 4:r, 4:r');
	});

	it('are named by the file when alphaTab does not know them', () => {
		const score = loadTex(drumTex(':4 38 r r r'));
		const gong = new alphaTab.model.InstrumentArticulation('Gong', -4, 52, 0xe0a4);
		gong.id = 9000;
		score.tracks[0].percussionArticulations = [gong];
		const [top] = kitOf(score.tracks[0]);
		expect(top).toMatchObject({ name: 'Gong', staffLine: -4 });
		const note = score.tracks[0].staves[0].bars[0].voices[0].beats[0].notes[0];
		expect(pieceOf(note)).toBe(top.key);
	});
});

describe('a hit', () => {
	it('is added on the caret’s piece and taken off again; a beat without hits is a rest', () => {
		const editor = drums(':4 (36 42) 42 r r');
		editor.run('hit');
		expect(describeScore(editor.score)).toBe('4:36 38 42, 4:42, 4:r, 4:r');
		editor.run('hit');
		expect(describeScore(editor.score)).toBe('4:36 42, 4:42, 4:r, 4:r');
		at(editor, 0, 1, '42').run('hit');
		expect(describeScore(editor.score)).toBe('4:36 42, 4:r, 4:r, 4:r');
		editor.run('hit');
		editor.run('deleteNote');
		expect(describeScore(editor.score)).toBe('4:36 42, 4:r, 4:r, 4:r');
	});

	it('gives an empty bar’s first beat the rhythm in use', () => {
		const editor = drums(':8 38 r r r r r r r | r');
		editor.insertBar('after');
		editor.run('hit');
		expect(describeScore(editor.score).split(' | ')[1]).toBe('8:38');
	});

	it('is the same piece after a save, for every piece of the kit and both kinds of file', () => {
		for (const load of [
			() => loadTex(drumTex(':4 38 r r r')),
			// A track without any hit has no pieces listed.
			() => loadTex(drumTex(':4 r r r r')),
			() => reopened(loadTex(drumTex(':4 r r r r')))
		]) {
			const editor = editorFor(drumTex(':1 r'));
			Object.assign(editor, { score: load() });
			editor.setTrack(0);
			for (const { key, name, staffLine } of kitOf(editor.staff!.track)) {
				at(editor, 0, 1, key);
				editor.run('hit');
				const back = saved(editor.score).tracks[0];
				const [note] = back.staves[0].bars[0].voices[0].beats[1].notes;
				expect(pieceOf(note), name).toBe(key);
				expect(kitOf(back).find((piece) => piece.key === key)).toMatchObject({ name, staffLine });
				expect(note.realValue).toBe(editor.staff!.bars[0].voices[0].beats[1].notes[0].realValue);
				editor.undo();
			}
		}
	});

	it('leaves the track’s list of pieces as it was when it is undone', () => {
		const editor = drums(':4 36 r r r');
		const before = serialised(editor.score);
		editor.run('hit');
		expect(editor.score.tracks[0].percussionArticulations.map(({ id }) => id)).toEqual([36, 38]);
		const after = serialised(editor.score);
		editor.undo();
		expect(serialised(editor.score)).toBe(before);
		editor.redo();
		expect(serialised(editor.score)).toBe(after);
	});

	it('has room for six at once, as Guitar Pro keeps a string for each', () => {
		const editor = drums(':4 (36 42 49 51 48) r r r');
		expect(editor.run('hit')).not.toBeNull();
		at(editor, 0, 0, '46');
		expect(editor.run('hit')).toBeNull();
	});

	it('leaves the numbers alphaTab gives beats and notes alone', async () => {
		// Its writer tells notes apart by them, and reading a score starts them again:
		// so does looking up its pieces, which only the first new one needs.
		const editor = drums(':4 36 36 36 36');
		vi.resetModules();
		const { newHit } = await import('./drums');
		const { id } = new alphaTab.model.Beat();
		expect(newHit(editor.staff!.bars[0].voices[0].beats[0], '49')).not.toBeNull();
		expect(new alphaTab.model.Beat().id).toBe(id + 1);
	});
});

/** An eighth with a snare hit, a second one to go to, and time left in the bar. */
const SHORT_BAR = ':8 (38 42) 38 | :4 36 38 36 38 | :1 r';

const ARGUMENTS: Partial<Record<CommandName, unknown>> = {
	setFret: 3,
	setDuration: 16,
	tuplet: 5,
	slide: 'shift',
	bend: { shape: 'bend', amount: 4 },
	vibrato: 'slight',
	harmonic: 'natural',
	accent: 'normal'
};

const INPUTS: Partial<Record<EditorAction, ActionInput>> = {
	fret: { value: 3 },
	duration: { value: 16 },
	timeSignature: { variant: { numerator: 3, denominator: 4 } },
	tempo: { value: 90 },
	repeatEnd: { value: 2 },
	tuplet: { value: 5 },
	endings: { variant: [1] },
	tripletFeel: { value: 1 },
	section: { variant: 'Verse' },
	chordName: { variant: 'Am' },
	addTrack: { variant: { name: '', instrument: 0, tuning: [], capo: 0, drums: true } },
	editTrack: { variant: { name: 'Kit', instrument: 0, tuning: [], capo: 0 } },
	instrumentChange: { variant: 30 }
};

/** Actions of the list that change nothing by themselves. */
const STILL = [
	...['copy', 'undo', 'redo', 'left', 'right', 'up', 'down', 'selectAll'],
	...['previousBar', 'nextBar', 'barStart', 'barEnd', 'firstBar', 'lastBar']
];

describe('what works on a drum track', () => {
	const second = `\n\\track "Other" { instrument percussion } \\staff { score } :1 36 | 36 | 36`;

	/** Runs something on a hit: whether it may change the score, and that undo and a save keep it whole. */
	function check(name: string, act: (editor: Editor) => unknown, changes: boolean): void {
		const editor = editorFor(drumTex(SHORT_BAR) + second);
		editor.copyBars({ start: 1, end: 1 });
		const bytes = exportGp7(editor.score, new alphaTab.Settings());
		const before = serialised(editor.score);
		act(editor);
		if (!changes) {
			expect(serialised(editor.score), name).toBe(before);
			expect(exportGp7(editor.score, new alphaTab.Settings()), name).toEqual(bytes);
			expect(editor.history.canUndo, name).toBe(false);
			return;
		}
		const after = serialised(editor.score);
		expect(after, name).not.toBe(before);
		const back = saved(editor.score);
		expect(back.tracks.map((track) => track.name)).toEqual(
			editor.score.tracks.map((track) => track.name)
		);
		back.tracks.forEach((_, track) => {
			const written = (text: string) => text.replace(/\d+:e/g, 'e');
			expect(written(describeScore(back, track)), name).toBe(
				written(describeScore(editor.score, track))
			);
		});
		editor.undo();
		expect(serialised(editor.score), `undo of ${name}`).toBe(before);
		editor.redo();
		expect(serialised(editor.score), `redo of ${name}`).toBe(after);
	}

	it.each(Object.keys(COMMANDS) as CommandName[])('command %s', (name) => {
		const run = (editor: Editor) =>
			(editor.run as (name: CommandName, arg: unknown) => unknown)(name, ARGUMENTS[name]);
		check(name, run, ON_DRUMS.has(name));
	});

	it.each(Object.keys(EDITOR_ACTIONS) as EditorAction[])('action %s', (name) => {
		const run = (editor: Editor) => performAction(editor, name, { variant: null, ...INPUTS[name] });
		check(name, run, ON_DRUMS.has(name) && !STILL.includes(name));
	});

	it('is not a hit on a guitar', () => {
		const editor = editorFor(guitarTex(':4 3.1 r r r'));
		expect(performAction(editor, 'hit')).toBeNull();
		expect(editor.caret.piece).toBeUndefined();
	});

	it('binds X to a hit, and keeps the other keys from the player', () => {
		const press = (key: string) => ({
			key,
			shiftKey: false,
			altKey: false,
			ctrlKey: false,
			metaKey: false
		});
		expect(editorBindingFor(press('x'), DRUM_KEYS)?.action).toBe('hit');
		expect(editorBindingFor({ ...press('x'), ctrlKey: true }, DRUM_KEYS)?.action).toBe('cut');
		expect(editorBindingFor(press('s'), DRUM_KEYS)?.action).toBe('slide');
		expect(editorBindingFor(press('x'))?.action).toBe('deadNote');
	});
});

describe('bars copied to another drum track', () => {
	it('hit the same pieces there, whatever the order of its own list', () => {
		const editor = editorFor(`${drumTex(':4 38 (42 63) 36 38')}
\\track "Other" { instrument percussion } \\staff { score } :4 36 36 36 36`);
		const other = editor.score.tracks[1];
		const before = serialised(editor.score);
		editor.copyBars(null);
		editor.setTrack(1);
		editor.pasteBars();
		expect(describeScore(editor.score, 1)).toBe('4:38, 4:42 63, 4:36, 4:38');
		expect(describeScore(saved(editor.score), 1)).toBe('4:38, 4:42 63, 4:36, 4:38');
		expect(other.percussionArticulations).toHaveLength(4);
		editor.undo();
		expect(serialised(editor.score)).toBe(before);
	});
});

describe('a new drum track', () => {
	const spec: TrackSpec = { name: '', instrument: 0, tuning: [], capo: 0, drums: true };

	it('has a kit, the drum channel and an empty bar in every bar, also after a save', () => {
		const editor = editorFor(fixtureText('ode-to-joy'));
		editor.addTrack(spec);
		expect(editor.editable).toBe(true);
		expect(editor.caret).toMatchObject({ track: 3, bar: 0, beat: 0, piece: '38' });
		editor.run('hit');
		for (const score of [editor.score, saved(editor.score)]) {
			const track = score.tracks[3];
			expect(track.name).toBe('Drums');
			expect(track.isPercussion).toBe(true);
			expect(track.playbackInfo.primaryChannel).toBe(9);
			expect(track.playbackInfo.secondaryChannel).toBe(9);
			expect(track.staves[0].bars).toHaveLength(8);
			expect(track.staves[0].bars[0].clef).toBe(alphaTab.model.Clef.Neutral);
			expect(track.staves[0].showStandardNotation).toBe(true);
			expect(track.percussionArticulations).toHaveLength(23);
			expect(describeScore(score, 3)).toMatch(/^4:38 \|/);
		}
	});

	it('plays its hits on the drum channel, as notes of its own track', () => {
		const editor = editorFor(fixtureText('ode-to-joy'));
		editor.addTrack(spec);
		editor.run('hit');
		const midi = new alphaTab.midi.MidiFile();
		const handler = new alphaTab.midi.AlphaSynthMidiFileHandler(midi, true);
		new alphaTab.midi.MidiFileGenerator(editor.score, new alphaTab.Settings(), handler).generate();
		const notes = midi.events
			.filter((event) => event instanceof alphaTab.midi.NoteOnEvent)
			.filter((event) => event.track === 3);
		expect(notes.map(({ tick, channel, noteKey }) => [tick, channel, noteKey])).toEqual([
			[0, 9, 38]
		]);
	});

	it('is a track a new tab can start with', () => {
		expect(checkTrackSpec({ drums: true, name: ' Kit ', instrument: 25, tuning: [1] })).toEqual({
			spec: { ...spec, name: 'Kit' }
		});
		expect(checkTrackSpec({ drums: 'yes' })).toHaveProperty('error');
		const score = blankScore({
			title: 'Beat',
			artist: '',
			track: spec,
			tempo: 100,
			timeSignature: { numerator: 4, denominator: 4 }
		});
		expect(saved(score).tracks[0].isPercussion).toBe(true);
		expect(saved(score).tracks[0].staves[0].bars).toHaveLength(4);
	});
});

describe('where the caret’s piece is drawn', () => {
	it.each([5, 3, 1])('is the line of its note heads on a staff of %i lines', (lines) => {
		const score = loadTex(drumTex(':8 52 42 51 48 38 45 36 44'));
		const staff = score.tracks[0].staves[0];
		staff.standardNotationLineCount = lines;
		const { lookup } = drawn(score, { noteBounds: true });
		const kit = kitOf(score.tracks[0]);
		for (const beat of staff.bars[0].voices[0].beats) {
			const [bounds] = lookup.findBeats(beat)!;
			const [note] = beat.notes;
			const { staffLine } = kit.find(({ key }) => key === pieceOf(note))!;
			const { y, h } = bounds.barBounds.visualBounds;
			const head = bounds.notes![0].noteHeadBounds;
			expect(Math.abs(y + pieceOffset(staffLine, h, lines) - (head.y + head.h / 2))).toBeLessThan(
				1
			);
		}
	});
});
