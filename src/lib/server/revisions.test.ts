import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Tab } from '#lib/types.js';
import { ArchiveError } from './archive';
import { hashBytes, writeBlob } from './blobs';
import { connect, migrate, MIGRATIONS } from './db';
import { closeLibrary, openLibrary, type Library } from './library';
import {
	addRevision,
	deleteRevision,
	getRevision,
	getRevisionByNumber,
	listRevisions,
	readRevision,
	rereadTracks,
	restoreRevision,
	setCurrentRevision
} from './revisions';
import { getDraft, saveDraft } from './drafts';
import { ScoreRejectedError } from './score';
import { deleteTab, getTab, importFile, listTabs } from './tabs';
import { createTestLibrary, fixtureBytes, fixtureGp7, variant, type TestLibrary } from './testing';

let test: TestLibrary;
let library: Library;
let tab: Tab;

beforeEach(async () => {
	test = createTestLibrary();
	library = test.library;
	const result = await importFile(library, fixtureBytes('ode-to-joy'), 'ode.alphatex');
	if (result.status !== 'imported') throw new Error(result.status);
	tab = result.tab;
});

afterEach(() => test.cleanup());

/** The files in the tab's archive folder; none when it does not exist. */
const archived = () => {
	const folder = path.join(library.archiveDir, `Ludwig van Beethoven - Ode to Joy (tab ${tab.id})`);
	return existsSync(folder) ? readdirSync(folder).sort() : [];
};

describe('addRevision', () => {
	it('stores the next revision and makes it current, tracks included', async () => {
		const bytes = fixtureBytes('scarborough-fair');
		const revision = (await addRevision(library, tab.id, bytes, {
			source: 'edit',
			note: ' new key '
		}))!;
		expect(revision).toMatchObject({
			tabId: tab.id,
			number: 2,
			hash: hashBytes(bytes),
			size: bytes.length,
			format: 'alphatex',
			source: 'edit',
			note: 'new key',
			tempo: 100,
			barCount: 8
		});
		const current = getTab(library, tab.id)!;
		expect(current.revision).toEqual(revision);
		expect(current.revisionCount).toBe(2);
		expect(current.tracks.map((track) => track.name)).toEqual(['Guitar', 'Flute']);
		// The tab's own title, artist and album stay as they were.
		expect(current).toMatchObject({ title: 'Ode to Joy', artist: 'Ludwig van Beethoven' });
	});

	it('accepts a Guitar Pro file and bytes identical to an earlier revision', async () => {
		expect(
			await addRevision(library, tab.id, fixtureGp7('ode-to-joy'), { source: 'upload' })
		).toMatchObject({
			number: 2,
			format: 'gp'
		});
		const restored = (await addRevision(library, tab.id, fixtureBytes('ode-to-joy'), {
			source: 'restore'
		}))!;
		expect(restored).toMatchObject({ number: 3, source: 'restore', hash: tab.revision.hash });
		expect(readdirSync(library.blobDir)).toHaveLength(2);
	});

	it('returns null for a missing tab and throws for a file it cannot store', async () => {
		expect(
			await addRevision(library, 9999, fixtureBytes('ode-to-joy'), { source: 'edit' })
		).toBeNull();
		await expect(
			addRevision(library, tab.id, new TextEncoder().encode('Milk\nEggs'), { source: 'edit' })
		).rejects.toThrow(ScoreRejectedError);
		await expect(
			addRevision(library, tab.id, new Uint8Array(0), { source: 'edit' })
		).rejects.toThrow('The file is empty.');
		expect(listRevisions(library, tab.id)).toHaveLength(1);
		expect(readdirSync(library.blobDir)).toHaveLength(1);
	});
});

describe('listRevisions, getRevision and readRevision', () => {
	it('lists newest first and reads each revision’s bytes', async () => {
		const second = variant('ode-to-joy', 'second');
		await addRevision(library, tab.id, second, { source: 'edit', note: 'two' });
		const revisions = listRevisions(library, tab.id);
		expect(revisions.map((revision) => [revision.number, revision.note])).toEqual([
			[2, 'two'],
			[1, '']
		]);
		expect(new Uint8Array(readRevision(library, revisions[0].id)!)).toEqual(second);
		expect(new Uint8Array(readRevision(library, revisions[1].id)!)).toEqual(
			fixtureBytes('ode-to-joy')
		);
		expect(getRevision(library, revisions[1].id)).toEqual(tab.revision);
		expect(getRevision(library, 9999)).toBeNull();
		expect(readRevision(library, 9999)).toBeNull();
		expect(listRevisions(library, 9999)).toEqual([]);
	});
});

