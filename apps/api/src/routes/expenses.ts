/**
 * DENTE Dental CRM — Clinic Operating Expenses & P&L API Routes.
 * Implements granular operating cost management and monthly P&L calculations
 * backed by PostgreSQL tables cash_operations and cash_expense_reasons.
 */

import {
	addCalendarMonthsYmd,
	calculateMonthlyExpensesSummary,
	calculateNetProfitAndMargin,
	classifyPaymentFlowRecord,
	expenseCategorySchema,
	expensePaymentMethodSchema,
	expensePeriodicitySchema,
	type ExpenseCategory,
	type ExpenseRecord,
	getClinicDayBoundsUtc,
	kopecksToNumericString,
	kopecksToRub,
	kopecksToRubles,
	resolveValidIanaTimeZone,
	rublesToKopecks,
} from "@dental/shared";
import { and, asc, desc, eq, gt, inArray, gte, lt, sql } from "drizzle-orm";
import type { FastifyPluginAsync } from "fastify";
import { z } from "zod";
import {
	CASHBOX_READ_PERMISSION,
	CASHBOX_WRITE_PERMISSION,
	EXPENSE_DELETE_PERMISSION,
	isSoloCashboxClinicMode,
} from "../security/cashboxAccessGuard.js";
import { resolveExecutivePnlWithOverrides } from "../ai/dentalTools/databaseModules/domainToolGuards.js";
import { fetchRoleMatrixOverrides } from "../security/permissionsModules/permissionGuards.js";
import { defineTenantMutation, defineTenantQuery } from "../core/routeFactories.js";
import {
	recordAuditWithMetaInTx,
	serializeAuditMetaKopecks,
} from "../db/auditQuery.js";
import { toPlainRecord } from "../lib/safeHttpJson.js";
import {
	cashBoxes,
	cashBoxShifts,
	cashExpenseReasons,
	cashOperations,
	organizations,
	payments,
	users,
} from "../db/schema.js";
import {
	ensureOrganizationCashBoxes,
	ensureOrganizationExpenseReasons,
} from "../db/seeds/seed_cash_and_reasons.js";
import { resolveClinicTimeZone } from "./payrollModules/payrollTypesAndQueries.js";
import {
	findIssuedRefundDocumentPaymentIds,
	findPairedRefundOriginalPaymentIds,
	isNotVoidedOrCancelledInvoicePaymentSql,
} from "../db/paymentRefundSql.js";
import { requireSafeKopecksNumber } from "../core/safeJson.js";
import {
	isNotSandboxCashOperationSql,
	isNotSandboxPaymentSql,
} from "../services/finance/trainingSandboxIsolation.js";
import { assertAccountingPeriodOpen } from "../services/finance/accountingPeriodsService.js";
import {
	expenseDateInClinicTzSql,
	isValidExpenseCalendarDate,
	PURE_EXPENSE_CALENDAR_DATE_RE,
	resolveExpenseDateInClinicTz,
} from "../services/reports/managerReports/timezone.js";

export { isValidExpenseCalendarDate };

const strictCalendarDateSchema = z
	.string()
	.regex(PURE_EXPENSE_CALENDAR_DATE_RE, "Ожидается дата в формате YYYY-MM-DD.")
	.refine(isValidExpenseCalendarDate, {
		message: "Указана несуществующая календарная дата.",
	});

function resolveSafeKop(kopecksVal: number | bigint | null | undefined): number {
	return kopecksVal != null ? Number(kopecksVal) : 0;
}

export function notStornoedExpenseCondition(organizationId: string) {
	return sql`NOT EXISTS (
		SELECT 1 FROM cash_operations AS st
		WHERE st.organization_id = ${organizationId}
			AND (st.metadata->>'isStorno') = 'true'
			AND (
				(st.metadata->>'originalCashOperationId') = "cash_operations"."id"::text
				OR (st.metadata->>'annulledCashOperationId') = "cash_operations"."id"::text
			)
	)`;
}

