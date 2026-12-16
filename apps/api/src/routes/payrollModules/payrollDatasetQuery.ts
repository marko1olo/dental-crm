/**
 * payrollDatasetQuery.ts  Clinical dataset query for doctor salary calculation.
 * Decomposed in modular refactoring.
 *
 * Фикс N+1 (пакет F6): сборка датасета из сырых строк вынесена в чистый
 * assembleDoctorDataset (payrollDatasetAssembly.ts), общий с батч-путём
 * fetchDoctorPayrollDatasetBatch (payrollDatasetBatchQuery.ts). Здесь остаются
 * только per-doctor SELECT-запросы + упаковка сырых строк.
 */

import { and, asc, eq, gte, inArray, lte, or, sql } from "drizzle-orm";
import { withTenantReadCtx, type TenantDb } from "../../db/rls.js";
import {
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
	appointments,
} from "../../db/schema.js";
import {
	isIncomePaymentRowSql,
	isPaymentInPlaceRefundedSql,
	isPaymentRefundFlowSql,
} from "../../db/paymentRefundSql.js";
import {
	type DoctorPayrollDatasetResult,
	resolveClinicTimeZone,
} from "./payrollTypesAndQueries.js";
import {
	assembleDoctorDataset,
	type DoctorPayrollRawRows,
} from "./payrollDatasetAssembly.js";
import {
	isNotSandboxAppointmentSql,
	isNotSandboxInventoryTransactionSql,
	isNotSandboxLabOrderSql,
	isNotSandboxPaymentSql,
	isNotSandboxTreatmentItemSql,
	isNotSandboxVisitSql,
} from "../../services/finance/trainingSandboxIsolation.js";

/**
 * */
export async function fetchDoctorPayrollDataset(params: {
	orgId: string;
	resolvedDocId: string;
	fromStr: string;
	toStr: string;
	fromDate: Date;
	toDate: Date;
	tx?: TenantDb | undefined;
}): Promise<DoctorPayrollDatasetResult> {
	const { orgId, resolvedDocId, fromStr, toStr, fromDate, toDate, tx } = params;

	const run = async (dbClient: TenantDb): Promise<DoctorPayrollDatasetResult> => {
		const raw = await collectDoctorPayrollRawRows({
			dbClient,
			orgId,
			resolvedDocId,
			fromStr,
			toStr,
			fromDate,
			toDate,
		});
		const clinicTimeZone = await resolveClinicTimeZone(dbClient, orgId);
		return assembleDoctorDataset({
			orgId,
			resolvedDocId,
			fromStr,
			toStr,
			fromDate,
			toDate,
			clinicTimeZone,
			raw,
		});
	};

	if (tx) {
		return run(tx);
	}
	return withTenantReadCtx(orgId, run);
}

/**
 * Единственные per-doctor SELECT-запросы датасета (13 штук). Общий с батч-путём
 * контракт сырых строк (DoctorPayrollRawRows) — сборка строго общая.
 */
