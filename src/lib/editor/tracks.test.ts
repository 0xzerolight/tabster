import * as alphaTab from '@coderline/alphatab';
import { describe, expect, it } from 'vitest';
import { fixtureText } from '#lib/server/testing.js';
import { standardTuning } from '#lib/tunings.js';
import type { Editor } from './editor';
import { applyNotation } from '#lib/player/notation.js';
import { editableStaff, type Score } from './model';
import {
	describeScore,
	describeStaff,
	editorFor,
	guitarTex,
	loadTex,
	reopened,
	serialised
} from './testing';
import {
	blankScore,
	checkTrackSpec,
	instrumentChangeAt,
	trackSpecOf,
	type TrackSpec
} from './tracks';

const ode = () => editorFor(fixtureText('ode-to-joy'));

function roundTrip(score: Score): Score {
	const bytes = new alphaTab.exporter.Gp7Exporter().export(score, null);
	return alphaTab.importer.ScoreLoader.loadScoreFromBytes(bytes);
}

const names = (score: Score) => score.tracks.map((track) => track.name);

/** Every track's bars, so a change in another track shows. */
const everything = (score: Score) =>
	score.tracks.map((track) => `${track.staves[0].bars.length}: ${describeStaff(track.staves[0])}`);

const DISTORTION: TrackSpec = {
	name: '',
	instrument: 30,
	tuning: [38, 45, 50, 55, 59, 64],
	capo: 2
};

function at(editor: Editor, track: number, bar = 0): Editor {
	editor.setTrack(track);
	editor.caret = { ...editor.caret, bar };
	return editor;
}

describe('checkTrackSpec', () => {
	it('trims the name and refuses what a track cannot have', () => {
		expect(checkTrackSpec({ ...DISTORTION, name: '  Rhythm   guitar ' })).toEqual({
			spec: { ...DISTORTION, name: 'Rhythm guitar' }
		});
		expect(checkTrackSpec({ ...DISTORTION, tuning: [40, 45, 50] })).toHaveProperty('error');
		expect(checkTrackSpec({ ...DISTORTION, tuning: standardTuning(10).concat(70) })).toHaveProperty(
			'error'
		);
		expect(checkTrackSpec({ ...DISTORTION, capo: 25 })).toHaveProperty('error');
		expect(checkTrackSpec({ ...DISTORTION, instrument: 128 })).toHaveProperty('error');
		expect(checkTrackSpec({ ...DISTORTION, tuning: [11, 45, 50, 55] })).toHaveProperty('error');
	});
});

describe('add a track', () => {
	it('adds an empty fretted track to every bar, the caret on it, and undoes it', () => {
		const editor = ode();
		const before = everything(editor.score);
		const change = editor.addTrack(DISTORTION)!;
		expect(change).toMatchObject({ tracks: true, firstBar: 0 });
		expect(change.caret).toEqual({ track: 3, bar: 0, beat: 0, string: 6 });
		expect(names(editor.score)).toEqual(['Lead Guitar', 'Bass', 'Drums', 'Distortion Guitar']);
		const added = editor.score.tracks[3];
		expect(trackSpecOf(added)).toEqual({ ...DISTORTION, name: 'Distortion Guitar' });
		expect(added.playbackInfo.primaryChannel).not.toBe(9);
		expect(describeScore(editor.score, 3)).toBe(Array(8).fill('1:e').join(' | '));

		// The new track takes notes like any other.
		editor.typeDigit(5, 0);
		expect(describeScore(editor.score, 3).split(' | ')[0]).toBe('4:5.1');

		editor.undo();
		editor.undo();
		expect(everything(editor.score)).toEqual(before);
		expect(editor.caret.track).toBe(0);
		editor.redo();
		expect(editor.score.tracks[3]).toBe(added);
		expect(editor.score.tracks[3].index).toBe(3);
	});

	it('gives each of many tracks MIDI channels of its own, past sixteen too', () => {
		const editor = ode();
		while (editor.score.tracks.length < 11) editor.addTrack(DISTORTION);
		const channels = editor.score.tracks
			.filter((track) => !track.staves[0].isPercussion)
			.flatMap(({ playbackInfo }) => [playbackInfo.primaryChannel, playbackInfo.secondaryChannel]);
		expect(new Set(channels).size).toBe(20);
		expect(channels).not.toContain(9);
		// The file keeps them.
		expect(
			roundTrip(editor.score).tracks.map((track) => track.playbackInfo.secondaryChannel)
		).toEqual(editor.score.tracks.map((track) => track.playbackInfo.secondaryChannel));
	});

	it('survives a Guitar Pro 7 round trip with instrument, tuning and capo', () => {
		const editor = ode();
		editor.addTrack({ ...DISTORTION, name: 'Rhythm', instrument: 33, tuning: standardTuning(5) });
		const back = roundTrip(editor.score);
		expect(back.tracks).toHaveLength(4);
		expect(trackSpecOf(back.tracks[3])).toEqual({
			name: 'Rhythm',
			instrument: 33,
			tuning: standardTuning(5),
			capo: 2
		});
	});
});

