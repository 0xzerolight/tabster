import { json } from '@sveltejs/kit';
import { apiError, idField, parseId, readJson } from '#lib/server/http.js';
import { getLibrary } from '#lib/server/library.js';
import { addToPlaylist, getPlaylist } from '#lib/server/playlists.js';
import type { RequestHandler } from './$types';

/**
 * Adds a tab at the end: `{ tabId }`. 201 with the playlist when added, 200
 * when it was already there; 400, 404 (playlist or tab), 415.
 */
export const POST: RequestHandler = async ({ params, request }) => {
	const id = parseId(params.id);
	if (id === null) return apiError(400, 'The playlist id must be a positive whole number.');
	const read = await readJson(request);
	if (read instanceof Response) return read;
	const tabId = idField(read.body, 'tabId');
	if (tabId === null) return apiError(400, 'Send { "tabId": <a tab id> }.');
	const library = getLibrary();
	switch (addToPlaylist(library, id, tabId)) {
		case 'no-playlist':
			return apiError(404, 'No playlist with this id.');
		case 'no-tab':
			return apiError(404, 'No tab with this id.');
		case 'added':
			return json(getPlaylist(library, id), { status: 201 });
		case 'present':
			return json(getPlaylist(library, id));
	}
};
