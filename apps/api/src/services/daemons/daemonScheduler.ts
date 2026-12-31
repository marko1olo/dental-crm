/**
 * daemonScheduler.ts — Unified Background Daemon & Audit Job Scheduler.
 *
 * Job definitions and option contracts live in `./daemonJobRegistry.ts`.
 */

import { and, eq, isNull, lte, or } from "drizzle-orm";
import { extractWallTimePartsInTimeZone } from "@dental/shared";
import { executeScheduledTaskNow } from "../../ai/c1c4/scheduledTasksService.js";
import { getDirectPool } from "../../db/client.js";
import { withTenantReadCtx } from "../../db/rls.js";
import { agentScheduledTasks } from "../../db/schema.js";
import { listActiveOrganizationIds } from "../../db/tenantIterator.js";
import { backgroundTaskGovernor } from "../../lib/backgroundTaskGovernor.js";
import { BoundedTtlMap } from "../../lib/boundedTtlMap.js";
import { createApiLogger, safeLogError } from "../../observability/index.js";
import { isGlobalAutopilotKillSwitchActive } from "../communications/dispatcher.js";
import { clinicTimeZone, DEFAULT_CLINIC_TIME_ZONE } from "../reports/managerReports/timezone.js";
import { registerRevenueTaskHandlers } from "./revenueTaskHandlers.js";
import { registerSupplyEdoTaskHandlers } from "../supplyEdo/unitEconomicsMaterializer.js";
import {
	isEmrSaviorDraftAlertPayload,
	isSanpinAuditDigestPayload,
	isWeeklyRetentionSummaryPayload,
	isZtlLookAheadAlertPayload,
	listProactiveClinicalAlerts,
	persistEmrAlerts,
	persistRetentionSummaries,
	persistSanpinDigests,
	persistZtlAlerts,
	safeLogAlertPersistenceError,
} from "./proactiveAlertsRepository.js";
import {
	runWeeklyRetentionScan,
	type WeeklyRetentionSummary,
} from "./abandonedTreatmentHunterDaemon.js";
import {
	type ActionTaskMaterializationTickResult,
	type AdvisoryLockClient,
	type AdvisoryLockPool,
	buildScheduledDaemonJobs,
	type DaemonJobName,
	type DaemonSchedulerOptions,
	type ProactiveAlertsAggregate,
	resolveActionTaskMaterializeIntervalMs,
	runActionTaskMaterializationTick,
	type ScheduledDaemonJob,
} from "./daemonJobRegistry.js";
import {
	type EmrSaviorDraftAlert,
	runEmrSaviorScan,
} from "./emrSaviorDaemon.js";
import {
	type MdlpOutboxDaemonDigest,
	type MdlpOutboxDaemonOptions,
	runMdlpOutboxDaemon,
} from "./mdlpOutboxDaemon.js";
import {
	runSanpinAndInventoryAudit,
	type SanpinAndInventoryAuditDigest,
} from "./sanpinAndInventoryDaemon.js";
import {
	type GapFillerAlert,
	triggerSmartGapFiller,
} from "./smartGapFillerService.js";
import {
	runZtlLookAheadScan,
	type ZtlLookAheadAlert,
} from "./ztlLookAheadDaemon.js";
import {
	type AuditPartitionLifecycleResult,
	type EnsureAuditPartitionsOptions,
	ensureAuditQuarterPartitions,
	runAuditPartitionLifecycleSafe,
} from "./auditPartitionLifecycle.js";
import {
	type RunSyncWatermarkMaintenanceOptions,
	runSyncWatermarkMaintenance,
	type SyncWatermarkMaintenanceSummary,
} from "../sync/syncWatermarkMaintenanceService.js";

export type {
	DaemonJobName,
	DaemonSchedulerOptions,
	ProactiveAlertsAggregate,
	ScheduledDaemonJob,
} from "./daemonJobRegistry.js";
export {
	runMdlpOutboxDaemon,
	type MdlpOutboxDaemonDigest,
	type MdlpOutboxDaemonOptions,
	type MdlpTransportFn,
	type MdlpTransportResult,
} from "./mdlpOutboxDaemon.js";

const defaultDaemonLogger = createApiLogger("daemonScheduler");

