import { json } from '@sveltejs/kit';
import { tooLargeReason } from '#lib/limits.js';
import { checkWriter, saveDraftAsRevision } from '#lib/server/drafts.js';
import { apiError, hasContentType, parseId } from '#lib/server/http.js';
import { getLibrary } from '#lib/server/library.js';
import { addRevision, listRevisions, restoreRevision } from '#lib/server/revisions.js';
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
 * Creates the tab's next revision, which becomes current. A file in the field
 * "file" of multipart/form-data is stored as it is (source "upload"). Else the
 * body is JSON: `{ "from": "draft", "note"?: string, "writer"?: DraftWriter }` saves the
 * draft (source "edit") and drops it, 409 when the tab has no draft or, with a
 * DraftConflict, when it changed since the writer looked; `{ "from": "revision", "revision":
 * number, "note"?: string }` restores that revision as a copy (source
 * "restore"), 404 when there is no such revision. Answers 201 with the
 * revision; 413 or 422 with the reason for a file that cannot be one.
 */
export const POST: RequestHandler = async ({ params, request }) => {
	const id = parseId(params.id);
	if (id === null) return apiError(400, 'The tab id must be a positive whole number.');
	if (hasContentType(request, 'multipart/form-data')) return upload(id, request);
	if (!hasContentType(request, 'application/json')) {
		return apiError(
			415,
			'Send the file as multipart/form-data in a field named "file", or the request as application/json.'
		);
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
		return rejected(error);
	}
};

/** The answer for a file that cannot be stored; any other error goes on. */
function rejected(error: unknown): Response {
	if (!(error instanceof ScoreRejectedError)) throw error;
	return apiError(error.code === 'too-large' ? 413 : 422, error.message);
}

async function upload(id: number, request: Request): Promise<Response> {
	const library = getLibrary();
	const tooLarge = () => apiError(413, tooLargeReason(library.maxFileBytes));
	let files: FormDataEntryValue[];
	try {
		files = (await request.formData()).getAll('file');
	} catch (error) {
		// The Node adapter stops reading a body over BODY_SIZE_LIMIT with a 413.
		if ((error as { status?: unknown }).status === 413) return tooLarge();
		return apiError(400, 'The request body is not valid multipart/form-data.');
	}
	const [file] = files;
	if (files.length !== 1 || !(file instanceof File)) {
		return apiError(400, 'Send exactly one file in a field named "file".');
	}
	if (file.size > library.maxFileBytes) return tooLarge();
	try {
		const bytes = new Uint8Array(await file.arrayBuffer());
		const revision = await addRevision(library, id, bytes, { source: 'upload' });
		return revision ? json(revision, { status: 201 }) : apiError(404, 'No tab with this id.');
	} catch (error) {
		return rejected(error);
	}
}
