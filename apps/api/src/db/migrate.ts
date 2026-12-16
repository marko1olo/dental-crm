/**
 * migrate.ts — DENTE CRM Database Migration Engine.
 *
 * Supports Dual Mode:
 * 1. Single-Baseline Fast Init: Spins up clean PostgreSQL 18 installations in <2s
 *    using 0000_canonical_baseline.sql (all tables, enums, indexes, partitions,
 *    hash-chain/sync triggers, views, and FORCE RLS policies through 0314).
 * 2. Incremental Migration: Safely supports existing databases (with historical
 *    migrations 0000..0314 in _dente_migrations) and rolls forward incremental
 *    patches (>0314) without conflict or checksum mismatch.
 */

import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";
import { loadAdditionalServerEnv } from "../env/loadServerEnv.js";
import { createApiLogger, safeLogError } from "../observability/index.js";
import { carriesConcurrently, splitSqlStatements } from "../scripts/sqlStatements.js";

loadAdditionalServerEnv();
const logger = createApiLogger("migrate");

const DEFAULT_MIGRATIONS_DIR = path.resolve(
	path.dirname(fileURLToPath(import.meta.url)),
	"../../drizzle",
);
const LEDGER_TABLE = "_dente_migrations";
const STATEMENT_BREAKPOINT = /-->\s*statement-breakpoint/gi;
const NO_TRANSACTION_MARKER = /^\s*--\s*no-transaction(?:\s|$)/i;
export const CANONICAL_BASELINE_FILE = "0000_canonical_baseline.sql";
export const SQUASHED_THRESHOLD = 314; // Baseline covers all schema migrations up to 0314
export const ARCHIVE_CATCHUP_MIN_NUM = 204; // Oldest ledger head the _archive catch-up can roll forward

/**
 * Fail-fast guard for pre-squash databases (ROT-025, audit 2026-12-15).
 * A ledger stopped below ARCHIVE_CATCHUP_MIN_NUM without the canonical
 * baseline cannot be rolled forward automatically: marking the baseline
 * would silently skip every table created only by migrations 0205-0314.
 * Databases that already carry the baseline are safe (schema through 0314
 * is present) and pass this guard at any ledger head.
 */
export function assertExistingDbCanRollForward(maxLedgerNum: number, hasCanonicalBaseline: boolean): void {
	if (!hasCanonicalBaseline && maxLedgerNum < ARCHIVE_CATCHUP_MIN_NUM) {
		throw new Error(
			`[migrate:dual-mode] Существующая БД остановилась на миграции ${maxLedgerNum} (<0204) и не содержит канонический baseline (${CANONICAL_BASELINE_FILE}). Автоматический catch-up для ledger <0204 не поддержан: пометка baseline без исполнения DDL молча потеряла бы таблицы, созданные только миграциями 0205-0314. Восстановите БД из бэкапа актуальной схемы либо выполните инкрементальные миграции из drizzle/_archive вручную по порядку, затем повторите db:migrate.`,
		);
	}
}

export interface MigrationFile {
	name: string;
	sql: string;
	checksum: string;
	migrationNumber: number;
}

export interface MigrationOptions {
	dryRun?: boolean | undefined;
	baseline?: boolean | undefined;
	strict?: boolean | undefined;
	mode?: "auto" | "baseline-fast" | "incremental" | undefined;
	connectionString?: string | undefined;
	migrationsDir?: string | undefined;
}

export interface MigrationResult {
	totalFiles: number;
	applied: number;
	skipped: number;
	changed: number;
	modeUsed: "baseline-fast" | "incremental" | "existing-compatible";
	durationMs: number;
}

function sortMigrationFiles(names: readonly string[]): string[] {
	return [...names].sort((left, right) => {
		const leftNumber = Number.parseInt(left, 10);
		const rightNumber = Number.parseInt(right, 10);
		if (Number.isNaN(leftNumber) || Number.isNaN(rightNumber)) {
			return left.localeCompare(right);
		}
		if (leftNumber !== rightNumber) return leftNumber - rightNumber;
		return left.localeCompare(right);
	});
}

