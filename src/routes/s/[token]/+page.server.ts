import { error } from '@sveltejs/kit';
import { listAudio } from '#lib/server/audio.js';
import { getLibrary } from '#lib/server/library.js';
import { getTabState } from '#lib/server/player-state.js';
import { FORMATS } from '#lib/server/score.js';
import { sharedTab } from '#lib/server/shares.js';
import type { PageServerLoad } from './$types';

// A shared tab's read-only player. Everything it needs is under /s/<token>
// (this page, its data, the file and the attached audio files) plus static
// assets (and YouTube for a video source), so the owner can expose just that
// prefix. An unknown or revoked token is a plain 404.
export const load: PageServerLoad = ({ params }) => {
	const library = getLibrary();
	const tab = sharedTab(library, params.token);
	if (!tab) error(404, 'Not found');
	return {
		tab,
		audio: listAudio(library, tab.id),
		// What the owner told each track to sound like: part of how the tab plays.
		sounds: getTabState(library, tab.id)?.sounds,
		token: params.token,
		extension: FORMATS[tab.revision.format].extension
	};
};
