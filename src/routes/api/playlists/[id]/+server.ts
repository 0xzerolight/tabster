import { json } from '@sveltejs/kit';
import { apiError, parseId, readJson } from '#lib/server/http.js';
import { getLibrary } from '#lib/server/library.js';
import {
	deletePlaylist,
	getPlaylist,
	playlistItems,
	renamePlaylist,
	validatePlaylistName
} from '#lib/server/playlists.js';
import type { PlaylistDetail } from '#lib/types.js';
import type { RequestHandler } from './$types';

const INVALID_ID = 'The playlist id must be a positive whole number.';
const NOT_FOUND = 'No playlist with this id.';

/** The playlist and its tabs in order. */
export const GET: RequestHandler = ({ params }) => {
	const id = parseId(params.id);
	if (id === null) return apiError(400, INVALID_ID);
	const library = getLibrary();
	const playlist = getPlaylist(library, id);
	if (!playlist) return apiError(404, NOT_FOUND);
	return json({ ...playlist, items: playlistItems(library, id) } satisfies PlaylistDetail);
};

/** Renames it: `{ name }`. 200 with the playlist; 400, 404, 415. */
export const PATCH: RequestHandler = async ({ params, request }) => {
	const id = parseId(params.id);
	if (id === null) return apiError(400, INVALID_ID);
	const read = await readJson(request);
	if (read instanceof Response) return read;
	const checked = validatePlaylistName(read.body);
	if ('error' in checked) return apiError(400, checked.error);
	const playlist = renamePlaylist(getLibrary(), id, checked.name);
	return playlist ? json(playlist) : apiError(404, NOT_FOUND);
};

/** Deletes the playlist; its tabs stay in the library. 204, 400, 404. */
export const DELETE: RequestHandler = ({ params }) => {
	const id = parseId(params.id);
	if (id === null) return apiError(400, INVALID_ID);
	return deletePlaylist(getLibrary(), id)
		? new Response(null, { status: 204 })
		: apiError(404, NOT_FOUND);
};
