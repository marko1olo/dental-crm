/**
 * Isolated PostgreSQL 18 connection pool & DDL loader for `dente_control_plane`.
 * Strictly Zero-PHI: never shares pool or migrations with clinical `apps/api`.
 */

import { createHash } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";
import {
	ControlPlaneConfigError,
	createControlPlaneLogger,
	type ControlPlaneLogger,
} from "../types/controlPlaneTypes.js";

const SCHEMA_IDENT_RE = /^[a-z][a-z0-9_]{1,62}$/;

export interface ControlPlanePoolConfig {
	readonly connectionString?: string | undefined;
	readonly isProduction?: boolean | undefined;
	readonly maxConnections?: number | undefined;
	readonly statementTimeoutMs?: number | undefined;
	readonly idleTimeoutMs?: number | undefined;
	/**
	 * Optional isolated schema name (e.g. `cp_test_*` in integration tests) so tests
	 * never pollute `public` of any database. Validated strictly against identifier regex.
	 */
	readonly schemaName?: string | undefined;
	readonly logger?: ControlPlaneLogger | undefined;
}

export function validateControlPlaneSchemaName(schemaName: string): string {
	if (!SCHEMA_IDENT_RE.test(schemaName)) {
		throw new ControlPlaneConfigError(
			"INVALID_SCHEMA_NAME",
			`Invalid control-plane schema identifier: ${schemaName}`,
		);
	}
	return schemaName;
}

export function resolveControlPlaneDatabaseUrl(
	config: {
		readonly connectionString?: string | undefined;
		readonly isProduction?: boolean | undefined;
	},
	env: NodeJS.ProcessEnv = process.env,
): string | null {
	const candidate = (config.connectionString ?? env.CONTROL_PLANE_DATABASE_URL)?.trim();
	if (candidate && candidate.length > 0) {
		return candidate;
	}
	const isProduction =
		config.isProduction ?? env.NODE_ENV?.trim().toLowerCase() === "production";
	if (isProduction) {
		throw new ControlPlaneConfigError(
			"CONTROL_PLANE_DATABASE_URL_REQUIRED",
			"CONTROL_PLANE_DATABASE_URL is mandatory in production mode (fail-closed, zero RAM fallback).",
		);
	}
	return null;
}

export interface ControlPlaneQueryResultRow {
	readonly [column: string]: unknown;
}

export interface ControlPlaneQueryResult<R extends ControlPlaneQueryResultRow = ControlPlaneQueryResultRow> {
	readonly rows: R[];
	readonly rowCount: number | null;
}

export interface ControlPlanePgClient {
	query<R extends ControlPlaneQueryResultRow = ControlPlaneQueryResultRow>(
		text: string,
		values?: readonly unknown[],
	): Promise<ControlPlaneQueryResult<R>>;
	release(err?: Error | boolean): void;
}

export interface ControlPlanePgPool {
	query<R extends ControlPlaneQueryResultRow = ControlPlaneQueryResultRow>(
		text: string,
		values?: readonly unknown[],
	): Promise<ControlPlaneQueryResult<R>>;
	connect(): Promise<ControlPlanePgClient>;
	end(): Promise<void>;
}

export function createControlPlanePool(config: ControlPlanePoolConfig): ControlPlanePgPool {
	const connectionString = resolveControlPlaneDatabaseUrl({
		connectionString: config.connectionString,
		isProduction: true,
	});
	if (!connectionString) {
		throw new ControlPlaneConfigError(
			"CONTROL_PLANE_DATABASE_URL_REQUIRED",
			"CONTROL_PLANE_DATABASE_URL is required to initialize PgControlPlaneRepository.",
		);
	}

	const validatedSchema = config.schemaName
		? validateControlPlaneSchemaName(config.schemaName)
		: null;
	const logger = config.logger ?? createControlPlaneLogger(true);

	const pool = new pg.Pool({
		connectionString,
		max: config.maxConnections ?? 10,
		idleTimeoutMillis: config.idleTimeoutMs ?? 30_000,
		connectionTimeoutMillis: 10_000,
		statement_timeout: config.statementTimeoutMs ?? 15_000,
		options: validatedSchema ? `-c search_path=${validatedSchema}` : undefined,
	});

	pool.on("error", (err) => {
		logger.error(
			{ err: err instanceof Error ? err.message : String(err) },
			"Control plane PG18 pool idle client error",
		);
	});

	return pool;
}

export const CP_MIGRATIONS_LEDGER_TABLE = "_cp_migrations";

export interface ControlPlaneMigrationFile {
	readonly filename: string;
	readonly sql: string;
	readonly sha256: string;
	readonly ordinal: number;
}

