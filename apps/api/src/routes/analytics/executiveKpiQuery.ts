import {
	type ExecutiveFunnelStage,
	type ExecutiveFunnelStageItem,
	type ExecutiveKpisSummary,
	calculateExecutiveFunnel,
	calculateExecutiveKpisSummary,
	calculateKopecksSharePercent,
	calculateMarginPercentFromKopecks,
	formatDateKeyInTimeZone,
	kopecksToRubles,
	rublesToKopecks,
} from "@dental/shared";
import { notStornoedExpenseCondition } from "../expenses.js";
import {
	INVENTORY_CONSUMPTION_TX_TYPES,
	INVENTORY_REVERSAL_TX_TYPES,
} from "../../services/inventory/inventoryConsumptionSql.js";
import {
	clinicTimeZone,
	expenseDateInClinicTzSql,
} from "../../services/reports/managerReports/timezone.js";
import { and, eq, gte, inArray, lt, lte, ne, sql } from "drizzle-orm";
import { requireSafeKopecksNumber } from "../../core/safeJson.js";
import { withTenantReadCtx, type TenantDb } from "../../db/rls.js";
import {
	isIncomePaymentRowSql,
	isNotVoidedOrCancelledInvoicePaymentSql,
	paymentAbsKopecksSql,
	paymentFlowSignSql,
	paymentSignedFlowKopecksSql,
} from "../../db/paymentRefundSql.js";
import {
	appointments,
	cashOperations,
	chairs,
	crmLeads,
	doctorPayrollStatements,
	inventoryTransactions,
	labOrders,
	organizations,
	patients,
	payments,
	radiologyAiFindings,
	radiologyAiReports,
	treatmentPlans,
} from "../../db/schema.js";
import { parseStrictBigIntKopecks } from "./executiveDoctorsQuery.js";
import {
	CASH_EXPENSE_REASON_CODES,
	type CashExpenseReasonCode,
	type ClinicWorkingHoursSpec,
	type ExecutivePeriodRange,
	calculateWorkingMinutesInPeriod,
	isExecutivePeriod,
	resolveClinicScheduleWorkHours,
	resolveExecutiveDateRange,
	resolveExecutiveRevenuePlanKopecks,
} from "./executiveKpiDateUtils.js";
import {
	isNotSandboxAppointmentSql,
	isNotSandboxCashOperationSql,
	isNotSandboxInventoryTransactionSql,
	isNotSandboxLabOrderSql,
	isNotSandboxPatientSql,
	isNotSandboxPaymentSql,
	isNotSandboxTreatmentPlanSql,
} from "../../services/finance/trainingSandboxIsolation.js";

export {
	CASH_EXPENSE_REASON_CODES,
	type CashExpenseReasonCode,
	type ClinicWorkingHoursSpec,
	type ExecutivePeriodRange,
	calculateWorkingMinutesInPeriod,
	isExecutivePeriod,
	resolveClinicScheduleWorkHours,
	resolveExecutiveDateRange,
	resolveExecutiveRevenuePlanKopecks,
};

export type ExecutiveKpisQuerySummary = Omit<
	ExecutiveKpisSummary,
	| "totalRevenuePlanKopecks"
	| "totalRevenuePlanRub"
	| "totalRevenuePlanFormatted"
	| "overallPlanFulfillmentPercent"
> & {
	readonly totalRevenuePlanKopecks: number | null;
	readonly totalRevenuePlanRub: number | null;
	readonly totalRevenuePlanFormatted: string | null;
	readonly overallPlanFulfillmentPercent: number | null;
};

export interface ExecutiveKpiQueryResult {
	readonly kpis: ExecutiveKpisQuerySummary;
	readonly funnelStages: ExecutiveFunnelStageItem[];
	readonly totalRevenueKopecks: number;
	readonly totalAppointments: number;
	readonly plansPresentedCount: number;
}