const createExpenseBodySchema = z
	.object({
		organizationId: z.string().uuid().optional(),
		clinicId: z.string().uuid().optional().nullable(),
		category: expenseCategorySchema,
		amountKopecks: z.number().int().positive(),
		expenseDate: strictCalendarDateSchema,
		description: z.string().max(2000).optional().nullable(),
		vendorName: z.string().max(255).optional().nullable(),
		periodicity: expensePeriodicitySchema.default("one_time"),
		paymentMethod: expensePaymentMethodSchema.default("cashless_invoice"),
		receiptUrl: z.string().url().optional().nullable(),
		createdBy: z.string().uuid().optional().nullable(),
	})
	.strict();

const listExpensesQuerySchema = z
	.object({
		organizationId: z.string().optional(),
		startDate: strictCalendarDateSchema.optional(),
		endDate: strictCalendarDateSchema.optional(),
		category: expenseCategorySchema.optional(),
		limit: z.coerce.number().int().min(1).max(1000).optional(),
	})
	.strict();

const summaryQuerySchema = z
	.object({
		organizationId: z.string().optional(),
		month: z.string().optional(), // YYYY-MM
		revenueKopecks: z.coerce.number().int().min(0).optional(),
		revenueRub: z.coerce.number().min(0).optional(),
	})
	.strict();

function mapCategoryToReasonCode(category: ExpenseCategory): number {
	switch (category) {
		case "salaries": return 1;
		case "taxes_fees": return 2;
		case "supplies": return 4;
		case "marketing": return 6;
		case "utilities": return 10;
		case "lab_costs": return 11;
		case "rent": return 100;
		case "equipment_lease": return 5;
		default: return 8; // подотчет / прочие
	}
}

function mapReasonCodeToCategory(code?: number | null): ExpenseCategory {
	switch (code) {
		case 1: return "salaries";
		case 2: return "taxes_fees";
		case 3:
		case 4:
		case 5: return "supplies";
		case 6: return "marketing";
		case 7:
		case 10: return "utilities";
		case 11: return "lab_costs";
		case 100: return "rent";
		default: return "other";
	}
}

const expenseMetadataSchema = z
	.object({
		category: expenseCategorySchema.optional(),
		clinicId: z.string().nullable().optional(),
		vendorName: z.string().nullable().optional(),
		periodicity: expensePeriodicitySchema.optional(),
		paymentMethod: expensePaymentMethodSchema.optional(),
		receiptUrl: z.string().nullable().optional(),
		expenseDate: z.string().optional(),
		createdBy: z.string().nullable().optional(),
		isOffRegisterCashless: z.boolean().optional(),
	})
	.passthrough();

type ExpenseMetadata = z.infer<typeof expenseMetadataSchema>;

const EXPENSE_DELETE_ALLOWED_ROLES: ReadonlySet<string> = new Set([
	"owner",
	"director",
	"accountant",
	"financier",
	"finance",
	"bookkeeper",
	"manager",
	"head_doctor",
	"chief_doctor",
	"admin",
	"senior_admin",
]);

function canDeleteExpenseRole(role: string | null | undefined): boolean {
	if (!role) return false;
	return EXPENSE_DELETE_ALLOWED_ROLES.has(role.trim().toLowerCase());
}

function rowToExpenseRecord(
	row: typeof cashOperations.$inferSelect,
	clinicTimeZone: string,
): ExpenseRecord {
	const parsedMeta = expenseMetadataSchema.safeParse(row.metadata);
	const meta: ExpenseMetadata = parsedMeta.success ? parsedMeta.data : {};
	const dateStr = resolveExpenseDateInClinicTz(
		meta.expenseDate,
		row.createdAt ?? new Date(),
		clinicTimeZone,
	);
	const category = meta.category || mapReasonCodeToCategory(row.reasonCode);
	const createdIso = row.createdAt ? row.createdAt.toISOString() : new Date().toISOString();

	return {
		id: row.id,
		organizationId: row.organizationId,
		clinicId: meta.clinicId ?? null,
		category,
		amountKopecks: Number(row.amountKopecks ?? 0),
		expenseDate: dateStr,
		description: row.reasonText,
		vendorName: meta.vendorName ?? null,
		periodicity: meta.periodicity ?? "one_time",
		paymentMethod: meta.paymentMethod ?? "cashless_invoice",
		receiptUrl: meta.receiptUrl ?? row.kkmReceiptUrl ?? null,
		createdBy: row.operatorId ?? meta.createdBy ?? null,
		createdAt: createdIso,
		updatedAt: createdIso,
	};
}

