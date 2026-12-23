import { AsyncLocalStorage } from "node:async_hooks";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import { drizzle } from "drizzle-orm/node-postgres";
import pg from "pg";
import { loadAdditionalServerEnv } from "../env/loadServerEnv.js";
import { getHddDbPoolConfig } from "../lib/hddPerformanceConfig.js";
import { registerMoneyTypeParsers } from "./moneyTypeParsers.js";
import * as schema from "./schema.js";
import { createApiLogger, safeLogError } from "../observability/logger.js";
import {
	extractSqlTextFromQueryArgs,
	getDbTelemetryStore,
	recordExecutedDbQuery,
} from "../observability/dbTelemetry.js";

const logger = createApiLogger("dbPoolClient");

/**
 * Раньше здесь стоял голый `import "dotenv/config"`, который читает .env только
 * из текущего каталога. При запуске из apps/api это apps/api/.env, где
 * DATABASE_URL нет — он лежит в .env корня репозитория. Загрузчик проекта
 * умеет подниматься на два уровня вверх, им же пользуется db:migrate.
 */
loadAdditionalServerEnv();

/**
 * Адрес базы берётся только из окружения.
 *
 * ЗАЧЕМ БЕЗ ЗНАЧЕНИЯ ПО УМОЛЧАНИЮ: раньше здесь стояло
 * `?? "postgres://dental:dental@127.0.0.1:5432/dental_crm"` — учётные данные
 * прямо в коде, что запрещено правилом об анти-хардкоде. Хуже другое: при
 * незаданном DATABASE_URL приложение молча уходило на локальный адрес и падало
 * позже, на первом же запросе, сообщением про несуществующее отношение. Лучше
 * не стартовать вовсе и сразу сказать, чего не хватает.
 */
export function requireDatabaseUrl(): string {
	const url = process.env.DATABASE_URL;
	if (!url || url.trim() === "") {
		throw new Error(
			"DATABASE_URL не задан. Укажите строку подключения к PostgreSQL в .env — тот же адрес использует npm run db:migrate.",
		);
	}
	return url;
}

/*
 * Разбор денежных типов включается до создания пула. Без него numeric-колонки
 * приходят строками: суммы склеиваются вместо сложения, сравниваются как текст,
 * а схемы z.number() отвергают верные данные. Подробнее — в moneyTypeParsers.ts.
 */
registerMoneyTypeParsers();

const DEFAULT_LOCK_TIMEOUT_MS = 5000;
const DEFAULT_IDLE_IN_TX_TIMEOUT_MS = 25000;

export const PG_PLAN_CACHE_MODE = "force_custom_plan" as const;

export type DenteDeploymentMode = "cloud_saas" | "server_host" | "solo_local";

export function isPgBouncerTransactionMode(
	env: NodeJS.ProcessEnv = process.env,
): boolean {
	if (env.PGBOUNCER_TRANSACTION_MODE === "1") {
		return true;
	}
	const mode = env.DENTE_PGBOUNCER_MODE?.trim().toLowerCase();
	return mode === "transaction";
}

/**
 * Returns the explicit direct PostgreSQL connection string bypassing PgBouncer
 * (`DATABASE_DIRECT_URL`), required for session-scoped features (`LISTEN/NOTIFY`,
 * `pg_try_advisory_lock`, `db:migrate`, emergency watchdog queries) when
 * `PGBOUNCER_TRANSACTION_MODE=1` is enabled.
 */
export function resolveDirectDatabaseUrl(
	env: NodeJS.ProcessEnv = process.env,
): string | undefined {
	const direct = env.DATABASE_DIRECT_URL?.trim();
	return direct && direct.length > 0 ? direct : undefined;
}

/**
 * Resolves a connection string safe for session-level PostgreSQL operations
 * (`LISTEN`, `pg_try_advisory_lock`). Returns `undefined` when PgBouncer
 * transaction pooling is enabled without a dedicated `DATABASE_DIRECT_URL`,
 * preventing silent hangs or session-state leaks on pooled connections.
 */