describe('a tab that changes while a file is read', () => {
	const blobs = () => readdirSync(library.blobDir);

	it('stores nothing for a tab deleted meanwhile', async () => {
		const added = addRevision(library, tab.id, fixtureBytes('greensleeves'), { source: 'upload' });
		const saved = saveDraft(library, tab.id, fixtureGp7('ode-to-joy'));
		deleteTab(library, tab.id);
		expect(await added).toBeNull();
		expect(await saved).toEqual({ status: 'no-tab' });
		expect(blobs()).toEqual([]);
	});

	it('numbers revisions added at once one after the other', async () => {
		const [second, third] = await Promise.all([
			addRevision(library, tab.id, fixtureBytes('greensleeves'), { source: 'upload' }),
			addRevision(library, tab.id, fixtureBytes('scarborough-fair'), { source: 'upload' })
		]);
		expect([second?.number, third?.number]).toEqual([2, 3]);
		expect(getTab(library, tab.id)!.revision).toEqual(third);
	});

	it('never leaves a tab without a revision, or on one that is gone', async () => {
		await addRevision(library, tab.id, fixtureBytes('scarborough-fair'), { source: 'edit' });
		// Both read revision 1's file, which would become the current one.
		const results = await Promise.all([
			deleteRevision(library, tab.id, 2),
			deleteRevision(library, tab.id, 2),
			setCurrentRevision(library, tab.id, 2)
		]);
		expect(results.map((result) => result && 'status' in result && result.status)).toEqual([
			'deleted',
			'not-found',
			null
		]);
		expect(await deleteRevision(library, tab.id, 1)).toEqual({ status: 'only-revision' });
		expect(getTab(library, tab.id)!.revision.number).toBe(1);
	});
});

describe('setCurrentRevision', () => {
	it('switches the current revision and rebuilds the tracks from its file', async () => {
		await addRevision(library, tab.id, fixtureBytes('scarborough-fair'), { source: 'edit' });
		expect(getTab(library, tab.id)!.tracks).toHaveLength(2);
		const first = (await setCurrentRevision(library, tab.id, tab.revision.id))!;
		expect(first.number).toBe(1);
		const current = getTab(library, tab.id)!;
		expect(current.revision.id).toBe(tab.revision.id);
		expect(current.tracks).toEqual(tab.tracks);
		expect(current.revisionCount).toBe(2);
	});

	it('refuses a revision of another tab or one that does not exist', async () => {
		const other = await importFile(library, fixtureBytes('greensleeves'), 'g.alphatex');
		if (other.status !== 'imported') throw new Error(other.status);
		expect(await setCurrentRevision(library, tab.id, other.tab.revision.id)).toBeNull();
		expect(await setCurrentRevision(library, tab.id, 9999)).toBeNull();
		expect(getTab(library, tab.id)!.revision.id).toBe(tab.revision.id);
	});
});

describe('restoreRevision', () => {
	it('copies an earlier revision as the newest, current one', async () => {
		await addRevision(library, tab.id, fixtureBytes('scarborough-fair'), { source: 'edit' });
		const restored = (await restoreRevision(library, tab.id, 1))!;
		expect(restored).toMatchObject({
			number: 3,
			source: 'restore',
			note: 'Restored from revision 1',
			hash: tab.revision.hash
		});
		const current = getTab(library, tab.id)!;
		expect(current.revision).toEqual(restored);
		expect(current.tracks).toEqual(tab.tracks);
		expect(readdirSync(library.blobDir)).toHaveLength(2);
		expect(await restoreRevision(library, tab.id, 2, ' back again ')).toMatchObject({
			number: 4,
			note: 'back again'
		});
	});

	it('returns null for a revision or tab that does not exist', async () => {
		expect(await restoreRevision(library, tab.id, 7)).toBeNull();
		expect(await restoreRevision(library, 9999, 1)).toBeNull();
		expect(listRevisions(library, tab.id)).toHaveLength(1);
	});
});