export async function queryExecutiveKpiAndFunnel(
	orgId: string,
	range: ExecutivePeriodRange,
	activeDoctorsCount: number,
	executor?: TenantDb,
): Promise<ExecutiveKpiQueryResult> {
	const runQuery = async (tx: TenantDb): Promise<ExecutiveKpiQueryResult> => {
		const { execPeriod, startDate, daysCount } = range;

		// 1. Потери расписания, явки и загрузка кресел
		const [apptSummary] = await tx
			.select({
				totalAppointments: sql<number>`count(*)::int`,
				attendedCount: sql<number>`coalesce(sum(case when ${appointments.status} in ('completed', 'arrived', 'in_treatment') then 1 else 0 end), 0)::int`,
				completedCount: sql<number>`coalesce(sum(case when ${appointments.status} = 'completed' then 1 else 0 end), 0)::int`,
				cancelledCount: sql<number>`coalesce(sum(case when ${appointments.status} = 'cancelled' then 1 else 0 end), 0)::int`,
				noShowCount: sql<number>`coalesce(sum(case when ${appointments.status} = 'no_show' then 1 else 0 end), 0)::int`,
				occupiedMinutes: sql<number>`coalesce(sum(case when ${appointments.status} not in ('cancelled', 'no_show') then extract(epoch from (${appointments.endsAt} - ${appointments.startsAt})) / 60 else 0 end), 0)::int`,
			})
			.from(appointments)
			.where(
				and(
					eq(appointments.organizationId, orgId),
					gte(appointments.startsAt, startDate),
					lte(appointments.startsAt, range.endDate),
					isNotSandboxAppointmentSql(),
				),
			);

		const [chairCountRow] = await tx
			.select({ count: sql<number>`count(*)::int` })
			.from(chairs)
			.where(and(eq(chairs.organizationId, orgId), eq(chairs.isActive, true)));

		const [orgRow] = await tx
			.select()
			.from(organizations)
			.where(eq(organizations.id, orgId));
		const clinicScheduleSpec = resolveClinicScheduleWorkHours(orgRow?.clinicSchedule);

		const tz = await clinicTimeZone(orgId, tx);
		const totalChairs = Math.max(0, Number(chairCountRow?.count ?? 0));
		// [ANL-04] Честный расчет доступных минут кресел по реальному графику и поясу клиники (0 кресел -> 0 мин)
		const { availableMinutesPerChair } = calculateWorkingMinutesInPeriod(startDate, range.endDate, clinicScheduleSpec, tz);
		const totalAvailableMinutes = totalChairs * availableMinutesPerChair;

		// 2. Лиды и входящие обращения
		const [leadsRow] = await tx
			.select({ count: sql<number>`count(*)::int` })
			.from(crmLeads)
			.where(
				and(
					eq(crmLeads.organizationId, orgId),
					gte(crmLeads.createdAt, startDate),
					lte(crmLeads.createdAt, range.endDate),
				),
			);

		const [newPatientsRow] = await tx
			.select({ count: sql<number>`count(*)::int` })
			.from(patients)
			.where(
				and(
					eq(patients.organizationId, orgId),
					gte(patients.createdAt, startDate),
					lte(patients.createdAt, range.endDate),
					isNotSandboxPatientSql(),
				),
			);

		const totalLeads = Number(leadsRow?.count || 0) + Number(newPatientsRow?.count || 0);

		// 3. Честный подсчет диагностических ИИ-осмотров снимков (aiRadiologyFindings / aiDiagnosticReports)
		const [aiReportsRow] = await tx
			.select({ count: sql<number>`count(*)::int` })
			.from(radiologyAiReports)
			.where(
				and(
					eq(radiologyAiReports.organizationId, orgId),
					gte(radiologyAiReports.createdAt, startDate),
					lte(radiologyAiReports.createdAt, range.endDate),
				),
			);

		const [aiFindingsRow] = await tx
			.select({ count: sql<number>`count(distinct ${radiologyAiFindings.id})::int` })
			.from(radiologyAiFindings)
			.where(
				and(
					eq(radiologyAiFindings.organizationId, orgId),
					gte(radiologyAiFindings.createdAt, startDate),
					lte(radiologyAiFindings.createdAt, range.endDate),
				),
			);

		const aiExaminedCount = Math.max(
			Number(aiReportsRow?.count || 0),
			Number(aiFindingsRow?.count || 0),
		);

		// 4. Планы лечения и санация
		const planPriceKopecksExpr = sql`coalesce(${treatmentPlans.totalPriceKopecks}, 0)::bigint`;
		const planStats = await tx
			.select({
				status: treatmentPlans.status,
				count: sql<number>`count(*)::int`,
				totalPriceKopecks: sql<number>`coalesce(sum(${planPriceKopecksExpr}), 0)::bigint`,
			})
			.from(treatmentPlans)
			.where(
				and(
					eq(treatmentPlans.organizationId, orgId),
					gte(treatmentPlans.createdAt, startDate),
					lte(treatmentPlans.createdAt, range.endDate),
					isNotSandboxTreatmentPlanSql(),
				),
			)
			.groupBy(treatmentPlans.status);

		const parseOptionalKopBig = (raw: unknown, field: string): bigint =>
			raw == null ? 0n : parseStrictBigIntKopecks(raw, field);
		const parseOptionalSafeKop = (raw: unknown, field: string): number =>
			requireSafeKopecksNumber(parseOptionalKopBig(raw, field), field);

		let plansPresentedCount = 0;
		let plansPresentedVolumeKopBig = 0n;
		let plansApprovedCount = 0;
		let plansApprovedVolumeKopBig = 0n;
		let sanitationCompletedCount = 0;

		for (const row of planStats) {
			const count = Number(row.count || 0);
			const volKopBig = parseOptionalKopBig(row.totalPriceKopecks, "executiveKpi.planTotalPriceKopecks");
			plansPresentedCount += count;
			plansPresentedVolumeKopBig += volKopBig;

			if (row.status === "Approved" || row.status === "Active" || row.status === "Completed") {
				plansApprovedCount += count;
				plansApprovedVolumeKopBig += volKopBig;
			}
			if (row.status === "Completed") {
				sanitationCompletedCount += count;
			}
		}
		const plansPresentedVolumeKopecks = requireSafeKopecksNumber(
			plansPresentedVolumeKopBig,
			"executiveKpi.plansPresentedVolumeKopecks",
		);
		const plansApprovedVolumeKopecks = requireSafeKopecksNumber(
			plansApprovedVolumeKopBig,
			"executiveKpi.plansApprovedVolumeKopecks",
		);

		// 5. Выручка и платежи (честный приход paid минус возвраты refunded строго по времени проведения платежа, исключая аннулированные счета)
		// (Мандат 8bm: прямое суммирование копеек без float-дрейфа)
		const absPaymentKopExpr = paymentAbsKopecksSql();
		const incomePaymentPred = isIncomePaymentRowSql();
		const signExpr = paymentFlowSignSql();
		const signedFlowKopExpr = paymentSignedFlowKopecksSql();
		const [paymentsSummary] = await tx
			.select({
				paidRevenueKopecks: sql<number>`coalesce(sum(case when ${signExpr} > 0 then ${absPaymentKopExpr} else 0 end), 0)::bigint`,
				refundedRevenueKopecks: sql<number>`coalesce(sum(case when ${signExpr} < 0 then ${absPaymentKopExpr} else 0 end), 0)::bigint`,
				payingPatientsCount: sql<number>`count(distinct case when ${incomePaymentPred} then ${payments.patientId} end)::int`,
			})
			.from(payments)
			.where(
				and(
					eq(payments.organizationId, orgId),
					gte(sql`coalesce(${payments.paidAt}, ${payments.createdAt})`, startDate),
					lte(sql`coalesce(${payments.paidAt}, ${payments.createdAt})`, range.endDate),
					inArray(payments.status, ["paid", "refunded"]),
					isNotSandboxPaymentSql(),
					isNotVoidedOrCancelledInvoicePaymentSql(orgId),
				),
			);

		const paidKopBig = parseOptionalKopBig(paymentsSummary?.paidRevenueKopecks, "executiveKpi.paidRevenueKopecks");
		const refundedKopBig = parseOptionalKopBig(paymentsSummary?.refundedRevenueKopecks, "executiveKpi.refundedRevenueKopecks");
		const totalRevenueKopecks = requireSafeKopecksNumber(
			paidKopBig - refundedKopBig,
			"executiveKpi.totalRevenueKopecks",
		);
		const payingPatients = Number(paymentsSummary?.payingPatientsCount || 0);

		// 5b. Честное распределение по способам оплат (Касса наличные / Карты и ДМС / СБП QR / Депозиты)
		const methodText = sql`${payments.method}::text`;
		const splitCashKopExpr = sql`abs(coalesce((${payments.fiscalReceipt}->>'cashKopecks')::bigint, 0))`;
		const splitSbpKopExpr = sql`abs(coalesce((${payments.fiscalReceipt}->>'sbpKopecks')::bigint, 0))`;
		const splitAdvanceKopExpr = sql`abs(coalesce(coalesce((${payments.fiscalReceipt}->>'advanceOffsetKopecks')::bigint, (${payments.fiscalReceipt}->>'depositKopecks')::bigint), 0))`;
		const splitDmsKopExpr = sql`abs(coalesce((${payments.fiscalReceipt}->>'dmsKopecks')::bigint, 0))`;
		const splitCardKopExpr = sql`coalesce(abs(coalesce((${payments.fiscalReceipt}->>'cardKopecks')::bigint, (${payments.fiscalReceipt}->>'electronicKopecks')::bigint)), greatest(0, ${absPaymentKopExpr} - ${splitCashKopExpr} - ${splitSbpKopExpr} - ${splitAdvanceKopExpr} - ${splitDmsKopExpr}), 0)`;
		const [paymentMethodsRow] = await tx
			.select({
				cashKopecks: sql<number>`coalesce(sum(${signExpr} * (case when ${methodText} = 'cash' then ${absPaymentKopExpr} when ${methodText} = 'split' then ${splitCashKopExpr} else 0 end)), 0)::bigint`,
				cardDmsKopecks: sql<number>`coalesce(sum(${signExpr} * (case when ${methodText} in ('card', 'insurance', 'bank_transfer') then ${absPaymentKopExpr} when ${methodText} = 'split' then ${splitCardKopExpr} + ${splitDmsKopExpr} else 0 end)), 0)::bigint`,
				sbpKopecks: sql<number>`coalesce(sum(${signExpr} * (case when ${methodText} in ('sbp', 'online') then ${absPaymentKopExpr} when ${methodText} = 'split' then ${splitSbpKopExpr} else 0 end)), 0)::bigint`,
				depositKopecks: sql<number>`coalesce(sum(${signExpr} * (case when ${methodText} in ('deposit', 'family_wallet', 'advance', 'other', 'certificate') then ${absPaymentKopExpr} when ${methodText} = 'split' then ${splitAdvanceKopExpr} else 0 end)), 0)::bigint`,
			})
			.from(payments)
			.where(
				and(
					eq(payments.organizationId, orgId),
					gte(sql`coalesce(${payments.paidAt}, ${payments.createdAt})`, startDate),
					lte(sql`coalesce(${payments.paidAt}, ${payments.createdAt})`, range.endDate),
					inArray(payments.status, ["paid", "refunded"]),
					isNotSandboxPaymentSql(),
					isNotVoidedOrCancelledInvoicePaymentSql(orgId),
				),
			);

		// Preserve signed net tender balances on refund-heavy periods so paymentBreakdown matches totalRevenueKopecks.
		const cashKopBig = parseOptionalKopBig(paymentMethodsRow?.cashKopecks, "executiveKpi.cashKopecks");
		const cardDmsKopBig = parseOptionalKopBig(paymentMethodsRow?.cardDmsKopecks, "executiveKpi.cardDmsKopecks");
		const sbpKopBig = parseOptionalKopBig(paymentMethodsRow?.sbpKopecks, "executiveKpi.sbpKopecks");
		const depositKopBig = parseOptionalKopBig(paymentMethodsRow?.depositKopecks, "executiveKpi.depositKopecks");
		const cashKopecks = requireSafeKopecksNumber(cashKopBig, "executiveKpi.cashKopecks");
		const cardDmsKopecks = requireSafeKopecksNumber(cardDmsKopBig, "executiveKpi.cardDmsKopecks");
		const sbpKopecks = requireSafeKopecksNumber(sbpKopBig, "executiveKpi.sbpKopecks");
		const depositKopecks = requireSafeKopecksNumber(depositKopBig, "executiveKpi.depositKopecks");

		const totalMethodsKopecks = requireSafeKopecksNumber(
			cashKopBig + cardDmsKopBig + sbpKopBig + depositKopBig,
			"executiveKpi.totalMethodsKopecks",
		);
		const totalMethodsDenom = totalMethodsKopecks > 0 ? totalMethodsKopecks : 0;
		const paymentBreakdown = {
			cashRub: kopecksToRubles(cashKopecks),
			cashPercent: totalMethodsDenom > 0 ? calculateKopecksSharePercent(Math.max(0, cashKopecks), totalMethodsDenom, 1) : 0,
			cardDmsRub: kopecksToRubles(cardDmsKopecks),
			cardDmsPercent: totalMethodsDenom > 0 ? calculateKopecksSharePercent(Math.max(0, cardDmsKopecks), totalMethodsDenom, 1) : 0,
			sbpRub: kopecksToRubles(sbpKopecks),
			sbpPercent: totalMethodsDenom > 0 ? calculateKopecksSharePercent(Math.max(0, sbpKopecks), totalMethodsDenom, 1) : 0,
			depositRub: kopecksToRubles(depositKopecks),
			depositPercent: totalMethodsDenom > 0 ? calculateKopecksSharePercent(Math.max(0, depositKopecks), totalMethodsDenom, 1) : 0,
			totalRub: kopecksToRubles(totalMethodsKopecks),
			cashKopecks,
			cardDmsKopecks,
			sbpKopecks,
			depositKopecks,
			totalKopecks: totalMethodsKopecks,
		};

		// 6. Расходы клиники и управленческий P&L (COGS, OPEX, Чистая прибыль) без SQL float * 100
		const fromDateStr = formatDateKeyInTimeZone(startDate, tz);
		const toDateStr = formatDateKeyInTimeZone(range.endDate, tz);
		const startMonthKey = fromDateStr.slice(0, 7);
		const endMonthKey = toDateStr.slice(0, 7);
		const expenseDateSql = expenseDateInClinicTzSql(
			cashOperations.metadata,
			cashOperations.createdAt,
			tz,
		);
		const cashExpenseRows = await tx
			.select({
				reasonCode: cashOperations.reasonCode,
				exactKopecks: sql<number>`coalesce(sum(coalesce(${cashOperations.amountKopecks}, 0)), 0)::bigint`,
				legacyRub: sql<string>`'0'`,
			})
			.from(cashOperations)
			.where(
				and(
					eq(cashOperations.organizationId, orgId),
					eq(cashOperations.operationType, "expense"),
					sql`${expenseDateSql} >= ${fromDateStr}::date`,
					sql`${expenseDateSql} <= ${toDateStr}::date`,
					isNotSandboxCashOperationSql(),
					sql`coalesce(${cashOperations.metadata}->>'isRefund', 'false') != 'true'`,
					sql`coalesce(${cashOperations.metadata}->>'isAnnulled', 'false') != 'true'`,
					sql`coalesce(${cashOperations.metadata}->>'isStorno', 'false') != 'true'`,
					sql`${cashOperations.metadata}->>'refundId' IS NULL`,
					sql`coalesce(${cashOperations.metadata}->>'type', '') != 'income_return'`,
					notStornoedExpenseCondition(orgId),
				),
			)
			.groupBy(cashOperations.reasonCode);

		let cashLabExpensesKopBig = 0n;
		let cashMaterialsExpensesKopBig = 0n;
		let cashPayrollExpensesKopBig = 0n;
		let cashMarketingExpensesKopBig = 0n;
		let cashRentExpensesKopBig = 0n;
		let cashOtherOpexExpensesKopBig = 0n;

		for (const exp of cashExpenseRows) {
			const code = exp.reasonCode ?? CASH_EXPENSE_REASON_CODES.UTILITIES;
			const amtKopBig =
				parseOptionalKopBig(exp.exactKopecks, "executiveKpi.cashExpenseKopecks") +
				BigInt(rublesToKopecks(Number(exp.legacyRub || 0)));
			if (code === CASH_EXPENSE_REASON_CODES.DENTAL_LAB_COSTS) {
				cashLabExpensesKopBig += amtKopBig;
			} else if (code === CASH_EXPENSE_REASON_CODES.SUPPLIES_MATERIALS) {
				cashMaterialsExpensesKopBig += amtKopBig;
			} else if (code === CASH_EXPENSE_REASON_CODES.SALARIES_PAYROLL) {
				cashPayrollExpensesKopBig += amtKopBig;
			} else if (code === CASH_EXPENSE_REASON_CODES.MARKETING_ADVERTISING) {
				cashMarketingExpensesKopBig += amtKopBig;
			} else if (code === CASH_EXPENSE_REASON_CODES.CLINIC_RENT) {
				cashRentExpensesKopBig += amtKopBig;
			} else {
				// EQUIPMENT_LEASE (reasonCode=5) относится к OPEX, не к расходу материалов
				cashOtherOpexExpensesKopBig += amtKopBig;
			}
		}
		const cashPayrollExpensesKopecks = requireSafeKopecksNumber(
			cashPayrollExpensesKopBig,
			"executiveKpi.cashPayrollExpensesKopecks",
		);
		const cashMarketingExpensesKopecks = requireSafeKopecksNumber(
			cashMarketingExpensesKopBig,
			"executiveKpi.cashMarketingExpensesKopecks",
		);
		const cashRentExpensesKopecks = requireSafeKopecksNumber(
			cashRentExpensesKopBig,
			"executiveKpi.cashRentExpensesKopecks",
		);
		const cashOtherOpexExpensesKopecks = requireSafeKopecksNumber(
			cashOtherOpexExpensesKopBig,
			"executiveKpi.cashOtherOpexExpensesKopecks",
		);
		void cashLabExpensesKopBig;
		void cashMaterialsExpensesKopBig;

		const [labOrdersRow] = await tx
			.select({
				totalCostKopecks: sql<number>`coalesce(sum(coalesce(${labOrders.labCostKopecks}, 0)), 0)::bigint`,
			})
			.from(labOrders)
			.where(
				and(
					eq(labOrders.organizationId, orgId),
					ne(labOrders.status, "cancelled"),
					eq(labOrders.isWarranty, false),
					gte(labOrders.createdAt, startDate),
					lte(labOrders.createdAt, range.endDate),
					isNotSandboxLabOrderSql(),
				),
			);

		const directLabCostKopecks = parseOptionalSafeKop(
			labOrdersRow?.totalCostKopecks,
			"executiveKpi.directLabCostKopecks",
		);

		const consumptionTxSql = sql.join(
			INVENTORY_CONSUMPTION_TX_TYPES.map((t) => sql`${t}`),
			sql`, `,
		);
		const reversalTxSql = sql.join(
			INVENTORY_REVERSAL_TX_TYPES.map((t) => sql`${t}`),
			sql`, `,
		);
		const [materialsUsageRow] = await tx
			.select({
				exactCostKopecks: sql<number>`coalesce(sum(case
					when ${inventoryTransactions.unitCostKopecks} is null then 0
					when ${inventoryTransactions.transactionType} in (${reversalTxSql}) then -abs(coalesce(${inventoryTransactions.qty}, ${inventoryTransactions.quantityChanged}, 0)) * ${inventoryTransactions.unitCostKopecks}
					when ${inventoryTransactions.transactionType} in (${consumptionTxSql}) then abs(coalesce(${inventoryTransactions.qty}, ${inventoryTransactions.quantityChanged}, 0)) * ${inventoryTransactions.unitCostKopecks}
					else 0
				end), 0)::bigint`,
				legacyCostRub: sql<string>`'0'`,
			})
			.from(inventoryTransactions)
			.where(
				and(
					eq(inventoryTransactions.organizationId, orgId),
					inArray(inventoryTransactions.transactionType, [
						...INVENTORY_CONSUMPTION_TX_TYPES,
						...INVENTORY_REVERSAL_TX_TYPES,
					]),
					gte(inventoryTransactions.createdAt, startDate),
					lte(inventoryTransactions.createdAt, range.endDate),
					isNotSandboxInventoryTransactionSql(),
				),
			);

		const rawMaterialsCostBig = parseOptionalKopBig(
			materialsUsageRow?.exactCostKopecks,
			"executiveKpi.materialsCostKopecks",
		);
		const directMaterialsCostKopecks = requireSafeKopecksNumber(
			(rawMaterialsCostBig > 0n ? rawMaterialsCostBig : 0n) +
				BigInt(rublesToKopecks(Number(materialsUsageRow?.legacyCostRub || 0))),
			"executiveKpi.directMaterialsCostKopecks",
		);

		// Начисленная зарплата врачей по закрытым ведомостям doctorPayrollStatements (метод начисления P&L, clinicTimezone)
		const [accruedPayrollRow] = await tx
			.select({
				totalPayrollKopecks: sql<number>`coalesce(sum(coalesce(nullif(${doctorPayrollStatements.totalAccruedKopecks}, 0), ${doctorPayrollStatements.netPayoutKopecks})), 0)::bigint`,
			})
			.from(doctorPayrollStatements)
			.where(
				and(
					eq(doctorPayrollStatements.organizationId, orgId),
					eq(doctorPayrollStatements.isFinalized, true),
					gte(doctorPayrollStatements.period, startMonthKey),
					lte(doctorPayrollStatements.period, endMonthKey),
				),
			);

		const accruedPayrollKopecks = parseOptionalSafeKop(
			accruedPayrollRow?.totalPayrollKopecks,
			"executiveKpi.accruedPayrollKopecks",
		);
		const effectiveDoctorPayrollKopecks =
			accruedPayrollKopecks > 0 ? accruedPayrollKopecks : cashPayrollExpensesKopecks;

		const totalCogsKopecks = requireSafeKopecksNumber(
			BigInt(directLabCostKopecks) +
				BigInt(directMaterialsCostKopecks) +
				BigInt(effectiveDoctorPayrollKopecks),
			"executiveKpi.totalCogsKopecks",
		);

		const totalMarketingSpendKopecks = cashMarketingExpensesKopecks;
		const totalOpexKopecks = requireSafeKopecksNumber(
			BigInt(totalMarketingSpendKopecks) +
				BigInt(cashRentExpensesKopecks) +
				BigInt(cashOtherOpexExpensesKopecks),
			"executiveKpi.totalOpexKopecks",
		);

		const netProfitKopecks = requireSafeKopecksNumber(
			BigInt(totalRevenueKopecks) - BigInt(totalCogsKopecks) - BigInt(totalOpexKopecks),
			"executiveKpi.netProfitKopecks",
		);
		const netMarginPercent = calculateMarginPercentFromKopecks(
			netProfitKopecks,
			totalRevenueKopecks,
			1,
		);

		// 7. Воронка первичных пациентов
		const attendedCount = Number(apptSummary?.attendedCount || 0);
		const bookingsCount = Number(apptSummary?.totalAppointments || 0);

		const rawFunnelInput: Array<{
			stage: ExecutiveFunnelStage;
			count: number;
			isAiAssisted?: boolean;
			totalVolumeKopecks?: number;
		}> = [
			{ stage: "lead", count: totalLeads },
			{ stage: "consultation_booking", count: bookingsCount },
			{ stage: "attended", count: attendedCount },
			{ stage: "ai_examination", count: aiExaminedCount, isAiAssisted: true },
			{ stage: "plan_presentation", count: plansPresentedCount, totalVolumeKopecks: plansPresentedVolumeKopecks },
			{ stage: "plan_approved", count: plansApprovedCount, totalVolumeKopecks: plansApprovedVolumeKopecks },
			{ stage: "treatment_started", count: payingPatients, totalVolumeKopecks: totalRevenueKopecks },
			{ stage: "sanitation_completed", count: sanitationCompletedCount },
		];

		const funnelStages = calculateExecutiveFunnel(
			rawFunnelInput,
			totalMarketingSpendKopecks,
		);

		// 8. Исторический когортный LTV и первичная/повторная выручка (исключая аннулированные счета)
		const [historicalLtvRow] = await tx
			.select({
				totalRevenueKopecks: sql<number>`coalesce(sum(${signedFlowKopExpr}), 0)::bigint`,
				payingPatientsCount: sql<number>`count(distinct case when ${incomePaymentPred} then ${payments.patientId} end)::int`,
			})
			.from(payments)
			.where(
				and(
					eq(payments.organizationId, orgId),
					inArray(payments.status, ["paid", "refunded"]),
					isNotSandboxPaymentSql(),
					isNotVoidedOrCancelledInvoicePaymentSql(orgId),
				),
			);

		const histPayingPatients = Number(historicalLtvRow?.payingPatientsCount || 0);
		const histTotalRevenueKop = parseOptionalSafeKop(
			historicalLtvRow?.totalRevenueKopecks,
			"executiveKpi.historicalTotalRevenueKopecks",
		);
		const historicalCohortLtvKopecks =
			histPayingPatients > 0 ? Math.round(histTotalRevenueKop / histPayingPatients) : 0;

		const [primaryRevenueRow] = await tx
			.select({
				totalRevenueKopecks: sql<number>`coalesce(sum(${signedFlowKopExpr}), 0)::bigint`,
				patientsCount: sql<number>`count(distinct case when ${incomePaymentPred} then ${payments.patientId} end)::int`,
			})
			.from(payments)
			.innerJoin(patients, eq(payments.patientId, patients.id))
			.where(
				and(
					eq(payments.organizationId, orgId),
					gte(sql`coalesce(${payments.paidAt}, ${payments.createdAt})`, startDate),
					lte(sql`coalesce(${payments.paidAt}, ${payments.createdAt})`, range.endDate),
					gte(patients.createdAt, startDate),
					lte(patients.createdAt, range.endDate),
					inArray(payments.status, ["paid", "refunded"]),
					isNotSandboxPaymentSql(),
					isNotVoidedOrCancelledInvoicePaymentSql(orgId),
				),
			);

		const [repeatRevenueRow] = await tx
			.select({
				totalRevenueKopecks: sql<number>`coalesce(sum(${signedFlowKopExpr}), 0)::bigint`,
				patientsCount: sql<number>`count(distinct case when ${incomePaymentPred} then ${payments.patientId} end)::int`,
			})
			.from(payments)
			.innerJoin(patients, eq(payments.patientId, patients.id))
			.where(
				and(
					eq(payments.organizationId, orgId),
					gte(sql`coalesce(${payments.paidAt}, ${payments.createdAt})`, startDate),
					lte(sql`coalesce(${payments.paidAt}, ${payments.createdAt})`, range.endDate),
					lt(patients.createdAt, startDate),
					inArray(payments.status, ["paid", "refunded"]),
					isNotSandboxPaymentSql(),
					isNotVoidedOrCancelledInvoicePaymentSql(orgId),
				),
			);

		const totalRevenuePlanKopecks = resolveExecutiveRevenuePlanKopecks({
			clinicScheduleRaw: orgRow?.clinicSchedule,
			totalAvailableMinutes,
			daysCount,
			execPeriod,
			referenceDate: range.endDate,
			timeZone: tz,
		});

		const baseKpis = calculateExecutiveKpisSummary({
			period: execPeriod,
			totalRevenueKopecks,
			totalRevenuePlanKopecks: totalRevenuePlanKopecks ?? 0,
			primaryRevenueKopecks: parseOptionalSafeKop(
				primaryRevenueRow?.totalRevenueKopecks,
				"executiveKpi.primaryRevenueKopecks",
			),
			repeatRevenueKopecks: parseOptionalSafeKop(
				repeatRevenueRow?.totalRevenueKopecks,
				"executiveKpi.repeatRevenueKopecks",
			),
			primaryPatientsCount: Number(primaryRevenueRow?.patientsCount || 0),
			repeatPatientsCount: Number(repeatRevenueRow?.patientsCount || 0),
			totalMarketingSpendKopecks,
			historicalCohortLtvKopecks,
			totalOccupiedMinutes: Number(apptSummary?.occupiedMinutes || 0),
			totalAvailableMinutes,
			totalChairsCount: totalChairs,
			totalLeadsCount: totalLeads,
			aiExaminedLeadsCount: aiExaminedCount,
			totalSanitationCount: sanitationCompletedCount,
			totalCompletedVisits: Number(apptSummary?.completedCount || 0),
			activeDoctorsCount,
			cancelledVisitsCount: Number(apptSummary?.cancelledCount || 0),
			noShowVisitsCount: Number(apptSummary?.noShowCount || 0),
			netProfitKopecks,
			cogsKopecks: totalCogsKopecks,
			opexKopecks: totalOpexKopecks,
			netMarginPercent,
			paymentBreakdown,
			doctorPayrollKopecks: effectiveDoctorPayrollKopecks,
			cashDoctorPayrollExpensesKopecks: cashPayrollExpensesKopecks,
			materialsCostKopecks: directMaterialsCostKopecks,
			labCostKopecks: directLabCostKopecks,
		});

		const kpis: ExecutiveKpisQuerySummary =
			totalRevenuePlanKopecks === null
				? {
						...baseKpis,
						totalRevenueKopecks,
						totalRevenueRub: kopecksToRubles(totalRevenueKopecks),
						totalChairsCount: totalChairs,
						totalRevenuePlanKopecks: null,
						totalRevenuePlanRub: null,
						totalRevenuePlanFormatted: null,
						overallPlanFulfillmentPercent: null,
					}
				: {
						...baseKpis,
						totalRevenueKopecks,
						totalRevenueRub: kopecksToRubles(totalRevenueKopecks),
						totalChairsCount: totalChairs,
					};

		return {
			kpis,
			funnelStages,
			totalRevenueKopecks,
			totalAppointments: bookingsCount,
			plansPresentedCount,
		};
	};

	return executor ? runQuery(executor) : withTenantReadCtx(orgId, runQuery);
}
