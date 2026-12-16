import { error } from '@sveltejs/kit';
import { getLibrary } from '#lib/server/library.js';
import { FORMATS } from '#lib/server/score.js';
import { sharedTab } from '#lib/server/shares.js';
import type { PageServerLoad } from './$types';

// A shared tab's read-only player. Everything it needs is under /s/<token>
// (this page, its data and the file) plus static assets, so the owner can
// expose just that prefix. An unknown or revoked token is a plain 404.
export const load: PageServerLoad = ({ params }) => {
	const tab = sharedTab(getLibrary(), params.token);
	if (!tab) error(404, 'Not found');
	return {
		tab,
		token: params.token,
		extension: FORMATS[tab.revision.format].extension
	};
};