export type DaemonAdvisoryLockName =
	| DaemonJobName
	| "sync_watermark_maintenance"
	| "action_task_materializer";

export async function acquireSessionAdvisoryLock(
	jobName: DaemonAdvisoryLockName,
	lockPool: AdvisoryLockPool = getDirectPool(),
): Promise<{ client: AdvisoryLockClient | null; acquired: boolean }> {
	let client: AdvisoryLockClient | null = null;
	try {
		client = await lockPool.connect();
		const lockResult = await client.query(
			"SELECT pg_try_advisory_lock(hashtext($1)) AS acquired",
			[`daemon_${jobName}`],
		);
		const acquired = lockResult.rows[0]?.acquired === true;
		if (!acquired) {
			try {
				client.release();
			} catch (releaseErr: unknown) {
				defaultDaemonLogger.warn(
					{ err: safeLogError(releaseErr), jobName },
					"[DaemonScheduler] Failed to release advisory lock connection after contention",
				);
			}
			return { client: null, acquired: false };
		}
		return { client, acquired: true };
	} catch (err: unknown) {
		defaultDaemonLogger.error(
			{ err: safeLogError(err), jobName },
			"[DaemonScheduler] Advisory lock acquisition failed; failing closed to prevent split-brain",
		);
		if (client) {
			try {
				client.release(true);
			} catch (cleanupErr: unknown) {
				defaultDaemonLogger.warn(
					{ err: safeLogError(cleanupErr), jobName },
					"[DaemonScheduler] Failed to destroy broken pool client after lock error",
				);
			}
		}
		return { client: null, acquired: false };
	}
}

export async function releaseSessionAdvisoryLock(
	client: AdvisoryLockClient | null,
	jobName: DaemonAdvisoryLockName,
): Promise<void> {
	if (!client) return;
	let unlockFailed = false;
	try {
		await client.query("SELECT pg_advisory_unlock(hashtext($1))", [`daemon_${jobName}`]);
	} catch (err: unknown) {
		unlockFailed = true;
		defaultDaemonLogger.warn(
			{ err: safeLogError(err), jobName },
			"[DaemonScheduler] Failed to unlock session advisory lock; destroying connection",
		);
	} finally {
		try {
			client.release(unlockFailed ? true : undefined);
		} catch (releaseErr: unknown) {
			defaultDaemonLogger.warn(
				{ err: safeLogError(releaseErr), jobName },
				"[DaemonScheduler] Failed to release advisory lock connection",
			);
		}
	}
}

export class DaemonScheduler {
	private timer: NodeJS.Timeout | null = null;
	private isRunning = false;
	private isChecking = false;
	private stopRequested = false;
	private lastAgentHeartbeatAtMs = 0;
	private lastSyncWatermarkMaintenanceAtMs = 0;
	private lastActionTaskMaterializeAtMs = 0;
	private lastExecutedDateHourMinute = new BoundedTtlMap<string, string>({
		maxEntries: 4096,
		ttlMs: 48 * 60 * 60_000,
	});
	private orgTimeZoneCache = new BoundedTtlMap<string, string>({
		maxEntries: 2048,
		ttlMs: 5 * 60_000,
	});
	private options: DaemonSchedulerOptions;
	private nowProvider: () => Date;

	private cachedZtlAlerts: ZtlLookAheadAlert[] = [];
	private cachedEmrAlerts: EmrSaviorDraftAlert[] = [];
	private cachedRetentionSummaries: WeeklyRetentionSummary[] = [];
	private cachedSanpinDigests: SanpinAndInventoryAuditDigest[] = [];
	private cachedGapFillerAlerts = new BoundedTtlMap<string, GapFillerAlert>({
		maxEntries: 1000,
		ttlMs: 60 * 60_000,
	});

	public readonly jobs: ScheduledDaemonJob[];

