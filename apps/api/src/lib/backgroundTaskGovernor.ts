import { pool } from "../db/client.js";
import { createApiLogger } from "../observability/logger.js";

const logger = createApiLogger("backgroundTaskGovernor");

export type DenteProcessRole = "all" | "api" | "worker";

export interface BackgroundGovernorSnapshot {
	readonly processRole: DenteProcessRole;
	readonly maxBackgroundConcurrency: number;
	readonly activeCount: number;
	readonly activeTasks: readonly string[];
	readonly queuedCount: number;
	readonly poolTotalCount: number;
	readonly poolIdleCount: number;
	readonly poolWaitingCount: number;
	readonly skippedDueToPoolPressureCount: number;
}

export function resolveDenteProcessRole(
	rawRole: string | undefined = process.env.DENTE_PROCESS_ROLE,
): DenteProcessRole {
	const normalized = (rawRole ?? "").trim().toLowerCase();
	if (normalized === "api") return "api";
	if (normalized === "worker") return "worker";
	return "all";
}

export function shouldRunBackgroundWorkersForRole(
	role: DenteProcessRole = resolveDenteProcessRole(),
): boolean {
	return role === "all" || role === "worker";
}

/**
 * Single SSOT contract governing when `defaultDaemonScheduler` starts:
 * - `app_init` (`createDenteApiApp`): opt-in (`optionValue === true`) so embedded apps/tests stay quiet.
 * - `server_listen` (`startDenteApiServer` post-listen): opt-out (`optionValue !== false`) so prod runs it once port binds.
 * - Never runs on `DENTE_PROCESS_ROLE=api`.
 */
export function shouldStartDaemonScheduler(params: {
	readonly phase: "app_init" | "server_listen";
	readonly processRole?: DenteProcessRole | undefined;
	readonly optionValue: boolean | undefined;
}): boolean {
	const role = params.processRole ?? resolveDenteProcessRole();
	if (!shouldRunBackgroundWorkersForRole(role)) return false;
	return params.phase === "app_init"
		? params.optionValue === true
		: params.optionValue !== false;
}

/**
 * Явный предикат запуска UDP/mDNS LAN Discovery responder:
 * - Не запускается на выделенном `worker`-процессе.
 * - Не запускается в облачном режиме `DENTE_DEPLOYMENT_MODE=cloud_saas`.
 * - Может быть отключён флагом `DENTE_DISABLE_LAN_DISCOVERY=1` / `true`.
 * - Запускается на `all` и `api` в локальном/on-prem режиме.
 */
export function shouldStartLanDiscoveryService(
	params: {
		readonly processRole?: DenteProcessRole | undefined;
		readonly deploymentMode?: string | undefined;
		readonly disableLanDiscovery?: string | undefined;
	} = {},
): boolean {
	const role = params.processRole ?? resolveDenteProcessRole();
	const deploymentMode = (params.deploymentMode ?? process.env.DENTE_DEPLOYMENT_MODE ?? "")
		.trim()
		.toLowerCase();
	const disableFlag = (params.disableLanDiscovery ?? process.env.DENTE_DISABLE_LAN_DISCOVERY ?? "")
		.trim()
		.toLowerCase();
	return (
		role !== "worker" &&
		deploymentMode !== "cloud_saas" &&
		disableFlag !== "1" &&
		disableFlag !== "true"
	);
}

export function resolveMaxBackgroundConcurrency(): number {
	const raw = process.env.DENTE_MAX_BACKGROUND_CONCURRENCY;
	if (!raw || raw.trim() === "") return 1;
	const parsed = Number.parseInt(raw, 10);
	if (!Number.isFinite(parsed) || parsed < 1) return 1;
	return Math.min(4, parsed);
}

interface PoolPressureMetrics {
	readonly totalCount: number;
	readonly idleCount: number;
	readonly waitingCount: number;
}

export type PoolMetricsProvider = () => PoolPressureMetrics;

const defaultPoolMetricsProvider: PoolMetricsProvider = () => ({
	totalCount: pool.totalCount,
	idleCount: pool.idleCount,
	waitingCount: pool.waitingCount,
});

