// The tab editor on the player page: opens and closes the editor (E), runs
// editor actions and applies their changes to the notation and the
// synthesizer, draws the caret and the marks on bars that do not add up, and
// keeps the draft: autosaved while editing, saved as a revision or discarded.
//
// A change is applied by `player.refresh` with the first changed bar as a
// render hint (alphaTab redraws from that bar's line). The player makes the
// MIDI once typing pauses, or as soon as it is needed, so what plays is always
// the song as edited. The scroll position stays as long as the caret is in view
// (`player.holdTrack`): the page scrolls to the caret only when it goes, or
// something is edited, out of sight.
//
// The tab may change in another window or browser meanwhile. Every save says
// what this editor takes the tab to be, and the server refuses one made over
// something newer: then the owner chooses which version stays (`conflict`).
//
// The player plays the saved revision outside the editor: opening the editor
// loads the draft if there is one, and closing it after any change loads the
// current revision again.

import type * as alphaTab from '@coderline/alphatab';
import { resolve } from '$app/paths';
import { detectChords } from '#lib/player/chords.js';
import { hasTablature } from '#lib/player/notation.js';
import { exportGp7 } from '#lib/player/gp7.js';
import type { Rect, TabPlayer } from '#lib/player/player.svelte.js';
import { openingProgram } from '#lib/player/program.js';
import {
	DRAFT_HEADER,
	DRAFT_WRITER_HEADER,
	type Draft,
	type DraftConflict,
	type DraftWriter,
	type Revision,
	type Tab
} from '#lib/types.js';
import { performAction, type ActionInput, type EditorAction } from './actions';
import { beatAt, displayString } from './caret';
import { allTied } from './commands';
import { fits } from './clipboard';
import { createDraftSaver, type DraftSaver, type DraftState } from './draft';
import { DraftFile } from './draft-file';
import { lostInWords, lostOnSave } from './lost';
import { hitOn, kitOf, ON_DRUMS, pieceName, pieceOf, pieceOffset } from './drums';
import { Editor, type EditorChange } from './editor';
import {
	barFill,
	noteOn,
	stringCount,
	type BarFill,
	type Beat,
	type Duration,
	type Note,
	type Staff
} from './model';
import { DRUM_KEYS, EDITOR_KEYS } from './keys';
import { chordName, lyricsOf, wordsLeft, type LyricsText } from './names';
import { barInfo, type BarInfo } from './structure';
import type { BarRange } from '#lib/player/loop.js';
import type { Clip } from './clipboard';
import { sharedRhythm } from './selection';
import { sharedTechniques, techniquesAt } from './techniques';
import { instrumentChangeAt, trackSpecOf, type TrackSpec } from './tracks';

/**
 * What the page shows about the caret. Bar, beat and string count from 1; string
 * 1 is the highest, as is piece 1 of the kit, which a drum track has instead.
 */
