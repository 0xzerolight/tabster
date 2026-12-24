import { json } from '@sveltejs/kit';
import { tooLargeReason } from '#lib/limits.js';
import { apiError, hasContentType } from '#lib/server/http.js';
import { getLibrary } from '#lib/server/library.js';
import { checkNewTab } from '#lib/editor/tracks.js';
import { createBlankTab, importFile } from '#lib/server/tabs.js';
import type { UploadResult } from '#lib/types.js';
import type { RequestHandler } from './$types';

const reply = (result: UploadResult, status: number, headers?: HeadersInit) =>
	json(result, { status, headers });

/**
 * Creates a tab. multipart/form-data with a file in the field "file" uploads
 * it: 201 imported (Location: the new tab), 409 duplicate (the existing tab),
 * 413 or 422 rejected with the reason. application/json makes a blank tab
 * (title, artist, track, tempo, timeSignature; see `checkNewTab`): 201 with
 * the tab. 400 and 415 for a malformed request.
 */
export const POST: RequestHandler = async ({ request }) => {
	if (hasContentType(request, 'application/json')) return createBlank(request);
	if (!hasContentType(request, 'multipart/form-data')) {
		return apiError(
			415,
			'Send the file as multipart/form-data in a field named "file", or a new tab as application/json.'
		);
	}
	const library = getLibrary();
	let form: FormData;
	try {
		form = await request.formData();
	} catch (error) {
		// The Node adapter stops reading a body over BODY_SIZE_LIMIT with a 413.
		if ((error as { status?: unknown }).status === 413) {
			return reply({ status: 'rejected', reason: tooLargeReason(library.maxFileBytes) }, 413);
		}
		return apiError(400, 'The request body is not valid multipart/form-data.');
	}
	const files = form.getAll('file');
	const file = files[0];
	if (files.length !== 1 || !(file instanceof File)) {
		return apiError(400, 'Send exactly one file in a field named "file".');
	}
	if (file.size > library.maxFileBytes) {
		return reply({ status: 'rejected', reason: tooLargeReason(library.maxFileBytes) }, 413);
	}

	const bytes = new Uint8Array(await file.arrayBuffer());
	const result = await importFile(library, bytes, file.name);
	switch (result.status) {
		case 'imported': {
			const { id, title, artist } = result.tab;
			return reply({ status: 'imported', id, title, artist }, 201, {
				location: `/api/tabs/${id}`
			});
		}
		case 'duplicate': {
			const { id, title, artist } = result.tab;
			const by = artist ? ` by ${artist}` : '';
			const reason = `Already in the library as “${title}”${by}.`;
			return reply({ status: 'duplicate', id, title, artist, reason }, 409);
		}
		case 'rejected':
			return reply(
				{ status: 'rejected', reason: result.reason },
				result.code === 'too-large' ? 413 : 422
			);
	}
};

async function createBlank(request: Request): Promise<Response> {
	let body: unknown;
	try {
		body = await request.json();
	} catch {
		return apiError(400, 'The body is not valid JSON.');
	}
	const checked = checkNewTab(body);
	if ('error' in checked) return apiError(400, checked.error);
	const tab = await createBlankTab(getLibrary(), checked.spec);
	return json(tab, { status: 201, headers: { location: `/api/tabs/${tab.id}` } });
}
