import {
	calculateDoctorPeriodPayroll,
	calculateKopecksSharePercent,
	formatDateKeyInTimeZone,
	kopecksToRubles,
	resolveValidIanaTimeZone,
	rublesToKopecks,
	todayDateKeyInTimeZone,
	wallClockToUtcInTimeZone,
} from "@dental/shared";
import { and, desc, eq, gte, inArray, lte, sql, type AnyColumn, type SQL } from "drizzle-orm";
import { requireSafeKopecksNumber } from "../../core/safeJson.js";
import { withTenantReadCtx, type TenantDb } from "../../db/rls.js";
import {
	isNotVoidedOrCancelledInvoicePaymentSql,
	paymentSignedExactFlowKopecksSql,
	paymentSignedLegacyFlowRubSql,
} from "../../db/paymentRefundSql.js";
import {
	appointments,
	chairs,
	doctorCommissions,
	doctorPayrollStatements,
	inventoryTransactions,
	labOrders,
	payments,
	treatmentItems,
	users,
	visits,
} from "../../db/schema.js";
import { createApiLogger, safeLogError } from "../../observability/logger.js";
import { fetchDoctorPayrollDatasetBatch } from "../payrollModules/payrollDatasetBatchQuery.js";
import { resolveDoctorPayrollSettings } from "../payrollModules/payrollTypesAndQueries.js";
import { parseStrictBigIntKopecks } from "./executiveDoctorsQuery.js";
import { clinicTimeZone } from "../../services/reports/managerReports/timezone.js";
import {
	isNotSandboxAppointmentSql,
	isNotSandboxInventoryTransactionSql,
	isNotSandboxLabOrderSql,
	isNotSandboxPaymentSql,
	isNotSandboxTreatmentItemSql,
} from "../../services/finance/trainingSandboxIsolation.js";

const logger = createApiLogger("doctorProfitabilityCalculator");

export const DOCTOR_COMMISSIONS_QUERY_LIMIT = 2000;

export interface DoctorProfitabilityItem {
	doctorId: string | null;
	name: string;
	revenue: number;
	revenueKopecks?: number | undefined;
	appointmentsCount: number;
	avgTicketRub: number;
	avgTicketKopecks?: number | undefined;
	workedHours: number;
	hourlyRevenueRub: number;
	hourlyRevenueKopecks?: number | undefined;
	margin: number | null;
	completionRate: number | null;
	servicesCount: number;
	catalogServicesCount?: number | undefined;
	labOrdersCount: number;
	labOrdersCostRub: number;
	labOrdersCostKopecks?: number | undefined;
	materialsCostRub?: number | undefined;
	materialsCostKopecks?: number | undefined;
	doctorPayrollRub: number;
	doctorPayrollKopecks?: number | undefined;
	commissionRateConfigured?: boolean | undefined;
	clinicMarginRub: number | null;
	clinicMarginKopecks?: number | null | undefined;
}

function withDateFilter(
	orgId: string,
	orgCol: AnyColumn,
	dateCol?: AnyColumn,
	startDate?: Date,
	endDate?: Date,
): SQL {
	const conditions: SQL[] = [eq(orgCol, orgId)];
	if (startDate && dateCol) conditions.push(gte(dateCol, startDate));
	if (endDate && dateCol) conditions.push(lte(dateCol, endDate));
	return and(...conditions) ?? eq(orgCol, orgId);
}

/**
 * 2. Doctor Profitability — payments and appointments grouped by doctorUserId
 */
