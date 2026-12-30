import {
	C1C4_MIN_CRON_INTERVAL_MINUTES,
	formatDateKeyInTimeZone,
	parseCronIntervalMinutes,
	type CreateScheduledTaskInput,
	type PatchScheduledTaskInput,
	type ScheduledTaskRunStatus,
	type SqlPrecheckKey,
} from "@dental/shared";
import { and, asc, eq, lte, ne, notInArray, sql } from "drizzle-orm";
import { type TenantDb, withTenantReadCtx, withTenantWriteCtx } from "../../db/rls.js";
import {
	agentScheduledTasks,
	appointments,
	cashBoxShifts,
	documentSignatures,
	labOrders,
	proactiveClinicalAlerts,
	users,
	visits,
} from "../../db/schema.js";
import {
	clinicTimeZone,
	DEFAULT_CLINIC_TIME_ZONE,
} from "../../services/reports/managerReports/timezone.js";
import { resolveSealedAiGatewayRoute } from "../modelManifestV2.js";
import { estimateAiCostKopecks, recordAiUsage } from "./../privacy/aiQuotaService.js";
import {
	AiPrivacyBlockedError,
	resolveClinicAiPrivacyPolicy,
} from "./../privacy/aiPrivacyFirewall.js";

export class ScheduledTaskValidationError extends Error {
	readonly statusCode: number;
	readonly code: string;
	constructor(statusCode: number, code: string, message: string) {
		super(message);
		this.name = "ScheduledTaskValidationError";
		this.statusCode = statusCode;
		this.code = code;
	}
}

export function computeNextScheduledRunAt(
	cronExpression: string,
	fromDate: Date = new Date(),
): Date {
	const parsed = parseCronIntervalMinutes(cronExpression);
	const intervalMinutes = parsed.valid
		? Math.max(C1C4_MIN_CRON_INTERVAL_MINUTES, parsed.intervalMinutes)
		: C1C4_MIN_CRON_INTERVAL_MINUTES;
	return new Date(fromDate.getTime() + intervalMinutes * 60_000);
}

export interface SqlPrecheckEvaluation {
	key: SqlPrecheckKey | null;
	anomalyCount: number;
	detailsSummaryRu: string;
	sampleIds: string[];
}

