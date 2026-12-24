import Database from 'better-sqlite3';
import { readdirSync, rmSync } from 'node:fs';
import path from 'node:path';
import { noteNumber, tuningName, tuningNoteName } from '#lib/music.js';
import { replaceFile } from './blobs';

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

/** Writes a consistent copy of the open database to a file, whole or not at all. */
export function copyDatabase(db: Db, target: string): void {
	replaceFile(target, (temporary) => {
		db.prepare('VACUUM INTO ?').run(temporary);
	});
}

/** "tabster.before-migration-013.db": the library as it was before migration 13. */
const copyName = (stem: string, version: number | string) =>
	`${stem}.before-migration-${String(version).padStart(3, '0')}.db`;

/**
 * Keeps the database as it is in a copy beside it, for going back to the
 * version of Tabster that made it. Returns what removes the older copies, for
 * when the migrations went through: until then the owner may need one of them.
 */
function keepCopy(db: Db, version: number): () => void {
	const { dir, name } = path.parse(db.name);
	const copy = path.join(dir, copyName(name, version));
	try {
		copyDatabase(db, copy);
	} catch (error) {
		throw new Error(
			`The library was not updated and is as it was: a copy of it could not be written to ${copy} ` +
				`(${error instanceof Error ? error.message : String(error)}). ` +
				'Make sure the folder can be written to and the disk has room, then start Tabster again.',
			{ cause: error }
		);
	}
	return () => {
		for (const file of readdirSync(dir)) {
			const other = /\.before-migration-(\d+)\.db$/.exec(file)?.[1];
			if (other && file === copyName(name, other) && Number(other) !== version) {
				rmSync(path.join(dir, file));
			}
		}
	};
}

/**
 * Brings the database up to the newest migration. `PRAGMA user_version` holds
 * the number of the last migration applied. All that are missing run in one
 * transaction together with the version bump: when one fails, the database
 * stays at the version it had, and the next start tries again from there. A
 * database that already holds a library is copied first. Returns the resulting
 * version.
 */
export function migrate(db: Db, migrations: Migration[] = MIGRATIONS): number {
	const current = db.pragma('user_version', { simple: true }) as number;
	const latest = migrations.at(-1)?.version ?? 0;
	if (current > latest) {
		throw new Error(
			`The database is at schema version ${current}, newer than this version of Tabster knows (${latest})`
		);
	}
	if (current === latest) return latest;
	const dropOlderCopies = current > 0 ? keepCopy(db, current + 1) : () => {};
	db.transaction(() => {
		for (const { version, sql } of migrations) if (version > current) db.exec(sql);
		db.pragma(`user_version = ${latest}`);
	})();
	dropOlderCopies();
	return latest;
}

/** SQL for the id of a new row in a table whose ids are never reused (migrations 011 and 014). */
export const nextId = (table: 'tabs' | 'audio_sources' | 'playlists' | 'revisions') =>
	`(SELECT id + 1 FROM last_ids WHERE table_name = '${table}')`;

/**
 * Letters Unicode does not split into a letter and a mark (a stroke, joined
 * ones), and the sigma that lower case gives the end of a Greek word.
 */
const PLAIN_LETTERS: Record<string, string> = {
	ø: 'o',
	ł: 'l',
	đ: 'd',
	ð: 'd',
	þ: 'th',
	æ: 'ae',
	œ: 'oe',
	ß: 'ss',
	ς: 'σ'
};

/**
 * What a name sorts by and is searched in: lower case, without accents, so
 * "Ärzte" comes under A, and with full-width letters as ordinary ones. The
 * marks that make another Japanese letter (ガ, パ) stay. SQL has it as
 * `plain_text(text)`; for queries only, never in the schema, which must stay
 * readable without it.
 */
export function plainText(text: string): string {
	return text
		.normalize('NFKD')
		.replace(/[^\P{M}\u3099\u309a]+/gu, '')
		.normalize('NFC')
		.toLowerCase()
		.replace(/[øłđðþæœßς]/g, (letter) => PLAIN_LETTERS[letter]);
}

/** The strings of a tuning as `tracks.tuning` has them ("E2 A2 D3 G3 B3 E4"), as MIDI notes. */
const stringsOf = (tuning: string) => tuning.split(' ').map(noteNumber);

/** Opens (creating if needed) the SQLite file, with the functions queries and migrations use. */
export function connect(file: string): Db {
	const db = new Database(file);
	try {
		db.pragma('journal_mode = WAL');
		// WAL makes NORMAL safe: a power loss can drop the last commits, never corrupt.
		db.pragma('synchronous = NORMAL');
		db.pragma('foreign_keys = ON');
		db.pragma('busy_timeout = 5000');
		const pure = { deterministic: true, directOnly: true };
		db.function('plain_text', pure, plainText);
		db.function('nfc', pure, (text: string) => text.normalize('NFC'));
		db.function('name_tuning', pure, (tuning: string) => tuningName(stringsOf(tuning)));
		db.function('respell_tuning', pure, (tuning: string) => {
			const strings = stringsOf(tuning);
			return strings.map(tuningNoteName(strings)).join(' ');
		});
	} catch (error) {
		db.close();
		throw error;
	}
	return db;
}

/** Opens (creating if needed) the SQLite file and migrates it. */
export function openDatabase(file: string): Db {
	const db = connect(file);
	try {
		migrate(db);
	} catch (error) {
		db.close();
		throw error;
	}
	return db;
}
