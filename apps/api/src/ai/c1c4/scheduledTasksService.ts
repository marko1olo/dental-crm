import {
	C1C4_MIN_CRON_INTERVAL_MINUTES,
	formatDateKeyInTimeZone,
	parseCronIntervalMinutes,
	type CreateScheduledTaskInput,
	type PatchScheduledTaskInput,
	type ScheduledTaskRunStatus,
	type SqlPrecheckKey,
} from "@dental/shared";
import { and, asc, eq, inArray, isNull, lte, ne, notInArray, sql } from "drizzle-orm";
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
import { maskKeysInText } from "../router/keyPoolManager.js";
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

function parseCronFieldValues(
	rawField: string,
	min: number,
	max: number,
	isDayOfWeek = false,
): Set<number> | null {
	const out = new Set<number>();
	const segments = rawField.trim().split(",");
	for (const seg of segments) {
		const trimmed = seg.trim();
		if (!trimmed) return null;
		const [rangePart, stepPart] = trimmed.split("/");
		const step = stepPart !== undefined ? Number.parseInt(stepPart, 10) : 1;
		if (!Number.isInteger(step) || step <= 0) return null;

		let start = min;
		let end = max;
		if (rangePart !== "*") {
			const [sRaw, eRaw] = (rangePart ?? "").split("-");
			const sNum = Number.parseInt(sRaw ?? "", 10);
			if (!Number.isInteger(sNum)) return null;
			start = sNum;
			if (eRaw !== undefined) {
				const eNum = Number.parseInt(eRaw, 10);
				if (!Number.isInteger(eNum)) return null;
				end = eNum;
			} else {
				end = stepPart !== undefined ? max : sNum;
			}
		}
		if (start > end) return null;
		for (let v = start; v <= end; v += step) {
			const normalized = isDayOfWeek && v === 7 ? 0 : v;
			if (normalized >= min && normalized <= max) {
				out.add(normalized);
			}
		}
	}
	return out.size > 0 ? out : null;
}

function readDatePartsInTimeZone(
	date: Date,
	timeZone: string,
): { minute: number; hour: number; day: number; month: number; dow: number } {
	const fmt = new Intl.DateTimeFormat("en-US", {
		timeZone,
		hour12: false,
		weekday: "short",
		month: "numeric",
		day: "numeric",
		hour: "numeric",
		minute: "numeric",
	});
	const map = new Map<string, string>();
	for (const part of fmt.formatToParts(date)) {
		map.set(part.type, part.value);
	}
	const weekdayMap: Record<string, number> = {
		Sun: 0,
		Mon: 1,
		Tue: 2,
		Wed: 3,
		Thu: 4,
		Fri: 5,
		Sat: 6,
	};
	const rawHour = Number.parseInt(map.get("hour") ?? "0", 10);
	return {
		minute: Number.parseInt(map.get("minute") ?? "0", 10),
		hour: rawHour === 24 ? 0 : rawHour,
		day: Number.parseInt(map.get("day") ?? "1", 10),
		month: Number.parseInt(map.get("month") ?? "1", 10),
		dow: weekdayMap[map.get("weekday") ?? "Sun"] ?? 0,
	};
}

