/**
 * apps/api/src/routes/bankStatements.ts
 *
 * DENTE Dental CRM — 1C Bank Statement (1CClientBankExchange) Upload, Persistence & Reconciliation API.
 * Wave 130 & Mandates 8b, 8e, 8bm, 8bo: PG18 RLS persistence, dedup, cash_operations matching.
 */

import { and, asc, desc, eq, gte, inArray, lte, notExists, sql } from "drizzle-orm";
import type { FastifyPluginAsync } from "fastify";
import { z } from "zod";
import {
	isValidUuid,
	kopecksToRub,
	matchClinicExpensesWithBankOrders,
	parse1CBankStatement,
	sha256Hex,
	type BankMatcherExpenseItem,
} from "@dental/shared";
import { defineTenantMutation, defineTenantQuery } from "../core/routeFactories.js";
import { requireSafeKopecksNumber } from "../core/safeJson.js";
import type { TenantDb } from "../db/rls.js";
import { FINANCE_CASHBOX_WRITE_PERMISSION } from "../security/financeWriteGuard.js";
import {
	bankStatements,
	bankStatementTransactions,
	cashOperations,
	organizations,
	users,
} from "../db/schema.js";
import {
	formatDateIsoInTimeZone,
	resolveClinicTimeZone,
} from "./payrollModules/payrollTypesAndQueries.js";

const bankStatementParamsSchema = z
	.object({
		statementId: z
			.string()
			.refine(
				(val) => val.trim() === val && isValidUuid(val),
				"Параметр statementId должен быть валидным UUID.",
			),
	})
	.strict();

const uploadBankStatementSchema = z
	.object({
		content: z
			.string()
			.min(1, "Содержимое файла выписки не может быть пустым")
			.max(10_000_000, "Размер файла выписки превышает допустимый лимит (10 МБ)"),
		filename: z.string().max(255).optional(),
		contentEncoding: z.enum(["utf-8", "base64-windows-1251"]).optional().default("utf-8"),
		organizationId: z.string().uuid().optional(),
		clinicId: z.string().uuid().optional().nullable(),
	})
	.strict();

function parseStatementDateMs(raw: string | null | undefined): number | null {
	if (!raw) return null;
	const trimmed = raw.trim();
	const ru = /^(\d{2})\.(\d{2})\.(\d{4})/.exec(trimmed);
	if (ru) {
		const dt = new Date(Date.UTC(Number(ru[3]), Number(ru[2]) - 1, Number(ru[1])));
		return Number.isNaN(dt.getTime()) ? null : dt.getTime();
	}
	const iso = /^(\d{4})-(\d{2})-(\d{2})/.exec(trimmed);
	if (iso) {
		const dt = new Date(Date.UTC(Number(iso[1]), Number(iso[2]) - 1, Number(iso[3])));
		return Number.isNaN(dt.getTime()) ? null : dt.getTime();
	}
	return null;
}

function decodeStatementContent(content: string, encoding: "utf-8" | "base64-windows-1251"): string {
	const cleaned = content.replace(/^\uFEFF/, "");
	if (encoding === "base64-windows-1251") {
		const buf = Buffer.from(cleaned, "base64");
		return new TextDecoder("windows-1251").decode(buf).replace(/^\uFEFF/, "");
	}
	return cleaned;
}

const BANK_STATEMENT_TX_LIMIT = 1000;

function parseStatementKopecksBigInt(value: unknown, field: string): bigint {
	if (value === null || value === undefined) return 0n;
	if (typeof value === "bigint") return value;
	if (typeof value === "number") {
		if (!Number.isSafeInteger(value)) {
			throw new RangeError(`${field} out of safe integer range: ${String(value)}`);
		}
		return BigInt(value);
	}
	if (typeof value === "string") {
		const trimmed = value.trim();
		if (!/^-?\d+$/.test(trimmed)) {
			throw new TypeError(`Invalid integer kopecks for ${field}: ${value}`);
		}
		return BigInt(trimmed);
	}
	throw new TypeError(`Unsupported kopecks value for ${field}: ${String(value)}`);
}

