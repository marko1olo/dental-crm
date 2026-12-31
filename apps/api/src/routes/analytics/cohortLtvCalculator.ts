import { and, eq, gte, inArray, sql } from "drizzle-orm";
import { kopecksToRubles, resolveValidIanaTimeZone, rublesToKopecks, wallClockToUtcInTimeZone } from "@dental/shared";
import { DEFAULT_CLINIC_TIMEZONE, getClinicWallClockParts } from "@dental/shared/time/clinicTime";
import { requireSafeKopecksNumber } from "../../core/safeJson.js";
import { withTenantReadCtx, type TenantDb } from "../../db/rls.js";
import {
	isNotVoidedOrCancelledInvoicePaymentSql,
	paymentSignedExactFlowKopecksSql,
	paymentSignedLegacyFlowRubSql,
} from "../../db/paymentRefundSql.js";
import { patients, payments } from "../../db/schema.js";
import {
	clinicTimeZone,
	inClinicZone,
	postgresKnowsTimeZone,
} from "../../services/reports/managerReports.js";
import { parseStrictBigIntKopecks } from "./executiveDoctorsQuery.js";
import { RU_MONTHS } from "./types.js";
import {
	isNotSandboxPatientSql,
	isNotSandboxPaymentSql,
} from "../../services/finance/trainingSandboxIsolation.js";

export interface CohortLtvItem {
	cohort: string;
	"Month 1"?: number | undefined;
	"Month 12"?: number | undefined;
	[key: string]: string | number | undefined;
}

export interface CohortCalculationResult {
	cohortLtvJson: CohortLtvItem[];
	cohortZone: string | null;
}

