import { json } from '@sveltejs/kit';
import { saveDraftAsRevision } from '#lib/server/drafts.js';
import { apiError, hasContentType, parseId } from '#lib/server/http.js';
import { getLibrary } from '#lib/server/library.js';
import { ScoreRejectedError } from '#lib/server/score.js';
import { FIELD_MAX_LENGTH } from '#lib/server/tabs.js';
import type { RequestHandler } from './$types';

/**
 * Creates the tab's next revision. The body is JSON `{ "from": "draft",
 * "note"?: string }`: the draft becomes the new current revision (source
 * "edit") and is dropped. Answers 201 with the revision; 409 when the tab has
 * no draft.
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
	const { from, note = '', ...rest } = body as Record<string, unknown>;
	const unknown = Object.keys(rest)[0];
	if (unknown !== undefined) return apiError(400, `Unknown field "${unknown}".`);
	if (from !== 'draft') return apiError(400, 'from must be "draft".');
	if (typeof note !== 'string') return apiError(400, 'note must be a string.');
	if (note.trim().length > FIELD_MAX_LENGTH) {
		return apiError(400, `note is longer than ${FIELD_MAX_LENGTH} characters.`);
	}
	let result;
	try {
		result = saveDraftAsRevision(getLibrary(), id, note);
	} catch (error) {
		if (!(error instanceof ScoreRejectedError)) throw error;
		return apiError(422, error.message);
	}
	switch (result.status) {
		case 'no-tab':
			return apiError(404, 'No tab with this id.');
		case 'no-draft':
			return apiError(409, 'This tab has no draft to save.');
		case 'saved':
			return json(result.revision, { status: 201 });
	}
};
