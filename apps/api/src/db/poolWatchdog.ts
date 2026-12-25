/**
 * poolWatchdog.ts — Self-Healing PostgreSQL Connection Pool Watchdog.
 *
 * Runs a non-blocking background probe (`SELECT 1`) every 10 seconds.
 * If PostgreSQL drops, fails over, or restarts (e.g. during WAL recovery or maintenance):
 *   - Transparently drains dead/broken sockets from pg.Pool idle & client queues.
 *   - Triggers socket eviction and pool replenishment.
 *   - Tracks pool telemetry and health states (healthy, degraded, recovering, unhealthy).
 *   - Guarantees zero unhandled promise rejections / zero crashes in Fastify.
 */

import pg from "pg";
import { createApiLogger, safeLogError } from "../observability/logger.js";
import { pool, requireDatabaseUrl, resolveDirectDatabaseUrl } from "./client.js";

const fallbackWatchdogLogger = createApiLogger("poolWatchdog");

export type PoolHealthStatus =
	| "healthy"
	| "degraded"
	| "recovering"
	| "unhealthy";

export interface PoolHealthReport {
	status: PoolHealthStatus;
	lastCheckAt: string | null;
	consecutiveFailures: number;
	consecutiveSuccesses: number;
	lastError: string | null;
	lastRecoveryAt: string | null;
	totalDrainedSockets: number;
	totalTerminatedHungTransactions: number;
	metrics: {
		totalCount: number;
		idleCount: number;
		waitingCount: number;
	};
}

export interface EmergencyWatchdogClient {
	connect(): Promise<unknown>;
	query<TRow extends pg.QueryResultRow = pg.QueryResultRow>(
		sql: string,
		params?: unknown[],
	): Promise<{ rows: TRow[] }>;
	end(): Promise<void>;
}

export interface PoolWatchdogTargetPool {
	readonly totalCount: number;
	readonly idleCount: number;
	readonly waitingCount: number;
	query<TRow extends pg.QueryResultRow = pg.QueryResultRow>(
		sql: string,
		params?: readonly unknown[],
	): Promise<{ rows: TRow[] }>;
}

export interface PoolWatchdogOptions {
	/** Check interval in milliseconds. Defaults to 10,000ms (10s). */
	intervalMs?: number | undefined;
	/** Timeout for non-blocking health probe in milliseconds. Defaults to 3,000ms. */
	probeTimeoutMs?: number | undefined;
	/** Threshold in seconds to terminate hung transactions in 'idle in transaction' state. Defaults to 30s. Set 0 to disable. */
	maxIdleTransactionSeconds?: number | undefined;
	/** Target pg.Pool instance (or compatible structural handle). Defaults to the singleton application pool. */
	targetPool?: PoolWatchdogTargetPool | undefined;
	/** Explicit PostgreSQL connection string for out-of-band emergency client when pool is saturated. */
	connectionString?: string | undefined;
	/** Optional factory for emergency out-of-band pg.Client (useful for testing pool saturation). */
	createEmergencyClient?: (() => EmergencyWatchdogClient) | undefined;
	/** Optional structured logger. */
	logger?:
		| {
				info(...args: unknown[]): void;
				warn(...args: unknown[]): void;
				error(...args: unknown[]): void;
		  }
		| undefined;
}

interface PgClientConnectionStream {
	readonly destroyed?: boolean;
	readonly writable?: boolean;
	readonly readable?: boolean;
	readonly destroy?: () => void;
}

interface PgClientInternals {
	readonly end?: () => void;
	readonly connection?: { readonly stream?: PgClientConnectionStream };
	readonly [key: string]: unknown;
}

interface PgPoolInternals {
	readonly _idle: readonly unknown[] | undefined;
	readonly _clients: readonly unknown[] | undefined;
	readonly _remove: ((client: unknown) => void) | undefined;
	readonly totalCount: number;
	readonly idleCount: number;
	readonly waitingCount: number;
}

