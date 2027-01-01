/**
 * fiscalHealthChecker.ts — Layer 2: Fiscal Device Health, 24-Hour Shift Expiration & Background Poller.
 *
 * Implements per-organization isolated polling workers, real 24h shift expiry inspection,
 * and non-blocking recovery of pending fiscal items.
 */

import { and, eq, inArray } from "drizzle-orm";
import { withTenantReadCtx } from "../../db/rls.js";
import { cashBoxShifts, fiscalReceiptQueue } from "../../db/schema.js";
import { BoundedTtlMap } from "../../lib/boundedTtlMap.js";
import { createApiLogger, safeLogError } from "../../observability/logger.js";
import { isNotSandboxFiscalQueueSql } from "../finance/trainingSandboxIsolation.js";
import { LanKktDriverService } from "../hardware/lanKktDriverService.js";
import { FiscalQueueRetryWorker } from "../hardware/queueModules/fiscalQueueWorker.js";
import type { KktDeviceStatus, KktLanConfig } from "../hardware/types.js";
import type { FiscalHealthTelemetry, FiscalRetryExecutor } from "./types.js";

const logger = createApiLogger("fiscalHealthChecker");

export interface FiscalBackgroundWorkerOptions {
	readonly kktConfig?: Partial<KktLanConfig> | undefined;
	readonly statusChecker?:
		| ((kktConfig?: Partial<KktLanConfig>, organizationId?: string) => Promise<KktDeviceStatus>)
		| undefined;
	readonly listPendingItemIds?: ((organizationId: string) => Promise<readonly string[]>) | undefined;
	readonly maxIdleTicks?: number | undefined;
}

async function loadPendingFiscalQueueItemIds(organizationId: string): Promise<readonly string[]> {
	return await withTenantReadCtx(organizationId, async (tx) => {
		const rows = await tx
			.select({ id: fiscalReceiptQueue.id })
			.from(fiscalReceiptQueue)
			.where(
				and(
					eq(fiscalReceiptQueue.organizationId, organizationId),
					isNotSandboxFiscalQueueSql(),
					inArray(fiscalReceiptQueue.status, [
						"pending_print",
						"hardware_offline",
						"offline_pending",
					]),
				),
			)
			.limit(50);
		return rows.map((r) => r.id);
	});
}

export class FiscalHealthChecker {
	public static readonly DEFAULT_MAX_IDLE_TICKS = 40;
	private static orgWorkers = new BoundedTtlMap<string, NodeJS.Timeout>({
		maxEntries: 1000,
		touchOnGet: false,
		onEvict: (_orgId, timer) => {
			clearInterval(timer);
		},
	});
	private static orgIdleTicks = new BoundedTtlMap<string, number>({
		maxEntries: 1000,
		touchOnGet: false,
	});
	private static inFlightOrgs = new BoundedTtlMap<string, true>({
		maxEntries: 1000,
		ttlMs: 10 * 60_000,
		touchOnGet: false,
	});
	private static defaultRetryExecutor: FiscalRetryExecutor | null = null;

	public static setRetryExecutor(executor: FiscalRetryExecutor): void {
		this.defaultRetryExecutor = executor;
	}

	public static async checkDeviceStatus(
		kktConfig?: Partial<KktLanConfig>,
	): Promise<KktDeviceStatus> {
		return await LanKktDriverService.checkDeviceStatus(kktConfig);
	}

	/**
	 * Statutory 54-FZ telemetry: checks device status and optional clinic 24-hour shift duration.
	 */
	public static async inspectTelemetry(
		kktConfig?: Partial<KktLanConfig>,
		organizationId?: string,
	): Promise<FiscalHealthTelemetry> {
		const deviceStatus = await LanKktDriverService.checkDeviceStatus(kktConfig);
		const now = new Date();
		const checkedAt = now.toISOString();

		let shiftOpen = Boolean(deviceStatus.online);
		let shiftExpired24h = false;

		if (organizationId) {
			try {
				const openShifts = await withTenantReadCtx(organizationId, async (tx) => {
					return tx
						.select({ openedAt: cashBoxShifts.openedAt })
						.from(cashBoxShifts)
						.where(
							and(
								eq(cashBoxShifts.organizationId, organizationId),
								eq(cashBoxShifts.status, "open"),
							),
						);
				});
				if (openShifts.length > 0) {
					shiftOpen = true;
					const maxAgeMs = 24 * 60 * 60 * 1000;
					shiftExpired24h = openShifts.some(
						(s) => s.openedAt && now.getTime() - new Date(s.openedAt).getTime() >= maxAgeMs,
					);
				}
			} catch (err) {
				logger.warn({ err: safeLogError(err), organizationId }, "Failed to inspect 24h shift telemetry");
			}
		}

		return {
			online: deviceStatus.online,
			paperOk: deviceStatus.paperOk,
			shiftOpen,
			shiftExpired24h,
			error: deviceStatus.error,
			checkedAt,
		};
	}

