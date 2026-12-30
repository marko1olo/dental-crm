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
	resolveValidIanaTimeZone,
	rublesToKopecks,
	splitKopecks,
} from "@dental/shared";
import { and, asc, eq, gt, gte, inArray, lte, ne, sql } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { defineTenantQuery } from "../core/routeFactories.js";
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
	clinicTimeZone,
	currentMonthPeriod,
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

function readNonNegReceiptInt(receipt: object, key: string): number | undefined {
	if (!(key in receipt)) return undefined;
	const raw = Reflect.get(receipt, key);
	if (raw == null) return undefined;
	const n = Number(raw);
	return Number.isFinite(n) && n > 0 ? Math.round(n) : 0;
}

function resolveSplitTenderTenders(
	method: string,
	fiscalReceipt: unknown,
	absPaymentKop: number,
): Array<{ cashBoxType: PnlCashBoxType; kopecks: number }> {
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

	const cashKop = readNonNegReceiptInt(fiscalReceipt, "cashKopecks") ?? 0;
	const sbpKop = readNonNegReceiptInt(fiscalReceipt, "sbpKopecks") ?? 0;
	const advanceKop =
		readNonNegReceiptInt(fiscalReceipt, "advanceOffsetKopecks") ??
		readNonNegReceiptInt(fiscalReceipt, "depositKopecks") ??
		0;
	const dmsKop = readNonNegReceiptInt(fiscalReceipt, "dmsKopecks") ?? 0;
	const explicitCardRaw =
		readNonNegReceiptInt(fiscalReceipt, "cardKopecks") ??
		readNonNegReceiptInt(fiscalReceipt, "electronicKopecks");
	const explicitCardKop =
		explicitCardRaw !== undefined
			? explicitCardRaw
			: Math.max(0, absPaymentKop - cashKop - sbpKop - advanceKop - dmsKop);
	const cashlessKop = explicitCardKop + sbpKop;

	const parts: Array<{ cashBoxType: PnlCashBoxType; kopecks: number }> = [];
	if (cashKop > 0) parts.push({ cashBoxType: "main", kopecks: cashKop });
	if (cashlessKop > 0) parts.push({ cashBoxType: "cashless", kopecks: cashlessKop });
	if (advanceKop > 0) parts.push({ cashBoxType: "extra", kopecks: advanceKop });
	if (dmsKop > 0) parts.push({ cashBoxType: "dms", kopecks: dmsKop });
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
			const defaultPeriod = currentMonthPeriod(new Date(), orgTimeZone);
			const fromDate = parsed.data.from
				? resolvePeriodBoundary(parsed.data.from, "from", orgTimeZone) ?? defaultPeriod.from
				: defaultPeriod.from;
			const toDate = parsed.data.to
				? resolvePeriodBoundary(parsed.data.to, "to", orgTimeZone) ?? defaultPeriod.to
				: defaultPeriod.to;

			const resolvedTz = resolveValidIanaTimeZone(orgTimeZone);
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
			const visitItemsMap = new Map<string, Array<{ category: string; priceKopecks: number }>>();

			// Определяем тип кассового счета, распаковываем split-чеки, сальдируем возвраты
			const aggregatedPaymentBuckets = new Map<
				string,
				{ department: string; cashBoxType: PnlCashBoxType; netKopecks: number }
			>();
			const addBucketKopecks = (department: string, cashBoxType: PnlCashBoxType, signedKop: number) => {
				if (signedKop === 0) return;
				const key = `${department}::${cashBoxType}`;
				const existing = aggregatedPaymentBuckets.get(key);
				if (existing) {
					existing.netKopecks += signedKop;
				} else {
					aggregatedPaymentBuckets.set(key, { department, cashBoxType, netKopecks: signedKop });
				}
			};

			let grossInflowKopecks = 0;
			let refundTotalKopecks = 0;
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

							const grossKop = Number(vi.priceKopecks ?? 0);
							const netKop = Math.max(0, grossKop - Number(vi.discountKopecks ?? 0));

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
						? await findPairedRefundOriginalPaymentIds(tx, orgId, positiveRefundedCandidateIds)
						: new Set<string>();
				const issuedRefundDocPaymentIds =
					positiveRefundedCandidateIds.length > 0
						? await findIssuedRefundDocumentPaymentIds(tx, orgId, positiveRefundedCandidateIds)
						: new Set<string>();

				for (const p of batch) {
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
					const originalPosKop = BigInt(Math.max(0, Number(p.amountKopecks ?? 0)));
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
					const absPaymentKop = Number(flow.absKopecks);
					if (flow.kind === "refund") {
						refundTotalKopecks += absPaymentKop;
					} else {
						grossInflowKopecks += absPaymentKop;
					}
					const sign = flow.kind === "refund" ? -1 : 1;
					const tenders = resolveSplitTenderTenders(p.method, p.fiscalReceipt, absPaymentKop);
					const items = p.visitId ? visitItemsMap.get(p.visitId) : undefined;

					for (const tender of tenders) {
						const totalSignedKop = sign * tender.kopecks;
						if (items && items.length > 0) {
							const catTotalsKop = new Map<string, number>();
							let sumPricesKop = 0;
							for (const it of items) {
								catTotalsKop.set(it.category, (catTotalsKop.get(it.category) || 0) + it.priceKopecks);
								sumPricesKop += it.priceKopecks;
							}

							if (sumPricesKop > 0) {
								let allocatedKop = 0;
								const entries = Array.from(catTotalsKop.entries());
								for (let i = 0; i < entries.length; i++) {
									const entry = entries[i];
									if (!entry) continue;
									const [cat, catPriceKop] = entry;
									const isLast = i === entries.length - 1;
									const catKop = isLast
										? totalSignedKop - allocatedKop
										: Math.round((totalSignedKop * catPriceKop) / sumPricesKop);
									allocatedKop += catKop;
									addBucketKopecks(cat, tender.cashBoxType, catKop);
								}
							} else {
								const categories = Array.from(catTotalsKop.keys());
								const splitParts = splitKopecks(Math.abs(totalSignedKop), categories.length);
								for (let i = 0; i < categories.length; i++) {
									const cat = categories[i];
									const catKop = splitParts[i];
									if (cat === undefined || catKop === undefined) continue;
									addBucketKopecks(cat, tender.cashBoxType, sign * catKop);
								}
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
			let totalNetRevenueKopecks = 0;
			let negativeNetBucketKopecks = 0;
			for (const bucket of aggregatedPaymentBuckets.values()) {
				totalNetRevenueKopecks += bucket.netKopecks;
				if (bucket.netKopecks !== 0) {
					paymentRows.push({
						amountRub: kopecksToRubles(bucket.netKopecks),
						department: bucket.department,
						cashBoxType: bucket.cashBoxType,
					});
					if (bucket.netKopecks < 0) {
						negativeNetBucketKopecks += bucket.netKopecks;
					}
				}
			}

			// 3. Получаем расходы по кассовым операциям с фильтрацией по expenseDate (исключая возвраты и сторно)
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
						sql`COALESCE((${cashOperations.metadata}->>'expenseDate')::date, (${cashOperations.createdAt} AT TIME ZONE COALESCE(${orgTimeZone}, 'Europe/Moscow'))::date) >= ${fromDateStr}::date`,
						sql`COALESCE((${cashOperations.metadata}->>'expenseDate')::date, (${cashOperations.createdAt} AT TIME ZONE COALESCE(${orgTimeZone}, 'Europe/Moscow'))::date) <= ${toDateStr}::date`,
					),
				);

			const expenseRows = expenseOps.map((e) => ({
				reasonId: e.reasonCode || 10,
				amountRub: kopecksToRubles(Number(e.amountKopecks ?? 0)),
			}));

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

			let unpaidLabKop = 0;
			for (const row of unpaidLabOrders) {
				unpaidLabKop += Number(row.labCostKopecks ?? 0);
			}

			if (unpaidLabKop > 0) {
				expenseRows.push({
					reasonId: 11, // Зуботехническая лаборатория (ЗТЛ)
					amountRub: kopecksToRubles(unpaidLabKop),
				});
			}

			// 3b. Учитываем фактические списания материалов (inventoryTransactions)
			const materialsUsage = await tx
				.select({
					qty: inventoryTransactions.qty,
					quantityChanged: inventoryTransactions.quantityChanged,
					unitCostKopecks: inventoryTransactions.unitCostKopecks,
				})
				.from(inventoryTransactions)
				.where(
					and(
						eq(inventoryTransactions.organizationId, orgId),
						inArray(inventoryTransactions.transactionType, ["usage", "write_off"]),
						isNotSandboxInventoryTransactionSql(),
						gte(inventoryTransactions.createdAt, fromDate),
						lte(inventoryTransactions.createdAt, toDate),
					),
				);

			let actualMaterialsCostKop = 0;
			for (const row of materialsUsage) {
				const qty = Math.abs(Number(row.qty ?? row.quantityChanged ?? 0));
				const unitCostKop = Number(row.unitCostKopecks ?? 0);
				if (qty > 0 && unitCostKop > 0) {
					actualMaterialsCostKop += Math.round(qty * unitCostKop);
				}
			}

			const cashMaterialsKop = expenseRows
				.filter((e) => e.reasonId === 4 || e.reasonId === 5)
				.reduce((acc, e) => acc + rublesToKopecks(Number(e.amountRub || 0)), 0);
			if (actualMaterialsCostKop > cashMaterialsKop) {
				expenseRows.push({
					reasonId: 4, // Стоматологические материалы
					amountRub: kopecksToRubles(actualMaterialsCostKop - cashMaterialsKop),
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
				negativeNetBucketKopecks < 0
					? kopecksToRubles(parseKopecks(pnlReport.grossRevenueRub) + negativeNetBucketKopecks)
					: pnlReport.grossRevenueRub;
			const adjustedEbitdaRub =
				negativeNetBucketKopecks < 0
					? kopecksToRubles(parseKopecks(pnlReport.ebitdaRub) + negativeNetBucketKopecks)
					: pnlReport.ebitdaRub;
			const adjustedNetProfitRub =
				negativeNetBucketKopecks < 0
					? kopecksToRubles(parseKopecks(pnlReport.netProfitRub) + negativeNetBucketKopecks)
					: pnlReport.netProfitRub;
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
					netRevenueKopecks: totalNetRevenueKopecks,
					grossInflowKopecks,
					refundTotalKopecks,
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
