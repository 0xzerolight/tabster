// A bar the track rests through is drawn as narrow as a single short note, as
// on Songsterr, instead of as wide as a whole bar's rest; one that words are
// sung in, or detected chords named over, is as wide as they need (the words are
// another track's, shown under it), and so is one of long notes under many words. alphaTab spaces a beat by its display
// duration, which it lets a score override; the override is set on the beats of
// such bars for drawing only. It is taken off again while the score is edited
// (`widenBars`) or copied to be played (`withFileWidths`): alphaTab also reads
// it when it works out playback times, so it must not be there when a staff is
// finished.

import * as alphaTab from '@coderline/alphatab/core';
import {
	lyricLines,
	lyricStaff,
	shareAfter,
	widthForRooms,
	wordRooms,
	type WordRoom
} from './lyrics';

type Score = alphaTab.model.Score;
type Track = alphaTab.model.Track;
type Bar = alphaTab.model.Bar;
type Beat = alphaTab.model.Beat;

/** The display length of a bar without notes: a 32nd note's. */
export const EMPTY_BAR_TICKS = 120;

/**
 * The display length alphaTab draws a beat of so many pixels for, at its own
 * spacing: 6.5 px for 30 ticks, and √2 times as wide for twice the length
 * (`BarLayoutingInfo`).
 */
const ticksFor = (width: number) => 30 * (width / 6.5) ** 2;
const widthFor = (ticks: number) => 6.5 * Math.sqrt(ticks / 30);

/** The beats given a length here, with the file's own: only this module's overrides are ever taken off. */
const narrowed = new WeakMap<Beat, number | undefined>();

function setLength(beat: Beat, ticks: number): void {
	if (!narrowed.has(beat)) narrowed.set(beat, beat.overrideDisplayDuration);
	beat.overrideDisplayDuration = ticks;
}

function restoreLength(beat: Beat): void {
	if (!narrowed.has(beat)) return;
	beat.overrideDisplayDuration = narrowed.get(beat);
	narrowed.delete(beat);
}

const beatsOf = (bars: readonly Bar[]) =>
	bars.flatMap((bar) => bar.voices.flatMap((voice) => voice.beats));

/** Whether alphaTab groups no notes by the length of a beat: a rest, or one without a beam and a tuplet. */
const isLong = (beat: Beat) =>
	beat.isRest || (beat.duration <= alphaTab.model.Duration.Quarter && !beat.hasTuplet);

/**
 * The display lengths that give the words sung in a bar their room, for the
 * beats of its staves that play; none where they have it. A bar of long notes
 * grows as a whole, so notes at the same moment stay under each other. In one
 * with beams or tuplets, which alphaTab groups by when the beats start, only
 * a long note or rest at its end does: the words are pushed over it.
 */
function lengthsForWords(bars: readonly Bar[], rooms: readonly WordRoom[]): Map<Beat, number> {
	const none = new Map<Beat, number>();
	if (!bars.length || !rooms.length) return none;
	const beats = beatsOf(bars).filter((beat) => beat.graceType === alphaTab.model.GraceType.None);
	const starts = [...new Set(beats.map((beat) => beat.displayStart))].sort((a, b) => a - b);
	const last = starts[starts.length - 1];
	const end = Math.max(...beats.map((beat) => beat.displayStart + beat.displayDuration));
	// Where alphaTab puts each start, and the bar's end, at its own spacing.
	const marks = [{ tick: starts[0], x: 0 }];
	for (const tick of [...starts.slice(1), end]) {
		const { tick: from, x } = marks[marks.length - 1];
		marks.push({ tick, x: x + widthFor(tick - from) });
	}
	const at = (tick: number) => {
		const to = marks.find((mark) => mark.tick > tick);
		if (!to) return width;
		const from = marks[Math.max(0, marks.indexOf(to) - 1)];
		return to === from
			? 0
			: from.x + ((to.x - from.x) * (tick - from.tick)) / (to.tick - from.tick);
	};
	const width = marks[marks.length - 1].x;
	if (beats.every(isLong)) {
		const needed = Math.max(...rooms.map(({ tick, room }) => room / shareAfter(at(tick) / width)));
		// In eighths: the lengths still add up to the same moments without rounding.
		const times = Math.ceil((needed / width) ** 2 * 8) / 8;
		return times > 1 ? new Map(beats.map((beat) => [beat, beat.displayDuration * times])) : none;
	}
	const ending = beats.filter((beat) => beat.displayStart === last);
	if (!ending.every(isLong)) return none;
	const before = marks[marks.length - 2].x;
	const needed = Math.max(
		...rooms.map(({ tick, room }) =>
			tick < last ? room - (before - at(tick)) : room / shareAfter((tick - last) / (end - last))
		)
	);
	return needed > width - before ? new Map(ending.map((beat) => [beat, ticksFor(needed)])) : none;
}

