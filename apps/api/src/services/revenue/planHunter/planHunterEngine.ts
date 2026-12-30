/**
 * planHunterEngine.ts — Durable State Machine для сопровождения планов лечения,
 * этапов ЗТЛ, остеоинтеграции имплантатов и послеоперационного контроля (`R2`).
 */

import {
	autopilotSequenceKindSchema,
	autopilotSequenceStatusSchema,
	formatDateKeyInTimeZone,
	formatKopecksToRub,
	type AutopilotSequenceKind,
	type AutopilotSequenceStatus,
} from "@dental/shared";
import { and, asc, desc, eq, gte, inArray, isNull, lte, or, sql } from "drizzle-orm";
import { type TenantDb, withTenantReadCtx, withTenantWriteCtx } from "../../../db/rls.js";
import { withCrossTenantInfra } from "../../../security/publicTokenResolver.js";
import {
	appointments,
	autopilotSequences,
	communicationEvents,
	labOrders,
	patientCommunicationConsents,
	patients,
	portalBudgetTokens,
	treatmentPlanPriceFreezeTokens,
	treatmentPlans,
	type AutopilotSequenceRow,
} from "../../../db/schema.js";
import { createApiLogger, safeLogError } from "../../../observability/logger.js";
import { isAutopilotMasterEnabled } from "../../communications/dispatch/dispatcherCore.js";
import { resolveEffectiveSettings } from "../../settings/clinicSettingsEngine.js";
import {
	clinicTimeZone,
	DEFAULT_CLINIC_TIME_ZONE,
} from "../../reports/managerReports/timezone.js";
import { enqueueViaRevenueDispatchGate } from "../dispatch/revenueDispatchGate.js";
import {
	buildNeutralClinicalLoopMessage,
	enrollClinicalLoopsInTx,
} from "../clinicalLoopsService.js";

const logger = createApiLogger("planHunterEngine");

export interface PlanHunterTickReport {
	readonly enrolled: number;
	readonly advanced: number;
	readonly converted: number;
	readonly stopped: number;
	readonly snoozed: number;
	readonly skipped: number;
}

const STEP_DELAY_DAYS = [2, 5, 7] as const;
const TERMINAL_OR_COMPLETED_PLAN_STATUSES = new Set([
	"Completed",
	"Rejected",
]);

function nextStepDelayMs(nextStepIndex: number): number | null {
	const days = STEP_DELAY_DAYS[nextStepIndex - 1];
	if (days === undefined) return null;
	return days * 24 * 60 * 60 * 1000;
}

export function buildPlanHunterMessage(params: {
	readonly kind: AutopilotSequenceKind;
	readonly step: number;
	readonly patientFirstName: string;
	readonly installmentEnabled: boolean;
	readonly installmentMaxMonths: number;
	readonly priceFrozenDateRu?: string | null | undefined;
}): { readonly body: string; readonly fallbackSms: string } {
	const greeting = params.patientFirstName
		? `Здравствуйте, ${params.patientFirstName}!`
		: "Здравствуйте!";
	const installmentNote = params.installmentEnabled
		? ` При желании лечение можно разделить на этапы или оформить рассрочку до ${params.installmentMaxMonths} мес.`
		: " Оплата проходит поэтапно по мере выполнения процедур.";

	if (params.kind === "ztl_ready_fixation" || params.kind === "implant_osseointegration") {
		return buildNeutralClinicalLoopMessage(params.kind, greeting);
	}

	if (params.kind === "plan_price_freeze") {
		const untilPart = params.priceFrozenDateRu
			? ` до ${params.priceFrozenDateRu}`
			: "";
		return {
			body: `${greeting} Напоминаем, что фиксация стоимости по Вашему плану лечения действует${untilPart}.${installmentNote} Помочь подобрать удобное окно?`,
			fallbackSms: `${greeting} Фиксация цены по плану лечения действует${untilPart}. Ответьте для записи.`,
		};
	}

	if (params.kind === "plan_stage_gap") {
		return {
			body: `${greeting} Мы на связи по следующим этапам Вашего плана лечения — важно не делать большой перерыв.${installmentNote} Подсказать свободные окна к доктору?`,
			fallbackSms: `${greeting} Напоминаем о следующем этапе плана лечения. Подобрать удобное время?`,
		};
	}

	if (params.step === 0) {
		return {
			body: `${greeting} Направляем напоминание по составленному плану лечения.${installmentNote} Если остались вопросы по этапам или удобному времени визита — просто напишите нам.`,
			fallbackSms: `${greeting} Напоминаем о плане лечения. Напишите нам, чтобы задать вопрос или записаться.`,
		};
	}

	return {
		body: `${greeting} Возвращаемся к Вашему плану лечения: будем рады ответить на вопросы и подобрать комфортное время визита к врачу.${installmentNote}`,
		fallbackSms: `${greeting} Будем рады помочь с записью по Вашему плану лечения. Ответьте на сообщение.`,
	};
}

