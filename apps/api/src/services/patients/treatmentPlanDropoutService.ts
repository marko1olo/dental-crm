import { and, desc, eq, inArray, sql } from "drizzle-orm";
import {
	findCurrencySpec,
	formatKopecksCompactSpacedRu,
	formatMinorMoney,
	isValidUuid,
	kopecksToRubles,
	type MinorUnitDigits,
} from "@dental/shared";
import { resolvePlanNetKopecks } from "../budget/budgetTiersSummary.js";
import { onTenantTxCommit, withTenantWriteCtx, type TenantDb } from "../../db/rls.js";
import { organizations } from "../../db/schema/auth.js";
import { appointments } from "../../db/schema/schedule.js";
import { patientRecalls } from "../../db/schema/patientsSchema/patientMedicalData.js";
import { patients } from "../../db/schema/patients.js";
import { treatmentPlans } from "../../db/schema/clinical/treatmentPlansSchema.js";
import { createApiLogger, safeLogError } from "../../observability/logger.js";
import { wsBroker } from "../websocketBroker.js";

const logger = createApiLogger("treatmentPlanDropoutService");

export interface DropoutPreventionResult {
	evaluatedPlans: number;
	dropoutRiskCount: number;
	tasksCreated: number;
	existingRecallsCount: number;
	recalls: Array<{
		patientId: string;
		patientName: string;
		planId: string;
		planTitle: string;
		daysInactive: number;
		totalPriceKopecks: number;
		totalPriceRub: number;
		recallId?: string;
	}>;
}

interface DropoutMoneyFormat {
	readonly currencyCode: string;
	readonly locale: string;
	readonly displayFractionDigits?: MinorUnitDigits | undefined;
}

function toMinorUnitDigits(value: number | null | undefined): MinorUnitDigits | undefined {
	if (value === 0 || value === 2 || value === 3) return value;
	return undefined;
}

async function resolveOrgMoneyFormat(
	tx: TenantDb,
	organizationId: string,
): Promise<DropoutMoneyFormat> {
	const [orgRow] = await tx
		.select({
			currencyCode: organizations.currencyCode,
			defaultLocale: organizations.defaultLocale,
			displayFractionDigits: organizations.displayFractionDigits,
		})
		.from(organizations)
		.where(eq(organizations.id, organizationId))
		.limit(1);
	return {
		currencyCode: (orgRow?.currencyCode ?? "RUB").trim().toUpperCase() || "RUB",
		locale: (orgRow?.defaultLocale ?? "ru").trim() || "ru",
		displayFractionDigits: toMinorUnitDigits(orgRow?.displayFractionDigits),
	};
}

function formatPlanMoneyNote(amountMinor: bigint, moneyCtx: DropoutMoneyFormat): string {
	if (moneyCtx.currencyCode === "RUB") {
		return formatKopecksCompactSpacedRu(amountMinor);
	}
	const spec = findCurrencySpec(moneyCtx.currencyCode);
	if (spec) {
		return formatMinorMoney(amountMinor, {
			currencyCode: spec.code,
			locale: moneyCtx.locale,
			displayFractionDigits: moneyCtx.displayFractionDigits,
		});
	}
	return new Intl.NumberFormat(moneyCtx.locale, {
		style: "currency",
		currency: moneyCtx.currencyCode,
	}).format(kopecksToRubles(amountMinor));
}

function resolvePlanAmountKopecks(plan: {
	totalPriceKopecks?: bigint | number | null;
	totalPriceRub?: string | number | null;
	totalPrice?: string | number | null;
}): bigint {
	const resolved = resolvePlanNetKopecks({
		totalPriceKopecks: plan.totalPriceKopecks ?? null,
		totalPriceRub: plan.totalPriceRub,
		totalPrice: plan.totalPrice ?? null,
	});
	return BigInt(Math.max(0, resolved.netKopecks + resolved.discountKopecks));
}

