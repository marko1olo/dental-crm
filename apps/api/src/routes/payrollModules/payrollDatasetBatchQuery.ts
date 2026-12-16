/**
 * payrollDatasetBatchQuery.ts — батч-выборка датасетов всех врачей организации одним
 * набором запросов (фикс N+1 пакетного закрытия, пакет F6).
 *
 * Проблема: closeSettlementHandler в ветке doctorId="all" выполнял 13 датасет-запросов
 * + 2 запроса комиссий НА КАЖДОГО врача → O(15N) round-trip'ов в одной транзакции.
 *
 * Решение: те же 13 SELECT-форм, но с заменой eq(doctor) на IN(все врачи) + врач
 * в SELECT-листе; строки группируются в памяти по doctorId и собираются общим чистым
 * assembleDoctorDataset — тем же, что и per-doctor путь. Семантика результатов 1:1:
 * для любой партии врачей батч-датасет каждого врача совпадает с его per-doctor датасетом.
 *
 * Комиссии: per-doctor resolveDoctorCommissionContext (2 запроса × N) заменён одним
 * org-чтением doctorCommissions + одним чтением прайс-листа; per-doctor контексты
 * собираются в памяти той же логикой (buildDoctorCommissionContextFromRows).
 */

import { and, asc, eq, gte, inArray, lte, or, sql } from "drizzle-orm";
import type { TenantDb } from "../../db/rls.js";
import {
	appointments,
	doctorCommissions,
	doctorPayrollStatements,
	doctorShiftRosters,
	inventoryItems,
	inventoryTransactions,
	labOrders,
	patientAbonements,
	patientAbonementUsages,
	patientInvoices,
	patients,
	payments,
	pricelistDoctorPayrolls,
	serviceCatalogItems,
	treatmentItems,
	treatmentPlans,
	visits,
} from "../../db/schema.js";
import {
	isIncomePaymentRowSql,
	isPaymentInPlaceRefundedSql,
	isPaymentRefundFlowSql,
} from "../../db/paymentRefundSql.js";
import {
	assembleDoctorDataset,
	type ApptRawRow,
	type ClinicVisitRawRow,
	type DoctorPayrollRawRows,
	type InvDeductionRawRow,
	type PricelistRuleRawRow,
} from "./payrollDatasetAssembly.js";
import {
	type DoctorCommissionResolutionContext,
	type DoctorPayrollDatasetResult,
	normalizeClinicalCategory,
	resolveClinicTimeZone,
} from "./payrollTypesAndQueries.js";
import {
	isNotSandboxAppointmentSql,
	isNotSandboxInventoryTransactionSql,
	isNotSandboxLabOrderSql,
	isNotSandboxPaymentSql,
	isNotSandboxTreatmentItemSql,
	isNotSandboxVisitSql,
} from "../../services/finance/trainingSandboxIsolation.js";

/** Результат батч-выборки: датасет каждого врача партии + общие строки для комиссий. */
export interface DoctorPayrollBatchResult {
	byDoctor: Map<string, DoctorPayrollDatasetResult>;
	/** Org-wide прайс-листные правила (прочитаны 1 раз; per-doctor путь читал N раз). */
	pricelistRules: PricelistRuleRawRow[];
	/** Активные комиссии организации (прочитаны 1 раз; per-doctor путь читал N раз). */
	commissionRows: {
		userId: string | null;
		doctorId: string | null;
		serviceCategory: string | null;
		commissionPct: string | number | null;
		commissionPercent: string | number | null;
	}[];
}

/**
 * Атрибуция платежа: один платеж может принадлежать двум врачам сразу
 * (doctorUserId приёма и doctorId плана расходятся) — строка попадает обоим,
 * как в per-doctor выборке.
 */
interface PaymentAttribution {
	appointmentDoctorId: string | null;
	planDoctorId: string | null;
}