export async function enrollAutopilotSequenceInTx(
	tx: TenantDb,
	params: {
		readonly organizationId: string;
		readonly clinicId?: string | null | undefined;
		readonly patientId: string;
		readonly sequenceKind: AutopilotSequenceKind;
		readonly entityType: string;
		readonly entityId: string;
		readonly nextStepAt: Date;
		readonly metadataJson?: Record<string, unknown> | undefined;
	},
): Promise<{ readonly id: string; readonly inserted: boolean }> {
	const [inserted] = await tx
		.insert(autopilotSequences)
		.values({
			organizationId: params.organizationId,
			clinicId: params.clinicId ?? null,
			patientId: params.patientId,
			sequenceKind: params.sequenceKind,
			entityType: params.entityType,
			entityId: params.entityId,
			status: "active",
			currentStep: 0,
			nextStepAt: params.nextStepAt,
			metadataJson: params.metadataJson ?? {},
		})
		.onConflictDoNothing()
		.returning({ id: autopilotSequences.id });

	if (inserted) {
		return { id: inserted.id, inserted: true };
	}

	const [existing] = await tx
		.select({ id: autopilotSequences.id })
		.from(autopilotSequences)
		.where(
			and(
				eq(autopilotSequences.organizationId, params.organizationId),
				eq(autopilotSequences.sequenceKind, params.sequenceKind),
				eq(autopilotSequences.entityId, params.entityId),
				inArray(autopilotSequences.status, [
					"active",
					"paused_ai",
					"waiting_human",
					"snoozed",
				]),
			),
		)
		.limit(1);

	return { id: existing?.id ?? params.entityId, inserted: false };
}

