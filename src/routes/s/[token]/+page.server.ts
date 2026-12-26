import { error } from '@sveltejs/kit';
import { getLibrary } from '#lib/server/library.js';
import { FORMATS } from '#lib/server/score.js';
import { sharedAudio, sharedTab } from '#lib/server/shares.js';
import type { PageServerLoad } from './$types';

// A shared tab's read-only player. Everything it needs is under /s/<token>
// (this page, its data, the file and the attached audio files) plus static
// assets (and YouTube for a video source), so the owner can expose just that
// prefix. An unknown or revoked token is a plain 404.
export const load: PageServerLoad = ({ params }) => {
	const library = getLibrary();
	const tab = sharedTab(library, params.token);
	if (!tab) error(404, 'This link does not work: it was mistyped or is no longer shared.');
	return {
		tab,
		audio: sharedAudio(library, tab.id),
		token: params.token,
		extension: FORMATS[tab.revision.format].extension
	};
};
