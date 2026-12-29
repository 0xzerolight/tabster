import * as alphaTab from '@coderline/alphatab';
import { describe, expect, it } from 'vitest';
import { DRUM_CHANNEL } from './banks';
import { previewMidi, PREVIEW_SECONDS, samplesOf } from './preview';
import type { TrackSounds } from './realism';
import {
	drumTab,
	livePlayer,
	midiOfScore,
	peak,
	pitchesAt,
	played,
	Q,
	song,
	soundFile,
	SOUNDS,
	VOICED
} from './testing';
import { SOUNDFONT, SOUNDS as TABSTER_SOUNDS } from './sound-set';

const track = (
	notes: string,
	program = 27,
	name = 'Guitar'
) => `\\track "${name}" { instrument ${program} }
\\staff { tabs }
\\tuning (E4 B3 G3 D3 A2 E2)
${notes}
`;

/** A note of a tab by itself: the first of a beat, its track, bar and beat counted from 0. */
function preview(
	alphaTex: string,
	[index, bar, beat]: [number, number, number],
	{
		sounds = SOUNDS,
		told = {},
		speed = 1
	}: { sounds?: typeof SOUNDS; told?: TrackSounds; speed?: number } = {}
) {
	const { score, settings } = song(`\\tempo 120\n${alphaTex}`);
	const note = score.tracks[index].staves[0].bars[bar].voices[0].beats[beat].notes[0];
	const midi = previewMidi(note, settings, sounds, told, speed);
	return { midi, score, note, notes: played(midi), tempo: 120 * speed };
}
const seconds = (ticks: number, tempo = 120) => (ticks / Q) * (60 / tempo);