function readMigrationsFromDir(dir: string): MigrationFile[] {
	return sortMigrationFiles(
		readdirSync(dir).filter((name) => name.endsWith(".sql")),
	).map((name) => {
		const sql = readFileSync(path.join(dir, name), "utf8");
		const num = Number.parseInt(name, 10);
		return {
			name,
			sql,
			checksum: createHash("sha256").update(sql).digest("hex"),
			migrationNumber: Number.isNaN(num) ? 0 : num,
		};
	});
}

export function readMigrationFiles(
	migrationsDir: string = DEFAULT_MIGRATIONS_DIR,
): MigrationFile[] {
	return readMigrationsFromDir(migrationsDir);
}

// S57/M4: деструктивная DDL обязана быть видимой в выводе мигратора.
// Прецедент 0316: DROP TABLE ... CASCADE по 30 таблицам без backup-дампа,
// включая кассовый леджер (cash_ledger). Свежая база создаёт их в baseline
// 0000, затем 0316 удаляет — это их задокументированный lifetime (см.
// drizzle/README.md). На обновляемой базе 0316 безвозвратно удаляет строки.
const DESTRUCTIVE_TABLE_DROP = /DROP\s+TABLE\s+(?:IF\s+EXISTS\s+)?"?([a-zA-Z0-9_]+)"?/gi;

export function listDroppedTables(sql: string): string[] {
	const seen = new Set<string>();
	for (const match of sql.matchAll(DESTRUCTIVE_TABLE_DROP)) {
		const table = match[1];
		if (table) seen.add(table);
	}
	return [...seen];
}

function warnAboutDestructiveMigrations(pending: readonly MigrationFile[]): void {
	const destructive = pending
		.map((m) => ({ name: m.name, tables: listDroppedTables(m.sql) }))
		.filter((d) => d.tables.length > 0);
	if (destructive.length === 0) return;
	process.stderr.write(
		`[migrate] ВНИМАНИЕ, ДЕСТРУКТИВНАЯ DDL: ${destructive.length} из ${pending.length} новых миграций удаляют таблицы (DROP TABLE ... CASCADE):\n`,
	);
	for (const d of destructive) {
		process.stderr.write(
			`[migrate]   ${d.name}: ${d.tables.join(", ")}\n`,
		);
	}
	process.stderr.write(
		"[migrate]   Данные удаляются БЕЗВОЗВРАТНО: down-путей в реестре нет, backup-таблиц миграции не создают.\n" +
		"[migrate]   Обязательный ритуал релиза (drizzle/README.md): перед db:migrate снять backup-дамп базы (WAL-G / pg_dump).\n" +
		"[migrate]   Если среди удаляемых таблиц есть живые данные (напр. cash_ledger, cash_shifts) — СТОП: сверься с Runbook 06_* до продолжения.\n",
	);
}

function readArchiveCatchUpFiles(
	migrationsDir: string,
	minExclusive: number,
	maxInclusive: number,
	ledger: ReadonlyMap<string, string>,
): MigrationFile[] {
	const archiveDir = path.join(migrationsDir, "_archive");
	if (!existsSync(archiveDir)) return [];
	return readMigrationsFromDir(archiveDir).filter(
		(m) =>
			!ledger.has(m.name) &&
			m.migrationNumber > minExclusive &&
			m.migrationNumber <= maxInclusive,
	);
}

function maxAppliedMigrationNumber(ledger: ReadonlyMap<string, string>): number {
	let maxNum = 0;
	for (const name of ledger.keys()) {
		const num = Number.parseInt(name, 10);
		if (!Number.isNaN(num) && num > maxNum) {
			maxNum = num;
		}
	}
	return maxNum;
}

function statementsOf(migration: MigrationFile, noTransaction: boolean): string[] {
	if (noTransaction) return splitSqlStatements(migration.sql);
	const parts = migration.sql
		.split(STATEMENT_BREAKPOINT)
		.map((part) => part.trim())
		.filter(Boolean);
	return parts.length > 0 ? parts : [];
}

function isNoTransaction(migration: MigrationFile): boolean {
	const firstLine = migration.sql.split(/\r?\n/)[0] ?? "";
	return NO_TRANSACTION_MARKER.test(firstLine);
}