describe('a tuning chosen for an instrument that is not a guitar or a bass', () => {
	const six = standardTuning(6);
	const track = (instrument: number): TrackSpec => ({
		name: 'T',
		instrument,
		tuning: six,
		capo: 0
	});

	it('makes a new track or tab on any instrument editable, after a save as well', () => {
		// Piano, violin, choir, lead, sitar, banjo.
		for (const instrument of [0, 40, 52, 80, 104, 105]) {
			const editor = ode();
			editor.addTrack(track(instrument));
			expect(editor.editable).toBe(true);
			const spec = { title: 'T', artist: '', tempo: 120 };
			const blank = blankScore({
				...spec,
				track: track(instrument),
				timeSignature: { numerator: 4, denominator: 4 }
			});
			for (const score of [editor.score, roundTrip(editor.score), roundTrip(roundTrip(blank))]) {
				const last = score.tracks.at(-1)!;
				expect(editableStaff(last)).toBe(last.staves[0]);
				expect(trackSpecOf(last)).toEqual(track(instrument));
			}
		}
	});

	it('keeps a guitar editable when its instrument becomes another one', () => {
		const editor = editorFor(guitarTex(':1 3.1'));
		const spec = trackSpecOf(editor.score.tracks[0]);
		editor.editTrack({ ...spec, instrument: 81 });
		for (const score of [editor.score, roundTrip(editor.score)]) {
			expect(editableStaff(score.tracks[0])).not.toBeNull();
		}
		expect(editor.typeDigit(5, 0)).not.toBeNull();
	});

	it('keeps a guitar editable when its first bar changes to another instrument', () => {
		// The save makes that the track's own instrument.
		const editor = editorFor(guitarTex(':1 3.1 | 5.1'));
		editor.setInstrumentChange(40);
		const back = reopened(editor.score);
		expect(back.tracks[0].playbackInfo.program).toBe(40);
		expect(editableStaff(back.tracks[0])).not.toBeNull();
		expect(editor.score.tracks[0].staves[0].tuningName).toBe('Guitar Standard Tuning');
	});

	it.each(['the track', 'its first bar'])(
		'keeps a guitar the file shows as a sheet editable when %s changes to another instrument',
		(what) => {
			const editor = editorFor(guitarTex(':1 3.1').replace('E2)', 'D2)'));
			const [guitar] = editor.score.tracks;
			const [staff] = guitar.staves;
			staff.showTablature = false;
			staff.showStandardNotation = true;
			applyNotation(editor.score, 'tab');
			if (what === 'the track') editor.editTrack({ ...trackSpecOf(guitar), instrument: 40 });
			else editor.setInstrumentChange(40);
			for (const score of [editor.score, reopened(editor.score)]) {
				expect(editableStaff(score.tracks[0])).not.toBeNull();
			}
			expect(reopened(editor.score).tracks[0].playbackInfo.program).toBe(40);
			editor.undo();
			// As the file had it again.
			const back = reopened(editor.score);
			expect(back.tracks[0].staves[0].showTablature).toBe(false);
			expect(editableStaff(back.tracks[0])).not.toBeNull();
		}
	);

	it('leaves a piano without strings alone, before and after a save', () => {
		const piano = loadTex(
			'\\track "Piano" { instrument acousticgrandpiano } \\staff { score } :1 C4'
		);
		for (const score of [piano, roundTrip(piano), roundTrip(roundTrip(piano))]) {
			expect(editableStaff(score.tracks[0])).toBeNull();
		}
	});
});

