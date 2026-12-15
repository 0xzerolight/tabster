import { error } from '@sveltejs/kit';
import { parseId } from '#lib/server/http.js';
import { getLibrary } from '#lib/server/library.js';
import { FORMATS } from '#lib/server/score.js';
import { getTab } from '#lib/server/tabs.js';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = ({ params }) => {
	const id = parseId(params.id);
	const tab = id === null ? null : getTab(getLibrary(), id);
	if (!tab) error(404, 'No tab with this id.');
	return { tab, format: FORMATS[tab.revision.format].label };
};
