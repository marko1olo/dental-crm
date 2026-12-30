/**
 * financialTimeseriesBuilder.ts — Временные ряды выручки, притока ДДС, расходов и чистой прибыли (F9-B).
 * Все денежные величины строго в целых копейках (*Kopecks) + previousPeriodKopecks для сравнения с прошлым периодом.
 */

import {
	classifyPaymentFlowRecord,
	formatDateKeyInTimeZone,
} from "@dental/shared";
import { and, asc, eq, gt, gte, inArray, lte, sql } from "drizzle-orm";
import {
	findIssuedRefundDocumentPaymentIds,
	findPairedRefundOriginalPaymentIds,
	isNotVoidedOrCancelledInvoicePaymentSql,
} from "../../../db/paymentRefundSql.js";
import type { TenantDb } from "../../../db/rls.js";
import { cashOperations, payments } from "../../../db/schema.js";
import { isNotSandboxPaymentSql } from "../../finance/trainingSandboxIsolation.js";

export type FinancialTimeseriesGranularity = "day" | "week" | "month";

export interface FinancialTimeseriesPoint {
	readonly bucketKey: string;
	readonly label: string;
	readonly revenueKopecks: number;
	readonly cashInflowKopecks: number;
	readonly depositRealizedKopecks: number;
	readonly expensesKopecks: number;
	readonly netProfitKopecks: number;
	readonly previousPeriodKopecks: number;
	readonly paymentsCount: number;
}

export function resolveDefaultTimeseriesGranularity(
	from: Date,
	to: Date,
	requested?: FinancialTimeseriesGranularity | undefined,
): FinancialTimeseriesGranularity {
	if (requested) return requested;
	const spanDays = Math.max(1, Math.ceil((to.getTime() - from.getTime()) / (24 * 60 * 60 * 1000)));
	if (spanDays <= 45) return "day";
	if (spanDays <= 180) return "week";
	return "month";
}

function formatUtcCalendarDate(dt: Date): string {
	const y = dt.getUTCFullYear();
	const m = String(dt.getUTCMonth() + 1).padStart(2, "0");
	const d = String(dt.getUTCDate()).padStart(2, "0");
	return `${y}-${m}-${d}`;
}

function addDaysToIsoDate(isoDate: string, days: number): string {
	const [yStr, mStr, dStr] = isoDate.split("-");
	const dt = new Date(Date.UTC(Number(yStr), Number(mStr) - 1, Number(dStr) + days));
	return formatUtcCalendarDate(dt);
}

function weekStartIso(isoDate: string): string {
	const [yStr, mStr, dStr] = isoDate.split("-");
	const dt = new Date(Date.UTC(Number(yStr), Number(mStr) - 1, Number(dStr)));
	const day = dt.getUTCDay(); // 0=Sun..6=Sat
	const diff = day === 0 ? -6 : 1 - day;
	dt.setUTCDate(dt.getUTCDate() + diff);
	return formatUtcCalendarDate(dt);
}

function resolveBucketKey(isoDate: string, granularity: FinancialTimeseriesGranularity): string {
	if (granularity === "day") return isoDate;
	if (granularity === "week") return weekStartIso(isoDate);
	return isoDate.slice(0, 7);
}

function formatBucketLabel(bucketKey: string, granularity: FinancialTimeseriesGranularity): string {
	if (granularity === "month") {
		const [y, m] = bucketKey.split("-");
		return `${m}.${y}`;
	}
	const [y, m, d] = bucketKey.split("-");
	if (granularity === "week") {
		return `нед. ${d}.${m}`;
	}
	return `${d}.${m}.${y}`;
}

function addMonthsToYm(ym: string, months: number): string {
	const [yStr, mStr] = ym.split("-");
	const dt = new Date(Date.UTC(Number(yStr), Number(mStr) - 1 + months, 1));
	const y = dt.getUTCFullYear();
	const m = String(dt.getUTCMonth() + 1).padStart(2, "0");
	return `${y}-${m}`;
}