	/**
	 * Starts isolated background auto-retry worker for a single organization.
	 */
	public static startBackgroundWorker(
		organizationId: string,
		intervalMs = 15000,
		customRetryExecutor?: FiscalRetryExecutor,
		options?: FiscalBackgroundWorkerOptions,
	): void {
		if (this.orgWorkers.has(organizationId)) return;

		const executor = customRetryExecutor ?? this.defaultRetryExecutor;
		const useCustomExecutor = Boolean(customRetryExecutor || options?.listPendingItemIds);
		const maxIdleTicks =
			options?.maxIdleTicks !== undefined && Number.isFinite(options.maxIdleTicks) && options.maxIdleTicks > 0
				? Math.floor(options.maxIdleTicks)
				: this.DEFAULT_MAX_IDLE_TICKS;
		const statusChecker = options?.statusChecker;
		const listPendingItemIds = options?.listPendingItemIds ?? loadPendingFiscalQueueItemIds;
		const kktConfig = options?.kktConfig;
		this.orgIdleTicks.set(organizationId, 0);

		const timer = setInterval(() => {
			if (this.inFlightOrgs.has(organizationId)) return;
			this.inFlightOrgs.set(organizationId, true);
			void (async () => {
				try {
					const status = statusChecker
						? await statusChecker(kktConfig, organizationId)
						: await LanKktDriverService.checkDeviceStatus(kktConfig);
					if (!status.online || !status.paperOk) return;

					let processedAny = false;
					if (useCustomExecutor && executor) {
						const pendingIds = await listPendingItemIds(organizationId);
						if (pendingIds.length > 0) {
							processedAny = true;
							const execOptions = kktConfig ? { kktConfig } : undefined;
							for (const itemId of pendingIds) {
								await executor(organizationId, itemId, execOptions);
							}
						}
					} else if (!FiscalQueueRetryWorker.isAutoRetryRunning(organizationId)) {
						const flushResult = await FiscalQueueRetryWorker.flushOrganizationQueue(
							organizationId,
							kktConfig,
						);
						processedAny = flushResult.totalProcessed > 0;
					} else {
						processedAny = true;
					}

					if (processedAny) {
						this.orgIdleTicks.set(organizationId, 0);
					} else {
						const nextIdleTicks = (this.orgIdleTicks.get(organizationId) ?? 0) + 1;
						if (nextIdleTicks >= maxIdleTicks) {
							this.stopBackgroundWorker(organizationId);
						} else {
							this.orgIdleTicks.set(organizationId, nextIdleTicks);
						}
					}
				} catch (err) {
					logger.error(
						{ err: safeLogError(err), organizationId },
						"Background worker tick error",
					);
				} finally {
					this.inFlightOrgs.delete(organizationId);
				}
			})();
		}, intervalMs);
		timer.unref();
		this.orgWorkers.set(organizationId, timer);
	}

	/**
	 * Stops background worker for a specific organization or all organizations when omitted.
	 */
	public static stopBackgroundWorker(organizationId?: string): void {
		if (organizationId !== undefined) {
			const timer = this.orgWorkers.get(organizationId);
			if (timer) {
				clearInterval(timer);
				this.orgWorkers.delete(organizationId);
			}
			this.orgIdleTicks.delete(organizationId);
			this.inFlightOrgs.delete(organizationId);
			return;
		}
		for (const timer of this.orgWorkers.values()) {
			clearInterval(timer);
		}
		this.orgWorkers.clear();
		this.orgIdleTicks.clear();
		this.inFlightOrgs.clear();
	}

	/**
	 * Returns active worker state (scoped to organizationId if provided).
	 */
	public static isRunning(organizationId?: string): boolean {
		if (organizationId !== undefined) {
			return this.orgWorkers.has(organizationId);
		}
		return this.orgWorkers.size > 0;
	}
}
