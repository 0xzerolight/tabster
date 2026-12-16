import { apiError, fileResponse, parseId } from '#lib/server/http.js';
import { getLibrary } from '#lib/server/library.js';
import { getCurrentFile } from '#lib/server/tabs.js';
import type { RequestHandler } from './$types';

/** The current revision's file, as the player loads it (ETag = content hash). */
export const GET: RequestHandler = ({ params, request }) => {
	const id = parseId(params.id);
	if (id === null) return apiError(400, 'The tab id must be a positive whole number.');
	const file = getCurrentFile(getLibrary(), id);
	if (!file) return apiError(404, 'No tab with this id.');
	return fileResponse({ ...file, hash: file.revision.hash }, request);
};