export function resolveSessionSafeDatabaseUrl(
	env: NodeJS.ProcessEnv = process.env,
): string | undefined {
	const direct = resolveDirectDatabaseUrl(env);
	if (direct) {
		return direct;
	}
	if (isPgBouncerTransactionMode(env)) {
		return undefined;
	}
	const pooled = env.DATABASE_URL?.trim();
	return pooled && pooled.length > 0 ? pooled : undefined;
}

/**
 * Resolves the active non-secret deployment topology mode for health telemetry
 * and runtime diagnostics (`08V` §5).
 */
export function resolveDeploymentMode(
	env: NodeJS.ProcessEnv = process.env,
): DenteDeploymentMode {
	const explicit = env.DENTE_DEPLOYMENT_MODE?.trim().toLowerCase();
	if (explicit === "cloud_saas" || explicit === "server_host" || explicit === "solo_local") {
		return explicit;
	}
	if (
		isPgBouncerTransactionMode(env) ||
		Boolean(env.VALKEY_URL?.trim()) ||
		env.DENTE_PROCESS_ROLE?.trim().toLowerCase() === "api" ||
		(env.NODE_ENV?.trim().toLowerCase() === "production" && env.IS_DESKTOP_EXE !== "true")
	) {
		return "cloud_saas";
	}
	const nodeRole = env.DENTE_NODE_ROLE?.trim().toLowerCase();
	if (nodeRole === "server_host" || env.LAN_HTTPS_ENABLED === "1") {
		return "server_host";
	}
	return "solo_local";
}

export function sanitizeQueryForPgBouncer(
	queryArg: unknown,
	pgBouncerTxMode = isPgBouncerTransactionMode(),
): unknown {
	if (!pgBouncerTxMode || typeof queryArg !== "object" || queryArg === null) {
		return queryArg;
	}
	if ("name" in queryArg && Reflect.get(queryArg, "name") !== undefined) {
		const cloned: Record<string, unknown> = { ...queryArg };
		delete cloned.name;
		return cloned;
	}
	return queryArg;
}

function parseSessionTimeoutMs(raw: string | undefined, fallbackMs: number): number {
	if (raw === undefined || raw.trim() === "") {
		return fallbackMs;
	}
	const parsed = Number(raw);
	return Number.isFinite(parsed) && parsed >= 0 ? Math.trunc(parsed) : fallbackMs;
}

const hddPoolConfig = getHddDbPoolConfig();
const statementTimeoutMs = parseSessionTimeoutMs(
	undefined,
	hddPoolConfig.statementTimeoutMs,
);
const lockTimeoutMs = parseSessionTimeoutMs(
	process.env.DENTE_PG_LOCK_TIMEOUT_MS,
	DEFAULT_LOCK_TIMEOUT_MS,
);
const idleInTransactionTimeoutMs = parseSessionTimeoutMs(
	process.env.DENTE_PG_IDLE_IN_TX_TIMEOUT_MS,
	DEFAULT_IDLE_IN_TX_TIMEOUT_MS,
);

export const PG_POOL_SESSION_TIMEOUTS = {
	statementTimeoutMs,
	lockTimeoutMs,
	idleInTransactionTimeoutMs,
} as const;

export const PG_POOL_SESSION_OPTIONS = [
	`-c statement_timeout=${statementTimeoutMs}`,
	`-c lock_timeout=${lockTimeoutMs}`,
	`-c idle_in_transaction_session_timeout=${idleInTransactionTimeoutMs}`,
	`-c plan_cache_mode=${PG_PLAN_CACHE_MODE}`,
].join(" ");

const pgBouncerTransactionModeAtBoot = isPgBouncerTransactionMode();