describe('a track without strings that becomes a guitar', () => {
	const PIANO = `\\track "Piano" { instrument acousticgrandpiano }
\\staff { score } :4 C4 (C4 E4 G4) (G3 E4 C5) E4 | :2 D4{tr 64} - | \\ts 3 4 :4 r A3 E2
\\staff { score } :1 C2 | G1 | C2`;
	const pitches = (score: Score) =>
		score.tracks[0].staves.map((staff) =>
			staff.bars.map((bar) =>
				bar.voices[0].beats.map((beat) =>
					beat.notes.map((note) => [note.realValue, note.isTrill ? note.trillValue : null])
				)
			)
		);

	it('has strings at once, as after a save, at the same pitches', () => {
		const editor = editorFor(PIANO);
		const [before, played] = [serialised(editor.score), pitches(editor.score)];
		expect(editor.editable).toBe(false);
		const spec = { ...trackSpecOf(editor.score.tracks[0]), name: 'Guitar' };
		// Another piano has none.
		editor.editTrack({ ...spec, instrument: 4 });
		expect(editor.editable).toBe(false);
		editor.undo();

		const change = editor.editTrack({ ...spec, instrument: 25 });
		expect(editor.editable).toBe(true);
		expect(change?.caret).toEqual({ track: 0, bar: 0, beat: 0, string: 6 });
		expect(pitches(editor.score)).toEqual(played);
		expect(trackSpecOf(editor.score.tracks[0]).tuning).toEqual(standardTuning(6));
		const back = reopened(editor.score);
		for (const index of [0, 1]) {
			const [here, there] = [editor.score, back].map((score) => score.tracks[0].staves[index]);
			expect(describeStaff(here)).toBe(describeStaff(there));
			expect([here.tuning, here.tuningName]).toEqual([there.tuning, there.tuningName]);
		}
		// It takes frets like any other.
		editor.typeDigit(7, 0);
		expect(describeScore(editor.score).split(', ')[0]).toMatch(/7\.1/);
		const typed = serialised(editor.score);

		editor.undo();
		editor.undo();
		expect(editor.editable).toBe(false);
		expect(serialised(editor.score)).toBe(before);
		editor.redo();
		editor.redo();
		expect(serialised(editor.score)).toBe(typed);
	});

	it('has them at once when its first bar changes to a guitar, not when a later one does', () => {
		const editor = editorFor(PIANO);
		const [before, played] = [serialised(editor.score), pitches(editor.score)];
		at(editor, 0, 1).setInstrumentChange(25);
		expect(editor.editable).toBe(false);
		editor.undo();
		at(editor, 0, 0).setInstrumentChange(4);
		expect(editor.editable).toBe(false);
		editor.undo();

		const change = editor.setInstrumentChange(25);
		expect(editor.editable).toBe(true);
		expect(change?.caret).toEqual({ track: 0, bar: 0, beat: 0, string: 6 });
		expect(pitches(editor.score)).toEqual(played);
		const [track] = editor.score.tracks;
		expect(trackSpecOf(track)).toMatchObject({ name: 'Piano', instrument: 25 });
		const [back] = reopened(editor.score).tracks;
		expect(describeStaff(track.staves[0])).toBe(describeStaff(back.staves[0]));
		expect(trackSpecOf(track)).toEqual(trackSpecOf(back));

		editor.undo();
		expect(editor.editable).toBe(false);
		expect(serialised(editor.score)).toBe(before);
	});
});

