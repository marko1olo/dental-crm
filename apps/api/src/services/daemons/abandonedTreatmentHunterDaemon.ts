/**
 * abandonedTreatmentHunterDaemon.ts — Relational Revenue Retention & Abandoned Plan Daemon.
 *
 * Scans PG18 relational tables (`treatment_plans`, `treatment_plan_stages`,
 * `portal_budget_tokens`, `treatment_plan_price_freeze_tokens`, `appointments`)
 * in batched O(1) queries per tenant (0 N+1 loops, 0 `visits.complaint` regexes,
 * 0 fabricated sums, 0 323-FZ secrecy leaks, full `clinics.timezone` & `solo_doctor` awareness).
 */

import { and, desc, eq, gte, inArray, lte } from "drizzle-orm";
import {
	formatDateKeyInTimeZone,
	formatKopecksToRub,
	kopecksToRubles,
} from "@dental/shared";
import type { TenantDb } from "../../db/client.js";
import { withTenantReadCtx } from "../../db/rls.js";
import { forEachActiveOrganization } from "../../db/tenantIterator.js";
import {
	appointments,
	organizations,
	patients,
	portalBudgetTokens,
	treatmentPlanPriceFreezeTokens,
	treatmentPlans,
	treatmentPlanStages,
} from "../../db/schema.js";
import { createApiLogger, safeLogError } from "../../observability/logger.js";
import { MessageTemplateEngine } from "../communications/MessageTemplateEngine.js";
import {
	clinicTimeZone,
	DEFAULT_CLINIC_TIME_ZONE,
} from "../reports/managerReports/timezone.js";

const logger = createApiLogger("abandonedTreatmentHunterDaemon");

export interface AbandonedTreatmentRecord {
	readonly planId?: string;
	readonly patientId: string;
	readonly patientFullName: string;
	readonly patientPhone: string | null;
	readonly funnelKind: "implant_without_crown" | "endo_without_restoration" | "hygiene_recall";
	readonly funnelTitleRu: string;
	readonly elapsedMonthsOrWeeks: string;
	readonly estimatedLostRevenueKopecks: number;
	readonly estimatedLostRevenueRub: number;
	readonly hasPortalView?: boolean;
	readonly priceFrozenUntil?: string | null;
	readonly recommendedActionRu: string;
	readonly draftWhatsAppMessage: string;
}

export interface WeeklyRetentionSummary {
	readonly id: string;
	readonly organizationId: string;
	readonly scanDate: string;
	readonly clinicTimeZone?: string;
	readonly isSoloDoctor?: boolean;
	readonly totalAbandonedPatientsCount: number;
	readonly totalEstimatedLostRevenueKopecks: number;
	readonly totalEstimatedLostRevenueRub: number;
	readonly funnels: {
		readonly implantsWithoutCrownCount: number;
		readonly implantsRevenueRub: number;
		readonly endoWithoutRestorationCount: number;
		readonly endoRevenueRub: number;
		readonly hygieneRecallCount: number;
		readonly hygieneRevenueRub: number;
	};
	readonly topPriorityPatients: AbandonedTreatmentRecord[];
	readonly createdAt: string;
}

function classifyPlanFunnel(
	planTitle: string,
	stageNames: readonly string[],
): {
	kind: AbandonedTreatmentRecord["funnelKind"];
	titleRu: string;
} {
	const corpus = `${planTitle} ${stageNames.join(" ")}`.toLowerCase();
	if (
		corpus.includes("имплант") ||
		corpus.includes("ортопед") ||
		corpus.includes("коронк") ||
		corpus.includes("протез")
	) {
		return {
			kind: "implant_without_crown",
			titleRu: "Незавершённый ортопедический / имплантологический план",
		};
	}
	if (corpus.includes("гигиен") || corpus.includes("проф") || corpus.includes("чистк")) {
		return {
			kind: "hygiene_recall",
			titleRu: "Отложенная профилактика и профгигиена",
		};
	}
	return {
		kind: "endo_without_restoration",
		titleRu: "Несогласованный этап комплексного лечения",
	};
}

function formatElapsedPeriod(createdAt: Date, now: Date): string {
	const diffHours = Math.max(1, Math.round((now.getTime() - createdAt.getTime()) / 3_600_000));
	if (diffHours < 24 * 14) {
		const days = Math.max(1, Math.round(diffHours / 24));
		return `${days} дн. назад`;
	}
	if (diffHours < 24 * 45) {
		const weeks = Math.max(2, Math.round(diffHours / (24 * 7)));
		return `${weeks} нед. назад`;
	}
	const months = Math.max(1, Math.round(diffHours / (24 * 30)));
	return `${months} мес. назад`;
}

