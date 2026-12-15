// Undo and redo, to any depth within the session. An entry knows how to undo
// and redo itself and reports what changed: `BarsEdit` (editor.ts) for the
// commands that change one staff's beats, `ScoreEdit` for changes to the
// score's shape (bars, time signatures, tempo, repeats, tracks; structure.ts).

import type { Caret } from './caret';

/** What an edit, undo or redo changed, for redrawing and moving the caret. */
export interface Change {
	/** The first bar to redraw from. */
	firstBar: number;
	/** Where the caret is afterwards. */
	caret: Caret;
	/** Whether tracks were added, removed or changed: everything is redrawn. */
	tracks?: boolean;
}

export interface HistoryEntry {
	undo(): Change;
	redo(): Change;
	/**
	 * Folds a following entry into this one, so one undo takes back both (the
	 * second digit of a two-digit fret). Returns false when it cannot.
	 */
	absorb?(next: HistoryEntry): boolean;
}

export class History {
	#done: HistoryEntry[] = [];
	#undone: HistoryEntry[] = [];

	get canUndo(): boolean {
		return this.#done.length > 0;
	}

	get canRedo(): boolean {
		return this.#undone.length > 0;
	}

	/** The last edit recorded (the one undo takes back next). */
	get top(): HistoryEntry | null {
		return this.#done.at(-1) ?? null;
	}

	/**
	 * Records a new edit; anything undone before can no longer be redone.
	 * When `mergeWith` is the last edit and can absorb this one, the two
	 * become one undo step.
	 */
	push(entry: HistoryEntry, mergeWith: HistoryEntry | null = null): void {
		this.#undone = [];
		if (mergeWith && this.top === mergeWith && mergeWith.absorb?.(entry)) return;
		this.#done.push(entry);
	}

	undo(): Change | null {
		const entry = this.#done.pop();
		if (!entry) return null;
		this.#undone.push(entry);
		return entry.undo();
	}

	redo(): Change | null {
		const entry = this.#undone.pop();
		if (!entry) return null;
		this.#done.push(entry);
		return entry.redo();
	}

	clear(): void {
		this.#done = [];
		this.#undone = [];
	}
}
