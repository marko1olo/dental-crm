import type { FastifyBaseLogger } from "fastify";
import { and, eq, inArray } from "drizzle-orm";
import { kopecksToRubles } from "@dental/shared";
import { withTenantReadCtx } from "../../db/rls.js";
import {
	denteTelegramChatLinks,
	organizations,
	users,
} from "../../db/schema.js";
import { isLowSpecEnv } from "../../lib/hddPerformanceConfig.js";
import { createApiLogger, safeLogError } from "../../observability/logger.js";
import { resolveTelegramRuntimeContextWithDb } from "../../routes/telegram/telegramRuntimeResolver.js";
import { sendTelegramTextMessage } from "../../telegramTransport.js";
import { decryptTelegramChatId } from "../../utils/telegramChatRef.js";
import {
	dispatchDueMessages,
	enqueueMessage,
	isAutopilotMasterEnabled,
} from "../communications/dispatcher.js";
import {
	buildDoctorMorningDigest,
	buildExecutiveEveningReport,
} from "../telegram/staffCockpit/digestBuilders.js";
import {
	enrollOrAdvancePlanHunterSequences,
	tickDueAutopilotSequences,
} from "../revenue/planHunter/planHunterEngine.js";
import {
	runWeeklyRetentionScan,
	type WeeklyRetentionSummary,
} from "./abandonedTreatmentHunterDaemon.js";
import {
	type EmrSaviorDraftAlert,
	runEmrSaviorScan,
} from "./emrSaviorDaemon.js";
import {
	runSanpinAndInventoryAudit,
	type SanpinAndInventoryAuditDigest,
} from "./sanpinAndInventoryDaemon.js";
import {
	runZtlLookAheadScan,
	type ZtlLookAheadAlert,
} from "./ztlLookAheadDaemon.js";
import { listActiveOrganizationIds } from "../../db/tenantIterator.js";
import { materializeOrganizationActionTasks } from "../tasks/actionTaskMaterializer.js";
import { ensureAuditQuarterPartitions } from "./auditPartitionLifecycle.js";

const registryLogger = createApiLogger("daemonJobRegistry");

export const ACTION_TASK_MATERIALIZE_INTERVAL_MS = 10 * 60_000;
export const ACTION_TASK_LOW_SPEC_INTERVAL_MS = 30 * 60_000;

export function resolveActionTaskMaterializeIntervalMs(
	env: NodeJS.ProcessEnv = process.env,
): number {
	return isLowSpecEnv(env)
		? ACTION_TASK_LOW_SPEC_INTERVAL_MS
		: ACTION_TASK_MATERIALIZE_INTERVAL_MS;
}

export interface ActionTaskMaterializationTickResult {
	readonly organizationsProcessed: number;
	readonly failedOrganizations: number;
	readonly intervalMs: number;
}

export async function runActionTaskMaterializationTick(options?: {
	readonly organizationId?: string | undefined;
	readonly now?: Date | undefined;
	readonly shouldStop?: (() => boolean) | undefined;
}): Promise<ActionTaskMaterializationTickResult> {
	const now = options?.now ?? new Date();
	const intervalMs = resolveActionTaskMaterializeIntervalMs();
	const orgIds = options?.organizationId
		? [options.organizationId]
		: await listActiveOrganizationIds();

	let organizationsProcessed = 0;
	let failedOrganizations = 0;

	for (const orgId of orgIds) {
		if (options?.shouldStop?.()) break;
		try {
			await materializeOrganizationActionTasks(orgId, { now });
			organizationsProcessed += 1;
		} catch (err: unknown) {
			failedOrganizations += 1;
			registryLogger.warn(
				{ err: safeLogError(err), organizationId: orgId },
				"[action_task_materializer] Failed to materialize tasks for organization",
			);
		}
		await new Promise<void>((resolve) => {
			setImmediate(resolve);
		});
	}

	return {
		organizationsProcessed,
		failedOrganizations,
		intervalMs,
	};
}

export type DaemonJobName =
	| "audit_partition_lifecycle"
	| "ztl_lookahead_0800"
	| "owner_morning_forecast"
	| "plan_hunter_tick"
	| "nps_dispatch_tick"
	| "emr_savior_2100"
	| "owner_evening_digest"
	| "sanpin_inventory_2130"
	| "weekly_retention_sunday";

