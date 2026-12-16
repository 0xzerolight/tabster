import { error } from '@sveltejs/kit';
import { artistTabs } from '#lib/server/artists.js';
import { getLibrary } from '#lib/server/library.js';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = ({ params, depends }) => {
	// Favourite and learned marks invalidate this.
	depends('app:artist');
	const items = artistTabs(getLibrary(), params.name);
	if (!items.length) error(404, 'No tabs by this artist.');
	// The spelling the tabs use, whatever case the URL had.
	return { name: items[0].artist, items };
};