export interface CaretView {
	bar: number;
	beat: number;
	string: number;
	/** On a drum track, the caret's piece ("Snare"); null on strings. */
	piece: string | null;
	/** Whether the beat has a hit of that piece. */
	hit: boolean;
	/** The fret of the note on the caret's string; null when there is none. */
	fret: number | null;
	/** Whether that note is tied; with a selection, whether its notes are. */
	tied: boolean;
	/** How many beats are selected; 0 without a selection. */
	selected: number;
	/** The first and the last selected beat, for tests: "1:2-1:4"; '' without a selection. */
	selection: string;
	/** Of the caret's beat; the duration and the rest below with a selection: what all its beats share. */
	duration: Duration | null;
	dotted: boolean;
	/** The number of notes of the tuplet it is part of (3 for a triplet); 0 without one. */
	tuplet: number;
	rest: boolean;
	/** Whether the caret's bar adds up (Guitar Pro marks the others). */
	fill: BarFill;
	/** The techniques on the caret's note and beat, or on the whole selection ("hammer", "slide:shift"...; see techniques.ts). */
	techniques: string[];
	/** Whether there is a bend to take off. */
	bent: boolean;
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
	/** The caret's string on the tab staff, or its piece's line on a drum staff; null when no tab is shown. */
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

/** The actions that may write a note at the caret, which sounds then: when it is new or has another fret. */
const WRITES_NOTE: ReadonlySet<EditorAction> = new Set<EditorAction>(['fret', 'hit', 'deadNote']);

export interface EditorSessionOptions {
	player: TabPlayer;
	tabId: number;
	/** The tab's current revision. */
	revision: Revision;
	/** The highest revision number the tab has given, even if that revision is deleted. */
	lastRevisionNumber: number;
	/** The tab's draft, if it has one. */
	draft: Draft | null;
	/** The tab's current revision or its draft became another one: what the page knows of them is old. */
	onchange?: () => void;
}

const OTHER_FILE =
	'What is shown is another version of this tab than the current one, so it cannot be edited. Reload the page once Tabster can be reached.';

async function fetchOk(url: string): Promise<Response> {
	const response = await fetch(url);
	if (!response.ok) throw new Error(`the server answered ${response.status}`);
	return response;
}

const bytesOf = async (response: Response) => new Uint8Array(await response.arrayBuffer());

/** An id for this editor; `randomUUID` needs HTTPS or localhost. */
const newWriterId = () =>
	Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) =>
		byte.toString(16).padStart(2, '0')
	).join('');