function assertNoConcurrentInTransaction(migration: MigrationFile): void {
	if (carriesConcurrently(migration.sql)) {
		throw new Error(
			`[migrate] КОНФЛИКТ: ${migration.name} содержит CONCURRENTLY, но не помечен ` +
				`'-- no-transaction'. CREATE INDEX CONCURRENTLY нельзя использовать ` +
				`внутри транзакции. Добавьте '-- no-transaction' в первую строку файла.`,
		);
	}
}

function assertMigrationsAreApplicable(pending: MigrationFile[]): void {
	for (const migration of pending) {
		const noTx = isNoTransaction(migration);
		if (!noTx) assertNoConcurrentInTransaction(migration);
		if (statementsOf(migration, noTx).length === 0) {
			throw new Error(
				`[migrate] ПУСТО: в ${migration.name} нет ни одного SQL-выражения. ` +
					`Файл был бы отмечен применённым, не изменив базу.`,
			);
		}
	}
}

export async function ensureLedger(client: pg.PoolClient | pg.Client): Promise<void> {
	await client.query(`
		CREATE TABLE IF NOT EXISTS "${LEDGER_TABLE}" (
			"name" text PRIMARY KEY,
			"checksum" text NOT NULL,
			"applied_at" timestamp with time zone NOT NULL DEFAULT now()
		);
	`);
}

export async function readLedger(
	client: pg.PoolClient | pg.Client,
): Promise<Map<string, string>> {
	const result = await client.query<{ name: string; checksum: string }>(
		`SELECT "name", "checksum" FROM "${LEDGER_TABLE}"`,
	);
	return new Map(result.rows.map((row) => [row.name, row.checksum]));
}

