import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';

/** One SQL file from migrations/, named like 0004_proposals.sql. */
export interface Migration {
  readonly version: number;
  readonly name: string;
  readonly sql: string;
  /** SHA-256 of the file, so an applied migration that was later edited is caught. */
  readonly checksum: string;
}

export const MIGRATION_ERROR_CODES = [
  'migration_name_invalid',
  'migration_sequence_gap',
  'migration_changed',
  'migration_unknown',
] as const;

export type MigrationErrorCode = (typeof MIGRATION_ERROR_CODES)[number];

/** Why the migration files or the database's record of them can't be trusted. */
export class MigrationError extends Error {
  override readonly name = 'MigrationError';
  readonly code: MigrationErrorCode;
  /** The file concerned, such as 0004_proposals.sql. */
  readonly migration: string;

  constructor(code: MigrationErrorCode, migration: string) {
    super(`${code}: ${migration}`);
    this.code = code;
    this.migration = migration;
  }
}

const FILE_NAME = /^(\d{4})_[a-z0-9_]+\.sql$/;

export const MIGRATIONS_DIR = new URL('../../migrations/', import.meta.url);

export function checksumOf(sql: string): string {
  return createHash('sha256').update(sql, 'utf8').digest('hex');
}

/** Builds the list from file names and contents, in order, numbered 1, 2, 3 with no gaps. */
export function toMigrations(files: ReadonlyArray<{ name: string; sql: string }>): Migration[] {
  const sorted = [...files].sort((a, b) => (a.name < b.name ? -1 : 1));
  return sorted.map(({ name, sql }, index) => {
    const match = FILE_NAME.exec(name);
    if (match === null) throw new MigrationError('migration_name_invalid', name);
    const version = Number(match[1]);
    if (version !== index + 1) throw new MigrationError('migration_sequence_gap', name);
    return { version, name, sql, checksum: checksumOf(sql) };
  });
}

/** Every .sql file in the directory, in order. */
export function loadMigrations(dir: URL = MIGRATIONS_DIR): Migration[] {
  const names = readdirSync(dir).filter((name) => name.endsWith('.sql'));
  return toMigrations(
    names.map((name) => ({ name, sql: readFileSync(new URL(name, dir), 'utf8') })),
  );
}
