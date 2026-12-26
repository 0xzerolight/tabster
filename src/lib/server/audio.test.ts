import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
	attachAudioFile,
	attachYouTube,
	audioFile,
	checkAudioPatch,
	getAudio,
	labelFromFilename,
	listAudio,
	removeAudio,
	sniffAudio,
	updateAudio,
	YOUTUBE_LABEL
} from './audio';
import { tabFolder } from './archive';
import { blobPath } from './blobs';
import type { Library } from './library';
import { addRevision, deleteRevision, removeUnreferencedBlobs } from './revisions';
import { deleteTab, importFile } from './tabs';
import { clickTrack, createTestLibrary, fixtureBytes, variant, type TestLibrary } from './testing';

let test: TestLibrary;
let library: Library;
let tabId: number;

beforeEach(async () => {
	test = createTestLibrary();
	library = test.library;
	tabId = await imported('ode-to-joy');
});

afterEach(() => test.cleanup());

async function imported(name: 'ode-to-joy' | 'greensleeves'): Promise<number> {
	const result = await importFile(library, fixtureBytes(name), `${name}.alphatex`);
	if (result.status !== 'imported') throw new Error(result.status);
	return result.tab.id;
}

function attached(bytes: Uint8Array, id = tabId, label = '') {
	const result = attachAudioFile(library, id, bytes, { label, filename: 'Take 1.wav' });
	if (result.status !== 'attached') throw new Error(result.status);
	return result.audio;
}

const blob = (hash: string) => existsSync(blobPath(library.blobDir, hash));
/** The files in an archive folder (Ode to Joy's by default); none when it does not exist. */
const archived = (folder = `Ludwig van Beethoven - Ode to Joy (tab ${tabId})`) => {
	const full = path.join(library.archiveDir, folder);
	return existsSync(full) ? readdirSync(full).sort() : [];
};
const hashOf = (audioId: number, id = tabId) => audioFile(library, id, audioId)!.hash;

/** A file's first bytes (then zeros), as a format starts. */
const header = (...parts: (string | number[])[]) => {
	const bytes = parts.flatMap((part) =>
		typeof part === 'string' ? [...part].map((char) => char.charCodeAt(0)) : part
	);
	return new Uint8Array([...bytes, ...new Array<number>(16).fill(0)]);
};

describe('sniffAudio', () => {
	it('names the formats browsers play by their first bytes', () => {
		expect(sniffAudio(clickTrack(0.1))).toBe('audio/wav');
		expect(sniffAudio(header('ID3', [4, 0]))).toBe('audio/mpeg');
		expect(sniffAudio(header([0xff, 0xfb, 0x90]))).toBe('audio/mpeg');
		expect(sniffAudio(header([0xff, 0xf1, 0x50]))).toBe('audio/aac');
		expect(sniffAudio(header('OggS'))).toBe('audio/ogg');
		expect(sniffAudio(header('fLaC'))).toBe('audio/flac');
		expect(sniffAudio(header([0, 0, 0, 0x20], 'ftypM4A '))).toBe('audio/mp4');
		expect(sniffAudio(header([0x1a, 0x45, 0xdf, 0xa3]))).toBe('audio/webm');
	});

	it('refuses anything else', () => {
		expect(sniffAudio(fixtureBytes('ode-to-joy'))).toBeNull();
		expect(sniffAudio(header('RIFF', [0, 0, 0, 0], 'AVI '))).toBeNull();
		expect(sniffAudio(header([0xff, 0xe0]))).toBeNull();
		expect(sniffAudio(new Uint8Array(4))).toBeNull();
	});
});