	constructor(options?: DaemonSchedulerOptions) {
		this.options = {
			organizationId: options?.organizationId ?? "",
			pollIntervalMs: options?.pollIntervalMs ?? 30000,
			enableZtlLookAhead: options?.enableZtlLookAhead ?? true,
			enableEmrSavior: options?.enableEmrSavior ?? true,
			enableSanpinAndInventory: options?.enableSanpinAndInventory ?? true,
			enableWeeklyRetention: options?.enableWeeklyRetention ?? true,
			enableMdlpOutbox: options?.enableMdlpOutbox ?? true,
			enableRevenueAutopilot: options?.enableRevenueAutopilot ?? true,
			enableSyncWatermarkMaintenance: options?.enableSyncWatermarkMaintenance ?? true,
			syncWatermarkMaintenanceIntervalMs:
				options?.syncWatermarkMaintenanceIntervalMs ?? 60 * 60_000,
			enableActionTaskMaterializer: options?.enableActionTaskMaterializer ?? true,
			actionTaskMaterializeIntervalMs: options?.actionTaskMaterializeIntervalMs,
			advisoryLockPool: options?.advisoryLockPool,
			logger: options?.logger ?? defaultDaemonLogger,
		};

		this.nowProvider = options?.nowProvider ?? (() => new Date());

		this.jobs = buildScheduledDaemonJobs({
			setZtlAlerts: (alerts) => {
				this.cachedZtlAlerts = alerts;
				void persistZtlAlerts(alerts).catch((err: unknown) =>
					safeLogAlertPersistenceError(err, "ztl_lookahead"),
				);
			},
			setEmrAlerts: (alerts) => {
				this.cachedEmrAlerts = alerts;
				void persistEmrAlerts(alerts).catch((err: unknown) =>
					safeLogAlertPersistenceError(err, "emr_savior"),
				);
			},
			setSanpinDigests: (digests) => {
				this.cachedSanpinDigests = digests;
				void persistSanpinDigests(digests).catch((err: unknown) =>
					safeLogAlertPersistenceError(err, "sanpin_inventory"),
				);
			},
			setRetentionSummaries: (summaries) => {
				this.cachedRetentionSummaries = summaries;
				void persistRetentionSummaries(summaries).catch((err: unknown) =>
					safeLogAlertPersistenceError(err, "weekly_retention"),
				);
			},
		});
	}

	private log(msg: string): void {
		const logger = this.options.logger ?? defaultDaemonLogger;
		if (typeof logger === "function") {
			logger(`[DaemonScheduler] ${msg}`);
		} else if (logger && typeof logger.info === "function") {
			logger.info(`[DaemonScheduler] ${msg}`);
		} else {
			defaultDaemonLogger.info(msg);
		}
	}

	public start(startOptions?: { logger?: DaemonSchedulerOptions["logger"] }): void {
		if (startOptions?.logger !== undefined) {
			this.options.logger = startOptions.logger;
		}
		registerRevenueTaskHandlers();
		registerSupplyEdoTaskHandlers();
		if (this.isRunning) return;
		this.stopRequested = false;
		this.isRunning = true;
		this.log("Starting daemon scheduler background loop...");

		const pollMs = this.options.pollIntervalMs ?? 30000;
		const timer = setInterval(() => {
			this.checkAndRunJobs().catch((err: unknown) => {
				const msg = err instanceof Error ? err.message : String(err);
				this.log(`Error during checkAndRunJobs: ${msg}`);
			});
		}, pollMs);
		timer.unref();
		this.timer = timer;

		this.checkAndRunJobs().catch((err: unknown) => {
			const msg = err instanceof Error ? err.message : String(err);
			this.log(`Initial check error: ${msg}`);
		});
		void runAuditPartitionLifecycleSafe({ quartersAhead: 6 }).catch((err: unknown) => {
			const msg = err instanceof Error ? err.message : String(err);
			this.log(`Audit partition lifecycle error: ${msg}`);
		});
	}

	public stop(): void {
		this.stopRequested = true;
		if (this.timer) {
			clearInterval(this.timer);
			this.timer = null;
		}
		this.isRunning = false;
		this.log("Daemon scheduler stopped.");
	}

	public getActiveStatus(): boolean {
		return this.isRunning;
	}

	public getCachedZtlAlerts(): readonly ZtlLookAheadAlert[] {
		return this.cachedZtlAlerts;
	}

	public getCachedEmrAlerts(): readonly EmrSaviorDraftAlert[] {
		return this.cachedEmrAlerts;
	}

	public getCachedRetentionSummaries(): readonly WeeklyRetentionSummary[] {
		return this.cachedRetentionSummaries;
	}

	public getCachedSanpinDigests(): readonly SanpinAndInventoryAuditDigest[] {
		return this.cachedSanpinDigests;
	}

