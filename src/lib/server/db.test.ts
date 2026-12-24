import Database from 'better-sqlite3';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { attachYouTube, removeAudio } from './audio';
import { loadMigrations, migrate, MIGRATIONS, openDatabase, type Db } from './db';
import { closeLibrary, openLibrary, type Library } from './library';
import { deleteTab, importFile, listTabs } from './tabs';
import { variant } from './testing';

describe('migrations', () => {
	let dir: string;
	let db: Db | undefined;

	beforeEach(() => {
		dir = mkdtempSync(path.join(tmpdir(), 'tabster-db-'));
	});

	afterEach(() => {
		db?.close();
		db = undefined;
		rmSync(dir, { recursive: true, force: true });
	});

	const tables = (database: Db) =>
		database
			.prepare("SELECT name FROM sqlite_schema WHERE type = 'table' ORDER BY name")
			.pluck()
			.all();

	it('ships numbered migration files, the first creating the library', () => {
		expect(MIGRATIONS.length).toBeGreaterThan(0);
		expect(MIGRATIONS.map((migration) => migration.version)).toEqual(
			MIGRATIONS.map((_, index) => index + 1)
		);
		expect(MIGRATIONS[0].name).toBe('001-library.sql');
	});

	it('migrates an empty database to the newest version', () => {
		db = openDatabase(path.join(dir, 'tabster.db'));
		expect(db.pragma('user_version', { simple: true })).toBe(MIGRATIONS.length);
		expect(tables(db)).toEqual(expect.arrayContaining(['tabs', 'revisions', 'tracks', 'tabs_fts']));
	});

	it('opens in WAL mode with foreign keys on', () => {
		db = openDatabase(path.join(dir, 'tabster.db'));
		expect(db.pragma('journal_mode', { simple: true })).toBe('wal');
		expect(db.pragma('foreign_keys', { simple: true })).toBe(1);
	});

	it('leaves an already migrated database and its data alone', () => {
		const file = path.join(dir, 'tabster.db');
		db = openDatabase(file);
		db.prepare(
			"INSERT INTO tabs (title, artist, created_at, updated_at) VALUES ('Kept', '', 'x', 'x')"
		).run();
		const schema = db.prepare('SELECT sql FROM sqlite_schema ORDER BY name').pluck().all();
		db.close();

		db = openDatabase(file);
		expect(db.pragma('user_version', { simple: true })).toBe(MIGRATIONS.length);
		expect(db.prepare('SELECT sql FROM sqlite_schema ORDER BY name').pluck().all()).toEqual(schema);
		expect(db.prepare('SELECT title FROM tabs').pluck().all()).toEqual(['Kept']);
		expect(migrate(db)).toBe(MIGRATIONS.length);
	});

	it('runs only the migrations newer than the database', () => {
		db = new Database(path.join(dir, 'plain.db'));
		const steps = loadMigrations({
			'./migrations/001-a.sql': 'CREATE TABLE a (x);',
			'./migrations/002-b.sql': 'CREATE TABLE b (x);'
		});
		expect(migrate(db, steps.slice(0, 1))).toBe(1);
		expect(tables(db)).toEqual(['a']);
		expect(migrate(db, steps)).toBe(2);
		expect(tables(db)).toEqual(['a', 'b']);
	});

	it('rolls back a failing migration together with its version bump', () => {
		db = new Database(path.join(dir, 'plain.db'));
		const steps = loadMigrations({
			'./migrations/001-a.sql': 'CREATE TABLE a (x);',
			'./migrations/002-broken.sql': 'CREATE TABLE b (x); THIS IS NOT SQL;'
		});
		expect(() => migrate(db!, steps)).toThrow();
		expect(db.pragma('user_version', { simple: true })).toBe(1);
		expect(tables(db)).toEqual(['a']);
	});

	it('refuses a database newer than the code', () => {
		db = new Database(path.join(dir, 'plain.db'));
		db.pragma(`user_version = ${MIGRATIONS.length + 1}`);
		expect(() => migrate(db!)).toThrow(/newer/);
	});

	it('rejects badly named or gapped migration files', () => {
		expect(() => loadMigrations({ './migrations/first.sql': '' })).toThrow(/must be named/);
		expect(() => loadMigrations({ './migrations/002-b.sql': '' })).toThrow(/without gaps/);
	});

	describe('ids of tabs and audio', () => {
		/** Imports a new file; gives the tab's id. */
		async function add(library: Library, tag: string): Promise<number> {
			const result = await importFile(library, variant('ode-to-joy', tag), `${tag}.alphatex`);
			if (result.status !== 'imported') throw new Error(result.status);
			return result.tab.id;
		}
		function attach(library: Library, tabId: number): number {
			const result = attachYouTube(library, tabId, 'dQw4w9WgXcQ');
			if (result.status !== 'attached') throw new Error(result.status);
			return result.audio.id;
		}

		it('are never handed out twice, also after a restart', async () => {
			let library = openLibrary(dir);
			try {
				const first = await add(library, 'one');
				const newest = await add(library, 'two');
				const audio = attach(library, first);
				const cascaded = attach(library, newest);
				// Deleting the newest tab takes the newest audio with it.
				expect(deleteTab(library, newest)).toBe(true);
				const third = await add(library, 'three');
				const later = attach(library, first);
				expect(third).toBeGreaterThan(newest);
				expect(later).toBeGreaterThan(cascaded);

				for (const id of [first, third]) expect(deleteTab(library, id)).toBe(true);
				closeLibrary(library);
				library = openLibrary(dir);
				const fourth = await add(library, 'four');
				expect(fourth).toBeGreaterThan(third);
				const last = attach(library, fourth);
				expect(last).toBeGreaterThan(Math.max(later, audio));
				expect(removeAudio(library, fourth, last)).toBe(true);
				expect(attach(library, fourth)).toBeGreaterThan(last);
			} finally {
				closeLibrary(library);
			}
		});

		it('go on after those a library from before migration 11 holds, its rows untouched', async () => {
			const file = path.join(dir, 'tabster.db');
			db = new Database(file);
			db.pragma('foreign_keys = ON');
			migrate(db, MIGRATIONS.slice(0, 10));
			db.exec(`
				INSERT INTO tabs (id, title, artist, created_at, updated_at, favourited_at, last_revision_number)
				VALUES (3, 'Café Song', 'Somebody', 'x', 'x', 'y', 1), (7, 'Other', '', 'x', 'x', NULL, 1);
				INSERT INTO revisions (id, tab_id, number, hash, size, format, source, tempo, bar_count, created_at)
				VALUES (1, 3, 1, 'aa', 1, 'gp', 'upload', 120, 4, 'x'), (2, 7, 1, 'bb', 1, 'gp', 'upload', 120, 4, 'x');
				UPDATE tabs SET current_revision_id = CASE id WHEN 3 THEN 1 ELSE 2 END;
				INSERT INTO tracks VALUES (3, 0, 'Guitar', 25, 0, 6, 'E2 A2 D3 G3 B3 E4', 'E Standard', 0);
				INSERT INTO tab_states VALUES (3, '{"speed":0.5}', 'x');
				INSERT INTO drafts VALUES (3, x'00', 1, 'x');
				INSERT INTO history VALUES (3, 1, 'x');
				INSERT INTO playlists VALUES (1, 'Mine', 'x', 'x');
				INSERT INTO playlist_tabs VALUES (1, 3, 0, 'x'), (1, 7, 1, 'x');
				INSERT INTO shares VALUES ('token', 3, 'x');
				INSERT INTO audio_sources (id, tab_id, kind, label, video_id, sync, created_at)
				VALUES (12, 3, 'youtube', 'Video', 'dQw4w9WgXcQ', '[{"bar":0,"occurrence":0,"time":5}]', 'x');
			`);
			const kept = [
				'tabs',
				'revisions',
				'tracks',
				'tab_states',
				'drafts',
				'history',
				'playlists',
				'playlist_tabs',
				'shares',
				'audio_sources'
			];
			const contents = (database: Db) =>
				kept.map((table) => database.prepare(`SELECT * FROM ${table}`).all());
			const before = contents(db);
			db.close();
			db = undefined;

			const library = openLibrary(dir);
			try {
				expect(library.db.pragma('user_version', { simple: true })).toBe(MIGRATIONS.length);
				// Migration 12 gives drafts a column, empty for a draft from before it.
				const after = before.map((rows, table) =>
					kept[table] === 'drafts'
						? rows.map((row) => ({ ...(row as object), writer: null }))
						: rows
				);
				expect(contents(library.db)).toEqual(after);
				expect(library.db.pragma('foreign_key_check')).toEqual([]);
				expect(listTabs(library, { q: 'cafe' }).items.map((item) => item.id)).toEqual([3]);
				library.db.prepare('DELETE FROM tabs WHERE id = 7').run();
				library.db.prepare('DELETE FROM audio_sources WHERE id = 12').run();
				expect(await add(library, 'new')).toBe(8);
				expect(attach(library, 3)).toBe(13);
			} finally {
				closeLibrary(library);
			}
		});
	});

	it('keeps the search index in step with the tabs table', () => {
		db = openDatabase(path.join(dir, 'tabster.db'));
		const search = (text: string) =>
			db!
				.prepare('SELECT rowid FROM tabs_fts WHERE tabs_fts MATCH ? ORDER BY rowid')
				.pluck()
				.all(text);
		const insert = db.prepare(
			"INSERT INTO tabs (title, artist, album, created_at, updated_at) VALUES (?, ?, ?, 'x', 'x') RETURNING id"
		);
		const id = insert.pluck().get('Café Song', 'Somebody', 'Debut') as number;
		expect(search('cafe')).toEqual([id]);
		db.prepare("UPDATE tabs SET title = 'Other' WHERE id = ?").run(id);
		expect(search('cafe')).toEqual([]);
		expect(search('other')).toEqual([id]);
		db.prepare('DELETE FROM tabs WHERE id = ?').run(id);
		expect(search('other')).toEqual([]);
	});
});
