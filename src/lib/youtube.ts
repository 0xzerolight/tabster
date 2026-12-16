// YouTube links: the video id in the link shapes people paste. Shared by the
// server (attaching a video) and the browser.

const VIDEO_ID = /^[A-Za-z0-9_-]{11}$/;

const HOSTS = new Set([
	'youtube.com',
	'www.youtube.com',
	'm.youtube.com',
	'music.youtube.com',
	'youtube-nocookie.com',
	'www.youtube-nocookie.com'
]);

/** Paths whose next segment is the id: /embed/ID, /shorts/ID, /live/ID, /v/ID. */
const ID_PATHS = new Set(['embed', 'shorts', 'live', 'v']);

/**
 * The 11-character video id of a YouTube link, or of a bare id: watch?v=ID,
 * youtu.be/ID, /embed/ID, /shorts/ID, /live/ID and /v/ID, on youtube.com and
 * its www, m, music and nocookie hosts, with or without the scheme. Null for
 * anything else.
 */
export function youtubeVideoId(text: string): string | null {
	const trimmed = text.trim();
	if (VIDEO_ID.test(trimmed)) return trimmed;
	let url: URL;
	try {
		url = new URL(/^[a-z][a-z\d+.-]*:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`);
	} catch {
		return null;
	}
	if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
	const host = url.hostname.toLowerCase();
	const segments = url.pathname.split('/').filter(Boolean);
	let id: string | null | undefined = null;
	if (host === 'youtu.be' || host === 'www.youtu.be') id = segments[0];
	else if (HOSTS.has(host)) {
		if (segments[0] === 'watch') id = url.searchParams.get('v');
		else if (ID_PATHS.has(segments[0])) id = segments[1];
	}
	return id && VIDEO_ID.test(id) ? id : null;
}

/** The video's page on YouTube. */
export const youtubeWatchUrl = (id: string) => `https://www.youtube.com/watch?v=${id}`;
