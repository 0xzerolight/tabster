import { json } from '@sveltejs/kit';
import { tooLargeReason } from '#lib/limits.js';
import { apiError, hasContentType } from '#lib/server/http.js';
import { getLibrary } from '#lib/server/library.js';
import { importFile } from '#lib/server/tabs.js';
import type { UploadResult } from '#lib/types.js';
import type { RequestHandler } from './$types';

const reply = (result: UploadResult, status: number, headers?: HeadersInit) =>
	json(result, { status, headers });

/**
 * Uploads one tab file: multipart/form-data with the file in the field "file".
 * 201 imported (Location: the new tab), 409 duplicate (the existing tab),
 * 413 or 422 rejected with the reason; 400 and 415 for a malformed request.
 */
export const POST: RequestHandler = async ({ request }) => {
	if (!hasContentType(request, 'multipart/form-data')) {
		return apiError(415, 'Send the file as multipart/form-data in a field named "file".');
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

	const result = importFile(library, new Uint8Array(await file.arrayBuffer()), file.name);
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
