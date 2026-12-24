// The tab editor on the player page: opens and closes the editor (E), runs
// editor actions and applies their changes to the notation and the
// synthesizer, draws the caret and the marks on bars that do not add up, and
// keeps the draft: autosaved while editing, saved as a revision or discarded.
//
// A change is applied by `player.refresh` with the first changed bar as a
// render hint (alphaTab redraws from that bar's line) and a MIDI reload, so
// playback plays the edited notes at once. The scroll position stays: while
// the editor is open and nothing plays, alphaTab's scrolling to the cursor
// after each render is switched off.
//
// The player plays the saved revision outside the editor: opening the editor
// loads the draft if there is one, and closing it after any change loads the
// current revision again.

import * as alphaTab from '@coderline/alphatab';
import { resolve } from '$app/paths';
import { detectChords } from '#lib/player/chords.js';
import { exportGp7 } from '#lib/player/gp7.js';
import type { Rect, TabPlayer } from '#lib/player/player.svelte.js';
import type { Draft, Revision, Tab } from '#lib/types.js';
import { performAction, type ActionInput, type EditorAction } from './actions';
import { beatAt, displayString } from './caret';
import { createDraftSaver, type DraftSaver, type DraftState } from './draft';
import { Editor, type EditorChange } from './editor';
import {
	barFill,
	editableStaff,
	stringCount,
	type BarFill,
	type Beat,
	type Duration
} from './model';
import { chordName, lyricsOf, wordsLeft, type LyricsText } from './names';
import { barInfo, type BarInfo } from './structure';
import type { BarRange } from '#lib/player/loop.js';
import type { BarsClip } from './clipboard';
import { techniquesOf } from './techniques';
import { instrumentChangeAt, trackSpecOf, type TrackSpec } from './tracks';

/** What the page shows about the caret. Bar, beat and string count from 1; string 1 is the highest. */
export interface CaretView {
	bar: number;
	beat: number;
	string: number;
	/** The fret of the note on the caret's string; null when there is none. */
	fret: number | null;
	tied: boolean;
	duration: Duration;
	dotted: boolean;
	/** The number of notes of the tuplet it is part of (3 for a triplet); 0 without one. */
	tuplet: number;
	rest: boolean;
	/** Whether the caret's bar adds up (Guitar Pro marks the others). */
	fill: BarFill;
	/** The techniques on the caret's note and beat ("hammer", "slide:shift"...; see techniques.ts). */
	techniques: string[];
	/** The name of the chord over the caret's beat; '' without one. */
	chord: string;
	/** The caret's bar: time signature, tempo, repeats, endings and feel. */
	barInfo: BarInfo;
}

/** The caret's track, for the Track menu; there is one even when the track cannot be edited. */
export interface TrackView {
	/** From 0. */
	index: number;
	count: number;
	/** Fretted: tuning and capo can be set, notes typed. */
	fretted: boolean;
	percussion: boolean;
	/** Its settings now (the tuning is empty without strings). */
	spec: TrackSpec;
	/** The caret's bar, from 1. */
	bar: number;
	/** The instrument the track changes to at the start of the caret's bar, if it does. */
	instrumentChange: number | null;
}

export interface CaretRects {
	/** The caret's beat, across the staff. */
	column: Rect;
	/** The caret's string on the tab staff; null when no tab is shown. */
	string: Rect | null;
}

/** The editor bar's panels and menus. */
export const EDITOR_PANELS = [
	'save',
	'keys',
	'tuplet',
	'slide',
	'bend',
	'vibrato',
	'harmonic',
	'accent',
	'techniques',
	'bar',
	'track'
] as const;
export type EditorPanel = (typeof EDITOR_PANELS)[number];

export function isEditorPanel(panel: string | null): panel is EditorPanel {
	return (EDITOR_PANELS as readonly string[]).includes(panel ?? '');
}

