// The loaded score as a Guitar Pro 7 file, for the editor's draft and the
// Guitar Pro download: written as the file had it, not as the view shows it.
// Writing a long song takes a while, so the draft's is done in a worker, from
// a copy of the score (`Gp7Request`).

import * as alphaTab from '@coderline/alphatab/core';
import { CHOSEN_TUNING, isGuitarOrBass, isStandIn } from '#lib/tunings.js';
import { correctBeaming } from './beaming';
import {
	fileNotation,
	hasTablature,
	rememberNotation,
	withFileNotation,
	type FileNotation
} from './notation';

type Score = alphaTab.model.Score;

/** The score as a Guitar Pro 7 file, with the file's notation flags. */
export function exportGp7(score: Score, settings: alphaTab.Settings): Uint8Array<ArrayBuffer> {
	correctBeaming(score);
	const bytes = withFileNotation(score, () =>
		withPlayedSyncPoints(score, () =>
			withFrettedStaves(score, () => new alphaTab.exporter.Gp7Exporter().export(score, settings))
		)
	);
	return new Uint8Array(bytes);
}

/** All that `exportGp7` takes from a score, copied: it can be posted to a worker. */
export interface Gp7Request {
	/** The score and the settings as alphaTab's JsonConverter makes them. */
	score: unknown;
	settings: unknown;
	notation: FileNotation;
	/** The recording the file carries, which alphaTab's copy leaves out. */
	audio: Uint8Array | null;
}

export function gp7Request(score: Score, settings: alphaTab.Settings): Gp7Request {
	const { JsonConverter } = alphaTab.model;
	return {
		score: JsonConverter.scoreToJsObject(score),
		settings: JsonConverter.settingsToJsObject(settings),
		notation: fileNotation(score),
		audio: score.backingTrack?.rawAudioFile ?? null
	};
}

/** The file `exportGp7` makes of the score the request was made from. */
export function writeGp7(request: Gp7Request): Uint8Array<ArrayBuffer> {
	const { JsonConverter } = alphaTab.model;
	const settings = JsonConverter.jsObjectToSettings(request.settings);
	const copy = JsonConverter.jsObjectToScore(request.score, settings);
	rememberNotation(copy, request.notation);
	if (copy.backingTrack && request.audio) copy.backingTrack.rawAudioFile = request.audio;
	return exportGp7(copy, settings);
}

/**
 * Runs `work` with every fretted staff marked as one in the file (see
 * `isFretted`): a name on a tuning that would read as that of a staff without
 * strings, and tablature shown on an instrument that is no guitar or bass.
 * Then puts back what was there. A change of instrument on a track's first
 * beat becomes the track's own in the file, so a guitar can turn into another
 * instrument there.
 */
function withFrettedStaves<T>(score: Score, work: () => T): T {
	const marked = score.tracks.flatMap((track) => {
		const opening = track.staves[0]?.bars[0]?.voices[0]?.beats[0]?.getAutomation(
			alphaTab.model.AutomationType.Instrument
		);
		const program = opening?.value ?? track.playbackInfo.program;
		if (isGuitarOrBass(program)) return [];
		return track.staves.filter(hasTablature).map((staff) => {
			const { stringTuning, showTablature } = staff;
			const { name } = stringTuning;
			if (isStandIn(program, staff.tuning, staff.index)) stringTuning.name = CHOSEN_TUNING;
			staff.showTablature = true;
			return () => {
				stringTuning.name = name;
				staff.showTablature = showTablature;
			};
		});
	});
	try {
		return work();
	} finally {
		for (const restore of marked) restore();
	}
}

/**
 * Runs `work` with only the sync points playback reaches on the score, then
 * puts every point back. An edit to the repeats or the bars can leave a point
 * on a bar occurrence that no longer plays; alphaTab's Guitar Pro writer
 * fails on such a point. The points stay on the score, so undo brings them
 * back into play.
 */
export function withPlayedSyncPoints<T>(score: Score, work: () => T): T {
	const all = score.exportFlatSyncPoints();
	if (all.length === 0) return work();
	const key = (bar: number, occurrence: number) => `${bar}:${occurrence}`;
	const reached = new Set(
		alphaTab.midi.MidiFileGenerator.generateSyncPoints(score).map((point) =>
			key(point.masterBarIndex, point.masterBarOccurence)
		)
	);
	const played = all.filter((point) => reached.has(key(point.barIndex, point.barOccurence)));
	if (played.length === all.length) return work();
	score.applyFlatSyncPoints(played);
	try {
		return work();
	} finally {
		score.applyFlatSyncPoints(all);
	}
}