export async function calculateDoctorProfitability(
	orgId: string,
	startDate?: Date,
	executor?: TenantDb,
	endDate?: Date,
	branchId?: string | undefined,
): Promise<DoctorProfitabilityItem[]> {
	const runQuery = async (tx: TenantDb): Promise<DoctorProfitabilityItem[]> => {
		const tz = resolveValidIanaTimeZone(await clinicTimeZone(orgId, tx));
		const startMonthKey = startDate ? formatDateKeyInTimeZone(startDate, tz).slice(0, 7) : undefined;
		const endMonthKey = endDate ? formatDateKeyInTimeZone(endDate, tz).slice(0, 7) : undefined;
		const branchChairIds = branchId
			? (
					await tx
						.select({ id: chairs.id })
						.from(chairs)
						.where(and(eq(chairs.organizationId, orgId), eq(chairs.clinicId, branchId)))
				).map((c) => c.id)
			: null;
		const branchApptFilter =
			branchId && branchChairIds
				? branchChairIds.length > 0
					? inArray(appointments.chairId, branchChairIds)
					: sql`false`
				: sql`true`;
		const branchPaymentFilter = branchId ? eq(payments.clinicId, branchId) : sql`true`;
		const docProfRes = await tx
			.select({
				doctorId: appointments.doctorUserId,
				exactRevenueKopecks: sql<number>`coalesce(sum(${paymentSignedExactFlowKopecksSql()}), 0)::bigint`,
				legacyRevenueRub: sql<number>`coalesce(sum(${paymentSignedLegacyFlowRubSql()}), 0)`,
			})
			.from(payments)
			.leftJoin(
				visits,
				and(
					sql`coalesce(${payments.visitId}, (select pi.visit_id from patient_invoices pi where pi.id = coalesce(${payments.invoiceId}, ${payments.documentId}) and pi.organization_id = ${orgId} limit 1)) = ${visits.id}`,
					eq(visits.organizationId, orgId),
				),
			)
			.leftJoin(
				appointments,
				and(
					eq(visits.appointmentId, appointments.id),
					eq(appointments.organizationId, orgId),
				),
			)
			.where(
				and(
					eq(payments.organizationId, orgId),
					startDate ? gte(sql`coalesce(${payments.paidAt}, ${payments.createdAt})`, startDate) : sql`true`,
					endDate ? lte(sql`coalesce(${payments.paidAt}, ${payments.createdAt})`, endDate) : sql`true`,
					inArray(payments.status, ["paid", "refunded"]),
					isNotSandboxPaymentSql(),
					isNotVoidedOrCancelledInvoicePaymentSql(orgId),
					branchPaymentFilter,
				),
			)
			.groupBy(appointments.doctorUserId);

		const docRevenueKopecksMap = new Map<string, number>();
		for (const row of docProfRes) {
			const exactKop =
				row.exactRevenueKopecks == null
					? 0n
					: parseStrictBigIntKopecks(row.exactRevenueKopecks, "doctorProfitability.exactRevenueKopecks");
			const legacyKop = BigInt(rublesToKopecks(Number(row.legacyRevenueRub || 0)));
			const revKop = requireSafeKopecksNumber(exactKop + legacyKop, "doctorProfitability.revenueKopecks");
			docRevenueKopecksMap.set(row.doctorId ?? "unassigned", revKop);
		}

		const docApptRes = await tx
			.select({
				doctorId: appointments.doctorUserId,
				totalAppointments: sql<number>`count(*)::int`,
				completedAppointments: sql<number>`coalesce(sum(case when ${appointments.status} in ('completed', 'arrived', 'in_treatment') then 1 else 0 end), 0)::int`,
				totalMinutes: sql<number>`coalesce(sum(case when ${appointments.status} not in ('cancelled', 'no_show') then extract(epoch from (${appointments.endsAt} - ${appointments.startsAt})) / 60 else 0 end), 0)::int`,
			})
			.from(appointments)
			.where(and(withDateFilter(orgId, appointments.organizationId, appointments.startsAt, startDate, endDate), isNotSandboxAppointmentSql(), branchApptFilter))
			.groupBy(appointments.doctorUserId);

		const docApptMap = new Map(
			docApptRes.map((d) => [d.doctorId ?? "unassigned", d]),
		);

		const allDocs = await tx
			.select({ id: users.id, fullName: users.fullName, specialties: users.specialties, uiPreferences: users.uiPreferences })
			.from(users)
			.where(eq(users.organizationId, orgId));
		const docMap = new Map(allDocs.map((d) => [d.id, d.fullName]));
		const docPayrollSettingsMap = new Map(
			allDocs.map((d) => [d.id, resolveDoctorPayrollSettings(d.uiPreferences)]),
		);
		const docSpecialtyMap = new Map(
			allDocs.map((d) => {
				const spec = Array.isArray(d.specialties) && d.specialties[0]
					? String(d.specialties[0]).trim()
					: "";
				return [d.id, spec];
			}),
		);

		// 2b. Выработка врачей по каталогу услуг и сданным нарядам ЗТЛ
		const docServicesRes = await tx
			.select({
				doctorId: sql<string | null>`coalesce(${treatmentItems.plannedDoctorUserId}, ${appointments.doctorUserId})`,
				servicesCount: sql<number>`count(*)::int`,
			})
			.from(treatmentItems)
			.innerJoin(visits, and(eq(treatmentItems.visitId, visits.id), eq(visits.organizationId, orgId)))
			.leftJoin(appointments, and(eq(visits.appointmentId, appointments.id), eq(appointments.organizationId, orgId)))
			.where(and(withDateFilter(orgId, treatmentItems.organizationId, visits.createdAt, startDate, endDate), isNotSandboxTreatmentItemSql()))
			.groupBy(sql`coalesce(${treatmentItems.plannedDoctorUserId}, ${appointments.doctorUserId})`);
		const docServicesMap = new Map(
			docServicesRes.map((s) => [s.doctorId ?? "unassigned", Number(s.servicesCount || 0)]),
		);

		const docLabRes = await tx
			.select({
				doctorId: labOrders.doctorId,
				labOrdersCount: sql<number>`count(*)::int`,
				labOrdersCostKopecks: sql<number>`coalesce(sum(coalesce(${labOrders.labCostKopecks}, 0)), 0)::bigint`,
			})
			.from(labOrders)
			.where(
				and(
					withDateFilter(orgId, labOrders.organizationId, labOrders.createdAt, startDate, endDate),
					inArray(labOrders.status, ["completed", "received", "ready", "ready_in_clinic", "fitted", "installed"]),
					eq(labOrders.isWarranty, false),
					isNotSandboxLabOrderSql(),
				),
			)
			.groupBy(labOrders.doctorId);
		const docLabMap = new Map(
			docLabRes.map((l) => [l.doctorId ?? "unassigned", Number(l.labOrdersCount || 0)]),
		);
		const docLabCostKopecksMap = new Map(
			docLabRes.map((l) => [
				l.doctorId ?? "unassigned",
				l.labOrdersCostKopecks == null
					? 0
					: requireSafeKopecksNumber(
							parseStrictBigIntKopecks(l.labOrdersCostKopecks, "doctorProfitability.labOrdersCostKopecks"),
							"doctorProfitability.labOrdersCostKopecks",
						),
			]),
		);

		// 2c. Зарплатные ведомости
		const docPayrollRes = await tx
			.select({
				doctorId: doctorPayrollStatements.doctorId,
				payrollKopecks: sql<number>`coalesce(sum(${doctorPayrollStatements.calculatedPieceworkKopecks}), 0)`,
				labCostKopecks: sql<number>`coalesce(sum(${doctorPayrollStatements.labCostKopecks}), 0)`,
				finalPayoutKopecks: sql<number>`coalesce(sum(${doctorPayrollStatements.netPayoutKopecks}), 0)`,
				isFinalized: doctorPayrollStatements.isFinalized,
			})
			.from(doctorPayrollStatements)
			.where(
				and(
					eq(doctorPayrollStatements.organizationId, orgId),
					startMonthKey ? gte(doctorPayrollStatements.period, startMonthKey) : sql`true`,
					endMonthKey ? lte(doctorPayrollStatements.period, endMonthKey) : sql`true`,
				),
			)
			.groupBy(doctorPayrollStatements.doctorId, doctorPayrollStatements.isFinalized);

		const finalizedPayrollKopMap = new Map<string, number>();
		const draftPayrollKopMap = new Map<string, number>();
		const finalizedPayrollKopBigMap = new Map<string, bigint>();
		const draftPayrollKopBigMap = new Map<string, bigint>();

		for (const p of docPayrollRes) {
			const kop =
				p.payrollKopecks == null
					? 0n
					: parseStrictBigIntKopecks(p.payrollKopecks, "doctorProfitability.payrollKopecks");
			if (p.isFinalized) {
				finalizedPayrollKopBigMap.set(p.doctorId, (finalizedPayrollKopBigMap.get(p.doctorId) ?? 0n) + kop);
			} else {
				draftPayrollKopBigMap.set(p.doctorId, (draftPayrollKopBigMap.get(p.doctorId) ?? 0n) + kop);
			}
		}
		for (const [docId, kopBig] of finalizedPayrollKopBigMap) {
			finalizedPayrollKopMap.set(
				docId,
				requireSafeKopecksNumber(kopBig, "doctorProfitability.finalizedPayrollKopecks"),
			);
		}
		for (const [docId, kopBig] of draftPayrollKopBigMap) {
			draftPayrollKopMap.set(
				docId,
				requireSafeKopecksNumber(kopBig, "doctorProfitability.draftPayrollKopecks"),
			);
		}

		// Читаем индивидуальные ставки врачей из doctorCommissions для точного оперативного расчета
		const commRows = await tx
			.select({
				userId: doctorCommissions.userId,
				doctorId: doctorCommissions.doctorId,
				commissionPct: doctorCommissions.commissionPct,
				commissionPercent: doctorCommissions.commissionPercent,
			})
			.from(doctorCommissions)
			.where(
				and(
					eq(doctorCommissions.organizationId, orgId),
					eq(doctorCommissions.isActive, true),
					...(endDate ? [lte(doctorCommissions.effectiveFrom, endDate)] : []),
				),
			)
			.orderBy(desc(doctorCommissions.effectiveFrom), desc(doctorCommissions.createdAt), desc(doctorCommissions.id))
			.limit(DOCTOR_COMMISSIONS_QUERY_LIMIT);
		if (commRows.length === DOCTOR_COMMISSIONS_QUERY_LIMIT) {
			logger.warn(
				{ organizationId: orgId, limit: DOCTOR_COMMISSIONS_QUERY_LIMIT },
				"doctorCommissions hit safety limit in doctorProfitabilityCalculator",
			);
		}

		const commMap = new Map<string, number>();
		for (const c of commRows) {
			const docKey = c.userId || c.doctorId;
			if (!docKey || commMap.has(docKey)) continue;
			const rawRate = c.commissionPercent?.trim() || c.commissionPct?.trim();
			if (!rawRate) continue;
			const rate = Number(rawRate);
			if (!Number.isFinite(rate) || rate < 0) continue;
			commMap.set(docKey, rate);
		}

		// 2d. Себестоимость списанных материалов по врачам
		const docMaterialsRes = await tx
			.select({
				doctorId: appointments.doctorUserId,
				exactMaterialsCostKopecks: sql<number>`coalesce(sum(case when ${inventoryTransactions.unitCostKopecks} > 0 then (case when ${inventoryTransactions.transactionType} = 'storno' then -1 else 1 end) * abs(coalesce(${inventoryTransactions.qty}, ${inventoryTransactions.quantityChanged}, 0)) * ${inventoryTransactions.unitCostKopecks} else 0 end), 0)::bigint`,
				legacyMaterialsCostRub: sql<number>`0`,
			})
			.from(inventoryTransactions)
			.innerJoin(visits, and(eq(inventoryTransactions.visitId, visits.id), eq(visits.organizationId, orgId)))
			.leftJoin(appointments, and(eq(visits.appointmentId, appointments.id), eq(appointments.organizationId, orgId)))
			.where(
				and(
					eq(inventoryTransactions.organizationId, orgId),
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
					startDate ? gte(inventoryTransactions.createdAt, startDate) : sql`true`,
					endDate ? lte(inventoryTransactions.createdAt, endDate) : sql`true`,
				),
			)
			.groupBy(appointments.doctorUserId);
		const docMaterialsKopecksMap = new Map(
			docMaterialsRes.map((m) => {
				const exactKop =
					m.exactMaterialsCostKopecks == null
						? 0n
						: parseStrictBigIntKopecks(
								m.exactMaterialsCostKopecks,
								"doctorProfitability.exactMaterialsCostKopecks",
							);
				const legacyKop = BigInt(rublesToKopecks(Number(m.legacyMaterialsCostRub || 0)));
				return [
					m.doctorId ?? "unassigned",
					requireSafeKopecksNumber(exactKop + legacyKop, "doctorProfitability.materialsCostKopecks"),
				];
			}),
		);

		const allDoctorIds = Array.from(
			new Set([
				...docProfRes.map((r) => r.doctorId),
				...docApptRes.map((r) => r.doctorId),
				...docServicesRes.map((r) => r.doctorId),
				...docLabRes.map((r) => r.doctorId),
				...docPayrollRes.map((r) => r.doctorId),
				...docMaterialsRes.map((r) => r.doctorId),
			]),
		);

		// 2e. Оперативный расчет зарплаты врача за текущий период (строго в рамках открытой транзакции tx)
		const missingDocIds = allDoctorIds.filter(
			(id): id is string => Boolean(id && !finalizedPayrollKopMap.has(id) && !draftPayrollKopMap.has(id)),
		);

		const operativePayrollKopMap = new Map<string, number>();
		if (missingDocIds.length > 0) {
			const toDate = endDate ?? new Date();
			const anchorKey = todayDateKeyInTimeZone(tz, toDate);
			const monthStartKey = `${anchorKey.slice(0, 7)}-01`;
			const fromDate =
				startDate ??
				wallClockToUtcInTimeZone(monthStartKey, 0, 0, tz) ??
				new Date(`${monthStartKey}T00:00:00.000Z`);
			const fromStr = formatDateKeyInTimeZone(fromDate, tz);
			const toStr = formatDateKeyInTimeZone(toDate, tz);

			const batch = await fetchDoctorPayrollDatasetBatch({
				orgId,
				doctorIds: missingDocIds,
				fromStr,
				toStr,
				fromDate,
				toDate,
				tx,
			});

			for (const docId of missingDocIds) {
				try {
					const dataset = batch.byDoctor.get(docId) ?? {
						shiftsCount: 0,
						orders: [],
						completedServices: [],
						refundDeductions: [],
						unallocatedLabKop: 0,
						priorDebtCarryOverKop: 0,
						pendingClawbackKop: 0,
						cumulativeYtdGrossKop: 0,
					};

					const commissionRate = commMap.get(docId) ?? 0;
					if (!commMap.has(docId)) {
						logger.warn(
							{ organizationId: orgId, doctorId: docId },
							"Doctor commission rate is not configured; operative payroll kept at 0%",
						);
					}
					const docName = docMap.get(docId)?.trim() || "";
					const specialtyId = docSpecialtyMap.get(docId) ?? "";

					const payrollSettings = docPayrollSettingsMap.get(docId) ?? {
						payoutModel: "percentage" as const,
						taxRegime: "employee" as const,
						defaultShiftRateKop: 0,
						minGuaranteeMonthlyKop: 0,
					};
					const isChairRental = payrollSettings.payoutModel === "chair_rental";
					const payrollResult = calculateDoctorPeriodPayroll({
						doctorId: docId,
						doctorName: docName,
						specialtyId,
						periodStartIso: fromStr,
						periodEndIso: toStr,
						services: dataset.completedServices,
						customBasePercentage: commissionRate,
						payoutModel: payrollSettings.payoutModel,
						chairRentalKop: isChairRental ? dataset.shiftsCount * payrollSettings.defaultShiftRateKop : 0,
						advancePayoutKop: 0,
						...(dataset.refundDeductions !== undefined ? { refundDeductions: dataset.refundDeductions } : {}),
						...(dataset.unallocatedLabKop !== undefined ? { unallocatedLabKop: dataset.unallocatedLabKop } : {}),
						...(dataset.priorDebtCarryOverKop !== undefined ? { priorDebtCarryOverKop: dataset.priorDebtCarryOverKop } : {}),
					});

					const payoutKop = payrollResult.grossPayoutBeforeTaxKop;
					operativePayrollKopMap.set(docId, payoutKop);
				} catch (err: unknown) {
					logger.error(
						{
							err: safeLogError(err),
							organizationId: orgId,
							doctorId: docId,
						},
						"Operative doctor payroll calculation failed in doctorProfitabilityCalculator",
					);
					throw err;
				}
			}
		}

		return allDoctorIds
			.map((docId) => {
				const appt = docApptMap.get(docId ?? "unassigned");
				const revenueKopecks = docRevenueKopecksMap.get(docId ?? "unassigned") || 0;
				const revenue = kopecksToRubles(revenueKopecks);
				const appointmentsCount = Number(appt?.totalAppointments || 0);
				const completedCount = Number(appt?.completedAppointments || 0);
				const workedMinutes = Number(appt?.totalMinutes || 0);
				const workedHours = Math.round((workedMinutes / 60) * 10) / 10;
				const avgTicketKopecks =
					completedCount > 0
						? Math.round(revenueKopecks / completedCount)
						: appointmentsCount > 0
							? Math.round(revenueKopecks / appointmentsCount)
							: 0;
				const avgTicketRub = kopecksToRubles(avgTicketKopecks);
				const hourlyRevenueKopecks =
					workedMinutes > 0
						? Math.round(revenueKopecks / (workedMinutes / 60))
						: 0;
				const hourlyRevenueRub = kopecksToRubles(hourlyRevenueKopecks);
				const completionRate =
					appointmentsCount > 0
						? Math.round((completedCount / appointmentsCount) * 100)
						: null;
				const servicesCount = docServicesMap.get(docId ?? "unassigned") || 0;
				const labOrdersCount = docLabMap.get(docId ?? "unassigned") || 0;
				const labOrdersCostKopecks = docLabCostKopecksMap.get(docId ?? "unassigned") || 0;
				const labOrdersCostRub = kopecksToRubles(labOrdersCostKopecks);
				const materialsCostKopecks = docMaterialsKopecksMap.get(docId ?? "unassigned") || 0;
				const materialsCostRub = kopecksToRubles(materialsCostKopecks);
				const hasFinalizedOrDraftPayroll = docId
					? finalizedPayrollKopMap.has(docId) || draftPayrollKopMap.has(docId)
					: false;
				const isRateConfigured = docId ? commMap.has(docId) : undefined;
				const marginIndeterminate = Boolean(
					docId && !hasFinalizedOrDraftPayroll && !commMap.has(docId),
				);
				const doctorPayrollKopecks = docId
					? (finalizedPayrollKopMap.get(docId) ??
						draftPayrollKopMap.get(docId) ??
						operativePayrollKopMap.get(docId) ??
						0)
					: 0;
				const doctorPayrollRub = kopecksToRubles(doctorPayrollKopecks);
				const clinicMarginKopecks = marginIndeterminate
					? null
					: requireSafeKopecksNumber(
							BigInt(revenueKopecks) -
								BigInt(labOrdersCostKopecks) -
								BigInt(doctorPayrollKopecks) -
								BigInt(materialsCostKopecks),
							"doctorProfitability.clinicMarginKopecks",
						);
				const clinicMarginRub =
					clinicMarginKopecks === null ? null : kopecksToRubles(clinicMarginKopecks);
				const margin =
					clinicMarginKopecks !== null && revenueKopecks > 0
						? calculateKopecksSharePercent(clinicMarginKopecks, revenueKopecks, 0)
						: null;

		// 6. Позиция без назначенного врача помечается явно («Без указанного врача», а не псевдо-врач «Общая касса»).
				return {
					doctorId: docId ?? null,
					name: docId
						? (docMap.get(docId) ?? "")
						: "Без указанного врача",
					revenue,
					revenueKopecks,
					appointmentsCount,
					avgTicketRub,
					avgTicketKopecks,
					workedHours,
					hourlyRevenueRub,
					hourlyRevenueKopecks,
					margin,
					completionRate,
					servicesCount,
					catalogServicesCount: servicesCount,
					labOrdersCount,
					labOrdersCostRub,
					labOrdersCostKopecks,
					materialsCostRub,
					materialsCostKopecks,
					doctorPayrollRub,
					doctorPayrollKopecks,
					...(docId ? { commissionRateConfigured: isRateConfigured } : {}),
					clinicMarginRub,
					clinicMarginKopecks,
				};
			})
			.filter(
				(x) =>
					x.revenue !== 0 ||
					(x.appointmentsCount ?? 0) > 0 ||
					(x.servicesCount ?? 0) > 0 ||
					(x.catalogServicesCount ?? 0) > 0 ||
					(x.labOrdersCount ?? 0) > 0 ||
					(x.labOrdersCostKopecks ?? 0) > 0 ||
					(x.materialsCostKopecks ?? 0) > 0 ||
					(x.doctorPayrollRub ?? 0) !== 0,
			)
			.sort((a, b) => b.revenue - a.revenue);
	};

	if (executor) {
		return runQuery(executor);
	}
	return withTenantReadCtx(orgId, runQuery);
}
