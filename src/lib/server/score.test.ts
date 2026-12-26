import * as alphaTab from '@coderline/alphatab';
import { describe, expect, it } from 'vitest';
import { Editor } from '#lib/editor/editor.js';
import { editableStaff } from '#lib/editor/model.js';
import { exportGp7 } from '#lib/player/gp7.js';
import { hasTablature } from '#lib/player/notation.js';
import {
	checkSize,
	namesFromFilename,
	parseScore,
	readMetadata,
	readTracks,
	resolveNames,
	ScoreRejectedError
} from './score';
import { fixtureBytes, fixtureGp7, utf16 } from './testing';

const PNG_HEADER = new Uint8Array([
	0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52
]);

function randomBytes(length: number): Uint8Array {
	const bytes = new Uint8Array(length);
	// A fixed pattern keeps the test deterministic; it is not valid UTF-8 or any tab format.
	let seed = 12345;
	for (let i = 0; i < length; i++) {
		seed = (seed * 1103515245 + 12345) & 0x7fffffff;
		bytes[i] = seed >> 16;
	}
	return bytes;
}

function rejection(bytes: Uint8Array): ScoreRejectedError {
	try {
		parseScore(bytes);
	} catch (error) {
		if (error instanceof ScoreRejectedError) return error;
		throw error;
	}
	throw new Error('parseScore accepted the bytes');
}