	public getCachedGapFillerAlerts(): ReadonlyMap<string, GapFillerAlert> {
		return new Map(this.cachedGapFillerAlerts.entries());
	}

	private isJobEnabled(name: DaemonJobName): boolean {
		if (name === "ztl_lookahead_0800") return this.options.enableZtlLookAhead !== false;
		if (name === "emr_savior_2100") return this.options.enableEmrSavior !== false;
		if (name === "sanpin_inventory_2130") {
			return this.options.enableSanpinAndInventory !== false;
		}
		if (name === "weekly_retention_sunday") {
			return this.options.enableWeeklyRetention !== false;
		}
		if (
			name === "owner_morning_forecast" ||
			name === "owner_evening_digest" ||
			name === "plan_hunter_tick" ||
			name === "nps_dispatch_tick"
		) {
			if (isGlobalAutopilotKillSwitchActive()) return false;
			return this.options.enableRevenueAutopilot !== false;
		}
		return true;
	}

	private async resolveOrgTimeZone(organizationId: string): Promise<string> {
		const cached = this.orgTimeZoneCache.get(organizationId);
		if (cached) return cached;
		try {
			const tz = await withTenantReadCtx(organizationId, (tx) =>
				clinicTimeZone(organizationId, tx),
			);
			const resolved = tz || DEFAULT_CLINIC_TIME_ZONE;
			this.orgTimeZoneCache.set(organizationId, resolved);
			return resolved;
		} catch (err: unknown) {
			defaultDaemonLogger.debug(
				{ err: safeLogError(err), organizationId },
				"[DaemonScheduler] Failed to resolve clinic timezone, using default",
			);
			return DEFAULT_CLINIC_TIME_ZONE;
		}
	}