export async function calculateCohortLtv(
	orgId: string,
	now: Date = new Date(),
	executor?: TenantDb,
): Promise<CohortCalculationResult> {
	const runInTx = async (tx: TenantDb) => {
		const rawClinicTz = await clinicTimeZone(orgId, tx);
		const resolvedClinicTz = resolveValidIanaTimeZone(rawClinicTz, DEFAULT_CLINIC_TIMEZONE);
		const wallNow = getClinicWallClockParts(now, resolvedClinicTz);
		const ltvStartAnchor = new Date(Date.UTC(wallNow.year, wallNow.month - 1 - 12, wallNow.day));
		const ltvStartYmd = `${String(ltvStartAnchor.getUTCFullYear()).padStart(4, "0")}-${String(ltvStartAnchor.getUTCMonth() + 1).padStart(2, "0")}-${String(ltvStartAnchor.getUTCDate()).padStart(2, "0")}`;
		const ltvStartDate =
			wallClockToUtcInTimeZone(ltvStartYmd, 0, 0, resolvedClinicTz) ??
			new Date(now.getTime() - 365 * 86_400_000);

		const cohortZone = await postgresKnowsTimeZone(rawClinicTz, tx);
		const cohortMonthBucket = sql`date_trunc('month', ${inClinicZone(patients.createdAt, cohortZone)})`;
		const monthOffsetExpr = sql<number>`greatest(0, (date_part('year', age(coalesce(${payments.paidAt}, ${payments.createdAt}), ${patients.createdAt})) * 12 + date_part('month', age(coalesce(${payments.paidAt}, ${payments.createdAt}), ${patients.createdAt})))::int)`;

		const cohortPatientsRaw = await tx
			.select({
				cohortMonth: sql<string>`to_char(${cohortMonthBucket}, 'YYYY-MM')`,
				patientCount: sql<number>`count(distinct ${patients.id})::int`,
			})
			.from(patients)
			.where(
				and(
					eq(patients.organizationId, orgId),
					gte(patients.createdAt, ltvStartDate),
					isNotSandboxPatientSql(),
				),
			)
			.groupBy(cohortMonthBucket)
			.orderBy(cohortMonthBucket);

		const cohortPaymentsRaw = await tx
			.select({
				cohortMonth: sql<string>`to_char(${cohortMonthBucket}, 'YYYY-MM')`,
				monthOffset: monthOffsetExpr,
				exactNetKopecks: sql<number>`coalesce(sum(${paymentSignedExactFlowKopecksSql()}), 0)::bigint`,
				legacyNetRub: sql<string>`coalesce(sum(${paymentSignedLegacyFlowRubSql()}), 0)`,
			})
			.from(patients)
			.innerJoin(
				payments,
				and(
					eq(payments.patientId, patients.id),
					eq(payments.organizationId, orgId),
					inArray(payments.status, ["paid", "refunded"]),
					isNotSandboxPaymentSql(),
					isNotVoidedOrCancelledInvoicePaymentSql(orgId),
				),
			)
			.where(
				and(
					eq(patients.organizationId, orgId),
					gte(patients.createdAt, ltvStartDate),
					isNotSandboxPatientSql(),
				),
			)
			.groupBy(cohortMonthBucket, monthOffsetExpr);

		return { cohortZone, resolvedClinicTz, wallNow, cohortPatientsRaw, cohortPaymentsRaw };
	};

	const { cohortZone, wallNow, cohortPatientsRaw, cohortPaymentsRaw } = executor
		? await runInTx(executor)
		: await withTenantReadCtx(orgId, runInTx);

	const paymentsMap = new Map<string, bigint>();
	for (const row of cohortPaymentsRaw) {
		const cm = row.cohortMonth;
		if (!cm) continue;
		const offset = Number(row.monthOffset || 0);
		const key = `${cm}:${offset}`;
		const exactKopBig =
			row.exactNetKopecks == null
				? 0n
				: parseStrictBigIntKopecks(row.exactNetKopecks, "cohortLtv.exactNetKopecks");
		const legacyKopBig = BigInt(rublesToKopecks(Number(row.legacyNetRub || 0)));
		paymentsMap.set(key, exactKopBig + legacyKopBig);
	}

	const cohortLtvJson: CohortLtvItem[] = cohortPatientsRaw
		.slice(-6)
		.map((cohortRow) => {
			const key = cohortRow.cohortMonth;
			const patientCount = Math.max(1, Number(cohortRow.patientCount || 1));
			const [yearStr, monthStr] = key.split("-");
			const yearNum = yearStr ? parseInt(yearStr, 10) : wallNow.year;
			const monthIdx = monthStr ? parseInt(monthStr, 10) - 1 : 0;
			const label: string =
				monthIdx >= 0 && monthIdx < RU_MONTHS.length
					? (RU_MONTHS[monthIdx] ?? key)
					: key;

			// Честный возраст когорты в месяцах (в часовом поясе клиники)
			const cohortAgeMonths = Math.max(
				1,
				(wallNow.year - yearNum) * 12 + (wallNow.month - 1 - monthIdx) + 1,
			);
			const maxMaturedMonth = Math.min(12, cohortAgeMonths);

			const item: CohortLtvItem = {
				cohort: label,
			};

			// Заполняем накопительный LTV ТОЛЬКО для фактически наступивших месяцев
			let cumulativeKopecks = 0n;
			for (let m = 1; m <= maxMaturedMonth; m++) {
				const offset = m - 1;
				const periodKopecks = paymentsMap.get(`${key}:${offset}`) ?? 0n;
				cumulativeKopecks += periodKopecks;
				const safeCumulativeKop = requireSafeKopecksNumber(
					cumulativeKopecks,
					"cohortLtv.cumulativeKopecks",
				);
				const avgKopecks = Math.round(safeCumulativeKop / patientCount);
				const ltvRub = kopecksToRubles(avgKopecks);
				item[`Month ${m}`] = ltvRub;
			}

			if (item["Month 12"] === undefined) {
				const lastMaturedVal = item[`Month ${maxMaturedMonth}`];
				if (typeof lastMaturedVal === "number") {
					item["Month 12"] = lastMaturedVal;
				}
			}

			return item;
		});

	return { cohortLtvJson, cohortZone };
}