async function queryMatchedTotalKopecksInTx(
	tx: TenantDb,
	organizationId: string,
	statementId: string,
): Promise<number> {
	const [agg] = await tx
		.select({
			totalMatchedKopecks: sql<string | bigint>`coalesce(sum(${bankStatementTransactions.amountKopecks}) filter (where ${bankStatementTransactions.matchStatus} = 'matched'), 0)::bigint`,
		})
		.from(bankStatementTransactions)
		.where(
			and(
				eq(bankStatementTransactions.organizationId, organizationId),
				eq(bankStatementTransactions.statementId, statementId),
			),
		);
	return requireSafeKopecksNumber(
		parseStatementKopecksBigInt(agg?.totalMatchedKopecks, "totalMatchedKopecks"),
		"totalMatchedKopecks",
	);
}

function serializeStatementHeader(row: typeof bankStatements.$inferSelect) {
	const openingKop = requireSafeKopecksNumber(row.openingBalanceKopecks, "openingBalanceKopecks");
	const closingKop = requireSafeKopecksNumber(row.closingBalanceKopecks, "closingBalanceKopecks");
	const incomingKop = requireSafeKopecksNumber(row.totalIncomingKopecks, "totalIncomingKopecks");
	const outgoingKop = requireSafeKopecksNumber(row.totalOutgoingKopecks, "totalOutgoingKopecks");
	return {
		id: row.id,
		sourceFilename: row.sourceFilename,
		sourceHash: row.sourceHash,
		bankAccountNumber: row.bankAccountNumber,
		periodStart: row.periodStart,
		periodEnd: row.periodEnd,
		openingBalanceKopecks: openingKop,
		closingBalanceKopecks: closingKop,
		totalIncomingKopecks: incomingKop,
		totalOutgoingKopecks: outgoingKop,
		openingBalanceRub: kopecksToRub(openingKop),
		closingBalanceRub: kopecksToRub(closingKop),
		totalReceivedRub: kopecksToRub(incomingKop),
		totalDeductedRub: kopecksToRub(outgoingKop),
		transactionCount: row.transactionCount,
		matchedCount: row.matchedCount,
		unmatchedCount: row.unmatchedCount,
		createdAt: row.createdAt.toISOString(),
	};
}

function serializeStatementTx(row: typeof bankStatementTransactions.$inferSelect) {
	const amountKop = requireSafeKopecksNumber(row.amountKopecks, "amountKopecks");
	return {
		id: row.id,
		statementId: row.statementId,
		documentNumber: row.documentNumber,
		documentDate: row.documentDate,
		direction: row.direction,
		amountKopecks: amountKop,
		amountRub: kopecksToRub(amountKop),
		payerName: row.payerName,
		payerInn: row.payerInn,
		receiverName: row.receiverName,
		receiverInn: row.receiverInn,
		paymentPurpose: row.paymentPurpose,
		matchStatus: row.matchStatus,
		matchedCashOperationId: row.matchedCashOperationId,
		createdAt: row.createdAt.toISOString(),
	};
}

const BANK_AUTH_OPTIONS = {
	requireStaffToken: true,
} as const;

class BankStatementUploadError extends Error {
	readonly statusCode: number;
	readonly errorCode: string;
	readonly details?: unknown;

	constructor(statusCode: number, errorCode: string, message: string, details?: unknown) {
		super(message);
		this.name = "BankStatementUploadError";
		this.statusCode = statusCode;
		this.errorCode = errorCode;
		if (details !== undefined) {
			this.details = details;
		}
	}
}

