import { json } from '@sveltejs/kit';
import { apiError, archiving, hasContentType, parseId } from '#lib/server/http.js';
import { getLibrary } from '#lib/server/library.js';
import { deleteTab, getTab, updateTab, validatePatch } from '#lib/server/tabs.js';
import type { RequestHandler } from './$types';

const INVALID_ID = 'The tab id must be a positive whole number.';
const NOT_FOUND = 'No tab with this id.';

/** The tab's metadata, current revision and tracks. */
export const GET: RequestHandler = ({ params }) => {
	const id = parseId(params.id);
	if (id === null) return apiError(400, INVALID_ID);
	const tab = getTab(getLibrary(), id);
	return tab ? json(tab) : apiError(404, NOT_FOUND);
};

/** Changes title, artist and/or album: a JSON object with any of those strings. */
export const PATCH: RequestHandler = async ({ params, request }) => {
	const id = parseId(params.id);
	if (id === null) return apiError(400, INVALID_ID);
	if (!hasContentType(request, 'application/json')) {
		return apiError(415, 'Send the changes as application/json.');
	}
	let body: unknown;
	try {
		body = await request.json();
	} catch {
		return apiError(400, 'The body is not valid JSON.');
	}
	const checked = validatePatch(body);
	if ('error' in checked) return apiError(400, checked.error);
	const tab = updateTab(getLibrary(), id, checked.patch);
	return tab ? json(tab) : apiError(404, NOT_FOUND);
};

/**
 * Deletes the tab, its revisions and its audio; the files nothing else uses
 * move to the archive folder. 500 with the reason, deleting nothing, when one
 * cannot be archived.
 */
export const DELETE: RequestHandler = async ({ params }) => {
	const id = parseId(params.id);
	if (id === null) return apiError(400, INVALID_ID);
	const deleted = await archiving(() => deleteTab(getLibrary(), id));
	if (deleted instanceof Response) return deleted;
	return deleted ? new Response(null, { status: 204 }) : apiError(404, NOT_FOUND);
};