/**
 * Анти-отвал пациентов (Treatment Plan Drop-out Prevention):
 * Если пациент утвердил план лечения (Approved) или находится в активной фазе (Active),
 * но не записан на следующий этап лечения в течение 14–21+ дней — автоматически
 * формируется задача на звонок куратору / реколл в patientRecalls.
 */
export async function checkAndGenerateDropoutRecalls(
	organizationId: string,
	minDaysWithoutAppointment: number = 14,
	executor?: TenantDb,
): Promise<DropoutPreventionResult> {
	const now = new Date();

	const run = async (tx: TenantDb) => {
		await tx.execute(
			sql`SELECT pg_advisory_xact_lock(hashtext(${`dropout_recalls:${organizationId}`}))`,
		);

		// 1. Извлекаем все утвержденные и активные планы клиники
		const plans = await tx
			.select({
				id: treatmentPlans.id,
				name: treatmentPlans.name,
				title: treatmentPlans.title,
				status: treatmentPlans.status,
				totalPriceKopecks: treatmentPlans.totalPriceKopecks,
				totalPrice: treatmentPlans.totalPrice,
				patientId: treatmentPlans.patientId,
				doctorId: treatmentPlans.doctorId,
				approvedAt: treatmentPlans.approvedAt,
				updatedAt: treatmentPlans.updatedAt,
				createdAt: treatmentPlans.createdAt,
				patientName: patients.fullName,
				patientPhone: patients.phone,
			})
			.from(treatmentPlans)
			.innerJoin(
				patients,
				and(
					eq(treatmentPlans.patientId, patients.id),
					eq(patients.organizationId, organizationId),
				),
			)
			.where(
				and(
					eq(treatmentPlans.organizationId, organizationId),
					inArray(treatmentPlans.status, ["Approved", "Active"]),
				),
			)
			.orderBy(desc(treatmentPlans.updatedAt));

		if (plans.length === 0) {
			return {
				evaluatedPlans: 0,
				dropoutRiskCount: 0,
				tasksCreated: 0,
				existingRecallsCount: 0,
				recalls: [],
			};
		}

		const patientIds = Array.from(new Set(plans.map((p) => p.patientId).filter(Boolean)));

		// 2. Ищем записи на приём пациентов (прошлые и будущие)
		const apptRows = await tx
			.select({
				patientId: appointments.patientId,
				startsAt: appointments.startsAt,
				status: appointments.status,
			})
			.from(appointments)
			.where(
				and(
					eq(appointments.organizationId, organizationId),
					inArray(appointments.patientId, patientIds),
					sql`${appointments.status} != 'cancelled'`,
				),
			);

		const futureAppts = new Set<string>();
		const lastPastAppts = new Map<string, Date>();

		for (const a of apptRows) {
			if (!a.patientId || !a.startsAt) continue;
			const d = new Date(a.startsAt);
			if (isNaN(d.getTime())) continue;

			if (d >= now) {
				futureAppts.add(a.patientId);
			} else {
				const prev = lastPastAppts.get(a.patientId);
				if (!prev || prev < d) {
					lastPastAppts.set(a.patientId, d);
				}
			}
		}

		// 3. Ищем существующие активные реколл-задачи по анти-отвалу
		const existingRecalls = await tx
			.select({
				id: patientRecalls.id,
				patientId: patientRecalls.patientId,
			})
			.from(patientRecalls)
			.where(
				and(
					eq(patientRecalls.organizationId, organizationId),
					inArray(patientRecalls.patientId, patientIds),
					eq(patientRecalls.cohortType, "treatment_plan_followup"),
					inArray(patientRecalls.status, ["pending", "scheduled"]),
				),
			);

		const activeRecallPatientIds = new Set(existingRecalls.map((r) => r.patientId));

		let tasksCreated = 0;
		let existingRecallsCount = 0;
		const dropoutPlans: DropoutPreventionResult["recalls"] = [];
		const recallsToInsert: Array<typeof patientRecalls.$inferInsert> = [];
		const pendingSummariesByPatient = new Map<string, number>();

		let orgMoneyFormat: DropoutMoneyFormat | null = null;
		const getOrgMoneyFormat = async () => {
			if (!orgMoneyFormat) {
				orgMoneyFormat = await resolveOrgMoneyFormat(tx, organizationId);
			}
			return orgMoneyFormat;
		};

		for (const plan of plans) {
			// Если есть будущая запись — пациент не отвалился
			if (futureAppts.has(plan.patientId)) continue;

			// Вычисляем дату последней активности (последний визит или утверждение плана)
			const pastApptDate = lastPastAppts.get(plan.patientId);
			const baseDate =
				pastApptDate ||
				(plan.approvedAt ? new Date(plan.approvedAt) : null) ||
				(plan.updatedAt ? new Date(plan.updatedAt) : null) ||
				(plan.createdAt ? new Date(plan.createdAt) : now);

			const validBaseTime = isNaN(baseDate.getTime()) ? now.getTime() : baseDate.getTime();
			const daysInactive = Math.floor(Math.max(0, now.getTime() - validBaseTime) / 86400000);

			if (daysInactive >= minDaysWithoutAppointment) {
				const totalKopecksBig = resolvePlanAmountKopecks(plan);
				const totalRub = kopecksToRubles(totalKopecksBig);
				const planTitle = plan.title || plan.name || "Комплексный план лечения";

				const itemSummary = {
					patientId: plan.patientId,
					patientName: plan.patientName?.trim() || "",
					planId: plan.id,
					planTitle,
					daysInactive,
					totalPriceKopecks: Number(totalKopecksBig),
					totalPriceRub: totalRub,
				};

				if (activeRecallPatientIds.has(plan.patientId)) {
					existingRecallsCount++;
					dropoutPlans.push(itemSummary);
				} else {
					activeRecallPatientIds.add(plan.patientId);
					const formattedTotal = formatPlanMoneyNote(totalKopecksBig, await getOrgMoneyFormat());
					recallsToInsert.push({
						organizationId,
						patientId: plan.patientId,
						doctorId: plan.doctorId || null,
						reason: `Анти-отвал: план «${planTitle}» утвержден, нет записи ${daysInactive} дн.`,
						cohortType: "treatment_plan_followup",
						status: "pending",
						dueDate: now,
						notes: `Сумма плана: ${formattedTotal}. Задача куратору: связаться с пациентом для записи на следующий этап лечения.`,
					});
					const idx = dropoutPlans.length;
					dropoutPlans.push(itemSummary);
					pendingSummariesByPatient.set(plan.patientId, idx);
				}
			}
		}

		if (recallsToInsert.length > 0) {
			try {
				const inserted = await tx
					.insert(patientRecalls)
					.values(recallsToInsert)
					.onConflictDoNothing()
					.returning({ id: patientRecalls.id, patientId: patientRecalls.patientId });

				tasksCreated = inserted.length;
				for (const row of inserted) {
					const idx = pendingSummariesByPatient.get(row.patientId);
					const summaryItem = idx !== undefined ? dropoutPlans[idx] : undefined;
					if (summaryItem) {
						summaryItem.recallId = row.id;
					}
				}
			} catch (err) {
				logger.warn(
					{ err: safeLogError(err), organizationId, batchSize: recallsToInsert.length },
					"Failed to batch insert treatment plan dropout recalls",
				);
				throw err;
			}
		}

		if (tasksCreated > 0) {
			const totalAtRisk = dropoutPlans.length;
			onTenantTxCommit(() => {
				wsBroker.broadcastToOrganization(organizationId, {
					type: "TREATMENT_PLAN_DROPOUT_TASKS_CREATED",
					payload: {
						tasksCreated,
						totalAtRisk,
						timestamp: now.toISOString(),
					},
				});
			});
		}

		return {
			evaluatedPlans: plans.length,
			dropoutRiskCount: dropoutPlans.length,
			tasksCreated,
			existingRecallsCount,
			recalls: dropoutPlans,
		};
	};

	return executor ? await run(executor) : await withTenantWriteCtx(organizationId, run);
}

