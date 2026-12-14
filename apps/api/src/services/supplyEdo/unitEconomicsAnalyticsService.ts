import type { UnitEconomicsGroupBy, UnitEconomicsQueryInput } from "@dental/shared";
import { and, desc, eq, gte, inArray, lte } from "drizzle-orm";
import type { TenantDb } from "../../db/client.js";
import {
	chairs,
	serviceCatalogItems,
	treatmentItems,
	users,
	visits,
	visitUnitEconomics,
} from "../../db/schema.js";
import { toSafeKopecksNumber } from "../../lib/moneyBigint.js";

export interface UnitEconomicsSummary {
	visitsCount: number;
	totalChairMinutes: number;
	grossBilledKopecks: number;
	discountKopecks: number;
	netPaidKopecks: number;
	materialsBomKopecks: number;
	implantsLotKopecks: number;
	labCostKopecks: number;
	acquiringFeeKopecks: number;
	estimatedTaxKopecks: number;
	payrollCostKopecks: number;
	netContributionKopecks: number;
	averageMarginBps: number;
	chairHourContributionKopecks: number;
	lossVisitsCount: number;
	softNegativeVisitsCount: number;
}

export interface UnitEconomicsBreakdownRow {
	groupKey: string;
	groupLabel: string;
	visitsCount: number;
	totalChairMinutes: number;
	netPaidKopecks: number;
	netContributionKopecks: number;
	marginBps: number;
	chairHourContributionKopecks: number;
}