	/**
	 * Evaluates current time against each organization's `clinics.timezone`
	 * and executes matching tasks under a dedicated-connection session advisory lock.
	 */
	public async checkAndRunJobs(now?: Date): Promise<DaemonJobName[]> {
		if (this.isChecking) return [];
		this.isChecking = true;
		try {
			const currentNow = now ?? this.nowProvider();
			const executedJobs: DaemonJobName[] = [];

			let orgIds: string[];
			if (this.options.organizationId) {
				orgIds = [this.options.organizationId];
			} else {
				try {
					orgIds = await listActiveOrganizationIds();
				} catch (err: unknown) {
					defaultDaemonLogger.warn(
						{ err: safeLogError(err) },
						"[DaemonScheduler] Failed to list active organizations",
					);
					orgIds = [];
				}
			}

			const orgWallTimes = new Map<
				string,
				{ dateKey: string; hm: string; weekday: number }
			>();
			for (const orgId of orgIds) {
				const tz = await this.resolveOrgTimeZone(orgId);
				const parts = extractWallTimePartsInTimeZone(currentNow, tz);
				if (parts) {
					orgWallTimes.set(orgId, parts);
				}
			}

			for (const job of this.jobs) {
				if (!this.isJobEnabled(job.name)) continue;

				if (job.scope === "global") {
					const utcWall = extractWallTimePartsInTimeZone(currentNow, "UTC");
					if (!utcWall) continue;
					if (job.daysOfWeek && !job.daysOfWeek.includes(utcWall.weekday)) continue;
					if (job.scheduledTime !== utcWall.hm) continue;
					const globalDedupeKey = `${job.name}:__global__`;
					const globalDedupeValue = `${utcWall.dateKey}_${utcWall.hm}`;
					if (this.lastExecutedDateHourMinute.get(globalDedupeKey) === globalDedupeValue) {
						continue;
					}
					const lock = await acquireSessionAdvisoryLock(
						job.name,
						this.options.advisoryLockPool,
					);
					if (!lock.acquired) continue;
					try {
						const semResult = await backgroundTaskGovernor.runWithSemaphore(
							`daemon:${job.name}`,
							() => job.runner({ now: currentNow }),
							{ skipIfPoolBusy: true },
						);
						if (semResult.executed) {
							this.lastExecutedDateHourMinute.set(globalDedupeKey, globalDedupeValue);
							executedJobs.push(job.name);
							this.log(`Successfully completed global job «${job.name}».`);
						} else {
							this.log(
								`Global job «${job.name}» deferred: PG pool has waiting HTTP queries.`,
							);
						}
					} catch (err: unknown) {
						const errorMsg = err instanceof Error ? err.message : String(err);
						this.log(`Global job «${job.name}» failed: ${errorMsg}`);
					} finally {
						await releaseSessionAdvisoryLock(lock.client, job.name);
					}
					continue;
				}

				const dueOrgs: Array<{ orgId: string; dedupeValue: string }> = [];
				for (const [orgId, wall] of orgWallTimes.entries()) {
					if (job.daysOfWeek && !job.daysOfWeek.includes(wall.weekday)) continue;
					if (job.scheduledTime !== wall.hm) continue;
					const dedupeKey = `${job.name}:${orgId}`;
					const dedupeValue = `${wall.dateKey}_${wall.hm}`;
					if (this.lastExecutedDateHourMinute.get(dedupeKey) === dedupeValue) continue;
					dueOrgs.push({ orgId, dedupeValue });
				}

				if (dueOrgs.length === 0) continue;

				const lock = await acquireSessionAdvisoryLock(
					job.name,
					this.options.advisoryLockPool,
				);
				if (!lock.acquired) {
					this.log(
						`Job «${job.name}» skipped: advisory lock unavailable or held by another cluster instance.`,
					);
					continue;
				}

				this.log(
					`Executing scheduled job «${job.name}» for ${dueOrgs.length} clinic(s) (${job.description})...`,
				);

				try {
					let ranAny = false;
					for (const item of dueOrgs) {
						const semResult = await backgroundTaskGovernor.runWithSemaphore(
							`daemon:${job.name}`,
							() =>
								job.runner({
									organizationId: item.orgId,
									now: currentNow,
								}),
							{ skipIfPoolBusy: true },
						);
						if (semResult.executed) {
							// Record deduplication key ONLY after semaphore acquisition & execution
							// so a transient PG pool busy deferral never drops the clinic until tomorrow.
							this.lastExecutedDateHourMinute.set(
								`${job.name}:${item.orgId}`,
								item.dedupeValue,
							);
							ranAny = true;
						} else {
							this.log(
								`Job «${job.name}» deferred for org ${item.orgId}: PG pool has waiting HTTP queries.`,
							);
						}
					}
					if (ranAny) {
						executedJobs.push(job.name);
						this.log(`Successfully completed job «${job.name}».`);
					}
				} catch (err: unknown) {
					const errorMsg = err instanceof Error ? err.message : String(err);
					this.log(`Job «${job.name}» failed: ${errorMsg}`);
				} finally {
					await releaseSessionAdvisoryLock(lock.client, job.name);
				}
			}

			if (this.options.enableMdlpOutbox !== false) {
				try {
					await backgroundTaskGovernor.runWithSemaphore(
						"daemon:mdlp_outbox",
						() =>
							runMdlpOutboxDaemon({
								organizationId: this.options.organizationId || undefined,
							}),
						{ skipIfPoolBusy: true },
					);
				} catch (mdlpErr: unknown) {
					const msg = mdlpErr instanceof Error ? mdlpErr.message : String(mdlpErr);
					this.log(`MDLP Outbox daemon execution failed: ${msg}`);
				}
			}

			if (
				!this.options.advisoryLockPool &&
				currentNow.getTime() - this.lastAgentHeartbeatAtMs >= 5 * 60_000
			) {
				try {
					const heartbeatResult = await backgroundTaskGovernor.runWithSemaphore(
						"daemon:agent_scheduled_heartbeat",
						() =>
							this.triggerAgentScheduledTasksTick({
								...(this.options.organizationId
									? { organizationId: this.options.organizationId }
									: {}),
								now: currentNow,
							}),
						{ skipIfPoolBusy: true },
					);
					if (heartbeatResult.executed) {
						this.lastAgentHeartbeatAtMs = currentNow.getTime();
					}
				} catch (heartbeatErr: unknown) {
					const msg =
						heartbeatErr instanceof Error
							? heartbeatErr.message
							: String(heartbeatErr);
					this.log(`Agent scheduled heartbeat tick failed: ${msg}`);
				}
			}

			if (
				!this.stopRequested &&
				!this.options.advisoryLockPool &&
				this.options.enableSyncWatermarkMaintenance !== false &&
				currentNow.getTime() - this.lastSyncWatermarkMaintenanceAtMs >=
					(this.options.syncWatermarkMaintenanceIntervalMs ?? 60 * 60_000)
			) {
				const syncLock = await acquireSessionAdvisoryLock(
					"sync_watermark_maintenance",
					this.options.advisoryLockPool,
				);
				if (syncLock.acquired) {
					try {
						if (!this.stopRequested) {
							const syncSemResult = await backgroundTaskGovernor.runWithSemaphore(
								"daemon:sync_watermark_maintenance",
								() =>
									this.triggerSyncWatermarkMaintenance({
										...(this.options.organizationId
											? { organizationId: this.options.organizationId }
											: {}),
										now: currentNow,
										shouldStop: () => this.stopRequested,
									}),
								{ skipIfPoolBusy: true },
							);
							if (syncSemResult.executed) {
								this.lastSyncWatermarkMaintenanceAtMs = currentNow.getTime();
							}
						}
					} catch (syncMaintErr: unknown) {
						const msg =
							syncMaintErr instanceof Error
								? syncMaintErr.message
								: String(syncMaintErr);
						this.log(`Sync watermark maintenance failed: ${msg}`);
					} finally {
						await releaseSessionAdvisoryLock(
							syncLock.client,
							"sync_watermark_maintenance",
						);
					}
				}
			}

			if (
				!this.stopRequested &&
				!this.options.advisoryLockPool &&
				this.options.enableActionTaskMaterializer !== false &&
				currentNow.getTime() - this.lastActionTaskMaterializeAtMs >=
					(this.options.actionTaskMaterializeIntervalMs ??
						resolveActionTaskMaterializeIntervalMs())
			) {
				const taskLock = await acquireSessionAdvisoryLock(
					"action_task_materializer",
					this.options.advisoryLockPool,
				);
				if (taskLock.acquired) {
					try {
						if (!this.stopRequested) {
							const taskSemResult = await backgroundTaskGovernor.runWithSemaphore(
								"daemon:action_task_materializer",
								() =>
									this.triggerActionTaskMaterialization({
										...(this.options.organizationId
											? { organizationId: this.options.organizationId }
											: {}),
										now: currentNow,
										shouldStop: () => this.stopRequested,
									}),
								{ skipIfPoolBusy: true },
							);
							if (taskSemResult.executed) {
								this.lastActionTaskMaterializeAtMs = currentNow.getTime();
							}
						}
					} catch (taskMatErr: unknown) {
						const msg =
							taskMatErr instanceof Error
								? taskMatErr.message
								: String(taskMatErr);
						this.log(`Action task materialization failed: ${msg}`);
					} finally {
						await releaseSessionAdvisoryLock(
							taskLock.client,
							"action_task_materializer",
						);
					}
				}
			}

			return executedJobs;
		} finally {
			this.isChecking = false;
		}
	}