export async function fetchDoctorPayrollDatasetBatch(params: {
	orgId: string;
	doctorIds: string[];
	fromStr: string;
	toStr: string;
	fromDate: Date;
	toDate: Date;
	tx: TenantDb;
}): Promise<DoctorPayrollBatchResult> {
	const { orgId, doctorIds, fromStr, toStr, fromDate, toDate, tx } = params;

	const byDoctor = new Map<string, DoctorPayrollDatasetResult>();
	if (doctorIds.length === 0) {
		return { byDoctor, pricelistRules: [], commissionRows: [] };
	}

	const clinicTimeZone = await resolveClinicTimeZone(tx, orgId);
	const periodDates = { fromDate, toDate };

	// ---- Батч 1: смены (1 запрос вместо N) ----
	const shiftRows = await tx
		.select({ doctorId: doctorShiftRosters.doctorId, id: doctorShiftRosters.id })
		.from(doctorShiftRosters)
		.where(
			and(
				eq(doctorShiftRosters.organizationId, orgId),
				inArray(doctorShiftRosters.doctorId, doctorIds),
				gte(doctorShiftRosters.dateIso, fromStr.slice(0, 10)),
				lte(doctorShiftRosters.dateIso, toStr.slice(0, 10)),
			),
		);
	const shiftsCountByDoctor = new Map<string, number>();
	for (const s of shiftRows) {
		shiftsCountByDoctor.set(s.doctorId, (shiftsCountByDoctor.get(s.doctorId) ?? 0) + 1);
	}

	// ---- Батчи 2–3: кассовые поступления и возвраты периода. Атрибуция врачу — по
	// обоим якорям (приём doctorUserId / план doctorId), как per-doctor WHERE or(...):
	// строка попадает врачу, если любой её якорь указывает на него.

	// Батч 2: кассовые поступления периода — appointmentId + оба врача-якоря одной строки.
	const paidInPeriodWithAppts = await tx
		.select({
			appointmentId: visits.appointmentId,
			appointmentDoctorId: appointments.doctorUserId,
			planDoctorId: treatmentPlans.doctorId,
		})
		.from(payments)
		.leftJoin(
			patientInvoices,
			and(eq(payments.documentId, patientInvoices.id), eq(patientInvoices.organizationId, orgId)),
		)
		.leftJoin(
			visits,
			and(
				sql`${visits.id} = coalesce(${payments.visitId}, ${patientInvoices.visitId})`,
				eq(visits.organizationId, orgId),
			),
		)
		.leftJoin(
			appointments,
			and(eq(visits.appointmentId, appointments.id), eq(appointments.organizationId, orgId)),
		)
		.leftJoin(
			treatmentPlans,
			and(eq(patientInvoices.treatmentPlanId, treatmentPlans.id), eq(treatmentPlans.organizationId, orgId)),
		)
		.where(
			and(
				eq(payments.organizationId, orgId),
				or(
					inArray(appointments.doctorUserId, doctorIds),
					inArray(treatmentPlans.doctorId, doctorIds),
				),
				isIncomePaymentRowSql(),
				isNotSandboxPaymentSql(),
				gte(payments.paidAt, fromDate),
				lte(payments.paidAt, toDate),
			),
		);

	// Батч 3: возвраты периода — та же двойная атрибуция.
	const refundedPaymentRows = await tx
		.select({
			id: payments.id,
			visitId: payments.visitId,
			status: payments.status,
			amountKopecks: payments.amountKopecks,
			fiscalReceiptNumber: payments.fiscalReceiptNumber,
			fiscalReceipt: payments.fiscalReceipt,
			paidAt: payments.paidAt,
			updatedAt: payments.updatedAt,
			note: payments.note,
			appointmentDoctorId: appointments.doctorUserId,
			planDoctorId: treatmentPlans.doctorId,
		})
		.from(payments)
		.leftJoin(
			patientInvoices,
			and(eq(payments.documentId, patientInvoices.id), eq(patientInvoices.organizationId, orgId)),
		)
		.leftJoin(
			visits,
			and(
				sql`${visits.id} = coalesce(${payments.visitId}, ${patientInvoices.visitId})`,
				eq(visits.organizationId, orgId),
			),
		)
		.leftJoin(
			appointments,
			and(eq(visits.appointmentId, appointments.id), eq(appointments.organizationId, orgId)),
		)
		.leftJoin(
			treatmentPlans,
			and(eq(patientInvoices.treatmentPlanId, treatmentPlans.id), eq(treatmentPlans.organizationId, orgId)),
		)
		.where(
			and(
				eq(payments.organizationId, orgId),
				inArray(payments.status, ["paid", "refunded"]),
				isPaymentRefundFlowSql(),
				isNotSandboxPaymentSql(),
				sql`not (${isPaymentInPlaceRefundedSql()})`,
				gte(sql`coalesce(${payments.updatedAt}, ${payments.paidAt})`, fromDate),
				lte(sql`coalesce(${payments.updatedAt}, ${payments.paidAt})`, toDate),
				or(
					inArray(appointments.doctorUserId, doctorIds),
					inArray(treatmentPlans.doctorId, doctorIds),
				),
			),
		);

	// Группировка кассовых поступлений: per-doctor cashMethodApptIds — appointmentId,
	// где любой якорь строки указывает на врача. Дубли по (doctor, appointmentId)
	// устраняются Set'ом — как per-doctor Array.from(new Set(...)).
	const cashApptIdsByDoctor = new Map<string, Set<string>>();
	for (const r of paidInPeriodWithAppts) {
		const apptId = r.appointmentId;
		if (typeof apptId !== "string" || apptId.length === 0) continue;
		const forDoctors = new Set<string>();
		if (r.appointmentDoctorId && doctorIdSetHas(doctorIds, r.appointmentDoctorId)) {
			forDoctors.add(r.appointmentDoctorId);
		}
		if (r.planDoctorId && doctorIdSetHas(doctorIds, r.planDoctorId)) {
			forDoctors.add(r.planDoctorId);
		}
		for (const docId of forDoctors) {
			let set = cashApptIdsByDoctor.get(docId);
			if (!set) {
				set = new Set<string>();
				cashApptIdsByDoctor.set(docId, set);
			}
			set.add(apptId);
		}
	}

	// ---- Батч 4: сиротские визиты (appointment_id IS NULL) с IN-версией EXISTS-якорей.
	// EXISTS-подзапросы используют IN по врачу вместо = — набор сирот для врача совпадает
	// с per-doctor. Строка с двумя якорями разных врачей попадает обоим (как per-doctor).
	const cardNumSql = sql<string>`coalesce(
		${patients.administrativeProfile}->>'cardNumber',
		${patients.administrativeProfile}->>'medicalCardNumber',
		'К-0'
	)`;
	const orphanAnchorVisits = await tx
		.select({
			visitId: visits.id,
			visitStart: sql<Date | null>`coalesce(${visits.signedAt}, ${visits.createdAt})`,
			patientId: visits.patientId,
			patientName: patients.fullName,
			cardNumber: cardNumSql,
			abonementDoctorId: sql<string | null>`(
				SELECT u.doctor_user_id FROM ${patientAbonementUsages} u
				WHERE u.visit_id = ${visits.id} AND u.organization_id = ${orgId}
					AND u.is_reversed = false AND u.doctor_user_id IN (${sql.join(doctorIds.map((d) => sql`${d}`), sql`, `)})
				LIMIT 1
			)`,
			treatmentDoctorId: sql<string | null>`(
				SELECT tp.doctor_id FROM ${treatmentItems} ti
				JOIN ${treatmentPlans} tp ON ti.treatment_plan_id = tp.id AND tp.organization_id = ${orgId}
				WHERE ti.visit_id = ${visits.id} AND ti.organization_id = ${orgId}
					AND tp.doctor_id IN (${sql.join(doctorIds.map((d) => sql`${d}`), sql`, `)})
					AND ${isNotSandboxTreatmentItemSql()}
				LIMIT 1
			)`,
			paymentDoctorId: sql<string | null>`(
				SELECT tp2.doctor_id FROM ${payments} p
				LEFT JOIN ${patientInvoices} pi ON p.document_id = pi.id AND pi.organization_id = ${orgId}
				LEFT JOIN ${treatmentPlans} tp2 ON pi.treatment_plan_id = tp2.id AND tp2.organization_id = ${orgId}
				WHERE (p.visit_id = ${visits.id} OR pi.visit_id = ${visits.id})
					AND p.organization_id = ${orgId} AND ${isIncomePaymentRowSql()} AND ${isNotSandboxPaymentSql()}
					AND p.paid_at >= ${fromDate} AND p.paid_at <= ${toDate}
					AND tp2.doctor_id IN (${sql.join(doctorIds.map((d) => sql`${d}`), sql`, `)})
				LIMIT 1
			)`,
		})
		.from(visits)
		.leftJoin(patients, eq(visits.patientId, patients.id))
		.where(
			and(
				eq(visits.organizationId, orgId),
				isNotSandboxVisitSql(),
				sql`${visits.appointmentId} IS NULL`,
				sql`coalesce(${visits.signedAt}, ${visits.createdAt}) >= ${fromDate}`,
				sql`coalesce(${visits.signedAt}, ${visits.createdAt}) <= ${toDate}`,
				or(
					sql`EXISTS (SELECT 1 FROM ${patientAbonementUsages} u WHERE u.visit_id = ${visits.id} AND u.organization_id = ${orgId} AND u.is_reversed = false AND u.doctor_user_id IN (${sql.join(doctorIds.map((d) => sql`${d}`), sql`, `)}))`,
					sql`EXISTS (SELECT 1 FROM ${treatmentItems} ti JOIN ${treatmentPlans} tp ON ti.treatment_plan_id = tp.id AND tp.organization_id = ${orgId} WHERE ti.visit_id = ${visits.id} AND ti.organization_id = ${orgId} AND tp.doctor_id IN (${sql.join(doctorIds.map((d) => sql`${d}`), sql`, `)}) AND ${isNotSandboxTreatmentItemSql()})`,
					sql`EXISTS (SELECT 1 FROM ${payments} p LEFT JOIN ${patientInvoices} pi ON p.document_id = pi.id AND pi.organization_id = ${orgId} LEFT JOIN ${treatmentPlans} tp ON pi.treatment_plan_id = tp.id AND tp.organization_id = ${orgId} WHERE (p.visit_id = ${visits.id} OR pi.visit_id = ${visits.id}) AND p.organization_id = ${orgId} AND ${isIncomePaymentRowSql()} AND ${isNotSandboxPaymentSql()} AND p.paid_at >= ${fromDate} AND p.paid_at <= ${toDate} AND tp.doctor_id IN (${sql.join(doctorIds.map((d) => sql`${d}`), sql`, `)}))`,
				),
			),
		);

	// Сирота относится врачу, на которого указывает любой из якорей.
	const orphanByDoctor = new Map<string, typeof orphanAnchorVisits>();
	for (const orphan of orphanAnchorVisits) {
		const anchors = new Set<string>();
		for (const anchorId of [orphan.abonementDoctorId, orphan.treatmentDoctorId, orphan.paymentDoctorId]) {
			if (anchorId && doctorIdSetHas(doctorIds, anchorId)) anchors.add(anchorId);
		}
		for (const docId of anchors) {
			let list = orphanByDoctor.get(docId);
			if (!list) {
				list = [];
				orphanByDoctor.set(docId, list);
			}
			list.push(orphan);
		}
	}

	// ---- Батч 5: приёмы врачей за период (+ cash-method приёмы из поступлений) ----
	const allCashApptIds = Array.from(
		new Set(Array.from(cashApptIdsByDoctor.values()).flatMap((s) => Array.from(s))),
	);
	const dateFilter = and(
		gte(appointments.startsAt, fromDate),
		lte(appointments.startsAt, toDate),
	);
	const apptRows = await tx
		.select({
			id: appointments.id,
			patientId: appointments.patientId,
			doctorUserId: appointments.doctorUserId,
			status: appointments.status,
			startsAt: appointments.startsAt,
			patientName: patients.fullName,
			cardNumber: cardNumSql,
		})
		.from(appointments)
		.leftJoin(patients, eq(appointments.patientId, patients.id))
		.where(
			and(
				eq(appointments.organizationId, orgId),
				isNotSandboxAppointmentSql(),
				or(
					and(
						inArray(appointments.doctorUserId, doctorIds),
						dateFilter,
					),
					allCashApptIds.length > 0
						? inArray(appointments.id, allCashApptIds)
						: undefined,
				),
			),
		);

	// ---- Батч 6: визиты по приёмам (один IN) ----
	const apptIds = apptRows.map((a) => a.id);
	const clinicVisits = apptIds.length > 0
		? await tx
			.select({ id: visits.id, appointmentId: visits.appointmentId })
			.from(visits)
			.where(and(eq(visits.organizationId, orgId), inArray(visits.appointmentId, apptIds), isNotSandboxVisitSql()))
		: [];
	const apptToDoctor = new Map<string, string | null>(apptRows.map((a) => [a.id, a.doctorUserId]));

	// ---- Батч 7: оплаченные платежи по всем визитам партии ----
	const allVisitIds = clinicVisits.map((v) => v.id);
	for (const orphans of orphanByDoctor.values()) {
		for (const o of orphans) allVisitIds.push(o.visitId);
	}
	const paidVisitRows = allVisitIds.length > 0
		? await tx
			.select({
				resolvedVisitId: sql<string | null>`coalesce(${payments.visitId}, ${patientInvoices.visitId})`,
				status: payments.status,
				amountKopecks: payments.amountKopecks,
				fiscalReceiptNumber: payments.fiscalReceiptNumber,
				fiscalReceipt: payments.fiscalReceipt,
			})
			.from(payments)
			.leftJoin(
				patientInvoices,
				and(eq(payments.documentId, patientInvoices.id), eq(patientInvoices.organizationId, orgId)),
			)
			.where(
				and(
					eq(payments.organizationId, orgId),
					inArray(sql`coalesce(${payments.visitId}, ${patientInvoices.visitId})`, allVisitIds),
					inArray(payments.status, ["paid", "refunded"]),
					isNotSandboxPaymentSql(),
				),
			)
		: [];

	// ---- Батч 8: treatment_items по всем визитам партии ----
	const treats = allVisitIds.length > 0
		? await tx
			.select({
				id: treatmentItems.id,
				visitId: treatmentItems.visitId,
				toothCode: treatmentItems.toothCode,
				priceKopecks: treatmentItems.priceKopecks,
				unitPriceKopecks: treatmentItems.unitPriceKopecks,
				discountKopecks: treatmentItems.discountKopecks,
				quantity: treatmentItems.quantity,
				title: treatmentItems.title,
				category: serviceCatalogItems.category,
				specialty: serviceCatalogItems.specialty,
				code: serviceCatalogItems.code,
				order804nCode: serviceCatalogItems.order804nCode,
				salaryPriceKopecks: serviceCatalogItems.salaryPriceKopecks,
				tierPrices: serviceCatalogItems.tierPrices,
			})
			.from(treatmentItems)
			.leftJoin(
				serviceCatalogItems,
				and(
					eq(treatmentItems.serviceId, serviceCatalogItems.id),
					eq(serviceCatalogItems.organizationId, orgId),
				),
			)
			.where(and(eq(treatmentItems.organizationId, orgId), inArray(treatmentItems.visitId, allVisitIds), isNotSandboxTreatmentItemSql()))
		: [];

	// ---- Батч 9: прайс-лист — ОДИН org-запрос (было N повторов) ----
	const pricelistRules = await tx
		.select({
			serviceCode: pricelistDoctorPayrolls.serviceCode,
			serviceName: pricelistDoctorPayrolls.serviceName,
			doctorPayrollPercent: pricelistDoctorPayrolls.doctorPayrollPercent,
			doctorPayrollKopecks: pricelistDoctorPayrolls.doctorPayrollKopecks,
		})
		.from(pricelistDoctorPayrolls)
		.where(eq(pricelistDoctorPayrolls.organizationId, orgId));

	// ---- Батч 10: ЗТЛ-заказы всех врачей ----
	const docLabOrders = await tx
		.select({
			id: labOrders.id,
			patientId: labOrders.patientId,
			doctorId: labOrders.doctorId,
			toothFdi: labOrders.toothFdi,
			appointmentId: labOrders.appointmentId,
			treatmentPlanId: labOrders.treatmentPlanId,
			labCostKopecks: labOrders.labCostKopecks,
			completedAt: labOrders.completedAt,
			createdAt: labOrders.createdAt,
		})
		.from(labOrders)
		.where(
			and(
				eq(labOrders.organizationId, orgId),
				inArray(labOrders.doctorId, doctorIds),
				eq(labOrders.isWarranty, false),
				isNotSandboxLabOrderSql(),
				inArray(labOrders.status, ["received", "ready", "ready_in_clinic", "fitted", "completed", "installed"]),
				gte(sql`coalesce(${labOrders.completedAt}, ${labOrders.createdAt})`, fromDate),
				lte(sql`coalesce(${labOrders.completedAt}, ${labOrders.createdAt})`, toDate),
			),
		);

	// ---- Батч 11: закрытые ведомости всех врачей (для ЗТЛ-элиг и переноса долга) ----
	const closedStatements = await tx
		.select({
			doctorId: doctorPayrollStatements.doctorId,
			period: doctorPayrollStatements.period,
			netPayoutKopecks: doctorPayrollStatements.netPayoutKopecks,
			negativeCarryOverKopecks: doctorPayrollStatements.negativeCarryOverKopecks,
			createdAt: doctorPayrollStatements.createdAt,
		})
		.from(doctorPayrollStatements)
		.where(
			and(
				eq(doctorPayrollStatements.organizationId, orgId),
				inArray(doctorPayrollStatements.doctorId, doctorIds),
				eq(doctorPayrollStatements.isFinalized, true),
			),
		)
		.orderBy(sql`${doctorPayrollStatements.period} desc, ${doctorPayrollStatements.createdAt} desc`);

	// ---- Батч 12: складские списания по всем визитам партии ----
	const invDeductions = allVisitIds.length > 0
		? await tx
			.select({
				visitId: inventoryTransactions.visitId,
				transactionType: inventoryTransactions.transactionType,
				unitCostKopecks: inventoryTransactions.unitCostKopecks,
				qty: inventoryTransactions.qty,
				quantityChanged: inventoryTransactions.quantityChanged,
				isOverhead: inventoryItems.isOverhead,
			})
			.from(inventoryTransactions)
			.leftJoin(
				inventoryItems,
				and(
					or(
						eq(inventoryTransactions.itemId, inventoryItems.id),
						eq(inventoryTransactions.inventoryItemId, inventoryItems.id),
					),
					eq(inventoryItems.organizationId, orgId),
				),
			)
			.where(
				and(
					eq(inventoryTransactions.organizationId, orgId),
					inArray(inventoryTransactions.visitId, allVisitIds),
					isNotSandboxInventoryTransactionSql(),
					inArray(inventoryTransactions.transactionType, [
						"auto_deduct",
						"usage",
						"write_off",
						"emergency_overdraft",
						"shift_batch_deduction",
						"treatment_consumable",
						"manual_writeoff",
						"write_off_mdlp",
						"storno",
					]),
				),
			)
			.orderBy(asc(inventoryTransactions.createdAt), asc(inventoryTransactions.id))
		: [];

	// ---- Батч 13: абонемент-списания всех врачей ----
	const abonementUsageRows = await tx
		.select({
			usageId: patientAbonementUsages.id,
			doctorUserId: patientAbonementUsages.doctorUserId,
			redeemedAt: patientAbonementUsages.redeemedAt,
			allocatedRevenueKopecks: patientAbonementUsages.allocatedRevenueKopecks,
			listPriceSnapshotKopecks: patientAbonementUsages.listPriceSnapshotKopecks,
			patientName: patients.fullName,
			abonementTitle: patientAbonements.title,
			serviceCode: serviceCatalogItems.code,
			serviceCategory: serviceCatalogItems.category,
			serviceSalaryPriceKopecks: serviceCatalogItems.salaryPriceKopecks,
			visitId: visits.id,
		})
		.from(patientAbonementUsages)
		.leftJoin(
			visits,
			and(
				eq(patientAbonementUsages.visitId, visits.id),
				eq(visits.organizationId, orgId),
			),
		)
		.leftJoin(
			patients,
			and(
				eq(patientAbonementUsages.patientId, patients.id),
				eq(patients.organizationId, orgId),
			),
		)
		.leftJoin(
			patientAbonements,
			and(
				eq(patientAbonementUsages.abonementId, patientAbonements.id),
				eq(patientAbonements.organizationId, orgId),
			),
		)
		.leftJoin(
			serviceCatalogItems,
			and(
				eq(patientAbonements.serviceCatalogItemId, serviceCatalogItems.id),
				eq(serviceCatalogItems.organizationId, orgId),
			),
		)
		.where(
			and(
				eq(patientAbonementUsages.organizationId, orgId),
				inArray(patientAbonementUsages.doctorUserId, doctorIds),
				eq(patientAbonementUsages.isReversed, false),
				gte(patientAbonementUsages.redeemedAt, fromDate),
				lte(patientAbonementUsages.redeemedAt, toDate),
			),
		)
		.orderBy(asc(patientAbonementUsages.redeemedAt), asc(patientAbonementUsages.id));

	// ---- Комиссии: одно org-чтение вместо 2N запросов ----
	const commissionRows = await tx
		.select({
			userId: doctorCommissions.userId,
			doctorId: doctorCommissions.doctorId,
			serviceCategory: doctorCommissions.serviceCategory,
			commissionPct: doctorCommissions.commissionPct,
			commissionPercent: doctorCommissions.commissionPercent,
		})
		.from(doctorCommissions)
		.where(
			and(
				eq(doctorCommissions.organizationId, orgId),
				eq(doctorCommissions.isActive, true),
			),
		)
		.orderBy(sql`${doctorCommissions.effectiveFrom} desc`);

	// ---- Группировка в памяти и сборка per-doctor датасетов общим ассемблером ----
	const doctorIdSet = new Set(doctorIds);
	const rawByDoctor = new Map<string, DoctorPayrollRawRows>();
	const ensureRaw = (docId: string): DoctorPayrollRawRows => {
		let raw = rawByDoctor.get(docId);
		if (!raw) {
			raw = {
				shiftsCount: shiftsCountByDoctor.get(docId) ?? 0,
				cashMethodApptIds: Array.from(cashApptIdsByDoctor.get(docId) ?? []),
				refundedPaymentRows: [],
				orphanAnchorVisits: [],
				appts: [],
				clinicVisits: [],
				paidVisitRows: [],
				treats: [],
				pricelistRules,
				docLabOrders: [],
				closedStatements: [],
				invDeductions: [],
				abonementUsageRows: [],
			};
			rawByDoctor.set(docId, raw);
		}
		return raw;
	};
	for (const docId of doctorIds) ensureRaw(docId);

	// Возвраты — врачу-якорю (как per-doctor or(...)).
	for (const ref of refundedPaymentRows) {
		const targets = new Set<string>();
		if (ref.appointmentDoctorId && doctorIdSet.has(ref.appointmentDoctorId)) targets.add(ref.appointmentDoctorId);
		if (ref.planDoctorId && doctorIdSet.has(ref.planDoctorId)) targets.add(ref.planDoctorId);
		for (const docId of targets) {
			const { appointmentDoctorId, planDoctorId, ...rest } = ref;
			void appointmentDoctorId;
			void planDoctorId;
			ensureRaw(docId).refundedPaymentRows.push(rest);
		}
	}

	// Сироты — каждому врачу-якорю.
	for (const [docId, orphans] of orphanByDoctor) {
		for (const o of orphans) {
			ensureRaw(docId).orphanAnchorVisits.push({
				visitId: o.visitId,
				visitStart: o.visitStart,
				patientId: o.patientId,
				patientName: o.patientName,
				cardNumber: o.cardNumber,
			});
		}
	}

	// Приёмы — врачу приёма; cash-method приёмы не его врача не приписываются
	// (per-doctor WHERE требовал doctorUserId = врач, cash-аппенд лишь расширял окно дат).
	for (const a of apptRows) {
		if (!a.doctorUserId || !doctorIdSet.has(a.doctorUserId)) continue;
		ensureRaw(a.doctorUserId).appts.push({
			id: a.id,
			patientId: a.patientId,
			status: a.status,
			startsAt: a.startsAt,
			patientName: a.patientName,
			cardNumber: a.cardNumber,
		});
	}

	// Визиты по приёмам — врачу приёма; сиротские визиты уже в visitIds их врача.
	for (const v of clinicVisits) {
		if (!v.appointmentId) continue;
		const docId = apptToDoctor.get(v.appointmentId);
		if (!docId || !doctorIdSet.has(docId)) continue;
		const row: ClinicVisitRawRow = { id: v.id, appointmentId: v.appointmentId };
		ensureRaw(docId).clinicVisits.push(row);
	}

	// Оплаченные платежи по визиту нужны врачу каждого визита партии: visitToAppt/visitIds
	// per-doctor включали только его визиты, а выборка paidVisitRows шла по visitIds врача.
	const visitToDoctorOwners = new Map<string, Set<string>>();
	for (const v of clinicVisits) {
		if (!v.appointmentId) continue;
		const docId = apptToDoctor.get(v.appointmentId);
		if (!docId || !doctorIdSet.has(docId)) continue;
		let set = visitToDoctorOwners.get(v.id);
		if (!set) {
			set = new Set<string>();
			visitToDoctorOwners.set(v.id, set);
		}
		set.add(docId);
	}
	for (const [docId, orphans] of orphanByDoctor) {
		for (const o of orphans) {
			let set = visitToDoctorOwners.get(o.visitId);
			if (!set) {
				set = new Set<string>();
				visitToDoctorOwners.set(o.visitId, set);
			}
			set.add(docId);
		}
	}
	for (const p of paidVisitRows) {
		if (!p.resolvedVisitId) continue;
		const owners = visitToDoctorOwners.get(p.resolvedVisitId);
		if (!owners) continue;
		for (const docId of owners) {
			ensureRaw(docId).paidVisitRows.push(p);
		}
	}

	// Treatment items — врачу каждого визита партии (те же владельцы, что у платежей).
	for (const t of treats) {
		if (!t.visitId) continue;
		const owners = visitToDoctorOwners.get(t.visitId);
		if (!owners) continue;
		for (const docId of owners) {
			ensureRaw(docId).treats.push(t);
		}
	}

	// ЗТЛ и закрытые ведомости — по doctorId строки.
	for (const lo of docLabOrders) {
		if (!lo.doctorId || !doctorIdSet.has(lo.doctorId)) continue;
		ensureRaw(lo.doctorId).docLabOrders.push(lo);
	}
	for (const cs of closedStatements) {
		if (!cs.doctorId || !doctorIdSet.has(cs.doctorId)) continue;
		ensureRaw(cs.doctorId).closedStatements.push({
			period: cs.period,
			netPayoutKopecks: cs.netPayoutKopecks,
			negativeCarryOverKopecks: cs.negativeCarryOverKopecks,
			createdAt: cs.createdAt,
		});
	}

	// Складские списания — врачу каждого визита партии.
	for (const inv of invDeductions) {
		if (!inv.visitId) continue;
		const owners = visitToDoctorOwners.get(inv.visitId);
		if (!owners) continue;
		for (const docId of owners) {
			ensureRaw(docId).invDeductions.push(inv);
		}
	}

	// Абонементы — по doctorUserId строки.
	for (const ab of abonementUsageRows) {
		if (!ab.doctorUserId || !doctorIdSet.has(ab.doctorUserId)) continue;
		const { doctorUserId, ...rest } = ab;
		void doctorUserId;
		ensureRaw(ab.doctorUserId).abonementUsageRows.push(rest);
	}

	for (const docId of doctorIds) {
		const raw = ensureRaw(docId);
		byDoctor.set(
			docId,
			assembleDoctorDataset({
				orgId,
				resolvedDocId: docId,
				fromStr,
				toStr,
				...periodDates,
				clinicTimeZone,
				raw,
			}),
		);
	}

	return { byDoctor, pricelistRules, commissionRows };
}

