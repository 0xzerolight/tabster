import { json } from '@sveltejs/kit';
import { checkWriter, saveDraftAsRevision } from '#lib/server/drafts.js';
import { apiError, hasContentType, parseId } from '#lib/server/http.js';
import { getLibrary } from '#lib/server/library.js';
import { listRevisions, restoreRevision } from '#lib/server/revisions.js';
import { ScoreRejectedError } from '#lib/server/score.js';
import { FIELD_MAX_LENGTH } from '#lib/server/tabs.js';
import type { RequestHandler } from './$types';

/** The tab's revisions, newest first. */
export const GET: RequestHandler = ({ params }) => {
	const id = parseId(params.id);
	if (id === null) return apiError(400, 'The tab id must be a positive whole number.');
	const library = getLibrary();
	if (!library.db.prepare('SELECT 1 FROM tabs WHERE id = ?').get(id)) {
		return apiError(404, 'No tab with this id.');
	}
	return json(listRevisions(library, id));
};

/**
 * Creates the tab's next revision, which becomes current. The body is JSON:
 * `{ "from": "draft", "note"?: string, "writer"?: DraftWriter }` saves the
 * draft (source "edit") and drops it, 409 when the tab has no draft or, with a
 * DraftConflict, when it changed since the writer looked; `{ "from": "revision", "revision":
 * number, "note"?: string }` restores that revision as a copy (source
 * "restore"), 404 when there is no such revision. Answers 201 with the
 * revision; 422 with the reason when a file cannot be read.
 */
export const POST: RequestHandler = async ({ params, request }) => {
	const id = parseId(params.id);
	if (id === null) return apiError(400, 'The tab id must be a positive whole number.');
	if (!hasContentType(request, 'application/json')) {
		return apiError(415, 'Send the request as application/json.');
	}
	let body: unknown;
	try {
		body = await request.json();
	} catch {
		return apiError(400, 'The body is not valid JSON.');
	}
	if (typeof body !== 'object' || body === null || Array.isArray(body)) {
		return apiError(400, 'The body must be a JSON object.');
	}
	const { from, note = '', revision, writer, ...rest } = body as Record<string, unknown>;
	const unknown = Object.keys(rest)[0];
	if (unknown !== undefined) return apiError(400, `Unknown field "${unknown}".`);
	if (from !== 'draft' && from !== 'revision') {
		return apiError(400, 'from must be "draft" or "revision".');
	}
	if (typeof note !== 'string') return apiError(400, 'note must be a string.');
	if (note.trim().length > FIELD_MAX_LENGTH) {
		return apiError(400, `note is longer than ${FIELD_MAX_LENGTH} characters.`);
	}
	if (from === 'draft' && revision !== undefined) return apiError(400, 'Unknown field "revision".');
	if (from === 'revision' && writer !== undefined) return apiError(400, 'Unknown field "writer".');
	const checked = writer === undefined ? { writer } : checkWriter(writer);
	if ('error' in checked) return apiError(400, checked.error);
	const library = getLibrary();
	try {
		if (from === 'revision') {
			if (typeof revision !== 'number' || !Number.isSafeInteger(revision) || revision < 1) {
				return apiError(400, 'revision must be a revision number.');
			}
			const restored = await restoreRevision(library, id, revision, note);
			if (!restored) return apiError(404, 'This tab has no revision with that number.');
			return json(restored, { status: 201 });
		}
		const result = await saveDraftAsRevision(library, id, note, checked.writer);
		switch (result.status) {
			case 'no-tab':
				return apiError(404, 'No tab with this id.');
			case 'no-draft':
				return apiError(409, 'This tab has no draft to save.');
			case 'conflict':
				return json(result.conflict, { status: 409 });
			case 'saved':
				return json(result.revision, { status: 201 });
		}
	} catch (error) {
		if (!(error instanceof ScoreRejectedError)) throw error;
		return apiError(422, error.message);
	}
};
