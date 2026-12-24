import Database from 'better-sqlite3';
import path from 'node:path';

export type Db = Database.Database;

export interface Migration {
	version: number;
	name: string;
	sql: string;
}

/**
 * Orders migration files by the number their name starts with
 * (`001-library.sql` is version 1) and checks they run 1, 2, 3... without gaps.
 */
export function loadMigrations(files: Record<string, string>): Migration[] {
	const migrations = Object.entries(files)
		.map(([file, sql]) => {
			const name = path.basename(file);
			const match = /^(\d+)-[\w-]+\.sql$/.exec(name);
			if (!match) throw new Error(`Migration file ${name} must be named <number>-<name>.sql`);
			return { version: Number(match[1]), name, sql };
		})
		.sort((a, b) => a.version - b.version);
	migrations.forEach((migration, index) => {
		if (migration.version !== index + 1) {
			throw new Error(
				`Migrations must be numbered 1, 2, 3... without gaps; found ${migration.name}`
			);
		}
	});
	return migrations;
}

/** The schema migrations shipped with this build, oldest first. */
export const MIGRATIONS = loadMigrations(
	import.meta.glob<string>('./migrations/*.sql', { query: '?raw', import: 'default', eager: true })
);

/**
 * Brings the database up to the newest migration. `PRAGMA user_version` holds
 * the number of the last migration applied; each migration runs in its own
 * transaction together with the version bump. Returns the resulting version.
 */
export function migrate(db: Db, migrations: Migration[] = MIGRATIONS): number {
	const current = db.pragma('user_version', { simple: true }) as number;
	const latest = migrations.at(-1)?.version ?? 0;
	if (current > latest) {
		throw new Error(
			`The database is at schema version ${current}, newer than this version of Tabster knows (${latest})`
		);
	}
	for (const migration of migrations) {
		if (migration.version <= current) continue;
		db.transaction(() => {
			db.exec(migration.sql);
			db.pragma(`user_version = ${migration.version}`);
		})();
	}
	return latest;
}

/** SQL for the id of a new row in a table whose ids are never reused (migration 011). */
export const nextId = (table: 'tabs' | 'audio_sources') =>
	`(SELECT id + 1 FROM last_ids WHERE table_name = '${table}')`;

/** Letters with a stroke, and joined ones: Unicode does not split them into a letter and a mark. */
const PLAIN_LETTERS: Record<string, string> = {
	ø: 'o',
	ł: 'l',
	đ: 'd',
	ð: 'd',
	þ: 'th',
	æ: 'ae',
	œ: 'oe',
	ß: 'ss'
};

/**
 * What a name sorts by: lower case, without accents, so "Ärzte" comes under A.
 * SQL has it as `sort_key(text)`; for ORDER BY only, never in the schema, which
 * must stay readable without it.
 */
function sortKey(text: string): string {
	return text
		.normalize('NFKD')
		.replace(/\p{M}+/gu, '')
		.toLowerCase()
		.replace(/[øłđðþæœß]/g, (letter) => PLAIN_LETTERS[letter]);
}

/** Opens (creating if needed) the SQLite file and migrates it. */
export function openDatabase(file: string): Db {
	const db = new Database(file);
	try {
		db.pragma('journal_mode = WAL');
		// WAL makes NORMAL safe: a power loss can drop the last commits, never corrupt.
		db.pragma('synchronous = NORMAL');
		db.pragma('foreign_keys = ON');
		db.pragma('busy_timeout = 5000');
		db.function('sort_key', { deterministic: true, directOnly: true }, sortKey);
		migrate(db);
	} catch (error) {
		db.close();
		throw error;
	}
	return db;
}