	public async triggerZtlScan(options?: {
		organizationId?: string | undefined;
		lookAheadHours?: number | undefined;
		now?: Date | undefined;
	}): Promise<ZtlLookAheadAlert[]> {
		const args: {
			organizationId?: string;
			lookAheadHours?: number;
			now?: Date;
		} = {};
		if (options?.organizationId) args.organizationId = options.organizationId;
		if (options?.lookAheadHours !== undefined) {
			args.lookAheadHours = options.lookAheadHours;
		}
		if (options?.now) args.now = options.now;
		return runZtlLookAheadScan(args);
	}

	public async triggerEmrSaviorScan(options?: {
		organizationId?: string | undefined;
		targetDate?: Date | undefined;
	}): Promise<EmrSaviorDraftAlert[]> {
		const args: { organizationId?: string; targetDate?: Date } = {};
		if (options?.organizationId) args.organizationId = options.organizationId;
		if (options?.targetDate) args.targetDate = options.targetDate;
		return runEmrSaviorScan(args);
	}

	public async triggerRetentionScan(options?: {
		organizationId?: string | undefined;
		now?: Date | undefined;
	}): Promise<WeeklyRetentionSummary[]> {
		const args: {
			organizationId?: string | undefined;
			now?: Date | undefined;
		} = {};
		if (options?.organizationId) args.organizationId = options.organizationId;
		if (options?.now) args.now = options.now;
		return runWeeklyRetentionScan(args);
	}