/**
 * Создание одиночной задачи на звонок куратору по конкретному плану лечения
 */
export async function createSinglePlanDropoutRecall(
	organizationId: string,
	planId: string,
	curatorNotes?: string,
	executor?: TenantDb,
): Promise<{
	success: boolean;
	recallId?: string | undefined;
	errorCode?: "ValidationError" | "TreatmentPlanNotFound" | undefined;
	message: string;
}> {
	const trimmedPlanId = planId?.trim();
	if (!trimmedPlanId || !isValidUuid(trimmedPlanId)) {
		return {
			success: false,
			errorCode: "ValidationError",
			message: "Некорректный идентификатор плана лечения",
		};
	}
	const trimmedOrgId = organizationId?.trim();
	if (!trimmedOrgId || !isValidUuid(trimmedOrgId)) {
		return {
			success: false,
			errorCode: "ValidationError",
			message: "Некорректный идентификатор организации",
		};
	}

	const run = async (tx: TenantDb) => {
		const [plan] = await tx
			.select({
				id: treatmentPlans.id,
				name: treatmentPlans.name,
				title: treatmentPlans.title,
				patientId: treatmentPlans.patientId,
				doctorId: treatmentPlans.doctorId,
				totalPriceKopecks: treatmentPlans.totalPriceKopecks,
				totalPrice: treatmentPlans.totalPrice,
			})
			.from(treatmentPlans)
			.where(
				and(
					eq(treatmentPlans.id, trimmedPlanId),
					eq(treatmentPlans.organizationId, trimmedOrgId),
				),
			)
			.limit(1);

		if (!plan) {
			return {
				success: false,
				errorCode: "TreatmentPlanNotFound" as const,
				message: "План лечения не найден",
			};
		}

		const now = new Date();
		const planTitle = plan.title || plan.name || "План лечения";
		const totalKopecksBig = resolvePlanAmountKopecks(plan);

		// Проверяем существующий активный реколл
		const [existing] = await tx
			.select({ id: patientRecalls.id })
			.from(patientRecalls)
			.where(
				and(
					eq(patientRecalls.organizationId, trimmedOrgId),
					eq(patientRecalls.patientId, plan.patientId),
					eq(patientRecalls.cohortType, "treatment_plan_followup"),
					inArray(patientRecalls.status, ["pending", "scheduled"]),
				),
			)
			.limit(1);

		if (existing) {
			return {
				success: true,
				recallId: existing.id,
				message: "Задача на звонок куратора уже находится в очереди",
			};
		}

		const resolvedNotes = curatorNotes
			? curatorNotes
			: `Сумма плана: ${formatPlanMoneyNote(totalKopecksBig, await resolveOrgMoneyFormat(tx, trimmedOrgId))}. Требуется звонок куратора для согласования записи.`;

		const [created] = await tx
			.insert(patientRecalls)
			.values({
				organizationId: trimmedOrgId,
				patientId: plan.patientId,
				doctorId: plan.doctorId || null,
				reason: `Контроль плана лечения: «${planTitle}»`,
				cohortType: "treatment_plan_followup",
				status: "pending",
				dueDate: now,
				notes: resolvedNotes,
			})
			.returning({ id: patientRecalls.id });

		const createdRecallId = created?.id;
		const targetPatientId = plan.patientId;
		onTenantTxCommit(() => {
			wsBroker.broadcastToOrganization(trimmedOrgId, {
				type: "PATIENT_RECALL_UPDATED",
				payload: {
					recallId: createdRecallId,
					patientId: targetPatientId,
					status: "pending",
					cohortType: "treatment_plan_followup",
				},
			});
		});

		return {
			success: true,
			...(createdRecallId ? { recallId: createdRecallId } : {}),
			message: "Задача на звонок куратору создана",
		};
	};

	return executor ? await run(executor) : await withTenantWriteCtx(trimmedOrgId, run);
}
