import { kopecksToRubles, parseStrictFiniteNumber } from "@dental/shared";
import { and, eq, inArray, sql } from "drizzle-orm";
import type { TenantDb } from "../../db/client.js";
import { toBigIntKopecks } from "../../lib/moneyBigint.js";
import { withTenantReadCtx } from "../../db/rls.js";
import { listActiveOrganizationIds } from "../../db/tenantIterator.js";
import { payments, users, visitDiaries } from "../../db/schema.js";
import {
	isNotVoidedOrCancelledInvoicePaymentSql,
	paymentSignedFlowKopecksSql,
} from "../../db/paymentRefundSql.js";
import { isNotSandboxPaymentSql } from "../finance/trainingSandboxIsolation.js";
import {
	clinicTimeZone,
	inClinicZone,
	postgresKnowsTimeZone,
} from "../reports/managerReports.js";

/**
 * ЕДИНИЦА И ОТБОР ВЫРУЧКИ.
 *
 * Первичный источник суммы платежа — `payments.amount_kopecks` (`BIGINT`),
 * знак и защита от двойного вычета возвратов (`-X` + `refundedInPlace`) идут строго
 * через SSOT `paymentSignedFlowKopecksSql()` (`db/paymentRefundSql.ts`).
 * Sandbox-платежи и платежи по аннулированным счетам (`COALESCE(invoice_id, document_id)`)
 * исключаются из расчётов.
 */
/** @deprecated Используйте `inArray(payments.status, ["paid", "refunded"])` + `paymentSignedFlowKopecksSql()`. */
export const PAID_PAYMENTS_ONLY = eq(payments.status, "paid");

const PAYMENT_FLOW_STATUSES = ["paid", "refunded"] as const;

/**
 * Корзина выручки: месяц по часам клиники и сумма ОПЛАЧЕННЫХ платежей за него.
 * Согласно Мандату 8wy («Zero Mocks»), выдуманные множители 1.5/2/3 сняты.
 * `Month 1` остаётся: сумма оплаченных платежей корзины без множителей.
 */
export interface CohortRevenuePoint {
	readonly cohort: string;
	readonly "Month 1": number;
}

/**
 * Расчёт когортного LTV по всем указанным организациям.
 * Месяц когорты считается в часовом поясе клиники (Europe/Moscow, Europe/Samara и др.),
 * приведение к поясу выполняется через проверку postgresKnowsTimeZone.
 */
export async function computeCohortLtvAll(
	organizationIds: readonly string[],
	executor?: TenantDb,
) {
	const map = new Map<string, CohortRevenuePoint[]>();

	for (const organizationId of organizationIds) {
		const runForOrg = async (tx: TenantDb) => {
			const zone = await postgresKnowsTimeZone(
				await clinicTimeZone(organizationId, tx),
				tx,
			);
			// Выражение месяца объявлено ОДИН раз на SELECT, GROUP BY и ORDER BY.
			const monthBucket = sql`date_trunc('month', ${inClinicZone(payments.createdAt, zone)})`;

			const rows = await tx
				.select({
					month: sql<string>`to_char(${monthBucket}, 'YYYY-MM')`,
					totalKopecks: sql<string>`coalesce(sum(${paymentSignedFlowKopecksSql()}), 0)::bigint`,
				})
				.from(payments)
				.where(
					and(
						eq(payments.organizationId, organizationId),
						inArray(payments.status, [...PAYMENT_FLOW_STATUSES]),
						isNotSandboxPaymentSql(),
						isNotVoidedOrCancelledInvoicePaymentSql(organizationId),
					),
				)
				.groupBy(monthBucket)
				.orderBy(monthBucket);

			if (!rows.length) return;

			map.set(
				organizationId,
				rows.map((r) => ({
					cohort: r.month,
					"Month 1": kopecksToRubles(toBigIntKopecks(r.totalKopecks ?? 0n)),
				})),
			);
		};

		if (executor) {
			await runForOrg(executor);
		} else {
			await withTenantReadCtx(organizationId, runForOrg);
		}
	}

	return map;
}

/**
 * Строка прибыльности врача в том виде, в каком она ложится в
 * `bi_analytics_snapshots.doctor_profitability_json`.
 */
export interface DoctorProfitabilitySnapshotRow {
	readonly name: string;
	readonly revenue: number;
	readonly margin: number | null;
	readonly completionRate: number | null;
}

/**
 * Формирование строки доходности врача по реальным оплаченным суммам.
 * Выручка — число (number). Себестоимость и выдуманная маржа сняты (null)
 * в соответствии с Мандатом 8wy.
 */
export function doctorProfitabilityRow(
	name: string,
	totalRevenue: string | number | null,
): DoctorProfitabilitySnapshotRow {
	const revenue = parseStrictFiniteNumber(totalRevenue) ?? 0;

	return {
		name,
		revenue,
		margin: null,
		completionRate: null,
	};
}

/**
 * Расчёт доходности по врачам для всех клиник.
 * Строгая изоляция tenant: join дневника визита и врача только внутри organizationId платежа.
 */
export async function computeDoctorProfitabilityAll(
	organizationIds?: readonly string[],
	executor?: TenantDb,
): Promise<Map<string, DoctorProfitabilitySnapshotRow[]>> {
	if (organizationIds && organizationIds.length === 0) {
		return new Map();
	}

	const map = new Map<string, DoctorProfitabilitySnapshotRow[]>();

	const queryWithTx = async (tx: TenantDb, scopeOrgIds?: readonly string[]) => {
		const basePredicates = and(
			inArray(payments.status, [...PAYMENT_FLOW_STATUSES]),
			isNotSandboxPaymentSql(),
			isNotVoidedOrCancelledInvoicePaymentSql(),
		);
		const whereClause = scopeOrgIds
			? and(basePredicates, inArray(payments.organizationId, [...scopeOrgIds]))
			: basePredicates;
		const rows = await tx
			.select({
				organizationId: payments.organizationId,
				doctorId: visitDiaries.doctorId,
				doctorName: users.fullName,
				totalRevenueKopecks: sql<string>`coalesce(sum(${paymentSignedFlowKopecksSql()}), 0)::bigint`,
			})
			.from(payments)
			.leftJoin(
				visitDiaries,
				and(
					eq(payments.visitId, visitDiaries.visitId),
					eq(visitDiaries.organizationId, payments.organizationId),
				),
			)
			.leftJoin(
				users,
				and(
					eq(visitDiaries.doctorId, users.id),
					eq(users.organizationId, payments.organizationId),
				),
			)
			.where(whereClause)
			.groupBy(payments.organizationId, visitDiaries.doctorId, users.fullName);

		for (const r of rows) {
			if (!r.organizationId) continue;
			if (!map.has(r.organizationId)) {
				map.set(r.organizationId, []);
			}
			map.get(r.organizationId)?.push(
				doctorProfitabilityRow(
					r.doctorName ?? "Врач не указан",
					kopecksToRubles(toBigIntKopecks(r.totalRevenueKopecks ?? 0n)),
				),
			);
		}
	};

	if (executor) {
		await queryWithTx(executor, organizationIds);
		return map;
	}

	const targetOrgIds = organizationIds ?? (await listActiveOrganizationIds());

	for (const orgId of targetOrgIds) {
		await withTenantReadCtx(orgId, (tx) => queryWithTx(tx, [orgId]));
	}

	return map;
}