export async function evaluateAllowlistedSqlPrecheck(input: {
	organizationId: string;
	sqlPrecheckKey: SqlPrecheckKey | null;
	clinicTimezone: string;
	tx?: TenantDb | undefined;
}): Promise<SqlPrecheckEvaluation> {
	if (!input.sqlPrecheckKey) {
		return {
			key: null,
			anomalyCount: 1,
			detailsSummaryRu: "Задача запущена по расписанию без SQL pre-check фильтра.",
			sampleIds: [],
		};
	}

	const key = input.sqlPrecheckKey;
	const run = async (tx: TenantDb): Promise<SqlPrecheckEvaluation> => {
		if (key === "precheck.missing_ids_today") {
			const signedPatientsRows = await tx
				.select({ patientId: documentSignatures.patientId })
				.from(documentSignatures)
				.where(eq(documentSignatures.organizationId, input.organizationId));
			const signedSet = new Set(
				signedPatientsRows
					.map((r) => r.patientId)
					.filter((id): id is string => typeof id === "string"),
			);
			const todayAppts = await tx
				.select({
					id: appointments.id,
					patientId: appointments.patientId,
				})
				.from(appointments)
				.where(
					and(
						eq(appointments.organizationId, input.organizationId),
						sql`(${appointments.startsAt} AT TIME ZONE ${input.clinicTimezone})::date = (NOW() AT TIME ZONE ${input.clinicTimezone})::date`,
					),
				)
				.limit(100);
			const missing = todayAppts.filter(
				(a) => a.patientId && !signedSet.has(a.patientId),
			);
			return {
				key,
				anomalyCount: missing.length,
				sampleIds: missing.slice(0, 10).map((m) => m.id),
				detailsSummaryRu:
					missing.length === 0
						? "У всех сегодняшних пациентов оформлены подписанные согласия."
						: `Обнаружено сегодняшних записей без согласия ИДС: ${missing.length}.`,
			};
		}

		if (key === "precheck.unclosed_cash_shifts") {
			const twelveHoursAgo = new Date(Date.now() - 12 * 3600_000);
			const openShifts = await tx
				.select({ id: cashBoxShifts.id })
				.from(cashBoxShifts)
				.where(
					and(
						eq(cashBoxShifts.organizationId, input.organizationId),
						eq(cashBoxShifts.status, "open"),
						lte(cashBoxShifts.openedAt, twelveHoursAgo),
					),
				)
				.limit(25);
			return {
				key,
				anomalyCount: openShifts.length,
				sampleIds: openShifts.map((s) => s.id),
				detailsSummaryRu:
					openShifts.length === 0
						? "Незакрытых кассовых смен старше 12 часов нет."
						: `Обнаружены незакрытые кассовые смены старше 12 часов: ${openShifts.length}.`,
			};
		}

		if (key === "precheck.overdue_lab_orders_24h") {
			const horizon = new Date(Date.now() + 24 * 3600_000);
			const dueOrders = await tx
				.select({ id: labOrders.id })
				.from(labOrders)
				.where(
					and(
						eq(labOrders.organizationId, input.organizationId),
						notInArray(labOrders.status, ["completed", "cancelled"]),
						lte(labOrders.dueDate, horizon),
					),
				)
				.limit(25);
			return {
				key,
				anomalyCount: dueOrders.length,
				sampleIds: dueOrders.map((o) => o.id),
				detailsSummaryRu:
					dueOrders.length === 0
						? "Просроченных или срочных (<24ч) нарядов лаборатории нет."
						: `Зуботехнических нарядов со сроком сдачи <24ч: ${dueOrders.length}.`,
			};
		}

		// precheck.unbilled_rvg_or_anesthesia
		const draftVisits = await tx
			.select({ id: visits.id })
			.from(visits)
			.where(
				and(
					eq(visits.organizationId, input.organizationId),
					ne(visits.status, "voided"),
					sql`(${visits.createdAt} AT TIME ZONE ${input.clinicTimezone})::date = (NOW() AT TIME ZONE ${input.clinicTimezone})::date`,
					sql`(${visits.treatmentPlan} ILIKE '%анестез%' OR ${visits.treatmentPlan} ILIKE '%сним%' OR ${visits.objectiveStatus} ILIKE '%рвг%')`,
				),
			)
			.limit(25);
		return {
			key,
			anomalyCount: draftVisits.length,
			sampleIds: draftVisits.map((v) => v.id),
			detailsSummaryRu:
				draftVisits.length === 0
					? "Визитов с потенциально неучтённой анестезией или снимком не найдено."
					: `Визитов с отметкой о снимке/анестезии для сверки счёта: ${draftVisits.length}.`,
		};
	};

	return input.tx ? run(input.tx) : withTenantReadCtx(input.organizationId, run);
}

export async function listScheduledTasks(input: {
	organizationId: string;
	tx?: TenantDb | undefined;
}) {
	const run = (tx: TenantDb) =>
		tx
			.select()
			.from(agentScheduledTasks)
			.where(eq(agentScheduledTasks.organizationId, input.organizationId))
			.orderBy(asc(agentScheduledTasks.createdAt));
	return input.tx ? run(input.tx) : withTenantReadCtx(input.organizationId, run);
}

