// Links built in more than one place.

import { resolve } from '$app/paths';

/** An artist's page. The name is encoded, so one with a slash ("AC/DC") stays one segment. */
export function artistHref(name: string) {
	return resolve('/artists/[name]', { name: encodeURIComponent(name) });
}
