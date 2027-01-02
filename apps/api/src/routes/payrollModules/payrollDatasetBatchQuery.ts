/**
 * payrollDatasetBatchQuery.ts — Batched dataset fetch for all active doctors in one write TX.
 * Eliminates the O(15N) query loop in `closeSettlementHandler` (`doctorId === "all"`), while
 * preserving exact parity with `fetchDoctorPayrollDataset`:
 * - LEFT JOIN `patient_invoices` on `COALESCE(payments.invoiceId, payments.documentId) = id`
 * - `hasPairedRefundCounterEntrySql()` / `hasIssuedRefundDocumentSql()` refund guards
 * - `parseClosedPeriodRange(..., clinicTimeZone)` + `priorDebtCarryOverKop`
 * - `buildPayrollServicesAndAllocateLabOrders` (`salaryPriceKop × qty`, lab allocation)
 * - `resolveDoctorCommissionContext` priority semantics (`0%` allowed, `fallbackBasePercent = 0`)
 */

import { and, asc, desc, eq, gte, inArray, lte, ne, or, sql } from "drizzle-orm";
import { requireSafeKopecksNumber } from "../../core/safeJson.js";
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
	payrollClawbackAdjustments,
	pricelistDoctorPayrolls,
	serviceCatalogItems,
	treatmentItems,
	treatmentPlans,
	visits,
} from "../../db/schema.js";
import {
	hasIssuedRefundDocumentSql,
	hasPairedRefundCounterEntrySql,
	isIncomePaymentRowSql,
	isNotVoidedOrCancelledInvoicePaymentSql,
	isPaymentExplicitRefundRowSql,
	isPaymentInPlaceRefundedSql,
	isPaymentRefundFlowSql,
} from "../../db/paymentRefundSql.js";
import {
	assembleDoctorDataset,
	type ClinicVisitRawRow,
	type DoctorPayrollRawRows,
	type PricelistRuleRawRow,
} from "./payrollDatasetAssembly.js";
import {
	type DoctorCommissionResolutionContext,
	type DoctorPayrollDatasetResult,
	formatDateIsoInTimeZone,
	normalizeClinicalCategory,
	PRICELIST_DOCTOR_PAYROLLS_SAFETY_LIMIT,
	resolveClinicTimeZone,
} from "./payrollTypesAndQueries.js";
import { createApiLogger } from "../../observability/logger.js";
import {
	isNotSandboxAppointmentSql,
	isNotSandboxInventoryTransactionSql,
	isNotSandboxLabOrderSql,
	isNotSandboxPaymentSql,
	isNotSandboxTreatmentItemSql,
	isNotSandboxVisitSql,
} from "../../services/finance/trainingSandboxIsolation.js";

export interface DoctorCommissionBatchRow {
	userId: string | null;
	doctorId: string | null;
	serviceCategory: string | null;
	commissionPct: string | null;
	commissionPercent: string | null;
}

export const PAYROLL_BATCH_HARD_CAP = 50_000;
const payrollBatchLog = createApiLogger("payrollDatasetBatchQuery");

export class PayrollDatasetTooLargeError extends Error {
	readonly tableLabel: string;
	readonly limit: number;
	readonly statusCode = 422;
	readonly code = "PayrollDatasetTooLarge";

	constructor(tableLabel: string, limit = PAYROLL_BATCH_HARD_CAP) {
		super(
			`За выбранный период слишком много записей (${tableLabel} > ${limit}). Закройте период по отдельным врачам или более коротким интервалом.`,
		);
		this.name = "PayrollDatasetTooLargeError";
		this.tableLabel = tableLabel;
		this.limit = limit;
	}
}

export function assertPayrollBatchWithinCap<T>(
	rows: readonly T[],
	tableLabel: string,
	cap = PAYROLL_BATCH_HARD_CAP,
): void {
	if (rows.length > cap) {
		throw new PayrollDatasetTooLargeError(tableLabel, cap);
	}
}

