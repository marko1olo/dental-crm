import {
	formatDateKeyInTimeZone,
	calculateChairHourlyCost,
	kopecksToRubles,
	resolveValidIanaTimeZone,
} from "@dental/shared";
import { and, eq, gte, inArray, lte, sql, type AnyColumn, type SQL } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { requireSafeKopecksNumber } from "../../core/safeJson.js";
import { withTenantReadCtx, type TenantDb } from "../../db/rls.js";
import { defineTenantQuery } from "../../core/routeFactories.js";
import {
	appointments,
	cashOperations,
	chairs,
	organizations,
} from "../../db/schema.js";
import {
	clinicTimeZone,
	DEFAULT_CLINIC_TIME_ZONE,
	expenseDateInClinicTzSql,
} from "../../services/reports/managerReports/timezone.js";
import { currentMonthPeriod } from "../../services/reports/managerReports/periodBounds.js";
import {
	type DoctorProfitabilityItem,
	calculateDoctorProfitability,
} from "./doctorProfitabilityCalculator.js";
import { requireExecutiveAccess } from "./executiveAccessGuard.js";
import { parseStrictBigIntKopecks } from "./executiveDoctorsQuery.js";
import {
	calculateWorkingMinutesInPeriod,
	resolveClinicScheduleWorkHours,
	resolveExecutiveDateRange,
} from "./executiveKpiDateUtils.js";
import { notStornoedExpenseCondition } from "../expenses.js";
import {
	type HeatmapCell,
	type NoShowHeatmap,
	calculateNoShowHeatmap,
} from "./noShowHeatmapCalculator.js";
import {
	isNotSandboxAppointmentSql,
	isNotSandboxCashOperationSql,
} from "../../services/finance/trainingSandboxIsolation.js";

export type { DoctorProfitabilityItem, HeatmapCell, NoShowHeatmap };
export { calculateDoctorProfitability, calculateNoShowHeatmap };