export async function enrollOrAdvancePlanHunterSequences(
	organizationId: string,
	options?: { readonly now?: Date | undefined },
): Promise<{ readonly enrolled: number }> {
	const now = options?.now ?? new Date();
	const masterOn = await isAutopilotMasterEnabled(organizationId);
	if (!masterOn) return { enrolled: 0 };

	const settings = await resolveEffectiveSettings(organizationId, {
		keys: [
			"autopilot.plan_hunter.enabled",
			"autopilot.plan_hunter.price_freeze_days",
		],
	});
	if (settings["autopilot.plan_hunter.enabled"]?.value === false) {
		return { enrolled: 0 };
	}

	let enrolled = 0;
	await withTenantWriteCtx(organizationId, async (tx) => {
		const staleCutoff = new Date(now.getTime() - 2 * 24 * 60 * 60 * 1000);
		const plans = await tx
			.select({
				id: treatmentPlans.id,
				patientId: treatmentPlans.patientId,
				status: treatmentPlans.status,
				priceFrozenUntil: treatmentPlans.priceFrozenUntil,
				updatedAt: treatmentPlans.updatedAt,
				patientStatus: patients.status,
				mergedIntoPatientId: patients.mergedIntoPatientId,
			})
			.from(treatmentPlans)
			.innerJoin(
				patients,
				and(
					eq(patients.id, treatmentPlans.patientId),
					eq(patients.organizationId, treatmentPlans.organizationId),
				),
			)
			.where(
				and(
					eq(treatmentPlans.organizationId, organizationId),
					eq(patients.status, "active"),
					isNull(patients.mergedIntoPatientId),
					lte(treatmentPlans.updatedAt, staleCutoff),
				),
			)
			.orderBy(desc(treatmentPlans.updatedAt))
			.limit(100);

		const freezeWindowEnd = new Date(now.getTime() + 4 * 24 * 60 * 60 * 1000);
		const planIds = plans.map((p) => p.id);
		const freezeTokens =
			planIds.length > 0
				? await tx
						.select({
							planId: treatmentPlanPriceFreezeTokens.planId,
							validUntil: treatmentPlanPriceFreezeTokens.validUntil,
						})
						.from(treatmentPlanPriceFreezeTokens)
						.where(
							and(
								eq(
									treatmentPlanPriceFreezeTokens.organizationId,
									organizationId,
								),
								inArray(treatmentPlanPriceFreezeTokens.planId, planIds),
							),
						)
				: [];
		const freezeMap = new Map(
			freezeTokens.map((t) => [t.planId, t.validUntil]),
		);

		const budgetTokens =
			planIds.length > 0
				? await tx
						.select({
							planId: portalBudgetTokens.planId,
						})
						.from(portalBudgetTokens)
						.where(
							and(
								eq(portalBudgetTokens.organizationId, organizationId),
								inArray(portalBudgetTokens.planId, planIds),
							),
						)
				: [];
		const budgetSet = new Set(budgetTokens.map((b) => b.planId));

		for (const plan of plans) {
			if (TERMINAL_OR_COMPLETED_PLAN_STATUSES.has(plan.status)) continue;
			const freezeDate = plan.priceFrozenUntil ?? freezeMap.get(plan.id) ?? null;
			let kind: AutopilotSequenceKind = "plan_proposal";
			if (
				freezeDate &&
				freezeDate >= now &&
				freezeDate <= freezeWindowEnd
			) {
				kind = "plan_price_freeze";
			} else if (plan.status === "Approved" || plan.status === "Active") {
				kind = "plan_stage_gap";
			} else if (budgetSet.has(plan.id)) {
				kind = "plan_proposal";
			}

			const res = await enrollAutopilotSequenceInTx(tx, {
				organizationId,
				patientId: plan.patientId,
				sequenceKind: kind,
				entityType: "treatment_plan",
				entityId: plan.id,
				nextStepAt: now,
				metadataJson: freezeDate
					? { priceFrozenUntil: freezeDate.toISOString() }
					: {},
			});
			if (res.inserted) enrolled += 1;
		}

		// Готовые ЗТЛ-заказы и остеоинтеграция имплантатов (строго 0-PHI тексты и фильтр будущих записей)
		const loopsOutcome = await enrollClinicalLoopsInTx(
			tx,
			organizationId,
			now,
			enrollAutopilotSequenceInTx,
		);
		enrolled += loopsOutcome.ztlEnrolled + loopsOutcome.osseointegrationEnrolled;
	});

	return { enrolled };
}

function clampPlanHunterSweepLimit(value: number | undefined, fallback = 50): number {
	if (typeof value !== "number" || !Number.isFinite(value)) return fallback;
	return Math.max(1, Math.min(200, Math.trunc(value)));
}

function clampPlanHunterMaxScannedOrgs(value: number | undefined, maxOrgs: number): number {
	const defaultMax = Math.max(maxOrgs, 500);
	if (typeof value !== "number" || !Number.isFinite(value)) return defaultMax;
	return Math.max(maxOrgs, Math.min(2000, Math.trunc(value)));
}

