/**
 * payrollDatasetQuery.ts  Clinical dataset query for doctor salary calculation.
 * Decomposed in modular refactoring.
 */

import { and, asc, eq, gte, inArray, lte, or, sql } from "drizzle-orm";
import { withTenantReadCtx, type TenantDb } from "../../db/rls.js";
import {
	appointments,
	doctorPayrollStatements,
	doctorShiftRosters,
	inventoryItems,
	inventoryTransactions,
	labOrders,
	organizations,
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
	type DoctorCompletedServiceItem,
	type DoctorRefundDeductionItem,
	classifyPaymentFlowRecord,
	formatShortEntityCode,
	multiplyKopecksFractional,
	rublesToKopecks,
} from "@dental/shared";
import {
	hasIssuedRefundDocumentSql,
	hasPairedRefundCounterEntrySql,
	isIncomePaymentRowSql,
	isPaymentExplicitRefundRowSql,
	isPaymentInPlaceRefundedSql,
	isPaymentRefundFlowSql,
} from "../../db/paymentRefundSql.js";
import {
	buildPayrollServicesAndAllocateLabOrders,
	type PayrollAppointmentRow,
	type TrackedDoctorLabOrder,
} from "./payrollLabAllocation.js";
import {
	type DoctorPayrollDatasetResult,
	formatDateIsoInTimeZone,
	getTreatmentItemGrossKopecks,
	type PayrollOrderDto,
	parseClosedPeriodRange,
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

/**
 * C3/S13-2: строка выборки приёмов (drizzle-тип со статусом-enum) -> строка билдера
 * (PayrollAppointmentRow). Отдельная чистая функция — обход дисперсии concat.
 */
function toBuilderApptRow(a: {
	id: string;
	patientId: string | null;
	status: string | null;
	startsAt: Date;
	patientName: string | null;
	cardNumber: string;
}): PayrollAppointmentRow {
	return {
		id: a.id,
		patientId: a.patientId ?? "",
		status: a.status,
		startsAt: a.startsAt,
		patientName: a.patientName,
		cardNumber: a.cardNumber,
	};
}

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
		const clinicTimeZone = await resolveClinicTimeZone(dbClient, orgId);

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
				and(
					or(
						eq(payments.documentId, patientInvoices.id),
						eq(payments.invoiceId, patientInvoices.id),
					),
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
				and(
					or(
						eq(payments.documentId, patientInvoices.id),
						eq(payments.invoiceId, patientInvoices.id),
					),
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
						eq(appointments.doctorUserId, resolvedDocId),
						eq(treatmentPlans.doctorId, resolvedDocId),
					),
					inArray(payments.status, ["paid", "refunded"]),
					isPaymentRefundFlowSql(),
					isNotSandboxPaymentSql(),
					sql`not (${isPaymentInPlaceRefundedSql()})`,
					sql`(${isPaymentExplicitRefundRowSql()} or (not (${hasPairedRefundCounterEntrySql()}) and not (${hasIssuedRefundDocumentSql()})))`,
					gte(sql`coalesce(${payments.updatedAt}, ${payments.paidAt})`, fromDate),
					lte(sql`coalesce(${payments.updatedAt}, ${payments.paidAt})`, toDate),
				),
			);

		const refundDeductions: DoctorRefundDeductionItem[] = [];
		for (const ref of refundedPaymentRows) {
			const flow = classifyPaymentFlowRecord(ref, "flow");
			if (flow.kind !== "refund" || flow.absKopecks <= 0n) continue;
			const refKop = Number(flow.absKopecks);
			refundDeductions.push({
				serviceId: ref.id,
				serviceNameRu: "Возврат пациенту по чеку",
				refundedGrossKop: refKop,
				receiptNumber: ref.fiscalReceiptNumber ?? undefined,
				reasonRu: ref.note ?? "Возврат денежных средств пациенту",
				dateIso: formatDateIsoInTimeZone(ref.updatedAt || ref.paidAt || fromDate, clinicTimeZone),
				doctorId: resolvedDocId,
				performerId: resolvedDocId,
			});
		}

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
						sql`EXISTS (SELECT 1 FROM ${payments} LEFT JOIN ${patientInvoices} ON (${payments.documentId} = ${patientInvoices.id} OR ${payments.invoiceId} = ${patientInvoices.id}) AND ${patientInvoices.organizationId} = ${orgId} LEFT JOIN ${treatmentPlans} ON ${patientInvoices.treatmentPlanId} = ${treatmentPlans.id} AND ${treatmentPlans.organizationId} = ${orgId} WHERE (${payments.visitId} = ${visits.id} OR ${patientInvoices.visitId} = ${visits.id}) AND ${payments.organizationId} = ${orgId} AND ${isIncomePaymentRowSql()} AND ${isNotSandboxPaymentSql()} AND ${payments.paidAt} >= ${fromDate} AND ${payments.paidAt} <= ${toDate} AND ${treatmentPlans.doctorId} = ${resolvedDocId})`,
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
		const visitToAppt = new Map(clinicVisits.map((v) => [v.id, v.appointmentId]));

		// C3/S13-2: вливаем сиротские визиты в общий конвейер visitId -> treatment_items
		// -> платежи. Псевдо-приём (orphan-visit:<id>) даёт билдеру пациента и дату
		// coalesce(signed_at, created_at) вместо «Пациент»/начала периода.
		const orphanPseudoAppts: PayrollAppointmentRow[] = orphanAnchorVisits.map((orphan) => ({
			id: `orphan-visit:${orphan.visitId}`,
			patientId: orphan.patientId,
			status: null,
			startsAt: orphan.visitStart ? new Date(orphan.visitStart) : null,
			patientName: orphan.patientName,
			cardNumber: orphan.cardNumber,
		}));
		for (const orphan of orphanAnchorVisits) {
			visitIds.push(orphan.visitId);
			visitToAppt.set(orphan.visitId, `orphan-visit:${orphan.visitId}`);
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
					and(
						or(
							eq(payments.documentId, patientInvoices.id),
							eq(payments.invoiceId, patientInvoices.id),
						),
						eq(patientInvoices.organizationId, orgId),
					),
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

		const paidKopBigByVisit = new Map<string, bigint>();
		const fiscalReceiptByVisit = new Map<string, string>();
		for (const p of paidVisitRows) {
			if (!p.resolvedVisitId) continue;
			const flow = classifyPaymentFlowRecord(p, "flow");
			if (flow.kind !== "payment" || flow.absKopecks <= 0n) continue;
			paidKopBigByVisit.set(
				p.resolvedVisitId,
				(paidKopBigByVisit.get(p.resolvedVisitId) ?? 0n) + flow.absKopecks,
			);
			if (p.fiscalReceiptNumber && !fiscalReceiptByVisit.has(p.resolvedVisitId)) {
				fiscalReceiptByVisit.set(p.resolvedVisitId, p.fiscalReceiptNumber);
			}
		}
		const paidKopByVisit = new Map<string, number>();
		for (const [visitId, kopBig] of paidKopBigByVisit.entries()) {
			paidKopByVisit.set(visitId, Number(kopBig));
		}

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

		const salaryRuleByServiceKey = new Map<string, { salaryPriceKop?: number | undefined; customCommissionPercent?: number | undefined }>();
		for (const pr of pricelistRules) {
			const salaryPriceKopRaw = pr.doctorPayrollKopecks != null && Number(pr.doctorPayrollKopecks) > 0
				? Number(pr.doctorPayrollKopecks)
				: undefined;
			const customPctRaw = Number(pr.doctorPayrollPercent || 0) > 0 ? Number(pr.doctorPayrollPercent) : undefined;
			const ruleVal = {
				salaryPriceKop: salaryPriceKopRaw,
				customCommissionPercent: customPctRaw,
			};
			if (pr.serviceCode?.trim()) {
				salaryRuleByServiceKey.set(`code:${pr.serviceCode.trim().toLowerCase()}`, ruleVal);
			}
			if (pr.serviceName?.trim()) {
				salaryRuleByServiceKey.set(`name:${pr.serviceName.trim().toLowerCase()}`, ruleVal);
			}
		}

		const totalGrossByVisit = new Map<string, number>();
		for (const t of treats) {
			if (t.visitId) {
				const gKop = getTreatmentItemGrossKopecks(t);
				totalGrossByVisit.set(t.visitId, (totalGrossByVisit.get(t.visitId) || 0) + gKop);
			}
		}
		const remainingPaidKopByVisit = new Map<string, number>(paidKopByVisit);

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
		let eligibleLabOrders = docLabOrders;
		let priorDebtCarryOverKop = 0;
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

		if (closedStatements.length > 0) {
			const currentMonthKey = fromStr.slice(0, 7);
			const currentExactKey = `${fromStr.slice(0, 10)}..${toStr.slice(0, 10)}`;
			const closedRanges: { start: number; end: number }[] = [];
			const sortedClosed = [...closedStatements].sort((a, b) => {
				const endA = parseClosedPeriodRange(a.period, clinicTimeZone)?.end.getTime() ?? new Date(a.createdAt).getTime();
				const endB = parseClosedPeriodRange(b.period, clinicTimeZone)?.end.getTime() ?? new Date(b.createdAt).getTime();
				if (endB !== endA) return endB - endA;
				return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
			});
			let foundLatestPrior = false;

			for (const cs of sortedClosed) {
				if (cs.period === currentMonthKey || cs.period === currentExactKey) {
					continue;
				}
				const parsed = parseClosedPeriodRange(cs.period, clinicTimeZone);
				if (
					!foundLatestPrior &&
					parsed &&
					parsed.end.getTime() < fromDate.getTime()
				) {
					foundLatestPrior = true;
					// C3/S13-1: остаток долга — персистированный negativeCarryOverKop закрытой
					// ведомости, а не модуль netPayoutKopecks (= signedNetBalance, в который
					// уже вмешано удержание текущего периода — иначе долг вычитается дважды).
					const priorCarryKop = Number(cs.negativeCarryOverKopecks ?? 0n);
					if (priorCarryKop > 0) {
						priorDebtCarryOverKop = priorCarryKop;
					}
				}
				if (parsed) {
					closedRanges.push({
						start: parsed.start.getTime(),
						end: parsed.end.getTime(),
					});
				}
			}

			if (closedRanges.length > 0) {
				eligibleLabOrders = docLabOrders.filter((lo) => {
					const dateVal = lo.completedAt || lo.createdAt;
					if (!dateVal) return true;
					const t = new Date(dateVal).getTime();
					return !closedRanges.some((cr) => t >= cr.start && t <= cr.end);
				});
			}
		}

		const trackedLabOrders: TrackedDoctorLabOrder[] = eligibleLabOrders.map((lo) => ({
			id: lo.id,
			patientId: lo.patientId,
			toothFdi: lo.toothFdi,
			appointmentId: lo.appointmentId,
			treatmentPlanId: lo.treatmentPlanId,
			remainingCostKop: Number(lo.labCostKopecks ?? 0),
		}));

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

		const rawMatCostByVisit = new Map<string, number>();
		for (const inv of invDeductions) {
			if (!inv.visitId || inv.isOverhead) continue;
			const unitCostKop = Number(inv.unitCostKopecks ?? 0);
			const rawQty = inv.qty ?? inv.quantityChanged ?? 0;
			const absQty = Math.abs(Number(rawQty || 0));
			const cKop = unitCostKop > 0 && absQty > 0 ? multiplyKopecksFractional(unitCostKop, absQty) : 0;
			const signedKop = inv.transactionType === "storno" ? -cKop : cKop;
			rawMatCostByVisit.set(
				inv.visitId,
				(rawMatCostByVisit.get(inv.visitId) || 0) + signedKop,
			);
		}
		const matCostByVisit = new Map<string, number>();
		for (const [visitId, totalKop] of rawMatCostByVisit.entries()) {
			matCostByVisit.set(visitId, Math.max(0, totalKop));
		}

		// Детерминированное пропорциональное распределение затрат материалов по услугам визита
		const matCostByTreatmentId = new Map<string, number>();
		const treatsByVisit = new Map<string, typeof treats>();
		for (const t of treats) {
			if (t.visitId) {
				const list = treatsByVisit.get(t.visitId) ?? [];
				list.push(t);
				treatsByVisit.set(t.visitId, list);
			}
		}

		for (const [vId, vTreats] of treatsByVisit) {
			const totalMatKop = matCostByVisit.get(vId) || 0;
			const totalGrossKop = totalGrossByVisit.get(vId) || 0;
			if (totalMatKop <= 0 || totalGrossKop <= 0) continue;

			let remainingMatKop = totalMatKop;
			for (let i = 0; i < vTreats.length; i++) {
				const treat = vTreats[i];
				if (!treat) continue;
				const gKop = getTreatmentItemGrossKopecks(treat);

				let allocatedMat = 0;
				if (i === vTreats.length - 1) {
					allocatedMat = Math.min(gKop, remainingMatKop);
				} else {
					const proportional = totalGrossKop > 0
						? Number((BigInt(totalMatKop) * BigInt(gKop)) / BigInt(totalGrossKop))
						: 0;
					allocatedMat = Math.min(gKop, Math.min(proportional, remainingMatKop));
				}
				remainingMatKop = Math.max(0, remainingMatKop - allocatedMat);
				matCostByTreatmentId.set(treat.id, allocatedMat);
			}
		}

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

		// C3/S13-3: абонемент-строка (isPaid: true, allocatedRevenueKopecks — реально
		// распределённая выручка) ложилась ПОВЕРХ treatment_item того же визита — визит
		// зарабатывал дважды (в т.ч. в gross_before_discount через resolveIdentItemBasis).
		// Выручку визита несёт абонемент-строка; treatment_items этого визита из билдера
		// исключаются.
		const abonementCoveredVisitIds = new Set(
			abonementUsageRows
				.map((ab) => ab.visitId)
				.filter((id): id is string => typeof id === "string" && id.length > 0),
		);
		const builderTreats = abonementCoveredVisitIds.size > 0
			? treats.filter((t) => !(t.visitId && abonementCoveredVisitIds.has(t.visitId)))
			: treats;

		const {
			orders: builtOrders,
			completedServices: builtServices,
			unallocatedLabKop,
		} = buildPayrollServicesAndAllocateLabOrders({
			treats: builderTreats,
			appts: [...appts.map(toBuilderApptRow), ...orphanPseudoAppts],
			visitToAppt,
			totalGrossByVisit,
			paidKopByVisit,
			remainingPaidKopByVisit,
			fiscalReceiptByVisit,
			trackedLabOrders,
			matCostByTreatmentId,
			salaryRuleByServiceKey,
			resolvedDocId,
			fromStr,
			toStr,
			clinicTimeZone,
		});

		for (const ab of abonementUsageRows) {
			const grossKop = Math.max(0, Math.trunc(Number(ab.allocatedRevenueKopecks ?? 0)));
			const listKop = Math.max(
				grossKop,
				Math.trunc(Number(ab.listPriceSnapshotKopecks ?? grossKop)),
			);
			const discountKop = Math.max(0, listKop - grossKop);
			const ruleByCode = ab.serviceCode
				? salaryRuleByServiceKey.get(`code:${ab.serviceCode.trim().toLowerCase()}`)
				: undefined;
			const ruleByName = ab.abonementTitle
				? salaryRuleByServiceKey.get(`name:${ab.abonementTitle.trim().toLowerCase()}`)
				: undefined;
			const matchedRule = ruleByCode ?? ruleByName;
			const catalogSalaryKop =
				ab.serviceSalaryPriceKopecks != null && Number(ab.serviceSalaryPriceKopecks) > 0
					? Number(ab.serviceSalaryPriceKopecks)
					: undefined;
			const catRaw = (ab.serviceCategory ?? "therapy").toLowerCase();
			const category: DoctorCompletedServiceItem["category"] =
				catRaw === "orthopedics" ||
				catRaw === "surgery" ||
				catRaw === "orthodontics" ||
				catRaw === "hygiene" ||
				catRaw === "retail_hygiene" ||
				catRaw === "pediatric"
					? catRaw
					: "therapy";

			builtServices.push({
				id: `abonement_usage:${ab.usageId}`,
				dateIso: formatDateIsoInTimeZone(ab.redeemedAt, clinicTimeZone),
				patientName: ab.patientName?.trim() || "",
				medicalCardNumber: ab.visitId ? `V-${formatShortEntityCode(ab.visitId, 6)}` : "АБ",
				serviceNameRu: `Абонемент: ${ab.abonementTitle || "Визит по пакету"}`,
				category,
				grossRevenueKop: grossKop,
				listPriceKop: listKop,
				discountKop,
				...(matchedRule?.salaryPriceKop ?? catalogSalaryKop
					? { salaryPriceKop: matchedRule?.salaryPriceKop ?? catalogSalaryKop }
					: {}),
				...(matchedRule?.customCommissionPercent !== undefined
					? { customCommissionPercent: matchedRule.customCommissionPercent }
					: {}),
				labCostKop: 0,
				materialCostKop: 0,
				paymentSource: "deposit",
				isPaid: true,
				paidAmountKop: grossKop,
				actuallyPaidGrossKop: grossKop,
				doctorId: resolvedDocId,
				performerId: resolvedDocId,
			});
		}

		return {
			shiftsCount,
			orders: builtOrders,
			completedServices: builtServices,
			refundDeductions,
			unallocatedLabKop,
			priorDebtCarryOverKop,
		};
	};

	if (tx) {
		return run(tx);
	}
	return withTenantReadCtx(orgId, run);
}