export interface ScheduledDaemonJob {
	readonly name: DaemonJobName;
	readonly description: string;
	readonly scheduledTime: string; // "HH:MM" in 24-hour format
	readonly scope?: "org" | "global" | undefined;
	readonly daysOfWeek?: number[]; // [0 = Sun, 1 = Mon, ..., 6 = Sat]
	readonly runner: (options?: {
		organizationId?: string;
		now?: Date;
	}) => Promise<unknown>;
}

export interface AdvisoryLockClient {
	query: (
		sqlText: string,
		values?: string[],
	) => Promise<{ rows: Array<{ acquired?: unknown }> }>;
	release: (destroy?: boolean | Error) => void;
}

export interface AdvisoryLockPool {
	connect: () => Promise<AdvisoryLockClient>;
}

export interface DaemonSchedulerOptions {
	organizationId?: string | undefined;
	pollIntervalMs?: number | undefined;
	enableZtlLookAhead?: boolean | undefined;
	enableEmrSavior?: boolean | undefined;
	enableSanpinAndInventory?: boolean | undefined;
	enableWeeklyRetention?: boolean | undefined;
	enableMdlpOutbox?: boolean | undefined;
	enableRevenueAutopilot?: boolean | undefined;
	enableSyncWatermarkMaintenance?: boolean | undefined;
	syncWatermarkMaintenanceIntervalMs?: number | undefined;
	enableActionTaskMaterializer?: boolean | undefined;
	actionTaskMaterializeIntervalMs?: number | undefined;
	advisoryLockPool?: AdvisoryLockPool | undefined;
	logger?:
		| FastifyBaseLogger
		| {
				info?: (msg: string) => void;
				warn?: (msg: string) => void;
				error?: (msg: string) => void;
		  }
		| ((msg: string) => void)
		| undefined;
	nowProvider?: (() => Date) | undefined;
}

export interface ProactiveAlertsAggregate {
	readonly ztlAlerts: ZtlLookAheadAlert[];
	readonly emrSaviorDrafts: EmrSaviorDraftAlert[];
	readonly retentionSummaries: WeeklyRetentionSummary[];
	readonly sanpinAndInventoryDigests: SanpinAndInventoryAuditDigest[];
	readonly totalAlertsCount: number;
	readonly scannedAt: string;
}