describe('deleteRevision', () => {
	it('never deletes the only revision', async () => {
		expect(await deleteRevision(library, tab.id, 1)).toEqual({ status: 'only-revision' });
		expect(await deleteRevision(library, tab.id, 2)).toEqual({ status: 'not-found' });
		expect(await deleteRevision(library, 9999, 1)).toEqual({ status: 'not-found' });
		expect(getTab(library, tab.id)!.revision).toEqual(tab.revision);
	});

	it('deletes an older revision and its blob, keeping the current one', async () => {
		const second = (await addRevision(library, tab.id, fixtureBytes('scarborough-fair'), {
			source: 'edit'
		}))!;
		expect(await deleteRevision(library, tab.id, 1)).toEqual({
			status: 'deleted',
			current: second
		});
		expect(listRevisions(library, tab.id).map((revision) => revision.number)).toEqual([2]);
		expect(readdirSync(library.blobDir)).toEqual([`${second.hash}`]);
		expect(getTab(library, tab.id)!.revision).toEqual(second);
		expect(archived()).toEqual(['revision 1.alphatex']);
		const copy = path.join(
			library.archiveDir,
			`Ludwig van Beethoven - Ode to Joy (tab ${tab.id})`,
			'revision 1.alphatex'
		);
		expect(new Uint8Array(readFileSync(copy))).toEqual(fixtureBytes('ode-to-joy'));
	});

	it('deletes nothing when the file cannot be archived', async () => {
		await addRevision(library, tab.id, fixtureBytes('scarborough-fair'), { source: 'edit' });
		writeFileSync(library.archiveDir, 'not a folder');
		await expect(deleteRevision(library, tab.id, 2)).rejects.toThrow(ArchiveError);
		expect(listRevisions(library, tab.id).map((revision) => revision.number)).toEqual([2, 1]);
		expect(getTab(library, tab.id)!.revision.number).toBe(2);
		expect(readdirSync(library.blobDir)).toHaveLength(2);
	});

	it('makes the previous revision current when the current one goes', async () => {
		await addRevision(library, tab.id, fixtureBytes('scarborough-fair'), { source: 'edit' });
		const result = await deleteRevision(library, tab.id, 2);
		expect(result).toEqual({ status: 'deleted', current: tab.revision });
		const current = getTab(library, tab.id)!;
		expect(current.revision).toEqual(tab.revision);
		expect(current.tracks).toEqual(tab.tracks);
		expect(current.revisionCount).toBe(1);
		expect(readdirSync(library.blobDir)).toEqual([tab.revision.hash]);
	});

	it('falls back to the next newer revision when the oldest current one goes', async () => {
		await addRevision(library, tab.id, fixtureBytes('scarborough-fair'), { source: 'edit' });
		await addRevision(library, tab.id, fixtureBytes('greensleeves'), { source: 'edit' });
		await setCurrentRevision(library, tab.id, tab.revision.id);
		const result = await deleteRevision(library, tab.id, 1);
		expect(result).toMatchObject({ status: 'deleted', current: { number: 2 } });
		expect(getTab(library, tab.id)!.tracks.map((track) => track.name)).toEqual(['Guitar', 'Flute']);
	});

	it('keeps a blob that a restored copy still uses, and never reuses a number', async () => {
		await addRevision(library, tab.id, fixtureBytes('scarborough-fair'), { source: 'edit' });
		await restoreRevision(library, tab.id, 1);
		await deleteRevision(library, tab.id, 1);
		expect(readdirSync(library.blobDir)).toContain(tab.revision.hash);
		expect(archived()).toEqual([]);
		await deleteRevision(library, tab.id, 3);
		expect(archived()).toEqual(['revision 3.alphatex']);
		expect(getTab(library, tab.id)).toMatchObject({
			lastRevisionNumber: 3,
			revision: { number: 2 }
		});
		const next = (await addRevision(library, tab.id, fixtureBytes('greensleeves'), {
			source: 'edit'
		}))!;
		expect(next.number).toBe(4);
		expect(getTab(library, tab.id)).toMatchObject({ lastRevisionNumber: 4 });
		expect(getRevisionByNumber(library, tab.id, 3)).toBeNull();
		expect(getRevisionByNumber(library, tab.id, 4)).toEqual(next);
	});

	it('leaves a draft whose base revision is deleted without a base', async () => {
		await addRevision(library, tab.id, fixtureBytes('scarborough-fair'), { source: 'edit' });
		await saveDraft(library, tab.id, fixtureGp7('ode-to-joy'));
		await deleteRevision(library, tab.id, 2);
		expect(getDraft(library, tab.id)).toMatchObject({ baseRevisionId: null });
	});
});