describe('attaching audio', () => {
	it('stores a file under its hash with the media type its bytes show', () => {
		const audio = attached(clickTrack(1), tabId, '  Original  take ');
		expect(audio).toMatchObject({
			tabId,
			kind: 'file',
			label: 'Original take',
			mediaType: 'audio/wav',
			size: clickTrack(1).length,
			videoId: null,
			sync: []
		});
		expect(blob(hashOf(audio.id))).toBe(true);
		expect(listAudio(library, tabId)).toEqual([audio]);
	});

	it('labels a file by its name when no label is given', () => {
		expect(attached(clickTrack(1)).label).toBe('Take 1');
		expect(labelFromFilename('C:\\music\\Backing track.final.mp3')).toBe('Backing track.final');
		expect(labelFromFilename('.mp3')).toBe('Audio file');
	});

	it('refuses an unknown tab, a file that is not audio and one over the limit', async () => {
		expect(attachAudioFile(library, 9999, clickTrack(1))).toEqual({ status: 'not-found' });
		expect(attachAudioFile(library, tabId, fixtureBytes('ode-to-joy'))).toMatchObject({
			status: 'rejected',
			code: 'unsupported'
		});
		expect(attachAudioFile(library, tabId, new Uint8Array())).toMatchObject({
			code: 'unsupported'
		});
		const small = createTestLibrary({ maxFileBytes: 10_000 });
		try {
			const id = await importFile(small.library, fixtureBytes('ode-to-joy'), 'x.alphatex');
			if (id.status !== 'imported') throw new Error(id.status);
			expect(attachAudioFile(small.library, id.tab.id, clickTrack(1))).toMatchObject({
				status: 'rejected',
				code: 'too-large'
			});
		} finally {
			small.cleanup();
		}
		expect(listAudio(library, tabId)).toEqual([]);
	});

	it('attaches a YouTube video by its link', () => {
		const result = attachYouTube(library, tabId, 'https://youtu.be/dQw4w9WgXcQ?si=abc');
		expect(result).toMatchObject({
			status: 'attached',
			audio: { kind: 'youtube', videoId: 'dQw4w9WgXcQ', label: YOUTUBE_LABEL, size: null }
		});
		expect(attachYouTube(library, tabId, 'https://vimeo.com/123', 'x')).toMatchObject({
			status: 'rejected',
			code: 'invalid-link'
		});
		expect(attachYouTube(library, 9999, 'dQw4w9WgXcQ')).toEqual({ status: 'not-found' });
		const audio = getAudio(library, tabId, (result as { audio: { id: number } }).audio.id)!;
		expect(audioFile(library, tabId, audio.id)).toBeNull();
	});
});

