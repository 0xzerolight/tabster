import { json } from '@sveltejs/kit';
import { apiError, hasContentType, parseId } from '#lib/server/http.js';
import { checkWriter, deleteDraft, getDraft, readDraft, saveDraft } from '#lib/server/drafts.js';
import { getLibrary } from '#lib/server/library.js';
import { FORMATS, ScoreRejectedError } from '#lib/server/score.js';
import { tooLargeReason } from '#lib/limits.js';
import { DRAFT_HEADER, DRAFT_WRITER_HEADER, type DraftWriter } from '#lib/types.js';
import type { RequestHandler } from './$types';

const INVALID_ID = 'The tab id must be a positive whole number.';
const NOT_FOUND = 'No tab with this id.';
const NO_DRAFT = 'This tab has no draft.';
const GP = FORMATS.gp.contentType;

const tabExists = (id: number) =>
	getLibrary().db.prepare('SELECT 1 FROM tabs WHERE id = ?').get(id) !== undefined;

/** Who asks, from the request's header: undefined without one, or the error answer to send. */
function writerOf(request: Request): DraftWriter | undefined | Response {
	const header = request.headers.get(DRAFT_WRITER_HEADER);
	if (header === null) return undefined;
	let value: unknown;
	try {
		value = JSON.parse(header);
	} catch {
		return apiError(400, `The header ${DRAFT_WRITER_HEADER} is not valid JSON.`);
	}
	const checked = checkWriter(value);
	return 'error' in checked ? apiError(400, checked.error) : checked.writer;
}

/** The draft's Guitar Pro 7 file, its details in the header "x-draft"; 404 when the tab has no draft. */
export const GET: RequestHandler = ({ params }) => {
	const id = parseId(params.id);
	if (id === null) return apiError(400, INVALID_ID);
	const bytes = readDraft(getLibrary(), id);
	if (!bytes) return apiError(404, tabExists(id) ? NO_DRAFT : NOT_FOUND);
	return new Response(new Uint8Array(bytes), {
		headers: {
			'content-type': GP,
			[DRAFT_HEADER]: JSON.stringify(getDraft(getLibrary(), id)),
			'content-length': String(bytes.length),
			'cache-control': 'no-store',
			'x-content-type-options': 'nosniff'
		}
	});
};

/**
 * Saves the draft: the body is the Guitar Pro 7 file (application/x-guitar-pro
 * or application/octet-stream), the header "x-draft-writer" who saves it (a
 * DraftWriter; without one any draft is replaced). Answers the draft's
 * details; 409 with a DraftConflict when the tab changed since the writer
 * looked; 413 or 422 with the reason for a file that cannot be a draft.
 */
export const PUT: RequestHandler = async ({ params, request }) => {
	const id = parseId(params.id);
	if (id === null) return apiError(400, INVALID_ID);
	if (!hasContentType(request, GP) && !hasContentType(request, 'application/octet-stream')) {
		return apiError(415, `Send the draft as ${GP}.`);
	}
	const writer = writerOf(request);
	if (writer instanceof Response) return writer;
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
		const result = await saveDraft(library, id, bytes, writer);
		switch (result.status) {
			case 'no-tab':
				return apiError(404, NOT_FOUND);
			case 'conflict':
				return json(result.conflict, { status: 409 });
			case 'saved':
				return json(result.draft);
		}
	} catch (error) {
		if (!(error instanceof ScoreRejectedError)) throw error;
		return apiError(error.code === 'too-large' ? 413 : 422, error.message);
	}
};

/** Discards the draft; 409 with a DraftConflict when it is one the writer (see PUT) has not seen. */
export const DELETE: RequestHandler = ({ params, request }) => {
	const id = parseId(params.id);
	if (id === null) return apiError(400, INVALID_ID);
	const writer = writerOf(request);
	if (writer instanceof Response) return writer;
	const result = deleteDraft(getLibrary(), id, writer);
	if (result.status === 'deleted') return new Response(null, { status: 204 });
	if (result.status === 'conflict') return json(result.conflict, { status: 409 });
	return apiError(404, tabExists(id) ? NO_DRAFT : NOT_FOUND);
};