/*
 * ПОЧЕМУ allowExitOnIdle ТОЛЬКО В АВТОМАТИЧЕСКИХ ПРОГОНАХ: каждый простаивающий
 * клиент пула держит зарегистрированный setTimeout от idleTimeoutMillis, и этот
 * таймер не помечен unref(). Для процесса `node --test` это значит, что раннер
 * не выходит после последнего теста: достаточно одного импорта этого модуля,
 * в том числе транзитивного (`backupWorker.ts` → serverMajorVersion() →
 * await import("../db/client.js")), чтобы набор повис до внешнего убийства.
 * allowExitOnIdle разрешает процессу завершиться, когда все клиенты простаивают,
 * то есть снимает пин с event loop у ИСТОЧНИКА, а не маскирует его флагом
 * раннера вроде --test-force-exit.
 *
 * В рабочем API isAutomatedRun() ложно, опция выключена и пул живёт столько же,
 * сколько сервер: закрытием по сигналу занимается gracefulShutdown в server.ts,
 * ровно один раз на процесс, через endPool ниже.
 * Признак автоматического прогона берём готовый — env/requiredEnv.ts:185, там
 * же измерено, что `node --test` выставляет NODE_TEST_CONTEXT, а NODE_ENV нет.
 */
export const pool = new pg.Pool({
	connectionString: requireDatabaseUrl(),
	max: hddPoolConfig.max,
	idleTimeoutMillis: hddPoolConfig.idleTimeoutMillis,
	connectionTimeoutMillis: hddPoolConfig.connectionTimeoutMillis,
	allowExitOnIdle: hddPoolConfig.allowExitOnIdle,
	// MINE-36: Under PgBouncer transaction pooling, startup `-c` options may be rejected
	// unless whitelisted in ignore_startup_parameters. In that mode, plan_cache_mode and
	// timeouts are applied transaction-locally via `set_config(..., true)` inside rls.ts.
	...(pgBouncerTransactionModeAtBoot ? {} : { options: PG_POOL_SESSION_OPTIONS }),
});

const instrumentedClients = new WeakSet<object>();

function instrumentPoolClient(client: object): void {
	if (instrumentedClients.has(client)) {
		return;
	}
	const originalQuery = Reflect.get(client, "query");
	if (typeof originalQuery !== "function") {
		return;
	}
	instrumentedClients.add(client);
	function instrumentedPgQuery(this: unknown, ...args: unknown[]): unknown {
		if (args.length > 0) {
			args[0] = sanitizeQueryForPgBouncer(args[0]);
		}
		const sqlText = extractSqlTextFromQueryArgs(args[0]);
		const startedAt = performance.now();
		const capturedStore = getDbTelemetryStore();
		const lastArg = args[args.length - 1];
		if (typeof lastArg === "function") {
			const originalCallback = lastArg;
			args[args.length - 1] = function wrappedPgCallback(
				this: unknown,
				err: unknown,
				res: unknown,
			): void {
				recordExecutedDbQuery(
					sqlText,
					performance.now() - startedAt,
					Boolean(err),
					capturedStore,
				);
				Reflect.apply(originalCallback, this, [err, res]);
			};
			return Reflect.apply(originalQuery, this, args);
		}
		try {
			const result = Reflect.apply(originalQuery, this, args);
			if (result instanceof Promise) {
				return result.then(
					(resolved) => {
						recordExecutedDbQuery(
							sqlText,
							performance.now() - startedAt,
							false,
							capturedStore,
						);
						return resolved;
					},
					(rejected: unknown) => {
						recordExecutedDbQuery(
							sqlText,
							performance.now() - startedAt,
							true,
							capturedStore,
						);
						throw rejected;
					},
				);
			}
			recordExecutedDbQuery(
				sqlText,
				performance.now() - startedAt,
				false,
				capturedStore,
			);
			return result;
		} catch (error) {
			recordExecutedDbQuery(
				sqlText,
				performance.now() - startedAt,
				true,
				capturedStore,
			);
			throw error;
		}
	}
	Reflect.set(client, "query", instrumentedPgQuery);
}