export interface EditorSessionOptions {
	player: TabPlayer;
	tabId: number;
	/** The tab's current revision. */
	revision: Revision;
	/** The highest revision number the tab has given, even if that revision is deleted. */
	lastRevisionNumber: number;
	/** The tab's draft, if it has one. */
	draft: Draft | null;
}

/** A scroll handler that never scrolls. */
const STILL: alphaTab.IScrollHandler = {
	forceScrollTo() {},
	onBeatCursorUpdating() {},
	[Symbol.dispose]() {}
};

async function fetchBytes(url: string): Promise<Uint8Array> {
	const response = await fetch(url);
	if (!response.ok) throw new Error(`the server answered ${response.status}`);
	return new Uint8Array(await response.arrayBuffer());
}

async function failure(response: Response): Promise<string> {
	try {
		const body = (await response.json()) as { message?: unknown };
		if (typeof body.message === 'string') return body.message;
	} catch {
		// Not JSON: say what the status was.
	}
	return `The server answered ${response.status}.`;
}

export class EditorSession {
	/** Whether the editor is open. */
	open = $state(false);
	/** Loading the draft or the saved revision into the player. */
	loading = $state(false);
	/** Saving a revision or discarding the draft. */
	busy = $state(false);
	/** Whether the shown track can be edited (fretted tracks only). */
	editable = $state(false);
	caret = $state.raw<CaretView | null>(null);
	/** The caret's track while the editor is open. */
	track = $state.raw<TrackView | null>(null);
	/** How many bars are copied, ready to paste (0: none). */
	clipboardBars = $state(0);
	caretRects = $state.raw<CaretRects | null>(null);
	/** Bars that are too short or too long, where to draw them. */
	marks = $state.raw<Rect[]>([]);
	canUndo = $state(false);
	canRedo = $state(false);
	/** The autosave: none (no draft), pending, saved, or error. */
	draftState = $state<DraftState>('none');
	/** Why the draft could not be saved, when retrying alone will not help. */
	draftProblem = $state<string | null>(null);
	/** Whether the tab has a draft (on the server or about to be). */
	hasDraft = $state(false);
	/** What the player has: the saved revision, or the draft (loaded, or made by editing). */
	source = $state<'revision' | 'draft'>('revision');
	/** The tab's current revision. */
	revision = $state.raw<Revision>(null as unknown as Revision);
	/** The highest revision number given so far: the next revision gets the one after it. */
	lastRevisionNumber = $state(0);
	/** The last thing that went wrong, for the page to show. */
	error = $state<string | null>(null);
	/**
	 * Set when opening found the draft made from another revision than the
	 * current one: the owner opens it anyway or discards it.
	 */
	asking = $state(false);

	#player: TabPlayer;
	#tabId: string;
	#editor: Editor | null = null;
	/** The copied bars, kept while the editor closes and opens again. */
	#clipboard: BarsClip | null = null;
	#saver: DraftSaver;
	#unsubscribe: (() => void)[] = [];
	/** The revision the draft was made from (id null once that revision is deleted). */
	#base = $state.raw<{ id: number | null; number: number | null } | null>(null);
	/** Whether the owner chose to open a draft made from another revision. */
	#keepOlder = false;
	/** Whether the last save of a revision got no answer: the server may have made it. */
	#unanswered = false;

