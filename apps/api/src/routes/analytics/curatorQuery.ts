import { and, asc, desc, eq, inArray, sql } from "drizzle-orm";
import { requireSafeKopecksNumber } from "../../core/safeJson.js";
import { withTenantReadCtx, type TenantDb } from "../../db/rls.js";
import {
	isNotVoidedOrCancelledInvoicePaymentSql,
	paymentSignedExactFlowKopecksSql,
	paymentSignedLegacyFlowRubSql,
} from "../../db/paymentRefundSql.js";
import { installmentContracts, patients, payments, treatmentPlans, users } from "../../db/schema.js";
import { calculateCuratorMetrics, kopecksToRubles } from "@dental/shared";
import {
	fetchRoleMatrixOverrides,
	roleHasPermissionWithOverrides,
} from "../../security/permissionsModules/index.js";
import { buildCuratorQueueItem } from "./curatorQueueBuilder.js";
import { parseStrictBigIntKopecks } from "./executiveDoctorsQuery.js";
import type { CuratorStaffUser } from "./curatorTypes.js";
import {
	isNotSandboxPatientSql,
	isNotSandboxPaymentSql,
} from "../../services/finance/trainingSandboxIsolation.js";

const CURATOR_ASSIGNEE_BASE_ROLES = new Set([
	"curator",
	"senior_admin",
	"administrator",
	"manager",
	"admin",
	"owner",
]);

/**
 * Strict BigInt parser for PostgreSQL numeric ruble strings (e.g. "123.4500000000000000")
 * without IEEE-754 float conversion. Rounds half away from zero to exact kopecks.
 */
export function parseStrictDecimalRubToKopecksBigInt(value: unknown, fieldLabel: string): bigint {
	if (value === null || value === undefined) return 0n;
	// Never accept raw bigint as rubles: PG18 bigint columns in DENTE are kopecks, so * 100n would corrupt them.
	if (typeof value === "bigint") {
		throw new TypeError(`Ожидалась строка/число рублей (не bigint копеек) для «${fieldLabel}»`);
	}
	const rawStr = typeof value === "number"
		? (Number.isFinite(value) ? value.toString() : (() => { throw new RangeError(`Недопустимое значение рублей для «${fieldLabel}»: ${String(value)}`); })())
		: typeof value === "string"
			? value.trim()
			: (() => { throw new TypeError(`Ожидалась числовая строка рублей для «${fieldLabel}», получено: ${String(value)}`); })();
	if (rawStr.length === 0) return 0n;
	const match = /^([+-])?(\d+)(?:\.(\d+))?$/.exec(rawStr);
	if (!match) {
		throw new TypeError(`Некорректная строка рублей для «${fieldLabel}»: «${rawStr}»`);
	}
	const sign = match[1] === "-" ? -1n : 1n;
	const whole = BigInt(match[2] ?? "0");
	const fracRaw = match[3] ?? "";
	const fracTwo = fracRaw.slice(0, 2).padEnd(2, "0");
	const remainderFirstDigit = fracRaw.length > 2 ? fracRaw.charCodeAt(2) - 48 : 0;
	let kopecksAbs = whole * 100n + BigInt(fracTwo);
	if (remainderFirstDigit >= 5) {
		kopecksAbs += 1n;
	}
	return kopecksAbs === 0n ? 0n : sign * kopecksAbs;
}