describe('edit a track', () => {
	it('changes name, instrument and capo, and undoes it', () => {
		const editor = ode();
		const lead = editor.score.tracks[0];
		const spec = trackSpecOf(lead);
		expect(editor.editTrack(spec)).toBeNull();
		const change = editor.editTrack({ ...spec, name: 'Melody', instrument: 25, capo: 3 });
		expect(change?.tracks).toBe(true);
		expect(trackSpecOf(lead)).toEqual({ ...spec, name: 'Melody', instrument: 25, capo: 3 });
		editor.undo();
		expect(trackSpecOf(lead)).toEqual(spec);
		editor.redo();
		expect(lead.name).toBe('Melody');
	});

	it('keeps notes on their string counted from the top with more or fewer strings', () => {
		const editor = editorFor(guitarTex(':4 0.6 2.5 2.4 1.3 | :1 3.1'));
		const before = describeScore(editor.score);
		const staff = editor.score.tracks[0].staves[0];
		editor.caret = { ...editor.caret, string: 4 };

		// A seventh string below: every note keeps its string from the top.
		const seven = editor.editTrack({
			...trackSpecOf(editor.score.tracks[0]),
			tuning: [35, 40, 45, 50, 55, 59, 64]
		})!;
		expect(staff.tuning).toHaveLength(7);
		expect(describeScore(editor.score)).toBe(before);
		expect(seven.caret.string).toBe(5);
		editor.undo();

		// Four strings: the notes on strings 5 and 6 are gone, the rest stay.
		editor.editTrack({ name: '', instrument: 24, tuning: [50, 55, 59, 64], capo: 0 });
		expect(describeScore(editor.score)).toBe('4:r, 4:r, 4:2.4, 4:1.3 | 1:3.1');
		editor.undo();
		expect(describeScore(editor.score)).toBe(before);
		expect(staff.tuning).toEqual([64, 59, 55, 50, 45, 40]);
	});

	it('renames a drum track without touching its kit', () => {
		const editor = at(ode(), 2);
		const drums = editor.score.tracks[2];
		const program = drums.playbackInfo.program;
		editor.editTrack({ name: 'Kit', instrument: 30, tuning: standardTuning(6), capo: 4 });
		expect(drums.name).toBe('Kit');
		expect(drums.playbackInfo.program).toBe(program);
		expect(drums.staves[0].isPercussion).toBe(true);
		expect(drums.staves[0].tuning).toEqual([0, 0, 0, 0, 0, 0]);
	});
});

describe('delete a track', () => {
	it('deletes the caret track in every bar, never the only one, and undoes it', () => {
		const editor = at(ode(), 1);
		const bass = editor.score.tracks[1];
		const before = everything(editor.score);
		const change = editor.deleteTrack()!;
		expect(change.tracks).toBe(true);
		expect(change.caret.track).toBe(0);
		expect(names(editor.score)).toEqual(['Lead Guitar', 'Drums']);
		expect(editor.score.tracks[1].index).toBe(1);
		editor.undo();
		expect(editor.score.tracks[1]).toBe(bass);
		expect(everything(editor.score)).toEqual(before);
		expect(editor.caret.track).toBe(1);

		const single = editorFor(guitarTex(':1 0.1'));
		expect(single.deleteTrack()).toBeNull();
	});

	it('round-trips without the deleted track', () => {
		const editor = at(ode(), 0);
		editor.deleteTrack();
		expect(names(roundTrip(editor.score))).toEqual(['Bass', 'Drums']);
	});
});

