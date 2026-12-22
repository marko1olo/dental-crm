/**
 * Isolated PostgreSQL 18 connection pool & DDL loader for `dente_control_plane`.
 * Strictly Zero-PHI: never shares pool or migrations with clinical `apps/api`.
 */

import { readFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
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

export function getControlPlaneBaselineDdlPath(): string {
	const here = dirname(fileURLToPath(import.meta.url));
	// Works from both `src/db/controlPlanePool.ts` and `dist/db/controlPlanePool.js`.
	return resolve(here, "../../drizzle/0001_control_plane_baseline.sql");
}

export async function loadControlPlaneBaselineDdlSql(): Promise<string> {
	const ddlPath = getControlPlaneBaselineDdlPath();
	return readFile(ddlPath, "utf8");
}

/**
 * Applies `drizzle/0001_control_plane_baseline.sql` idempotently.
 * When `schemaName` is provided, creates the schema if missing and applies DDL strictly inside it.
 */
export async function applyControlPlaneBaselineDdl(
	pool: ControlPlanePgPool,
	options?: { readonly schemaName?: string | undefined },
): Promise<void> {
	const ddlSql = await loadControlPlaneBaselineDdlSql();
	const client = await pool.connect();
	try {
		if (options?.schemaName) {
			const safeSchema = validateControlPlaneSchemaName(options.schemaName);
			await client.query(`CREATE SCHEMA IF NOT EXISTS "${safeSchema}"`);
			await client.query(`SET search_path TO "${safeSchema}"`);
		}
		await client.query(ddlSql);
	} finally {
		client.release();
	}
}