function isPgClientInternals(value: unknown): value is PgClientInternals {
	return typeof value === "object" && value !== null;
}

function getPoolInternals(target: PoolWatchdogTargetPool): PgPoolInternals {
	const rawIdle: unknown = Reflect.get(target, "_idle");
	const rawClients: unknown = Reflect.get(target, "_clients");
	const rawRemove: unknown = Reflect.get(target, "_remove");
	return {
		_idle: Array.isArray(rawIdle) ? rawIdle : undefined,
		_clients: Array.isArray(rawClients) ? rawClients : undefined,
		_remove:
			typeof rawRemove === "function"
				? (client: unknown) => {
						Reflect.apply(rawRemove, target, [client]);
					}
				: undefined,
		totalCount: typeof target.totalCount === "number" ? target.totalCount : 0,
		idleCount: typeof target.idleCount === "number" ? target.idleCount : 0,
		waitingCount:
			typeof target.waitingCount === "number" ? target.waitingCount : 0,
	};
}

class ConnectionPoolWatchdog {
	private timer: NodeJS.Timeout | null = null;
	private targetPool: PoolWatchdogTargetPool;
	private intervalMs: number;
	private probeTimeoutMs: number;
	private maxIdleTransactionSeconds: number;
	private connectionString: string | undefined;
	private createEmergencyClient:
		| (() => EmergencyWatchdogClient)
		| undefined;
	private logger?: PoolWatchdogOptions["logger"];

	private status: PoolHealthStatus = "healthy";
	private lastCheckAt: string | null = null;
	private consecutiveFailures = 0;
	private consecutiveSuccesses = 0;
	private lastError: string | null = null;
	private lastRecoveryAt: string | null = null;
	private totalDrainedSockets = 0;
	private totalTerminatedHungTransactions = 0;
	private isProbing = false;

	constructor(options: PoolWatchdogOptions = {}) {
		this.targetPool = options.targetPool ?? pool;
		this.intervalMs = options.intervalMs ?? 10_000;
		this.probeTimeoutMs = options.probeTimeoutMs ?? 3_000;
		this.maxIdleTransactionSeconds =
			options.maxIdleTransactionSeconds ?? 30;
		this.connectionString = options.connectionString;
		this.createEmergencyClient = options.createEmergencyClient;
		this.logger = options.logger;
	}

	/**
	 * Starts the background health probe interval.
	 */
	public start(): void {
		if (this.timer) return;

		const timer = setInterval(() => {
			void this.runProbe().catch((err: unknown) => {
				const logTarget = this.logger ?? fallbackWatchdogLogger;
				logTarget.warn(
					{ err: safeLogError(err) },
					"[PoolWatchdog] Unhandled background probe error",
				);
			});
		}, this.intervalMs);

		// Unref so background watchdog does not prevent test runners or graceful exit
		timer.unref();
		this.timer = timer;
	}

	/**
	 * Stops the background health probe interval.
	 */
	public stop(): void {
		if (this.timer) {
			clearInterval(this.timer);
			this.timer = null;
		}
	}

	public isRunning(): boolean {
		return this.timer !== null;
	}

