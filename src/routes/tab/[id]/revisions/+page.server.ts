import { error } from '@sveltejs/kit';
import { getDraft } from '#lib/server/drafts.js';
import { parseId } from '#lib/server/http.js';
import { getLibrary } from '#lib/server/library.js';
import { getPlayerPreferences } from '#lib/server/player-state.js';
import { listRevisions } from '#lib/server/revisions.js';
import { getTab } from '#lib/server/tabs.js';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = ({ params }) => {
	const id = parseId(params.id);
	const library = getLibrary();
	const tab = id === null ? null : getTab(library, id);
	if (!tab) error(404, 'No tab with this id.');
	return {
		tab,
		/** Newest first. */
		revisions: listRevisions(library, tab.id),
		hasDraft: getDraft(library, tab.id) !== null,
		/** The player's paper, which the compared notation is drawn on too. */
		paper: getPlayerPreferences(library).paper
	};
};