const EXPENSE_AUTH_OPTIONS = {
	requireStaffToken: true,
} as const;

export const registerExpensesRoutes: FastifyPluginAsync = async (server) => {
	// 1. GET /api/expenses
	defineTenantQuery(server, {
		path: "/api/expenses",
		permission: CASHBOX_READ_PERMISSION,
		authOptions: EXPENSE_AUTH_OPTIONS,
			query: async ({ tx, principal, request, reply }) => {
				const organizationId = principal.organizationId;
				const parsed = listExpensesQuerySchema.safeParse(request.query);
				if (!parsed.success) {
					reply.status(400);
					return {
						error: "InvalidQuery",
						message: "Некорректные параметры фильтрации расходов.",
					};
				}

				const { startDate, endDate, category, limit } = parsed.data;
				const effectiveLimit = limit ?? 500;
				const clinicTz = await resolveClinicTimeZone(tx, organizationId);

				const conditions = [
					eq(cashOperations.organizationId, organizationId),
					eq(cashOperations.operationType, "expense"),
					notStornoedExpenseCondition(organizationId),
					isNotSandboxCashOperationSql(),
				];

				const expenseDateSql = expenseDateInClinicTzSql(
					cashOperations.metadata,
					cashOperations.createdAt,
					clinicTz,
				);
				if (startDate) {
					conditions.push(sql`${expenseDateSql} >= ${startDate}::date`);
				}
				if (endDate) {
					conditions.push(sql`${expenseDateSql} <= ${endDate}::date`);
				}
				if (category) {
					conditions.push(sql`(${cashOperations.metadata}->>'category') = ${category}`);
				}

				const rows = await tx
					.select()
					.from(cashOperations)
					.where(and(...conditions))
					.orderBy(desc(cashOperations.createdAt), desc(cashOperations.id))
					.limit(effectiveLimit);

				const filtered = rows.map((r) => rowToExpenseRecord(r, clinicTz));
				return { data: filtered, total: filtered.length };
			},
	});

	// 2. POST /api/expenses
	defineTenantMutation(server, {
		method: "POST",
		path: "/api/expenses",
		permission: CASHBOX_WRITE_PERMISSION,
		authOptions: EXPENSE_AUTH_OPTIONS,
			idempotency: "optional_header",
			execute: async ({ tx, principal, request, reply }) => {
				const organizationId = principal.organizationId;
				const parsed = createExpenseBodySchema.safeParse(request.body);
				if (!parsed.success) {
					request.log.error({ issues: parsed.error.issues, body: request.body }, "Expense validation failed");
					reply.status(400);
					return {
						error: "ValidationError",
						message: "Некорректные данные для создания расхода.",
						details: parsed.error.issues,
					};
				}

				const data = parsed.data;
				const reasonCode = mapCategoryToReasonCode(data.category);
				const clinicTz = await resolveClinicTimeZone(tx, organizationId);
				await assertAccountingPeriodOpen(tx, organizationId, data.expenseDate, clinicTz);

				await ensureOrganizationCashBoxes(tx, organizationId);
				await ensureOrganizationExpenseReasons(tx, organizationId);

				const [reason] = await tx
					.select()
					.from(cashExpenseReasons)
					.where(and(eq(cashExpenseReasons.organizationId, organizationId), eq(cashExpenseReasons.code, reasonCode)))
					.limit(1);

				// Детерминированный порядок блокировок: cashBoxes -> cashBoxShifts (ORDER BY id ASC FOR UPDATE)
				const targetType = data.paymentMethod === "cash" || data.paymentMethod === "cash_register" ? "main" : "account";
				let targetBox: typeof cashBoxes.$inferSelect | undefined;
				if (data.clinicId) {
					const [branchBox] = await tx
						.select()
						.from(cashBoxes)
						.where(
							and(
								eq(cashBoxes.organizationId, organizationId),
								eq(cashBoxes.type, targetType),
								eq(cashBoxes.branchId, data.clinicId),
							),
						)
						.orderBy(asc(cashBoxes.id))
						.for("update")
						.limit(1);
					targetBox = branchBox;
				}
				if (!targetBox) {
					const [orgBox] = await tx
						.select()
						.from(cashBoxes)
						.where(and(eq(cashBoxes.organizationId, organizationId), eq(cashBoxes.type, targetType)))
						.orderBy(asc(cashBoxes.id))
						.for("update")
						.limit(1);
					targetBox = orgBox;
				}

				if (!targetBox) {
					const [fallback] = await tx
						.select()
						.from(cashBoxes)
						.where(eq(cashBoxes.organizationId, organizationId))
						.orderBy(asc(cashBoxes.id))
						.for("update")
						.limit(1);
					targetBox = fallback;
				}

				if (!targetBox) {
					reply.status(400);
					return {
						error: "NoCashBox",
						message: "Кассовые счета организации не найдены для списания расхода.",
					};
				}

				const expenseKop = data.amountKopecks;
				const rawBalanceBeforeKopBig = BigInt(targetBox.balanceKopecks ?? 0n);
				const expenseKopBig = BigInt(expenseKop);

				// LG-1 insufficient-funds guard: физический наличный ящик не уходит в минус.
				// Проверка внутри той же транзакции после SELECT ... FOR UPDATE кассы —
				// паттерн refundExecutionEngine.ts.
				if (!targetBox.isCashless && rawBalanceBeforeKopBig < expenseKopBig) {
					reply.status(400);
					return {
						error: "InsufficientFunds",
						message: `Недостаточно средств в кассе для списания расхода. Доступно: ${kopecksToNumericString(rawBalanceBeforeKopBig)} ₽, запрошено: ${kopecksToNumericString(expenseKopBig)} ₽.`,
					};
				}

				// Для безналичного расчётного счёта (isCashless) клиника вправе фиксировать
				// оплаченный по банку расход в P&L без предварительного пополнения cash_boxes.
				// Чтобы не нарушать DDL 0348 (CHECK balance_kopecks >= 0 и balance_before/after >= 0)
				// и не уводить регистр кассы в минус, при нехватке остатка на безналичном счёте
				// проводим расход как внекассовый безналичный (isOffRegisterCashless: true).
				const isOffRegisterCashless =
					targetBox.isCashless && rawBalanceBeforeKopBig < expenseKopBig;
				const balanceBeforeKopBig =
					rawBalanceBeforeKopBig < 0n ? 0n : rawBalanceBeforeKopBig;
				const balanceAfterKopBig = isOffRegisterCashless
					? balanceBeforeKopBig
					: balanceBeforeKopBig - expenseKopBig;

				const [activeShift] = await tx
					.select()
					.from(cashBoxShifts)
					.where(
						and(
							eq(cashBoxShifts.organizationId, organizationId),
							eq(cashBoxShifts.cashBoxId, targetBox.id),
							eq(cashBoxShifts.status, "open"),
						),
					)
					.orderBy(asc(cashBoxShifts.id))
					.for("update")
					.limit(1);

				if (!isOffRegisterCashless) {
					await tx
						.update(cashBoxes)
						.set({
							balanceKopecks: balanceAfterKopBig,
							updatedAt: new Date(),
						})
						.where(and(eq(cashBoxes.id, targetBox.id), eq(cashBoxes.organizationId, organizationId)));

					if (activeShift) {
						const prevExpenseKopBig = BigInt(activeShift.expenseTotalKopecks ?? 0n);
						const nextExpenseKopBig = prevExpenseKopBig + expenseKopBig;
						await tx
							.update(cashBoxShifts)
							.set({
								expenseTotalKopecks: nextExpenseKopBig,
								updatedAt: new Date(),
							})
							.where(and(eq(cashBoxShifts.id, activeShift.id), eq(cashBoxShifts.organizationId, organizationId)));
					}
				}

				const metadata: ExpenseMetadata = {
					category: data.category,
					clinicId: data.clinicId,
					vendorName: data.vendorName,
					periodicity: data.periodicity,
					paymentMethod: data.paymentMethod,
					receiptUrl: data.receiptUrl,
					expenseDate: data.expenseDate,
					createdBy: data.createdBy,
					...(isOffRegisterCashless ? { isOffRegisterCashless: true } : {}),
				};

				const [operation] = await tx
					.insert(cashOperations)
					.values({
						organizationId,
						cashBoxId: targetBox.id,
						shiftId: activeShift?.id ?? null,
						operationType: "expense",
						amountKopecks: expenseKopBig,
						balanceBeforeKopecks: balanceBeforeKopBig,
						balanceAfterKopecks: balanceAfterKopBig,
						reasonId: reason?.id ?? null,
						reasonCode: reason?.code ?? reasonCode,
						reasonText: data.description ?? reason?.name ?? data.category,
						operatorId: data.createdBy ?? null,
						kkmReceiptUrl: data.receiptUrl ?? null,
						metadata,
					})
					.returning();

				if (!operation) {
					throw new Error("Не удалось записать расходную операцию в кассу.");
				}

				reply.status(201);
				return { success: true, data: rowToExpenseRecord(operation, clinicTz) };
			},
	});

	// 3. GET /api/expenses/summary
	defineTenantQuery(server, {
		path: "/api/expenses/summary",
		permission: CASHBOX_READ_PERMISSION,
		authOptions: EXPENSE_AUTH_OPTIONS,
			query: async ({ tx, principal, request, reply }) => {
				const organizationId = principal.organizationId;
				const parsed = summaryQuerySchema.safeParse(request.query);
				if (!parsed.success) {
					reply.status(400);
					return {
						error: "InvalidQuery",
						message: "Некорректные параметры отчёта.",
					};
				}

				const { month, revenueKopecks, revenueRub } = parsed.data;
				const role = (principal.role ?? "").toLowerCase().trim();
				let canReadPnl = role === "owner" || role === "director";
				if (!canReadPnl) {
					const overrides = await fetchRoleMatrixOverrides(organizationId, tx);
					canReadPnl = resolveExecutivePnlWithOverrides(role, overrides);
					if (!canReadPnl && role === "doctor") {
						const [orgRec] = await tx
							.select({ clinicMode: organizations.clinicMode })
							.from(organizations)
							.where(eq(organizations.id, organizationId))
							.limit(1);
						canReadPnl = isSoloCashboxClinicMode(orgRec?.clinicMode);
					}
				}

				const requestedRevenueKop =
					canReadPnl && revenueKopecks !== undefined && revenueKopecks > 0
						? revenueKopecks
						: canReadPnl && revenueRub !== undefined && revenueRub > 0
							? rublesToKopecks(revenueRub)
							: 0;

				const clinicTz = await resolveClinicTimeZone(tx, organizationId);
				const validClinicTz = resolveValidIanaTimeZone(clinicTz);
				const monthMatch = month ? /^(\d{4})-(0[1-9]|1[0-2])$/.exec(month.trim()) : null;
				const firstDayYmd = monthMatch ? `${monthMatch[1]}-${monthMatch[2]}-01` : null;
				const nextFirstDayYmd = firstDayYmd ? addCalendarMonthsYmd(firstDayYmd, 1) : null;
				const expenseDateSql = expenseDateInClinicTzSql(
					cashOperations.metadata,
					cashOperations.createdAt,
					clinicTz,
				);

				// Keyset-агрегация расходов с SQL-фильтром месяца (O(1) RAM на 4 ГБ ОЗУ)
				const EXPENSE_BATCH_SIZE = 500;
				let lastExpenseId: string | null = null;
				let totalExpensesKop = 0;
				let expenseCount = 0;
				const categoryTotalsKopecks: Record<ExpenseCategory, number> = {
					rent: 0,
					salaries: 0,
					lab_costs: 0,
					supplies: 0,
					utilities: 0,
					taxes_fees: 0,
					marketing: 0,
					equipment_lease: 0,
					insurance: 0,
					maintenance: 0,
					license_software: 0,
					other: 0,
				};
				while (true) {
					const batchRows = await tx
						.select()
						.from(cashOperations)
						.where(
							and(
								eq(cashOperations.organizationId, organizationId),
								eq(cashOperations.operationType, "expense"),
								notStornoedExpenseCondition(organizationId),
								isNotSandboxCashOperationSql(),
								...(firstDayYmd && nextFirstDayYmd
									? [
											sql`${expenseDateSql} >= ${firstDayYmd}::date`,
											sql`${expenseDateSql} < ${nextFirstDayYmd}::date`,
										]
									: []),
								...(lastExpenseId !== null ? [gt(cashOperations.id, lastExpenseId)] : []),
							),
						)
						.orderBy(asc(cashOperations.id))
						.limit(EXPENSE_BATCH_SIZE);

					if (batchRows.length === 0) break;
					for (const r of batchRows) {
						const rec = rowToExpenseRecord(r, clinicTz);
						if (month && !rec.expenseDate.startsWith(month)) continue;
						totalExpensesKop += rec.amountKopecks;
						expenseCount += 1;
						categoryTotalsKopecks[rec.category] =
							(categoryTotalsKopecks[rec.category] || 0) + rec.amountKopecks;
					}
					if (batchRows.length < EXPENSE_BATCH_SIZE) break;
					lastExpenseId = batchRows[batchRows.length - 1]?.id ?? null;
					if (lastExpenseId === null) break;
				}

				const summary = calculateMonthlyExpensesSummary([]);
				const aggregatedSummary = {
					...summary,
					totalExpensesKopecks: totalExpensesKop,
					totalExpensesRub: kopecksToRub(totalExpensesKop),
					categoryTotalsKopecks,
					categoryTotalsRub: {
						rent: kopecksToRub(categoryTotalsKopecks.rent),
						salaries: kopecksToRub(categoryTotalsKopecks.salaries),
						lab_costs: kopecksToRub(categoryTotalsKopecks.lab_costs),
						supplies: kopecksToRub(categoryTotalsKopecks.supplies),
						utilities: kopecksToRub(categoryTotalsKopecks.utilities),
						taxes_fees: kopecksToRub(categoryTotalsKopecks.taxes_fees),
						marketing: kopecksToRub(categoryTotalsKopecks.marketing),
						equipment_lease: kopecksToRub(categoryTotalsKopecks.equipment_lease),
						insurance: kopecksToRub(categoryTotalsKopecks.insurance),
						maintenance: kopecksToRub(categoryTotalsKopecks.maintenance),
						license_software: kopecksToRub(categoryTotalsKopecks.license_software),
						other: kopecksToRub(categoryTotalsKopecks.other),
					},
					expenseCount,
				};

				// Мандат 8n: выручка, чистая прибыль и маржа отдаются СТРОГО при праве analytics.pnl
				// (роли finance.read вроде senior_admin/administrator/registrar/curator получают profit: null)
				if (!canReadPnl) {
					return {
						data: {
							summary: aggregatedSummary,
							profit: null,
						},
					};
				}

				let monthRevenueKop = 0;
				if (requestedRevenueKop === 0 && firstDayYmd && nextFirstDayYmd) {
					const monthStartUtc = getClinicDayBoundsUtc(firstDayYmd, validClinicTz).startUtc;
					const monthEndExclusiveUtc = getClinicDayBoundsUtc(nextFirstDayYmd, validClinicTz).startUtc;
					const paymentTimestamp = sql`coalesce(${payments.paidAt}, ${payments.createdAt})`;
					const PAYMENT_BATCH_SIZE = 500;
					let lastPaymentId: string | null = null;
					let netRevenueKopBig = 0n;
					while (true) {
						const periodPayments = await tx
							.select({
								id: payments.id,
								amountKopecks: payments.amountKopecks,
								status: payments.status,
								fiscalReceipt: payments.fiscalReceipt,
							})
							.from(payments)
							.where(
								and(
									eq(payments.organizationId, organizationId),
									inArray(payments.status, ["paid", "refunded"]),
									gte(paymentTimestamp, monthStartUtc),
									lt(paymentTimestamp, monthEndExclusiveUtc),
									isNotSandboxPaymentSql(),
									isNotVoidedOrCancelledInvoicePaymentSql(organizationId),
									...(lastPaymentId !== null ? [gt(payments.id, lastPaymentId)] : []),
								),
							)
							.orderBy(asc(payments.id))
							.limit(PAYMENT_BATCH_SIZE);

						if (periodPayments.length === 0) break;

						const positiveRefundedIds = periodPayments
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
							positiveRefundedIds.length > 0
								? await findPairedRefundOriginalPaymentIds(tx, organizationId, positiveRefundedIds)
								: new Set<string>();
						const issuedRefundDocIds =
							positiveRefundedIds.length > 0
								? await findIssuedRefundDocumentPaymentIds(tx, organizationId, positiveRefundedIds)
								: new Set<string>();

						for (const p of periodPayments) {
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
										  (hasInPlaceFlag || issuedRefundDocIds.has(p.id))
										? {
												kind: "ignored" as const,
												isRefund: true,
												absKopecks: originalPosKop,
												signedKopecks: 0n,
											}
										: classifyPaymentFlowRecord(p, "flow");
							if (flow.kind === "ignored") continue;
							netRevenueKopBig += flow.signedKopecks;
						}

						if (periodPayments.length < PAYMENT_BATCH_SIZE) break;
						lastPaymentId = periodPayments[periodPayments.length - 1]?.id ?? null;
						if (lastPaymentId === null) break;
					}
					monthRevenueKop =
						netRevenueKopBig > 0n
							? requireSafeKopecksNumber(netRevenueKopBig, "expenses.summary.monthRevenueKop")
							: 0;
				}

				const effectiveRevenueKop = requestedRevenueKop > 0 ? requestedRevenueKop : monthRevenueKop;
				const profit = calculateNetProfitAndMargin(
					kopecksToRub(effectiveRevenueKop),
					aggregatedSummary.totalExpensesRub,
				);

				return {
					data: {
						summary: aggregatedSummary,
						profit,
					},
				};
			},
	});

	// 4. DELETE /api/expenses/:id
	// Мандат безопасности [SEC-06] & 8n: сторнирование расхода разрешено руководству, бухгалтерии и ст. администратору
	// и сопровождается обязательной фиксацией в журнале аудита audit_events в единой транзакции.
	// door-validation: none — удаление расхода по URL-параметру :id без тела запроса
	defineTenantMutation(server, {
		method: "DELETE",
		path: "/api/expenses/:id",
		permission: EXPENSE_DELETE_PERMISSION,
		authOptions: EXPENSE_AUTH_OPTIONS,
			idempotency: "optional_header",
			execute: async ({ tx, principal, request, reply }) => {
				if (!canDeleteExpenseRole(principal.role)) {
					reply.status(403);
					return {
						error: "PermissionDenied",
						permission: "finance.expenses.delete",
						role: principal.role,
						message: "Удаление расходных операций разрешено только руководству, бухгалтерии или старшему администратору клиники.",
					};
				}

				const organizationId = principal.organizationId;
				const paramsParsed = z.object({ id: z.string().uuid() }).safeParse(request.params);
				if (!paramsParsed.success) {
					reply.status(400);
					return {
						error: "ValidationError",
						message: "Некорректный идентификатор расхода (ожидается UUID).",
					};
				}
				const { id } = paramsParsed.data;

				const [op] = await tx
					.select()
					.from(cashOperations)
					.where(
						and(
							eq(cashOperations.id, id),
							eq(cashOperations.organizationId, organizationId),
							eq(cashOperations.operationType, "expense"),
							notStornoedExpenseCondition(organizationId),
						),
					)
					.orderBy(asc(cashOperations.id))
					.for("update")
					.limit(1);

				if (!op) {
					reply.status(404);
					return {
						error: "NotFound",
						message: "Расходная операция не найдена или уже сторнирована.",
					};
				}

				const clinicTz = await resolveClinicTimeZone(tx, organizationId);
				const opMeta = toPlainRecord(op.metadata);
				const expenseDateToCheck = resolveExpenseDateInClinicTz(
					opMeta.expenseDate,
					op.createdAt ?? new Date(),
					clinicTz,
				);
				await assertAccountingPeriodOpen(tx, organizationId, expenseDateToCheck, clinicTz);

				// Детерминированный порядок блокировок: cashBoxes -> cashBoxShifts
				const [box] = await tx
					.select()
					.from(cashBoxes)
					.where(and(eq(cashBoxes.id, op.cashBoxId), eq(cashBoxes.organizationId, organizationId)))
					.orderBy(asc(cashBoxes.id))
					.for("update")
					.limit(1);

				const isOffRegisterCashless = opMeta.isOffRegisterCashless === true;
				const refundKop = resolveSafeKop(op.amountKopecks);
				const refundKopBig = BigInt(op.amountKopecks ?? 0n);
				const rawBalanceBeforeKopBig = box ? BigInt(box.balanceKopecks ?? 0n) : 0n;
				const balanceBeforeKopBig =
					rawBalanceBeforeKopBig < 0n ? 0n : rawBalanceBeforeKopBig;
				const restoredKopBig = isOffRegisterCashless
					? balanceBeforeKopBig
					: balanceBeforeKopBig + refundKopBig;

				if (box && !isOffRegisterCashless) {
					await tx
						.update(cashBoxes)
						.set({
							balanceKopecks: restoredKopBig,
							updatedAt: new Date(),
						})
						.where(and(eq(cashBoxes.id, box.id), eq(cashBoxes.organizationId, organizationId)));
				}

				if (op.shiftId && !isOffRegisterCashless) {
					const [shiftRow] = await tx
						.select()
						.from(cashBoxShifts)
						.where(
							and(
								eq(cashBoxShifts.id, op.shiftId),
								eq(cashBoxShifts.organizationId, organizationId),
								eq(cashBoxShifts.status, "open"),
							),
						)
						.orderBy(asc(cashBoxShifts.id))
						.for("update")
						.limit(1);
					if (shiftRow) {
						const curExpKopBig = BigInt(shiftRow.expenseTotalKopecks ?? 0n);
						const nextExpKopBig = curExpKopBig > refundKopBig ? curExpKopBig - refundKopBig : 0n;
						await tx
							.update(cashBoxShifts)
							.set({
								expenseTotalKopecks: nextExpKopBig,
								updatedAt: new Date(),
							})
							.where(and(eq(cashBoxShifts.id, shiftRow.id), eq(cashBoxShifts.organizationId, organizationId)));
					}
				}

				// Append-only сторно-проводка вместо физического DELETE из cash_operations
				const [stornoOp] = await tx
					.insert(cashOperations)
					.values({
						organizationId,
						cashBoxId: op.cashBoxId,
						shiftId: op.shiftId ?? null,
						operationType: "introduction",
						amountKopecks: refundKopBig,
						balanceBeforeKopecks: balanceBeforeKopBig,
						balanceAfterKopecks: restoredKopBig,
						reasonId: op.reasonId ?? null,
						reasonCode: op.reasonCode ?? null,
						reasonText: `Сторно расхода: ${op.reasonText || "без описания"}`,
						operatorId: op.operatorId ?? null,
						metadata: {
							isStorno: true,
							stornoType: "expense_annulment",
							originalCashOperationId: op.id,
							annulledCashOperationId: op.id,
							...(isOffRegisterCashless ? { isOffRegisterCashless: true } : {}),
							expenseDate:
								typeof opMeta.expenseDate === "string" ? opMeta.expenseDate : undefined,
						},
					})
					.returning();

				let actorUserId: string | null = null;
				const identityUserId =
					typeof principal.userId === "string" ? principal.userId : null;
				if (
					identityUserId &&
					/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
						identityUserId,
					)
				) {
					const [existingUser] = await tx
						.select({ id: users.id })
						.from(users)
						.where(
							and(
								eq(users.id, identityUserId),
								eq(users.organizationId, organizationId),
							),
						)
						.limit(1);
					if (existingUser) {
						actorUserId = existingUser.id;
					}
				}

				const amountKopSafe = serializeAuditMetaKopecks(refundKopBig);
				await recordAuditWithMetaInTx(tx, organizationId, {
					entityType: "cash_operation",
					entityId: id,
					action: "delete_expense",
					actorUserId,
					ipAddress: request.ip ?? null,
					reason: `Сторно расходной операции на сумму ${kopecksToRub(refundKop).toFixed(2)} руб. (${op.reasonText || "без описания"})${stornoOp ? ` [storno:${stornoOp.id}]` : ""}`,
					meta: {
						amountKopecks: amountKopSafe,
						oldState: {
							cashBoxId: op.cashBoxId,
							operationType: op.operationType,
							amountKopecks: amountKopSafe,
							reasonCode: op.reasonCode ?? null,
							isOffRegisterCashless,
							expenseDate:
								typeof opMeta.expenseDate === "string"
									? opMeta.expenseDate
									: null,
						},
						newState: {
							stornoOperationId: stornoOp?.id ?? null,
							status: "stornoed",
							restoredBoxBalanceKopecks:
								serializeAuditMetaKopecks(restoredKopBig),
						},
					},
				});

				return { success: true, id };
			},
	});
};
