// Drafts: the editor's unsaved work on a tab, one per tab, kept as a Guitar
// Pro 7 file in the database until it is saved as the tab's next revision or
// discarded. The same tab may be open in two editors (a second browser, a
// window left open), so each says who it is and what it takes the tab to be: a
// change over a draft or a revision it has not seen is refused.

import type { Draft, DraftConflict, DraftWriter, Revision } from '#lib/types.js';
import type { Library } from './library';
import { getRevision, insertRevision, now, parseFile, storeTabFile } from './revisions';
import { ScoreRejectedError } from './score';

interface DraftRow {
	tab_id: number;
	size: number;
	base_revision_id: number | null;
	base_revision_number: number | null;
	updated_at: string;
}

function toDraft(row: DraftRow): Draft {
	return {
		tabId: row.tab_id,
		size: row.size,
		baseRevisionId: row.base_revision_id,
		baseRevisionNumber: row.base_revision_number,
		updatedAt: row.updated_at
	};
}

const NOT_GP7 = 'A draft must be a Guitar Pro 7 file (.gp), as the editor saves it.';

/** Checks the size, that alphaTab reads the file, and that it is Guitar Pro 7. */
async function parseDraft(library: Library, bytes: Uint8Array) {
	const file = await parseFile(library, bytes);
	if (file.format !== 'gp') throw new ScoreRejectedError('unreadable', NOT_GP7);
	return file;
}

/** The tab's draft, without its file; null when it has none. */
export function getDraft(library: Library, tabId: number): Draft | null {
	const row = library.db
		.prepare(
			`SELECT drafts.tab_id, length(drafts.bytes) AS size, drafts.base_revision_id,
				revisions.number AS base_revision_number, drafts.updated_at
			 FROM drafts LEFT JOIN revisions ON revisions.id = drafts.base_revision_id
			 WHERE drafts.tab_id = ?`
		)
		.get(tabId) as DraftRow | undefined;
	return row ? toDraft(row) : null;
}

/** The draft's file; null when the tab has no draft. */
export function readDraft(library: Library, tabId: number): Buffer | null {
	const bytes = library.db
		.prepare('SELECT bytes FROM drafts WHERE tab_id = ?')
		.pluck()
		.get(tabId) as Buffer | undefined;
	return bytes ?? null;
}

const isId = (value: unknown): value is number => Number.isSafeInteger(value) && Number(value) > 0;

/** Checks a {@link DraftWriter} as a request sends it: the writer, or the problem. */
export function checkWriter(value: unknown): { writer: DraftWriter } | { error: string } {
	const { id, current, base, draft, save, ...rest } = (value ?? {}) as Record<string, unknown>;
	if (
		typeof id !== 'string' ||
		!/^[\w-]{1,64}$/.test(id) ||
		!isId(current) ||
		(base !== null && !isId(base)) ||
		(draft !== null && typeof draft !== 'string') ||
		(save !== undefined && !isId(save)) ||
		Object.keys(rest).length > 0
	) {
		return {
			error:
				'The writer must be { id, current, base, draft, save? }: its id, two revision ids, the time of the draft it knows (the last two may be null) and which of its saves this is, from 1.'
		};
	}
	return { writer: { id, current, base, draft, ...(save !== undefined && { save }) } };
}

/** By tab, who saved its draft last, and which of its saves that was. */
const lastSaves = new WeakMap<Library, Map<number, Required<Pick<DraftWriter, 'id' | 'save'>>>>();

/** The tab's draft when the writer has saved it since this save of its: that one stays. */
function newerDraft(library: Library, tabId: number, { id, save = 0 }: DraftWriter): Draft | null {
	const last = lastSaves.get(library)?.get(tabId);
	return last?.id === id && last.save > save ? getDraft(library, tabId) : null;
}

const CHANGED_ELSEWHERE =
	'This tab changed in another window or browser since it was opened here, so nothing was saved over it.';

/** The tab's draft when an editor has not seen it: another one saved it after this one looked. */
function unseenDraft(library: Library, tabId: number, writer: DraftWriter): Draft | null {
	const writtenBy = library.db
		.prepare('SELECT writer FROM drafts WHERE tab_id = ?')
		.pluck()
		.get(tabId) as string | null | undefined;
	if (writtenBy === undefined || writtenBy === writer.id) return null;
	const draft = getDraft(library, tabId)!;
	return draft.updatedAt === writer.draft ? null : draft;
}

function conflictOf(library: Library, tabId: number, draft: Draft | null): DraftConflict {
	const tab = library.db
		.prepare(
			'SELECT current_revision_id AS id, last_revision_number AS last FROM tabs WHERE id = ?'
		)
		.get(tabId) as { id: number; last: number };
	return {
		message: CHANGED_ELSEWHERE,
		revision: getRevision(library, tab.id)!,
		lastRevisionNumber: tab.last,
		draft
	};
}