	/**
	 * Performs a single non-blocking health probe and initiates self-healing if failed.
	 */
	public async runProbe(): Promise<PoolHealthReport> {
		if (this.isProbing) {
			return this.getHealthReport();
		}

		this.isProbing = true;
		this.lastCheckAt = new Date().toISOString();

		try {
			await this.executeProbeQuery();

			// Successful probe
			this.consecutiveSuccesses++;
			if (this.status !== "healthy") {
				this.logger?.info?.(
					{
						previousStatus: this.status,
						consecutiveSuccesses: this.consecutiveSuccesses,
					},
					"[PoolWatchdog] PostgreSQL connection restored. Connection pool is healthy.",
				);
				this.status = "healthy";
				this.lastRecoveryAt = new Date().toISOString();
			}
			this.consecutiveFailures = 0;
			this.lastError = null;

			// Proactively scan and terminate any hung 'idle in transaction' backends
			if (this.maxIdleTransactionSeconds > 0) {
				await this.terminateHungIdleTransactions();
			}
		} catch (err: unknown) {
			this.consecutiveFailures++;
			this.consecutiveSuccesses = 0;
			const errorMessage =
				err instanceof Error ? err.message : String(err);
			this.lastError = errorMessage;

			// 2+ consecutive failures stay "unhealthy" (never downgraded by the drain below).
			const failedStatus: PoolHealthStatus =
				this.consecutiveFailures >= 2 ? "unhealthy" : "degraded";
			this.status = failedStatus;

			this.logger?.warn?.(
				{
					status: this.status,
					consecutiveFailures: this.consecutiveFailures,
					error: errorMessage,
				},
				`[PoolWatchdog] Database health probe failed (${errorMessage}). Initiating self-healing pool drain...`,
			);

			// If the pool itself is congested (waitingCount > 0), probe timeout likely came from exhausted connections.
			// Use the out-of-band emergency pg.Client to inspect and terminate hung idle-in-transaction backends.
			if (this.maxIdleTransactionSeconds > 0 && this.targetPool.waitingCount > 0) {
				await this.terminateHungIdleTransactions();
			}

			// Self-heal: drain dead sockets
			const drainResult = this.drainDeadSockets();
			this.totalDrainedSockets += drainResult.drainedCount;
			this.status = failedStatus === "unhealthy" ? "unhealthy" : "recovering";
		} finally {
			this.isProbing = false;
		}

		return this.getHealthReport();
	}

	/**
	 * Executes non-blocking probe query with a hard timeout.
	 */
	private async executeProbeQuery(): Promise<void> {
		return new Promise<void>((resolve, reject) => {
			let isSettled = false;

			const timer = setTimeout(() => {
				if (!isSettled) {
					isSettled = true;
					reject(
						new Error(
							`Pool probe timed out after ${this.probeTimeoutMs}ms`,
						),
					);
				}
			}, this.probeTimeoutMs);
			timer.unref?.();

			this.targetPool
				.query("SELECT 1 AS watchdog_heartbeat")
				.then(() => {
					if (!isSettled) {
						isSettled = true;
						clearTimeout(timer);
						resolve();
					}
				})
				.catch((err) => {
					if (!isSettled) {
						isSettled = true;
						clearTimeout(timer);
						reject(err);
					}
				});
		});
	}

	private evictPoolClient(
		p: PgPoolInternals,
		client: PgClientInternals,
		fallbackStream?: PgClientConnectionStream,
	): void {
		try {
			if (typeof p._remove === "function") {
				p._remove(client);
			} else if (typeof client.end === "function") {
				client.end();
			}
		} catch (removeErr: unknown) {
			this.logger?.warn?.(
				{ error: removeErr },
				"[PoolWatchdog] Failed to gracefully remove pool client; destroying socket stream.",
			);
			try {
				(fallbackStream ?? client.connection?.stream)?.destroy?.();
			} catch (destroyErr: unknown) {
				this.logger?.warn?.(
					{ error: destroyErr },
					"[PoolWatchdog] Failed to destroy broken pool socket stream.",
				);
			}
		}
	}

