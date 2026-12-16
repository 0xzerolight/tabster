import { apiError, fileResponse, parseId } from '#lib/server/http.js';
import { getLibrary } from '#lib/server/library.js';
import { getRevisionFile } from '#lib/server/tabs.js';
import type { RequestHandler } from './$types';

/** One revision's file, as stored; named "Artist - Title (revision N).ext". */
export const GET: RequestHandler = ({ params, request }) => {
	const id = parseId(params.id);
	const number = parseId(params.number);
	if (id === null || number === null) {
		return apiError(400, 'The tab id and revision number must be positive whole numbers.');
	}
	const file = getRevisionFile(getLibrary(), id, number);
	if (!file) return apiError(404, 'This tab has no revision with that number.');
	return fileResponse({ ...file, hash: file.revision.hash }, request);
};
