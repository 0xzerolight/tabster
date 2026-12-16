import { markHandlers } from '#lib/server/marks.js';

/** PUT marks the tab as learned, DELETE unmarks it: 204, 400, 404. */
export const { PUT, DELETE } = markHandlers('learned');