export class BackgroundTaskGovernor {
	private activeCount = 0;
	private readonly activeTasks = new Set<string>();
	private readonly waitQueue: Array<() => void> = [];
	private skippedDueToPoolPressureCount = 0;
	private poolMetricsProvider: PoolMetricsProvider;

	constructor(poolMetricsProvider: PoolMetricsProvider = defaultPoolMetricsProvider) {
		this.poolMetricsProvider = poolMetricsProvider;
	}

	setPoolMetricsProviderForTest(provider?: PoolMetricsProvider | undefined): void {
		this.poolMetricsProvider = provider ?? defaultPoolMetricsProvider;
	}

	isPoolUnderPressure(): boolean {
		return this.poolMetricsProvider().waitingCount > 0;
	}

	private async acquireSemaphore(): Promise<void> {
		const maxConcurrency = resolveMaxBackgroundConcurrency();
		if (this.activeCount < maxConcurrency) {
			this.activeCount += 1;
			return;
		}
		await new Promise<void>((resolve) => {
			this.waitQueue.push(() => {
				this.activeCount += 1;
				resolve();
			});
		});
	}

	private releaseSemaphore(): void {
		this.activeCount = Math.max(0, this.activeCount - 1);
		const maxConcurrency = resolveMaxBackgroundConcurrency();
		if (this.activeCount < maxConcurrency && this.waitQueue.length > 0) {
			const next = this.waitQueue.shift();
			next?.();
		}
	}

	private async waitIfPoolBusy(
		taskName: string,
		maxWaitMs: number,
		skipIfPoolBusy: boolean,
	): Promise<boolean> {
		if (!this.isPoolUnderPressure()) return true;
		if (skipIfPoolBusy || maxWaitMs <= 0) {
			this.skippedDueToPoolPressureCount += 1;
			logger.debug(
				{
					taskName,
					pool: this.poolMetricsProvider(),
				},
				"[BackgroundTaskGovernor] Deferring background task while PG pool has waiting queries",
			);
			return false;
		}

		const deadline = Date.now() + maxWaitMs;
		while (this.isPoolUnderPressure() && Date.now() < deadline) {
			await new Promise<void>((resolve) => {
				const timer = setTimeout(resolve, 150);
				timer.unref();
			});
		}

		if (this.isPoolUnderPressure()) {
			this.skippedDueToPoolPressureCount += 1;
			logger.debug(
				{ taskName, pool: this.poolMetricsProvider() },
				"[BackgroundTaskGovernor] Pool still under pressure after backoff; yielding tick",
			);
			return false;
		}
		return true;
	}

	async runWithSemaphore<T>(
		taskName: string,
		fn: () => Promise<T>,
		options?:
			| {
					readonly skipIfPoolBusy?: boolean | undefined;
					readonly poolBackoffMs?: number | undefined;
					readonly fallbackOnSkip?: T | undefined;
			  }
			| undefined,
	): Promise<{ executed: boolean; result: T | undefined }> {
		const canProceed = await this.waitIfPoolBusy(
			taskName,
			options?.poolBackoffMs ?? 0,
			options?.skipIfPoolBusy ?? true,
		);
		if (!canProceed) {
			return { executed: false, result: options?.fallbackOnSkip };
		}

		await this.acquireSemaphore();
		this.activeTasks.add(taskName);
		try {
			const result = await fn();
			return { executed: true, result };
		} finally {
			this.activeTasks.delete(taskName);
			this.releaseSemaphore();
		}
	}

	getSnapshot(): BackgroundGovernorSnapshot {
		const metrics = this.poolMetricsProvider();
		return {
			processRole: resolveDenteProcessRole(),
			maxBackgroundConcurrency: resolveMaxBackgroundConcurrency(),
			activeCount: this.activeCount,
			activeTasks: Array.from(this.activeTasks.values()),
			queuedCount: this.waitQueue.length,
			poolTotalCount: metrics.totalCount,
			poolIdleCount: metrics.idleCount,
			poolWaitingCount: metrics.waitingCount,
			skippedDueToPoolPressureCount: this.skippedDueToPoolPressureCount,
		};
	}
}

export const backgroundTaskGovernor = new BackgroundTaskGovernor();