export async function createScheduledTask(input: {
	organizationId: string;
	ownerUserId: string;
	payload: CreateScheduledTaskInput;
	tx?: TenantDb | undefined;
}) {
	const cronCheck = parseCronIntervalMinutes(input.payload.cronExpression);
	if (!cronCheck.valid) {
		throw new ScheduledTaskValidationError(
			400,
			"ERR_CRON_INTERVAL_TOO_FREQUENT",
			cronCheck.reason ?? "Минимальный интервал расписания — 60 минут.",
		);
	}

	const run = async (tx: TenantDb) => {
		const [inserted] = await tx
			.insert(agentScheduledTasks)
			.values({
				organizationId: input.organizationId,
				ownerUserId: input.ownerUserId,
				title: input.payload.title,
				cronExpression: input.payload.cronExpression,
				sqlPrecheckKey: input.payload.sqlPrecheckKey,
				promptTemplate: input.payload.promptTemplate,
				skillId: input.payload.skillId,
				maxCostKopecksPerRun: input.payload.maxCostKopecksPerRun,
				maxDailyCostKopecks: input.payload.maxDailyCostKopecks,
				isEnabled: input.payload.isEnabled,
				nextRunAt: computeNextScheduledRunAt(input.payload.cronExpression),
			})
			.returning();
		return inserted;
	};
	return input.tx ? run(input.tx) : withTenantWriteCtx(input.organizationId, run);
}

export async function patchScheduledTask(input: {
	organizationId: string;
	taskId: string;
	payload: PatchScheduledTaskInput;
	tx?: TenantDb | undefined;
}) {
	const run = async (tx: TenantDb) => {
		const [existing] = await tx
			.select()
			.from(agentScheduledTasks)
			.where(
				and(
					eq(agentScheduledTasks.id, input.taskId),
					eq(agentScheduledTasks.organizationId, input.organizationId),
				),
			)
			.limit(1);
		if (!existing) {
			return null;
		}
		const nextPerRun =
			input.payload.maxCostKopecksPerRun ?? existing.maxCostKopecksPerRun;
		const nextDaily =
			input.payload.maxDailyCostKopecks ?? existing.maxDailyCostKopecks;
		if (nextDaily < nextPerRun) {
			throw new ScheduledTaskValidationError(
				400,
				"ERR_BUDGET_CAP_INVALID",
				"Дневной лимит должен быть не меньше лимита на один запуск.",
			);
		}
		const nextCron = input.payload.cronExpression ?? existing.cronExpression;
		if (input.payload.cronExpression) {
			const cronCheck = parseCronIntervalMinutes(input.payload.cronExpression);
			if (!cronCheck.valid) {
				throw new ScheduledTaskValidationError(
					400,
					"ERR_CRON_INTERVAL_TOO_FREQUENT",
					cronCheck.reason ?? "Минимальный интервал расписания — 60 минут.",
				);
			}
		}

		const [updated] = await tx
			.update(agentScheduledTasks)
			.set({
				...(input.payload.title !== undefined
					? { title: input.payload.title }
					: {}),
				...(input.payload.cronExpression !== undefined
					? {
							cronExpression: input.payload.cronExpression,
							nextRunAt: computeNextScheduledRunAt(nextCron),
						}
					: {}),
				...(input.payload.sqlPrecheckKey !== undefined
					? { sqlPrecheckKey: input.payload.sqlPrecheckKey }
					: {}),
				...(input.payload.promptTemplate !== undefined
					? { promptTemplate: input.payload.promptTemplate }
					: {}),
				...(input.payload.skillId !== undefined
					? { skillId: input.payload.skillId }
					: {}),
				...(input.payload.maxCostKopecksPerRun !== undefined
					? { maxCostKopecksPerRun: input.payload.maxCostKopecksPerRun }
					: {}),
				...(input.payload.maxDailyCostKopecks !== undefined
					? { maxDailyCostKopecks: input.payload.maxDailyCostKopecks }
					: {}),
				...(input.payload.isEnabled !== undefined
					? {
							isEnabled: input.payload.isEnabled,
							consecutiveFailures: input.payload.isEnabled ? 0 : existing.consecutiveFailures,
						}
					: {}),
				updatedAt: new Date(),
			})
			.where(
				and(
					eq(agentScheduledTasks.id, existing.id),
					eq(agentScheduledTasks.organizationId, input.organizationId),
				),
			)
			.returning();
		return updated ?? null;
	};
	return input.tx ? run(input.tx) : withTenantWriteCtx(input.organizationId, run);
}