export function computeNextScheduledRunAt(
	cronExpression: string,
	fromDate: Date = new Date(),
	timeZone: string = DEFAULT_CLINIC_TIME_ZONE,
): Date {
	const parsed = parseCronIntervalMinutes(cronExpression);
	const fallbackMinutes = parsed.valid
		? Math.max(C1C4_MIN_CRON_INTERVAL_MINUTES, parsed.intervalMinutes)
		: C1C4_MIN_CRON_INTERVAL_MINUTES;
	const parts = cronExpression.trim().split(/\s+/);
	if (parts.length !== 5) {
		return new Date(fromDate.getTime() + fallbackMinutes * 60_000);
	}
	const [minRaw, hourRaw, domRaw, monRaw, dowRaw] = parts;
	const minutes = parseCronFieldValues(minRaw ?? "", 0, 59);
	const hours = parseCronFieldValues(hourRaw ?? "", 0, 23);
	const doms = parseCronFieldValues(domRaw ?? "", 1, 31);
	const months = parseCronFieldValues(monRaw ?? "", 1, 12);
	const dows = parseCronFieldValues(dowRaw ?? "", 0, 6, true);
	if (!minutes || !hours || !doms || !months || !dows) {
		return new Date(fromDate.getTime() + fallbackMinutes * 60_000);
	}

	const domWildcard = domRaw === "*";
	const dowWildcard = dowRaw === "*";
	const candidate = new Date(
		Math.floor((fromDate.getTime() + 60_000) / 60_000) * 60_000,
	);
	const minFloorMs =
		fromDate.getTime() + C1C4_MIN_CRON_INTERVAL_MINUTES * 60_000;
	let tzToUse = timeZone;
	try {
		readDatePartsInTimeZone(candidate, tzToUse);
	} catch {
		tzToUse = DEFAULT_CLINIC_TIME_ZONE;
	}

	const maxSteps = 370 * 24 * 60;
	for (let step = 0; step < maxSteps; step += 1) {
		const p = readDatePartsInTimeZone(candidate, tzToUse);
		if (!months.has(p.month)) {
			candidate.setUTCMinutes(candidate.getUTCMinutes() + 60);
			continue;
		}
		const domMatch = doms.has(p.day);
		const dowMatch = dows.has(p.dow);
		const dayOk =
			domWildcard && dowWildcard
				? true
				: domWildcard
					? dowMatch
					: dowWildcard
						? domMatch
						: domMatch || dowMatch;
		if (!dayOk) {
			candidate.setUTCMinutes(candidate.getUTCMinutes() + 60);
			continue;
		}
		if (!hours.has(p.hour)) {
			candidate.setUTCMinutes(candidate.getUTCMinutes() + 60 - p.minute);
			continue;
		}
		if (minutes.has(p.minute) && candidate.getTime() >= minFloorMs) {
			return candidate;
		}
		candidate.setUTCMinutes(candidate.getUTCMinutes() + 1);
	}

	return new Date(fromDate.getTime() + fallbackMinutes * 60_000);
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
			const todayPatientIds = Array.from(
				new Set(
					todayAppts
						.map((a) => a.patientId)
						.filter((id): id is string => typeof id === "string"),
				),
			);
			const signedSet = new Set<string>();
			if (todayPatientIds.length > 0) {
				const signedPatientsRows = await tx
					.select({ patientId: documentSignatures.patientId })
					.from(documentSignatures)
					.where(
						and(
							eq(documentSignatures.organizationId, input.organizationId),
							inArray(documentSignatures.patientId, todayPatientIds),
							isNull(documentSignatures.revokedAt),
						),
					);
				for (const row of signedPatientsRows) {
					if (typeof row.patientId === "string") {
						signedSet.add(row.patientId);
					}
				}
			}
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
					sql`NOT EXISTS (SELECT 1 FROM "patient_invoices" pi WHERE pi."organization_id" = ${input.organizationId} AND pi."visit_id" = "visits"."id" AND pi."status" NOT IN ('cancelled', 'voided', 'refunded'))`,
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
	const nextRunAt = computeNextScheduledRunAt(
		task.cronExpression,
		now,
		clinicTimezone,
	);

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

	// Gate 2 + Gate 3: SQL Pre-Check Gate = 0 tokens before touching daily budget reservation
	if (task.sqlPrecheckKey && precheck.anomalyCount === 0) {
		const currentSpentToday =
			task.spentTodayDate === todayKey ? task.spentTodayKopecks : 0;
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

	// Gate 3b: Atomic daily budget reservation under FOR UPDATE lock to prevent concurrent double-spend
	const reservation = await withTenantWriteCtx(input.organizationId, async (tx) => {
		const [locked] = await tx
			.select()
			.from(agentScheduledTasks)
			.where(
				and(
					eq(agentScheduledTasks.id, task.id),
					eq(agentScheduledTasks.organizationId, input.organizationId),
				),
			)
			.for("update");
		if (!locked) {
			return { ok: false as const, reason: "not_found" as const };
		}
		const spentBefore =
			locked.spentTodayDate === todayKey ? locked.spentTodayKopecks : 0;
		const reservedAmount = locked.maxCostKopecksPerRun;
		if (spentBefore + reservedAmount > locked.maxDailyCostKopecks) {
			await tx
				.update(agentScheduledTasks)
				.set({
					isEnabled: false,
					lastStatus: "paused_budget",
					lastSummaryRu:
						"Регламентная задача приостановлена: исчерпан дневной лимит бюджета.",
					lastRunAt: now,
					nextRunAt,
					spentTodayKopecks: spentBefore,
					spentTodayDate: todayKey,
					updatedAt: now,
				})
				.where(
					and(
						eq(agentScheduledTasks.id, task.id),
						eq(agentScheduledTasks.organizationId, input.organizationId),
					),
				);
			return { ok: false as const, reason: "budget_exceeded" as const };
		}
		await tx
			.update(agentScheduledTasks)
			.set({
				spentTodayKopecks: spentBefore + reservedAmount,
				spentTodayDate: todayKey,
				updatedAt: now,
			})
			.where(
				and(
					eq(agentScheduledTasks.id, task.id),
					eq(agentScheduledTasks.organizationId, input.organizationId),
				),
			);
		return { ok: true as const, reservedAmount };
	});

	if (!reservation.ok) {
		if (reservation.reason === "not_found") return null;
		return {
			taskId: task.id,
			status: "paused_budget",
			tokensSpent: 0,
			costKopecks: 0,
			anomalyCount: precheck.anomalyCount,
			summaryRu:
				"Регламентная задача приостановлена: исчерпан дневной лимит бюджета.",
		};
	}

	const reconcileBudgetDelta = async (
		tx: TenantDb,
		actualCostKopecks: number,
	): Promise<number> => {
		const [locked] = await tx
			.select({
				spentTodayKopecks: agentScheduledTasks.spentTodayKopecks,
				spentTodayDate: agentScheduledTasks.spentTodayDate,
			})
			.from(agentScheduledTasks)
			.where(
				and(
					eq(agentScheduledTasks.id, task.id),
					eq(agentScheduledTasks.organizationId, input.organizationId),
				),
			)
			.for("update");
		const baseSpent =
			locked?.spentTodayDate === todayKey ? locked.spentTodayKopecks : 0;
		return Math.max(0, baseSpent - reservation.reservedAmount + actualCostKopecks);
	};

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
			await withTenantWriteCtx(input.organizationId, async (tx) => {
				const adjustedSpent = await reconcileBudgetDelta(tx, 0);
				await tx
					.update(agentScheduledTasks)
					.set({
						isEnabled: false,
						lastStatus: "paused_budget",
						lastSummaryRu: `Задача остановлена: стоимость запуска (${costKopecks} коп.) превысила лимит (${task.maxCostKopecksPerRun} коп.).`,
						lastRunAt: now,
						nextRunAt,
						spentTodayKopecks: adjustedSpent,
						spentTodayDate: todayKey,
						updatedAt: now,
					})
					.where(
						and(
							eq(agentScheduledTasks.id, task.id),
							eq(agentScheduledTasks.organizationId, input.organizationId),
						),
					);
			});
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
			const adjustedSpent = await reconcileBudgetDelta(tx, costKopecks);
			await tx
				.update(agentScheduledTasks)
				.set({
					lastStatus: "ok",
					lastSummaryRu: summaryRu,
					lastRunAt: now,
					nextRunAt,
					consecutiveFailures: 0,
					spentTodayKopecks: adjustedSpent,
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
		const sanitizedMessage = maskKeysInText(
			err instanceof Error ? err.message : String(err),
		);
		const errSummary = `Ошибка выполнения: ${sanitizedMessage}`;
		await withTenantWriteCtx(input.organizationId, async (tx) => {
			const adjustedSpent = await reconcileBudgetDelta(tx, 0);
			await tx
				.update(agentScheduledTasks)
				.set({
					isEnabled: shouldPause ? false : task.isEnabled,
					consecutiveFailures: nextFailures,
					lastStatus: "failed",
					lastSummaryRu: errSummary.slice(0, 500),
					lastRunAt: now,
					nextRunAt,
					spentTodayKopecks: adjustedSpent,
					spentTodayDate: todayKey,
					updatedAt: now,
				})
				.where(
					and(
						eq(agentScheduledTasks.id, task.id),
						eq(agentScheduledTasks.organizationId, input.organizationId),
					),
				);
		});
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