pool.on("connect", (client) => {
	instrumentPoolClient(client);
});

pool.on("error", (err) => {
	logger.error({ err: safeLogError(err) }, "Unexpected error on idle PostgreSQL client");
});

let directPoolInstance: pg.Pool | null = null;
let directPoolConnString: string | null = null;

/**
 * Returns a small dedicated direct PostgreSQL pool (`max: 3`) when
 * `DATABASE_DIRECT_URL` is configured (bypassing PgBouncer transaction pooling
 * for session advisory locks and maintenance). Falls back to the primary `pool`
 * when `DATABASE_DIRECT_URL` is not configured.
 */
export function getDirectPool(): pg.Pool {
	const directUrl = resolveDirectDatabaseUrl();
	if (!directUrl) {
		return pool;
	}
	if (directPoolInstance && directPoolConnString === directUrl) {
		return directPoolInstance;
	}
	const created = new pg.Pool({
		connectionString: directUrl,
		max: 3,
		idleTimeoutMillis: hddPoolConfig.idleTimeoutMillis,
		connectionTimeoutMillis: hddPoolConfig.connectionTimeoutMillis,
		allowExitOnIdle: hddPoolConfig.allowExitOnIdle,
		options: PG_POOL_SESSION_OPTIONS,
	});
	created.on("error", (err) => {
		logger.error({ err: safeLogError(err) }, "Unexpected error on idle direct PostgreSQL client");
	});
	directPoolInstance = created;
	directPoolConnString = directUrl;
	return created;
}

/**
 * Закрытие пула, безопасное при повторном вызове.
 *
 * ЗАЧЕМ: `pg.Pool.end()` при втором вызове отвергает промис сообщением
 * «Called end on pool more than once». Мейнтейнеры node-postgres считают такой
 * отказ ПРАВИЛЬНЫМ (issue #1858) и сохраняют его намеренно: повторное закрытие
 * — признак того, что закрывающий не владеет пулом. Лечить обязана сторона
 * приложения, а не библиотека.
 *
 * Пул здесь — модульный синглтон на процесс, поэтому и закрытие одно на процесс.
 * Кто зовёт вторым — получает ТОТ ЖЕ промис первого закрытия и дожидается его,
 * вместо отказа. Владелец пула — процесс: в рабочем API закрывает
 * gracefulShutdown по SIGINT/SIGTERM, в прогонах — tests/support/poolTeardown.ts.
 * Фабрика приложения (createDenteApiApp) пул НЕ создаёт и потому НЕ закрывает:
 * одно приложение из многих не вправе гасить общий ресурс.
 */
let poolEnding: Promise<void> | undefined;
export const endPool = (): Promise<void> => {
	// ROT-031/N-3: прямые pool.end() в обход мемо (seed-скрипты) уже могли закрыть
	// пул — тогда pool.end() здесь бросает синхронно и ??= никогда не присваивает
	// промис, а каждый повторный endPool() падал в beforeExit. Цель уже достигнута
	// (пул закрыт) — превращаем этот отказ в разрешённый промис.
	poolEnding ??= Promise.resolve()
		.then(async () => {
			if (directPoolInstance) {
				const directToClose = directPoolInstance;
				directPoolInstance = null;
				directPoolConnString = null;
				await directToClose.end().catch((err: unknown) => {
					if (err instanceof Error && err.message.includes("Called end on pool more than once")) {
						return;
					}
					logger.warn({ err: safeLogError(err) }, "Failed to close direct PostgreSQL pool");
				});
			}
			await pool.end();
		})
		.catch((err: unknown) => {
			if (err instanceof Error && err.message.includes("Called end on pool more than once")) {
				return;
			}
			throw err;
		});
	return poolEnding;
};

export const dbRaw = drizzle(pool, { schema });
export const dbSystemRaw = dbRaw;
export type TenantTransaction = Parameters<Parameters<typeof dbRaw.transaction>[0]>[0];
export type TenantDb = NodePgDatabase<typeof schema> | TenantTransaction;