function buildSafeRetentionDraft(params: {
	patientFirstName: string;
	clinicName: string;
	priceFrozenUntil: Date | null;
	timeZone: string;
	hasPortalView: boolean;
	totalKopecks: number;
}): string {
	const freezeSuffix = params.priceFrozenUntil
		? ` Напоминаем, что зафиксированная стоимость действует до ${formatDateKeyInTimeZone(params.priceFrozenUntil, params.timeZone).split("-").reverse().join(".")}.`
		: "";
	const raw = params.hasPortalView
		? `Здравствуйте, ${params.patientFirstName}! Вы смотрели смету на ${formatKopecksToRub(params.totalKopecks)} в ${params.clinicName}.${freezeSuffix} Подсказать удобное время для первого этапа или расчёт рассрочки 0%?`
		: `Здравствуйте, ${params.patientFirstName}! Специалист ${params.clinicName} подготовил для вас поэтапный план визитов.${freezeSuffix} Отправить краткий расчёт по этапам?`;

	const check = MessageTemplateEngine.detectMedicalSecrecyLeaks(raw);
	if (check.hasLeak) {
		return `Здравствуйте, ${params.patientFirstName}! В ${params.clinicName} для вас подготовлен персональный план визитов. Напишите, если удобно подобрать время приёма.`;
	}
	return raw;
}

/**
 * Runs the relational retention scan for an organization (or all active orgs).
 */