export async function queryUnitEconomicsAnalytics(
	tx: TenantDb,
	organizationId: string,
	query: UnitEconomicsQueryInput,
): Promise<{
	summary: UnitEconomicsSummary;
	groupBy: UnitEconomicsGroupBy;
	breakdown: UnitEconomicsBreakdownRow[];
	visits: Array<typeof visitUnitEconomics.$inferSelect>;
}> {
	const groupBy: UnitEconomicsGroupBy = query.groupBy ?? "doctor";
	const limit = query.limit ?? 200;

	const rows = await tx
		.select({
			econ: visitUnitEconomics,
		})
		.from(visitUnitEconomics)
		.innerJoin(
			visits,
			and(
				eq(visits.id, visitUnitEconomics.visitId),
				eq(visits.organizationId, organizationId),
			),
		)
		.where(
			and(
				eq(visitUnitEconomics.organizationId, organizationId),
				eq(visits.isTrainingSandbox, false),
				query.clinicId ? eq(visitUnitEconomics.clinicId, query.clinicId) : undefined,
				query.doctorUserId
					? eq(visitUnitEconomics.doctorUserId, query.doctorUserId)
					: undefined,
				query.chairId ? eq(visitUnitEconomics.chairId, query.chairId) : undefined,
				query.dateFrom
					? gte(visitUnitEconomics.serviceDate, query.dateFrom)
					: undefined,
				query.dateTo ? lte(visitUnitEconomics.serviceDate, query.dateTo) : undefined,
			),
		)
		.orderBy(desc(visitUnitEconomics.serviceDate), desc(visitUnitEconomics.recomputedAt))
		.limit(limit);

	const econRows = rows.map((r) => r.econ);

	const summary: UnitEconomicsSummary = {
		visitsCount: econRows.length,
		totalChairMinutes: 0,
		grossBilledKopecks: 0,
		discountKopecks: 0,
		netPaidKopecks: 0,
		materialsBomKopecks: 0,
		implantsLotKopecks: 0,
		labCostKopecks: 0,
		acquiringFeeKopecks: 0,
		estimatedTaxKopecks: 0,
		payrollCostKopecks: 0,
		netContributionKopecks: 0,
		averageMarginBps: 0,
		chairHourContributionKopecks: 0,
		lossVisitsCount: 0,
		softNegativeVisitsCount: 0,
	};

	for (const r of econRows) {
		const netContribKop = toSafeKopecksNumber(r.netContributionKopecks);
		summary.totalChairMinutes += r.chairMinutes;
		summary.grossBilledKopecks += toSafeKopecksNumber(r.grossBilledKopecks);
		summary.discountKopecks += toSafeKopecksNumber(r.discountKopecks);
		summary.netPaidKopecks += toSafeKopecksNumber(r.netPaidKopecks);
		summary.materialsBomKopecks += toSafeKopecksNumber(r.materialsBomKopecks);
		summary.implantsLotKopecks += toSafeKopecksNumber(r.implantsLotKopecks);
		summary.labCostKopecks += toSafeKopecksNumber(r.labCostKopecks);
		summary.acquiringFeeKopecks += toSafeKopecksNumber(r.acquiringFeeKopecks);
		summary.estimatedTaxKopecks += toSafeKopecksNumber(r.estimatedTaxKopecks);
		summary.payrollCostKopecks += toSafeKopecksNumber(r.payrollCostKopecks);
		summary.netContributionKopecks += netContribKop;
		if (netContribKop < 0) summary.lossVisitsCount += 1;
		if (r.hasSoftNegativeMaterials) summary.softNegativeVisitsCount += 1;
	}

	if (summary.netPaidKopecks > 0) {
		summary.averageMarginBps = Math.round(
			(summary.netContributionKopecks * 10000) / summary.netPaidKopecks,
		);
	}
	if (summary.totalChairMinutes > 0) {
		summary.chairHourContributionKopecks = Math.round(
			(summary.netContributionKopecks * 60) / summary.totalChairMinutes,
		);
	}

	const doctorIds = Array.from(
		new Set(econRows.map((r) => r.doctorUserId).filter((id): id is string => Boolean(id))),
	);
	const chairIds = Array.from(
		new Set(econRows.map((r) => r.chairId).filter((id): id is string => Boolean(id))),
	);

	const doctorUsers =
		doctorIds.length > 0
			? await tx
					.select({ id: users.id, fullName: users.fullName })
					.from(users)
					.where(and(eq(users.organizationId, organizationId), inArray(users.id, doctorIds)))
			: [];
	const clinicChairs =
		chairIds.length > 0
			? await tx
					.select({ id: chairs.id, name: chairs.name })
					.from(chairs)
					.where(and(eq(chairs.organizationId, organizationId), inArray(chairs.id, chairIds)))
			: [];

	const doctorNameById = new Map<string, string>(
		doctorUsers.map((u) => [u.id, u.fullName ?? "Врач"]),
	);
	const chairNameById = new Map<string, string>(
		clinicChairs.map((c) => [c.id, c.name ?? "Кресло"]),
	);

	const serviceByVisitId = new Map<
		string,
		{ serviceId: string; title: string; category: string }
	>();
	if ((groupBy === "category" || groupBy === "service") && econRows.length > 0) {
		const visitIds = econRows.map((r) => r.visitId);
		const visitItems = await tx
			.select({
				visitId: treatmentItems.visitId,
				serviceId: treatmentItems.serviceId,
				title: treatmentItems.title,
				category: serviceCatalogItems.category,
			})
			.from(treatmentItems)
			.leftJoin(
				serviceCatalogItems,
				eq(serviceCatalogItems.id, treatmentItems.serviceId),
			)
			.where(
				and(
					eq(treatmentItems.organizationId, organizationId),
					inArray(treatmentItems.visitId, visitIds),
				),
			);

		for (const item of visitItems) {
			if (!item.visitId || serviceByVisitId.has(item.visitId)) continue;
			serviceByVisitId.set(item.visitId, {
				serviceId: item.serviceId ?? item.title,
				title: item.title,
				category: item.category ?? "other",
			});
		}
	}

	const groupAcc = new Map<
		string,
		{
			label: string;
			visitsCount: number;
			chairMinutes: number;
			netPaidKopecks: number;
			netContributionKopecks: number;
		}
	>();

	for (const row of econRows) {
		let key = "unassigned";
		let label = "Без привязки";
		if (groupBy === "doctor") {
			key = row.doctorUserId ?? "no-doctor";
			label = row.doctorUserId
				? doctorNameById.get(row.doctorUserId) ?? "Врач"
				: "Без врача";
		} else if (groupBy === "chair") {
			key = row.chairId ?? "no-chair";
			label = row.chairId ? chairNameById.get(row.chairId) ?? "Кресло" : "Без кресла";
		} else if (groupBy === "category") {
			const svc = serviceByVisitId.get(row.visitId);
			key = svc?.category ?? "other";
			label = svc?.category ?? "Прочее";
		} else if (groupBy === "service") {
			const svc = serviceByVisitId.get(row.visitId);
			key = svc?.serviceId ?? "other";
			label = svc?.title ?? "Услуги визита";
		}

		const bucket = groupAcc.get(key) ?? {
			label,
			visitsCount: 0,
			chairMinutes: 0,
			netPaidKopecks: 0,
			netContributionKopecks: 0,
		};
		bucket.visitsCount += 1;
		bucket.chairMinutes += row.chairMinutes;
		bucket.netPaidKopecks += toSafeKopecksNumber(row.netPaidKopecks);
		bucket.netContributionKopecks += toSafeKopecksNumber(row.netContributionKopecks);
		groupAcc.set(key, bucket);
	}

	const breakdown: UnitEconomicsBreakdownRow[] = Array.from(groupAcc.entries())
		.map(([groupKey, b]) => ({
			groupKey,
			groupLabel: b.label,
			visitsCount: b.visitsCount,
			totalChairMinutes: b.chairMinutes,
			netPaidKopecks: b.netPaidKopecks,
			netContributionKopecks: b.netContributionKopecks,
			marginBps:
				b.netPaidKopecks > 0
					? Math.round((b.netContributionKopecks * 10000) / b.netPaidKopecks)
					: b.netContributionKopecks < 0
						? -10000
						: 0,
			chairHourContributionKopecks:
				b.chairMinutes > 0
					? Math.round((b.netContributionKopecks * 60) / b.chairMinutes)
					: 0,
		}))
		.sort((a, b) => b.netContributionKopecks - a.netContributionKopecks);

	return {
		summary,
		groupBy,
		breakdown,
		visits: econRows,
	};
}
