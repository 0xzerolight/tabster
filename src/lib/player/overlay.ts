// What the page draws over alphaTab's notation, read from where alphaTab put
// the bars and beats (its bounds lookup) after every render: the rhythm row
// under each tab staff (rhythm.ts) and the song's words (lyrics.ts).

import * as alphaTab from '@coderline/alphatab';
import { LYRICS, lyricLines, placeLyrics, sungIn, type LyricLine, type LyricWord } from './lyrics';
import {
	beamGroups,
	cutOff,
	noteTicks,
	RHYTHM,
	rhythmRow,
	type RhythmBar,
	type RhythmRow
} from './rhythm';

type Staff = alphaTab.model.Staff;
type Beat = alphaTab.model.Beat;

export interface Overlay {
	rhythm: RhythmRow | null;
	lyrics: LyricWord[];
}

export const NO_OVERLAY: Overlay = { rhythm: null, lyrics: [] };

/** A staff drawn as tablature alone gets the rhythm row: with the sheet shown, the notes carry it. */
export const showsRhythmRow = (staff: Staff) => staff.showTablature && !staff.showStandardNotation;

/** The room to leave under a staff for the rhythm row and so many lines of words, at 100% zoom. */
export function roomUnder(rhythm: boolean, lyrics: number): number {
	const words = lyrics ? LYRICS.height + (lyrics - 1) * LYRICS.line : 0;
	return (rhythm ? RHYTHM.height : 0) + words;
}

const isRest = (beat: Beat) => beat.isRest || beat.isEmpty;

/** A beat of the row: where it is drawn, and where in the bar it starts as written (`RhythmBeat.start`). */
interface RowBeat {
	beat: Beat;
	x: number;
	start: number;
	/** The tuplet it is part of, by where that starts and its number: voices playing the same one share it. */
	tuplet: string | null;
}

/** One voice's beats without its grace notes, in order. */
function voiceBeats(bar: alphaTab.rendering.BarBounds, voice: number): RowBeat[] {
	const { masterBar } = bar.bar;
	// A pickup bar ends with the bar's last beat: its notes count from there back.
	const offset = masterBar.isAnacrusis
		? Math.max(0, masterBar.calculateDuration(false) - masterBar.calculateDuration())
		: 0;
	// What alphaTab cut off the tuplets so far, so a beat counts from where it is written.
	let cut = 0;
	const tuplets = new Map<alphaTab.model.TupletGroup, string>();
	return bar.beats
		.filter(
			({ beat }) => beat.voice.index === voice && beat.graceType === alphaTab.model.GraceType.None
		)
		.sort((a, b) => a.beat.playbackStart - b.beat.playbackStart)
		.map(({ beat, onNotesX }) => {
			const start = Math.round(offset + beat.playbackStart + cut);
			// A length read from a MusicXML file is used as it is.
			if (beat.hasTuplet && beat.overrideDisplayDuration === undefined) {
				cut += cutOff(beat.duration, beat.dots, beat.tupletNumerator, beat.tupletDenominator);
			}
			const group = beat.tupletGroup;
			if (group && !tuplets.has(group)) tuplets.set(group, `${start}/${beat.tupletNumerator}`);
			return { beat, x: onNotesX, start, tuplet: group ? tuplets.get(group)! : null };
		});
}

const writtenLength = (beat: Beat) =>
	noteTicks(
		beat.duration,
		beat.dots,
		beat.hasTuplet ? beat.tupletNumerator : 1,
		beat.hasTuplet ? beat.tupletDenominator : 1
	);

/**
 * The beats that carry a bar's rhythm: the voices that play in it merged,
 * each start with the shortest note there, and a rest only where no voice
 * sounds. In a bar without notes, the first voice's rests.
 */
function rowBeats(bar: alphaTab.rendering.BarBounds): RowBeat[] {
	const playing = bar.bar.voices.filter((voice) => !voice.isRestOnly);
	const voices = playing.map((voice) => voiceBeats(bar, voice.index));
	if (voices.length < 2) return voices[0] ?? voiceBeats(bar, 0);
	const beats = voices.flat();
	const sounding = beats.filter(({ beat }) => !isRest(beat));
	const shown = new Map<number, RowBeat>();
	for (const each of beats) {
		// A note that ends as the rest starts may do so a part of a tick late.
		const covered = ({ beat, start }: RowBeat) =>
			start <= each.start && start + beat.playbackDuration > each.start + 1;
		if (isRest(each.beat) && sounding.some(covered)) continue;
		const other = shown.get(each.start);
		if (!other || writtenLength(each.beat) < writtenLength(other.beat)) {
			shown.set(each.start, each);
		}
	}
	return [...shown.values()].sort((a, b) => a.start - b.start);
}