	public async triggerGapFiller(
		cancelledAppointmentId: string,
		options?: {
			organizationId?: string | undefined;
			maxCandidates?: number | undefined;
		},
	): Promise<GapFillerAlert | null> {
		const resolvedOrgId = options?.organizationId?.trim() || this.options.organizationId?.trim();
		if (!resolvedOrgId) {
			defaultDaemonLogger.warn(
				{ cancelledAppointmentId },
				"[DaemonScheduler] triggerGapFiller skipped: organizationId is required",
			);
			return null;
		}
		const args: {
			organizationId: string;
			maxCandidates?: number | undefined;
		} = { organizationId: resolvedOrgId };
		if (options?.maxCandidates !== undefined) {
			args.maxCandidates = options.maxCandidates;
		}
		return triggerSmartGapFiller(cancelledAppointmentId, args);
	}

	public async triggerSanpinAndInventoryAudit(options?: {
		organizationId?: string | undefined;
		now?: Date | undefined;
		lookbackHours?: number | undefined;
		warningWindowDays?: number | undefined;
	}): Promise<SanpinAndInventoryAuditDigest[]> {
		const args: {
			organizationId?: string | undefined;
			now?: Date | undefined;
			lookbackHours?: number | undefined;
			warningWindowDays?: number | undefined;
		} = {};
		if (options?.organizationId) args.organizationId = options.organizationId;
		if (options?.now) args.now = options.now;
		if (options?.lookbackHours !== undefined) {
			args.lookbackHours = options.lookbackHours;
		}
		if (options?.warningWindowDays !== undefined) {
			args.warningWindowDays = options.warningWindowDays;
		}
		return runSanpinAndInventoryAudit(args);
	}

	public async getProactiveAlerts(options?: {
		organizationId?: string;
		liveScan?: boolean;
	}): Promise<ProactiveAlertsAggregate> {
		const orgId = options?.organizationId;
		const now = this.nowProvider();

		if (orgId && !options?.liveScan) {
			const persistedRows = await listProactiveClinicalAlerts(orgId);
			if (persistedRows.length > 0) {
				const ztlAlerts: ZtlLookAheadAlert[] = [];
				const emrSaviorDrafts: EmrSaviorDraftAlert[] = [];
				const retentionSummaries: WeeklyRetentionSummary[] = [];
				const sanpinAndInventoryDigests: SanpinAndInventoryAuditDigest[] = [];

				for (const row of persistedRows) {
					const payload = row.payloadJson;
					if (row.alertDomain === "ztl_lookahead" && isZtlLookAheadAlertPayload(payload)) {
						ztlAlerts.push(payload);
					} else if (row.alertDomain === "emr_savior" && isEmrSaviorDraftAlertPayload(payload)) {
						emrSaviorDrafts.push(payload);
					} else if (row.alertDomain === "weekly_retention" && isWeeklyRetentionSummaryPayload(payload)) {
						retentionSummaries.push(payload);
					} else if (row.alertDomain === "sanpin_inventory" && isSanpinAuditDigestPayload(payload)) {
						sanpinAndInventoryDigests.push(payload);
					}
				}

				let totalPersisted = ztlAlerts.length + emrSaviorDrafts.length;
				for (const r of retentionSummaries) {
					totalPersisted += r.topPriorityPatients.length;
				}
				for (const d of sanpinAndInventoryDigests) {
					totalPersisted +=
						d.sanpinAlerts.length + d.inventoryDiscrepancyAlerts.length;
				}

				return {
					ztlAlerts,
					emrSaviorDrafts,
					retentionSummaries,
					sanpinAndInventoryDigests,
					totalAlertsCount: totalPersisted,
					scannedAt: now.toISOString(),
				};
			}
		}

		const [
			ztlAlerts,
			emrSaviorDrafts,
			retentionSummaries,
			sanpinAndInventoryDigests,
		] = await Promise.all([
			this.triggerZtlScan(orgId ? { organizationId: orgId, now } : { now }),
			this.triggerEmrSaviorScan(
				orgId ? { organizationId: orgId, targetDate: now } : { targetDate: now },
			),
			this.triggerRetentionScan(orgId ? { organizationId: orgId, now } : { now }),
			this.triggerSanpinAndInventoryAudit(orgId ? { organizationId: orgId, now } : { now }),
		]);

		await Promise.allSettled([
			persistZtlAlerts(ztlAlerts),
			persistEmrAlerts(emrSaviorDrafts),
			persistRetentionSummaries(retentionSummaries),
			persistSanpinDigests(sanpinAndInventoryDigests),
		]);

		let totalCount = ztlAlerts.length + emrSaviorDrafts.length;
		for (const r of retentionSummaries) {
			totalCount += r.topPriorityPatients.length;
		}
		for (const d of sanpinAndInventoryDigests) {
			totalCount += d.sanpinAlerts.length + d.inventoryDiscrepancyAlerts.length;
		}

		return {
			ztlAlerts,
			emrSaviorDrafts,
			retentionSummaries,
			sanpinAndInventoryDigests,
			totalAlertsCount: totalCount,
			scannedAt: now.toISOString(),
		};
	}