export interface ChairUtilizationItem {
	chairId: string | null;
	name: string;
	value: number;
	occupiedMinutes: number;
	availableMinutes: number;
	utilizationPercent: number;
	fill: string;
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
 * 3. Chair Utilization (% времени в кресле от доступного рабочего времени смены)
 */
export async function calculateChairUtilization(
	orgId: string,
	startDate?: Date,
	now: Date = new Date(),
	branchId?: string,
	executor?: TenantDb,
): Promise<{
	chairUtilizationJson: ChairUtilizationItem[];
	chairOccupancyRate: number;
	chairUtilRes: Array<{
		chairId: string | null;
		count: number;
		occupiedMinutes: number;
	}>;
	availableMinutesPerChair: number;
}> {
	const runQuery = async (tx: TenantDb) => {
		const [orgRow] = await tx
			.select()
			.from(organizations)
			.where(eq(organizations.id, orgId));
		const clinicScheduleSpec = resolveClinicScheduleWorkHours(orgRow?.clinicSchedule);

		// [ANL-04] Честный расчет рабочих минут кресел по реальному графику клиники в поясе клиники
		const tz = resolveValidIanaTimeZone(await clinicTimeZone(orgId, tx));
		const monthBounds = currentMonthPeriod(now, tz);
		const effectiveStart = startDate ?? monthBounds.from;
		const { availableMinutesPerChair } = calculateWorkingMinutesInPeriod(effectiveStart, now, clinicScheduleSpec, tz);

		const chairConditions: SQL[] = [eq(chairs.organizationId, orgId)];
		if (branchId && branchId !== "all") {
			chairConditions.push(eq(chairs.clinicId, branchId));
		}

		const allChairs = await tx
			.select({ id: chairs.id, name: chairs.name, isActive: chairs.isActive })
			.from(chairs)
			.where(and(...chairConditions));
		const activeChairs = allChairs.filter((c) => c.isActive !== false);
		const totalActiveChairsCount = activeChairs.length;

		const apptConditions: SQL[] = [
			withDateFilter(orgId, appointments.organizationId, appointments.startsAt, startDate, now),
			isNotSandboxAppointmentSql(),
		];
		if (branchId && branchId !== "all" && allChairs.length > 0) {
			apptConditions.push(inArray(appointments.chairId, allChairs.map((c) => c.id)));
		}

		const chairUtilRes = await tx
			.select({
				chairId: appointments.chairId,
				count: sql<number>`count(*)::int`,
				occupiedMinutes: sql<number>`coalesce(sum(case when ${appointments.status} not in ('cancelled', 'no_show') then extract(epoch from (${appointments.endsAt} - ${appointments.startsAt})) / 60 else 0 end), 0)::int`,
			})
			.from(appointments)
			.where(and(...apptConditions))
			.groupBy(appointments.chairId);

		const utilMap = new Map(
			chairUtilRes.map((r) => [r.chairId ?? "unknown", { count: Number(r.count || 0), occupiedMinutes: Number(r.occupiedMinutes || 0) }]),
		);

		const colors = [
			"#8b5cf6",
			"#ec4899",
			"#f59e0b",
			"#10b981",
			"#3b82f6",
			"#06b6d4",
			"#a855f7",
		];

		let colorIdx = 0;
		const chairUtilizationJson: ChairUtilizationItem[] = [];

		for (const chair of activeChairs) {
			const metrics = utilMap.get(chair.id) || { count: 0, occupiedMinutes: 0 };
			const occupiedMinutes = metrics.occupiedMinutes;
			const utilizationPercent =
				availableMinutesPerChair > 0
					? Math.min(
							100,
							Math.round((occupiedMinutes / availableMinutesPerChair) * 1000) / 10,
						)
					: 0;

			chairUtilizationJson.push({
				chairId: chair.id,
				name: chair.name || "Кресло",
				value: metrics.count,
				occupiedMinutes,
				availableMinutes: availableMinutesPerChair,
				utilizationPercent,
				fill: colors[colorIdx % colors.length] ?? "#3b82f6",
			});
			colorIdx++;
		}

		const activeChairIds = new Set(activeChairs.map((c) => c.id));
		const totalOccupiedMins = chairUtilRes.reduce(
			(sum, r) =>
				r.chairId && activeChairIds.has(r.chairId)
					? sum + Number(r.occupiedMinutes || 0)
					: sum,
			0,
		);
		const totalAvailMins = availableMinutesPerChair * totalActiveChairsCount;
		const chairOccupancyRate =
			totalAvailMins > 0
				? Math.min(100, Math.round((totalOccupiedMins / totalAvailMins) * 1000) / 10)
				: 0;

		return {
			chairUtilizationJson,
			chairOccupancyRate,
			chairUtilRes,
			availableMinutesPerChair,
		};
	};

	if (executor) {
		return runQuery(executor);
	}
	return withTenantReadCtx(orgId, runQuery);
}

const utilizationQuerySchema = z.object({
	range: z.string().optional(),
	monthlyRentRub: z.union([z.string(), z.number()]).optional(),
	monthlyUtilitiesRub: z.union([z.string(), z.number()]).optional(),
	monthlyAdministrativePayrollRub: z.union([z.string(), z.number()]).optional(),
	monthlyEquipmentDepreciationRub: z.union([z.string(), z.number()]).optional(),
	monthlySanpinSterilizationRub: z.union([z.string(), z.number()]).optional(),
	monthlyMarketingAndOtherRub: z.union([z.string(), z.number()]).optional(),
}).strict();
type UtilizationQuery = z.infer<typeof utilizationQuerySchema>;

export function sumExpenseCategoryKopecks(
	rows: ReadonlyArray<{
		totalKopecks: bigint | number | string | null;
		reasonCode: number | null;
		category: string | null;
	}>,
) {
	const totals = {
		rentKopecks: 0n,
		utilitiesKopecks: 0n,
		payrollKopecks: 0n,
		depreciationKopecks: 0n,
		sanpinKopecks: 0n,
		marketingKopecks: 0n,
	};

	for (const row of rows) {
		const kopecks = parseStrictBigIntKopecks(
			row.totalKopecks ?? 0n,
			"utilization.expense.totalKopecks",
		);
		const category = row.category;
		const reasonCode = row.reasonCode;

		if (category === "rent" || reasonCode === 100) totals.rentKopecks += kopecks;
		else if (category === "utilities" || reasonCode === 7 || reasonCode === 10) totals.utilitiesKopecks += kopecks;
		else if (category === "salaries" || category === "payroll" || reasonCode === 1) totals.payrollKopecks += kopecks;
		else if (category === "equipment_lease" || category === "depreciation") totals.depreciationKopecks += kopecks;
		else if (category === "sanpin" || category === "sterilization") totals.sanpinKopecks += kopecks;
		else if (category === "marketing" || reasonCode === 6) totals.marketingKopecks += kopecks;
	}

	return {
		rentKopecks: requireSafeKopecksNumber(totals.rentKopecks, "utilization.rentKopecks"),
		utilitiesKopecks: requireSafeKopecksNumber(totals.utilitiesKopecks, "utilization.utilitiesKopecks"),
		payrollKopecks: requireSafeKopecksNumber(totals.payrollKopecks, "utilization.payrollKopecks"),
		depreciationKopecks: requireSafeKopecksNumber(totals.depreciationKopecks, "utilization.depreciationKopecks"),
		sanpinKopecks: requireSafeKopecksNumber(totals.sanpinKopecks, "utilization.sanpinKopecks"),
		marketingKopecks: requireSafeKopecksNumber(totals.marketingKopecks, "utilization.marketingKopecks"),
	};
}

const parseOptionalRubParam = (raw: string | number | undefined, fallbackKopecks: number): { ok: true; value: number } | { ok: false } => {
	if (raw === undefined) return { ok: true, value: kopecksToRubles(fallbackKopecks) };
	const parsed = typeof raw === "string" ? Number(raw.trim()) : raw;
	if (typeof raw === "string" && raw.trim() === "") return { ok: true, value: kopecksToRubles(fallbackKopecks) };
	if (!Number.isFinite(parsed) || parsed < 0) return { ok: false };
	return { ok: true, value: parsed };
};

export async function registerUtilizationRoutes(app: FastifyInstance) {
	defineTenantQuery(app, {
		method: "GET",
		path: "/api/analytics/utilization",
		permission: {
			customCheck: async (_principal, req, rep) =>
				Boolean(await requireExecutiveAccess(req, rep)),
		},
		authOptions: {
			requireStaffToken: true,
		},
		handler: async ({ tx, organizationId: orgId, request, reply }) => {
			const parsedQuery = utilizationQuerySchema.safeParse(request.query ?? {});
			if (!parsedQuery.success) {
				return reply.code(400).send({
					success: false,
					error: "ValidationError",
					message:
						parsedQuery.error.issues.map((i) => i.message).join(", ") ||
						"Некорректные параметры запроса загрузки кресел",
				});
			}

			try {
				const query: UtilizationQuery = parsedQuery.data;
				const { range } = query;
				const now = new Date();

				const timeZone = (await clinicTimeZone(orgId, tx)) || DEFAULT_CLINIC_TIME_ZONE;
				let mappedExecPeriod = "month";
				if (range === "today" || range === "day") mappedExecPeriod = "day";
				else if (range === "yesterday") mappedExecPeriod = "yesterday";
				else if (range === "week") mappedExecPeriod = "week";
				else if (range === "month" || range === "last_month" || range === "this_month") mappedExecPeriod = "month";
				else if (range === "quarter" || range === "last_3_months") mappedExecPeriod = "quarter";
				else if (range === "year" || range === "this_year") mappedExecPeriod = "year";

				let startDate = resolveExecutiveDateRange(mappedExecPeriod, undefined, undefined, timeZone).startDate;
				let endDate: Date = now;
				if (range === "last_month") {
					const parts = new Map(
						new Intl.DateTimeFormat("en-CA", {
							timeZone,
							year: "numeric",
							month: "2-digit",
						})
							.formatToParts(now)
							.map((p) => [p.type, p.value] as const),
					);
					const y = Number(parts.get("year") ?? now.getUTCFullYear());
					const m = Number(parts.get("month") ?? now.getUTCMonth() + 1);
					const prevMonthAnchor = new Date(Date.UTC(y, m - 2, 15, 12, 0, 0));
					const prevMonth = currentMonthPeriod(prevMonthAnchor, timeZone);
					startDate = prevMonth.from;
					endDate = prevMonth.to;
				}

				const chairData = await calculateChairUtilization(orgId, startDate, endDate, undefined, tx);
				const doctorProfitability = await calculateDoctorProfitability(orgId, startDate, tx, endDate);

				const [orgRow] = await tx
					.select({ clinicSchedule: organizations.clinicSchedule })
					.from(organizations)
					.where(eq(organizations.id, orgId));
				const clinicScheduleSpec = resolveClinicScheduleWorkHours(orgRow?.clinicSchedule);

				const dailyHours =
					clinicScheduleSpec.workdayEndMinutes > clinicScheduleSpec.workdayStartMinutes
						? (clinicScheduleSpec.workdayEndMinutes - clinicScheduleSpec.workdayStartMinutes) / 60
						: 0;
				const { workingDays: periodWorkingDays } = calculateWorkingMinutesInPeriod(
					startDate,
					endDate,
					clinicScheduleSpec,
					timeZone,
				);
				const activeChairsCount = chairData.chairUtilizationJson.length;

				const expenseCategoryExpr = sql<string | null>`${cashOperations.metadata}->>'category'`;
				const fromDateStr = formatDateKeyInTimeZone(startDate, timeZone);
				const toDateStr = formatDateKeyInTimeZone(endDate, timeZone);
				const expenseDateSql = expenseDateInClinicTzSql(
					cashOperations.metadata,
					cashOperations.createdAt,
					timeZone,
				);
				const expenseRows = await tx
					.select({
						reasonCode: cashOperations.reasonCode,
						category: expenseCategoryExpr,
						totalKopecks: sql<string | bigint>`coalesce(sum(coalesce(${cashOperations.amountKopecks}, 0)), 0)::bigint`,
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
					.groupBy(cashOperations.reasonCode, expenseCategoryExpr);
				const actualExpenses = sumExpenseCategoryKopecks(expenseRows);

				const rentParsed = parseOptionalRubParam(query.monthlyRentRub, actualExpenses.rentKopecks);
				const utilitiesParsed = parseOptionalRubParam(query.monthlyUtilitiesRub, actualExpenses.utilitiesKopecks);
				const payrollParsed = parseOptionalRubParam(query.monthlyAdministrativePayrollRub, actualExpenses.payrollKopecks);
				const depreciationParsed = parseOptionalRubParam(query.monthlyEquipmentDepreciationRub, actualExpenses.depreciationKopecks);
				const sanpinParsed = parseOptionalRubParam(query.monthlySanpinSterilizationRub, actualExpenses.sanpinKopecks);
				const marketingParsed = parseOptionalRubParam(query.monthlyMarketingAndOtherRub, actualExpenses.marketingKopecks);
				if (
					!rentParsed.ok ||
					!utilitiesParsed.ok ||
					!payrollParsed.ok ||
					!depreciationParsed.ok ||
					!sanpinParsed.ok ||
					!marketingParsed.ok
				) {
					return reply.code(400).send({
						success: false,
						error: "ValidationError",
						message: "Параметры ежемесячных расходов должны быть конечными неотрицательными числами.",
					});
				}
				const rentRub = rentParsed.value;
				const utilitiesRub = utilitiesParsed.value;
				const payrollRub = payrollParsed.value;
				const depreciationRub = depreciationParsed.value;
				const sanpinRub = sanpinParsed.value;
				const marketingRub = marketingParsed.value;

				const hourlyEconomics =
					activeChairsCount > 0 && dailyHours > 0 && periodWorkingDays > 0
						? calculateChairHourlyCost({
								activeChairsCount,
								workingDaysPerMonth: periodWorkingDays,
								workingHoursPerDay: dailyHours,
								chairUtilizationRate: Math.max(0, (chairData.chairOccupancyRate || 0) / 100),
								monthlyRentRub: rentRub,
								monthlyUtilitiesRub: utilitiesRub,
								monthlyAdministrativePayrollRub: payrollRub,
								monthlyEquipmentDepreciationRub: depreciationRub,
								monthlySanpinSterilizationRub: sanpinRub,
								monthlyMarketingAndOtherRub: marketingRub,
							})
						: {
								hourlyCostRealOccupiedRub: 0,
								hourlyCostNominalRub: 0,
								hourlyCostRealOccupiedKopecks: 0,
							};

				const data = {
					chairUtilizationJson: chairData.chairUtilizationJson,
					chairOccupancyRatePercent: chairData.chairOccupancyRate,
					doctorProfitabilityJson: doctorProfitability,
					chairHourlyCostRub: hourlyEconomics.hourlyCostRealOccupiedRub,
					chairHourlyNominalCostRub: hourlyEconomics.hourlyCostNominalRub,
					chairHourlyCostKopecks: hourlyEconomics.hourlyCostRealOccupiedKopecks,
				};

				return {
					success: true,
					data,
				};
			} catch (e) {
				if (e instanceof RangeError) throw e;
				request.log.error({ err: e }, "Не удалось рассчитать загрузку кресел");
				return reply.code(503).send({
					success: false,
					error: "UtilizationAnalyticsUnavailable",
					message: "Не удалось рассчитать загрузку кресел. Повторите позже.",
				});
			}
		},
	});
}