export type TenantAlsMode = "read_only" | "read_write" | "superuser_bypass";

export interface TenantAlsStore {
	tx: TenantDb;
	organizationId: string;
	mode: TenantAlsMode;
}

export type PostCommitHook = () => Promise<void> | void;
export const postCommitStorage = new AsyncLocalStorage<PostCommitHook[] | undefined>();
export const transactionStorage = new AsyncLocalStorage<TenantDb | undefined>();
export const tenantAlsStorage = new AsyncLocalStorage<TenantAlsStore | undefined>();
export const strictUnscopedDbTrapStorage = new AsyncLocalStorage<boolean>();

export class UnscopedTenantDbAccessError extends Error {
	readonly code = "UNSCOPED_TENANT_DB_ACCESS";

	constructor(operation: string) {
		super(
			`Forbidden unscoped db.${operation}() call outside withTenantReadCtx/withTenantWriteCtx/withTenantCtx`,
		);
		this.name = "UnscopedTenantDbAccessError";
	}
}

export async function runWithStrictUnscopedDbTrap<T>(
	fn: () => Promise<T>,
): Promise<T> {
	return strictUnscopedDbTrapStorage.run(true, fn);
}

const DRIZZLE_DB_OPERATIONS = new Set<PropertyKey>([
	"select",
	"selectDistinct",
	"selectDistinctOn",
	"insert",
	"update",
	"delete",
	"execute",
	"query",
	"transaction",
	"$count",
	"with",
]);

function handleUnscopedDbAccess(operation: string): void {
	const isStrict =
		strictUnscopedDbTrapStorage.getStore() === true ||
		process.env.DENTE_STRICT_TENANT_DB_TRAP !== "0";
	if (isStrict) {
		throw new UnscopedTenantDbAccessError(operation);
	}
	logger.error(
		{
			operation,
			event: "UNSCOPED_DB_ACCESS_OUTSIDE_TENANT_CTX",
		},
		"UNSCOPED_DB_ACCESS_OUTSIDE_TENANT_CTX",
	);
}

export const db = new Proxy(dbRaw, {
	get(target, prop, receiver) {
		const alsStore = tenantAlsStorage.getStore();
		const currentTx = alsStore?.tx ?? transactionStorage.getStore();
		const delegate = currentTx || target;
		if (prop === "transaction") {
			return (
				transactionFn: (tx: TenantDb) => Promise<unknown>,
				config?: Parameters<typeof dbRaw.transaction>[1],
			) => {
				if (currentTx) {
					const parentHooks = postCommitStorage.getStore();
					const innerHooks: PostCommitHook[] = [];
					return currentTx
						.transaction(async (innerTx) => {
							const nextAls = alsStore ? { ...alsStore, tx: innerTx } : undefined;
							return await tenantAlsStorage.run(nextAls, () =>
								transactionStorage.run(innerTx, () =>
									postCommitStorage.run(
										parentHooks ? innerHooks : undefined,
										() => transactionFn(innerTx),
									),
								),
							);
						})
						.then((result) => {
							if (parentHooks && innerHooks.length > 0) {
								parentHooks.push(...innerHooks);
							}
							return result;
						});
				}
				handleUnscopedDbAccess("transaction");
				return target.transaction(async (innerTx) => {
					const nextAls = alsStore ? { ...alsStore, tx: innerTx } : undefined;
					return await tenantAlsStorage.run(nextAls, () =>
						transactionStorage.run(innerTx, () =>
							postCommitStorage.run(undefined, () => transactionFn(innerTx)),
						),
					);
				}, config);
			};
		}
		if (currentTx) {
			return Reflect.get(currentTx, prop, currentTx);
		}
		if (DRIZZLE_DB_OPERATIONS.has(prop)) {
			handleUnscopedDbAccess(String(prop));
		}
		return Reflect.get(target, prop, receiver);
	},
});
