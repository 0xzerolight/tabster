import { apiError, contentDisposition, etagMatches, parseId } from '#lib/server/http.js';
import { getLibrary } from '#lib/server/library.js';
import { getCurrentFile } from '#lib/server/tabs.js';
import type { RequestHandler } from './$types';

/**
 * The current revision's file, as the player loads it. The content hash is the
 * ETag, so a browser revalidates cheaply and picks up a new revision at once.
 */
export const GET: RequestHandler = ({ params, request }) => {
	const id = parseId(params.id);
	if (id === null) return apiError(400, 'The tab id must be a positive whole number.');
	const file = getCurrentFile(getLibrary(), id);
	if (!file) return apiError(404, 'No tab with this id.');

	const etag = `"${file.revision.hash}"`;
	const headers = { etag, 'cache-control': 'no-cache' };
	if (etagMatches(request.headers.get('if-none-match'), etag)) {
		return new Response(null, { status: 304, headers });
	}
	return new Response(file.bytes, {
		headers: {
			...headers,
			'content-type': file.contentType,
			'content-length': String(file.bytes.length),
			'content-disposition': contentDisposition(file.filename),
			'x-content-type-options': 'nosniff'
		}
	});
};