function enumerateBuckets(
	fromIso: string,
	toIso: string,
	granularity: FinancialTimeseriesGranularity,
): string[] {
	const buckets: string[] = [];
	const seen = new Set<string>();
	if (granularity === "month") {
		let ym = fromIso.slice(0, 7);
		const endYm = toIso.slice(0, 7);
		let safety = 0;
		while (ym <= endYm && safety < 1200) {
			safety += 1;
			if (!seen.has(ym)) {
				seen.add(ym);
				buckets.push(ym);
			}
			ym = addMonthsToYm(ym, 1);
		}
		return buckets;
	}
	if (granularity === "week") {
		let cursor = weekStartIso(fromIso);
		const endWeek = weekStartIso(toIso);
		let safety = 0;
		while (cursor <= endWeek && safety < 2600) {
			safety += 1;
			if (!seen.has(cursor)) {
				seen.add(cursor);
				buckets.push(cursor);
			}
			cursor = addDaysToIsoDate(cursor, 7);
		}
		return buckets;
	}
	let cursor = fromIso;
	let safety = 0;
	while (cursor <= toIso && safety < 1500) {
		safety += 1;
		const key = resolveBucketKey(cursor, granularity);
		if (!seen.has(key)) {
			seen.add(key);
			buckets.push(key);
		}
		cursor = addDaysToIsoDate(cursor, 1);
	}
	return buckets;
}

