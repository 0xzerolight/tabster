// Writes files on disk as one .tar archive (POSIX ustar), a chunk at a time:
// only what is being sent is in memory.

import { createReadStream } from 'node:fs';

export interface TarEntry {
	/** The name in the archive, folders with "/". */
	name: string;
	/** The file on disk. */
	path: string;
	/** Its size in bytes. */
	size: number;
	modified: Date;
}

const BLOCK = 512;
/** The largest size eleven octal digits hold: 8 GB less a byte. */
const MAX_SIZE = 8 ** 11 - 1;

/** The bytes that fill a file up to a whole number of blocks. */
const padding = (size: number) => (BLOCK - (size % BLOCK)) % BLOCK;

/** A name as ustar holds it: at most 100 bytes, folders before that in a prefix of at most 155. */
function splitName(name: string): { name: string; prefix: string } {
	const fits = (text: string, max: number) => Buffer.byteLength(text) <= max;
	if (fits(name, 100)) return { name, prefix: '' };
	for (let at = name.indexOf('/'); at !== -1; at = name.indexOf('/', at + 1)) {
		const parts = { prefix: name.slice(0, at), name: name.slice(at + 1) };
		if (parts.name && fits(parts.name, 100) && fits(parts.prefix, 155)) return parts;
	}
	throw new Error(`The name is too long for a .tar file: ${name}`);
}

function header(entry: TarEntry): Buffer {
	const { name, prefix } = splitName(entry.name);
	if (entry.size > MAX_SIZE) {
		throw new Error(`${entry.name} is over 8 GB, too large for a .tar file.`);
	}
	const block = Buffer.alloc(BLOCK);
	const octal = (value: number, at: number, digits: number) =>
		block.write(value.toString(8).padStart(digits, '0'), at, 'latin1');
	block.write(name, 0);
	octal(0o644, 100, 7);
	octal(0, 108, 7); // owner
	octal(0, 116, 7); // group
	octal(entry.size, 124, 11);
	octal(Math.floor(entry.modified.getTime() / 1000), 136, 11);
	block.write('0', 156, 'latin1'); // a regular file
	block.write('ustar\0' + '00', 257, 'latin1');
	block.write(prefix, 345);
	// The checksum counts its own field as spaces.
	block.fill(' ', 148, 156);
	octal(
		block.reduce((sum, byte) => sum + byte, 0),
		148,
		6
	);
	block[154] = 0;
	return block;
}

/** The archive's size in bytes. Throws when an entry does not fit the format. */
export function tarSize(entries: TarEntry[]): number {
	return entries.reduce(
		(total, entry) => total + header(entry).length + entry.size + padding(entry.size),
		2 * BLOCK
	);
}

/** The archive, in chunks. Fails when a file cannot be read. */
export async function* tar(entries: TarEntry[]): AsyncGenerator<Buffer> {
	for (const entry of entries) {
		yield header(entry);
		for await (const chunk of createReadStream(entry.path)) yield chunk as Buffer;
		if (padding(entry.size) > 0) yield Buffer.alloc(padding(entry.size));
	}
	yield Buffer.alloc(2 * BLOCK);
}