describe('renaming, syncing and removing', () => {
	it('renames a source and replaces its sync points', async () => {
		const audio = attached(clickTrack(1));
		const sync = [
			{ bar: 2, occurrence: 0, time: 4100 },
			{ bar: 0, occurrence: 0, time: 120 }
		];
		const changed = updateAudio(library, tabId, audio.id, { label: 'Backing track', sync });
		expect(changed).toMatchObject({
			status: 'updated',
			audio: { label: 'Backing track', sync: [sync[1], sync[0]] }
		});
		expect(changed).toMatchObject({ audio: getAudio(library, tabId, audio.id) });
		expect(updateAudio(library, tabId, audio.id, { sync: [] })).toMatchObject({
			audio: { sync: [] }
		});
		expect(updateAudio(library, tabId, 9999, { label: 'x' })).toEqual({ status: 'not-found' });
		// A source belongs to its tab only.
		const other = await imported('greensleeves');
		expect(updateAudio(library, other, audio.id, { label: 'x' })).toEqual({
			status: 'not-found'
		});
		expect(getAudio(library, other, audio.id)).toBeNull();
		expect(removeAudio(library, other, audio.id)).toBe(false);
	});

	it('refuses sync points made from a list that another window has replaced', () => {
		const { id } = attached(clickTrack(1));
		const point = (bar: number) => ({ bar, occurrence: 0, time: bar * 2000 });
		const three = [point(0), point(1), point(2)];
		expect(updateAudio(library, tabId, id, { sync: three, from: [] }).status).toBe('updated');
		const late = { sync: [point(5)], from: [] };
		expect(updateAudio(library, tabId, id, late)).toMatchObject({
			status: 'conflict',
			audio: { id, sync: three }
		});
		expect(getAudio(library, tabId, id)?.sync).toEqual(three);
		// Sent again because its answer was lost: it has been taken.
		expect(updateAudio(library, tabId, id, { sync: three, from: [] }).status).toBe('updated');
		expect(updateAudio(library, tabId, id, { sync: [point(5)], from: three }).status).toBe(
			'updated'
		);
	});

	it('checks a patch', () => {
		expect(checkAudioPatch({ label: ' New  name ' })).toEqual({ patch: { label: 'New name' } });
		expect(checkAudioPatch({ sync: [{ bar: 1, occurrence: 0, time: 5 }] })).toEqual({
			patch: { sync: [{ bar: 1, occurrence: 0, time: 5 }] }
		});
		expect(checkAudioPatch({ sync: [], from: [] })).toEqual({ patch: { sync: [], from: [] } });
		for (const body of [
			null,
			[],
			{},
			{ label: '  ' },
			{ label: 3 },
			{ other: 1 },
			{ sync: 'x' },
			{ from: [] },
			{ sync: [], from: 'x' }
		]) {
			expect(checkAudioPatch(body), JSON.stringify(body)).toHaveProperty('error');
		}
	});

	it('removes a file once no other source and no revision uses it', async () => {
		const bytes = clickTrack(1);
		const first = attached(bytes);
		const other = await imported('greensleeves');
		const second = attached(bytes, other);
		const hash = hashOf(first.id);
		expect(hashOf(second.id, other)).toBe(hash);

		expect(removeAudio(library, tabId, first.id)).toBe(true);
		expect(blob(hash)).toBe(true);
		expect(archived()).toEqual([]);
		expect(removeAudio(library, tabId, first.id)).toBe(false);
		expect(removeAudio(library, other, second.id)).toBe(true);
		expect(blob(hash)).toBe(false);
		expect(archived(tabFolder(library, other)!)).toEqual(['audio - Take 1.wav']);
	});

	it('copies a removed file to the archive, never a video', () => {
		const bytes = clickTrack(1);
		const file = attached(bytes, tabId, 'Live take');
		const video = attachYouTube(library, tabId, 'dQw4w9WgXcQ');
		if (video.status !== 'attached') throw new Error(video.status);
		expect(removeAudio(library, tabId, video.audio.id)).toBe(true);
		expect(archived()).toEqual([]);
		expect(removeAudio(library, tabId, file.id)).toBe(true);
		expect(archived()).toEqual(['audio - Live take.wav']);
		const copy = path.join(
			library.archiveDir,
			`Ludwig van Beethoven - Ode to Joy (tab ${tabId})`,
			'audio - Live take.wav'
		);
		expect(new Uint8Array(readFileSync(copy))).toEqual(bytes);
	});

	it('keeps a blob while a revision or a source refers to it, and only then', async () => {
		const audio = attached(clickTrack(1));
		const audioHash = hashOf(audio.id);
		const revisionHash = (
			(await addRevision(library, tabId, variant('ode-to-joy', 'two'), { source: 'upload' })) as {
				hash: string;
			}
		).hash;
		// A source using the same blob as a revision (as identical bytes would).
		library.db
			.prepare(
				`INSERT INTO audio_sources (tab_id, kind, label, hash, size, media_type, created_at)
				 VALUES (?, 'file', 'Same bytes', ?, 1, 'audio/wav', '2026-01-01T00:00:00Z')`
			)
			.run(tabId, revisionHash);
		removeUnreferencedBlobs(library, [audioHash, revisionHash]);
		expect(blob(audioHash)).toBe(true);
		expect(blob(revisionHash)).toBe(true);

		// The revision goes; the source still uses the blob.
		expect((await deleteRevision(library, tabId, 2)).status).toBe('deleted');
		expect(blob(revisionHash)).toBe(true);
		const sameBytes = listAudio(library, tabId).find((entry) => entry.label === 'Same bytes')!;
		expect(removeAudio(library, tabId, sameBytes.id)).toBe(true);
		expect(blob(revisionHash)).toBe(false);
	});

	it('deleting a tab removes its audio and the files nothing else uses', async () => {
		const shared = clickTrack(1);
		const own = clickTrack(2);
		attached(shared);
		const ownAudio = attached(own);
		attachYouTube(library, tabId, 'dQw4w9WgXcQ');
		const other = await imported('greensleeves');
		const kept = attached(shared, other);
		const ownHash = hashOf(ownAudio.id);

		expect(deleteTab(library, tabId)).toBe(true);
		expect(listAudio(library, tabId)).toEqual([]);
		expect(library.db.prepare('SELECT count(*) FROM audio_sources').pluck().get()).toBe(1);
		expect(blob(ownHash)).toBe(false);
		expect(blob(hashOf(kept.id, other))).toBe(true);
		expect(archived()).toEqual(['audio - Take 1.wav', 'revision 1.alphatex']);
	});
});