export async function tickDueAutopilotSequences(
	organizationId?: string | undefined,
	options?: {
		readonly now?: Date | undefined;
		readonly limit?: number | undefined;
		readonly maxOrgs?: number | undefined;
		readonly maxScannedOrgs?: number | undefined;
	},
): Promise<PlanHunterTickReport> {
	const now = options?.now ?? new Date();
	const limit = Math.max(1, Math.min(100, options?.limit ?? 30));
	const maxOrgs = clampPlanHunterSweepLimit(options?.maxOrgs, 50);
	const maxScannedOrgs = clampPlanHunterMaxScannedOrgs(options?.maxScannedOrgs, maxOrgs);

	const report = {
		enrolled: 0,
		advanced: 0,
		converted: 0,
		stopped: 0,
		snoozed: 0,
		skipped: 0,
	};

	const processOrg = async (orgId: string): Promise<boolean> => {
		const masterOn = await isAutopilotMasterEnabled(orgId);
		if (!masterOn) {
			report.skipped += 1;
			return true;
		}

		const [eff, tzRaw] = await Promise.all([
			resolveEffectiveSettings(orgId, {
				keys: [
					"autopilot.plan_hunter.enabled",
					"autopilot.plan_hunter.installment_enabled",
					"autopilot.plan_hunter.installment_max_months",
				],
			}),
			clinicTimeZone(orgId),
		]);
		if (eff["autopilot.plan_hunter.enabled"]?.value === false) {
			report.skipped += 1;
			return true;
		}

		const installmentEnabled =
			eff["autopilot.plan_hunter.installment_enabled"]?.value === true;
		const installmentMaxMonthsRaw =
			eff["autopilot.plan_hunter.installment_max_months"]?.value;
		const installmentMaxMonths =
			typeof installmentMaxMonthsRaw === "number" &&
			Number.isFinite(installmentMaxMonthsRaw)
				? installmentMaxMonthsRaw
				: 6;
		const timeZone = tzRaw || DEFAULT_CLINIC_TIME_ZONE;

		// Шаг 1: Атомарно захватываем due-цепочки и проверяем Auto-Stop условия в PG18 TX
		type ClaimedSequence = {
			readonly seq: AutopilotSequenceRow;
			readonly patientFirstName: string;
			readonly marketingOptOut: boolean;
		};
		const claimedToDispatch: ClaimedSequence[] = [];

		await withTenantWriteCtx(orgId, async (tx) => {
			// Просыпающиеся snoozed возвращаем в active
			await tx
				.update(autopilotSequences)
				.set({
					status: "active",
					nextStepAt: now,
					snoozeUntil: null,
					updatedAt: now,
				})
				.where(
					and(
						eq(autopilotSequences.organizationId, orgId),
						eq(autopilotSequences.status, "snoozed"),
						lte(autopilotSequences.snoozeUntil, now),
					),
				);

			const dueRows = await tx
				.select()
				.from(autopilotSequences)
				.where(
					and(
						eq(autopilotSequences.organizationId, orgId),
						eq(autopilotSequences.status, "active"),
						lte(autopilotSequences.nextStepAt, now),
					),
				)
				.orderBy(autopilotSequences.nextStepAt)
				.limit(limit)
				.for("update", { skipLocked: true });

			for (const seq of dueRows) {
				const [patient] = await tx
					.select({
						id: patients.id,
						fullName: patients.fullName,
						status: patients.status,
						mergedIntoPatientId: patients.mergedIntoPatientId,
					})
					.from(patients)
					.where(
						and(
							eq(patients.id, seq.patientId),
							eq(patients.organizationId, orgId),
						),
					)
					.limit(1);

				if (
					!patient ||
					patient.status !== "active" ||
					patient.mergedIntoPatientId !== null
				) {
					await tx
						.update(autopilotSequences)
						.set({
							status: "stopped_manual",
							stopReason: "patient_archived_or_merged",
							updatedAt: now,
						})
						.where(
							and(
								eq(autopilotSequences.organizationId, orgId),
								eq(autopilotSequences.id, seq.id),
							),
						);
					report.stopped += 1;
					continue;
				}

				// Проверка отзыва согласия
				const [revokedConsent] = await tx
					.select({ id: patientCommunicationConsents.id })
					.from(patientCommunicationConsents)
					.where(
						and(
							eq(patientCommunicationConsents.organizationId, orgId),
							eq(patientCommunicationConsents.patientId, seq.patientId),
							eq(patientCommunicationConsents.state, "revoked"),
							eq(patientCommunicationConsents.scope, "marketing"),
						),
					)
					.limit(1);

				const isMarketingSequence = seq.sequenceKind.startsWith("plan_");
				if (revokedConsent && isMarketingSequence) {
					await tx
						.update(autopilotSequences)
						.set({
							status: "stopped_opt_out",
							stopReason: "marketing_consent_revoked",
							updatedAt: now,
						})
						.where(
							and(
								eq(autopilotSequences.organizationId, orgId),
								eq(autopilotSequences.id, seq.id),
							),
						);
					report.stopped += 1;
					continue;
				}

				// Проверка конверсии (создан новый активный визит после старта цепочки)
				const [futureAppt] = await tx
					.select({ id: appointments.id })
					.from(appointments)
					.where(
						and(
							eq(appointments.organizationId, orgId),
							eq(appointments.patientId, seq.patientId),
							gte(appointments.createdAt, seq.createdAt),
							inArray(appointments.status, [
								"planned",
								"confirmed",
								"arrived",
								"in_treatment",
								"completed",
							]),
						),
					)
					.limit(1);

				if (futureAppt && !seq.sequenceKind.startsWith("post_op_")) {
					await tx
						.update(autopilotSequences)
						.set({
							status: "converted",
							stopReason: "appointment_booked",
							updatedAt: now,
						})
						.where(
							and(
								eq(autopilotSequences.organizationId, orgId),
								eq(autopilotSequences.id, seq.id),
							),
						);
					report.converted += 1;
					continue;
				}

				// Проверка завершения плана лечения вручную
				if (seq.entityType === "treatment_plan") {
					const [plan] = await tx
						.select({ status: treatmentPlans.status })
						.from(treatmentPlans)
						.where(
							and(
								eq(treatmentPlans.organizationId, orgId),
								eq(treatmentPlans.id, seq.entityId),
							),
						)
						.limit(1);
					if (!plan || TERMINAL_OR_COMPLETED_PLAN_STATUSES.has(plan.status)) {
						await tx
							.update(autopilotSequences)
							.set({
								status:
									plan?.status === "Completed" ? "converted" : "stopped_manual",
								stopReason: `plan_status_${plan?.status ?? "deleted"}`,
								updatedAt: now,
							})
							.where(
								and(
									eq(autopilotSequences.organizationId, orgId),
									eq(autopilotSequences.id, seq.id),
								),
							);
						if (plan?.status === "Completed") report.converted += 1;
						else report.stopped += 1;
						continue;
					}
				}

				// Ручная переписка в последние 24ч -> откладываем шаг (snooze)
				const since24h = new Date(now.getTime() - 24 * 60 * 60 * 1000);
				const [recentManualComm] = await tx
					.select({ id: communicationEvents.id })
					.from(communicationEvents)
					.where(
						and(
							eq(communicationEvents.organizationId, orgId),
							eq(communicationEvents.patientId, seq.patientId),
							gte(communicationEvents.createdAt, since24h),
						),
					)
					.limit(1);

				if (recentManualComm) {
					const snoozeUntil = new Date(now.getTime() + 24 * 60 * 60 * 1000);
					await tx
						.update(autopilotSequences)
						.set({
							status: "snoozed",
							snoozeUntil,
							updatedAt: now,
						})
						.where(
							and(
								eq(autopilotSequences.organizationId, orgId),
								eq(autopilotSequences.id, seq.id),
							),
						);
					report.snoozed += 1;
					continue;
				}

				const firstName = patient.fullName.trim().split(/\s+/)[1] || patient.fullName.trim().split(/\s+/)[0] || "";
				claimedToDispatch.push({
					seq,
					patientFirstName: firstName,
					marketingOptOut: Boolean(revokedConsent),
				});
			}
		});

		// Шаг 2: Постановка сообщений через единый RevenueDispatchGate
		for (const item of claimedToDispatch) {
			const parsedKind = autopilotSequenceKindSchema.safeParse(
				item.seq.sequenceKind,
			);
			const seqKind: AutopilotSequenceKind = parsedKind.success
				? parsedKind.data
				: "plan_proposal";
			const isServiceSequence =
				seqKind === "ztl_ready_fixation" ||
				seqKind === "implant_osseointegration" ||
				seqKind === "post_op_care_d1" ||
				seqKind === "post_op_suture_d7";
			const rawFreezeIso =
				typeof item.seq.metadataJson?.priceFrozenUntil === "string"
					? item.seq.metadataJson.priceFrozenUntil
					: null;
			const priceFrozenDateRu = rawFreezeIso
				? formatDateKeyInTimeZone(new Date(rawFreezeIso), timeZone)
				: null;

			const rendered = buildPlanHunterMessage({
				kind: seqKind,
				step: item.seq.currentStep,
				patientFirstName: item.patientFirstName,
				installmentEnabled,
				installmentMaxMonths,
				priceFrozenDateRu,
			});

			const gateRes = await enqueueViaRevenueDispatchGate({
				organizationId: orgId,
				clinicId: item.seq.clinicId,
				patientId: item.seq.patientId,
				requestedChannel: "auto",
				intent: isServiceSequence ? "post_visit_instruction" : "recall",
				scope: isServiceSequence ? "service" : "marketing",
				priorityTier: isServiceSequence ? "P1" : "P2",
				body: rendered.body,
				fallbackSmsBody: rendered.fallbackSms,
				dedupeKey: `autopilot_seq:${item.seq.id}:step:${item.seq.currentStep}`,
				attributionKind: seqKind,
				attributionEntityId: item.seq.entityId,
				experimentId: item.seq.experimentId,
				experimentVariant: item.seq.experimentVariant,
				allowUnconfiguredChannelFallback: true,
				now,
			});

			await withTenantWriteCtx(orgId, async (tx) => {
				const nextStep = item.seq.currentStep + 1;
				const delayMs = nextStepDelayMs(nextStep);
				if (!gateRes.ok) {
					if (gateRes.blockedReason.includes("согласия")) {
						await tx
							.update(autopilotSequences)
							.set({
								status: "stopped_opt_out",
								stopReason: gateRes.blockedReason.slice(0, 200),
								updatedAt: now,
							})
							.where(
								and(
									eq(autopilotSequences.organizationId, orgId),
									eq(autopilotSequences.id, item.seq.id),
								),
							);
						report.stopped += 1;
					} else {
						await tx
							.update(autopilotSequences)
							.set({
								nextStepAt: new Date(now.getTime() + 6 * 60 * 60 * 1000),
								updatedAt: now,
							})
							.where(
								and(
									eq(autopilotSequences.organizationId, orgId),
									eq(autopilotSequences.id, item.seq.id),
								),
							);
						report.skipped += 1;
					}
					return;
				}

				if (delayMs === null) {
					await tx
						.update(autopilotSequences)
						.set({
							status: "completed_no_reply",
							currentStep: nextStep,
							nextStepAt: null,
							updatedAt: now,
						})
						.where(
							and(
								eq(autopilotSequences.organizationId, orgId),
								eq(autopilotSequences.id, item.seq.id),
							),
						);
				} else {
					await tx
						.update(autopilotSequences)
						.set({
							currentStep: nextStep,
							nextStepAt: new Date(now.getTime() + delayMs),
							updatedAt: now,
						})
						.where(
							and(
								eq(autopilotSequences.organizationId, orgId),
								eq(autopilotSequences.id, item.seq.id),
							),
						);
				}
				report.advanced += 1;
			});
		}
		return false;
	};

	if (organizationId) {
		await processOrg(organizationId);
	} else {
		// Keyset-paged fair cross-tenant peek using exact PG timestamptz microsecond UTC strings:
		// oldest due sequence (active next_step_at / snoozed snooze_until) runs first with
		// tie-break organization_id ASC, preventing disabled clinics from head-of-line blocking active ones.
		const dueWhere = or(
			and(
				eq(autopilotSequences.status, "active"),
				lte(autopilotSequences.nextStepAt, now),
			),
			and(
				eq(autopilotSequences.status, "snoozed"),
				lte(autopilotSequences.snoozeUntil, now),
			),
		);
		const minDueAtExpr = sql`MIN(CASE WHEN ${autopilotSequences.status} = 'snoozed' THEN ${autopilotSequences.snoozeUntil} ELSE ${autopilotSequences.nextStepAt} END)`;
		let activeProcessed = 0;
		let scannedOrgs = 0;
		let cursor: { readonly minDueAtText: string; readonly organizationId: string } | null = null;

		while (activeProcessed < maxOrgs && scannedOrgs < maxScannedOrgs) {
			const pageLimit = Math.min(maxOrgs, maxScannedOrgs - scannedOrgs);
			const currentCursor = cursor;
			const pageRows = await withCrossTenantInfra(async (tx) => {
				const baseQuery = tx
					.select({
						organizationId: autopilotSequences.organizationId,
						minDueAtText: sql<string>`to_char(${minDueAtExpr} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`,
					})
					.from(autopilotSequences)
					.where(dueWhere)
					.groupBy(autopilotSequences.organizationId);
				const filteredQuery = currentCursor
					? baseQuery.having(
							sql`(${minDueAtExpr} > ${currentCursor.minDueAtText}::timestamptz OR (${minDueAtExpr} = ${currentCursor.minDueAtText}::timestamptz AND ${autopilotSequences.organizationId} > ${currentCursor.organizationId}::uuid))`,
						)
					: baseQuery;
				return filteredQuery
					.orderBy(asc(minDueAtExpr), asc(autopilotSequences.organizationId))
					.limit(pageLimit);
			});
			if (pageRows.length === 0) break;
			scannedOrgs += pageRows.length;
			const lastRow = pageRows[pageRows.length - 1];
			if (!lastRow) break;
			cursor = {
				minDueAtText: lastRow.minDueAtText,
				organizationId: lastRow.organizationId,
			};
			for (const { organizationId: orgId } of pageRows) {
				if (activeProcessed >= maxOrgs) break;
				try {
					const skipped = await processOrg(orgId);
					if (!skipped) activeProcessed += 1;
				} catch (err: unknown) {
					activeProcessed += 1;
					logger.warn(
						{ err: safeLogError(err), orgId },
						"[PlanHunterEngine] Tick failed for organization",
					);
				}
			}
			if (pageRows.length < pageLimit) break;
		}
	}

	return report;
}