/** What the tab has now, when that is why the server refused; null for another 409. */
async function conflictIn(response: Response): Promise<DraftConflict | null> {
	const body = (await response.clone().json()) as Partial<DraftConflict>;
	return body.revision ? (body as DraftConflict) : null;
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
	/** Whether the shown track can be edited (fretted and drum tracks only). */
	editable = $state(false);
	caret = $state.raw<CaretView | null>(null);
	/** The caret's track while the editor is open. */
	track = $state.raw<TrackView | null>(null);
	/** How many bars are copied that can be pasted into the caret's track (0: none). */
	clipboardBars = $state(0);
	/** How many beats are, when beats were copied. */
	clipboardBeats = $state(0);
	caretRects = $state.raw<CaretRects | null>(null);
	/** Where the selected beats are, a rectangle per line of the notation. */
	selectionRects = $state.raw<Rect[]>([]);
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
	/**
	 * Set when opening found changes in the tab that no save of the editor keeps,
	 * or the open editor was given such a revision and closed, a sentence for each
	 * kind: the owner edits it anyway (`enter(true)`) or not.
	 */
	losing = $state.raw<string[] | null>(null);
	/**
	 * Set when the server has a draft or a current revision this editor has not
	 * seen, and there are edits here: the owner keeps them (`keepMine`) or loads
	 * what the server has (`takeTheirs`).
	 */
	conflict = $state.raw<DraftConflict | null>(null);

	/** Whether Shift was down at the last press of the mouse: alphaTab's events do not say. */
	shift = false;

	#player: TabPlayer;
	#tabId: string;
	#editor: Editor | null = null;
	/** The copied bars or beats, kept while the editor closes and opens again. */
	#clipboard: Clip | null = null;
	#saver: DraftSaver;
	/** Writes the draft's file, in a worker, */
	#file = new DraftFile();
	/** unless the page may go before the worker answers. */
	#going = false;
	#unsubscribe: (() => void)[] = [];
	/** The revision the draft was made from (id null once that revision is deleted). */
	#base = $state.raw<{ id: number | null; number: number | null } | null>(null);
	/** Who writes the draft, for the server to tell this editor from another one. */
	#writerId = newWriterId();
	/** How many saves of the draft it has begun. */
	#saves = 0;
	/** `updatedAt` of the newest draft of another editor (or an earlier visit) known here. */
	#seen: string | null = null;
	#onchange: () => void;
	/** Whether the owner chose to open a draft made from another revision. */
	#keepOlder = false;
	/** Whether the last save of a revision got no answer: the server may have made it. */
	#unanswered = false;
	/** Whether the player has another revision's file than the current one's. */
	#otherFile = false;
	/** Whether the page still has to scroll to the caret: at once, or once an edit is drawn. */
	#showing: 'no' | 'now' | 'drawn' = 'no';

	constructor(options: EditorSessionOptions) {
		this.#player = options.player;
		this.#tabId = String(options.tabId);
		this.revision = options.revision;
		this.lastRevisionNumber = options.lastRevisionNumber;
		this.hasDraft = options.draft !== null;
		this.draftState = options.draft ? 'saved' : 'none';
		if (options.draft) {
			this.#know(options.draft);
		}
		this.#onchange = options.onchange ?? (() => {});
		this.#saver = createDraftSaver({
			url: this.#draftUrl,
			headers: () => this.#writerHeader(++this.#saves),
			build: () => this.#exportScore(),
			initial: options.draft ? 'saved' : 'none',
			onstate: (state, problem) => {
				this.draftState = state;
				this.draftProblem = problem;
			},
			onconflict: (conflict) => {
				if (this.#isMine(conflict)) return true;
				this.conflict = conflict;
				return false;
			}
		});
		const api = this.#player.api;
		this.#unsubscribe.push(
			api.postRenderFinished.on(() => {
				if (this.#showing === 'drawn') this.#showing = 'now';
				this.#measure();
			}),
			api.beatMouseDown.on((beat) => this.#click(beat, undefined, this.shift)),
			api.noteMouseDown.on((note) => {
				this.#click(note.beat, pieceOf(note) ?? note.string, this.shift);
				const mine = this.open && note.beat.voice.bar.staff === this.#editor?.staff;
				if (mine && !this.shift) this.#player.previewOnClick(note);
			})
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

	/** The number of the revision the draft was made from; null once it is deleted. */
	get draftBase(): number | null {
		return this.#base?.number ?? null;
	}

	/**
	 * Takes note of the file the player gets for the current revision. Offline or
	 * on a slow network it may be a stored copy of an older one; the entity tag,
	 * which a proxy may add to or drop, holds the file's hash.
	 */
	received(file: Response): void {
		this.#otherFile = !(file.headers.get('etag') ?? this.revision.hash).includes(
			this.revision.hash
		);
	}

	/** Whether some edit is not on the server yet: leaving now would lose it. */
	get unsaved(): boolean {
		return this.#saver.unsaved;
	}

	/**
	 * Sends waiting edits to the draft now; true once the server has every edit.
	 * `going`: the page is hidden and may be closed at any moment, so the request
	 * is on its way at once, whatever that takes of the page's time.
	 */
	async flush(going = false): Promise<boolean> {
		if (!this.unsaved) return true;
		// Until the owner has chosen a version, sending would only ask again.
		if (this.conflict) return false;
		this.#going = going;
		if (going) this.#file.hurry();
		try {
			return await this.#saver.flush(going);
		} finally {
			this.#going = false;
		}
	}

	destroy(): void {
		for (const unsubscribe of this.#unsubscribe) unsubscribe();
		this.#unsubscribe = [];
		this.#saver.destroy();
		this.#file.close();
	}

	toggle(): Promise<void> {
		return this.open ? this.close() : this.enter();
	}

	/**
	 * Opens the editor, on the draft if the tab has one. A draft made from
	 * another revision than the current one waits for the owner to choose
	 * (`asking`): `openOlderDraft` or `discardOlderDraft`. So does a tab with
	 * changes that saving loses (`losing`), unless `anyway`.
	 */
	async enter(anyway = false): Promise<void> {
		if (this.open || this.loading || !this.#player.score) return;
		if (this.source !== 'draft' && this.olderDraft && !this.#keepOlder) {
			this.asking = true;
			return;
		}
		this.asking = false;
		// Edits that were discarded are still in the player when their revision could not be loaded.
		if (!this.hasDraft && this.source === 'draft') {
			this.error = null;
			if (!(await this.#loadRevision())) return;
		}
		if (!this.hasDraft && this.#otherFile) {
			this.error = OTHER_FILE;
			return;
		}
		// A draft was saved already: it has nothing left to lose.
		const lost = anyway || this.hasDraft ? [] : lostInWords(lostOnSave(this.#player.score));
		this.losing = lost.length ? lost : null;
		if (this.losing) return;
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
				if (!(await this.#loadDraft())) {
					this.#release();
					if (!(await this.#draftGone())) return;
				}
			} catch (error) {
				this.error = `The draft could not be loaded: ${(error as Error).message}.`;
				this.#release();
				return;
			} finally {
				this.loading = false;
			}
			if (!this.hasDraft) {
				// Open as a tab without a draft; the note positions were asked for just now.
				if (noteBounds) api.render();
				return this.enter();
			}
		} else if (noteBounds) {
			api.render();
		}
		this.#attach();
		this.#file.start();
		this.open = true;
		this.#update();
	}

	/**
	 * Closes the editor; with a draft in the player, the saved revision is
	 * loaded again, and so is a revision saved here that lost something: the
	 * player still has it. The draft is saved first, since it is exported from
	 * the player's score.
	 */
	async close(): Promise<void> {
		if (!this.open || this.busy) return;
		this.error = null;
		if (this.#saver.unsaved) {
			this.busy = true;
			const saved = await this.#saver.flush();
			this.busy = false;
			if (!saved) {
				if (!this.conflict) {
					this.error = 'The draft could not be saved, so the editor stays open. Try again.';
				}
				return;
			}
		}
		this.#shut();
		const { score } = this.#player;
		const lost = score !== null && lostInWords(lostOnSave(score)).length > 0;
		if (this.source === 'draft' || (lost && this.revision.source === 'edit'))
			await this.#loadRevision();
		this.#release();
	}

	/** The shown track changed: the caret follows it. */
	setTrack(track: number): void {
		if (!this.#editor || this.#editor.caret.track === track) return;
		this.#editor.setTrack(track);
		this.#update();
	}

	/** Drops the selection of beats; whether there was one. */
	clearSelection(): boolean {
		if (!this.#editor?.clearSelection()) return false;
		this.#update();
		return true;
	}

	/**
	 * Goes to the start of a bar (a section of the song), the caret with the
	 * cursor; while the song plays only the cursor goes.
	 */
	goToBar(bar: number): void {
		this.#player.goToBar(bar);
		const beat = this.#editor?.staff?.bars[bar]?.voices[0].beats[0];
		if (beat && this.#player.status.playback !== 'playing') this.#click(beat);
	}

	/** Whether the caret is on a drum track, where it moves over the kit. */
	get drums(): boolean {
		return this.caret !== null && this.caret.piece !== null;
	}

	/** What the keys do on the caret's track. */
	get keys() {
		return this.drums ? DRUM_KEYS : EDITOR_KEYS;
	}

	/** Whether an action works on the caret's track: a drum track takes some only. */
	runs(action: EditorAction): boolean {
		return !this.drums || ON_DRUMS.has(action);
	}

	/** Runs an editor action (a key or a toolbar button) and applies what it changed. */
	perform(action: EditorAction, input: ActionInput = {}): void {
		const editor = this.#editor;
		if (!editor || !this.open || this.busy || this.loading) return;
		const variant =
			action === 'copy' || action === 'cut' ? (input.variant ?? this.selection) : input.variant;
		const before = this.#caretNote()?.fret;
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
		const note = this.#caretNote();
		if (!change || !WRITES_NOTE.has(action) || this.caret?.selected) return;
		if (note && note.fret !== before) this.#player.preview(note);
	}

	/** The note or the hit at the caret. */
	#caretNote(): Note | null {
		const { staff, caret } = this.#editor ?? {};
		if (!staff || !caret) return null;
		const beat = beatAt(staff, caret);
		return (staff.isPercussion ? hitOn(beat, caret.piece) : noteOn(beat, caret.string)) ?? null;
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
				if (!this.conflict) {
					this.error = 'The draft could not be saved, so no revision was made. Try again.';
				}
				return false;
			}
			const again = this.#unanswered;
			this.#unanswered = true;
			const response = await fetch(resolve('/api/tabs/[id]/revisions', { id: this.#tabId }), {
				method: 'POST',
				headers: { 'content-type': 'application/json' },
				body: JSON.stringify({ from: 'draft', note, writer: this.#writer() })
			});
			let saved: Revision | null = null;
			const conflict = response.status === 409 ? await conflictIn(response) : null;
			if (response.ok) saved = (await response.json()) as Revision;
			// No draft is left to save: the try before this one may have saved it.
			else if (response.status === 409 && !conflict && again) saved = await this.#savedBefore();
			// A proxy's 502 or 504 says nothing about what the server did.
			this.#unanswered = response.status >= 500;
			if (conflict) {
				this.#refused(conflict);
				return false;
			}
			if (!saved) {
				this.error = `The revision could not be saved: ${await failure(response)}`;
				return false;
			}
			await this.#saved(saved);
			// The draft in the player is what the new revision holds; with the editor
			// closed the player has the revision before it until the new one is loaded.
			if (this.source === 'draft') this.source = 'revision';
			else {
				this.#otherFile = true;
				await this.#loadRevision();
			}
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

	/**
	 * Drops the draft and goes back to the saved revision. The open editor stays
	 * open on it, unless it has changes that saving loses: those are asked about
	 * first, as when the editor opens.
	 */
	async discardDraft(): Promise<boolean> {
		if (!this.hasDraft || this.busy) return false;
		this.busy = true;
		this.error = null;
		const waiting = this.#saver.unsaved;
		let discarded = false;
		try {
			// Waiting edits are dropped; until the server confirms, the draft it has is still there.
			await this.#saver.settle('saved');
			const response = await fetch(this.#draftUrl, {
				method: 'DELETE',
				headers: this.#writerHeader()
			});
			const conflict = response.status === 409 ? await conflictIn(response) : null;
			if (conflict) {
				this.#refused(conflict);
				return false;
			}
			if (!response.ok && response.status !== 404) {
				this.error = `The draft could not be discarded: ${await failure(response)}`;
				return false;
			}
			discarded = true;
			await this.#saver.settle('none');
			this.hasDraft = false;
			this.#onchange();
			if (!(await this.#loadRevision())) {
				// What the player still has is not to be edited, or it would be saved again.
				if (this.open) {
					this.#shut();
					this.#release();
				}
				return true;
			}
			if (this.open && this.#otherFile) {
				this.#shut();
				this.#release();
				this.error = OTHER_FILE;
				return true;
			}
			const { score } = this.#player;
			const loaded = this.open && this.source === 'revision' && score;
			const lost = loaded ? lostInWords(lostOnSave(loaded)) : [];
			if (lost.length) {
				this.#shut();
				this.#release();
				this.losing = lost;
				return true;
			}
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

	/** Keeps the edits here: they take the place of a draft saved elsewhere. */
	async keepMine(): Promise<void> {
		const { conflict } = this;
		if (!conflict || this.busy) return;
		this.conflict = null;
		this.error = null;
		this.#take(conflict);
		if (conflict.draft) this.#seen = conflict.draft.updatedAt;
		// The draft still says which revision it was made from; that is chosen now.
		this.#keepOlder = true;
		this.#saver.changed();
		await this.#saver.flush();
	}

	/** Drops the edits here and loads what the server has: the draft saved elsewhere, or the current revision. */
	async takeTheirs(): Promise<void> {
		const { conflict } = this;
		if (!conflict || this.busy) return;
		if (!conflict.draft) {
			// Of the drafts only this editor's own is left, if any: dropping it loads the revision.
			this.conflict = null;
			this.#take(conflict);
			await this.discardDraft();
			return;
		}
		this.busy = true;
		this.error = null;
		try {
			if (!(await this.#loadDraft())) throw new Error('it is gone');
			this.conflict = null;
			this.#take(conflict);
			await this.#saver.settle('saved');
			if (this.open) this.#attach();
			this.#update();
		} catch (error) {
			this.error = `The draft could not be loaded: ${(error as Error).message}.`;
		} finally {
			this.busy = false;
		}
	}

	// Internals

	get #tabUrl(): string {
		return resolve('/api/tabs/[id]', { id: this.#tabId });
	}

	get #draftUrl(): string {
		return resolve('/api/tabs/[id]/draft', { id: this.#tabId });
	}

	#writer(): DraftWriter {
		return {
			id: this.#writerId,
			current: this.revision.id,
			base: this.#base?.id ?? null,
			draft: this.#seen
		};
	}

	#writerHeader(save?: number): Record<string, string> {
		return { [DRAFT_WRITER_HEADER]: JSON.stringify({ ...this.#writer(), save }) };
	}

	/** This draft is the one worked on from now. */
	#know(draft: Draft): void {
		this.#seen = draft.updatedAt;
		this.#base = { id: draft.baseRevisionId, number: draft.baseRevisionNumber };
	}

	/** Loads the server's draft into the player; false when the tab has none any more. */
	async #loadDraft(): Promise<boolean> {
		const response = await fetch(this.#draftUrl);
		if (response.status === 404) return false;
		if (!response.ok) throw new Error(`the server answered ${response.status}`);
		const draft = JSON.parse(response.headers.get(DRAFT_HEADER)!) as Draft;
		const bytes = await bytesOf(response);
		this.#know(draft);
		this.#player.load(bytes, 'gp');
		this.source = 'draft';
		this.#otherFile = false;
		return true;
	}

	/**
	 * The draft was discarded in another window or browser, or saved as a revision
	 * there: then that one is loaded. False when it could not be.
	 */
	async #draftGone(): Promise<boolean> {
		const response = await fetchOk(this.#tabUrl);
		const { revision, lastRevisionNumber } = (await response.json()) as Tab;
		const known = this.revision;
		if (revision.id !== known.id) {
			this.revision = revision;
			if (!(await this.#loadRevision())) {
				this.revision = known;
				return false;
			}
		}
		this.lastRevisionNumber = lastRevisionNumber;
		await this.#saver.settle('none');
		this.hasDraft = false;
		this.#onchange();
		return true;
	}

	/** Takes the tab to be what the server said it is. */
	#take(conflict: DraftConflict): void {
		this.revision = conflict.revision;
		this.lastRevisionNumber = conflict.lastRevisionNumber;
		this.#onchange();
	}

	/**
	 * The server kept its draft from being saved or discarded unseen. With edits
	 * in the player the owner chooses; otherwise there is only that one to go on with.
	 */
	#refused(conflict: DraftConflict): void {
		if (this.source === 'draft') {
			this.conflict = conflict;
			return;
		}
		this.#take(conflict);
		if (conflict.draft) this.#know(conflict.draft);
		this.error = `${conflict.message} Look at it first, then try again.`;
	}

	/** Whether what the server has is this editor's own revision, whose answer was lost. */
	#isMine({ draft, revision, lastRevisionNumber }: DraftConflict): boolean {
		if (!this.#unanswered || draft || !this.#isNewEdit(revision)) return false;
		this.#unanswered = false;
		this.revision = revision;
		this.lastRevisionNumber = lastRevisionNumber;
		// What was changed since was changed on that revision.
		this.#base = { id: revision.id, number: revision.number };
		this.#onchange();
		return true;
	}

	#isNewEdit = (revision: Revision) =>
		revision.source === 'edit' && revision.number > this.lastRevisionNumber;

	/** The draft became this revision, the current one. */
	async #saved(revision: Revision): Promise<void> {
		this.#unanswered = false;
		this.revision = revision;
		this.lastRevisionNumber = revision.number;
		await this.#saver.settle('none');
		this.hasDraft = false;
		this.#onchange();
	}

	/** Closes the editor over the player's score. */
	#shut(): void {
		this.open = false;
		this.#editor = null;
		this.#update();
	}

	/** Gives the player back its own audio and track. */
	#release(): void {
		this.#player.useSynthOnly(false);
		this.#player.holdTrack(false);
	}

	/** A new editor on the player's score, the caret on the shown track. */
	#attach(): void {
		const score = this.#player.score;
		this.#editor = score
			? new Editor(score, this.#player.api.settings, this.#player.state.track)
			: null;
		if (this.#editor) this.#editor.clipboard = this.#clipboard;
		this.#showing = 'no';
	}

	/** The tab's current revision if the editor saved it after the last one known here, else null. */
	async #savedBefore(): Promise<Revision | null> {
		const response = await fetchOk(this.#tabUrl);
		const { revision } = (await response.json()) as Tab;
		return this.#isNewEdit(revision) ? revision : null;
	}

	/** Loads the current revision into the player; false, with the error said, when that fails. */
	async #loadRevision(): Promise<boolean> {
		this.loading = true;
		try {
			// The save that got no answer may have made the revision that is loaded here.
			const saved = this.#unanswered ? await this.#savedBefore() : null;
			if (saved) await this.#saved(saved);
			const file = await fetchOk(resolve('/api/tabs/[id]/file', { id: this.#tabId }));
			this.received(file);
			this.#player.load(await bytesOf(file), this.revision.format);
			this.source = 'revision';
			return true;
		} catch (error) {
			this.error = `The saved revision could not be loaded: ${(error as Error).message}.`;
			return false;
		} finally {
			this.loading = false;
		}
	}

	async #exportScore(): Promise<Uint8Array<ArrayBuffer>> {
		const { score, api } = this.#player;
		if (!score) throw new Error('No tab is loaded.');
		return this.#going ? exportGp7(score, api.settings) : this.#file.write(score, api.settings);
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
				// What an edit changed is where the next render puts it.
				if (change.firstBar !== null) this.#showing = 'drawn';
				else if (this.#showing === 'no') this.#showing = 'now';
				const staff = editor.staff;
				if (staff) this.#player.seekToBeat(beatAt(staff, editor.caret));
			}
		}
		this.#update();
	}

	/** `extend`: a Shift+click, which selects. */
	#click(beat: Beat, on?: number | string, extend = false): void {
		if (!this.open || !this.#editor || this.busy || this.loading) return;
		if (this.#editor.place(beat, on, extend)) this.#update();
	}

	/** Refreshes what the page shows from the editor. */
	#update(): void {
		const editor = this.#editor;
		const staff = editor?.staff ?? null;
		this.editable = staff !== null;
		if (editor) this.#clipboard = editor.clipboard;
		const clip = this.#clipboard;
		const pasted = clip && (!staff || fits(clip, staff)) ? clip : null;
		this.clipboardBars = pasted?.bars?.length ?? 0;
		this.clipboardBeats = pasted?.beats?.length ?? 0;
		this.canUndo = editor?.history.canUndo ?? false;
		this.canRedo = editor?.history.canRedo ?? false;
		const track = editor && this.open ? editor.score.tracks[editor.caret.track] : undefined;
		if (!editor || !track) {
			this.track = null;
		} else {
			const percussion = track.staves.some((each) => each.isPercussion);
			const fretted = hasTablature(track.staves[0]);
			this.track = {
				index: track.index,
				count: editor.score.tracks.length,
				fretted,
				percussion,
				spec: fretted
					? trackSpecOf(track)
					: { name: track.name, instrument: openingProgram(track), tuning: [], capo: 0 },
				bar: editor.caret.bar + 1,
				// alphaTex names one on a drum track's first beat; drums play their kit.
				instrumentChange: percussion ? null : instrumentChangeAt(track, editor.caret.bar)
			};
		}
		if (!editor || !staff || !this.open) {
			this.caret = null;
		} else {
			const { caret } = editor;
			const beat = beatAt(staff, caret);
			const kit = staff.isPercussion ? kitOf(staff.track, caret.piece) : null;
			const row = kit?.findIndex((piece) => piece.key === caret.piece) ?? -1;
			const hit = kit && hitOn(beat, caret.piece);
			const note = (kit ? hit : noteOn(beat, caret.string)) ?? null;
			const rhythm = editor.rhythm ?? beat;
			const { selectedBeats } = editor;
			const selected = selectedBeats.length > 0;
			const notes = selected ? selectedBeats.flatMap((each) => each.notes) : note ? [note] : [];
			this.caret = {
				bar: caret.bar + 1,
				beat: caret.beat + 1,
				string: kit ? row + 1 : displayString(staff, caret.string),
				piece: kit && pieceName(kit[row]),
				hit: hit !== null,
				fret: note && !kit ? note.fret : null,
				tied: selected ? allTied(notes) : (note?.isTieDestination ?? false),
				selected: selectedBeats.length,
				selection:
					editor.selection?.map((place) => `${place.bar + 1}:${place.beat + 1}`).join('-') ?? '',
				...(selected
					? sharedRhythm(selectedBeats)
					: {
							duration: rhythm.duration,
							dotted: rhythm.dots > 0,
							tuplet: Math.max(0, rhythm.tupletNumerator),
							rest: !beat.isEmpty && beat.notes.length === 0
						}),
				fill: barFill(staff.bars[caret.bar]),
				techniques: selected ? sharedTechniques(selectedBeats) : techniquesAt(beat, note),
				bent: notes.some((each) => each.hasBend),
				chord: chordName(beat),
				barInfo: barInfo(editor.score, caret.bar)
			};
		}
		this.#measure();
	}

	/** A beat's column, across the staff, and its bounds in alphaTab's last layout; null when it is not in it. */
	#column(beat: Beat) {
		const lookup = this.#player.api.boundsLookup;
		const beats = lookup?.findBeats(beat);
		const line = lookup?.findMasterBarByIndex(beat.voice.bar.index)?.lineAlignedBounds;
		if (!beats?.length || !line) return null;
		const { x, w } = beats[0].visualBounds;
		const column: Rect = { x: x - 3, y: line.y - 8, w: Math.max(w, 10) + 6, h: line.h + 16 };
		return { column, beats };
	}

	/** One rectangle for the selected beats on each line of the notation. */
	#selectionRects(selected: Beat[]): Rect[] {
		const rects: Rect[] = [];
		for (const beat of selected) {
			const column = this.#column(beat)?.column;
			if (!column) continue;
			const last = rects.at(-1);
			if (last?.y === column.y) last.w = column.x + column.w - last.x;
			else rects.push(column);
		}
		return rects;
	}

	/** Where to draw the caret, the selection and the bar marks, from alphaTab's last layout. */
	#measure(): void {
		const editor = this.#editor;
		const staff = editor?.staff ?? null;
		const lookup = this.#player.api.boundsLookup;
		if (!this.open || !editor || !staff || !lookup) {
			this.caretRects = null;
			this.selectionRects = [];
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

		this.selectionRects = this.#selectionRects(editor.selectedBeats);

		const caret = editor.caret;
		const found = this.#column(beatAt(staff, caret));
		if (!found) {
			this.caretRects = null;
			return;
		}
		const { column, beats } = found;
		const { x, w: width } = column;
		let string: Rect | null = null;
		if (staff.isPercussion) {
			string = { x, w: width, ...this.#pieceLine(staff, caret.piece, beats[0]) };
		} else if (this.#player.state.notation !== 'score') {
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
		if (this.#showing === 'now') {
			this.#showing = 'no';
			this.#player.showRect(column);
		}
	}

	/** Where a piece's line of the drum staff is, and how high its marker is. */
	#pieceLine(staff: Staff, key: string | undefined, beat: alphaTab.rendering.BeatBounds) {
		const { y, h } = beat.barBounds.visualBounds;
		const lines = staff.standardNotationLineCount;
		const piece = kitOf(staff.track, key).find((each) => each.key === key)!;
		// Around a note head, which is one space high.
		const size = Math.max((h / (Math.max(5, lines) - 1)) * 1.6, 10);
		return { y: y + pieceOffset(piece.staffLine, h, lines) - size / 2, h: size };
	}
}
