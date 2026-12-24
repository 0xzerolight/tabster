// Helpers for the editor's unit tests: scores from alphaTex and a compact
// description of a bar's first voice to compare against.

import * as alphaTab from '@coderline/alphatab';
import { exportGp7, writeGp7, type Gp7Request } from '#lib/player/gp7.js';
import type { DraftFileAnswer } from './draft-file';
import { Editor } from './editor';
import type { Beat, Score, Staff } from './model';

/** Six-string guitar in standard tuning, then the given bars (alphaTex, "|" between bars). */
export function guitarTex(bars: string, extra = ''): string {
	return `\\title "Test" \\tempo 120 ${extra}
\\track "Guitar" { instrument acousticguitarsteel }
\\staff { tabs }
\\tuning (E4 B3 G3 D3 A2 E2)
${bars}`;
}

export function loadTex(tex: string): Score {
	return alphaTab.importer.ScoreLoader.loadAlphaTex(tex, new alphaTab.Settings());
}

export function editorFor(tex: string, track = 0): Editor {
	return new Editor(loadTex(tex), new alphaTab.Settings(), track);
}

/**
 * A beat as text: duration (with "d" for a dot, "t" for a triplet), then its
 * notes as alphaTex writes them (fret.string, string 1 the highest), "-" before
 * a tied note, or "r" for a rest and "e" for an empty beat: "4:3.1 5.2", "8d:r".
 */
export function describeBeat(beat: Beat): string {
	const count = beat.voice.bar.staff.tuning.length;
	const length = `${beat.duration}${beat.dots ? 'd' : ''}${beat.hasTuplet ? 't' : ''}`;
	if (beat.isEmpty) return `${length}:e`;
	if (beat.notes.length === 0) return `${length}:r`;
	const notes = [...beat.notes]
		.sort((a, b) => b.string - a.string)
		.map((note) => `${note.isTieDestination ? '-' : ''}${note.fret}.${count - note.string + 1}`);
	return `${length}:${notes.join(' ')}`;
}

/** Each bar's first voice: its beats described, space-joined with " | " between bars. */
export function describeStaff(staff: Staff): string {
	return staff.bars.map((bar) => bar.voices[0].beats.map(describeBeat).join(', ')).join(' | ');
}

export function describeScore(score: Score, track = 0): string {
	return describeStaff(score.tracks[track].staves[0]);
}

/**
 * Reads a score beside one being edited. alphaTab numbers beats and notes from 0
 * again for every score it reads, and its Guitar Pro writer goes by those
 * numbers: without putting the counters back, the next edit would reuse some.
 */
function beside<T>(read: () => T): T {
	const { Note, Beat, Voice, Bar } = alphaTab.model as unknown as Record<
		string,
		Record<string, number>
	>;
	const ids = [
		Note.globalNoteId,
		Beat._globalBeatId,
		Voice._globalVoiceId,
		Bar._globalBarId
	] as const;
	try {
		return read();
	} finally {
		[Note.globalNoteId, Beat._globalBeatId, Voice._globalVoiceId, Bar._globalBarId] = ids;
	}
}

/** The score saved as the draft is (which throws when a note is on no string) and opened again. */
export function reopened(score: Score): Score {
	const settings = new alphaTab.Settings();
	return alphaTab.importer.ScoreLoader.loadScoreFromBytes(exportGp7(score, settings), settings);
}

/** What the edited score is when it is opened again. */
export const saved = (score: Score) => beside(() => reopened(score));

/** Stands in for the browser's Worker: draft.worker.ts, answering a moment later. */
export class FakeDraftWorker {
	static made: FakeDraftWorker[] = [];
	/** Set while the worker's file cannot be loaded, or the score cannot be written. */
	static missing = false;
	static problem: string | null = null;
	static reset(): void {
		Object.assign(FakeDraftWorker, { made: [], missing: false, problem: null });
	}

	onmessage: ((event: { data: DraftFileAnswer }) => void) | null = null;
	onerror: ((event: { preventDefault(): void }) => void) | null = null;
	answered = 0;
	terminated = false;

	constructor() {
		FakeDraftWorker.made.push(this);
	}

	postMessage(request: Gp7Request): void {
		const { missing, problem } = FakeDraftWorker;
		const copy = structuredClone(request);
		void Promise.resolve().then(() => {
			if (missing) return this.onerror?.({ preventDefault() {} });
			this.answered++;
			this.onmessage?.({ data: problem ? { problem } : { bytes: writeGp7(copy) } });
		});
	}

	terminate(): void {
		this.terminated = true;
	}
}

/** The score as alphaTab serialises it, without the ids of the objects. */
export function serialised(score: Score): string {
	return JSON.stringify(
		JSON.parse(alphaTab.model.JsonConverter.scoreToJson(score)),
		(key, value: unknown) => (key === 'id' || key.endsWith('noteid') ? undefined : value)
	);
}