export interface ControlPlaneMigrationResult {
	readonly totalFiles: number;
	readonly applied: number;
	readonly skipped: number;
	readonly appliedFiles: readonly string[];
}

export class ControlPlaneMigrationChecksumError extends Error {
	readonly code = "MIGRATION_CHECKSUM_MISMATCH";
	readonly filename: string;
	readonly expectedSha256: string;
	readonly actualSha256: string;

	constructor(filename: string, expectedSha256: string, actualSha256: string) {
		super(
			`Control-plane migration "${filename}" SHA-256 mismatch (expected ${expectedSha256}, got ${actualSha256}). Applied migrations are immutable — create a new 000N_*.sql file instead.`,
		);
		this.name = "ControlPlaneMigrationChecksumError";
		this.filename = filename;
		this.expectedSha256 = expectedSha256;
		this.actualSha256 = actualSha256;
	}
}

export function getControlPlaneMigrationsDir(): string {
	const here = dirname(fileURLToPath(import.meta.url));
	// Works from both `src/db/controlPlanePool.ts` and `dist/db/controlPlanePool.js`.
	return resolve(here, "../../drizzle");
}

export function getControlPlaneBaselineDdlPath(): string {
	return resolve(getControlPlaneMigrationsDir(), "0001_control_plane_baseline.sql");
}

export async function loadControlPlaneBaselineDdlSql(): Promise<string> {
	const ddlPath = getControlPlaneBaselineDdlPath();
	return readFile(ddlPath, "utf8");
}

function sortMigrationFilenames(names: readonly string[]): string[] {
	return [...names].sort((left, right) => {
		const leftNum = Number.parseInt(left, 10);
		const rightNum = Number.parseInt(right, 10);
		if (Number.isNaN(leftNum) || Number.isNaN(rightNum)) {
			return left.localeCompare(right);
		}
		if (leftNum !== rightNum) return leftNum - rightNum;
		return left.localeCompare(right);
	});
}

function hasExecutableSql(sql: string): boolean {
	let i = 0;
	while (i < sql.length) {
		const ch = sql[i];
		const next = sql[i + 1];
		if (ch === "-" && next === "-") {
			const nl = sql.indexOf("\n", i + 2);
			i = nl === -1 ? sql.length : nl + 1;
			continue;
		}
		if (ch === "/" && next === "*") {
			let depth = 1;
			i += 2;
			while (i < sql.length && depth > 0) {
				if (sql[i] === "/" && sql[i + 1] === "*") {
					depth += 1;
					i += 2;
				} else if (sql[i] === "*" && sql[i + 1] === "/") {
					depth -= 1;
					i += 2;
				} else {
					i += 1;
				}
			}
			continue;
		}
		if (ch !== undefined && !/\s/.test(ch)) {
			return true;
		}
		i += 1;
	}
	return false;
}

/**
 * Reads all top-level `*.sql` migrations in numeric order with SHA-256 checksums.
 * Uses async fs APIs (zero readFileSync).
 */
export async function readControlPlaneMigrationFiles(
	migrationsDir: string = getControlPlaneMigrationsDir(),
): Promise<ControlPlaneMigrationFile[]> {
	const entries = await readdir(migrationsDir, { withFileTypes: true });
	const sqlNames = sortMigrationFilenames(
		entries.filter((e) => e.isFile() && e.name.endsWith(".sql")).map((e) => e.name),
	);
	const files: ControlPlaneMigrationFile[] = [];
	for (const filename of sqlNames) {
		const sql = await readFile(join(migrationsDir, filename), "utf8");
		const leadingDigits = /^(\d+)/.exec(filename)?.[1];
		files.push({
			filename,
			sql,
			sha256: createHash("sha256").update(sql, "utf8").digest("hex"),
			ordinal: leadingDigits ? Number.parseInt(leadingDigits, 10) : 0,
		});
	}
	return files;
}

/**
 * Applies `0001..000N` control-plane migrations incrementally using `_cp_migrations` ledger.
 * Guarantees:
 *   - Per-schema session advisory lock (`pg_advisory_lock`) serializing concurrent startups
 *   - One transaction per migration file (strictly sequential — zero Promise.all inside tx)
 *   - Fail-closed SHA-256 verification for every already-applied migration
 *   - Rejection of empty/comment-only migration files
 */