export interface DoctorPayrollBatchResult {
	byDoctor: Map<string, DoctorPayrollDatasetResult>;
	pricelistRules: PricelistRuleRawRow[];
	commissionRows: DoctorCommissionBatchRow[];
}

function parseNonNegativeCommissionPercent(
	primary: string | null | undefined,
	secondary: string | null | undefined,
): number | null {
	const raw = primary?.trim() || secondary?.trim();
	if (!raw) return null;
	const parsed = Number(raw);
	if (!Number.isFinite(parsed) || parsed < 0) return null;
	return parsed;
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

	// 2. Empty-list guards + tenant isolation regression check happens below too;
	// filter empty strings so SQL IN (...) can never be empty.
	const uniqueDoctorIds = Array.from(new Set(doctorIds.filter((d) => typeof d === "string" && d.trim().length > 0)));
	if (uniqueDoctorIds.length === 0) {
		return { byDoctor, pricelistRules: [], commissionRows: [] };
	}

	const doctorIdSet = new Set(uniqueDoctorIds);
	const clinicTimeZone = await resolveClinicTimeZone(tx, orgId);
	const normalizedFromStr = formatDateIsoInTimeZone(fromDate, clinicTimeZone);
	const normalizedToStr = formatDateIsoInTimeZone(toDate, clinicTimeZone);

	// 1. Shifts (1 query instead of N)
	const shiftRows = await tx
		.select({ doctorId: doctorShiftRosters.doctorId, id: doctorShiftRosters.id })
		.from(doctorShiftRosters)
		.where(
			and(
				eq(doctorShiftRosters.organizationId, orgId),
				inArray(doctorShiftRosters.doctorId, uniqueDoctorIds),
				gte(doctorShiftRosters.dateIso, normalizedFromStr),
				lte(doctorShiftRosters.dateIso, normalizedToStr),
			),
		);
	const shiftsCountByDoctor = new Map<string, number>();
	for (const s of shiftRows) {
		shiftsCountByDoctor.set(s.doctorId, (shiftsCountByDoctor.get(s.doctorId) ?? 0) + 1);
	}

	// 2. Cash-method income payments (supports documentId OR invoiceId + LEFT JOIN visits)
	const paidInPeriodWithAppts = await tx
		.select({
			appointmentId: visits.appointmentId,
			appointmentDoctorId: appointments.doctorUserId,
			planDoctorId: treatmentPlans.doctorId,
		})
		.from(payments)
		.leftJoin(
			patientInvoices,
			and(
				sql`${patientInvoices.id} = coalesce(${payments.invoiceId}, ${payments.documentId})`,
				eq(patientInvoices.organizationId, orgId),
			),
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
					inArray(appointments.doctorUserId, uniqueDoctorIds),
					inArray(treatmentPlans.doctorId, uniqueDoctorIds),
				),
				isIncomePaymentRowSql(),
				isNotSandboxPaymentSql(),
				isNotVoidedOrCancelledInvoicePaymentSql(orgId),
				gte(payments.paidAt, fromDate),
				lte(payments.paidAt, toDate),
			),
		)
		.limit(PAYROLL_BATCH_HARD_CAP + 1);
	assertPayrollBatchWithinCap(paidInPeriodWithAppts, "payments");

	// 3. Refunds in period (preserves paired counter-entry and issued refund document guards)
	const refundedPaymentRows = await tx
		.select({
			id: payments.id,
			visitId: sql<string | null>`coalesce(${payments.visitId}, ${patientInvoices.visitId})`,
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
			and(
				sql`${patientInvoices.id} = coalesce(${payments.invoiceId}, ${payments.documentId})`,
				eq(patientInvoices.organizationId, orgId),
			),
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
				inArray(
					sql`coalesce(${appointments.doctorUserId}, ${treatmentPlans.doctorId})`,
					uniqueDoctorIds,
				),
				inArray(payments.status, ["paid", "refunded"]),
				isPaymentRefundFlowSql(),
				isNotSandboxPaymentSql(),
				isNotVoidedOrCancelledInvoicePaymentSql(orgId),
				sql`not (${isPaymentInPlaceRefundedSql()})`,
				sql`(${isPaymentExplicitRefundRowSql()} or (not (${hasPairedRefundCounterEntrySql()}) and not (${hasIssuedRefundDocumentSql()})))`,
				sql`NOT EXISTS (
					SELECT 1 FROM ${payrollClawbackAdjustments}
					WHERE ${payrollClawbackAdjustments.organizationId} = ${orgId}
						AND ${payrollClawbackAdjustments.refundPaymentId} = ${payments.id}
						AND ${payrollClawbackAdjustments.doctorId} = coalesce(${appointments.doctorUserId}, ${treatmentPlans.doctorId})
						AND ${payrollClawbackAdjustments.status} IN ('pending', 'applied', 'applied_partial')
				)`,
				gte(payments.paidAt, fromDate),
				lte(payments.paidAt, toDate),
			),
		)
		.limit(PAYROLL_BATCH_HARD_CAP + 1);
	assertPayrollBatchWithinCap(refundedPaymentRows, "refunded_payments");

	const cashApptIdsByDoctor = new Map<string, Set<string>>();
	for (const r of paidInPeriodWithAppts) {
		const apptId = r.appointmentId;
		if (typeof apptId !== "string" || apptId.length === 0) continue;
		const targets = new Set<string>();
		if (r.appointmentDoctorId && doctorIdSet.has(r.appointmentDoctorId)) {
			targets.add(r.appointmentDoctorId);
		}
		if (r.planDoctorId && doctorIdSet.has(r.planDoctorId)) {
			targets.add(r.planDoctorId);
		}
		for (const docId of targets) {
			let set = cashApptIdsByDoctor.get(docId);
			if (!set) {
				set = new Set<string>();
				cashApptIdsByDoctor.set(docId, set);
			}
			set.add(apptId);
		}
	}

	const cardNumSql = sql<string>`coalesce(
		${patients.administrativeProfile}->>'cardNumber',
		${patients.administrativeProfile}->>'medicalCardNumber',
		'К-0'
	)`;
	const doctorIdsSqlList = sql.join(
		uniqueDoctorIds.map((d) => sql`${d}::uuid`),
		sql`, `,
	);

	// 4. Orphan visits (appointment_id IS NULL) anchored by abonement, treatment plan, or payment
	const orphanAnchorVisits = await tx
		.select({
			visitId: visits.id,
			visitStart: sql<Date | null>`coalesce(${visits.signedAt}, ${visits.createdAt})`,
			patientId: visits.patientId,
			patientName: patients.fullName,
			cardNumber: cardNumSql,
			abonementDoctorIds: sql<string[]>`coalesce((
				SELECT array_agg(DISTINCT ${patientAbonementUsages.doctorUserId})
				FROM ${patientAbonementUsages}
				WHERE ${patientAbonementUsages.visitId} = ${visits.id}
					AND ${patientAbonementUsages.organizationId} = ${orgId}
					AND ${patientAbonementUsages.isReversed} = false
					AND ${patientAbonementUsages.doctorUserId} IN (${doctorIdsSqlList})
			), ARRAY[]::uuid[])`,
			treatmentDoctorIds: sql<string[]>`coalesce((
				SELECT array_agg(DISTINCT ${treatmentPlans.doctorId})
				FROM ${treatmentItems}
				JOIN ${treatmentPlans} ON ${treatmentItems.treatmentPlanId} = ${treatmentPlans.id} AND ${treatmentPlans.organizationId} = ${orgId}
				WHERE ${treatmentItems.visitId} = ${visits.id}
					AND ${treatmentItems.organizationId} = ${orgId}
					AND ${treatmentPlans.doctorId} IN (${doctorIdsSqlList})
					AND ${isNotSandboxTreatmentItemSql()}
			), ARRAY[]::uuid[])`,
			paymentDoctorIds: sql<string[]>`coalesce((
				SELECT array_agg(DISTINCT ${treatmentPlans.doctorId})
				FROM ${payments}
				LEFT JOIN ${patientInvoices} ON ${patientInvoices.id} = coalesce(${payments.invoiceId}, ${payments.documentId}) AND ${patientInvoices.organizationId} = ${orgId}
				LEFT JOIN ${treatmentPlans} ON ${patientInvoices.treatmentPlanId} = ${treatmentPlans.id} AND ${treatmentPlans.organizationId} = ${orgId}
				WHERE (${payments.visitId} = ${visits.id} OR ${patientInvoices.visitId} = ${visits.id})
					AND ${payments.organizationId} = ${orgId}
					AND ${isIncomePaymentRowSql()}
					AND ${isNotSandboxPaymentSql()}
					AND ${isNotVoidedOrCancelledInvoicePaymentSql(orgId)}
					AND ${payments.paidAt} >= ${fromDate}
					AND ${payments.paidAt} <= ${toDate}
					AND ${treatmentPlans.doctorId} IN (${doctorIdsSqlList})
			), ARRAY[]::uuid[])`,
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
					sql`EXISTS (SELECT 1 FROM ${patientAbonementUsages} WHERE ${patientAbonementUsages.visitId} = ${visits.id} AND ${patientAbonementUsages.organizationId} = ${orgId} AND ${patientAbonementUsages.isReversed} = false AND ${patientAbonementUsages.doctorUserId} IN (${doctorIdsSqlList}))`,
					sql`EXISTS (SELECT 1 FROM ${treatmentItems} JOIN ${treatmentPlans} ON ${treatmentItems.treatmentPlanId} = ${treatmentPlans.id} AND ${treatmentPlans.organizationId} = ${orgId} WHERE ${treatmentItems.visitId} = ${visits.id} AND ${treatmentItems.organizationId} = ${orgId} AND ${treatmentPlans.doctorId} IN (${doctorIdsSqlList}) AND ${isNotSandboxTreatmentItemSql()})`,
					sql`EXISTS (SELECT 1 FROM ${payments} LEFT JOIN ${patientInvoices} ON ${patientInvoices.id} = coalesce(${payments.invoiceId}, ${payments.documentId}) AND ${patientInvoices.organizationId} = ${orgId} LEFT JOIN ${treatmentPlans} ON ${patientInvoices.treatmentPlanId} = ${treatmentPlans.id} AND ${treatmentPlans.organizationId} = ${orgId} WHERE (${payments.visitId} = ${visits.id} OR ${patientInvoices.visitId} = ${visits.id}) AND ${payments.organizationId} = ${orgId} AND ${isIncomePaymentRowSql()} AND ${isNotSandboxPaymentSql()} AND ${isNotVoidedOrCancelledInvoicePaymentSql(orgId)} AND ${payments.paidAt} >= ${fromDate} AND ${payments.paidAt} <= ${toDate} AND ${treatmentPlans.doctorId} IN (${doctorIdsSqlList}))`,
				),
			),
		);

	const orphanByDoctor = new Map<string, typeof orphanAnchorVisits>();
	for (const orphan of orphanAnchorVisits) {
		const anchors = new Set<string>();
		for (const list of [orphan.abonementDoctorIds, orphan.treatmentDoctorIds, orphan.paymentDoctorIds]) {
			if (!Array.isArray(list)) continue;
			for (const anchorId of list) {
				if (typeof anchorId === "string" && doctorIdSet.has(anchorId)) {
					anchors.add(anchorId);
				}
			}
		}
		for (const docId of anchors) {
			const list = orphanByDoctor.get(docId) ?? [];
			list.push(orphan);
			orphanByDoctor.set(docId, list);
		}
	}

	// 5. Appointments (+ cash-method appointments paid in period)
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
				inArray(appointments.doctorUserId, uniqueDoctorIds),
				isNotSandboxAppointmentSql(),
				allCashApptIds.length > 0
					? or(dateFilter, inArray(appointments.id, allCashApptIds))
					: dateFilter,
			),
		)
		.limit(PAYROLL_BATCH_HARD_CAP + 1);
	assertPayrollBatchWithinCap(apptRows, "appointments");

	// 6. Visits linked to appointments
	const apptIds = apptRows.map((a) => a.id);
	const clinicVisits = apptIds.length > 0
		? await tx
			.select({ id: visits.id, appointmentId: visits.appointmentId })
			.from(visits)
			.where(and(eq(visits.organizationId, orgId), inArray(visits.appointmentId, apptIds), isNotSandboxVisitSql()))
			.limit(PAYROLL_BATCH_HARD_CAP + 1)
		: [];
	assertPayrollBatchWithinCap(clinicVisits, "visits");
	const apptToDoctor = new Map<string, string | null>(apptRows.map((a) => [a.id, a.doctorUserId]));

	const allVisitIdsSet = new Set<string>(clinicVisits.map((v) => v.id));
	for (const orphans of orphanByDoctor.values()) {
		for (const o of orphans) allVisitIdsSet.add(o.visitId);
	}
	const allVisitIds = Array.from(allVisitIdsSet);

	// 7. Paid payments per visit (supports documentId OR invoiceId)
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
				and(
					sql`${patientInvoices.id} = coalesce(${payments.invoiceId}, ${payments.documentId})`,
					eq(patientInvoices.organizationId, orgId),
				),
			)
			.where(
				and(
					eq(payments.organizationId, orgId),
					inArray(sql`coalesce(${payments.visitId}, ${patientInvoices.visitId})`, allVisitIds),
					inArray(payments.status, ["paid", "refunded"]),
					isNotSandboxPaymentSql(),
					isNotVoidedOrCancelledInvoicePaymentSql(orgId),
				),
			)
		: [];

	// 8. Treatment items
	const treats = allVisitIds.length > 0
		? await tx
			.select({
				id: treatmentItems.id,
				visitId: treatmentItems.visitId,
				serviceId: treatmentItems.serviceId,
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
			.where(and(eq(treatmentItems.organizationId, orgId), inArray(treatmentItems.visitId, allVisitIds), ne(treatmentItems.status, "cancelled"), isNotSandboxTreatmentItemSql()))
		: [];

	// 9. Pricelist rules (1 org query instead of N)
	const pricelistRules = await tx
		.select({
			serviceCode: pricelistDoctorPayrolls.serviceCode,
			serviceName: pricelistDoctorPayrolls.serviceName,
			doctorPayrollPercent: pricelistDoctorPayrolls.doctorPayrollPercent,
			doctorPayrollKopecks: pricelistDoctorPayrolls.doctorPayrollKopecks,
		})
		.from(pricelistDoctorPayrolls)
		.where(eq(pricelistDoctorPayrolls.organizationId, orgId))
		.orderBy(asc(pricelistDoctorPayrolls.id))
		.limit(PRICELIST_DOCTOR_PAYROLLS_SAFETY_LIMIT);
	if (pricelistRules.length === PRICELIST_DOCTOR_PAYROLLS_SAFETY_LIMIT) {
		payrollBatchLog.warn(
			{ organizationId: orgId, limit: PRICELIST_DOCTOR_PAYROLLS_SAFETY_LIMIT },
			"pricelistDoctorPayrolls hit safety limit in fetchDoctorPayrollDatasetBatch",
		);
	}

	// 10. Dental lab orders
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
				inArray(labOrders.doctorId, uniqueDoctorIds),
				eq(labOrders.isWarranty, false),
				isNotSandboxLabOrderSql(),
				inArray(labOrders.status, ["received", "ready", "ready_in_clinic", "fitted", "completed", "installed"]),
				gte(sql`coalesce(${labOrders.completedAt}, ${labOrders.createdAt})`, fromDate),
				lte(sql`coalesce(${labOrders.completedAt}, ${labOrders.createdAt})`, toDate),
			),
		);

	// 11. Closed statements (for ZTL deduplication, priorDebtCarryOverKop, and YTD progressive NDFL)
	const closedStatements = await tx
		.select({
			doctorId: doctorPayrollStatements.doctorId,
			period: doctorPayrollStatements.period,
			netPayoutKopecks: doctorPayrollStatements.netPayoutKopecks,
			negativeCarryOverKopecks: doctorPayrollStatements.negativeCarryOverKopecks,
			totalAccruedKopecks: doctorPayrollStatements.totalAccruedKopecks,
			createdAt: doctorPayrollStatements.createdAt,
		})
		.from(doctorPayrollStatements)
		.where(
			and(
				eq(doctorPayrollStatements.organizationId, orgId),
				inArray(doctorPayrollStatements.doctorId, uniqueDoctorIds),
				eq(doctorPayrollStatements.isFinalized, true),
			),
		)
		.orderBy(sql`${doctorPayrollStatements.period} desc, ${doctorPayrollStatements.createdAt} desc`);

	const pendingClawbackEndMonth = formatDateIsoInTimeZone(toDate, clinicTimeZone).slice(0, 7);
	const clawbackRows = await tx
		.select({
			id: payrollClawbackAdjustments.id,
			doctorId: payrollClawbackAdjustments.doctorId,
			clawbackAmountKopecks: payrollClawbackAdjustments.clawbackAmountKopecks,
		})
		.from(payrollClawbackAdjustments)
		.where(
			and(
				eq(payrollClawbackAdjustments.organizationId, orgId),
				inArray(payrollClawbackAdjustments.doctorId, uniqueDoctorIds),
				lte(payrollClawbackAdjustments.targetPeriodMonth, pendingClawbackEndMonth),
				eq(payrollClawbackAdjustments.status, "pending"),
			),
		)
		.orderBy(asc(payrollClawbackAdjustments.id));
	const pendingClawbackBigByDoctor = new Map<string, bigint>();
	const pendingClawbackIdsByDoctor = new Map<string, string[]>();
	for (const row of clawbackRows) {
		if (!row.doctorId) continue;
		const idList = pendingClawbackIdsByDoctor.get(row.doctorId);
		if (idList) {
			idList.push(row.id);
		} else {
			pendingClawbackIdsByDoctor.set(row.doctorId, [row.id]);
		}
		const amt = row.clawbackAmountKopecks ?? 0n;
		if (amt > 0n) {
			pendingClawbackBigByDoctor.set(
				row.doctorId,
				(pendingClawbackBigByDoctor.get(row.doctorId) ?? 0n) + amt,
			);
		}
	}
	const pendingClawbackByDoctor = new Map<string, number>();
	for (const [docId, totalBig] of pendingClawbackBigByDoctor.entries()) {
		pendingClawbackByDoctor.set(
			docId,
			requireSafeKopecksNumber(totalBig, "payroll.pendingClawbackKop"),
		);
	}

	// 12. Inventory deductions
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
			.limit(PAYROLL_BATCH_HARD_CAP + 1)
		: [];
	assertPayrollBatchWithinCap(invDeductions, "inventory_transactions");

	// 13. Abonement usages
	const abonementUsageRows = await tx
		.select({
			usageId: patientAbonementUsages.id,
			doctorUserId: patientAbonementUsages.doctorUserId,
			redeemedAt: patientAbonementUsages.redeemedAt,
			unitsDeducted: patientAbonementUsages.unitsDeducted,
			allocatedRevenueKopecks: patientAbonementUsages.allocatedRevenueKopecks,
			listPriceSnapshotKopecks: patientAbonementUsages.listPriceSnapshotKopecks,
			patientName: patients.fullName,
			abonementTitle: patientAbonements.title,
			serviceCatalogItemId: patientAbonements.serviceCatalogItemId,
			serviceCode: serviceCatalogItems.code,
			serviceCategory: serviceCatalogItems.category,
			serviceSalaryPriceKopecks: serviceCatalogItems.salaryPriceKopecks,
			visitId: visits.id,
		})
		.from(patientAbonementUsages)
		.leftJoin(
			visits,
			and(eq(patientAbonementUsages.visitId, visits.id), eq(visits.organizationId, orgId)),
		)
		.leftJoin(
			patients,
			and(eq(patientAbonementUsages.patientId, patients.id), eq(patients.organizationId, orgId)),
		)
		.leftJoin(
			patientAbonements,
			and(eq(patientAbonementUsages.abonementId, patientAbonements.id), eq(patientAbonements.organizationId, orgId)),
		)
		.leftJoin(
			serviceCatalogItems,
			and(eq(patientAbonements.serviceCatalogItemId, serviceCatalogItems.id), eq(serviceCatalogItems.organizationId, orgId)),
		)
		.where(
			and(
				eq(patientAbonementUsages.organizationId, orgId),
				inArray(patientAbonementUsages.doctorUserId, uniqueDoctorIds),
				eq(patientAbonementUsages.isReversed, false),
				gte(patientAbonementUsages.redeemedAt, fromDate),
				lte(patientAbonementUsages.redeemedAt, toDate),
			),
		)
		.orderBy(asc(patientAbonementUsages.redeemedAt), asc(patientAbonementUsages.id));

	// 14. Active doctor commissions (1 org query instead of N; filtered to period end and deterministic tie-breaker)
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
				lte(doctorCommissions.effectiveFrom, toDate),
			),
		)
		.orderBy(
			desc(doctorCommissions.effectiveFrom),
			desc(doctorCommissions.createdAt),
			desc(doctorCommissions.id),
		);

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
				pendingClawbackKop: pendingClawbackByDoctor.get(docId) ?? 0,
				pendingClawbackIds: pendingClawbackIdsByDoctor.get(docId) ?? [],
			};
			rawByDoctor.set(docId, raw);
		}
		return raw;
	};
	for (const docId of uniqueDoctorIds) ensureRaw(docId);

	for (const ref of refundedPaymentRows) {
		const attributedDocId = ref.appointmentDoctorId ?? ref.planDoctorId;
		if (attributedDocId && doctorIdSet.has(attributedDocId)) {
			const { appointmentDoctorId: _a, planDoctorId: _p, ...rest } = ref;
			ensureRaw(attributedDocId).refundedPaymentRows.push(rest);
		}
	}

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

	for (const a of apptRows) {
		if (!a.doctorUserId || !doctorIdSet.has(a.doctorUserId)) continue;
		const docCashApptIds = cashApptIdsByDoctor.get(a.doctorUserId);
		const startsMs = a.startsAt.getTime();
		const inWindow = startsMs >= fromDate.getTime() && startsMs <= toDate.getTime();
		if (!inWindow && !(docCashApptIds && docCashApptIds.has(a.id))) continue;
		ensureRaw(a.doctorUserId).appts.push({
			id: a.id,
			patientId: a.patientId,
			status: a.status,
			startsAt: a.startsAt,
			patientName: a.patientName,
			cardNumber: a.cardNumber,
		});
	}

	const visitToDoctorOwners = new Map<string, Set<string>>();
	for (const v of clinicVisits) {
		if (!v.appointmentId) continue;
		const docId = apptToDoctor.get(v.appointmentId);
		if (!docId || !doctorIdSet.has(docId)) continue;
		if (!ensureRaw(docId).appts.some((a) => a.id === v.appointmentId)) continue;
		const row: ClinicVisitRawRow = { id: v.id, appointmentId: v.appointmentId };
		ensureRaw(docId).clinicVisits.push(row);
		const owners = visitToDoctorOwners.get(v.id) ?? new Set<string>();
		owners.add(docId);
		visitToDoctorOwners.set(v.id, owners);
	}
	for (const [docId, orphans] of orphanByDoctor) {
		for (const o of orphans) {
			const owners = visitToDoctorOwners.get(o.visitId) ?? new Set<string>();
			owners.add(docId);
			visitToDoctorOwners.set(o.visitId, owners);
		}
	}

	for (const p of paidVisitRows) {
		if (!p.resolvedVisitId) continue;
		const owners = visitToDoctorOwners.get(p.resolvedVisitId);
		if (!owners) continue;
		for (const docId of owners) ensureRaw(docId).paidVisitRows.push(p);
	}

	for (const t of treats) {
		if (!t.visitId) continue;
		const owners = visitToDoctorOwners.get(t.visitId);
		if (!owners) continue;
		for (const docId of owners) ensureRaw(docId).treats.push(t);
	}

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
			totalAccruedKopecks: cs.totalAccruedKopecks,
			createdAt: cs.createdAt,
		});
	}

	for (const inv of invDeductions) {
		if (!inv.visitId) continue;
		const owners = visitToDoctorOwners.get(inv.visitId);
		if (!owners) continue;
		for (const docId of owners) ensureRaw(docId).invDeductions.push(inv);
	}

	for (const ab of abonementUsageRows) {
		if (!ab.doctorUserId || !doctorIdSet.has(ab.doctorUserId)) continue;
		const { doctorUserId: _docId, ...rest } = ab;
		ensureRaw(ab.doctorUserId).abonementUsageRows.push(rest);
	}

	for (const docId of uniqueDoctorIds) {
		byDoctor.set(
			docId,
			assembleDoctorDataset({
				resolvedDocId: docId,
				fromStr,
				toStr,
				fromDate,
				clinicTimeZone,
				raw: ensureRaw(docId),
			}),
		);
	}

	return { byDoctor, pricelistRules, commissionRows };
}