describe('rereadTracks', () => {
	const dir = () => path.join(test.dir, 'older');

	/** A library from before migration 17 with a tab of each file, all with a tuning stored. */
	function olderLibrary(files: { program: number; bytes: Uint8Array; lost?: boolean }[]) {
		mkdirSync(path.join(dir(), 'blobs'), { recursive: true });
		const db = connect(path.join(dir(), 'tabster.db'));
		migrate(db, MIGRATIONS.slice(0, 16));
		for (const [index, { program, bytes, lost }] of files.entries()) {
			const [id, hash] = [index + 1, hashBytes(bytes)];
			if (!lost) writeBlob(path.join(dir(), 'blobs'), hash, bytes);
			db.prepare(
				"INSERT INTO tabs (id, title, created_at, updated_at) VALUES (?, 'Tab', 'x', 'x')"
			).run(id);
			db.prepare(
				`INSERT INTO revisions (id, tab_id, number, hash, size, format, source, tempo, bar_count, created_at)
				 VALUES (?, ?, 1, ?, 1, 'alphatex', 'upload', 120, 1, 'x')`
			).run(id, id, hash);
			db.prepare('UPDATE tabs SET current_revision_id = ? WHERE id = ?').run(id, id);
			db.prepare(
				"INSERT INTO tracks VALUES (?, 0, 'One', ?, 0, 6, 'D2 G2 C3 F3 A3 D4', 'D Standard', 0)"
			).run(id, program);
		}
		db.close();
	}

	const song = (instrument: string, staff: string, tuning = '(D4 A3 F3 C3 G2 D2)') =>
		new TextEncoder().encode(
			`\\track "One" { instrument ${instrument} } \\staff { ${staff} } \\tuning ${tuning} :1 3.3 |`
		);

	it('takes the tuning from a singer an older version stored it for, not from a sitar', async () => {
		olderLibrary([
			{ program: 53, bytes: song('voiceoohs', 'score') },
			{ program: 104, bytes: song('sitar', 'tabs') },
			{ program: 25, bytes: song('acousticguitarsteel', 'score') }
		]);
		const older = openLibrary(dir());
		try {
			const tunings = () =>
				older.db
					.prepare('SELECT string_count, tuning, tuning_name FROM tracks ORDER BY tab_id')
					.raw()
					.all();
			const kept = [6, 'D2 G2 C3 F3 A3 D4', 'D Standard'];
			expect(tunings()).toEqual([kept, kept, kept]);
			await rereadTracks(older);
			expect(tunings()).toEqual([[0, '', null], kept, kept]);
			expect(listTabs(older, { tuning: 'D Standard' }).total).toBe(2);
			expect(older.db.prepare('SELECT * FROM tracks_to_read').all()).toEqual([]);
		} finally {
			closeLibrary(older);
		}
	});

	it('takes the instrument a track starts with, where an older version stored the one it names', async () => {
		const bytes = new TextEncoder().encode(
			`\\track "One" { instrument overdrivenguitar } \\staff { tabs } \\tuning (D4 A3 F3 C3 G2 D2)
			:1 3.3 {instrument acousticguitarsteel} |`
		);
		olderLibrary([
			{ program: 29, bytes },
			{ program: 29, bytes: song('overdrivenguitar', 'tabs') }
		]);
		const older = openLibrary(dir());
		try {
			const programs = () =>
				older.db.prepare('SELECT instrument FROM tracks ORDER BY tab_id').pluck().all();
			expect(programs()).toEqual([29, 29]);
			await rereadTracks(older);
			expect(programs()).toEqual([25, 29]);
			expect(older.db.prepare('SELECT * FROM tracks_to_read').all()).toEqual([]);
		} finally {
			closeLibrary(older);
		}
	});

	it('goes on after a file it cannot read, which it tries again at the next start', async () => {
		const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
		olderLibrary([
			{ program: 40, bytes: song('violin', 'score', '(E5 A4 D4 G3)'), lost: true },
			{ program: 53, bytes: song('voiceoohs', 'score') }
		]);
		const older = openLibrary(dir());
		try {
			await rereadTracks(older);
			expect(older.db.prepare('SELECT tab_id FROM tracks_to_read').pluck().all()).toEqual([1]);
			expect(older.db.prepare('SELECT string_count FROM tracks').pluck().all()).toEqual([6, 0]);
			expect(logged).toHaveBeenCalledOnce();
		} finally {
			logged.mockRestore();
			closeLibrary(older);
		}
	});
});