/**
 * The display lengths that give a resting bar's first voice `room` pixels,
 * each rest its part of them by its time: a moment of the bar is then drawn
 * where the words expect it.
 */
function lengthsFor(beats: readonly Beat[], room: number): number[] {
	const total = beats.reduce((sum, beat) => sum + beat.playbackDuration, 0);
	return beats.map((beat) => ticksFor((room * beat.playbackDuration) / total));
}

/**
 * Narrows every bar without notes and gives back its width to a bar that got
 * some. `wordWidth` measures a word at 100% zoom where the page draws the
 * song's words under the staff: bars with words get the room for them.
 * `chordRooms` says what the chord names the page draws over a track's bars
 * need: a resting bar gets that too.
 */
export function narrowEmptyBars(
	score: Score,
	wordWidth?: (text: string) => number,
	chordRooms?: (track: Track) => (bar: number) => WordRoom[]
): void {
	score.tracks.forEach((track, index) => {
		const sung = wordWidth ? lyricStaff(score, index) : null;
		const lines = sung ? lyricLines(sung) : [];
		const named = chordRooms?.(track);
		score.masterBars.forEach((masterBar, at) => {
			const bars = track.staves.map((staff) => staff.bars[at]);
			const playing = bars.filter((bar) => !bar.isRestOnly);
			const words = sung && wordWidth ? wordRooms(sung.bars[at], lines, wordWidth) : [];
			const lengths = lengthsForWords(playing, words);
			for (const beat of beatsOf(playing)) {
				restoreLength(beat);
				const ticks = lengths.get(beat);
				if (ticks !== undefined) setLength(beat, ticks);
			}
			// Where a staff plays, its notes set the bar's width.
			const room = playing.length
				? 0
				: widthForRooms([...words, ...(named?.(at) ?? [])], masterBar.calculateDuration());
			for (const bar of bars) {
				if (!bar.isRestOnly) continue;
				bar.voices.forEach((voice, number) => {
					const shared = EMPTY_BAR_TICKS / voice.beats.length;
					const shares = number === 0 && room > 0 ? lengthsFor(voice.beats, room) : null;
					voice.beats.forEach((beat, each) => {
						if (!narrowed.has(beat) && beat.overrideDisplayDuration !== undefined) return;
						setLength(beat, Math.max(shared, shares?.[each] ?? 0));
					});
				});
			}
		});
	});
}

const allBeats = (score: Score) =>
	score.tracks.flatMap((track) => track.staves.flatMap((staff) => beatsOf(staff.bars)));

/** Gives every narrowed bar its width back. */
export function widenBars(score: Score): void {
	for (const beat of allBeats(score)) restoreLength(beat);
}

/** Runs `work` with the lengths the file has, for a copy to be played, then puts the drawing's back. */
export function withFileWidths<T>(score: Score, work: () => T): T {
	const drawn = allBeats(score)
		.filter((beat) => narrowed.has(beat))
		.map((beat) => ({ beat, ticks: beat.overrideDisplayDuration! }));
	widenBars(score);
	try {
		return work();
	} finally {
		for (const { beat, ticks } of drawn) setLength(beat, ticks);
	}
}