describe('previewMidi', () => {
	it('strikes one note with its track’s program, on its channel, as the song does', () => {
		const { notes, score, note, midi } = preview(
			track(':4 0.1 0.1 0.1 0.1 |') + track(':4 0.1 0.1 0.1 0.1 | 3.2 5.2 3.2{pm} r |', 30),
			[1, 1, 0]
		);
		expect(notes).toEqual([
			expect.objectContaining({
				tick: 0,
				key: 62,
				program: 30,
				bank: 0,
				channel: score.tracks[1].playbackInfo.primaryChannel
			})
		]);
		const inSong = played(midiOfScore(score)).find((each) => each.key === note.realValue)!;
		expect(Math.abs(notes[0].velocity - inSong.velocity)).toBeLessThan(12);
		expect(midi.events.every((event) => event.track === 1 || event.tick === 0)).toBe(true);
	});

	it('is the same every time', () => {
		const tab = track(':8 (0.1 1.2) 3.1{b (0 4)} 5.1{v} 7.1 r r r r |');
		for (const beat of [0, 1, 2]) {
			const [once, again] = [0, 1].map(() => preview(tab, [0, 0, beat]).midi.events);
			expect(again).toEqual(once);
		}
	});

	it('plays the instrument in force at the note, whatever changed it before', () => {
		const tab = track(
			':4 0.1 0.1 0.1 0.1 | 0.1 0.1 {instrument 25} 0.1 0.1 | 0.1 0.1 0.1 0.1 | 0.1 {instrument 30} r r r |'
		);
		const program = (bar: number, beat: number) => preview(tab, [0, bar, beat]).notes[0].program;
		expect([program(0, 0), program(1, 0), program(1, 1), program(2, 3), program(3, 0)]).toEqual([
			27, 27, 25, 25, 30
		]);
	});

	it('plays technique sounds and the sound its track is told to', () => {
		expect(preview(track(':4 3.6{pm} r r r |'), [0, 0, 0]).notes[0].bank).toBe(101);
		expect(preview(track(':4 3.6{x} r r r |'), [0, 0, 0]).notes[0].bank).toBe(102);
		const [note] = preview(track(':4 3.1 r r r |', 24), [0, 0, 0], {
			sounds: VOICED,
			told: { 0: 'ukulele' }
		}).notes;
		expect([126, 127]).toContain(note.bank);
	});

	it('hits a drum of its own track, on the kit that is told', () => {
		const drums = drumTab(':4 KickHit SnareHit HiHatClosed SnareHit |').replace(
			'\\tempo 120\n',
			''
		);
		const { notes, midi } = preview(`${track(':4 0.1 0.1 0.1 0.1 |')}${drums}`, [1, 0, 1], {
			told: { 1: 'brush' }
		});
		expect(notes).toEqual([
			expect.objectContaining({ key: 38, channel: DRUM_CHANNEL, program: 40 })
		]);
		// Nothing of it is for another track's drums.
		for (const event of midi.events) {
			if ((event as alphaTab.midi.NoteEvent).channel === DRUM_CHANNEL) expect(event.track).toBe(1);
		}
		expect([...samplesOf(midi)]).toContain('drum 38');
		expect([...samplesOf(midi)]).toContain('kit 40');
	});

	it('strikes notes that a tie or a legato slide carries on to, and one of a rasgueado', () => {
		const tied = preview(track(':4 5.1 -.1 5.1{sl} 7.1 |'), [0, 0, 1]);
		expect(tied.notes.map(({ key }) => key)).toEqual([69]);
		const slid = preview(track(':4 5.1 -.1 5.1{sl} 7.1 |'), [0, 0, 3]);
		expect(slid.notes.map(({ key }) => key)).toEqual([71]);
		expect(pitchesAt(slid.midi, 100)).toEqual([71]);
		const strummed = preview(track(':4 (0.1 1.2) {rasg mi} r r r |'), [0, 0, 0]);
		expect(strummed.notes).toHaveLength(1);
	});

	it('is short, at any speed, and no longer than the note is', () => {
		for (const speed of [0.25, 1, 2]) {
			const { notes, midi, tempo } = preview(track(':1 0.1 | 0.1 |'), [0, 1, 0], { speed });
			expect(seconds(notes[0].end, tempo)).toBeCloseTo(0.7, 2);
			expect(seconds(midi.events.at(-1)!.tick, tempo)).toBeCloseTo(PREVIEW_SECONDS, 2);
		}
		// A distorted guitar's does not ring on.
		const { notes } = preview(track(':16 0.1 0.1 r r r r r r r r r r r r r r |', 30), [0, 0, 0]);
		expect(notes[0].end).toBe(Q / 4);
	});

	it('has no beats for the metronome to click on', () => {
		const { midi } = preview(track(':4 0.1 0.1 0.1 0.1 |'), [0, 0, 0]);
		expect(midi.events.some((event) => event instanceof alphaTab.midi.TimeSignatureEvent)).toBe(
			false
		);
	});

	it('sounds on the player’s synthesizer, which then plays the song from where it is', () => {
		const { midi, score } = preview(track(':4 0.6 0.5 0.4 0.3 | 0.1 0.2 0.3 0.4 |'), [0, 1, 2], {
			sounds: TABSTER_SOUNDS
		});
		const { synth, listened } = livePlayer();
		synth.loadSoundFont(soundFile(SOUNDFONT), false);
		const whole = midiOfScore(score, TABSTER_SOUNDS);
		synth.loadMidiFile(whole);
		synth.playOneTimeMidiFile(midi);
		expect(peak(listened(PREVIEW_SECONDS * 0.6))).toBeGreaterThan(0.01);

		// As the player does before a seek or Play.
		synth.midiEventsPlayedFilter = [alphaTab.midi.MidiEventType.NoteOn];
		const ticks: number[] = [];
		synth.midiEventsPlayed.on(({ events }) => ticks.push(...events.map((event) => event.tick)));
		synth.loadMidiFile(whole);
		synth.tickPosition = 4 * Q;
		synth.play();
		listened(1);
		expect(ticks.length).toBeGreaterThan(0);
		expect(Math.min(...ticks)).toBeGreaterThanOrEqual(4 * Q);
	});
});
