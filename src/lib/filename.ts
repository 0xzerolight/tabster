// File names: downloads, shared by the server (Content-Disposition) and the
// player's exports, and the server's archive folder.

/** Text made safe for a file name: no characters file systems refuse, at most 200 long; '' when nothing is left. */
export function safeName(text: string): string {
	return (
		text
			// eslint-disable-next-line no-control-regex
			.replace(/[\u0000-\u001f\u007f/\\:*?"<>|]+/g, ' ')
			.replace(/\s+/g, ' ')
			.trim()
			.slice(0, 200)
	);
}

/** A download name: "Artist - Title.gp5" without characters file systems refuse. */
export function downloadName(title: string, artist: string, extension: string): string {
	return `${safeName(artist ? `${artist} - ${title}` : title) || 'tab'}.${extension}`;
}
