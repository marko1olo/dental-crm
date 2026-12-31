/**
 * financialPnl.ts — Fastify Routes for Dental Managerial P&L Report.
 *
 * Grounded on 6 isolated cash accounts (`cash_boxes`), 12 canonical expense reasons (`cash_expense_reasons`),
 * bounded query execution by period visits, proportional multi-service department attribution,
 * chair unit economics integration, and Break-Even CVP analysis.
 */

import {
	type CalculateManagerialPnlInput,
	calculateManagerialPnl,
	classifyPaymentFlowRecord,
	formatDateKeyInTimeZone,
	kopecksToRubles,
	parseKopecks,
	parseStrictFiniteNumber,
	resolveValidIanaTimeZone,
} from "@dental/shared";
import { and, asc, eq, gt, gte, inArray, lte, ne, sql } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { defineTenantQuery } from "../core/routeFactories.js";
import { requireSafeKopecksNumber } from "../core/safeJson.js";
import { allocateHamiltonBigInt } from "../lib/moneyBigint.js";
import { requireExecutiveAccess } from "./analytics/executiveAccessGuard.js";
import { reconcileOrganizationLedgerIntegrityInTx } from "../services/finance/ledgerIntegrityReconciler.js";
import {
	isNotSandboxAppointmentSql,
	isNotSandboxCashOperationSql,
	isNotSandboxInventoryTransactionSql,
	isNotSandboxLabOrderSql,
	isNotSandboxPaymentSql,
	isNotSandboxTreatmentItemSql,
} from "../services/finance/trainingSandboxIsolation.js";
import {
	INVENTORY_CONSUMPTION_TX_TYPES,
	INVENTORY_REVERSAL_TX_TYPES,
} from "../services/inventory/inventoryConsumptionSql.js";
import {
	clinicTimeZone,
	currentMonthPeriod,
	expenseDateInClinicTzSql,
} from "../services/reports/managerReports.js";
import { doctorPayrollReport } from "../services/reports/managerReports/financialExecutiveReports.js";
import { buildFinancialTimeseries } from "../services/reports/managerReports/financialTimeseriesBuilder.js";
import { CALENDAR_DATE_PATTERN, resolvePeriodBoundary } from "./reports/reportsShared.js";
import {
	findIssuedRefundDocumentPaymentIds,
	findPairedRefundOriginalPaymentIds,
	isNotVoidedOrCancelledInvoicePaymentSql,
} from "../db/paymentRefundSql.js";
import {
	appointments,
	cashOperations,
	chairs,
	clinics,
	inventoryTransactions,
	labOrders,
	organizations,
	payments,
	services,
	treatmentItems,
} from "../db/schema.js";

const periodBoundarySchema = z.union([
	z.string().regex(CALENDAR_DATE_PATTERN),
	z.string().datetime({ offset: true }),
]);

const pnlQuerySchema = z.object({
	from: periodBoundarySchema.optional(),
	to: periodBoundarySchema.optional(),
	granularity: z.enum(["day", "week", "month"]).optional(),
}).strict();

type PnlCashBoxType = "main" | "extra" | "cashless" | "dms" | "account" | "expenses";

function readNonNegReceiptBigInt(receipt: object, key: string): bigint | undefined {
	if (!(key in receipt)) return undefined;
	const raw = Reflect.get(receipt, key);
	if (raw === null || raw === undefined) return undefined;
	if (typeof raw === "bigint") return raw > 0n ? raw : 0n;
	if (typeof raw === "number") {
		if (!Number.isFinite(raw) || raw <= 0) return 0n;
		const rounded = Number.isInteger(raw) ? raw : Math.round(raw);
		if (!Number.isSafeInteger(rounded)) {
			throw new RangeError(`pnl.fiscalReceipt.${key} out of safe integer range: ${String(raw)}`);
		}
		return BigInt(rounded);
	}
	if (typeof raw === "string") {
		const trimmed = raw.trim();
		if (/^-?\d+$/.test(trimmed)) {
			const parsed = BigInt(trimmed);
			return parsed > 0n ? parsed : 0n;
		}
		const parsedFloat = parseStrictFiniteNumber(trimmed);
		if (parsedFloat === null || parsedFloat <= 0) return 0n;
		const rounded = Math.round(parsedFloat);
		if (!Number.isSafeInteger(rounded)) {
			throw new RangeError(`pnl.fiscalReceipt.${key} out of safe integer range: ${trimmed}`);
		}
		return BigInt(rounded);
	}
	return 0n;
}

