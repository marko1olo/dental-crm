import { and, eq, gte, inArray, sql } from "drizzle-orm";
import { kopecksToRubles, resolveValidIanaTimeZone, wallClockToUtcInTimeZone } from "@dental/shared";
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

function parseDecimalRubToKopecksBigInt(raw: string | number | null | undefined): bigint {
	if (raw == null) return 0n;
	const str = String(raw).trim();
	if (!str) return 0n;
	const match = /^(-)?(\d+)(?:\.(\d+))?$/.exec(str);
	if (!match) {
		throw new TypeError(`Invalid legacy ruble decimal string in cohortLtv: "${str}"`);
	}
	const neg = match[1] === "-";
	const whole = BigInt(match[2] ?? "0");
	const fracRaw = (match[3] ?? "").slice(0, 3).padEnd(3, "0");
	let kopecks = whole * 100n + BigInt(fracRaw.slice(0, 2));
	if (Number(fracRaw[2] ?? "0") >= 5) {
		kopecks += 1n;
	}
	return neg ? -kopecks : kopecks;
}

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
	branchId?: string | undefined,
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
		const cohortLocalTs = inClinicZone(patients.createdAt, cohortZone);
		const paymentLocalTs = inClinicZone(sql`coalesce(${payments.paidAt}, ${payments.createdAt})`, cohortZone);
		const cohortMonthBucket = sql`date_trunc('month', ${cohortLocalTs})`;
		// Calendar month difference strictly in clinic timezone (matching JS cohortAgeMonths).
		const monthOffsetExpr = sql<number>`greatest(0, ((extract(year from ${paymentLocalTs}) - extract(year from ${cohortLocalTs})) * 12 + (extract(month from ${paymentLocalTs}) - extract(month from ${cohortLocalTs})))::int)`;

		const branchPatientFilter = branchId ? eq(patients.homeClinicId, branchId) : sql`true`;
		const branchPaymentFilter = branchId ? eq(payments.clinicId, branchId) : sql`true`;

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
					branchPatientFilter,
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
					branchPaymentFilter,
				),
			)
			.where(
				and(
					eq(patients.organizationId, orgId),
					gte(patients.createdAt, ltvStartDate),
					isNotSandboxPatientSql(),
					branchPatientFilter,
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
		const legacyKopBig = parseDecimalRubToKopecksBigInt(row.legacyNetRub);
		paymentsMap.set(key, exactKopBig + legacyKopBig);
	}

	const cohortLtvJson: CohortLtvItem[] = cohortPatientsRaw.map((cohortRow) => {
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

			return item;
		});

	return { cohortLtvJson, cohortZone };
}