	public async triggerMdlpOutbox(
		options?: MdlpOutboxDaemonOptions,
	): Promise<MdlpOutboxDaemonDigest> {
		const opts: MdlpOutboxDaemonOptions = {};
		const effectiveOrgId =
			options?.organizationId ?? (this.options.organizationId || undefined);
		if (effectiveOrgId !== undefined) opts.organizationId = effectiveOrgId;
		if (options?.batchSize !== undefined) opts.batchSize = options.batchSize;
		if (options?.timeoutMs !== undefined) opts.timeoutMs = options.timeoutMs;
		if (options?.transport !== undefined) opts.transport = options.transport;
		if (options?.workerId !== undefined) opts.workerId = options.workerId;
		return runMdlpOutboxDaemon(opts);
	}

	public async triggerAuditPartitionLifecycle(
		options?: EnsureAuditPartitionsOptions,
	): Promise<AuditPartitionLifecycleResult> {
		return ensureAuditQuarterPartitions(options);
	}

	public async triggerSyncWatermarkMaintenance(
		options?: RunSyncWatermarkMaintenanceOptions,
	): Promise<SyncWatermarkMaintenanceSummary> {
		const effectiveOrgId =
			options?.organizationId ?? (this.options.organizationId || undefined);
		const now = options?.now ?? this.nowProvider();
		return runSyncWatermarkMaintenance({
			...options,
			...(effectiveOrgId !== undefined ? { organizationId: effectiveOrgId } : {}),
			now,
		});
	}

	public async triggerActionTaskMaterialization(options?: {
		organizationId?: string | undefined;
		now?: Date | undefined;
		shouldStop?: (() => boolean) | undefined;
	}): Promise<ActionTaskMaterializationTickResult> {
		const effectiveOrgId =
			options?.organizationId ?? (this.options.organizationId || undefined);
		const now = options?.now ?? this.nowProvider();
		return runActionTaskMaterializationTick({
			...(effectiveOrgId !== undefined ? { organizationId: effectiveOrgId } : {}),
			now,
			...(options?.shouldStop ? { shouldStop: options.shouldStop } : {}),
		});
	}

	public async triggerAgentScheduledTasksTick(options?: {
		organizationId?: string | undefined;
		now?: Date | undefined;
	}): Promise<number> {
		const now = options?.now ?? this.nowProvider();
		const targetOrgs = options?.organizationId
			? [options.organizationId]
			: await listActiveOrganizationIds();
		let executedCount = 0;

		for (const orgId of targetOrgs) {
			const dueTasks = await withTenantReadCtx(orgId, async (tx) =>
				tx
					.select({ id: agentScheduledTasks.id })
					.from(agentScheduledTasks)
					.where(
						and(
							eq(agentScheduledTasks.organizationId, orgId),
							eq(agentScheduledTasks.isEnabled, true),
							or(
								isNull(agentScheduledTasks.nextRunAt),
								lte(agentScheduledTasks.nextRunAt, now),
							),
						),
					)
					.limit(10),
			);

			for (const task of dueTasks) {
				await executeScheduledTaskNow({
					organizationId: orgId,
					taskId: task.id,
				});
				executedCount += 1;
			}
		}

		return executedCount;
	}
}

/**
 * Singleton instance of DaemonScheduler for API server runtime.
 */
export const defaultDaemonScheduler = new DaemonScheduler();
