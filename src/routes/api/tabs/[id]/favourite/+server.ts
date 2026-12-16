import { markHandlers } from '#lib/server/marks.js';

/** PUT marks the tab as a favourite, DELETE unmarks it: 204, 400, 404. */
export const { PUT, DELETE } = markHandlers('favourite');