describe('instrument change', () => {
	/** [tick, program] of the program changes on the first track's channel. */
	function programChanges(score: Score) {
		const midi = new alphaTab.midi.MidiFile();
		const handler = new alphaTab.midi.AlphaSynthMidiFileHandler(midi);
		new alphaTab.midi.MidiFileGenerator(score, null, handler).generate();
		const channel = score.tracks[0].playbackInfo.primaryChannel;
		return midi.events
			.filter((event) => event.type === alphaTab.midi.MidiEventType.ProgramChange)
			.map((event) => event as alphaTab.midi.ProgramChangeEvent)
			.filter((event) => event.channel === channel)
			.map((event) => [event.tick, event.program]);
	}

	it('reads an opening automation of the track’s own instrument as no change', () => {
		const editor = at(ode(), 0);
		const lead = editor.score.tracks[0];
		expect(lead.staves[0].bars[0].voices[0].beats[0].automations).toHaveLength(1);
		expect(instrumentChangeAt(lead, 0)).toBeNull();
		expect(editor.setInstrumentChange(lead.playbackInfo.program)).toBeNull();
		expect(editor.setInstrumentChange(null)).toBeNull();
	});

	it('plays the new instrument after a track’s instrument is changed', () => {
		const editor = at(ode(), 0);
		const spec = trackSpecOf(editor.score.tracks[0]);
		editor.editTrack({ ...spec, instrument: 25 });
		const opening = programChanges(editor.score).filter(([tick]) => tick === 0);
		expect(opening).toContainEqual([0, 25]);
		expect(opening).not.toContainEqual([0, 29]);
		editor.undo();
		expect(programChanges(editor.score)).toContainEqual([0, 29]);
		expect(programChanges(editor.score)).not.toContainEqual([0, 25]);
	});

	it('takes the change on the first beat for the track’s instrument', () => {
		// Files made in Guitar Pro often name one instrument and start with another.
		const editor = at(ode(), 0);
		const lead = editor.score.tracks[0];
		editor.setInstrumentChange(27);
		at(editor, 0, 4).setInstrumentChange(30);
		expect(lead.playbackInfo.program).toBe(29);
		const spec = trackSpecOf(lead);
		expect(spec.instrument).toBe(27);
		expect(editor.editTrack(spec)).toBeNull();
		editor.editTrack({ ...spec, name: 'Melody' });
		expect(programChanges(editor.score)).toContainEqual([0, 27]);
		editor.undo();

		// The one the file names is a choice like any other.
		for (const instrument of [25, 29]) {
			const before = serialised(editor.score);
			editor.editTrack({ ...spec, instrument });
			for (const score of [editor.score, roundTrip(editor.score)]) {
				expect(trackSpecOf(score.tracks[0]).instrument).toBe(instrument);
				expect(score.tracks[0].playbackInfo.program).toBe(instrument);
				const changes = programChanges(score);
				expect(changes).toContainEqual([0, instrument]);
				expect(changes).not.toContainEqual([0, 27]);
				expect(changes).toContainEqual([4 * 3840, 30]);
			}
			editor.undo();
			expect(serialised(editor.score)).toBe(before);
			expect(programChanges(editor.score)).toContainEqual([0, 27]);
		}
	});

	it('plays another instrument from the caret bar on, and undoes it', () => {
		const editor = at(ode(), 0, 2);
		editor.caret = { ...editor.caret, beat: 2 };
		expect(editor.setInstrumentChange(null)).toBeNull();
		const change = editor.setInstrumentChange(30)!;
		expect(change.firstBar).toBe(0);
		const lead = editor.score.tracks[0];
		expect(instrumentChangeAt(lead, 2)).toBe(30);
		expect(programChanges(editor.score)).toContainEqual([2 * 3840, 30]);

		expect(editor.setInstrumentChange(30)).toBeNull();
		editor.setInstrumentChange(26);
		expect(instrumentChangeAt(lead, 2)).toBe(26);
		editor.undo();
		expect(instrumentChangeAt(lead, 2)).toBe(30);
		editor.undo();
		expect(instrumentChangeAt(lead, 2)).toBeNull();
		expect(programChanges(editor.score)).not.toContainEqual([2 * 3840, 30]);

		editor.redo();
		expect(
			roundTrip(editor.score).tracks[0].staves[0].bars[2].voices[0].beats[0].automations
		).toContainEqual(
			expect.objectContaining({ type: alphaTab.model.AutomationType.Instrument, value: 30 })
		);
		editor.setInstrumentChange(null);
		expect(instrumentChangeAt(lead, 2)).toBeNull();
	});
});