export async function runControlPlaneMigrations(
	pool: ControlPlanePgPool,
	options?: {
		readonly schemaName?: string | undefined;
		readonly migrationsDir?: string | undefined;
		readonly logger?: ControlPlaneLogger | undefined;
	},
): Promise<ControlPlaneMigrationResult> {
	const logger = options?.logger ?? createControlPlaneLogger(true);
	const migrationsDir = options?.migrationsDir ?? getControlPlaneMigrationsDir();
	const files = await readControlPlaneMigrationFiles(migrationsDir);
	if (files.length === 0) {
		throw new ControlPlaneConfigError(
			"CONTROL_PLANE_MIGRATIONS_EMPTY",
			`No .sql migration files found in ${migrationsDir}`,
		);
	}

	const client = await pool.connect();
	let schemaChanged = false;
	let advisoryLockAcquired = false;
	let applied = 0;
	let skipped = 0;
	const appliedFiles: string[] = [];

	try {
		if (options?.schemaName) {
			const safeSchema = validateControlPlaneSchemaName(options.schemaName);
			await client.query(`CREATE SCHEMA IF NOT EXISTS "${safeSchema}"`);
			await client.query(`SET search_path TO "${safeSchema}"`);
			schemaChanged = true;
		}

		await client.query(
			`SELECT pg_advisory_lock(hashtext('dente_cp_migrations_v1:' || current_schema()))`,
		);
		advisoryLockAcquired = true;

		await client.query(`
			CREATE TABLE IF NOT EXISTS "${CP_MIGRATIONS_LEDGER_TABLE}" (
				"filename" text PRIMARY KEY,
				"sha256" text NOT NULL,
				"applied_at" timestamptz NOT NULL DEFAULT now()
			);
		`);

		const ledgerRes = await client.query<{
			filename: string;
			sha256: string;
		}>(`SELECT "filename", "sha256" FROM "${CP_MIGRATIONS_LEDGER_TABLE}"`);
		const ledger = new Map<string, string>();
		for (const row of ledgerRes.rows) {
			const fn = Reflect.get(row, "filename");
			const hash = Reflect.get(row, "sha256");
			if (typeof fn === "string" && typeof hash === "string") {
				ledger.set(fn, hash);
			}
		}

		for (const migration of files) {
			const recordedSha = ledger.get(migration.filename);
			if (recordedSha !== undefined) {
				if (recordedSha !== migration.sha256) {
					throw new ControlPlaneMigrationChecksumError(
						migration.filename,
						recordedSha,
						migration.sha256,
					);
				}
				skipped += 1;
				continue;
			}

			if (!hasExecutableSql(migration.sql)) {
				throw new ControlPlaneConfigError(
					"CONTROL_PLANE_MIGRATION_EMPTY_SQL",
					`Control-plane migration "${migration.filename}" contains no executable SQL statements.`,
				);
			}

			await client.query("BEGIN");
			try {
				await client.query(migration.sql);
				await client.query(
					`INSERT INTO "${CP_MIGRATIONS_LEDGER_TABLE}" ("filename", "sha256") VALUES ($1, $2)`,
					[migration.filename, migration.sha256],
				);
				await client.query("COMMIT");
				applied += 1;
				appliedFiles.push(migration.filename);
			} catch (err) {
				try {
					await client.query("ROLLBACK");
				} catch (rollbackErr) {
					logger.error(
						{
							filename: migration.filename,
							err: rollbackErr instanceof Error ? rollbackErr.message : String(rollbackErr),
						},
						"Control-plane migration ROLLBACK failed",
					);
				}
				throw err;
			}
		}

		return {
			totalFiles: files.length,
			applied,
			skipped,
			appliedFiles,
		};
	} finally {
		if (advisoryLockAcquired) {
			try {
				await client.query(
					`SELECT pg_advisory_unlock(hashtext('dente_cp_migrations_v1:' || current_schema()))`,
				);
			} catch (unlockErr) {
				logger.warn(
					{ err: unlockErr instanceof Error ? unlockErr.message : String(unlockErr) },
					"Failed to release control-plane migration advisory lock",
				);
			}
		}
		if (schemaChanged) {
			try {
				await client.query("RESET search_path");
			} catch (resetErr) {
				logger.warn(
					{ err: resetErr instanceof Error ? resetErr.message : String(resetErr) },
					"Failed to reset search_path after control-plane migrations",
				);
			}
		}
		client.release();
	}
}

/**
 * Backward-compatible alias applying all incremental control-plane migrations (`0001..000N`)
 * through `_cp_migrations`.
 */
export async function applyControlPlaneBaselineDdl(
	pool: ControlPlanePgPool,
	options?: { readonly schemaName?: string | undefined },
): Promise<void> {
	await runControlPlaneMigrations(pool, options);
}
