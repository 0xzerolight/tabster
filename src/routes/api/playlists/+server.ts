import { json } from '@sveltejs/kit';
import { apiError, parseId, readJson } from '#lib/server/http.js';
import { getLibrary } from '#lib/server/library.js';
import { createPlaylist, listPlaylists, validatePlaylistName } from '#lib/server/playlists.js';
import type { RequestHandler } from './$types';

/**
 * Every playlist by name, with its tab count. `?tab=<id>` adds `hasTab`:
 * whether that tab is in each one (400 for a malformed id).
 */
export const GET: RequestHandler = ({ url }) => {
	const tab = url.searchParams.get('tab');
	if (tab === null) return json(listPlaylists(getLibrary()));
	const tabId = parseId(tab);
	if (tabId === null) return apiError(400, 'tab must be a tab id.');
	return json(listPlaylists(getLibrary(), tabId));
};

/** Creates a playlist: `{ name }`. 201 with the playlist; 400, 415. */
export const POST: RequestHandler = async ({ request }) => {
	const read = await readJson(request);
	if (read instanceof Response) return read;
	const checked = validatePlaylistName(read.body);
	if ('error' in checked) return apiError(400, checked.error);
	const playlist = createPlaylist(getLibrary(), checked.name);
	return json(playlist, { status: 201, headers: { location: `/api/playlists/${playlist.id}` } });
};