export async function runWeeklyRetentionScan(options?: {
	organizationId?: string | undefined;
	now?: Date | undefined;
}): Promise<WeeklyRetentionSummary[]> {
	try {
		const now = options?.now ?? new Date();
		const staleThreshold = new Date(now.getTime() - 48 * 3_600_000);
		const freezeSoonThreshold = new Date(now.getTime() + 7 * 24 * 3_600_000);

		const summaries: WeeklyRetentionSummary[] = [];

		const runScanForOrg = async (tx: TenantDb, scopeOrgId: string) => {
			const [orgRow] = await tx
				.select({
					name: organizations.name,
					clinicMode: organizations.clinicMode,
				})
				.from(organizations)
				.where(eq(organizations.id, scopeOrgId))
				.limit(1);

			const tz = (await clinicTimeZone(scopeOrgId, tx)) || DEFAULT_CLINIC_TIME_ZONE;
			const isSoloDoctor = orgRow?.clinicMode === "solo_doctor";
			const clinicName = orgRow?.name?.trim() || "клинике";
			const scanDate = formatDateKeyInTimeZone(now, tz);

			// 1. Batched load of open plans older than 48h
			const openPlans = await tx
				.select({
					id: treatmentPlans.id,
					patientId: treatmentPlans.patientId,
					title: treatmentPlans.title,
					name: treatmentPlans.name,
					status: treatmentPlans.status,
					totalPriceKopecks: treatmentPlans.totalPriceKopecks,
					planDiscountKopecks: treatmentPlans.planDiscountKopecks,
					priceFrozenUntil: treatmentPlans.priceFrozenUntil,
					createdAt: treatmentPlans.createdAt,
				})
				.from(treatmentPlans)
				.where(
					and(
						eq(treatmentPlans.organizationId, scopeOrgId),
						inArray(treatmentPlans.status, ["Draft", "Active", "Approved"]),
						lte(treatmentPlans.createdAt, staleThreshold),
					),
				)
				.orderBy(desc(treatmentPlans.totalPriceKopecks), desc(treatmentPlans.createdAt))
				.limit(200);

			if (openPlans.length === 0) {
				summaries.push({
					id: `retention_summary_${scopeOrgId}_${scanDate}`,
					organizationId: scopeOrgId,
					scanDate,
					clinicTimeZone: tz,
					isSoloDoctor,
					totalAbandonedPatientsCount: 0,
					totalEstimatedLostRevenueKopecks: 0,
					totalEstimatedLostRevenueRub: 0,
					funnels: {
						implantsWithoutCrownCount: 0,
						implantsRevenueRub: 0,
						endoWithoutRestorationCount: 0,
						endoRevenueRub: 0,
						hygieneRecallCount: 0,
						hygieneRevenueRub: 0,
					},
					topPriorityPatients: [],
					createdAt: now.toISOString(),
				});
				return;
			}

			const planIds = openPlans.map((p) => p.id);
			const patientIds = Array.from(new Set(openPlans.map((p) => p.patientId)));

			// 2. Batched relational enrichment (0 N+1 queries)
			const [activePatientRows, futureApptRows, stageRows, portalTokenRows, freezeTokenRows] =
				await Promise.all([
					tx
						.select({
							id: patients.id,
							fullName: patients.fullName,
							phone: patients.phone,
						})
						.from(patients)
						.where(
							and(
								eq(patients.organizationId, scopeOrgId),
								eq(patients.status, "active"),
								inArray(patients.id, patientIds),
							),
						),
					tx
						.select({ patientId: appointments.patientId })
						.from(appointments)
						.where(
							and(
								eq(appointments.organizationId, scopeOrgId),
								inArray(appointments.patientId, patientIds),
								gte(appointments.startsAt, now),
								inArray(appointments.status, ["planned", "confirmed"]),
							),
						),
					tx
						.select({
							planId: treatmentPlanStages.planId,
							stageName: treatmentPlanStages.stageName,
							completionPercentage: treatmentPlanStages.completionPercentage,
							autoArchived: treatmentPlanStages.autoArchived,
						})
						.from(treatmentPlanStages)
						.where(
							and(
								eq(treatmentPlanStages.organizationId, scopeOrgId),
								inArray(treatmentPlanStages.planId, planIds),
							),
						),
					tx
						.select({
							planId: portalBudgetTokens.planId,
							viewedAt: portalBudgetTokens.viewedAt,
							signedAt: portalBudgetTokens.signedAt,
						})
						.from(portalBudgetTokens)
						.where(
							and(
								eq(portalBudgetTokens.organizationId, scopeOrgId),
								inArray(portalBudgetTokens.planId, planIds),
							),
						),
					tx
						.select({
							planId: treatmentPlanPriceFreezeTokens.planId,
							validUntil: treatmentPlanPriceFreezeTokens.validUntil,
							status: treatmentPlanPriceFreezeTokens.status,
						})
						.from(treatmentPlanPriceFreezeTokens)
						.where(
							and(
								eq(treatmentPlanPriceFreezeTokens.organizationId, scopeOrgId),
								inArray(treatmentPlanPriceFreezeTokens.planId, planIds),
							),
						),
				]);

			const patientMap = new Map(activePatientRows.map((p) => [p.id, p]));
			const scheduledPatientIds = new Set(
				futureApptRows.map((a) => a.patientId).filter((id): id is string => Boolean(id)),
			);

			const stagesByPlan = new Map<string, string[]>();
			const incompleteRatioByPlan = new Map<string, number>();
			const stageAgg = new Map<string, { total: number; remainingPctSum: number }>();

			for (const st of stageRows) {
				if (st.autoArchived) continue;
				const names = stagesByPlan.get(st.planId) ?? [];
				names.push(st.stageName);
				stagesByPlan.set(st.planId, names);

				const cur = stageAgg.get(st.planId) ?? { total: 0, remainingPctSum: 0 };
				cur.total += 1;
				cur.remainingPctSum += Math.max(0, 100 - Math.min(100, st.completionPercentage));
				stageAgg.set(st.planId, cur);
			}
			for (const [pId, agg] of stageAgg.entries()) {
				if (agg.total > 0) {
					incompleteRatioByPlan.set(pId, agg.remainingPctSum / (agg.total * 100));
				}
			}

			const portalByPlan = new Map<string, { viewed: boolean; signed: boolean }>();
			for (const tok of portalTokenRows) {
				if (!tok.planId) continue;
				const cur = portalByPlan.get(tok.planId) ?? { viewed: false, signed: false };
				if (tok.viewedAt) cur.viewed = true;
				if (tok.signedAt) cur.signed = true;
				portalByPlan.set(tok.planId, cur);
			}

			const freezeByPlan = new Map<string, Date>();
			for (const fz of freezeTokenRows) {
				if (fz.status !== "active" && fz.status !== "issued") continue;
				const existing = freezeByPlan.get(fz.planId);
				if (!existing || fz.validUntil > existing) {
					freezeByPlan.set(fz.planId, fz.validUntil);
				}
			}

			const records: AbandonedTreatmentRecord[] = [];
			const seenPatients = new Set<string>();

			for (const plan of openPlans) {
				if (seenPatients.has(plan.patientId)) continue;
				const patient = patientMap.get(plan.patientId);
				if (!patient) continue;
				if (scheduledPatientIds.has(plan.patientId)) continue;

				const portalInfo = portalByPlan.get(plan.id) ?? { viewed: false, signed: false };
				if (portalInfo.signed) continue;

				const ratio = incompleteRatioByPlan.get(plan.id) ?? 1;
				if (ratio <= 0) continue;

				const netPlanKopecks = Math.max(
					0,
					Math.trunc(Number(plan.totalPriceKopecks ?? 0) - Number(plan.planDiscountKopecks ?? 0)),
				);
				const estimatedKopecks = Math.round(netPlanKopecks * ratio);
				if (estimatedKopecks <= 0) continue;

				seenPatients.add(plan.patientId);

				const stageNames = stagesByPlan.get(plan.id) ?? [];
				const funnel = classifyPlanFunnel(plan.title || plan.name, stageNames);
				const freezeUntil = freezeByPlan.get(plan.id) ?? plan.priceFrozenUntil ?? null;
				const freezeExpiring = Boolean(
					freezeUntil && freezeUntil >= now && freezeUntil <= freezeSoonThreshold,
				);

				const firstName = (patient.fullName || "Пациент").trim().split(/\s+/)[1]
					|| (patient.fullName || "Пациент").trim().split(/\s+/)[0]
					|| "Пациент";

				const recommendedActionRu = isSoloDoctor
					? freezeExpiring
						? "Напомнить пациенту о сроке фиксации цены и предложить удобное окно"
						: "Отправить бережное напоминание о поэтапной оплате"
					: portalInfo.viewed
						? "Повторно связаться с пациентом: смета просмотрена на портале, но не согласована"
						: "Запустить каскад дожима и при отсутствии ответа поставить задачу администратору";

				records.push({
					planId: plan.id,
					patientId: patient.id,
					patientFullName: patient.fullName || "Пациент",
					patientPhone: patient.phone,
					funnelKind: funnel.kind,
					funnelTitleRu: freezeExpiring
						? "Истекает фиксация цены плана лечения"
						: portalInfo.viewed
							? "Смета просмотрена на портале без записи"
							: funnel.titleRu,
					elapsedMonthsOrWeeks: formatElapsedPeriod(plan.createdAt, now),
					estimatedLostRevenueKopecks: estimatedKopecks,
					estimatedLostRevenueRub: kopecksToRubles(estimatedKopecks),
					hasPortalView: portalInfo.viewed,
					priceFrozenUntil: freezeUntil ? freezeUntil.toISOString() : null,
					recommendedActionRu,
					draftWhatsAppMessage: buildSafeRetentionDraft({
						patientFirstName: firstName,
						clinicName,
						priceFrozenUntil: freezeUntil,
						timeZone: tz,
						hasPortalView: portalInfo.viewed,
						totalKopecks: estimatedKopecks,
					}),
				});
			}

			let totalKopecks = 0;
			let implantsCount = 0;
			let implantsKopecks = 0;
			let endoCount = 0;
			let endoKopecks = 0;
			let hygieneCount = 0;
			let hygieneKopecks = 0;

			for (const r of records) {
				totalKopecks += r.estimatedLostRevenueKopecks;
				if (r.funnelKind === "implant_without_crown") {
					implantsCount++;
					implantsKopecks += r.estimatedLostRevenueKopecks;
				} else if (r.funnelKind === "endo_without_restoration") {
					endoCount++;
					endoKopecks += r.estimatedLostRevenueKopecks;
				} else {
					hygieneCount++;
					hygieneKopecks += r.estimatedLostRevenueKopecks;
				}
			}

			summaries.push({
				id: `retention_summary_${scopeOrgId}_${scanDate}`,
				organizationId: scopeOrgId,
				scanDate,
				clinicTimeZone: tz,
				isSoloDoctor,
				totalAbandonedPatientsCount: records.length,
				totalEstimatedLostRevenueKopecks: totalKopecks,
				totalEstimatedLostRevenueRub: kopecksToRubles(totalKopecks),
				funnels: {
					implantsWithoutCrownCount: implantsCount,
					implantsRevenueRub: kopecksToRubles(implantsKopecks),
					endoWithoutRestorationCount: endoCount,
					endoRevenueRub: kopecksToRubles(endoKopecks),
					hygieneRecallCount: hygieneCount,
					hygieneRevenueRub: kopecksToRubles(hygieneKopecks),
				},
				topPriorityPatients: records.slice(0, 20),
				createdAt: now.toISOString(),
			});
		};

		if (options?.organizationId) {
			const targetOrgId = options.organizationId;
			await withTenantReadCtx(targetOrgId, (tx) => runScanForOrg(tx, targetOrgId));
		} else {
			await forEachActiveOrganization(
				async (orgId, tx) => runScanForOrg(tx, orgId),
				{ mode: "read_only" },
			);
		}

		return summaries;
	} catch (err: unknown) {
		logger.warn(
			{
				err: safeLogError(err),
				organizationId: options?.organizationId ?? null,
			},
			"[abandonedTreatmentHunterDaemon] Relational retention scan failed",
		);
		throw err;
	}
}
