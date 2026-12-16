import { json } from '@sveltejs/kit';
import { apiError, parseId } from '#lib/server/http.js';
import { getLibrary } from '#lib/server/library.js';
import { createShare, getShare, revokeShare } from '#lib/server/shares.js';
import type { RequestHandler } from './$types';

const INVALID_ID = 'The tab id must be a positive whole number.';
const NO_SHARE = 'This tab has no share link.';

/** The tab's live share link `{ token, createdAt }`; 404 when it has none. */
export const GET: RequestHandler = ({ params }) => {
	const id = parseId(params.id);
	if (id === null) return apiError(400, INVALID_ID);
	const share = getShare(getLibrary(), id);
	return share ? json(share) : apiError(404, NO_SHARE);
};

/** Makes a share link: 201 with it, or 200 with the one the tab has; 404 for an unknown tab. */
export const POST: RequestHandler = ({ params }) => {
	const id = parseId(params.id);
	if (id === null) return apiError(400, INVALID_ID);
	const result = createShare(getLibrary(), id);
	if (!result) return apiError(404, 'No tab with this id.');
	return json(result.share, { status: result.created ? 201 : 200 });
};

/** Revokes the link: 204; 404 when there was none. */
export const DELETE: RequestHandler = ({ params }) => {
	const id = parseId(params.id);
	if (id === null) return apiError(400, INVALID_ID);
	return revokeShare(getLibrary(), id)
		? new Response(null, { status: 204 })
		: apiError(404, NO_SHARE);
};