/** What the tab has that the writer has not seen; null when it knows all. Call it in the transaction that writes. */
function conflictWith(
	library: Library,
	tabId: number,
	writer: DraftWriter | undefined
): DraftConflict | null {
	if (!writer) return null;
	const conflict = conflictOf(library, tabId, unseenDraft(library, tabId, writer));
	return conflict.draft || conflict.revision.id !== writer.current ? conflict : null;
}

export type DraftWriteResult =
	| { status: 'saved'; draft: Draft }
	| { status: 'no-tab' }
	| { status: 'conflict'; conflict: DraftConflict };

/**
 * Stores the file as the tab's draft, replacing the one it had, unless the
 * writer has not seen what the tab has now. The draft remembers the revision
 * it was made from, so the editor can tell when another one became current.
 * Of a writer's own saves the newest stays, whichever is read last.
 * Without a writer nothing is refused, and a new draft starts from the tab's
 * current revision. Throws ScoreRejectedError for a file that is empty, too
 * large, unreadable or not Guitar Pro 7.
 */
export async function saveDraft(
	library: Library,
	tabId: number,
	bytes: Uint8Array,
	writer?: DraftWriter
): Promise<DraftWriteResult> {
	const { db } = library;
	const currentRevision = db.prepare('SELECT current_revision_id FROM tabs WHERE id = ?').pluck();
	if (currentRevision.get(tabId) === undefined) return { status: 'no-tab' };
	await parseDraft(library, bytes);
	return db.transaction((): DraftWriteResult => {
		// Read now: the tab may have changed or gone while the file was read.
		const current = currentRevision.get(tabId) as number | undefined;
		if (current === undefined) return { status: 'no-tab' };
		const conflict = conflictWith(library, tabId, writer);
		if (conflict) return { status: 'conflict', conflict };
		const newer = writer && newerDraft(library, tabId, writer);
		if (newer) return { status: 'saved', draft: newer };
		const file = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
		db.prepare(
			`INSERT INTO drafts (tab_id, bytes, base_revision_id, updated_at, writer)
			 VALUES (@tabId, @file, (SELECT id FROM revisions WHERE id = @base AND tab_id = @tabId), @now, @writer)
			 ON CONFLICT (tab_id) DO UPDATE SET bytes = excluded.bytes, updated_at = excluded.updated_at,
				writer = excluded.writer${writer ? ', base_revision_id = excluded.base_revision_id' : ''}`
		).run({
			tabId,
			file,
			base: writer ? writer.base : current,
			now: now(),
			writer: writer?.id ?? null
		});
		if (writer) {
			if (!lastSaves.has(library)) lastSaves.set(library, new Map());
			lastSaves.get(library)!.set(tabId, { id: writer.id, save: writer.save ?? 0 });
		}
		return { status: 'saved', draft: getDraft(library, tabId)! };
	})();
}

export type DraftDeleteResult =
	{ status: 'deleted' } | { status: 'no-draft' } | { status: 'conflict'; conflict: DraftConflict };

/** Drops the tab's draft, unless it is one the writer has not seen. */
export function deleteDraft(
	library: Library,
	tabId: number,
	writer?: DraftWriter
): DraftDeleteResult {
	const unseen = writer && unseenDraft(library, tabId, writer);
	if (unseen) return { status: 'conflict', conflict: conflictOf(library, tabId, unseen) };
	const { changes } = library.db.prepare('DELETE FROM drafts WHERE tab_id = ?').run(tabId);
	return { status: changes > 0 ? 'deleted' : 'no-draft' };
}

export type DraftSaveResult =
	| { status: 'saved'; revision: Revision }
	| { status: 'no-tab' }
	| { status: 'no-draft' }
	| { status: 'conflict'; conflict: DraftConflict };

/**
 * Stores the draft as the tab's next revision (source "edit"), makes it
 * current and drops the draft, all at once, unless the writer has not seen what
 * the tab has now. Throws ScoreRejectedError if the stored draft can no longer
 * be read.
 */
export async function saveDraftAsRevision(
	library: Library,
	tabId: number,
	note = '',
	writer?: DraftWriter
): Promise<DraftSaveResult> {
	for (;;) {
		if (!library.db.prepare('SELECT 1 FROM tabs WHERE id = ?').get(tabId)) {
			return { status: 'no-tab' };
		}
		const bytes = readDraft(library, tabId);
		if (!bytes) return { status: 'no-draft' };
		const file = await parseDraft(library, bytes);
		const result = await storeTabFile(library, file, (facts): DraftSaveResult | null => {
			// Another draft, or none, came while the file was read: start again.
			if (!readDraft(library, tabId)?.equals(bytes)) return null;
			const conflict = conflictWith(library, tabId, writer);
			if (conflict) return { status: 'conflict', conflict };
			const revision = insertRevision(library, facts, tabId, file, 'edit', note.trim());
			library.db.prepare('DELETE FROM drafts WHERE tab_id = ?').run(tabId);
			return { status: 'saved', revision };
		});
		if (result) return result;
	}
}
