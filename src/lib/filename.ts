// Download names, shared by the server (Content-Disposition) and the player's
// exports.

/** A download name: "Artist - Title.gp5" without characters file systems refuse. */
export function downloadName(title: string, artist: string, extension: string): string {
	const name = (artist ? `${artist} - ${title}` : title)
		// eslint-disable-next-line no-control-regex
		.replace(/[\u0000-\u001f\u007f/\\:*?"<>|]+/g, ' ')
		.replace(/\s+/g, ' ')
		.trim()
		.slice(0, 200);
	return `${name || 'tab'}.${extension}`;
}
