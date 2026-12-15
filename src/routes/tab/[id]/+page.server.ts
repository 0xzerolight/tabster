import { error } from '@sveltejs/kit';
import { parseId } from '#lib/server/http.js';
import { getDraft } from '#lib/server/drafts.js';
import { getLibrary } from '#lib/server/library.js';
import { getPlayerPreferences, getTabState } from '#lib/server/player-state.js';
import { FORMATS } from '#lib/server/score.js';
import { getTab } from '#lib/server/tabs.js';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = ({ params }) => {
	const id = parseId(params.id);
	const library = getLibrary();
	const tab = id === null ? null : getTab(library, id);
	if (!tab) error(404, 'No tab with this id.');
	return {
		tab,
		state: getTabState(library, tab.id)!,
		preferences: getPlayerPreferences(library),
		/** The editor's unsaved draft, if the tab has one. */
		draft: getDraft(library, tab.id),
		/** The original file's extension, for its download. */
		extension: FORMATS[tab.revision.format].extension
	};
};