describe('parseScore and readMetadata', () => {
	it('reads an alphaTex file with guitar, bass and drums', () => {
		const { score, format } = parseScore(fixtureBytes('ode-to-joy'));
		expect(format).toBe('alphatex');
		const metadata = readMetadata(score);
		expect(metadata).toMatchObject({
			title: 'Ode to Joy',
			artist: 'Ludwig van Beethoven',
			album: 'Symphony No. 9',
			tempo: 120,
			barCount: 8
		});
		expect(metadata.tracks).toEqual([
			{
				position: 0,
				name: 'Lead Guitar',
				instrument: 29,
				isPercussion: false,
				stringCount: 6,
				tuning: ['E2', 'A2', 'D3', 'G3', 'B3', 'E4'],
				tuningName: 'E Standard',
				capo: 0
			},
			{
				position: 1,
				name: 'Bass',
				instrument: 33,
				isPercussion: false,
				stringCount: 4,
				tuning: ['E1', 'A1', 'D2', 'G2'],
				tuningName: 'E Standard',
				capo: 0
			},
			{
				position: 2,
				name: 'Drums',
				instrument: 0,
				isPercussion: true,
				stringCount: 0,
				tuning: [],
				tuningName: null,
				capo: 0
			}
		]);
	});

	it('reads non-standard tunings, a capo and an instrument without strings', () => {
		const scarborough = readMetadata(parseScore(fixtureBytes('scarborough-fair')).score);
		expect(scarborough.tracks.map((track) => [track.name, track.tuningName])).toEqual([
			['Guitar', 'DADGAD'],
			['Flute', null]
		]);
		expect(scarborough.tracks[1]).toMatchObject({ instrument: 73, stringCount: 0, tuning: [] });

		const greensleeves = readMetadata(parseScore(fixtureBytes('greensleeves')).score);
		expect(greensleeves).toMatchObject({ title: '', artist: '', tempo: 90, barCount: 8 });
		expect(greensleeves.tracks[0]).toMatchObject({
			tuning: ['D2', 'A2', 'D3', 'G3', 'B3', 'E4'],
			tuningName: 'Drop D',
			capo: 2
		});
		expect(greensleeves.tracks[1]).toMatchObject({ name: 'Bass', tuningName: 'Drop D' });
	});

	it('reads the instrument a track starts with, not the one it names and never plays', () => {
		const { score } = parseScore(
			new TextEncoder().encode(
				`\\track { instrument overdrivenguitar } :1 3.3 {instrument electricguitarclean} | 3.3 |
				\\track { instrument overdrivenguitar } :1 3.3 | 3.3 {instrument electricguitarclean} |`
			)
		);
		expect(score.tracks.map((track) => track.playbackInfo.program)).toEqual([29, 29]);
		expect(readTracks(score).map(({ instrument, name }) => [instrument, name])).toEqual([
			[27, 'Electric Guitar (clean)'],
			[29, 'Overdriven Guitar']
		]);
	});

	it('reads the same metadata from a Guitar Pro 7 file', () => {
		const bytes = fixtureGp7('ode-to-joy');
		const { score, format } = parseScore(bytes);
		expect(format).toBe('gp');
		const metadata = readMetadata(score);
		expect(metadata).toMatchObject({
			title: 'Ode to Joy',
			artist: 'Ludwig van Beethoven',
			album: 'Symphony No. 9',
			tempo: 120,
			barCount: 8
		});
		expect(
			metadata.tracks.map((track) => [
				track.name,
				track.instrument,
				track.isPercussion,
				track.tuningName
			])
		).toEqual([
			['Lead Guitar', 29, false, 'E Standard'],
			['Bass', 33, false, 'E Standard'],
			['Drums', 0, true, null]
		]);
		expect(readMetadata(parseScore(fixtureGp7('greensleeves')).score).tracks[0]).toMatchObject({
			tuningName: 'Drop D',
			capo: 2
		});
	});

	it('reads alphaTex too short for alphaTab’s format detection', () => {
		const { score, format } = parseScore(new TextEncoder().encode('C4 D4 E4'));
		expect(format).toBe('alphatex');
		expect(score.tracks).toHaveLength(1);
	});

	it.each(['LE', 'BE'] as const)('tells alphaTex from MusicXML in UTF-16 %s', (order) => {
		const tex = parseScore(utf16('\\title "Café"\n3.3.4 5.3 7.3 8.3', order));
		expect([tex.format, tex.score.title]).toEqual(['alphatex', 'Café']);

		const xml = parseScore(
			utf16(
				`<?xml version="1.0" encoding="UTF-16"?>
<score-partwise version="4.0"><work><work-title>Café</work-title></work>
<part-list><score-part id="P1"><part-name>Flute</part-name></score-part></part-list>
<part id="P1"><measure number="1"><attributes><divisions>1</divisions></attributes>
<note><pitch><step>C</step><octave>5</octave></pitch><duration>4</duration><type>whole</type></note>
</measure></part></score-partwise>`,
				order
			)
		);
		expect([xml.format, xml.score.title]).toEqual(['musicxml', 'Café']);
	});

	it('rejects junk with a reason', () => {
		expect(rejection(new Uint8Array(0))).toMatchObject({
			code: 'empty',
			message: 'The file is empty.'
		});
		expect(rejection(new TextEncoder().encode('  \n\t '))).toMatchObject({ code: 'empty' });
		expect(rejection(randomBytes(4096))).toMatchObject({
			code: 'unreadable',
			message: expect.stringMatching(/^Not a file alphaTab can read/) as unknown
		});
		expect(rejection(PNG_HEADER)).toMatchObject({ code: 'unreadable' });
		expect(rejection(new TextEncoder().encode('Milk\nEggs\nBread'))).toMatchObject({
			code: 'unreadable'
		});
		expect(rejection(new TextEncoder().encode('<html><body>hi</body></html>'))).toMatchObject({
			code: 'unreadable'
		});
	});

	it('points at the first error of a broken alphaTex file', () => {
		const error = rejection(new TextEncoder().encode('\\title "x"\n\\nosuchtag 1\n:4 0.6'));
		expect(error.code).toBe('unreadable');
		expect(error.message).toMatch(/^Not a valid alphaTex file: line 2, column \d+: /);
	});

	it('names the error, not a hint that comes before it', () => {
		// alphaTab hints that the older "." line can go; the "x" is what is wrong.
		const error = rejection(new TextEncoder().encode('\\title "x"\n.\n3.3 4.x'));
		expect(error.message).toMatch(/^Not a valid alphaTex file: line 3, column 7: /);
	});
});