export function buildScheduledDaemonJobs(caches: {
	setZtlAlerts: (alerts: ZtlLookAheadAlert[]) => void;
	setEmrAlerts: (alerts: EmrSaviorDraftAlert[]) => void;
	setSanpinDigests: (digests: SanpinAndInventoryAuditDigest[]) => void;
	setRetentionSummaries: (summaries: WeeklyRetentionSummary[]) => void;
}): ScheduledDaemonJob[] {
	return [
		{
			name: "audit_partition_lifecycle",
			description: "03:15 UTC Daily Audit Partition Lifecycle (N+2..N+6 Quarters Ahead)",
			scheduledTime: "03:15",
			scope: "global",
			runner: async (opts) =>
				ensureAuditQuarterPartitions({
					now: opts?.now,
					quartersAhead: 6,
				}),
		},
		{
			name: "ztl_lookahead_0800",
			description: "08:00 AM Proactive ZTL Dental Lab Orders Look-Ahead Scan",
			scheduledTime: "08:00",
			runner: async (opts) => {
				const args: {
					organizationId?: string | undefined;
					now?: Date | undefined;
				} = {};
				if (opts?.organizationId) args.organizationId = opts.organizationId;
				if (opts?.now) args.now = opts.now;
				const alerts = await runZtlLookAheadScan(args);
				caches.setZtlAlerts(alerts);
				return alerts;
			},
		},
		{
			name: "emr_savior_2100",
			description: "21:00 PM EMR Savior draft helper for medical record shift closure",
			scheduledTime: "21:00",
			runner: async (opts) => {
				const args: {
					organizationId?: string | undefined;
					targetDate?: Date | undefined;
				} = {};
				if (opts?.organizationId) args.organizationId = opts.organizationId;
				if (opts?.now) args.targetDate = opts.now;
				const alerts = await runEmrSaviorScan(args);
				caches.setEmrAlerts(alerts);
				return alerts;
			},
		},
		{
			name: "sanpin_inventory_2130",
			description:
				"21:30 PM SanPiN 3.3686-21 Kraft Packs & Expensive Materials Inventory Reconciliation",
			scheduledTime: "21:30",
			runner: async (opts) => {
				const args: {
					organizationId?: string | undefined;
					now?: Date | undefined;
				} = {};
				if (opts?.organizationId) args.organizationId = opts.organizationId;
				if (opts?.now) args.now = opts.now;
				const digests = await runSanpinAndInventoryAudit(args);
				caches.setSanpinDigests(digests);
				return digests;
			},
		},
		{
			name: "weekly_retention_sunday",
			description:
				"Weekly Sunday 22:00 PM Retention & Abandoned Treatment Hunter",
			scheduledTime: "22:00",
			daysOfWeek: [0],
			runner: async (opts) => {
				const args: {
					organizationId?: string | undefined;
					now?: Date | undefined;
				} = {};
				if (opts?.organizationId) args.organizationId = opts.organizationId;
				if (opts?.now) args.now = opts.now;
				const summaries = await runWeeklyRetentionScan(args);
				caches.setRetentionSummaries(summaries);
				return summaries;
			},
		},
		{
			name: "owner_morning_forecast",
			description: "08:30 AM Clinic TZ Staff/Owner Morning Schedule Digest",
			scheduledTime: "08:30",
			runner: async (opts) => {
				if (!opts?.organizationId) return null;
				const orgId = opts.organizationId;
				if (!(await isAutopilotMasterEnabled(orgId))) return { skipped: "autopilot_disabled" };
				let runtimeRes: Awaited<ReturnType<typeof resolveTelegramRuntimeContextWithDb>> | null = null;
				try {
					runtimeRes = await resolveTelegramRuntimeContextWithDb(orgId);
				} catch (err: unknown) {
					registryLogger.warn(
						{ err: safeLogError(err), orgId },
						"[owner_morning_forecast] Failed to resolve Telegram runtime context",
					);
				}
				const botToken =
					runtimeRes &&
					runtimeRes.ok &&
					runtimeRes.context.settings.mode !== "disabled"
						? runtimeRes.context.botToken
						: null;
				if (!botToken) return { skipped: "bot_token_missing" };

				// Read linked staff outside any network send
				const staffLinks = await withTenantReadCtx(orgId, async (tx) => {
					const links = await tx
						.select({
							subjectId: denteTelegramChatLinks.subjectId,
							chatTransportRef: denteTelegramChatLinks.chatTransportRef,
						})
						.from(denteTelegramChatLinks)
						.where(
							and(
								eq(denteTelegramChatLinks.organizationId, orgId),
								eq(denteTelegramChatLinks.subjectType, "staff"),
								eq(denteTelegramChatLinks.status, "active"),
							),
						);
					const userIds = links.map((l) => l.subjectId);
					if (userIds.length === 0) return [];
					const staffUsers = await tx
						.select({ id: users.id, role: users.role, fullName: users.fullName })
						.from(users)
						.where(and(eq(users.organizationId, orgId), inArray(users.id, userIds)));
					const userMap = new Map(staffUsers.map((u) => [u.id, u]));
					return links
						.map((l) => ({ link: l, user: userMap.get(l.subjectId) }))
						.filter((e): e is { link: typeof e.link; user: NonNullable<typeof e.user> } => Boolean(e.user));
				}).catch((err: unknown) => {
					registryLogger.warn({ err: safeLogError(err), orgId }, "[owner_morning_forecast] DB read failed");
					return [];
				});

				let sentCount = 0;
				for (const entry of staffLinks) {
					const chatId = decryptTelegramChatId(entry.link.chatTransportRef);
					if (!chatId) continue;
					const digest = await buildDoctorMorningDigest({
						organizationId: orgId,
						doctorUserId: entry.user.id,
						doctorName: entry.user.fullName,
						includeAllDoctors: entry.user.role === "owner" || entry.user.role === "administrator",
					});
					const res = await sendTelegramTextMessage({
						botToken,
						chatId,
						text: digest.text,
						replyMarkup: digest.replyMarkup,
						timeoutMs: 5000,
					});
					if (res.ok) sentCount += 1;
				}
				return { sentCount };
			},
		},
		{
			name: "owner_evening_digest",
			description: "21:15 PM Clinic TZ Owner/Chief Doctor Financial Evening Digest",
			scheduledTime: "21:15",
			runner: async (opts) => {
				if (!opts?.organizationId) return null;
				const orgId = opts.organizationId;
				if (!(await isAutopilotMasterEnabled(orgId))) return { skipped: "autopilot_disabled" };
				let runtimeRes: Awaited<ReturnType<typeof resolveTelegramRuntimeContextWithDb>> | null = null;
				try {
					runtimeRes = await resolveTelegramRuntimeContextWithDb(orgId);
				} catch (err: unknown) {
					registryLogger.warn(
						{ err: safeLogError(err), orgId },
						"[owner_evening_digest] Failed to resolve Telegram runtime context",
					);
				}
				const botToken =
					runtimeRes &&
					runtimeRes.ok &&
					runtimeRes.context.settings.mode !== "disabled"
						? runtimeRes.context.botToken
						: null;
				if (!botToken) return { skipped: "bot_token_missing" };

				const executives = await withTenantReadCtx(orgId, async (tx) => {
					const [orgRow] = await tx
						.select({ clinicMode: organizations.clinicMode })
						.from(organizations)
						.where(eq(organizations.id, orgId))
						.limit(1);
					const links = await tx
						.select({
							subjectId: denteTelegramChatLinks.subjectId,
							chatTransportRef: denteTelegramChatLinks.chatTransportRef,
						})
						.from(denteTelegramChatLinks)
						.where(
							and(
								eq(denteTelegramChatLinks.organizationId, orgId),
								eq(denteTelegramChatLinks.subjectType, "staff"),
								eq(denteTelegramChatLinks.status, "active"),
							),
						);
					if (links.length === 0) return [];
					const staffUsers = await tx
						.select({ id: users.id, role: users.role })
						.from(users)
						.where(
							and(
								eq(users.organizationId, orgId),
								inArray(users.id, links.map((l) => l.subjectId)),
							),
						);
					const roleMap = new Map(staffUsers.map((u) => [u.id, u.role.toLowerCase()]));
					const isSolo = orgRow?.clinicMode === "solo_doctor";
					return links.filter((l) => {
						const r = roleMap.get(l.subjectId) ?? "";
						return (
							r === "owner" ||
							r === "chief_doctor" ||
							r === "manager" ||
							(isSolo && r === "doctor")
						);
					});
				}).catch((err: unknown) => {
					registryLogger.warn({ err: safeLogError(err), orgId }, "[owner_evening_digest] DB read failed");
					return [];
				});

				if (executives.length === 0) return { sentCount: 0 };
				// Build report via READ ONLY TX first, then send outside TX
				const report = await buildExecutiveEveningReport({ organizationId: orgId });
				let sentCount = 0;
				for (const execLink of executives) {
					const chatId = decryptTelegramChatId(execLink.chatTransportRef);
					if (!chatId) continue;
					const res = await sendTelegramTextMessage({
						botToken,
						chatId,
						text: report.text,
						replyMarkup: report.replyMarkup,
						timeoutMs: 5000,
					});
					if (res.ok) sentCount += 1;
				}
				return { sentCount };
			},
		},
		{
			name: "plan_hunter_tick",
			description: "11:00 AM Clinic TZ Daily Unclosed Treatment Plan Follow-Up Scan",
			scheduledTime: "11:00",
			runner: async (opts) => {
				if (!opts?.organizationId) return null;
				const orgId = opts.organizationId;
				if (!(await isAutopilotMasterEnabled(orgId))) return { skipped: "autopilot_disabled" };
				const summaries = await runWeeklyRetentionScan({
					organizationId: orgId,
					now: opts.now,
				});
				caches.setRetentionSummaries(summaries);
				const enrolledRes = await enrollOrAdvancePlanHunterSequences(orgId, {
					now: opts.now,
				});
				const tickRes = await tickDueAutopilotSequences(orgId, {
					now: opts.now,
				});
				return {
					summariesCount: summaries.length,
					enrolled: enrolledRes.enrolled,
					queuedCount: tickRes.advanced,
					converted: tickRes.converted,
					stopped: tickRes.stopped,
					estimatedLostRub: kopecksToRubles(
						summaries.reduce(
							(a, b) => a + b.totalEstimatedLostRevenueKopecks,
							0,
						),
					),
				};
			},
		},
		{
			name: "nps_dispatch_tick",
			description: "12:00 PM Clinic TZ Post-Visit NPS & Outbox Dispatch Tick",
			scheduledTime: "12:00",
			runner: async (opts) => {
				if (!opts?.organizationId) return null;
				if (!(await isAutopilotMasterEnabled(opts.organizationId))) {
					return { skipped: "autopilot_disabled" };
				}
				return dispatchDueMessages({
					organizationId: opts.organizationId,
					batchSize: 25,
					...(opts.now ? { now: opts.now } : {}),
				});
			},
		},
	];
}
