import { json } from '@sveltejs/kit';
import { apiError, parseId, readJson } from '#lib/server/http.js';
import { getLibrary } from '#lib/server/library.js';
import { moveInPlaylist, removeFromPlaylist } from '#lib/server/playlists.js';
import type { RequestHandler } from './$types';

const INVALID_ID = 'The playlist and tab ids must be positive whole numbers.';
const NOT_IN = 'This tab is not in this playlist.';

/**
 * Moves the tab: `{ position }`, 1-based, clamped to the playlist. 200 with
 * `{ tabIds }` in the new order; 400, 404, 415.
 */
export const PATCH: RequestHandler = async ({ params, request }) => {
	const id = parseId(params.id);
	const tabId = parseId(params.tabId);
	if (id === null || tabId === null) return apiError(400, INVALID_ID);
	const read = await readJson(request);
	if (read instanceof Response) return read;
	const position =
		typeof read.body === 'object' && read.body !== null
			? (read.body as Record<string, unknown>).position
			: undefined;
	if (typeof position !== 'number' || !Number.isSafeInteger(position)) {
		return apiError(400, 'Send { "position": <1-based whole number> }.');
	}
	const tabIds = moveInPlaylist(getLibrary(), id, tabId, position);
	return tabIds ? json({ tabIds }) : apiError(404, NOT_IN);
};

/** Takes the tab out of the playlist (not out of the library). 204, 400, 404. */
export const DELETE: RequestHandler = ({ params }) => {
	const id = parseId(params.id);
	const tabId = parseId(params.tabId);
	if (id === null || tabId === null) return apiError(400, INVALID_ID);
	return removeFromPlaylist(getLibrary(), id, tabId)
		? new Response(null, { status: 204 })
		: apiError(404, NOT_IN);
};
