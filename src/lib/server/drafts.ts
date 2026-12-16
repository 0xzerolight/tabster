// Drafts: the editor's unsaved work on a tab, one per tab, kept as a Guitar
// Pro 7 file in the database until it is saved as the tab's next revision or
// discarded.

import type { Draft, Revision } from '#lib/types.js';
import type { Library } from './library';
import { insertRevision, now, parseFile, storeFile } from './revisions';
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
function parseDraft(library: Library, bytes: Uint8Array) {
	const file = parseFile(library, bytes);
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

/**
 * Stores the file as the tab's draft, replacing the one it had. A new draft
 * starts from the tab's current revision and keeps that base while it is
 * replaced, so the editor can tell when another revision became current. Returns null when the tab does not
 * exist; throws ScoreRejectedError for a file that is empty, too large,
 * unreadable or not Guitar Pro 7.
 */
export function saveDraft(library: Library, tabId: number, bytes: Uint8Array): Draft | null {
	const tab = library.db.prepare('SELECT current_revision_id FROM tabs WHERE id = ?').get(tabId) as
		{ current_revision_id: number } | undefined;
	if (!tab) return null;
	parseDraft(library, bytes);
	library.db
		.prepare(
			`INSERT INTO drafts (tab_id, bytes, base_revision_id, updated_at) VALUES (?, ?, ?, ?)
			 ON CONFLICT (tab_id) DO UPDATE SET bytes = excluded.bytes, updated_at = excluded.updated_at`
		)
		.run(
			tabId,
			Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength),
			tab.current_revision_id,
			now()
		);
	return getDraft(library, tabId);
}

/** Drops the tab's draft; false when it had none. */
export function deleteDraft(library: Library, tabId: number): boolean {
	return library.db.prepare('DELETE FROM drafts WHERE tab_id = ?').run(tabId).changes > 0;
}

export type DraftSaveResult =
	{ status: 'saved'; revision: Revision } | { status: 'no-tab' } | { status: 'no-draft' };

/**
 * Stores the draft as the tab's next revision (source "edit"), makes it
 * current and drops the draft, all at once. Throws ScoreRejectedError if the
 * stored draft can no longer be read.
 */
export function saveDraftAsRevision(library: Library, tabId: number, note = ''): DraftSaveResult {
	if (!library.db.prepare('SELECT 1 FROM tabs WHERE id = ?').get(tabId)) {
		return { status: 'no-tab' };
	}
	const bytes = readDraft(library, tabId);
	if (!bytes) return { status: 'no-draft' };
	const file = parseDraft(library, new Uint8Array(bytes));
	const revision = storeFile(library, file, () => {
		const revision = insertRevision(library.db, tabId, file, 'edit', note.trim());
		library.db.prepare('DELETE FROM drafts WHERE tab_id = ?').run(tabId);
		return revision;
	});
	return { status: 'saved', revision };
}
