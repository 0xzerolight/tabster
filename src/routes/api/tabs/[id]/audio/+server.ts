import { json } from '@sveltejs/kit';
import { tooLargeReason } from '#lib/limits.js';
import { attachAudioFile, attachYouTube, listAudio, type AttachResult } from '#lib/server/audio.js';
import { apiError, hasContentType, parseId } from '#lib/server/http.js';
import { getLibrary } from '#lib/server/library.js';
import type { RequestHandler } from './$types';

const INVALID_ID = 'The tab id must be a positive whole number.';
const NOT_FOUND = 'No tab with this id.';

/** The tab's audio sources, in the order they were attached. */
export const GET: RequestHandler = ({ params }) => {
	const id = parseId(params.id);
	if (id === null) return apiError(400, INVALID_ID);
	const library = getLibrary();
	if (!library.db.prepare('SELECT 1 FROM tabs WHERE id = ?').get(id)) {
		return apiError(404, NOT_FOUND);
	}
	return json(listAudio(library, id));
};

/**
 * Attaches audio: multipart/form-data with the file in "file" (and an
 * optional "label"), or JSON `{ youtube: <link>, label? }`. 201 with the new
 * source; 413 or 422 with the reason when the file or link is refused.
 */
export const POST: RequestHandler = async ({ params, request }) => {
	const id = parseId(params.id);
	if (id === null) return apiError(400, INVALID_ID);
	const library = getLibrary();
	if (hasContentType(request, 'application/json')) {
		let body: unknown;
		try {
			body = await request.json();
		} catch {
			return apiError(400, 'The body is not valid JSON.');
		}
		const { youtube, label } = (typeof body === 'object' && body !== null ? body : {}) as Record<
			string,
			unknown
		>;
		if (typeof youtube !== 'string' || (label !== undefined && typeof label !== 'string')) {
			return apiError(400, 'Send { "youtube": "<link>", "label": "<optional label>" }.');
		}
		return reply(attachYouTube(library, id, youtube, label));
	}
	if (!hasContentType(request, 'multipart/form-data')) {
		return apiError(
			415,
			'Send the audio file as multipart/form-data in a field named "file", or a YouTube link as application/json.'
		);
	}
	let form: FormData;
	try {
		form = await request.formData();
	} catch (error) {
		// The Node adapter stops reading a body over BODY_SIZE_LIMIT with a 413.
		if ((error as { status?: unknown }).status === 413) {
			return apiError(413, tooLargeReason(library.maxFileBytes));
		}
		return apiError(400, 'The request body is not valid multipart/form-data.');
	}
	const files = form.getAll('file');
	const file = files[0];
	const label = form.get('label');
	if (
		files.length !== 1 ||
		!(file instanceof File) ||
		(label !== null && typeof label !== 'string')
	) {
		return apiError(400, 'Send exactly one file in a field named "file" (and a text "label").');
	}
	if (file.size > library.maxFileBytes) return apiError(413, tooLargeReason(library.maxFileBytes));
	const bytes = new Uint8Array(await file.arrayBuffer());
	return reply(attachAudioFile(library, id, bytes, { label: label ?? '', filename: file.name }));
};

function reply(result: AttachResult): Response {
	switch (result.status) {
		case 'attached':
			return json(result.audio, { status: 201 });
		case 'not-found':
			return apiError(404, NOT_FOUND);
		case 'rejected':
			return apiError(result.code === 'too-large' ? 413 : 422, result.reason);
	}
}