export async function buildFinancialTimeseries(
	tx: TenantDb,
	params: {
		organizationId: string;
		from: Date;
		to: Date;
		timeZone: string;
		granularity?: FinancialTimeseriesGranularity | undefined;
	},
): Promise<{
	granularity: FinancialTimeseriesGranularity;
	timeseries: FinancialTimeseriesPoint[];
}> {
	const { organizationId, from, to, timeZone } = params;
	const granularity = resolveDefaultTimeseriesGranularity(from, to, params.granularity);

	const rawFromIso = formatDateKeyInTimeZone(from, timeZone);
	const toIso = formatDateKeyInTimeZone(to, timeZone);

	// HM-01: При «Всё время» (from <= 1971-01-01) ограничиваем левую границу фактическим первым
	// платежом/расходом организации (или 395 днями), чтобы не плодить 56 пустых лет и не терять
	// актуальные точки 2026 года.
	let effectiveFrom = from;
	const paymentTimestamp = sql`coalesce(${payments.paidAt}, ${payments.createdAt})`;
	if (rawFromIso <= "1971-01-01") {
		const [earliestRow] = await tx
			.select({
				minPaid: sql<Date | string | null>`min(${paymentTimestamp})`,
			})
			.from(payments)
			.where(
				and(
					eq(payments.organizationId, organizationId),
					inArray(payments.status, ["paid", "refunded"]),
					gte(paymentTimestamp, from),
					lte(paymentTimestamp, to),
					isNotSandboxPaymentSql(),
					isNotVoidedOrCancelledInvoicePaymentSql(organizationId),
				),
			);
		const fallbackFrom = new Date(to.getTime() - 395 * 24 * 60 * 60 * 1000);
		const rawMin = earliestRow?.minPaid;
		const parsedMin =
			rawMin instanceof Date
				? rawMin
				: typeof rawMin === "string" && rawMin.length > 0
					? new Date(rawMin)
					: null;
		if (parsedMin && !Number.isNaN(parsedMin.getTime()) && parsedMin <= to) {
			effectiveFrom = parsedMin < fallbackFrom ? parsedMin : fallbackFrom;
		} else {
			effectiveFrom = fallbackFrom;
		}
		if (effectiveFrom < from) {
			effectiveFrom = from;
		}
	}

	const durationMs = Math.max(24 * 60 * 60 * 1000, to.getTime() - effectiveFrom.getTime() + 1);
	const prevTo = new Date(effectiveFrom.getTime() - 1);
	const prevFrom = new Date(prevTo.getTime() - durationMs + 1);

	const fromIso = formatDateKeyInTimeZone(effectiveFrom, timeZone);
	const prevFromIso = formatDateKeyInTimeZone(prevFrom, timeZone);
	const prevToIso = formatDateKeyInTimeZone(prevTo, timeZone);

	const currentBucketKeys = enumerateBuckets(fromIso, toIso, granularity);
	const previousBucketKeys = enumerateBuckets(prevFromIso, prevToIso, granularity);
	const allExpenses = await tx
		.select({
			amountKopecks: cashOperations.amountKopecks,
			createdAt: cashOperations.createdAt,
			metadata: cashOperations.metadata,
		})
		.from(cashOperations)
		.where(
			and(
				eq(cashOperations.organizationId, organizationId),
				eq(cashOperations.operationType, "expense"),
				sql`coalesce(${cashOperations.metadata}->>'isRefund', 'false') != 'true'`,
				sql`coalesce(${cashOperations.metadata}->>'isAnnulled', 'false') != 'true'`,
				sql`coalesce(${cashOperations.metadata}->>'isStorno', 'false') != 'true'`,
				sql`${cashOperations.metadata}->>'refundId' IS NULL`,
				sql`coalesce(${cashOperations.metadata}->>'type', '') != 'income_return'`,
				sql`NOT EXISTS (
					SELECT 1 FROM cash_operations AS st
					WHERE st.organization_id = ${organizationId}
						AND (st.metadata->>'isStorno') = 'true'
						AND (
							(st.metadata->>'originalCashOperationId') = "cash_operations"."id"::text
							OR (st.metadata->>'annulledCashOperationId') = "cash_operations"."id"::text
						)
				)`,
				sql`COALESCE((${cashOperations.metadata}->>'expenseDate')::date, (${cashOperations.createdAt} AT TIME ZONE COALESCE(${timeZone}, 'Europe/Moscow'))::date) >= ${prevFromIso}::date`,
				sql`COALESCE((${cashOperations.metadata}->>'expenseDate')::date, (${cashOperations.createdAt} AT TIME ZONE COALESCE(${timeZone}, 'Europe/Moscow'))::date) <= ${toIso}::date`,
			),
		);

	type MutableBucket = {
		revenueKopecks: number;
		cashInflowKopecks: number;
		depositRealizedKopecks: number;
		expensesKopecks: number;
		paymentsCount: number;
	};

	const currentMap = new Map<string, MutableBucket>();
	for (const k of currentBucketKeys) {
		currentMap.set(k, {
			revenueKopecks: 0,
			cashInflowKopecks: 0,
			depositRealizedKopecks: 0,
			expensesKopecks: 0,
			paymentsCount: 0,
		});
	}
	const prevRevenueMap = new Map<string, number>();
	for (const k of previousBucketKeys) {
		prevRevenueMap.set(k, 0);
	}

	// Читаем платежи keyset-батчами (по id ASC LIMIT 1000) без усечения сумм и риска OOM на 4 ГБ ОЗУ.
	const PAYMENTS_KEYSET_BATCH_SIZE = 1000;
	let lastPaymentId: string | null = null;
	while (true) {
		const batch = await tx
			.select({
				id: payments.id,
				amountKopecks: payments.amountKopecks,
				method: payments.method,
				status: payments.status,
				fiscalReceipt: payments.fiscalReceipt,
				paidAt: payments.paidAt,
				createdAt: payments.createdAt,
			})
			.from(payments)
			.where(
				and(
					eq(payments.organizationId, organizationId),
					inArray(payments.status, ["paid", "refunded"]),
					gte(paymentTimestamp, prevFrom),
					lte(paymentTimestamp, to),
					isNotSandboxPaymentSql(),
					isNotVoidedOrCancelledInvoicePaymentSql(organizationId),
					lastPaymentId ? gt(payments.id, lastPaymentId) : sql`true`,
				),
			)
			.orderBy(asc(payments.id))
			.limit(PAYMENTS_KEYSET_BATCH_SIZE);

		if (batch.length === 0) break;

		const positiveRefundedCandidateIds = batch
			.filter(
				(p) =>
					p.status === "refunded" &&
					Number(p.amountKopecks ?? 0) > 0 &&
					!(
						p.fiscalReceipt !== null &&
						typeof p.fiscalReceipt === "object" &&
						Reflect.get(p.fiscalReceipt, "operationType") === "income_return"
					),
			)
			.map((p) => p.id);
		const pairedRefundParentIds =
			positiveRefundedCandidateIds.length > 0
				? await findPairedRefundOriginalPaymentIds(tx, organizationId, positiveRefundedCandidateIds)
				: new Set<string>();
		const issuedRefundDocPaymentIds =
			positiveRefundedCandidateIds.length > 0
				? await findIssuedRefundDocumentPaymentIds(tx, organizationId, positiveRefundedCandidateIds)
				: new Set<string>();

		for (const p of batch) {
			const dt = p.paidAt ?? p.createdAt;
			const dateIso = formatDateKeyInTimeZone(dt, timeZone);
			const isAdvanceTopup =
				p.fiscalReceipt !== null &&
				typeof p.fiscalReceipt === "object" &&
				(Reflect.get(p.fiscalReceipt, "calculationMethod") === "advance" ||
					Reflect.get(p.fiscalReceipt, "isPersonalAdvanceTopup") === true);

			const isPositiveRefundedCandidate =
				p.status === "refunded" &&
				Number(p.amountKopecks ?? 0) > 0 &&
				!(
					p.fiscalReceipt !== null &&
					typeof p.fiscalReceipt === "object" &&
					Reflect.get(p.fiscalReceipt, "operationType") === "income_return"
				);
			const hasInPlaceFlag =
				p.fiscalReceipt !== null &&
				typeof p.fiscalReceipt === "object" &&
				Reflect.get(p.fiscalReceipt, "refundedInPlace") === true;

			const flow =
				isPositiveRefundedCandidate && pairedRefundParentIds.has(p.id)
					? {
							kind: "payment" as const,
							signedKopecks: BigInt(Math.max(0, Number(p.amountKopecks ?? 0))),
						}
					: isPositiveRefundedCandidate &&
						  (hasInPlaceFlag || issuedRefundDocPaymentIds.has(p.id))
						? {
								kind: "ignored" as const,
								signedKopecks: 0n,
							}
						: classifyPaymentFlowRecord(p, "flow");
			if (flow.kind === "ignored") continue;

			const signedKop = Number(flow.signedKopecks);
			const isDepositMethod =
				p.method === "family_wallet" ||
				p.method === "certificate" ||
				p.method === "other" ||
				String(p.method) === "deposit" ||
				String(p.method) === "advance";

			const bucketKey = resolveBucketKey(dateIso, granularity);
			if (dateIso >= fromIso && dateIso <= toIso) {
				let acc = currentMap.get(bucketKey);
				if (!acc) {
					acc = {
						revenueKopecks: 0,
						cashInflowKopecks: 0,
						depositRealizedKopecks: 0,
						expensesKopecks: 0,
						paymentsCount: 0,
					};
					currentMap.set(bucketKey, acc);
					currentBucketKeys.push(bucketKey);
					currentBucketKeys.sort();
				}
				if (!isAdvanceTopup) {
					acc.revenueKopecks += signedKop;
					if (isDepositMethod) {
						acc.depositRealizedKopecks += signedKop;
					} else {
						acc.cashInflowKopecks += signedKop;
					}
				} else {
					acc.cashInflowKopecks += signedKop;
				}
				if (flow.kind === "payment") {
					acc.paymentsCount += 1;
				}
			} else if (dateIso >= prevFromIso && dateIso <= prevToIso) {
				if (!isAdvanceTopup) {
					prevRevenueMap.set(bucketKey, (prevRevenueMap.get(bucketKey) ?? 0) + signedKop);
				}
			}
		}

		if (batch.length < PAYMENTS_KEYSET_BATCH_SIZE) break;
		const lastRow = batch[batch.length - 1];
		if (!lastRow) break;
		lastPaymentId = lastRow.id;
	}

	for (const exp of allExpenses) {
		const metaDate =
			exp.metadata && typeof exp.metadata === "object"
				? Reflect.get(exp.metadata, "expenseDate")
				: undefined;
		const dateIso =
			typeof metaDate === "string" && /^\d{4}-\d{2}-\d{2}/.test(metaDate)
				? metaDate.slice(0, 10)
				: formatDateKeyInTimeZone(exp.createdAt, timeZone);
		if (dateIso < fromIso || dateIso > toIso) continue;
		const bucketKey = resolveBucketKey(dateIso, granularity);
		const acc = currentMap.get(bucketKey);
		if (acc) {
			acc.expensesKopecks += Math.max(0, Number(exp.amountKopecks ?? 0));
		}
	}

	const timeseries: FinancialTimeseriesPoint[] = currentBucketKeys.map((bucketKey, idx) => {
		const acc = currentMap.get(bucketKey) ?? {
			revenueKopecks: 0,
			cashInflowKopecks: 0,
			depositRealizedKopecks: 0,
			expensesKopecks: 0,
			paymentsCount: 0,
		};
		const prevKey = previousBucketKeys[idx];
		const previousPeriodKopecks = prevKey ? (prevRevenueMap.get(prevKey) ?? 0) : 0;
		return {
			bucketKey,
			label: formatBucketLabel(bucketKey, granularity),
			revenueKopecks: acc.revenueKopecks,
			cashInflowKopecks: acc.cashInflowKopecks,
			depositRealizedKopecks: acc.depositRealizedKopecks,
			expensesKopecks: acc.expensesKopecks,
			netProfitKopecks: acc.revenueKopecks - acc.expensesKopecks,
			previousPeriodKopecks,
			paymentsCount: acc.paymentsCount,
		};
	});

	return { granularity, timeseries };
}