function multiplyAbsDecimalQtyByKopecksBigInt(
	rawQty: string | number | null | undefined,
	unitCostKop: bigint,
): bigint {
	if (rawQty === null || rawQty === undefined || unitCostKop <= 0n) return 0n;
	let decimalStr: string;
	if (typeof rawQty === "number") {
		if (!Number.isFinite(rawQty) || rawQty === 0) return 0n;
		decimalStr = Math.abs(rawQty).toFixed(6);
	} else {
		const trimmed = rawQty.trim().replace(/^[+-]/, "");
		if (trimmed.length === 0) return 0n;
		decimalStr = trimmed;
	}
	const match = /^(\d+)(?:\.(\d+))?$/.exec(decimalStr);
	if (!match) return 0n;
	const intPart = match[1] ?? "0";
	const fracPart = match[2] ?? "";
	const scaledQty = BigInt(`${intPart}${fracPart}`);
	if (scaledQty === 0n) return 0n;
	const scale = 10n ** BigInt(fracPart.length);
	return (unitCostKop * scaledQty + scale / 2n) / scale;
}

function resolveSplitTenderTenders(
	method: string,
	fiscalReceipt: unknown,
	absPaymentKop: bigint,
): Array<{ cashBoxType: PnlCashBoxType; kopecks: bigint }> {
	if (method === "cash") return [{ cashBoxType: "main", kopecks: absPaymentKop }];
	if (method === "insurance") return [{ cashBoxType: "dms", kopecks: absPaymentKop }];
	if (method === "bank_transfer") return [{ cashBoxType: "account", kopecks: absPaymentKop }];
	if (
		method === "deposit" ||
		method === "family_wallet" ||
		method === "advance" ||
		method === "certificate" ||
		method === "other"
	) {
		return [{ cashBoxType: "extra", kopecks: absPaymentKop }];
	}
	if (method !== "split" || !fiscalReceipt || typeof fiscalReceipt !== "object") {
		return [{ cashBoxType: "cashless", kopecks: absPaymentKop }];
	}

	const cashKop = readNonNegReceiptBigInt(fiscalReceipt, "cashKopecks") ?? 0n;
	const sbpKop = readNonNegReceiptBigInt(fiscalReceipt, "sbpKopecks") ?? 0n;
	const advanceKop =
		readNonNegReceiptBigInt(fiscalReceipt, "advanceOffsetKopecks") ??
		readNonNegReceiptBigInt(fiscalReceipt, "depositKopecks") ??
		0n;
	const dmsKop = readNonNegReceiptBigInt(fiscalReceipt, "dmsKopecks") ?? 0n;
	const explicitCardRaw =
		readNonNegReceiptBigInt(fiscalReceipt, "cardKopecks") ??
		readNonNegReceiptBigInt(fiscalReceipt, "electronicKopecks");
	const nonCardKop = cashKop + sbpKop + advanceKop + dmsKop;
	const explicitCardKop =
		explicitCardRaw !== undefined
			? explicitCardRaw
			: absPaymentKop > nonCardKop
				? absPaymentKop - nonCardKop
				: 0n;
	const cashlessKop = explicitCardKop + sbpKop;

	const parts: Array<{ cashBoxType: PnlCashBoxType; kopecks: bigint }> = [];
	if (cashKop > 0n) parts.push({ cashBoxType: "main", kopecks: cashKop });
	if (cashlessKop > 0n) parts.push({ cashBoxType: "cashless", kopecks: cashlessKop });
	if (advanceKop > 0n) parts.push({ cashBoxType: "extra", kopecks: advanceKop });
	if (dmsKop > 0n) parts.push({ cashBoxType: "dms", kopecks: dmsKop });
	return parts.length > 0 ? parts : [{ cashBoxType: "cashless", kopecks: absPaymentKop }];
}