export interface ScheduledTaskExecutionOutcome {
	taskId: string;
	status: ScheduledTaskRunStatus;
	tokensSpent: number;
	costKopecks: number;
	anomalyCount: number;
	summaryRu: string;
}

/**
 * Executes a scheduled task enforcing:
 * 1) Owner RBAC active check (`users.isActive === true` -> else `paused_rbac`)
 * 2) Daily budget cap check (`paused_budget`)
 * 3) Allowlisted SQL Pre-Check Gate = 0 tokens (`skipped_no_anomalies` when `anomalyCount === 0`)
 * 4) Consecutive failures >= 3 auto-pause
 * 5) Zero long PG TX held during any external work
 */
export async function executeScheduledTaskNow(input: {
	organizationId: string;
	taskId: string;
	llmExecutor?: (ctx: {
		prompt: string;
		model: string;
		provider: string;
		baseUrl?: string | undefined;
		usedSealedRelay?: boolean | undefined;
		enforceSealedRelay?: boolean | undefined;
	}) => Promise<{ summaryRu: string; promptTokens: number; completionTokens: number }> | undefined;
}): Promise<ScheduledTaskExecutionOutcome | null> {
	const clinicTimezone =
		(await withTenantReadCtx(input.organizationId, (tx) =>
			clinicTimeZone(input.organizationId, tx),
		)) ?? DEFAULT_CLINIC_TIME_ZONE;
	const todayKey = formatDateKeyInTimeZone(new Date(), clinicTimezone);

	const taskSnapshot = await withTenantReadCtx(input.organizationId, async (tx) => {
		const [task] = await tx
			.select()
			.from(agentScheduledTasks)
			.where(
				and(
					eq(agentScheduledTasks.id, input.taskId),
					eq(agentScheduledTasks.organizationId, input.organizationId),
				),
			)
			.limit(1);
		if (!task) return null;

		const [owner] = await tx
			.select({ id: users.id, isActive: users.isActive, role: users.role })
			.from(users)
			.where(
				and(
					eq(users.id, task.ownerUserId),
					eq(users.organizationId, input.organizationId),
				),
			)
			.limit(1);

		const precheckKey =
			task.sqlPrecheckKey === "precheck.missing_ids_today" ||
			task.sqlPrecheckKey === "precheck.unclosed_cash_shifts" ||
			task.sqlPrecheckKey === "precheck.overdue_lab_orders_24h" ||
			task.sqlPrecheckKey === "precheck.unbilled_rvg_or_anesthesia"
				? task.sqlPrecheckKey
				: null;

		const precheck = await evaluateAllowlistedSqlPrecheck({
			organizationId: input.organizationId,
			sqlPrecheckKey: precheckKey,
			clinicTimezone,
			tx,
		});

		return { task, owner: owner ?? null, precheck };
	});

	if (!taskSnapshot) {
		return null;
	}

	const { task, owner, precheck } = taskSnapshot;
	const now = new Date();
	const nextRunAt = computeNextScheduledRunAt(task.cronExpression, now);

	// Gate 1: RBAC owner active check
	if (!owner || !owner.isActive) {
		const summaryRu =
			"Регламентная задача приостановлена: учётная запись владельца неактивна.";
		await withTenantWriteCtx(input.organizationId, async (tx) =>
			tx
				.update(agentScheduledTasks)
				.set({
					isEnabled: false,
					lastStatus: "paused_rbac",
					lastSummaryRu: summaryRu,
					lastRunAt: now,
					nextRunAt,
					updatedAt: now,
				})
				.where(
					and(
						eq(agentScheduledTasks.id, task.id),
						eq(agentScheduledTasks.organizationId, input.organizationId),
					),
				),
		);
		return {
			taskId: task.id,
			status: "paused_rbac",
			tokensSpent: 0,
			costKopecks: 0,
			anomalyCount: precheck.anomalyCount,
			summaryRu,
		};
	}

	// Gate 2: Daily budget cap check
	const currentSpentToday =
		task.spentTodayDate === todayKey ? task.spentTodayKopecks : 0;
	if (
		currentSpentToday + task.maxCostKopecksPerRun >
		task.maxDailyCostKopecks
	) {
		const summaryRu =
			"Регламентная задача приостановлена: исчерпан дневной лимит бюджета.";
		await withTenantWriteCtx(input.organizationId, async (tx) =>
			tx
				.update(agentScheduledTasks)
				.set({
					isEnabled: false,
					lastStatus: "paused_budget",
					lastSummaryRu: summaryRu,
					lastRunAt: now,
					nextRunAt,
					spentTodayKopecks: currentSpentToday,
					spentTodayDate: todayKey,
					updatedAt: now,
				})
				.where(
					and(
						eq(agentScheduledTasks.id, task.id),
						eq(agentScheduledTasks.organizationId, input.organizationId),
					),
				),
		);
		return {
			taskId: task.id,
			status: "paused_budget",
			tokensSpent: 0,
			costKopecks: 0,
			anomalyCount: precheck.anomalyCount,
			summaryRu,
		};
	}

	// Gate 3: SQL Pre-Check Gate = 0 tokens when anomalyCount === 0
	if (task.sqlPrecheckKey && precheck.anomalyCount === 0) {
		await withTenantWriteCtx(input.organizationId, async (tx) =>
			tx
				.update(agentScheduledTasks)
				.set({
					lastStatus: "skipped_no_anomalies",
					lastSummaryRu: precheck.detailsSummaryRu,
					lastRunAt: now,
					nextRunAt,
					consecutiveFailures: 0,
					spentTodayKopecks: currentSpentToday,
					spentTodayDate: todayKey,
					updatedAt: now,
				})
				.where(
					and(
						eq(agentScheduledTasks.id, task.id),
						eq(agentScheduledTasks.organizationId, input.organizationId),
					),
				),
		);
		return {
			taskId: task.id,
			status: "skipped_no_anomalies",
			tokensSpent: 0,
			costKopecks: 0,
			anomalyCount: 0,
			summaryRu: precheck.detailsSummaryRu,
		};
	}

	// Gate 4: Execute analysis STRICTLY outside any PG transaction
	try {
		const privacy = await resolveClinicAiPrivacyPolicy(input.organizationId);
		if (privacy.privacyMode === "disabled") {
			throw new AiPrivacyBlockedError(
				"AI_PRIVACY_DISABLED",
				"Выполнение фоновой ИИ-задачи заблокировано политикой клиники (режим: disabled).",
				"disabled",
				"scheduled_task",
			);
		}
		const route = resolveSealedAiGatewayRoute({
			slot: "chairside_fast",
			privacyMode: privacy.privacyMode,
			routingMode: privacy.routingMode,
		});
		if (!route.model) {
			throw new Error("MODEL_UNAVAILABLE: нет активной модели в серверном реестре.");
		}

		let summaryRu = `${task.title}: ${precheck.detailsSummaryRu}`;
		let promptTokens = 0;
		let completionTokens = 0;

		if (input.llmExecutor) {
			const execResult = await input.llmExecutor({
				prompt: `${task.promptTemplate}\n\nСводка проверки: ${precheck.detailsSummaryRu}`,
				model: route.model,
				provider: route.provider,
				baseUrl: route.baseUrl,
				usedSealedRelay: route.usedSealedRelay,
				enforceSealedRelay: !route.isByok,
			});
			if (execResult) {
				summaryRu = execResult.summaryRu;
				promptTokens = execResult.promptTokens;
				completionTokens = execResult.completionTokens;
			}
		}

		const costKopecks = estimateAiCostKopecks({
			promptTokens,
			completionTokens,
			model: route.model,
			provider: route.provider,
		});

		if (costKopecks > task.maxCostKopecksPerRun) {
			await withTenantWriteCtx(input.organizationId, async (tx) =>
				tx
					.update(agentScheduledTasks)
					.set({
						isEnabled: false,
						lastStatus: "paused_budget",
						lastSummaryRu: `Задача остановлена: стоимость запуска (${costKopecks} коп.) превысила лимит (${task.maxCostKopecksPerRun} коп.).`,
						lastRunAt: now,
						nextRunAt,
						updatedAt: now,
					})
					.where(
						and(
							eq(agentScheduledTasks.id, task.id),
							eq(agentScheduledTasks.organizationId, input.organizationId),
						),
					),
			);
			return {
				taskId: task.id,
				status: "paused_budget",
				tokensSpent: promptTokens + completionTokens,
				costKopecks,
				anomalyCount: precheck.anomalyCount,
				summaryRu: "Превышен лимит стоимости запуска.",
			};
		}

		if (promptTokens + completionTokens > 0) {
			await recordAiUsage({
				organizationId: input.organizationId,
				userId: task.ownerUserId,
				provider: route.provider,
				model: route.model,
				feature: `scheduled_task:${task.title.slice(0, 48)}`,
				privacyMode: privacy.privacyMode,
				isByok: route.isByok,
				promptTokens,
				completionTokens,
				estimatedCostKopecks: costKopecks,
				routingTier: "scheduled_automation",
				costBucket: "scheduled_automation",
			});
		}

		await withTenantWriteCtx(input.organizationId, async (tx) => {
			await tx
				.update(agentScheduledTasks)
				.set({
					lastStatus: "ok",
					lastSummaryRu: summaryRu,
					lastRunAt: now,
					nextRunAt,
					consecutiveFailures: 0,
					spentTodayKopecks: currentSpentToday + costKopecks,
					spentTodayDate: todayKey,
					updatedAt: now,
				})
				.where(
					and(
						eq(agentScheduledTasks.id, task.id),
						eq(agentScheduledTasks.organizationId, input.organizationId),
					),
				);

			if (precheck.anomalyCount > 0) {
				await tx
					.insert(proactiveClinicalAlerts)
					.values({
						organizationId: input.organizationId,
						alertDomain: task.sqlPrecheckKey ?? "scheduled_digest",
						dedupeKey: `${task.id}:${todayKey}`,
						severity: "info",
						title: task.title,
						message: summaryRu,
						payloadJson: {
							taskId: task.id,
							anomalyCount: precheck.anomalyCount,
							sampleIds: precheck.sampleIds,
						},
						status: "active",
					})
					.onConflictDoNothing();
			}
		});

		return {
			taskId: task.id,
			status: "ok",
			tokensSpent: promptTokens + completionTokens,
			costKopecks,
			anomalyCount: precheck.anomalyCount,
			summaryRu,
		};
	} catch (err) {
		const nextFailures = task.consecutiveFailures + 1;
		const shouldPause = nextFailures >= 3;
		const errSummary = `Ошибка выполнения: ${err instanceof Error ? err.message : String(err)}`;
		await withTenantWriteCtx(input.organizationId, async (tx) =>
			tx
				.update(agentScheduledTasks)
				.set({
					isEnabled: shouldPause ? false : task.isEnabled,
					consecutiveFailures: nextFailures,
					lastStatus: "failed",
					lastSummaryRu: errSummary.slice(0, 500),
					lastRunAt: now,
					nextRunAt,
					updatedAt: now,
				})
				.where(
					and(
						eq(agentScheduledTasks.id, task.id),
						eq(agentScheduledTasks.organizationId, input.organizationId),
					),
				),
		);
		return {
			taskId: task.id,
			status: "failed",
			tokensSpent: 0,
			costKopecks: 0,
			anomalyCount: precheck.anomalyCount,
			summaryRu: errSummary.slice(0, 500),
		};
	}
}