	/**
	 * Transparently evicts dead, hung, or half-open client sockets from pg.Pool.
	 */
	public drainDeadSockets(): { drainedCount: number } {
		let drained = 0;
		const p = getPoolInternals(this.targetPool);

		try {
			// 1. Evict all idle connections that might have closed or hung
			if (Array.isArray(p._idle)) {
				const idleItems = [...p._idle];
				for (const item of idleItems) {
					const rawClient =
						isPgClientInternals(item) && "client" in item
							? item.client
							: item;
					if (isPgClientInternals(rawClient)) {
						drained++;
						this.evictPoolClient(p, rawClient);
					}
				}
			}

			// 2. Inspect active clients for dead or unwritable network streams
			if (Array.isArray(p._clients)) {
				const clientItems = [...p._clients];
				for (const rawClient of clientItems) {
					if (!isPgClientInternals(rawClient)) {
						continue;
					}
					const stream = rawClient.connection?.stream;
					if (
						stream &&
						(stream.destroyed ||
							!stream.writable ||
							!stream.readable)
					) {
						drained++;
						this.evictPoolClient(p, rawClient, stream);
					}
				}
			}
		} catch (drainErr) {
			this.logger?.error?.(
				{ error: drainErr },
				"[PoolWatchdog] Unexpected error during pool dead socket drain.",
			);
		}

		return { drainedCount: drained };
	}

	private async queryWithOptionalEmergencyClient<
		TRow extends pg.QueryResultRow,
	>(
		useEmergencyClient: boolean,
		runWithClient: (client: {
			query<R extends pg.QueryResultRow>(
				sql: string,
				params?: readonly unknown[],
			): Promise<{ rows: R[] }>;
		}) => Promise<TRow>,
	): Promise<TRow> {
		if (!useEmergencyClient) {
			return await runWithClient(this.targetPool);
		}

		const emergencyClient: EmergencyWatchdogClient =
			this.createEmergencyClient?.() ??
			new pg.Client({
				connectionString:
					this.connectionString ??
					resolveDirectDatabaseUrl() ??
					requireDatabaseUrl(),
				connectionTimeoutMillis: Math.min(this.probeTimeoutMs, 5_000),
			});

		await emergencyClient.connect();
		try {
			return await runWithClient({
				query: <R extends pg.QueryResultRow>(
					sql: string,
					params?: readonly unknown[],
				) =>
					emergencyClient.query<R>(
						sql,
						params ? [...params] : undefined,
					),
			});
		} finally {
			try {
				await emergencyClient.end();
			} catch (endErr: unknown) {
				this.logger?.warn?.(
					{ error: endErr },
					"[PoolWatchdog] Failed to close short-lived emergency pg.Client.",
				);
			}
		}
	}

	/**
	 * Scans pg_stat_activity for backends in 'idle in transaction' exceeding the threshold
	 * and actively terminates them via pg_terminate_backend to prevent pool lockouts.
	 * When targetPool already has queued waiters (waitingCount > 0), executes via a
	 * dedicated short-lived pg.Client instead of queueing behind the saturated pool.
	 */
	public async terminateHungIdleTransactions(
		maxIdleSeconds?: number,
	): Promise<{ terminatedCount: number; pids: number[] }> {
		const threshold = maxIdleSeconds ?? this.maxIdleTransactionSeconds;
		if (threshold <= 0) return { terminatedCount: 0, pids: [] };

		const terminatedPids: number[] = [];
		const useEmergencyClient = this.targetPool.waitingCount > 0;

		try {
			await this.queryWithOptionalEmergencyClient(
				useEmergencyClient,
				async (client) => {
					const { rows } = await client.query<{
						pid: number;
						idle_seconds: number;
						query: string;
					}>(
						`SELECT pid,
								EXTRACT(EPOCH FROM (clock_timestamp() - state_change))::int AS idle_seconds,
								query
						 FROM pg_stat_activity
						 WHERE state = 'idle in transaction'
						   AND datname = current_database()
						   AND pid <> pg_backend_pid()
						   AND state_change < clock_timestamp() - ($1 || ' seconds')::interval`,
						[threshold],
					);

					for (const row of rows) {
						try {
							await client.query(
								"SELECT pg_terminate_backend($1)",
								[row.pid],
							);
							terminatedPids.push(row.pid);
							this.totalTerminatedHungTransactions++;
							this.logger?.warn?.(
								{
									pid: row.pid,
									idleSeconds: row.idle_seconds,
									query: row.query,
									usedEmergencyClient: useEmergencyClient,
								},
								`[PoolWatchdog] Terminated hung backend in 'idle in transaction' (pid=${row.pid}, idle=${row.idle_seconds}s).`,
							);
						} catch (termErr) {
							this.logger?.error?.(
								{ pid: row.pid, error: termErr },
								`[PoolWatchdog] Failed to terminate hung backend pid=${row.pid}.`,
							);
						}
					}
					return { ok: true };
				},
			);
		} catch (scanErr) {
			// If pg_stat_activity is unqueryable or permissions are restricted, log and proceed non-destructively
			this.logger?.error?.(
				{ error: scanErr, usedEmergencyClient: useEmergencyClient },
				"[PoolWatchdog] Failed to scan pg_stat_activity for hung idle transactions.",
			);
		}

		return {
			terminatedCount: terminatedPids.length,
			pids: terminatedPids,
		};
	}