export async function runMigrations(
	options: MigrationOptions = {},
): Promise<MigrationResult> {
	const startTime = Date.now();
	const connectionString = options.connectionString || process.env.DATABASE_URL;
	if (!connectionString) {
		throw new Error("[migrate] DATABASE_URL не задан. Укажите его в .env");
	}

	const migrationsDir = options.migrationsDir ?? DEFAULT_MIGRATIONS_DIR;
	const migrations = readMigrationFiles(migrationsDir);
	if (migrations.length === 0) {
		throw new Error(`[migrate] В ${migrationsDir} нет ни одного .sql файла.`);
	}

	const pool = new pg.Pool({ connectionString });
	const client = await pool.connect();

	let applied = 0;
	let skipped = 0;
	let changed = 0;
	let modeUsed: "baseline-fast" | "incremental" | "existing-compatible" = "incremental";
	let advisoryLockAcquired = false;
	const freshlyApplied = new Set<string>();

	const executeSingleMigration = async (migration: MigrationFile): Promise<void> => {
		const noTx = isNoTransaction(migration);
		const statements = statementsOf(migration, noTx);

		if (noTx) {
			for (const statement of statements) {
				await client.query(statement);
			}
			await client.query(
				`INSERT INTO "${LEDGER_TABLE}" ("name", "checksum") VALUES ($1, $2) ON CONFLICT ("name") DO UPDATE SET "checksum" = EXCLUDED."checksum"`,
				[migration.name, migration.checksum],
			);
			applied += 1;
			process.stdout.write(`[migrate] применён (no-tx): ${migration.name}\n`);
			return;
		}

		await client.query("BEGIN;");
		try {
			for (const statement of statements) {
				await client.query(statement);
			}
			await client.query(
				`INSERT INTO "${LEDGER_TABLE}" ("name", "checksum") VALUES ($1, $2) ON CONFLICT ("name") DO UPDATE SET "checksum" = EXCLUDED."checksum"`,
				[migration.name, migration.checksum],
			);
			await client.query("COMMIT;");
			applied += 1;
			process.stdout.write(`[migrate] применён: ${migration.name}\n`);
		} catch (error) {
			await client.query("ROLLBACK;");
			throw error;
		}
	};

	try {
		// Миграции могут выполнять DDL и тяжёлый baseline: снимаем глобальный statement_timeout на сессию мигратора.
		await client.query("SET statement_timeout = '0'");
		await client.query("SET lock_timeout = '30000'");
		// Сериализуем конкурентные вызовы runMigrations() между процессами/репликами через advisory lock.
		await client.query("SELECT pg_advisory_lock(hashtext('dente_schema_migrations_v1'))");
		advisoryLockAcquired = true;

		await ensureLedger(client);
		const ledger = await readLedger(client);

		const canonicalBaseline = migrations.find((m) => m.name === CANONICAL_BASELINE_FILE);
		const hasExistingHistory = ledger.size > 0;
		const isFreshDb = ledger.size === 0;

		// ── DUAL-MODE DETECTION ───────────────────────────────────────────
		// Scenario 1: Fresh Database -> Fast Baseline Init
		if (isFreshDb && canonicalBaseline && options.mode !== "incremental") {
			modeUsed = "baseline-fast";
			process.stdout.write(
				`[migrate:dual-mode] Обнаружена чистая БД. Применяем единый канонический baseline (${CANONICAL_BASELINE_FILE})...\n`,
			);

			if (options.dryRun) {
				process.stdout.write(`[migrate] будет применён fast-baseline: ${CANONICAL_BASELINE_FILE}\n`);
				applied += 1;
				freshlyApplied.add(canonicalBaseline.name);
				ledger.set(canonicalBaseline.name, canonicalBaseline.checksum);
			} else {
				assertMigrationsAreApplicable([canonicalBaseline]);
				await client.query("BEGIN;");
				try {
					const statements = statementsOf(canonicalBaseline, isNoTransaction(canonicalBaseline));
					for (const statement of statements) {
						await client.query(statement);
					}

					await client.query(
						`INSERT INTO "${LEDGER_TABLE}" ("name", "checksum") VALUES ($1, $2) ON CONFLICT ("name") DO UPDATE SET "checksum" = EXCLUDED."checksum", "applied_at" = now()`,
						[canonicalBaseline.name, canonicalBaseline.checksum],
					);

					await client.query("COMMIT;");
					applied += 1;
					freshlyApplied.add(canonicalBaseline.name);
					ledger.set(canonicalBaseline.name, canonicalBaseline.checksum);
					process.stdout.write("[migrate:dual-mode] Канонический baseline успешно применён.\n");
				} catch (error) {
					await client.query("ROLLBACK;");
					throw error;
				}
			}
		} else if (hasExistingHistory && canonicalBaseline) {
			// Scenario 2: Existing Database
			let maxLedgerNum = maxAppliedMigrationNumber(ledger);

			// ROT-025: БД с ledger <0204 без baseline — громкий fail-fast вместо молчаливой потери таблиц 0205-0314.
			assertExistingDbCanRollForward(maxLedgerNum, ledger.has(CANONICAL_BASELINE_FILE));

			// Если старая база остановилась между 0204 и SQUASHED_THRESHOLD (напр. 0308),
			// аккуратно донакатываем недостающие инкрементальные миграции из _archive перед фиксацией v1.0 baseline.
			if (maxLedgerNum >= ARCHIVE_CATCHUP_MIN_NUM && maxLedgerNum < SQUASHED_THRESHOLD) {
				const catchUp = readArchiveCatchUpFiles(
					migrationsDir,
					maxLedgerNum,
					SQUASHED_THRESHOLD,
					ledger,
				);
				if (catchUp.length > 0) {
					assertMigrationsAreApplicable(catchUp);
					for (const archMigration of catchUp) {
						if (options.dryRun) {
							process.stdout.write(`[migrate] будет доприменён (archive): ${archMigration.name}\n`);
							applied += 1;
							freshlyApplied.add(archMigration.name);
							ledger.set(archMigration.name, archMigration.checksum);
						} else if (options.baseline) {
							await client.query(
								`INSERT INTO "${LEDGER_TABLE}" ("name", "checksum") VALUES ($1, $2) ON CONFLICT DO NOTHING`,
								[archMigration.name, archMigration.checksum],
							);
							applied += 1;
							freshlyApplied.add(archMigration.name);
							ledger.set(archMigration.name, archMigration.checksum);
						} else {
							await executeSingleMigration(archMigration);
							freshlyApplied.add(archMigration.name);
							ledger.set(archMigration.name, archMigration.checksum);
						}
					}
					maxLedgerNum = maxAppliedMigrationNumber(ledger);
				}
			}

			if (!ledger.has(CANONICAL_BASELINE_FILE)) {
				modeUsed = "existing-compatible";
				process.stdout.write(
					`[migrate:dual-mode] Обнаружена существующая БД (${ledger.size} миграций). Канонический baseline (${CANONICAL_BASELINE_FILE}) синхронизирован со схемой.\n`,
				);
				if (!options.dryRun && !options.baseline) {
					await client.query(
						`INSERT INTO "${LEDGER_TABLE}" ("name", "checksum") VALUES ($1, $2) ON CONFLICT DO NOTHING`,
						[canonicalBaseline.name, canonicalBaseline.checksum],
					);
				}
				ledger.set(canonicalBaseline.name, canonicalBaseline.checksum);
			} else if (
				ledger.get(CANONICAL_BASELINE_FILE) !== canonicalBaseline.checksum &&
				maxLedgerNum >= SQUASHED_THRESHOLD
			) {
				// База уже содержит все инкрементальные миграции до SQUASHED_THRESHOLD,
				// поэтому обновление checksum squashed baseline безопасно и идемпотентно.
				modeUsed = "existing-compatible";
				process.stdout.write(
					`[migrate:dual-mode] Обнаружена существующая БД (head #${maxLedgerNum} >= #${SQUASHED_THRESHOLD}). Обновляем метаданные baseline (${CANONICAL_BASELINE_FILE}) без повторного DDL.\n`,
				);
				if (!options.dryRun && !options.baseline) {
					await client.query(
						`UPDATE "${LEDGER_TABLE}" SET "checksum" = $2 WHERE "name" = $1`,
						[canonicalBaseline.name, canonicalBaseline.checksum],
					);
				}
				ledger.set(canonicalBaseline.name, canonicalBaseline.checksum);
			}
		}

		// Pending list based on synced ledger
		const pending = migrations.filter((m) => !ledger.has(m.name));

		assertMigrationsAreApplicable(pending);
		warnAboutDestructiveMigrations(pending);

		for (const migration of migrations) {
			if (freshlyApplied.has(migration.name)) {
				continue;
			}
			const known = ledger.get(migration.name);

			if (known !== undefined) {
				skipped += 1;
				if (known !== migration.checksum) {
					changed += 1;
					process.stderr.write(
						`[migrate] ИЗМЕНЁН ПОСЛЕ ПРИМЕНЕНИЯ: ${migration.name}. ` +
							"Правка применённой миграции не догоняет базу — заведите новый файл.\n",
					);
				}
				continue;
			}

			if (options.dryRun) {
				process.stdout.write(`[migrate] будет применён: ${migration.name}\n`);
				applied += 1;
				continue;
			}

			if (options.baseline) {
				await client.query(
					`INSERT INTO "${LEDGER_TABLE}" ("name", "checksum") VALUES ($1, $2)`,
					[migration.name, migration.checksum],
				);
				applied += 1;
				continue;
			}

			await executeSingleMigration(migration);
		}

		const durationMs = Date.now() - startTime;
		const verb = options.dryRun ? "к применению" : options.baseline ? "отмечено" : "применено";
		process.stdout.write(
			`[migrate] Готово. Всего файлов: ${migrations.length}, ${verb}: ${applied}, уже было: ${skipped} (${(durationMs / 1000).toFixed(2)}s).\n`,
		);

		return {
			totalFiles: migrations.length,
			applied,
			skipped,
			changed,
			modeUsed,
			durationMs,
		};
	} finally {
		if (advisoryLockAcquired) {
			try {
				await client.query("SELECT pg_advisory_unlock(hashtext('dente_schema_migrations_v1'))");
			} catch (unlockError: unknown) {
				logger.warn(
					{ err: unlockError },
					"Failed to explicitly release migration advisory lock before closing client",
				);
			}
		}
		client.release();
		await pool.end();
	}
}