export async function stopAutopilotSequence(
	organizationId: string,
	sequenceId: string,
	reason?: string | undefined,
): Promise<{ readonly updated: boolean; readonly status: AutopilotSequenceStatus | null }> {
	return withTenantWriteCtx(organizationId, async (tx) => {
		const [updated] = await tx
			.update(autopilotSequences)
			.set({
				status: "stopped_manual",
				stopReason: reason?.trim() || "stopped_by_staff",
				nextStepAt: null,
				updatedAt: new Date(),
			})
			.where(
				and(
					eq(autopilotSequences.organizationId, organizationId),
					eq(autopilotSequences.id, sequenceId),
				),
			)
			.returning({ status: autopilotSequences.status });

		const parsedStatus = updated
			? autopilotSequenceStatusSchema.safeParse(updated.status)
			: null;
		return {
			updated: Boolean(updated),
			status: parsedStatus?.success ? parsedStatus.data : null,
		};
	});
}

export async function listAutopilotSequences(
	organizationId: string,
	params?: {
		readonly status?: AutopilotSequenceStatus | undefined;
		readonly limit?: number | undefined;
	},
) {
	const limit = Math.max(1, Math.min(100, params?.limit ?? 40));
	return withTenantReadCtx(organizationId, async (tx) =>
		tx
			.select({
				id: autopilotSequences.id,
				patientId: autopilotSequences.patientId,
				patientName: patients.fullName,
				sequenceKind: autopilotSequences.sequenceKind,
				entityType: autopilotSequences.entityType,
				entityId: autopilotSequences.entityId,
				status: autopilotSequences.status,
				currentStep: autopilotSequences.currentStep,
				nextStepAt: autopilotSequences.nextStepAt,
				stopReason: autopilotSequences.stopReason,
				createdAt: autopilotSequences.createdAt,
				updatedAt: autopilotSequences.updatedAt,
			})
			.from(autopilotSequences)
			.leftJoin(
				patients,
				and(
					eq(patients.id, autopilotSequences.patientId),
					eq(patients.organizationId, autopilotSequences.organizationId),
				),
			)
			.where(
				and(
					eq(autopilotSequences.organizationId, organizationId),
					...(params?.status
						? [eq(autopilotSequences.status, params.status)]
						: []),
				),
			)
			.orderBy(desc(autopilotSequences.updatedAt))
			.limit(limit),
	);
}
