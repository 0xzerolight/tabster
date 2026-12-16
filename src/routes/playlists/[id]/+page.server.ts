import { error } from '@sveltejs/kit';
import { parseId } from '#lib/server/http.js';
import { getLibrary } from '#lib/server/library.js';
import { getPlaylist, playlistItems } from '#lib/server/playlists.js';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = ({ params, depends }) => {
	// Reordering, removing and marks invalidate this.
	depends('app:playlist');
	const id = parseId(params.id);
	const library = getLibrary();
	const playlist = id === null ? null : getPlaylist(library, id);
	if (!playlist) error(404, 'No playlist with this id.');
	return { playlist, items: playlistItems(library, playlist.id) };
};
