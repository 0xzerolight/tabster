// Fetches a source that is a GitHub repository too large to download whole:
// only the folders sources.json names (`tree`), at one commit, into the cache
// folder the source reads from (`local`). Each file is checked against the
// hash the commit's own listing gives it.
//
//   node scripts/sounds/run.js fetch <source> [<source> …]
//
// Run by hand, before a build that uses the source.

import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { CACHE, SOURCES } from './build.ts';

/** A file of a commit, as GitHub lists it. */
interface Blob {
	path: string;
	type: string;
	sha: string;
	size: number;
}

const HEADERS = { 'User-Agent': 'sounds-fetch/1.0' };

/** The hash Git gives a file's bytes. */
function blobHash(bytes: Uint8Array): string {
	return createHash('sha1').update(`blob ${bytes.length}\0`).update(bytes).digest('hex');
}

async function fetchSource(id: string): Promise<void> {
	const source = SOURCES[id];
	if (!source?.tree || !source.local)
		throw new Error(`"${id}" is not a source fetched by folders (\`tree\` and \`local\`)`);
	const { repo, commit, folders } = source.tree;
	const listing = await fetch(
		`https://api.github.com/repos/${repo}/git/trees/${commit}?recursive=1`,
		{ headers: HEADERS }
	);
	if (!listing.ok) throw new Error(`${repo} at ${commit}: HTTP ${listing.status}`);
	const { tree, truncated } = (await listing.json()) as { tree: Blob[]; truncated: boolean };
	if (truncated) throw new Error(`${repo} lists too many files to read at once`);
	const wanted = tree.filter(
		(entry) =>
			entry.type === 'blob' && folders.some((folder) => entry.path.startsWith(`${folder}/`))
	);
	const missing = folders.find(
		(folder) => !wanted.some((entry) => entry.path.startsWith(`${folder}/`))
	);
	if (missing) throw new Error(`${repo} has no folder "${missing}"`);
	const out = path.join(CACHE, source.local);
	let next = 0;
	let fetched = 0;
	const worker = async () => {
		while (next < wanted.length) {
			const entry = wanted[next++];
			const file = path.join(out, entry.path);
			if (existsSync(file) && blobHash(readFileSync(file)) === entry.sha) continue;
			const url = `https://raw.githubusercontent.com/${repo}/${commit}/${entry.path
				.split('/')
				.map(encodeURIComponent)
				.join('/')}`;
			const response = await fetch(url, { headers: HEADERS });
			if (!response.ok) throw new Error(`${url}: HTTP ${response.status}`);
			const bytes = new Uint8Array(await response.arrayBuffer());
			if (blobHash(bytes) !== entry.sha) throw new Error(`${url} is not the file the commit lists`);
			mkdirSync(path.dirname(file), { recursive: true });
			writeFileSync(file, bytes);
			fetched++;
		}
	};
	await Promise.all(Array.from({ length: 6 }, worker));
	const size = wanted.reduce((sum, entry) => sum + entry.size, 0);
	console.log(
		`${source.name}: ${wanted.length} files (${(size / 1e6).toFixed(0)} MB), ${fetched} fetched, in ${out}`
	);
}

export async function main(ids: string[]): Promise<void> {
	if (ids.length === 0) throw new Error('usage: node scripts/sounds/run.js fetch <source> …');
	for (const id of ids) await fetchSource(id);
}