export async function collectDoctorPayrollRawRows(params: {
	dbClient: TenantDb;
	orgId: string;
	resolvedDocId: string;
	fromStr: string;
	toStr: string;
	fromDate: Date;
	toDate: Date;
}): Promise<DoctorPayrollRawRows> {
	const { dbClient, orgId, resolvedDocId, fromStr, toStr, fromDate, toDate } = params;

	// 1.
	const shifts = await dbClient
		.select({ id: doctorShiftRosters.id })
		.from(doctorShiftRosters)
		.where(
			and(
				eq(doctorShiftRosters.organizationId, orgId),
				eq(doctorShiftRosters.doctorId, resolvedDocId),
				gte(doctorShiftRosters.dateIso, fromStr.slice(0, 10)),
				lte(doctorShiftRosters.dateIso, toStr.slice(0, 10)),
			),
		);
	const shiftsCount = shifts.length;

	// 2. Кассовые поступления за период (LEFT JOIN visits/appointments/patient_invoices/treatment_plans — авансы без visit_id не теряются!)
	const paidInPeriodRows = await dbClient
		.select({
			appointmentId: visits.appointmentId,
			visitId: visits.id,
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
					eq(appointments.doctorUserId, resolvedDocId),
					eq(treatmentPlans.doctorId, resolvedDocId),
				),
				isIncomePaymentRowSql(),
				isNotSandboxPaymentSql(),
				gte(payments.paidAt, fromDate),
				lte(payments.paidAt, toDate),
			),
		);

	// 3. Возвраты пациентам за период (LEFT JOIN visits/appointments/patient_invoices/treatment_plans — возвраты без visit_id не теряются!)
	const refundedPaymentRows = await dbClient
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
					eq(appointments.doctorUserId, resolvedDocId),
					eq(treatmentPlans.doctorId, resolvedDocId),
				),
				inArray(payments.status, ["paid", "refunded"]),
				isPaymentRefundFlowSql(),
				isNotSandboxPaymentSql(),
				sql`not (${isPaymentInPlaceRefundedSql()})`,
				gte(sql`coalesce(${payments.updatedAt}, ${payments.paidAt})`, fromDate),
				lte(sql`coalesce(${payments.updatedAt}, ${payments.paidAt})`, toDate),
			),
		);

	const cashMethodApptIds = Array.from(
		new Set(
			paidInPeriodRows
				.map((r) => r.appointmentId)
				.filter((id): id is string => typeof id === "string" && id.length > 0),
		),
	);

	const dateFilter = and(
		gte(appointments.startsAt, fromDate),
		lte(appointments.startsAt, toDate),
	);

	const appointmentWhere =
		cashMethodApptIds.length > 0
			? and(
					eq(appointments.organizationId, orgId),
					eq(appointments.doctorUserId, resolvedDocId),
					isNotSandboxAppointmentSql(),
					or(dateFilter, inArray(appointments.id, cashMethodApptIds)),
				)
			: and(
					eq(appointments.organizationId, orgId),
					eq(appointments.doctorUserId, resolvedDocId),
					isNotSandboxAppointmentSql(),
					dateFilter,
				);

	const cardNumSql = sql<string>`coalesce(
		${patients.administrativeProfile}->>'cardNumber',
		${patients.administrativeProfile}->>'medicalCardNumber',
		'К-0'
	)`;

	// C3/S13-2: визиты с appointment_id = NULL (ссылка на приём потеряна — onDelete:
	// set null, или визит создан без приёма) выпадали из completedServices: цепочка
	// строилась только от приёмов. Анкерим врача по visitId: списание абонемента,
	// treatment plan визита или платёж периода (напрямую payments.visit_id либо через
	// documentId -> patient_invoices.visit_id) — без требования appointments.
	const orphanAnchorVisits = await dbClient
		.select({
			visitId: visits.id,
			visitStart: sql<Date | null>`coalesce(${visits.signedAt}, ${visits.createdAt})`,
			patientId: visits.patientId,
			patientName: patients.fullName,
			cardNumber: cardNumSql,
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
					sql`EXISTS (SELECT 1 FROM ${patientAbonementUsages} WHERE ${patientAbonementUsages.visitId} = ${visits.id} AND ${patientAbonementUsages.organizationId} = ${orgId} AND ${patientAbonementUsages.doctorUserId} = ${resolvedDocId} AND ${patientAbonementUsages.isReversed} = false)`,
					sql`EXISTS (SELECT 1 FROM ${treatmentItems} JOIN ${treatmentPlans} ON ${treatmentItems.treatmentPlanId} = ${treatmentPlans.id} AND ${treatmentPlans.organizationId} = ${orgId} WHERE ${treatmentItems.visitId} = ${visits.id} AND ${treatmentItems.organizationId} = ${orgId} AND ${treatmentPlans.doctorId} = ${resolvedDocId} AND ${isNotSandboxTreatmentItemSql()})`,
					sql`EXISTS (SELECT 1 FROM ${payments} LEFT JOIN ${patientInvoices} ON ${payments.documentId} = ${patientInvoices.id} AND ${patientInvoices.organizationId} = ${orgId} LEFT JOIN ${treatmentPlans} ON ${patientInvoices.treatmentPlanId} = ${treatmentPlans.id} AND ${treatmentPlans.organizationId} = ${orgId} WHERE (${payments.visitId} = ${visits.id} OR ${patientInvoices.visitId} = ${visits.id}) AND ${payments.organizationId} = ${orgId} AND ${isIncomePaymentRowSql()} AND ${isNotSandboxPaymentSql()} AND ${payments.paidAt} >= ${fromDate} AND ${payments.paidAt} <= ${toDate} AND ${treatmentPlans.doctorId} = ${resolvedDocId})`,
				),
			),
		);

	const appts = await dbClient
		.select({
			id: appointments.id,
			patientId: appointments.patientId,
			status: appointments.status,
			startsAt: appointments.startsAt,
			patientName: patients.fullName,
			cardNumber: cardNumSql,
		})
		.from(appointments)
		.leftJoin(patients, eq(appointments.patientId, patients.id))
		.where(appointmentWhere);

	const apptIds = appts.map((a) => a.id);
	const clinicVisits = apptIds.length > 0
		? await dbClient
			.select({ id: visits.id, appointmentId: visits.appointmentId })
			.from(visits)
			.where(and(eq(visits.organizationId, orgId), inArray(visits.appointmentId, apptIds), isNotSandboxVisitSql()))
		: [];

	const visitIds = clinicVisits.map((v) => v.id);
	for (const orphan of orphanAnchorVisits) {
		visitIds.push(orphan.visitId);
	}

	// (status = 'paid', включая оплаты через documentId -> patient_invoices.visit_id когда payments.visit_id IS NULL)
	const paidVisitRows = visitIds.length > 0
		? await dbClient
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
					inArray(sql`coalesce(${payments.visitId}, ${patientInvoices.visitId})`, visitIds),
					inArray(payments.status, ["paid", "refunded"]),
					isNotSandboxPaymentSql(),
				),
			)
		: [];

	// , 
	const treats = visitIds.length > 0
		? await dbClient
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
			.where(and(eq(treatmentItems.organizationId, orgId), inArray(treatmentItems.visitId, visitIds), isNotSandboxTreatmentItemSql()))
		: [];

	const pricelistRules = await dbClient
		.select({
			serviceCode: pricelistDoctorPayrolls.serviceCode,
			serviceName: pricelistDoctorPayrolls.serviceName,
			doctorPayrollPercent: pricelistDoctorPayrolls.doctorPayrollPercent,
			doctorPayrollKopecks: pricelistDoctorPayrolls.doctorPayrollKopecks,
		})
		.from(pricelistDoctorPayrolls)
		.where(eq(pricelistDoctorPayrolls.organizationId, orgId));

	// (,  labCostKopecks  8bm)
	const docLabOrders = await dbClient
		.select({
			id: labOrders.id,
			patientId: labOrders.patientId,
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
				eq(labOrders.doctorId, resolvedDocId),
				eq(labOrders.isWarranty, false),
				isNotSandboxLabOrderSql(),
				inArray(labOrders.status, ["received", "ready", "ready_in_clinic", "fitted", "completed", "installed"]),
				gte(sql`coalesce(${labOrders.completedAt}, ${labOrders.createdAt})`, fromDate),
				lte(sql`coalesce(${labOrders.completedAt}, ${labOrders.createdAt})`, toDate),
			),
		);

	// Защита от повторного списания ЗТЛ и учет переносимого долга по закрытым ведомостям врача
	const closedStatements = await dbClient
		.select({
			period: doctorPayrollStatements.period,
			netPayoutKopecks: doctorPayrollStatements.netPayoutKopecks,
			negativeCarryOverKopecks: doctorPayrollStatements.negativeCarryOverKopecks,
			createdAt: doctorPayrollStatements.createdAt,
		})
		.from(doctorPayrollStatements)
		.where(
			and(
				eq(doctorPayrollStatements.organizationId, orgId),
				eq(doctorPayrollStatements.doctorId, resolvedDocId),
				eq(doctorPayrollStatements.isFinalized, true),
			),
		)
		.orderBy(sql`${doctorPayrollStatements.period} desc, ${doctorPayrollStatements.createdAt} desc`);

	// (, ,  unitCostKopecks)
	const invDeductions = visitIds.length > 0
		? await dbClient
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
					inArray(inventoryTransactions.visitId, visitIds),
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

	// Списания визитов по предоплаченным абонементам за период (LEFT JOIN visits — авансовые списания попадают в ЗП врача при проведении визита).
	// Запрос поднят выше билдера: C3/S13-3 — выручка визита, покрытого абонементом,
	// учитывается один раз, дедуп по visitId между билдером и abonement-циклом.
	const abonementUsageRows = await dbClient
		.select({
			usageId: patientAbonementUsages.id,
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
				eq(patientAbonementUsages.doctorUserId, resolvedDocId),
				eq(patientAbonementUsages.isReversed, false),
				gte(patientAbonementUsages.redeemedAt, fromDate),
				lte(patientAbonementUsages.redeemedAt, toDate),
			),
		)
		.orderBy(asc(patientAbonementUsages.redeemedAt), asc(patientAbonementUsages.id));

	return {
		shiftsCount,
		cashMethodApptIds,
		refundedPaymentRows,
		orphanAnchorVisits,
		appts,
		clinicVisits,
		paidVisitRows,
		treats,
		pricelistRules,
		docLabOrders,
		closedStatements,
		invDeductions,
		abonementUsageRows,
	};
}