/**
 * Per-doctor комиссии из общих строк — полный контекст, бит-в-бит с
 * resolveDoctorCommissionContext (payrollTypesAndQueries.ts): приоритеты
 * категория → базовая → 25, прайс-листные map'ы по коду/имени, тот же
 * resolveServiceCommissionPercent. Единственное отличие — строки приходят
 * из одного org-чтения, а не по запросу на врача.
 */
export function buildDoctorCommissionContextFromRows(params: {
	commissionRows: {
		userId: string | null;
		doctorId: string | null;
		serviceCategory: string | null;
		commissionPct: string | number | null;
		commissionPercent: string | number | null;
	}[];
	pricelistRows: PricelistRuleRawRow[];
	resolvedDocId: string;
	overrideBasePercent?: number;
}): DoctorCommissionResolutionContext {
	const { commissionRows, pricelistRows, resolvedDocId, overrideBasePercent } = params;
	type AllowedCat =
		| "therapy"
		| "orthopedics"
		| "surgery"
		| "orthodontics"
		| "hygiene"
		| "retail_hygiene"
		| "pediatric";

	const categoryRatesMap: Partial<Record<AllowedCat, number>> = {};
	let basePercent = 25;
	let hasBaseRate = false;

	for (const comm of commissionRows) {
		if (comm.userId !== resolvedDocId && comm.doctorId !== resolvedDocId) continue;
		const val = Number(comm.commissionPercent || comm.commissionPct);
		if (!Number.isFinite(val) || val <= 0) continue;
		if (comm.serviceCategory) {
			const catKey = normalizeClinicalCategory(comm.serviceCategory);
			if (categoryRatesMap[catKey] === undefined) {
				categoryRatesMap[catKey] = val;
			}
		} else if (!hasBaseRate) {
			basePercent = val;
			hasBaseRate = true;
		}
	}

	if (!hasBaseRate && commissionRows.length > 0) {
		const firstOwn = commissionRows.find(
			(c) => c.userId === resolvedDocId || c.doctorId === resolvedDocId,
		);
		const firstVal = Number(firstOwn?.commissionPercent || firstOwn?.commissionPct);
		if (Number.isFinite(firstVal) && firstVal > 0) {
			basePercent = firstVal;
		}
	}

	if (overrideBasePercent !== undefined && Number.isFinite(overrideBasePercent)) {
		basePercent = overrideBasePercent;
	}

	const pricelistPercentByCode = new Map<string, number>();
	const pricelistPercentByName = new Map<string, number>();
	for (const pr of pricelistRows) {
		const pct = Number(pr.doctorPayrollPercent);
		if (Number.isFinite(pct) && pct > 0) {
			if (pr.serviceCode) {
				pricelistPercentByCode.set(pr.serviceCode.trim().toLowerCase(), pct);
			}
			if (pr.serviceName) {
				pricelistPercentByName.set(pr.serviceName.trim().toLowerCase(), pct);
			}
		}
	}

	const resolveServiceCommissionPercent = (
		category: string,
		serviceName?: string,
		serviceCode?: string,
	): number => {
		if (overrideBasePercent !== undefined && Number.isFinite(overrideBasePercent)) {
			return overrideBasePercent;
		}
		const codeMatch = serviceCode
			? pricelistPercentByCode.get(serviceCode.trim().toLowerCase())
			: undefined;
		if (codeMatch !== undefined) return codeMatch;
		const nameMatch = serviceName
			? pricelistPercentByName.get(serviceName.trim().toLowerCase())
			: undefined;
		if (nameMatch !== undefined) return nameMatch;
		const catKey = normalizeClinicalCategory(category);
		const categoryRate = categoryRatesMap[catKey];
		if (categoryRate !== undefined) return categoryRate;
		return basePercent;
	};

	return {
		basePercent,
		categoryRatesMap,
		pricelistPercentByCode,
		pricelistPercentByName,
		resolveServiceCommissionPercent,
	};
}

function doctorIdSetHas(doctorIds: string[], candidate: string): boolean {
	return doctorIds.includes(candidate);
}
