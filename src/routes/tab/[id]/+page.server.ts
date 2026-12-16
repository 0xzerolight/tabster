import { error } from '@sveltejs/kit';
import { listAudio } from '#lib/server/audio.js';
import { parseId } from '#lib/server/http.js';
import { getDraft } from '#lib/server/drafts.js';
import { getLibrary } from '#lib/server/library.js';
import { getPlayerPreferences, getTabState } from '#lib/server/player-state.js';
import { playlistPosition } from '#lib/server/playlists.js';
import { getShare } from '#lib/server/shares.js';
import { FORMATS } from '#lib/server/score.js';
import { getTab } from '#lib/server/tabs.js';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = ({ params, url, depends }) => {
	// Making or revoking a share link, and attaching, renaming or removing audio, invalidate this.
	depends('app:share', 'app:audio');
	const id = parseId(params.id);
	const library = getLibrary();
	const tab = id === null ? null : getTab(library, id);
	if (!tab) error(404, 'No tab with this id.');
	const playlistId = parseId(url.searchParams.get('playlist') ?? undefined);
	return {
		tab,
		state: getTabState(library, tab.id)!,
		preferences: getPlayerPreferences(library),
		/** The editor's unsaved draft, if the tab has one. */
		draft: getDraft(library, tab.id),
		/** The original file's extension, for its download. */
		extension: FORMATS[tab.revision.format].extension,
		/** Audio attached to the tab, to play it against. */
		audio: listAudio(library, tab.id),
		/** The tab's live share link, if any. */
		share: getShare(library, tab.id),
		/** Opened from a playlist (`?playlist=<id>`): where the tab is in it. */
		playlist: playlistId === null ? null : playlistPosition(library, playlistId, tab.id)
	};
};