export function buildDoctorCommissionContextFromRows(params: {
	commissionRows: readonly DoctorCommissionBatchRow[];
	pricelistRows: readonly PricelistRuleRawRow[];
	resolvedDocId: string;
	overrideBasePercent?: number | undefined;
	fallbackBasePercent?: number | undefined;
}): DoctorCommissionResolutionContext {
	const { commissionRows, pricelistRows, resolvedDocId, overrideBasePercent, fallbackBasePercent } = params;
	type AllowedCat =
		| "therapy"
		| "orthopedics"
		| "surgery"
		| "orthodontics"
		| "hygiene"
		| "retail_hygiene"
		| "pediatric";

	const categoryRatesMap: Partial<Record<AllowedCat, number>> = {};
	let basePercent =
		fallbackBasePercent !== undefined && Number.isFinite(fallbackBasePercent)
			? fallbackBasePercent
			: 0;
	let hasBaseRate = false;
	let firstOwnVal: number | null = null;

	for (const comm of commissionRows) {
		if (comm.userId !== resolvedDocId && comm.doctorId !== resolvedDocId) continue;
		const val = parseNonNegativeCommissionPercent(comm.commissionPercent, comm.commissionPct);
		if (val === null) continue;
		if (firstOwnVal === null) firstOwnVal = val;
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

	if (!hasBaseRate && firstOwnVal !== null) {
		basePercent = firstOwnVal;
	}

	if (overrideBasePercent !== undefined && Number.isFinite(overrideBasePercent)) {
		basePercent = overrideBasePercent;
	}

	const pricelistPercentByCode = new Map<string, number>();
	const pricelistPercentByName = new Map<string, number>();
	for (const pr of pricelistRows) {
		const pct = Number(pr.doctorPayrollPercent);
		if (Number.isFinite(pct) && pct >= 0) {
			if (pr.serviceCode) {
				pricelistPercentByCode.set(pr.serviceCode.trim().toLowerCase(), pct);
			}
			if (pr.serviceName) {
				pricelistPercentByName.set(pr.serviceName.trim().toLowerCase(), pct);
			}
		}
	}

	const hasFallbackBase = fallbackBasePercent !== undefined && Number.isFinite(fallbackBasePercent);
	const rateConfigured =
		hasBaseRate ||
		Object.keys(categoryRatesMap).length > 0 ||
		(overrideBasePercent !== undefined && Number.isFinite(overrideBasePercent)) ||
		hasFallbackBase;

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
		rateConfigured,
		categoryRatesMap,
		pricelistPercentByCode,
		pricelistPercentByName,
		resolveServiceCommissionPercent,
	};
}