export const registerBankStatementsRoutes: FastifyPluginAsync = async (server) => {
	const registerUpload = (path: string) => {
		defineTenantMutation(server, {
			method: "POST",
			path,
			permission: FINANCE_CASHBOX_WRITE_PERMISSION,
			authOptions: BANK_AUTH_OPTIONS,
			idempotency: "required_header",
			onHandlerError: async (err, reply) => {
				if (err instanceof BankStatementUploadError) {
					await reply.status(err.statusCode).send({
						error: err.errorCode,
						message: err.message,
						...(err.details !== undefined ? { details: err.details } : {}),
					});
					return true;
				}
				return false;
			},
			execute: async ({ tx, principal, request, reply }) => {
				const organizationId = principal.organizationId;
				const userId = principal.userId || "";

				const parsed = uploadBankStatementSchema.safeParse(request.body);
				if (!parsed.success) {
					throw new BankStatementUploadError(
						400,
						"ValidationError",
						"Некорректные данные запроса выписки 1С.",
						parsed.error.issues,
					);
				}

				if (parsed.data.organizationId && parsed.data.organizationId !== organizationId) {
					return reply.status(403).send({
						error: "TenantMismatch",
						message: "Указанная организация не совпадает с авторизованным арендатором.",
					});
				}

				const decodedContent = decodeStatementContent(
					parsed.data.content,
					parsed.data.contentEncoding,
				);
				const normalizedForHash = decodedContent.replace(/\r\n/g, "\n").trim();
				const sourceHash = sha256Hex(normalizedForHash);
				const sourceFilename = parsed.data.filename?.trim() || "1c_bank_statement.txt";

				const [orgMeta] = await tx
					.select({
						name: organizations.name,
						inn: organizations.inn,
						kpp: organizations.kpp,
					})
					.from(organizations)
					.where(eq(organizations.id, organizationId))
					.limit(1);
				const clinicTz = await resolveClinicTimeZone(tx, organizationId);

				let registry: ReturnType<typeof parse1CBankStatement>;
				try {
					registry = parse1CBankStatement(decodedContent, {
						clinicName: orgMeta?.name,
						clinicInn: orgMeta?.inn ?? undefined,
						clinicKpp: orgMeta?.kpp,
					});
				} catch (err: unknown) {
					const msg =
						err instanceof Error ? err.message : "Ошибка синтаксического разбора файла выписки 1С";
					throw new BankStatementUploadError(400, "InvalidBankStatement", msg);
				}

				await tx.execute(
					sql`SELECT pg_advisory_xact_lock(hashtextextended(${`${organizationId}:bank_stmt:${sourceHash}`}, 0))`,
				);

				const [existingStatement] = await tx
					.select()
					.from(bankStatements)
					.where(
						and(
							eq(bankStatements.organizationId, organizationId),
							eq(bankStatements.sourceHash, sourceHash),
						),
					)
					.limit(1);

				let txResult: {
					deduplicated: boolean;
					truncated: boolean;
					statement: typeof bankStatements.$inferSelect;
					transactions: Array<typeof bankStatementTransactions.$inferSelect>;
					registry: ReturnType<typeof parse1CBankStatement>;
					totalMatchedKopecks: number;
				};

				if (existingStatement) {
					const rawExistingTxs = await tx
						.select()
						.from(bankStatementTransactions)
						.where(
							and(
								eq(bankStatementTransactions.organizationId, organizationId),
								eq(bankStatementTransactions.statementId, existingStatement.id),
							),
						)
						.orderBy(asc(bankStatementTransactions.createdAt), asc(bankStatementTransactions.id))
						.limit(BANK_STATEMENT_TX_LIMIT + 1);
					const truncated = rawExistingTxs.length > BANK_STATEMENT_TX_LIMIT;
					const existingTxs = truncated
						? rawExistingTxs.slice(0, BANK_STATEMENT_TX_LIMIT)
						: rawExistingTxs;
					txResult = {
						deduplicated: true,
						truncated,
						statement: existingStatement,
						transactions: existingTxs,
						registry,
						totalMatchedKopecks: await queryMatchedTotalKopecksInTx(
							tx,
							organizationId,
							existingStatement.id,
						),
					};
				} else {
					const openingKop = registry.openingBalanceKopecks ?? 0;
					const closingKop = registry.closingBalanceKopecks ?? 0;
					const incomingKop = registry.totalReceivedKopecks ?? 0;
					const outgoingKop = registry.totalDeductedKopecks ?? 0;

					let resolvedUploadedByUserId: string | null = null;
					if (userId.trim() === userId && isValidUuid(userId)) {
						const [userRow] = await tx
							.select({ id: users.id })
							.from(users)
							.where(and(eq(users.id, userId), eq(users.organizationId, organizationId)))
							.limit(1);
						resolvedUploadedByUserId = userRow?.id ?? null;
					}

					const [insertedStatement] = await tx
						.insert(bankStatements)
						.values({
							organizationId,
							uploadedByUserId: resolvedUploadedByUserId,
							sourceFilename,
							sourceHash,
							bankAccountNumber: registry.accountNumber || "",
							periodStart: registry.dateFrom || null,
							periodEnd: registry.dateTo || null,
							openingBalanceKopecks: BigInt(openingKop),
							closingBalanceKopecks: BigInt(closingKop),
							totalIncomingKopecks: BigInt(incomingKop),
							totalOutgoingKopecks: BigInt(outgoingKop),
							transactionCount: registry.orders.length,
							matchedCount: 0,
							unmatchedCount: registry.orders.length,
						})
						.onConflictDoNothing({
							target: [bankStatements.organizationId, bankStatements.sourceHash],
						})
						.returning();

					const effectiveStatement =
						insertedStatement ??
						(
							await tx
								.select()
								.from(bankStatements)
								.where(
									and(
										eq(bankStatements.organizationId, organizationId),
										eq(bankStatements.sourceHash, sourceHash),
									),
								)
								.limit(1)
						)[0];

					if (!effectiveStatement) {
						throw new Error("Не удалось сохранить заголовок банковской выписки в базе данных");
					}

					if (!insertedStatement) {
						const rawExistingTxs = await tx
							.select()
							.from(bankStatementTransactions)
							.where(
								and(
									eq(bankStatementTransactions.organizationId, organizationId),
									eq(bankStatementTransactions.statementId, effectiveStatement.id),
								),
							)
							.orderBy(asc(bankStatementTransactions.createdAt), asc(bankStatementTransactions.id))
							.limit(BANK_STATEMENT_TX_LIMIT + 1);
						const truncated = rawExistingTxs.length > BANK_STATEMENT_TX_LIMIT;
						const existingTxs = truncated
							? rawExistingTxs.slice(0, BANK_STATEMENT_TX_LIMIT)
							: rawExistingTxs;
						txResult = {
							deduplicated: true,
							truncated,
							statement: effectiveStatement,
							transactions: existingTxs,
							registry,
							totalMatchedKopecks: await queryMatchedTotalKopecksInTx(
								tx,
								organizationId,
								effectiveStatement.id,
							),
						};
					} else {
						const orderDateMs = registry.orders
							.map((o) => parseStatementDateMs(o.date))
							.filter((ms): ms is number => ms !== null);
						const startMs = parseStatementDateMs(registry.dateFrom) ?? (orderDateMs.length > 0 ? Math.min(...orderDateMs) : null);
						const endMs = parseStatementDateMs(registry.dateTo) ?? (orderDateMs.length > 0 ? Math.max(...orderDateMs) : null);
						const windowMs = 7 * 86_400_000;

						const expenseFilters = [
							eq(cashOperations.organizationId, organizationId),
							inArray(cashOperations.operationType, ["expense", "supplier_payment", "withdrawal", "payout"]),
							notExists(
								tx
									.select({ one: sql`1` })
									.from(bankStatementTransactions)
									.where(
										and(
											eq(bankStatementTransactions.organizationId, organizationId),
											eq(bankStatementTransactions.matchedCashOperationId, cashOperations.id),
										),
									),
							),
						];
						if (startMs !== null) {
							expenseFilters.push(gte(cashOperations.createdAt, new Date(startMs - windowMs)));
						}
						if (endMs !== null) {
							expenseFilters.push(lte(cashOperations.createdAt, new Date(endMs + windowMs + 86_400_000)));
						}

						const expenseCashOps = await tx
							.select({
								id: cashOperations.id,
								amountKopecks: cashOperations.amountKopecks,
								reasonText: cashOperations.reasonText,
								createdAt: cashOperations.createdAt,
							})
							.from(cashOperations)
							.where(and(...expenseFilters))
							.orderBy(asc(cashOperations.id))
							.for("update")
							.limit(1000);

						const clinicExpenses: BankMatcherExpenseItem[] = expenseCashOps.map((op) => {
							const resolvedKopBig = parseStatementKopecksBigInt(
								op.amountKopecks,
								"cashOperation.amountKopecks",
							);
							const absKopBig = resolvedKopBig < 0n ? -resolvedKopBig : resolvedKopBig;
							return {
								id: op.id,
								amountKopecks: requireSafeKopecksNumber(absKopBig, "cashOperation.amountKopecks"),
								supplierName: op.reasonText,
								date: formatDateIsoInTimeZone(op.createdAt, clinicTz),
							};
						});

						const matchResult = matchClinicExpensesWithBankOrders(registry.orders, clinicExpenses);
						const matchedCashOpByOrderId = new Map(
							matchResult.matched.map((m) => [m.bankOrderId, m.clinicExpenseId]),
						);

						const valuesToInsert = registry.orders.map((order) => {
							const direction = order.operationType === "receipt" ? "income" : "expense";
							const matchedCashOpId = matchedCashOpByOrderId.get(order.id) ?? null;
							const matchStatus = matchedCashOpId ? "matched" : "unmatched";
							const txFingerprint = sha256Hex(
								[
									order.number,
									order.date,
									direction,
									order.amountKopecks,
									order.payerAccount,
									order.recipientAccount,
									order.paymentPurpose,
								].join("|"),
							);
							return {
								organizationId,
								statementId: insertedStatement.id,
								txFingerprint,
								documentNumber: order.number,
								documentDate: order.date,
								direction,
								amountKopecks: BigInt(order.amountKopecks),
								payerName: order.payerName || "",
								payerInn: order.payerInn ?? null,
								receiverName: order.recipientName || "",
								receiverInn: order.recipientInn ?? null,
								paymentPurpose: order.paymentPurpose || "",
								matchStatus,
								matchedCashOperationId: matchedCashOpId,
							};
						});

						const insertedTxs: Array<typeof bankStatementTransactions.$inferSelect> = [];
						const BATCH_SIZE = 200;
						for (let i = 0; i < valuesToInsert.length; i += BATCH_SIZE) {
							const chunk = valuesToInsert.slice(i, i + BATCH_SIZE);
							const insertedChunk = await tx
								.insert(bankStatementTransactions)
								.values(chunk)
								.onConflictDoNothing({
									target: [bankStatementTransactions.organizationId, bankStatementTransactions.txFingerprint],
								})
								.returning();
							insertedTxs.push(...insertedChunk);
						}

						const insertedCount = insertedTxs.length;
						const matchedCount = insertedTxs.filter((t) => t.matchStatus === "matched").length;
						const unmatchedCount = Math.max(0, insertedCount - matchedCount);
						const [updatedStatement] = await tx
							.update(bankStatements)
							.set({
								transactionCount: insertedCount,
								matchedCount,
								unmatchedCount,
							})
							.where(
								and(
									eq(bankStatements.id, insertedStatement.id),
									eq(bankStatements.organizationId, organizationId),
								),
							)
							.returning();

						txResult = {
							deduplicated: false,
							truncated: false,
							statement: updatedStatement ?? insertedStatement,
							transactions: insertedTxs,
							registry,
							totalMatchedKopecks: matchResult.totalMatchedKopecks,
						};
					}
				}

				const openingKop = requireSafeKopecksNumber(
					txResult.statement.openingBalanceKopecks,
					"openingBalanceKopecks",
				);
				const closingKop = requireSafeKopecksNumber(
					txResult.statement.closingBalanceKopecks,
					"closingBalanceKopecks",
				);
				const incomingKop = requireSafeKopecksNumber(
					txResult.statement.totalIncomingKopecks,
					"totalIncomingKopecks",
				);
				const outgoingKop = requireSafeKopecksNumber(
					txResult.statement.totalOutgoingKopecks,
					"totalOutgoingKopecks",
				);

				return {
					success: true,
					statementId: txResult.statement.id,
					deduplicated: txResult.deduplicated,
					truncated: txResult.truncated,
					registry: txResult.registry,
					count: txResult.registry.orders.length,
					persistedCount: txResult.statement.transactionCount,
					accountNumber: txResult.statement.bankAccountNumber,
					dateFrom: txResult.statement.periodStart ?? txResult.registry.dateFrom,
					dateTo: txResult.statement.periodEnd ?? txResult.registry.dateTo,
					openingBalanceKopecks: openingKop,
					closingBalanceKopecks: closingKop,
					totalReceivedKopecks: incomingKop,
					totalDeductedKopecks: outgoingKop,
					openingBalanceRub: kopecksToRub(openingKop),
					closingBalanceRub: kopecksToRub(closingKop),
					totalReceivedRub: kopecksToRub(incomingKop),
					totalDeductedRub: kopecksToRub(outgoingKop),
					matching: {
						matchedCount: txResult.statement.matchedCount,
						unmatchedCount: txResult.statement.unmatchedCount,
						totalMatchedKopecks: txResult.totalMatchedKopecks,
					},
					transactions: txResult.transactions.map(serializeStatementTx),
				};
			},
		});
	};

	const registerList = (path: string) => {
		defineTenantQuery(server, {
			path,
			permission: "finance.read",
			authOptions: BANK_AUTH_OPTIONS,
			query: async ({ tx, principal }) => {
				const rows = await tx
					.select()
					.from(bankStatements)
					.where(eq(bankStatements.organizationId, principal.organizationId))
					.orderBy(desc(bankStatements.createdAt))
					.limit(100);

				return {
					success: true,
					statements: rows.map(serializeStatementHeader),
				};
			},
		});
	};

	const registerGetById = (path: string) => {
		defineTenantQuery(server, {
			path,
			permission: "finance.read",
			authOptions: BANK_AUTH_OPTIONS,
			paramsSchema: bankStatementParamsSchema,
			validationErrorCode: "ValidationError",
			validationErrorMessage: "Параметр statementId должен быть валидным UUID.",
			query: async ({ tx, principal, params, reply }) => {
				const { statementId } = params;

				const [header] = await tx
					.select()
					.from(bankStatements)
					.where(
						and(
							eq(bankStatements.id, statementId),
							eq(bankStatements.organizationId, principal.organizationId),
						),
					)
					.limit(1);
				if (!header) {
					return reply.status(404).send({
						error: "StatementNotFound",
						message: "Банковская выписка не найдена в вашей клинике.",
					});
				}
				const rawTxs = await tx
					.select()
					.from(bankStatementTransactions)
					.where(
						and(
							eq(bankStatementTransactions.statementId, statementId),
							eq(bankStatementTransactions.organizationId, principal.organizationId),
						),
					)
					.orderBy(desc(bankStatementTransactions.createdAt), desc(bankStatementTransactions.id))
					.limit(BANK_STATEMENT_TX_LIMIT + 1);
				const truncated = rawTxs.length > BANK_STATEMENT_TX_LIMIT;
				const txs = truncated ? rawTxs.slice(0, BANK_STATEMENT_TX_LIMIT) : rawTxs;

				return {
					success: true,
					statement: serializeStatementHeader(header),
					truncated,
					transactions: txs.map(serializeStatementTx),
				};
			},
		});
	};

	registerUpload("/api/finance/bank-statements/upload");
	registerList("/api/finance/bank-statements");
	registerGetById("/api/finance/bank-statements/:statementId");
};