	/**
	 * Returns current health telemetry snapshot.
	 */
	public getHealthReport(): PoolHealthReport {
		const p = getPoolInternals(this.targetPool);
		return {
			status: this.status,
			lastCheckAt: this.lastCheckAt,
			consecutiveFailures: this.consecutiveFailures,
			consecutiveSuccesses: this.consecutiveSuccesses,
			lastError: this.lastError,
			lastRecoveryAt: this.lastRecoveryAt,
			totalDrainedSockets: this.totalDrainedSockets,
			totalTerminatedHungTransactions:
				this.totalTerminatedHungTransactions,
			metrics: {
				totalCount: p.totalCount,
				idleCount: p.idleCount,
				waitingCount: p.waitingCount,
			},
		};
	}

	/**
	 * Resets counters (useful for unit tests).
	 */
	public resetTelemetry(): void {
		this.status = "healthy";
		this.lastCheckAt = null;
		this.consecutiveFailures = 0;
		this.consecutiveSuccesses = 0;
		this.lastError = null;
		this.lastRecoveryAt = null;
		this.totalDrainedSockets = 0;
		this.totalTerminatedHungTransactions = 0;
	}
}

let defaultWatchdogInstance: ConnectionPoolWatchdog | null = null;

export function getPoolWatchdog(
	options?: PoolWatchdogOptions,
): ConnectionPoolWatchdog {
	if (!defaultWatchdogInstance || options) {
		if (defaultWatchdogInstance) {
			defaultWatchdogInstance.stop();
		}
		defaultWatchdogInstance = new ConnectionPoolWatchdog(options);
	}
	return defaultWatchdogInstance;
}

export function startPoolWatchdog(
	options?: PoolWatchdogOptions,
): ConnectionPoolWatchdog {
	const watchdog = getPoolWatchdog(options);
	watchdog.start();
	return watchdog;
}

export function stopPoolWatchdog(): void {
	if (defaultWatchdogInstance) {
		defaultWatchdogInstance.stop();
	}
}

export async function checkPoolHealth(
	options?: PoolWatchdogOptions,
): Promise<PoolHealthReport> {
	const watchdog = getPoolWatchdog(options);
	return watchdog.runProbe();
}

export function getPoolHealth(): PoolHealthReport {
	const watchdog = getPoolWatchdog();
	return watchdog.getHealthReport();
}

export function drainPoolDeadSockets(
	targetPool?: pg.Pool,
): { drainedCount: number } {
	const watchdog = getPoolWatchdog(
		targetPool ? { targetPool } : undefined,
	);
	return watchdog.drainDeadSockets();
}

export async function terminateHungPoolTransactions(
	maxIdleSeconds?: number,
	targetPool?: pg.Pool,
): Promise<{ terminatedCount: number; pids: number[] }> {
	const watchdog = getPoolWatchdog(
		targetPool ? { targetPool } : undefined,
	);
	return watchdog.terminateHungIdleTransactions(maxIdleSeconds);
}
