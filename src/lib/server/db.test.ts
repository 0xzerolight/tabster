import Database from 'better-sqlite3';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { loadMigrations, migrate, MIGRATIONS, openDatabase, type Db } from './db';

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
