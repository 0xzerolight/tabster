import Database from 'better-sqlite3';
import { mkdirSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { attachYouTube, removeAudio } from './audio';
import { connect, loadMigrations, migrate, MIGRATIONS, openDatabase, type Db } from './db';
import { closeLibrary, openLibrary, type Library } from './library';
import { createPlaylist, deletePlaylist } from './playlists';
import { addRevision, deleteRevision } from './revisions';
import { deleteTab, importFile, listTabs } from './tabs';
import { variant } from './testing';

/**
 * What a library holds by each schema version: the rows its new tables and
 * columns get as soon as they exist, so that every later migration meets them.
 */
const ROWS: Record<number, string> = {
	1: `INSERT INTO tabs (id, title, artist, album, created_at, updated_at) VALUES
			(3, 'Café Song', 'Somebody', 'Debut', 'x', 'x'), (7, 'カ\u3099ラス', 'ＡＢＣ', 'Cafe\u0301', 'x', 'x');
		INSERT INTO revisions (id, tab_id, number, hash, size, format, source, tempo, bar_count, created_at) VALUES
			(1, 3, 1, 'aa', 1, 'gp', 'upload', 120, 4, 'x'), (2, 7, 1, 'bb', 1, 'gp', 'upload', 120, 4, 'x'),
			(5, 3, 4, 'cc', 1, 'gp', 'edit', 120, 4, 'x');
		UPDATE tabs SET current_revision_id = CASE id WHEN 3 THEN 5 ELSE 2 END;
		INSERT INTO tracks VALUES (3, 0, 'Guitar', 25, 0, 6, 'E2 A2 D3 G3 B3 E4', 'E Standard', 0),
			(7, 0, 'Drums', 0, 1, 0, '', NULL, 0),
			(7, 1, 'Bass, high C', 33, 0, 5, 'E1 A1 D2 G2 C3', 'A Standard', 0),
			(7, 2, 'Lead', 30, 0, 6, 'Db2 Ab2 Db3 Gb3 Bb3 Eb4', 'Drop C#', 0),
			(7, 3, 'Rhythm', 30, 0, 6, 'Db2 Ab2 Db3 Gb3 Ab3 Db4', 'DbAbDbGbAbDb', 0),
			(7, 4, 'Odd', 30, 0, 6, 'E2 A2 D3 G3 Db4 Eb4', NULL, 0),
			(7, 5, 'Voice', 52, 0, 6, 'D2 G2 C3 F3 A3 D4', 'D Standard', 0);`,
	2: `INSERT INTO tab_states VALUES (3, '{"speed":0.5,"source":"synth"}', 'x'),
			(7, '{"speed":1,"source":"audio:12"}', 'x');
		INSERT INTO preferences VALUES ('player', '{"volume":0.5}', 'x');`,
	3: `INSERT INTO drafts VALUES (3, x'00', 1, 'x');`,
	5: `UPDATE tabs SET difficulty = 'beginner', favourited_at = 'y', learned_at = 'z' WHERE id = 3;`,
	6: `INSERT INTO history VALUES (3, 1, 'x'), (7, 2, 'x');`,
	7: `INSERT INTO playlists VALUES (1, 'Mine', 'x', 'x'), (4, 'Yours', 'x', 'x');
		INSERT INTO playlist_tabs VALUES (1, 3, 0, 'x'), (1, 7, 1, 'x');`,
	8: `INSERT INTO shares VALUES ('token', 3, 'x');`,
	9: `INSERT INTO audio_sources (id, tab_id, kind, label, video_id, sync, created_at)
		VALUES (12, 3, 'youtube', 'Video', 'dQw4w9WgXcQ', '[{"bar":0,"occurrence":0,"time":5}]', 'x');`
};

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
		expect(tables(db)).toEqual(expect.arrayContaining(['tabs', 'revisions', 'tracks']));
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

	it('each run on a library that already holds rows, keeping them', () => {
		db = connect(path.join(dir, 'tabster.db'));
		/** Every table of the library with its rows; the counters of ids are looked at below. */
		const contents = (database: Db) =>
			Object.fromEntries(
				(
					database
						.prepare(
							"SELECT name FROM pragma_table_list WHERE type = 'table' AND name NOT LIKE 'sqlite%' AND name != 'last_ids'"
						)
						.pluck()
						.all() as string[]
				).map((table) => [table, database.prepare(`SELECT * FROM ${table}`).all() as object[]])
			);
		/** The rows a migration rewrites on purpose. */
		const rewritten: Record<number, string[]> = {
			4: ['tabs'],
			10: ['tab_states'],
			13: ['tabs'],
			16: ['tracks']
		};
		// Migrations that add rows to a table that may hold some.
		const added: Record<number, string[]> = { 18: ['tracks_to_read'] };
		for (const { version, name } of MIGRATIONS) {
			const before = contents(db);
			migrate(db, MIGRATIONS.slice(0, version));
			expect(db.pragma('foreign_key_check'), name).toEqual([]);
			expect(db.pragma('integrity_check', { simple: true }), name).toBe('ok');
			const after = contents(db);
			for (const [table, rows] of Object.entries(before)) {
				if (added[version]?.includes(table)) continue;
				expect(after[table], `${table} after ${name}`).toHaveLength(rows.length);
				if (!rewritten[version]?.includes(table)) {
					expect(after[table], `${table} after ${name}`).toMatchObject(rows);
				}
			}
			if (ROWS[version]) db.exec(ROWS[version]);
		}

		const all = (sql: string) => db!.prepare(sql).raw().all();
		// 4: the numbers handed out so far.
		expect(all('SELECT id, last_revision_number FROM tabs')).toEqual([
			[3, 4],
			[7, 1]
		]);
		// 10: a source nobody chose is no longer in the state, a chosen one is.
		expect(all('SELECT tab_id, state FROM tab_states')).toEqual([
			[3, '{"speed":0.5}'],
			[7, '{"speed":1,"source":"audio:12"}']
		]);
		// 11 and 14: the last ids given.
		expect(all('SELECT table_name, id FROM last_ids')).toEqual([
			['audio_sources', 12],
			['playlists', 4],
			['revisions', 5],
			['tabs', 7]
		]);
		// 12: nobody is known to have written an older draft.
		expect(all('SELECT tab_id, writer FROM drafts')).toEqual([[3, null]]);
		// 13: names in one form, the characters as they were.
		expect(all('SELECT title, artist, album FROM tabs')).toEqual([
			['Café Song', 'Somebody', 'Debut'],
			['ガラス', 'ＡＢＣ', 'Café']
		]);
		// 15: the index on titles, which no query reads.
		expect(all("SELECT name FROM sqlite_schema WHERE name = 'tabs_by_title'")).toEqual([]);
		// 16: tunings named and spelt as a file imported now has them.
		expect(all('SELECT name, tuning, tuning_name FROM tracks ORDER BY tab_id, position')).toEqual([
			['Guitar', 'E2 A2 D3 G3 B3 E4', 'E Standard'],
			['Drums', '', null],
			['Bass, high C', 'E1 A1 D2 G2 C3', 'E Standard'],
			['Lead', 'C#2 G#2 C#3 F#3 A#3 D#4', 'Drop C#'],
			['Rhythm', 'C#2 G#2 C#3 F#3 G#3 C#4', 'C#G#C#F#G#C#'],
			['Odd', 'E2 A2 D3 G3 C#4 Eb4', null],
			['Voice', 'D2 G2 C3 F3 A3 D4', 'D Standard']
		]);
		// 17: the tab whose tuning may be a singer's; 18: every tab.
		expect(all('SELECT tab_id FROM tracks_to_read')).toEqual([[3], [7]]);
	});

	it('all run at once on a library of any earlier version, as they do one by one', () => {
		const schema = (database: Db) =>
			database.prepare('SELECT type, name, sql FROM sqlite_schema ORDER BY name').all();
		db = openDatabase(path.join(dir, 'new.db'));
		const newest = schema(db);
		for (const start of MIGRATIONS.slice(0, -1)) {
			db.close();
			db = connect(path.join(dir, `${start.version}.db`));
			for (const { version } of MIGRATIONS.slice(0, start.version)) {
				migrate(db, MIGRATIONS.slice(0, version));
				if (ROWS[version]) db.exec(ROWS[version]);
			}
			expect(migrate(db), start.name).toBe(MIGRATIONS.length);
			expect(schema(db), start.name).toEqual(newest);
			expect(db.pragma('foreign_key_check'), start.name).toEqual([]);
			expect(db.pragma('integrity_check', { simple: true }), start.name).toBe('ok');
			expect(db.prepare('SELECT id FROM tabs ORDER BY id').pluck().all(), start.name).toEqual([
				3, 7
			]);
		}
	});

	it('rolls back every migration of an update when one fails, and the version', () => {
		db = new Database(path.join(dir, 'plain.db'));
		const steps = loadMigrations({
			'./migrations/001-a.sql': 'CREATE TABLE a (x);',
			'./migrations/002-b.sql': 'CREATE TABLE b (x);',
			'./migrations/003-broken.sql': 'CREATE TABLE c (x); THIS IS NOT SQL;'
		});
		migrate(db, steps.slice(0, 1));
		expect(() => migrate(db!, steps)).toThrow(/syntax/);
		expect(db.pragma('user_version', { simple: true })).toBe(1);
		expect(tables(db)).toEqual(['a']);
	});

	describe('the copy written before a migration', () => {
		const steps = loadMigrations({
			'./migrations/001-a.sql': 'CREATE TABLE a (x);',
			'./migrations/002-b.sql': 'INSERT INTO a VALUES (2);',
			'./migrations/003-c.sql': 'INSERT INTO a VALUES (3);'
		});
		const files = () => readdirSync(dir).sort();
		/** The version and the rows of a copy. */
		function read(file: string) {
			const copy = new Database(path.join(dir, file), { readonly: true });
			try {
				return {
					version: copy.pragma('user_version', { simple: true }),
					rows: copy.prepare('SELECT x FROM a').pluck().all()
				};
			} finally {
				copy.close();
			}
		}

		it('is what the library was, beside it, the latest one only', () => {
			db = new Database(path.join(dir, 'tabster.db'));
			db.pragma('journal_mode = WAL');
			migrate(db, steps.slice(0, 1));
			db.exec('INSERT INTO a VALUES (1)');
			migrate(db, steps.slice(0, 1));
			// A new library has nothing to keep, one that is up to date neither.
			expect(files().filter((name) => name.includes('before'))).toEqual([]);

			migrate(db, steps.slice(0, 2));
			expect(read('tabster.before-migration-002.db')).toEqual({ version: 1, rows: [1] });
			migrate(db, steps);
			expect(files().filter((name) => !name.startsWith('tabster.db'))).toEqual([
				'tabster.before-migration-003.db'
			]);
			expect(read('tabster.before-migration-003.db')).toEqual({ version: 2, rows: [1, 2] });
		});

		it('of an update that failed is the only one, for the next try too', () => {
			db = new Database(path.join(dir, 'tabster.db'));
			migrate(db, steps.slice(0, 1));
			db.exec('INSERT INTO a VALUES (1)');
			const broken = { version: 3, name: '003-c.sql', sql: 'THIS IS NOT SQL;' };
			for (let start = 0; start < 2; start++) {
				expect(() => migrate(db!, [...steps.slice(0, 2), broken])).toThrow(/syntax/);
				expect(db.pragma('user_version', { simple: true })).toBe(1);
				expect(files()).toEqual(['tabster.before-migration-002.db', 'tabster.db']);
			}
			migrate(db, steps);
			expect(files()).toEqual(['tabster.before-migration-002.db', 'tabster.db']);
			expect(read('tabster.before-migration-002.db')).toEqual({ version: 1, rows: [1] });
		});

		it('is needed: without it nothing is migrated', () => {
			db = new Database(path.join(dir, 'tabster.db'));
			migrate(db, steps.slice(0, 1));
			// A folder in its place, which no file can replace.
			const inTheWay = path.join(dir, 'tabster.before-migration-002.db');
			mkdirSync(path.join(inTheWay, 'x'), { recursive: true });
			expect(() => migrate(db!, steps)).toThrow(
				/^The library was not updated and is as it was: .*tabster\.before-migration-002\.db/
			);
			expect(db.pragma('user_version', { simple: true })).toBe(1);
			expect(files()).toEqual(['tabster.before-migration-002.db', 'tabster.db']);
		});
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

	describe('ids of rows', () => {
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

		it('of playlists and revisions are never handed out twice either', async () => {
			let library = openLibrary(dir);
			try {
				const tab = await add(library, 'one');
				const revise = async (tag: string) =>
					(await addRevision(library, tab, variant('ode-to-joy', tag), { source: 'edit' }))!;
				const newest = await revise('two');
				const list = createPlaylist(library, 'Mine').id;
				await deleteRevision(library, tab, newest.number);
				deletePlaylist(library, list);
				closeLibrary(library);
				library = openLibrary(dir);
				expect((await revise('three')).id).toBeGreaterThan(newest.id);
				expect(createPlaylist(library, 'Mine again').id).toBeGreaterThan(list);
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
});
