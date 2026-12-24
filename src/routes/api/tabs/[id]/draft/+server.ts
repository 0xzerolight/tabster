import { json } from '@sveltejs/kit';
import { apiError, hasContentType, parseId } from '#lib/server/http.js';
import { deleteDraft, readDraft, saveDraft } from '#lib/server/drafts.js';
import { getLibrary } from '#lib/server/library.js';
import { FORMATS, ScoreRejectedError } from '#lib/server/score.js';
import { tooLargeReason } from '#lib/limits.js';
import type { RequestHandler } from './$types';

const INVALID_ID = 'The tab id must be a positive whole number.';
const NOT_FOUND = 'No tab with this id.';
const NO_DRAFT = 'This tab has no draft.';
const GP = FORMATS.gp.contentType;

const tabExists = (id: number) =>
	getLibrary().db.prepare('SELECT 1 FROM tabs WHERE id = ?').get(id) !== undefined;

/** The draft's Guitar Pro 7 file; 404 when the tab has no draft. */
export const GET: RequestHandler = ({ params }) => {
	const id = parseId(params.id);
	if (id === null) return apiError(400, INVALID_ID);
	const bytes = readDraft(getLibrary(), id);
	if (!bytes) return apiError(404, tabExists(id) ? NO_DRAFT : NOT_FOUND);
	return new Response(new Uint8Array(bytes), {
		headers: {
			'content-type': GP,
			'content-length': String(bytes.length),
			'cache-control': 'no-store',
			'x-content-type-options': 'nosniff'
		}
	});
};

/**
 * Saves the draft: the body is the Guitar Pro 7 file (application/x-guitar-pro
 * or application/octet-stream). Answers the draft's details; 413 or 422 with
 * the reason for a file that cannot be a draft.
 */
export const PUT: RequestHandler = async ({ params, request }) => {
	const id = parseId(params.id);
	if (id === null) return apiError(400, INVALID_ID);
	if (!hasContentType(request, GP) && !hasContentType(request, 'application/octet-stream')) {
		return apiError(415, `Send the draft as ${GP}.`);
	}
	const library = getLibrary();
	let bytes: Uint8Array;
	try {
		bytes = new Uint8Array(await request.arrayBuffer());
	} catch (error) {
		// The Node adapter stops reading a body over BODY_SIZE_LIMIT with a 413.
		if ((error as { status?: unknown }).status === 413) {
			return apiError(413, tooLargeReason(library.maxFileBytes));
		}
		return apiError(400, 'The request body could not be read.');
	}
	try {
		const draft = await saveDraft(library, id, bytes);
		return draft ? json(draft) : apiError(404, NOT_FOUND);
	} catch (error) {
		if (!(error instanceof ScoreRejectedError)) throw error;
		return apiError(error.code === 'too-large' ? 413 : 422, error.message);
	}
};

/** Discards the draft. */
export const DELETE: RequestHandler = ({ params }) => {
	const id = parseId(params.id);
	if (id === null) return apiError(400, INVALID_ID);
	if (deleteDraft(getLibrary(), id)) return new Response(null, { status: 204 });
	return apiError(404, tabExists(id) ? NO_DRAFT : NOT_FOUND);
};