describe('a staff without strings, saved by the editor', () => {
	const tex = String.raw`\title "Duet" \tempo 100
\track "Guitar" { instrument acousticguitarsteel }
\staff { tabs }
\tuning (E4 B3 G3 D3 A2 E2)
:4 0.1 1.2 2.3 3.4 | :1 0.6
\track "Piano" { instrument acousticgrandpiano }
\staff { score }
:1 (C4 E4 G4) | :4 C3 E3 G3 C4
\track "Voice" { instrument choiraahs }
\staff { score }
:2 G4 A4 | :1 B4`;

	it('stays without strings: drawn, edited and listed as before', () => {
		const settings = new alphaTab.Settings();
		const original = alphaTab.importer.ScoreLoader.loadAlphaTex(tex, settings);
		const editor = new Editor(original, settings, 0);
		editor.caret = { ...editor.caret, bar: 0, beat: 0, string: 6 };
		expect(editor.typeDigit(5, 0)).not.toBeNull();
		const saved = parseScore(exportGp7(original, settings)).score;

		// The pitches are kept; alphaTab's writer gave the staves a guitar's strings.
		expect(saved.tracks[1].staves[0].tuning).toHaveLength(6);
		const pitches = (score: alphaTab.model.Score) =>
			score.tracks[1].staves[0].bars.flatMap((bar) =>
				bar.voices[0].beats.flatMap((beat) => beat.notes.map((note) => note.realValue))
			);
		expect(pitches(saved)).toEqual(pitches(original));

		for (const score of [original, saved]) {
			const [guitar, piano, voice] = score.tracks;
			expect(hasTablature(guitar.staves[0])).toBe(true);
			expect(editableStaff(guitar)).not.toBeNull();
			for (const track of [piano, voice]) {
				expect(hasTablature(track.staves[0])).toBe(false);
				expect(editableStaff(track)).toBeNull();
			}
			expect(
				readTracks(score).map((track) => [track.name, track.stringCount, track.tuningName])
			).toEqual([
				['Guitar', 6, 'E Standard'],
				['Piano', 0, null],
				['Voice', 0, null]
			]);
		}
	});
});

describe('checkSize', () => {
	it('rejects empty and oversize files', () => {
		expect(() => checkSize(new Uint8Array(10), 10)).not.toThrow();
		expect(() => checkSize(new Uint8Array(0), 10)).toThrow('The file is empty.');
		expect(() => checkSize(new Uint8Array(11), 10)).toThrow(ScoreRejectedError);
		expect(() => checkSize(new Uint8Array(11), 50 * 1024 * 1024)).not.toThrow();
		expect(() => checkSize(new Uint8Array(2 * 1024 * 1024 + 1), 2 * 1024 * 1024)).toThrow(
			'The file is larger than 2 MB.'
		);
	});
});

describe('names from the filename', () => {
	it('splits "Artist - Title" and drops the extension', () => {
		expect(namesFromFilename('Traditional - Greensleeves.alphatex')).toEqual({
			artist: 'Traditional',
			title: 'Greensleeves'
		});
		expect(namesFromFilename('AC_DC_-_Back in Black.gp5')).toEqual({
			artist: 'AC DC',
			title: 'Back in Black'
		});
		expect(namesFromFilename('Jay-Z – Song – Live.gp')).toEqual({
			artist: 'Jay-Z',
			title: 'Song – Live'
		});
		expect(namesFromFilename('/some/dir/Greensleeves.gp5')).toEqual({
			artist: '',
			title: 'Greensleeves'
		});
		expect(namesFromFilename('.alphatex')).toEqual({ artist: '', title: '.alphatex' });
	});

	it('takes a number before the dash as a place on the album, not the artist', () => {
		expect(namesFromFilename('05 - Track.gp5')).toEqual({ artist: '', title: 'Track' });
		expect(namesFromFilename('5_-_Artist_-_Title.gp5')).toEqual({
			artist: 'Artist',
			title: 'Title'
		});
		expect(namesFromFilename('311 - Down.gp5')).toEqual({ artist: '311', title: 'Down' });
		expect(namesFromFilename('1999.gp5')).toEqual({ artist: '', title: '1999' });
	});

	it('prefers the file’s own title and artist, then the filename, then "Untitled"', () => {
		const file = 'Traditional - Greensleeves.gp';
		expect(resolveNames({ title: 'Ode', artist: 'Beethoven' }, file)).toEqual({
			title: 'Ode',
			artist: 'Beethoven'
		});
		expect(resolveNames({ title: 'Ode', artist: '' }, file)).toEqual({
			title: 'Ode',
			artist: 'Traditional'
		});
		expect(resolveNames({ title: '', artist: '' }, file)).toEqual({
			title: 'Greensleeves',
			artist: 'Traditional'
		});
		expect(resolveNames({ title: '', artist: '' }, 'greensleeves.alphatex')).toEqual({
			title: 'greensleeves',
			artist: ''
		});
		expect(resolveNames({ title: '', artist: '' }, '')).toEqual({ title: 'Untitled', artist: '' });
	});
});
