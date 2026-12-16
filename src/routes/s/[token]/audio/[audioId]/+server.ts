import { error } from '@sveltejs/kit';
import { audioFile } from '#lib/server/audio.js';
import { mediaResponse, parseId } from '#lib/server/http.js';
import { getLibrary } from '#lib/server/library.js';
import { sharedTab } from '#lib/server/shares.js';
import type { RequestHandler } from './$types';

/** An audio file of the shared tab, for its read-only player; 404 once the link is revoked. */
export const GET: RequestHandler = ({ params, request }) => {
	const library = getLibrary();
	const tab = sharedTab(library, params.token);
	const audioId = parseId(params.audioId);
	const file = tab && audioId !== null ? audioFile(library, tab.id, audioId) : null;
	if (!file) error(404, 'Not found');
	return mediaResponse(file, request);
};