/**
 * The groups the file says to beam a bar in, in ticks; null where it says
 * nothing. They hold from the bar they are set at, in that bar's metre.
 */
function fileBeamGroups(bar: alphaTab.rendering.BarBounds): number[] | null {
	const { masterBar } = bar.bar;
	let source = masterBar;
	while (!source.beamingRules && source.previousMasterBar) source = source.previousMasterBar;
	if (
		!source.beamingRules ||
		source.timeSignatureNumerator !== masterBar.timeSignatureNumerator ||
		source.timeSignatureDenominator !== masterBar.timeSignatureDenominator
	) {
		return null;
	}
	// One set of groups, or one for each of several note values: then the bar's shortest note picks.
	const shortest = Math.max(...rowBeats(bar).map(({ beat }) => beat.duration));
	const rules = [...source.beamingRules.groups]
		.map(([value, sizes]) => ({ value: Number(value), sizes }))
		.sort((a, b) => a.value - b.value);
	const rule = rules.find(({ value }) => value >= shortest) ?? rules[rules.length - 1];
	// A whole note is 3840 ticks.
	const groups = rule.sizes.map((notes) => (notes * 3840) / rule.value);
	const length = groups.reduce((sum, ticks) => sum + ticks, 0);
	return length === masterBar.calculateDuration(false) ? groups : null;
}

export interface OverlayOptions {
	/** The zoom, 1 for 100%. */
	scale: number;
	/**
	 * The room left under a line's lowest staff for its rhythm row
	 * (`roomUnder`), at 100% zoom; 0 without a row. The row goes there, under
	 * everything alphaTab drew, which may reach below the staff's lines. The
	 * words go under the line's bounds, in room left under the line itself.
	 */
	room: number;
	/** Whether a bar the track rests through shows its rests (the editor). */
	restBars?: boolean;
	/** The staff whose words go under each line; null for none. */
	lyrics: Staff | null;
	/** The width of a word as the page draws it. */
	wordWidth: (text: string) => number;
}

export function readOverlay(
	lookup: alphaTab.rendering.BoundsLookup,
	options: OverlayOptions
): Overlay {
	const { scale } = options;
	const rhythmBars: RhythmBar[] = [];
	const lines: LyricLine[] = [];
	const verses = options.lyrics ? lyricLines(options.lyrics) : [];
	for (const system of lookup.staffSystems) {
		const whole = system.bars[0]?.visualBounds;
		if (!whole) continue;
		// A line's bounds end under the room left below its lowest staff.
		const lineBottom = whole.y + whole.h;
		const roomTop = lineBottom - options.room * scale;
		const sung = verses.map((_, row): LyricLine => {
			return { y: lineBottom + (LYRICS.baseline + row * LYRICS.line) * scale, bars: [] };
		});
		for (const masterBar of system.bars) {
			const lowest = masterBar.bars[masterBar.bars.length - 1];
			for (const bar of masterBar.bars) {
				if (!showsRhythmRow(bar.bar.staff)) continue;
				const signature = bar.bar.masterBar;
				const beats = rowBeats(bar);
				const tuplets = [...new Set(beats.flatMap(({ tuplet }) => tuplet ?? []))];
				rhythmBars.push({
					bottom: bar === lowest ? roomTop : bar.visualBounds.y + bar.visualBounds.h,
					groups:
						fileBeamGroups(bar) ??
						beamGroups(signature.timeSignatureNumerator, signature.timeSignatureDenominator),
					beats: beats.map(({ beat, x, start, tuplet }) => ({
						x,
						start,
						duration: beat.duration,
						dots: beat.dots,
						rest: isRest(beat),
						tuplet: beat.hasTuplet ? beat.tupletNumerator : 0,
						tupletGroup: tuplet === null ? -1 : tuplets.indexOf(tuplet)
					}))
				});
			}
			// The words follow the lowest staff's beats.
			const source = options.lyrics?.bars[masterBar.index];
			if (!lowest || !source) continue;
			const place = {
				left: lowest.visualBounds.x,
				right: lowest.visualBounds.x + lowest.visualBounds.w,
				duration: source.masterBar.calculateDuration(),
				marks: rowBeats(lowest).map(({ beat, x }) => ({ tick: beat.playbackStart, x }))
			};
			verses.forEach((verse, row) =>
				sung[row].bars.push({ ...place, words: sungIn(source, verse) })
			);
		}
		lines.push(...sung);
	}
	return {
		rhythm: rhythmBars.length ? rhythmRow(rhythmBars, scale, options.restBars) : null,
		lyrics: options.lyrics ? placeLyrics(lines, options.wordWidth, scale) : []
	};
}