export async function fetchCuratorAnalyticsPayload(
	orgId: string,
	options?: { queueLimit?: number; queueOffset?: number },
	executor?: TenantDb,
) {
	const queueOffset = Math.max(0, options?.queueOffset ?? 0);
	const queueLimit = Math.max(1, Math.min(1000, options?.queueLimit ?? 500));
	const scanLimit = Math.min(2000, Math.max(queueOffset + queueLimit, 500));

	const runQuery = async (tx: TenantDb) => {
			const staffRows = await tx
				.select({
					id: users.id,
					fullName: users.fullName,
					role: users.role,
					isActive: users.isActive,
				})
				.from(users)
				.where(eq(users.organizationId, orgId))
				.orderBy(asc(users.createdAt), asc(users.id));
			const overrides = await fetchRoleMatrixOverrides(orgId, tx);
			const totalCountRows = await tx
				.select({ count: sql<number>`count(*)::int` })
				.from(treatmentPlans)
				.innerJoin(patients, and(eq(treatmentPlans.patientId, patients.id), eq(patients.organizationId, orgId)))
				.where(and(eq(treatmentPlans.organizationId, orgId), isNotSandboxPatientSql()));
			const rawPlanRows = await tx
				.select({
					id: treatmentPlans.id,
					name: treatmentPlans.name,
					status: treatmentPlans.status,
					alternativeTier: treatmentPlans.alternativeTier,
					totalPriceKopecks: treatmentPlans.totalPriceKopecks,
					planDiscountKopecks: treatmentPlans.planDiscountKopecks,
					totalPrice: treatmentPlans.totalPrice,
					createdAt: treatmentPlans.createdAt,
					patientId: treatmentPlans.patientId,
					doctorId: treatmentPlans.doctorId,
					patientFullName: patients.fullName,
					patientPhone: patients.phone,
					patientEmail: patients.email,
					patientAdminProfile: patients.administrativeProfile,
				})
				.from(treatmentPlans)
				.innerJoin(patients, and(eq(treatmentPlans.patientId, patients.id), eq(patients.organizationId, orgId)))
				.where(and(eq(treatmentPlans.organizationId, orgId), isNotSandboxPatientSql()))
				.orderBy(desc(treatmentPlans.createdAt), desc(treatmentPlans.id))
				.limit(scanLimit + 1);

			const totalCount = Number(totalCountRows[0]?.count ?? rawPlanRows.length);
			const truncated = rawPlanRows.length > scanLimit || totalCount > scanLimit;
			const planRows = rawPlanRows.slice(0, scanLimit);
			const planIds = planRows.map((p) => p.id);

			// PLN-05 [SEV-1]: Учет оплат строго по planIds загруженного окна, без полного скана истории клиники.
			const directRows =
				planIds.length > 0
					? await tx
							.select({
								planId: payments.documentId,
								exactNetKopecks: sql<number>`coalesce(sum(${paymentSignedExactFlowKopecksSql()}), 0)::bigint`,
								legacyNetRub: sql<string>`coalesce(sum(${paymentSignedLegacyFlowRubSql()}), 0)::text`,
							})
							.from(payments)
							.where(
								and(
									eq(payments.organizationId, orgId),
									inArray(payments.status, ["paid", "refunded"]),
									isNotSandboxPaymentSql(),
									isNotVoidedOrCancelledInvoicePaymentSql(orgId),
									inArray(payments.documentId, planIds),
								),
							)
							.groupBy(payments.documentId)
					: [];

			const installmentRows =
				planIds.length > 0
					? await tx
							.select({
								planId: installmentContracts.treatmentPlanId,
								exactPaidKopecks: sql<number>`coalesce(sum(coalesce(${installmentContracts.paidAmountKopecks}, 0)), 0)::bigint`,
								legacyPaidRub: sql<string>`'0'`,
							})
							.from(installmentContracts)
							.where(
								and(
									eq(installmentContracts.organizationId, orgId),
									inArray(installmentContracts.treatmentPlanId, planIds),
								),
							)
							.groupBy(installmentContracts.treatmentPlanId)
					: [];

			return {
				staffList: staffRows,
				overrides,
				plans: planRows,
				directPlanPayments: directRows,
				installmentPlanPayments: installmentRows,
				totalCount,
				truncated,
			};
		};

	const {
		staffList,
		overrides,
		plans,
		directPlanPayments,
		installmentPlanPayments,
		totalCount,
		truncated,
	} = executor ? await runQuery(executor) : await withTenantReadCtx(orgId, runQuery);

	const curatorUsers: CuratorStaffUser[] = staffList
		.filter((u) => {
			if (!u.isActive) return false;
			const role = u.role.toLowerCase().trim();
			if (CURATOR_ASSIGNEE_BASE_ROLES.has(role)) return true;
			const hasAnalyticsRead = roleHasPermissionWithOverrides(role, "analytics.read", overrides);
			const hasClinicalRead = roleHasPermissionWithOverrides(role, "clinical.read", overrides);
			const hasScheduleWrite = roleHasPermissionWithOverrides(role, "schedule.write", overrides);
			const hasPatientsWrite = roleHasPermissionWithOverrides(role, "patients.write", overrides);
			return hasClinicalRead && (hasAnalyticsRead || (hasScheduleWrite && hasPatientsWrite));
		})
		.map((u) => ({ id: u.id, fullName: u.fullName, role: u.role }));

	// Суммируем direct + installment в точном BigInt ДО любого клампа, чтобы отрицательные возвраты не терялись.
	const planPaymentKopecksBigMap = new Map<string, bigint>();
	for (const p of directPlanPayments) {
		if (p.planId) {
			const exactKop =
				p.exactNetKopecks == null
					? 0n
					: parseStrictBigIntKopecks(p.exactNetKopecks, "curator.directExactNetKopecks");
			const legacyKop = parseStrictDecimalRubToKopecksBigInt(p.legacyNetRub, "curator.directLegacyNetRub");
			planPaymentKopecksBigMap.set(
				p.planId,
				(planPaymentKopecksBigMap.get(p.planId) ?? 0n) + exactKop + legacyKop,
			);
		}
	}
	for (const p of installmentPlanPayments) {
		if (p.planId) {
			const exactKop =
				p.exactPaidKopecks == null
					? 0n
					: parseStrictBigIntKopecks(p.exactPaidKopecks, "curator.installmentExactPaidKopecks");
			const legacyKop = parseStrictDecimalRubToKopecksBigInt(p.legacyPaidRub, "curator.installmentLegacyPaidRub");
			planPaymentKopecksBigMap.set(
				p.planId,
				(planPaymentKopecksBigMap.get(p.planId) ?? 0n) + exactKop + legacyKop,
			);
		}
	}

	const planPaymentKopecksMap = new Map<string, number>();
	const planPaymentMap = new Map<string, number>();
	for (const [planId, kopBig] of planPaymentKopecksBigMap) {
		const safeKop = requireSafeKopecksNumber(kopBig, "curator.planPaymentKopecks");
		planPaymentKopecksMap.set(planId, safeKop);
		planPaymentMap.set(planId, kopecksToRubles(safeKop));
	}

	const doctorMap = new Map(staffList.map((u) => [u.id, u.fullName]));
	// Детерминированное назначение: только активный сотрудник с ролью curator (по ORDER BY createdAt, id), иначе null.
	const defaultCurator: CuratorStaffUser | null =
		curatorUsers.find((u) => u.role.toLowerCase().trim() === "curator") ?? null;

	const allQueueItems = plans.map((plan) =>
		buildCuratorQueueItem(plan, planPaymentMap, doctorMap, defaultCurator, planPaymentKopecksMap),
	);
	const overallMetrics = calculateCuratorMetrics(allQueueItems, "all", "Все кураторы");
	const perCuratorMetrics = curatorUsers.map((cur) =>
		calculateCuratorMetrics(allQueueItems, cur.id, cur.fullName),
	);
	const queueItems = allQueueItems.slice(queueOffset, queueOffset + queueLimit);

	return {
		curators: curatorUsers,
		overallMetrics,
		perCuratorMetrics,
		queue: queueItems,
		totalCount,
		truncated,
	};
}
