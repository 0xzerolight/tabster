import { audioFile } from '#lib/server/audio.js';
import { apiError, mediaResponse, parseId } from '#lib/server/http.js';
import { getLibrary } from '#lib/server/library.js';
import type { RequestHandler } from './$types';

/** An attached audio file, with Range support so the player can seek (ETag = content hash). */
export const GET: RequestHandler = ({ params, request }) => {
	const tabId = parseId(params.id);
	const audioId = parseId(params.audioId);
	if (tabId === null || audioId === null) {
		return apiError(400, 'The tab and audio ids must be positive whole numbers.');
	}
	const file = audioFile(getLibrary(), tabId, audioId);
	return file
		? mediaResponse(file, request)
		: apiError(404, 'This tab has no audio file with this id.');
};
