// The text of a file, shared by the server and the player: UTF-8, or UTF-16
// where the file's byte order mark says so (Windows Notepad's "Unicode").

/** `fatal` throws on bytes that are not text in that encoding, instead of replacing them. */
export function decodeText(bytes: Uint8Array, fatal = false): string {
	const mark = bytes[0] * 256 + bytes[1];
	const encoding = mark === 0xfffe ? 'utf-16le' : mark === 0xfeff ? 'utf-16be' : 'utf-8';
	return new TextDecoder(encoding, { fatal }).decode(bytes);
}