export async function registerFinancialPnlRoutes(app: FastifyInstance) {
	/**
	 * GET /api/reports/pnl — Управленческий отчет о прибылях и убытках (P&L)
	 */
	defineTenantQuery(app, {
		method: "GET",
		path: "/api/reports/pnl",
		permission: {
			customCheck: async (_principal, request, reply) =>
				Boolean(await requireExecutiveAccess(request, reply)),
		},
		authOptions: {
			requireStaffToken: true,
		},
		handler: async ({ tx, organizationId: orgId, request: req, reply }) => {
			const parsed = pnlQuerySchema.safeParse(req.query);
			if (!parsed.success) {
				return reply.code(400).send({
					error: "ValidationError",
					message: "Некорректный диапазон дат отчета P&L",
					issues: parsed.error.issues,
				});
			}

			const orgTimeZone = await clinicTimeZone(orgId, tx);
			const resolvedTz = resolveValidIanaTimeZone(orgTimeZone);
			const defaultPeriod = currentMonthPeriod(new Date(), orgTimeZone);
			const fromDate = parsed.data.from
				? resolvePeriodBoundary(parsed.data.from, "from", orgTimeZone)
				: defaultPeriod.from;
			const toDate = parsed.data.to
				? resolvePeriodBoundary(parsed.data.to, "to", orgTimeZone)
				: defaultPeriod.to;
			if (fromDate === null || toDate === null) {
				return reply.code(400).send({
					error: "ValidationError",
					message: "Указана несуществующая календарная дата периода отчета P&L",
				});
			}

			const fromDateStr = parsed.data.from && CALENDAR_DATE_PATTERN.test(parsed.data.from)
				? parsed.data.from
				: formatDateKeyInTimeZone(fromDate, resolvedTz);
			const toDateStr = parsed.data.to && CALENDAR_DATE_PATTERN.test(parsed.data.to)
				? parsed.data.to
				: formatDateKeyInTimeZone(toDate, resolvedTz);

			const [clinic] = await tx
				.select({ name: clinics.name })
				.from(clinics)
				.where(eq(clinics.organizationId, orgId))
				.orderBy(asc(clinics.createdAt), asc(clinics.id))
				.limit(1);
			const [org] = await tx
				.select({ name: organizations.name })
				.from(organizations)
				.where(eq(organizations.id, orgId))
				.limit(1);

			// 1-2. Читаем платежи и возвраты периода keyset-батчами (по id ASC LIMIT 1000) без усечения сумм и риска OOM на 4 ГБ ОЗУ.
			const paymentTimestamp = sql`coalesce(${payments.paidAt}, ${payments.createdAt})`;
			const PAYMENTS_KEYSET_BATCH_SIZE = 1000;
			const visitItemsMap = new Map<string, Array<{ category: string; priceKopecks: bigint }>>();

			// Определяем тип кассового счета, распаковываем split-чеки, сальдируем возвраты
			const aggregatedPaymentBuckets = new Map<
				string,
				{ department: string; cashBoxType: PnlCashBoxType; netKopecks: bigint }
			>();
			const addBucketKopecks = (department: string, cashBoxType: PnlCashBoxType, signedKop: bigint) => {
				if (signedKop === 0n) return;
				const key = `${department}::${cashBoxType}`;
				const existing = aggregatedPaymentBuckets.get(key);
				if (existing) {
					existing.netKopecks += signedKop;
				} else {
					aggregatedPaymentBuckets.set(key, { department, cashBoxType, netKopecks: signedKop });
				}
			};

			let grossInflowKopecks = 0n;
			let refundTotalKopecks = 0n;
			let lastPaymentId: string | null = null;

			while (true) {
				const batch = await tx
					.select({
						id: payments.id,
						amountKopecks: payments.amountKopecks,
						method: payments.method,
						status: payments.status,
						fiscalReceipt: payments.fiscalReceipt,
						visitId: payments.visitId,
						paidAt: payments.paidAt,
					})
					.from(payments)
					.where(
						and(
							eq(payments.organizationId, orgId),
							inArray(payments.status, ["paid", "refunded"]),
							gte(paymentTimestamp, fromDate),
							lte(paymentTimestamp, toDate),
							isNotSandboxPaymentSql(),
							isNotVoidedOrCancelledInvoicePaymentSql(orgId),
							lastPaymentId ? gt(payments.id, lastPaymentId) : sql`true`,
						),
					)
					.orderBy(asc(payments.id))
					.limit(PAYMENTS_KEYSET_BATCH_SIZE);

				if (batch.length === 0) break;

				const missingVisitIds = Array.from(
					new Set(
						batch
							.map((p) => p.visitId)
							.filter(
								(id): id is string =>
									typeof id === "string" && id.length > 0 && !visitItemsMap.has(id),
							),
					),
				);
				for (const vid of missingVisitIds) {
					visitItemsMap.set(vid, []);
				}
				for (let offset = 0; offset < missingVisitIds.length; offset += 500) {
					const visitChunk = missingVisitIds.slice(offset, offset + 500);
					const visitItemsRaw = await tx
						.select({
							visitId: treatmentItems.visitId,
							category: services.category,
							priceKopecks: treatmentItems.priceKopecks,
							discountKopecks: treatmentItems.discountKopecks,
						})
						.from(treatmentItems)
						.innerJoin(services, eq(services.id, treatmentItems.serviceId))
						.where(
							and(
								eq(treatmentItems.organizationId, orgId),
								inArray(treatmentItems.visitId, visitChunk),
								isNotSandboxTreatmentItemSql(),
							),
						);
					for (const vi of visitItemsRaw) {
						if (vi.visitId && vi.category) {
							let cat = vi.category;
							if (cat === "pediatric_dentistry") cat = "pediatric";
							if (cat === "preventive") cat = "hygiene";

							const grossKop = vi.priceKopecks;
							const discKop = vi.discountKopecks;
							const netKop = grossKop > discKop ? grossKop - discKop : 0n;

							const list = visitItemsMap.get(vi.visitId);
							if (list) {
								list.push({ category: cat, priceKopecks: netKop });
							}
						}
					}
				}

				const positiveRefundedCandidateIds = batch
					.filter(
						(p) =>
							p.status === "refunded" &&
							p.amountKopecks > 0n &&
							!(
								p.fiscalReceipt !== null &&
								typeof p.fiscalReceipt === "object" &&
								Reflect.get(p.fiscalReceipt, "operationType") === "income_return"
							),
					)
					.map((p) => p.id);
				const pairedRefundParentIds =
					positiveRefundedCandidateIds.length > 0
						? await findPairedRefundOriginalPaymentIds(tx, orgId, positiveRefundedCandidateIds)
						: new Set<string>();
				const issuedRefundDocPaymentIds =
					positiveRefundedCandidateIds.length > 0
						? await findIssuedRefundDocumentPaymentIds(tx, orgId, positiveRefundedCandidateIds)
						: new Set<string>();

				for (const p of batch) {
					const isPositiveRefundedCandidate =
						p.status === "refunded" &&
						p.amountKopecks > 0n &&
						!(
							p.fiscalReceipt !== null &&
							typeof p.fiscalReceipt === "object" &&
							Reflect.get(p.fiscalReceipt, "operationType") === "income_return"
						);
					const hasInPlaceFlag =
						p.fiscalReceipt !== null &&
						typeof p.fiscalReceipt === "object" &&
						Reflect.get(p.fiscalReceipt, "refundedInPlace") === true;
					const originalPosKop = p.amountKopecks > 0n ? p.amountKopecks : 0n;
					const flow =
						isPositiveRefundedCandidate && pairedRefundParentIds.has(p.id)
							? {
									kind: "payment" as const,
									isRefund: false,
									absKopecks: originalPosKop,
									signedKopecks: originalPosKop,
								}
							: isPositiveRefundedCandidate &&
								  (hasInPlaceFlag || issuedRefundDocPaymentIds.has(p.id))
								? {
										kind: "ignored" as const,
										isRefund: true,
										absKopecks: originalPosKop,
										signedKopecks: 0n,
									}
								: classifyPaymentFlowRecord(p, "flow");
					if (flow.kind === "ignored") continue;
					const absPaymentKop = flow.absKopecks;
					if (flow.kind === "refund") {
						refundTotalKopecks += absPaymentKop;
					} else {
						grossInflowKopecks += absPaymentKop;
					}
					const sign = flow.kind === "refund" ? -1n : 1n;
					const tenders = resolveSplitTenderTenders(p.method, p.fiscalReceipt, absPaymentKop);
					const items = p.visitId ? visitItemsMap.get(p.visitId) : undefined;

					for (const tender of tenders) {
						const totalSignedKop = sign * tender.kopecks;
						if (items && items.length > 0) {
							const catTotalsKop = new Map<string, bigint>();
							let sumPricesKop = 0n;
							for (const it of items) {
								catTotalsKop.set(it.category, (catTotalsKop.get(it.category) ?? 0n) + it.priceKopecks);
								sumPricesKop += it.priceKopecks;
							}

							const entries = Array.from(catTotalsKop.entries());
							const weights =
								sumPricesKop > 0n
									? entries.map(([, catPriceKop]) => catPriceKop)
									: entries.map(() => 1n);
							const allocatedParts = allocateHamiltonBigInt(totalSignedKop, weights);
							for (let i = 0; i < entries.length; i++) {
								const entry = entries[i];
								const catKop = allocatedParts[i];
								if (!entry || catKop === undefined) continue;
								addBucketKopecks(entry[0], tender.cashBoxType, catKop);
							}
						} else {
							addBucketKopecks("unassigned", tender.cashBoxType, totalSignedKop);
						}
					}
				}

				if (batch.length < PAYMENTS_KEYSET_BATCH_SIZE) break;
				const lastRow = batch[batch.length - 1];
				if (!lastRow) break;
				lastPaymentId = lastRow.id;
			}

			const paymentRows: Array<{
				amountRub: number;
				department: string;
				cashBoxType: PnlCashBoxType;
			}> = [];
			let totalNetRevenueKopecks = 0n;
			let negativeNetBucketKopecks = 0n;
			for (const bucket of aggregatedPaymentBuckets.values()) {
				totalNetRevenueKopecks += bucket.netKopecks;
				if (bucket.netKopecks !== 0n) {
					paymentRows.push({
						amountRub: kopecksToRubles(
							requireSafeKopecksNumber(
								bucket.netKopecks,
								`pnl.bucket.${bucket.department}.${bucket.cashBoxType}`,
							),
						),
						department: bucket.department,
						cashBoxType: bucket.cashBoxType,
					});
					if (bucket.netKopecks < 0n) {
						negativeNetBucketKopecks += bucket.netKopecks;
					}
				}
			}

			const safeGrossInflowKopecks = requireSafeKopecksNumber(grossInflowKopecks, "pnl.grossInflowKopecks");
			const safeRefundTotalKopecks = requireSafeKopecksNumber(refundTotalKopecks, "pnl.refundTotalKopecks");
			const safeNetRevenueKopecks = requireSafeKopecksNumber(totalNetRevenueKopecks, "pnl.netRevenueKopecks");

			// 3. Получаем расходы по кассовым операциям с фильтрацией по expenseDate (исключая возвраты и сторно)
			const expenseDateSql = expenseDateInClinicTzSql(
				cashOperations.metadata,
				cashOperations.createdAt,
				resolvedTz,
			);
			const expenseOps = await tx
				.select({
					amountKopecks: cashOperations.amountKopecks,
					reasonCode: cashOperations.reasonCode,
				})
				.from(cashOperations)
				.where(
					and(
						eq(cashOperations.organizationId, orgId),
						eq(cashOperations.operationType, "expense"),
						isNotSandboxCashOperationSql(),
						sql`coalesce(${cashOperations.metadata}->>'isRefund', 'false') != 'true'`,
						sql`coalesce(${cashOperations.metadata}->>'isAnnulled', 'false') != 'true'`,
						sql`coalesce(${cashOperations.metadata}->>'isStorno', 'false') != 'true'`,
						sql`${cashOperations.metadata}->>'refundId' IS NULL`,
						sql`coalesce(${cashOperations.metadata}->>'type', '') != 'income_return'`,
						sql`NOT EXISTS (
							SELECT 1 FROM cash_operations AS st
							WHERE st.organization_id = ${orgId}
								AND (st.metadata->>'isStorno') = 'true'
								AND (
									(st.metadata->>'originalCashOperationId') = "cash_operations"."id"::text
									OR (st.metadata->>'annulledCashOperationId') = "cash_operations"."id"::text
								)
						)`,
						sql`${expenseDateSql} >= ${fromDateStr}::date`,
						sql`${expenseDateSql} <= ${toDateStr}::date`,
					),
				);

			let cashMaterialsKop = 0n;
			const expenseRows = expenseOps.map((e) => {
				const reasonId = e.reasonCode || 10;
				const amountKop = e.amountKopecks;
				if (amountKop > 0n && (reasonId === 4 || reasonId === 5)) {
					cashMaterialsKop += amountKop;
				}
				return {
					reasonId,
					amountRub: kopecksToRubles(
						requireSafeKopecksNumber(amountKop, "pnl.expense_kopecks"),
					),
				};
			});

			// 3a. Учитываем фактическую себестоимость заказов ЗТЛ (labCostKopecks), не проведенных через кассовую операцию
			const unpaidLabOrders = await tx
				.select({
					labCostKopecks: labOrders.labCostKopecks,
				})
				.from(labOrders)
				.where(
					and(
						eq(labOrders.organizationId, orgId),
						ne(labOrders.status, "cancelled"),
						eq(labOrders.isWarranty, false),
						isNotSandboxLabOrderSql(),
						sql`${labOrders.paidFromCashOperationId} IS NULL`,
						gte(labOrders.createdAt, fromDate),
						lte(labOrders.createdAt, toDate),
					),
				);

			let unpaidLabKop = 0n;
			for (const row of unpaidLabOrders) {
				if (row.labCostKopecks > 0n) {
					unpaidLabKop += row.labCostKopecks;
				}
			}

			if (unpaidLabKop > 0n) {
				expenseRows.push({
					reasonId: 11, // Зуботехническая лаборатория (ЗТЛ)
					amountRub: kopecksToRubles(
						requireSafeKopecksNumber(unpaidLabKop, "pnl.unpaid_lab_kopecks"),
					),
				});
			}

			// 3b. Учитываем фактические списания материалов (inventoryTransactions) по SSOT-типам с вычетом сторно keyset-батчами (4 ГБ ОЗУ / HDD)
			const reversalTxTypes: ReadonlySet<string> = new Set(INVENTORY_REVERSAL_TX_TYPES);
			const MATERIALS_KEYSET_BATCH_SIZE = 1000;
			let actualMaterialsCostKop = 0n;
			let lastInvTxId: string | null = null;
			while (true) {
				const materialsUsage = await tx
					.select({
						id: inventoryTransactions.id,
						transactionType: inventoryTransactions.transactionType,
						qty: inventoryTransactions.qty,
						quantityChanged: inventoryTransactions.quantityChanged,
						unitCostKopecks: inventoryTransactions.unitCostKopecks,
					})
					.from(inventoryTransactions)
					.where(
						and(
							eq(inventoryTransactions.organizationId, orgId),
							inArray(inventoryTransactions.transactionType, [
								...INVENTORY_CONSUMPTION_TX_TYPES,
								...INVENTORY_REVERSAL_TX_TYPES,
							]),
							isNotSandboxInventoryTransactionSql(),
							gte(inventoryTransactions.createdAt, fromDate),
							lte(inventoryTransactions.createdAt, toDate),
							lastInvTxId ? gt(inventoryTransactions.id, lastInvTxId) : sql`true`,
						),
					)
					.orderBy(asc(inventoryTransactions.id))
					.limit(MATERIALS_KEYSET_BATCH_SIZE);

				if (materialsUsage.length === 0) break;
				for (const row of materialsUsage) {
					const rawQty = row.qty ?? row.quantityChanged;
					const unitCostKop = row.unitCostKopecks;
					if (unitCostKop > 0n) {
						const rowCostKop = multiplyAbsDecimalQtyByKopecksBigInt(rawQty, unitCostKop);
						actualMaterialsCostKop += reversalTxTypes.has(row.transactionType)
							? -rowCostKop
							: rowCostKop;
					}
				}
				if (materialsUsage.length < MATERIALS_KEYSET_BATCH_SIZE) break;
				const lastInvRow = materialsUsage[materialsUsage.length - 1];
				if (!lastInvRow) break;
				lastInvTxId = lastInvRow.id;
			}
			if (actualMaterialsCostKop < 0n) {
				actualMaterialsCostKop = 0n;
			}

			if (actualMaterialsCostKop > cashMaterialsKop) {
				expenseRows.push({
					reasonId: 4, // Стоматологические материалы
					amountRub: kopecksToRubles(
						requireSafeKopecksNumber(
							actualMaterialsCostKop - cashMaterialsKop,
							"pnl.materials_delta_kopecks",
						),
					),
				});
			}

			// 4. Юнит-экономика кресел: запрашиваем активные кресла и приемы за период
			const activeChairs = await tx
				.select({
					id: chairs.id,
					name: chairs.name,
				})
				.from(chairs)
				.where(
					and(
						eq(chairs.organizationId, orgId),
						eq(chairs.isActive, true),
					),
				);

			const periodAppointments = await tx
				.select({
					chairId: appointments.chairId,
					startsAt: appointments.startsAt,
					endsAt: appointments.endsAt,
					status: appointments.status,
				})
				.from(appointments)
				.where(
					and(
						eq(appointments.organizationId, orgId),
						gte(appointments.startsAt, fromDate),
						lte(appointments.startsAt, toDate),
						isNotSandboxAppointmentSql(),
					),
				);

			const chairHoursMap = new Map<string, number>();
			let totalOccupiedHours = 0;
			for (const app of periodAppointments) {
				if (app.status === "completed" || app.status === "in_treatment" || app.status === "planned") {
					const durHours = Math.max(0.25, (app.endsAt.getTime() - app.startsAt.getTime()) / (1000 * 60 * 60));
					if (app.chairId) {
						chairHoursMap.set(app.chairId, (chairHoursMap.get(app.chairId) || 0) + durHours);
					}
					totalOccupiedHours += durHours;
				}
			}

			const chairEconomicsConfig = {
				activeChairsCount: Math.max(1, activeChairs.length),
				occupiedHours: Math.round(totalOccupiedHours),
				chairs: activeChairs.map((c) => ({
					chairId: c.id,
					chairName: c.name,
					occupiedHours: Number((chairHoursMap.get(c.id) || 0).toFixed(1)),
				})),
			};

			let doctorPieceRatePayrollRub = 0;
			let payrollDegraded = false;
			try {
				const doctorPayroll = await doctorPayrollReport(
					{
						organizationId: orgId,
						from: fromDate,
						to: toDate,
						timeZone: orgTimeZone,
					},
					undefined,
					req.log,
					tx,
				);
				doctorPieceRatePayrollRub = Number(doctorPayroll?.totals?.totalClinicPayrollRub || doctorPayroll?.totals?.totalPayoutRub || 0);
			} catch (err) {
				payrollDegraded = true;
				req.log.warn({ err, organizationId: orgId }, "Не удалось рассчитать сдельную зарплату врачей для P&L");
			}

			const pnlInput: CalculateManagerialPnlInput = {
				period: {
					from: fromDateStr,
					to: toDateStr,
				},
				clinicName: clinic?.name?.trim() || org?.name?.trim() || "",
				payments: paymentRows,
				expenses: expenseRows,
				doctorPieceRatePayrollRub,
				chairEconomics: chairEconomicsConfig,
			};

			const pnlReport = calculateManagerialPnl(pnlInput);
			const adjustedGrossRevenueRub =
				negativeNetBucketKopecks < 0n
					? kopecksToRubles(
							requireSafeKopecksNumber(
								BigInt(parseKopecks(pnlReport.grossRevenueRub)) + negativeNetBucketKopecks,
								"pnl.adjustedGrossRevenueKopecks",
							),
						)
					: pnlReport.grossRevenueRub;
			const adjustedEbitdaRub =
				negativeNetBucketKopecks < 0n
					? kopecksToRubles(
							requireSafeKopecksNumber(
								BigInt(parseKopecks(pnlReport.ebitdaRub)) + negativeNetBucketKopecks,
								"pnl.adjustedEbitdaKopecks",
							),
						)
					: pnlReport.ebitdaRub;
			const adjustedNetProfitRub =
				negativeNetBucketKopecks < 0n
					? kopecksToRubles(
							requireSafeKopecksNumber(
								BigInt(parseKopecks(pnlReport.netProfitRub)) + negativeNetBucketKopecks,
								"pnl.adjustedNetProfitKopecks",
							),
						)
					: pnlReport.netProfitRub;
			const adjustedGrossRevKop = BigInt(parseKopecks(adjustedGrossRevenueRub));
			const hasNegativeZeroedRevenue = negativeNetBucketKopecks < 0n && adjustedGrossRevKop <= 0n;
			const operatingExpensesKopecks = parseKopecks(pnlReport.totalExpensesRub);
			const seriesRes = await buildFinancialTimeseries(tx, {
				organizationId: orgId,
				from: fromDate,
				to: toDate,
				timeZone: resolvedTz,
				granularity: parsed.data.granularity,
			});

			return reply.send({
				data: {
					...pnlReport,
					grossRevenueRub: adjustedGrossRevenueRub,
					ebitdaRub: adjustedEbitdaRub,
					netProfitRub: adjustedNetProfitRub,
					...(hasNegativeZeroedRevenue
						? {
								grossMarginPct: null,
								ebitdaMarginPct: null,
								netMarginPct: null,
								breakEven: {
									...pnlReport.breakEven,
									contributionMarginRatio: null,
									breakEvenRevenueRub: null,
									breakEvenVisitsCount: null,
									marginOfSafetyPct: null,
									isBreakEvenReached: false,
								},
							}
						: {}),
					netRevenueKopecks: safeNetRevenueKopecks,
					grossInflowKopecks: safeGrossInflowKopecks,
					refundTotalKopecks: safeRefundTotalKopecks,
					operatingExpensesKopecks,
					payrollDegraded,
					granularity: seriesRes.granularity,
					timeseries: seriesRes.timeseries,
				},
			});
		},
	});

	/**
	 * GET /api/finance/reconciliation/integrity — Проверка 7 инвариантов целостности финансового леджера
	 */
	defineTenantQuery(app, {
		method: "GET",
		path: "/api/finance/reconciliation/integrity",
		permission: {
			customCheck: async (_principal, request, reply) =>
				Boolean(await requireExecutiveAccess(request, reply)),
		},
		authOptions: {
			requireStaffToken: true,
		},
		handler: async ({ tx, organizationId, reply }) => {
			const report = await reconcileOrganizationLedgerIntegrityInTx(tx, organizationId);
			return reply.send({ data: report });
		},
	});
}