	constructor(options: EditorSessionOptions) {
		this.#player = options.player;
		this.#tabId = String(options.tabId);
		this.revision = options.revision;
		this.lastRevisionNumber = options.lastRevisionNumber;
		this.hasDraft = options.draft !== null;
		this.draftState = options.draft ? 'saved' : 'none';
		if (options.draft) {
			this.#base = {
				id: options.draft.baseRevisionId,
				number: options.draft.baseRevisionNumber
			};
		}
		this.#saver = createDraftSaver({
			url: resolve('/api/tabs/[id]/draft', { id: this.#tabId }),
			build: () => this.#exportScore(),
			initial: options.draft ? 'saved' : 'none',
			onstate: (state, problem) => {
				this.draftState = state;
				this.draftProblem = problem;
			}
		});
		const api = this.#player.api;
		this.#unsubscribe.push(
			api.postRenderFinished.on(() => this.#measure()),
			api.playerStateChanged.on(() => this.#holdScroll()),
			api.beatMouseDown.on((beat) => this.#click(beat)),
			api.noteMouseDown.on((note) => this.#click(note.beat, note.string))
		);
	}

	/** The player's bar selection, which copy and cut take (the caret's bar without one). */
	get selection(): BarRange | null {
		return this.#player.selection;
	}

	/**
	 * The tab's draft when it was made from another revision than the current
	 * one (one restored or deleted since): that revision's number, null once it
	 * is deleted. Saving such a draft would undo what came after it.
	 */
	get olderDraft(): { number: number | null } | null {
		const base = this.#base;
		if (!this.hasDraft || !base || base.id === this.revision.id) return null;
		return { number: base.number };
	}

	/** Whether some edit is not on the server yet: leaving now would lose it. */
	get unsaved(): boolean {
		return this.#saver.unsaved;
	}

	destroy(): void {
		for (const unsubscribe of this.#unsubscribe) unsubscribe();
		this.#unsubscribe = [];
		this.#saver.destroy();
		this.#player.api.customScrollHandler = undefined;
	}

	toggle(): Promise<void> {
		return this.open ? this.close() : this.enter();
	}

	/**
	 * Opens the editor, on the draft if the tab has one. A draft made from
	 * another revision than the current one waits for the owner to choose
	 * (`asking`): `openOlderDraft` or `discardOlderDraft`.
	 */
	async enter(): Promise<void> {
		if (this.open || this.loading || !this.#player.score) return;
		if (this.source !== 'draft' && this.olderDraft && !this.#keepOlder) {
			this.asking = true;
			return;
		}
		this.asking = false;
		this.error = null;
		// The editor plays what it edits: the synth, whatever audio was chosen, and
		// shows the track it edits, whatever auto-switch would show.
		this.#player.useSynthOnly(true);
		this.#player.holdTrack(true);
		const api = this.#player.api;
		const noteBounds = !api.settings.core.includeNoteBounds;
		if (noteBounds) {
			// Clicks on notes need alphaTab's note positions.
			api.settings.core.includeNoteBounds = true;
			api.updateSettings();
		}
		if (this.hasDraft && this.source !== 'draft') {
			this.loading = true;
			try {
				const url = resolve('/api/tabs/[id]/draft', { id: this.#tabId });
				this.#player.load(await fetchBytes(url), 'gp');
				this.source = 'draft';
			} catch (error) {
				this.error = `The draft could not be loaded: ${(error as Error).message}.`;
				this.#player.useSynthOnly(false);
				this.#player.holdTrack(false);
				return;
			} finally {
				this.loading = false;
			}
		} else if (noteBounds) {
			api.render();
		}
		this.#attach();
		this.open = true;
		this.#holdScroll();
		this.#update();
	}

	/**
	 * Closes the editor; with a draft in the player, the saved revision is
	 * loaded again. The draft is saved first, since it is exported from the
	 * player's score.
	 */
	async close(): Promise<void> {
		if (!this.open || this.busy) return;
		this.error = null;
		if (this.#saver.unsaved) {
			this.busy = true;
			const saved = await this.#saver.flush();
			this.busy = false;
			if (!saved) {
				this.error = 'The draft could not be saved, so the editor stays open. Try again.';
				return;
			}
		}
		this.open = false;
		this.#editor = null;
		this.#holdScroll();
		this.#update();
		if (this.source === 'draft') await this.#loadRevision();
		this.#player.useSynthOnly(false);
		this.#player.holdTrack(false);
	}

	/** The shown track changed: the caret follows it. */
	setTrack(track: number): void {
		if (!this.#editor || this.#editor.caret.track === track) return;
		this.#editor.setTrack(track);
		this.#update();
	}

	/** Runs an editor action (a key or a toolbar button) and applies what it changed. */
	perform(action: EditorAction, input: ActionInput = {}): void {
		const editor = this.#editor;
		if (!editor || !this.open || this.busy || this.loading) return;
		const variant =
			action === 'copy' || action === 'cut' ? (input.variant ?? this.selection) : input.variant;
		let change: EditorChange | null;
		try {
			change = performAction(editor, action, {
				...input,
				variant,
				time: input.time ?? performance.now()
			});
		} catch (error) {
			// The editor put the score back as it was (Editor.change).
			this.error = `That change could not be made, so the tab is as it was: ${(error as Error).message}.`;
			return;
		}
		if (change && change.firstBar !== null) this.error = null;
		this.#apply(change);
	}

	// What the dialogs for names and words start with.

	/** The chord "Detect chords" hears from the caret's beat on, while it is on; '' without one. */
	detectedChord(): string {
		const { staff, score, caret } = this.#editor ?? {};
		if (!staff || !score || !caret || !this.#player.preferences.detectChords) return '';
		const start = beatAt(staff, caret).playbackStart;
		const heard = detectChords(score).find(
			(mark) => mark.bar === caret.bar && mark.start === start
		);
		return heard?.name ?? '';
	}

	get barCount(): number {
		return this.#editor?.score.masterBars.length ?? 0;
	}

	/** The lines of the caret's track's lyrics. */
	lyrics(): LyricsText[] {
		const staff = this.#editor?.staff;
		return staff ? lyricsOf(staff) : [];
	}

	/** How many syllables of a line of lyrics would find no note. */
	wordsLeft(line: LyricsText): number {
		const staff = this.#editor?.staff;
		return staff ? wordsLeft(staff, line) : 0;
	}

	/** Stores the draft as the tab's next revision, with an optional note. */
	async saveRevision(note = ''): Promise<boolean> {
		if (!this.hasDraft || this.busy) return false;
		this.busy = true;
		this.error = null;
		try {
			if (!(await this.#saver.flush())) {
				this.error = 'The draft could not be saved, so no revision was made. Try again.';
				return false;
			}
			const again = this.#unanswered;
			this.#unanswered = true;
			const response = await fetch(resolve('/api/tabs/[id]/revisions', { id: this.#tabId }), {
				method: 'POST',
				headers: { 'content-type': 'application/json' },
				body: JSON.stringify({ from: 'draft', note })
			});
			let saved: Revision | null = null;
			if (response.ok) saved = (await response.json()) as Revision;
			// No draft is left to save: the try before this one may have saved it.
			else if (response.status === 409 && again) saved = await this.#savedBefore();
			// A proxy's 502 or 504 says nothing about what the server did.
			this.#unanswered = response.status >= 500;
			if (!saved) {
				this.error = `The revision could not be saved: ${await failure(response)}`;
				return false;
			}
			this.revision = saved;
			this.lastRevisionNumber = this.revision.number;
			await this.#saver.settle('none');
			this.hasDraft = false;
			// The score in the player is what the new revision holds.
			this.source = 'revision';
			return true;
		} catch (error) {
			this.error = `The revision could not be saved: ${(error as Error).message}.`;
			return false;
		} finally {
			this.busy = false;
		}
	}

	/** Opens the draft made from another revision, as the owner chose. */
	openOlderDraft(): Promise<void> {
		this.#keepOlder = true;
		return this.enter();
	}

	/** Drops the draft made from another revision, then opens the editor on the current one. */
	async discardOlderDraft(): Promise<void> {
		this.asking = false;
		if (await this.discardDraft()) await this.enter();
	}

	/** Drops the draft and goes back to the saved revision. */
	async discardDraft(): Promise<boolean> {
		if (!this.hasDraft || this.busy) return false;
		this.busy = true;
		this.error = null;
		const waiting = this.#saver.unsaved;
		let discarded = false;
		try {
			// Waiting edits are dropped; until the server confirms, the draft it has is still there.
			await this.#saver.settle('saved');
			const response = await fetch(resolve('/api/tabs/[id]/draft', { id: this.#tabId }), {
				method: 'DELETE'
			});
			if (!response.ok && response.status !== 404) {
				this.error = `The draft could not be discarded: ${await failure(response)}`;
				return false;
			}
			discarded = true;
			await this.#saver.settle('none');
			this.hasDraft = false;
			await this.#loadRevision();
			if (this.open) this.#attach();
			this.#update();
			return true;
		} catch (error) {
			this.error = `The draft could not be discarded: ${(error as Error).message}.`;
			return false;
		} finally {
			// The dropped edits are still in the player: they wait to be saved again.
			if (waiting && !discarded) this.#saver.changed();
			this.busy = false;
		}
	}

	// Internals

	/** A new editor on the player's score, the caret on the shown track. */
	#attach(): void {
		const score = this.#player.score;
		this.#editor = score
			? new Editor(score, this.#player.api.settings, this.#player.state.track)
			: null;
		if (this.#editor) this.#editor.clipboard = this.#clipboard;
	}

	/** The tab's current revision if the editor saved it after the last one known here, else null. */
	async #savedBefore(): Promise<Revision | null> {
		const response = await fetch(resolve('/api/tabs/[id]', { id: this.#tabId }));
		if (!response.ok) throw new Error(`the server answered ${response.status}`);
		const { revision } = (await response.json()) as Tab;
		return revision.source === 'edit' && revision.number > this.lastRevisionNumber
			? revision
			: null;
	}

	async #loadRevision(): Promise<void> {
		this.loading = true;
		try {
			const bytes = await fetchBytes(resolve('/api/tabs/[id]/file', { id: this.#tabId }));
			this.#player.load(bytes, this.revision.format);
			this.source = 'revision';
		} catch (error) {
			this.error = `The saved revision could not be loaded: ${(error as Error).message}.`;
		} finally {
			this.loading = false;
		}
	}

	#exportScore(): Uint8Array<ArrayBuffer> {
		const score = this.#player.score;
		if (!score) throw new Error('No tab is loaded.');
		return exportGp7(score, this.#player.api.settings);
	}

	#apply(change: EditorChange | null): void {
		const editor = this.#editor;
		if (change && editor) {
			if (change.firstBar !== null) {
				this.source = 'draft';
				if (!this.hasDraft) this.#base = { id: this.revision.id, number: this.revision.number };
				this.hasDraft = true;
				// The player shows the caret's track after tracks came, went or changed,
				// and when undo or redo went to an edit of a track that is not shown.
				const { track } = change.caret;
				this.#player.refresh(
					{ firstChangedMasterBar: change.firstBar, reuseViewport: true },
					change.tracks || track !== this.#player.state.track ? track : undefined
				);
				this.#saver.changed();
			}
			// The playback cursor follows the caret, as in Guitar Pro (an edit stops playback).
			if (change.firstBar !== null || this.#player.status.playback !== 'playing') {
				const staff = editor.staff;
				if (staff) this.#player.seekToBeat(beatAt(staff, editor.caret));
			}
		}
		this.#update();
	}

	/**
	 * alphaTab scrolls to the playback cursor after every render; edits must
	 * keep the scroll position. Playback in the editor scrolls as usual.
	 */
	#holdScroll(): void {
		const still = this.open && this.#player.api.playerState !== alphaTab.synth.PlayerState.Playing;
		this.#player.api.customScrollHandler = still ? STILL : undefined;
	}

	#click(beat: Beat, string?: number): void {
		if (!this.open || !this.#editor || this.busy || this.loading) return;
		if (this.#editor.place(beat, string)) this.#update();
	}

	/** Refreshes what the page shows from the editor. */
	#update(): void {
		const editor = this.#editor;
		const staff = editor?.staff ?? null;
		this.editable = staff !== null;
		if (editor) this.#clipboard = editor.clipboard;
		this.clipboardBars = this.#clipboard?.bars.length ?? 0;
		this.canUndo = editor?.history.canUndo ?? false;
		this.canRedo = editor?.history.canRedo ?? false;
		const track = editor && this.open ? editor.score.tracks[editor.caret.track] : undefined;
		if (!editor || !track) {
			this.track = null;
		} else {
			const percussion = track.staves.some((each) => each.isPercussion);
			const fretted = editableStaff(track) !== null;
			this.track = {
				index: track.index,
				count: editor.score.tracks.length,
				fretted,
				percussion,
				spec: fretted
					? trackSpecOf(track)
					: { name: track.name, instrument: track.playbackInfo.program, tuning: [], capo: 0 },
				bar: editor.caret.bar + 1,
				instrumentChange: instrumentChangeAt(track, editor.caret.bar)
			};
		}
		if (!editor || !staff || !this.open) {
			this.caret = null;
		} else {
			const { caret } = editor;
			const beat = beatAt(staff, caret);
			const note = beat.notes.find((each) => each.string === caret.string) ?? null;
			const rhythm = editor.rhythm ?? beat;
			this.caret = {
				bar: caret.bar + 1,
				beat: caret.beat + 1,
				string: displayString(staff, caret.string),
				fret: note ? note.fret : null,
				tied: note?.isTieDestination ?? false,
				duration: rhythm.duration,
				dotted: rhythm.dots > 0,
				tuplet: Math.max(0, rhythm.tupletNumerator),
				rest: !beat.isEmpty && beat.notes.length === 0,
				fill: barFill(staff.bars[caret.bar]),
				techniques: techniquesOf(beat, note),
				chord: chordName(beat),
				barInfo: barInfo(editor.score, caret.bar)
			};
		}
		this.#measure();
	}

	/** Where to draw the caret and the bar marks, from alphaTab's last layout. */
	#measure(): void {
		const editor = this.#editor;
		const staff = editor?.staff ?? null;
		const lookup = this.#player.api.boundsLookup;
		if (!this.open || !editor || !staff || !lookup) {
			this.caretRects = null;
			this.marks = [];
			return;
		}
		const marks: Rect[] = [];
		for (const bar of staff.bars) {
			if (barFill(bar) === 'full') continue;
			const bounds = lookup.findMasterBarByIndex(bar.index)?.lineAlignedBounds;
			if (bounds) marks.push({ x: bounds.x, y: bounds.y, w: bounds.w, h: bounds.h });
		}
		this.marks = marks;

		const caret = editor.caret;
		const beats = lookup.findBeats(beatAt(staff, caret));
		const line = lookup.findMasterBarByIndex(caret.bar)?.lineAlignedBounds;
		if (!beats?.length || !line) {
			this.caretRects = null;
			return;
		}
		const beat = beats[0].visualBounds;
		const width = Math.max(beat.w, 10) + 6;
		const x = beat.x - 3;
		const column = { x, y: line.y - 8, w: width, h: line.h + 16 };
		let string: Rect | null = null;
		if (this.#player.state.notation !== 'score') {
			// The tab staff is drawn below the standard one; its bar spans exactly its string lines.
			const tab = beats.reduce((lowest, each) =>
				each.barBounds.visualBounds.y > lowest.barBounds.visualBounds.y ? each : lowest
			).barBounds.visualBounds;
			const count = stringCount(staff);
			const spacing = count > 1 ? tab.h / (count - 1) : tab.h;
			const size = Math.max(spacing, 8);
			const y = tab.y + (count - caret.string) * spacing;
			string = { x, y: y - size / 2, w: width, h: size };
		}
		this.caretRects = { column, string };
	}
}
