import crypto from "node:crypto";
import type { FastifyRequest, FastifyReply } from "fastify";
import { and, asc, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { type TenantDb, withTenantReadCtx, withTenantWriteCtx } from "../../../db/rls.js";
import { recordAuditEventInDb } from "../../../db/auditQuery.js";
import { FINANCE_CASHBOX_WRITE_PERMISSION } from "../../../security/financeWriteGuard.js";
import { getRequestIdentity } from "../../../security/identity.js";
import { requireVerifiedPrincipal } from "../../../security/unifiedAuthPerimeter.js";
import {
	fiscalReceiptQueue,
	organizations,
	patients,
	payments,
	sberbankTransactions,
} from "../../../db/schema.js";
import { isValidUuid } from "../../../plugins/idempotencyModules/idempotencyHeaderParser.js";
import { resolveDuplicatePaymentAlertInTx } from "../../../services/daemons/proactiveAlertsRepository.js";
import { FiscalReceiptFactory } from "../../../services/kkt/FiscalReceiptFactory.js";
import { applyAcquiringCashboxLedgerInTx } from "../../cashbox/cashlessAcquiringLedger.js";
import {
	acquireSberTxAdvisoryLock,
	findUniqueSberbankTxInTenant,
	isSberSettledOrPaid,
	isSberTerminalRefundedOrReversed,
	reconcileAcquiringRefundInDb,
} from "../../sberbankRoutes/sberbankUtils.js";
import {
	formatSberBankSlip,
	isValidAuthCode,
	isValidRrn,
	kopecksToRubles,
} from "@dental/shared";
import type { SberPosOperationType, SberPosTransactionResponse } from "@dental/shared";
import { initiateSberPosPaymentSchema, executeSberPosTransactionSchema } from "./types.js";
import {
	buildSberPaymentLookupPredicates,
	ensureSberAccountingPeriodOpenInTx,
	hasPendingSberRefundSagaInTx,
	reconcileInvoiceBalanceInDb,
	resolveSberFiscalMetaInTx,
	sumSberPriorRefundsKopecksInTx,
	validateSberInvoiceInTx,
} from "./paymentStateTransition.js";

const sberPosOrderIdParamSchema = z
	.object({
		orderId: z.string().trim().min(1),
	})
	.strict();

const reconcileRrnBodySchema = z
	.object({
		rrn: z.string().trim().min(1),
		orderId: z.string().trim().min(1),
	})
	.strict();

const voidSberPosBodySchema = z
	.object({
		orderId: z.string().trim().min(1),
		rrn: z.string().trim().optional(),
		reason: z.string().trim().max(500).optional(),
	})
	.strict();

export interface SberPosRouteTxContext {
	readonly organizationId: string;
	readonly tx: TenantDb;
	readonly userId?: string | null | undefined;
	readonly userRole?: string | null | undefined;
}

/**
 * Mandate 8n: In non-solo clinics, doctors do not access POS reconciliation,
 * terminal status lookup, or manual void/reversal endpoints.
 * Keeps permissionMatrix.ts untouched for solo_doctor chairside autonomy.
 */
async function enforceNonSoloPosReconciliationRole(
	tx: TenantDb,
	orgId: string,
	rawRole: string | null | undefined,
	reply: FastifyReply,
): Promise<boolean> {
	const normalizedRole = (rawRole ?? "").trim().toLowerCase();
	if (normalizedRole !== "doctor") {
		return true;
	}
	const [org] = await tx
		.select({ clinicMode: organizations.clinicMode })
		.from(organizations)
		.where(eq(organizations.id, orgId))
		.limit(1);
	if (org?.clinicMode === "solo_doctor") {
		return true;
	}
	await reply.code(403).send({
		error: "PermissionDenied",
		message: "Сверка и отмена операций терминала недоступны врачу в клинике с несколькими сотрудниками.",
	});
	return false;
}

function resolveDirectFinancePrincipal(
	request: FastifyRequest,
	reply: FastifyReply,
) {
	return requireVerifiedPrincipal(
		request,
		reply,
		FINANCE_CASHBOX_WRITE_PERMISSION,
		{ requireStaffToken: true },
	);
}

export const initiateSberPosPaymentHandler = async (
	request: FastifyRequest,
	reply: FastifyReply,
	txCtx?: SberPosRouteTxContext,
) => {
	let orgId: string | null = txCtx?.organizationId ?? null;
	if (!orgId) {
		const principal = await resolveDirectFinancePrincipal(request, reply);
		if (!principal) return;
		orgId = principal.organizationId;
	}

	const parsed = initiateSberPosPaymentSchema.safeParse(request.body);
	if (!parsed.success) {
		return reply.code(400).send({
			error: "ValidationError",
			message: "Некорректные параметры для инициализации терминальной оплаты Сбербанк.",
			details: parsed.error.issues,
		});
	}

	const input = parsed.data;

	const rawIdempotencyKey =
		(typeof request.headers["idempotency-key"] === "string"
			? request.headers["idempotency-key"]
			: undefined) ||
		(typeof request.headers["x-idempotency-key"] === "string"
			? request.headers["x-idempotency-key"]
			: undefined) ||
		input.clientMutationId;

	const orderId =
		rawIdempotencyKey?.trim() ||
		`POS-${crypto.randomUUID().slice(0, 18).toUpperCase()}`;
	const idempotencyKey = orderId;

	const run = async (tx: TenantDb) => {
		// Advisory transaction-level lock to prevent concurrent double-click races
		await acquireSberTxAdvisoryLock(tx, orgId, orderId);

		// Check if patient exists in organization
		const [patient] = await tx
			.select()
			.from(patients)
			.where(and(eq(patients.organizationId, orgId), eq(patients.id, input.patientId)))
			.limit(1);

		if (!patient) {
			return reply.code(404).send({
				error: "PatientNotFound",
				message: `Пациент с ID '${input.patientId}' не найден.`,
			});
		}

		const invoiceCheck = await validateSberInvoiceInTx(
			tx,
			orgId,
			input.invoiceId,
			input.patientId,
			{ requireOpenForSale: true },
		);
		if (!invoiceCheck.ok) {
			return reply.code(invoiceCheck.statusCode).send(invoiceCheck.body);
		}

		// Check idempotency: if transaction already exists for this client mutation / orderId
		const lookup = await findUniqueSberbankTxInTenant(tx, orgId, orderId, false);
		if (lookup.kind === "ambiguous") {
			return reply.code(409).send({
				error: "AmbiguousOrderId",
				message: "Обнаружено несколько транзакций с одинаковым orderId.",
			});
		}
		if (lookup.kind === "ok") {
			const existingTx = lookup.txRow;
			return reply.code(200).send({
				success: true,
				isDuplicate: true,
				orderId: existingTx.orderId,
				status: existingTx.status,
				amountKopecks: Number(existingTx.amountKopecks),
				amountRub: kopecksToRubles(existingTx.amountKopecks),
				idempotencyKey: orderId,
				message: "Повторный запрос: терминальная транзакция уже зарегистрирована.",
			});
		}

		await tx
			.insert(sberbankTransactions)
			.values({
				organizationId: orgId,
				patientId: input.patientId,
				visitId: input.visitId || null,
				documentId: input.documentId || null,
				invoiceId: input.invoiceId || null,
				orderId,
				amountKopecks: BigInt(input.amountKopecks),
				status: "WAITING_FOR_CARD",
			})
			.onConflictDoNothing({
				target: [sberbankTransactions.organizationId, sberbankTransactions.orderId],
			});

		return reply.code(201).send({
			success: true,
			isDuplicate: false,
			orderId,
			...(input.terminalId ? { terminalId: input.terminalId } : {}),
			paymentMethodType: input.paymentMethodType,
			amountKopecks: input.amountKopecks,
			amountRub: kopecksToRubles(input.amountKopecks),
			status: "WAITING_FOR_CARD",
			idempotencyKey,
			message: "Терминал готов к приему карты или сканированию SberPay QR.",
		});
	};
	return txCtx ? run(txCtx.tx) : withTenantWriteCtx(orgId, run);
};

export const getSberPosStatusHandler = async (
	request: FastifyRequest,
	reply: FastifyReply,
	txCtx?: SberPosRouteTxContext,
) => {
	let orgId: string | null = txCtx?.organizationId ?? null;
	let directRole: string | null = null;
	if (!orgId) {
		const principal = await resolveDirectFinancePrincipal(request, reply);
		if (!principal) return;
		orgId = principal.organizationId;
		directRole = principal.role;
	}

	const paramsParsed = sberPosOrderIdParamSchema.safeParse(request.params);
	if (!paramsParsed.success) {
		return reply.code(400).send({
			error: "MissingOrderId",
			message: "Идентификатор заказа обязателен.",
		});
	}
	const { orderId } = paramsParsed.data;
	const actorRole = txCtx?.userRole ?? directRole ?? getRequestIdentity(request)?.role ?? null;

	const run = async (tx: TenantDb) => {
		const allowed = await enforceNonSoloPosReconciliationRole(tx, orgId, actorRole, reply);
		if (!allowed) return;
		const lookup = await findUniqueSberbankTxInTenant(tx, orgId, orderId, false);
		if (lookup.kind === "ambiguous") {
			return reply.code(409).send({
				error: "AmbiguousOrderId",
				message: "Обнаружено несколько транзакций с одинаковым orderId.",
			});
		}
		if (lookup.kind === "not_found") {
			return reply.code(404).send({
				error: "TransactionNotFound",
				message: `Транзакция POS-терминала с orderId '${orderId}' не найдена.`,
			});
		}
		const txRow = lookup.txRow;

		return reply.code(200).send({
			success: true,
			orderId: txRow.orderId,
			status: txRow.status,
			amountKopecks: Number(txRow.amountKopecks),
			amountRub: kopecksToRubles(txRow.amountKopecks),
			patientId: txRow.patientId,
			visitId: txRow.visitId,
			documentId: txRow.documentId,
			invoiceId: txRow.invoiceId,
		});
	};
	return txCtx ? run(txCtx.tx) : withTenantReadCtx(orgId, run);
};

export const reconcileRrnHandler = async (
	request: FastifyRequest,
	reply: FastifyReply,
	txCtx?: SberPosRouteTxContext,
) => {
	let orgId: string | null = txCtx?.organizationId ?? null;
	let directRole: string | null = null;
	if (!orgId) {
		const principal = await resolveDirectFinancePrincipal(request, reply);
		if (!principal) return;
		orgId = principal.organizationId;
		directRole = principal.role;
	}

	const parsed = reconcileRrnBodySchema.safeParse(request.body ?? {});
	if (!parsed.success) {
		return reply.code(400).send({
			error: "MissingRrnOrOrderId",
			message: "Номер RRN и orderId обязательны для сверки транзакции.",
		});
	}
	const { rrn, orderId } = parsed.data;
	const actorRole = txCtx?.userRole ?? directRole ?? getRequestIdentity(request)?.role ?? null;

	const run = async (tx: TenantDb) => {
		const allowed = await enforceNonSoloPosReconciliationRole(tx, orgId, actorRole, reply);
		if (!allowed) return;
		const lookup = await findUniqueSberbankTxInTenant(tx, orgId, orderId, false);
		if (lookup.kind === "ambiguous") {
			return reply.code(409).send({
				error: "AmbiguousOrderId",
				message: "Обнаружено несколько транзакций с одинаковым orderId.",
			});
		}
		if (lookup.kind === "ok") {
			const txRow = lookup.txRow;
			return reply.code(200).send({
				success: true,
				status: txRow.status,
				amountKopecks: Number(txRow.amountKopecks),
				amountKop: Number(txRow.amountKopecks),
				orderId: txRow.orderId,
				rrn,
				message: `Транзакция найдена: статус ${txRow.status}.`,
			});
		}

		return reply.code(404).send({
			error: "TransactionNotFound",
			message: `Транзакция с RRN '${rrn}' и orderId '${orderId}' не найдена.`,
		});
	};
	return txCtx ? run(txCtx.tx) : withTenantReadCtx(orgId, run);
};

export const voidSberPosHandler = async (
	request: FastifyRequest,
	reply: FastifyReply,
	txCtx?: SberPosRouteTxContext,
) => {
	let orgId: string | null = txCtx?.organizationId ?? null;
	let directUserId: string | null = null;
	let directRole: string | null = null;
	if (!orgId) {
		const principal = await resolveDirectFinancePrincipal(request, reply);
		if (!principal) return;
		orgId = principal.organizationId;
		directUserId = principal.userId;
		directRole = principal.role;
	}

	const parsed = voidSberPosBodySchema.safeParse(request.body ?? {});
	if (!parsed.success) {
		return reply.code(400).send({
			error: "MissingOrderId",
			message: "Требуется указать orderId для отмены транзакции.",
		});
	}
	const { orderId, rrn = "", reason } = parsed.data;
	const actorUserId = txCtx?.userId ?? directUserId ?? getRequestIdentity(request)?.userId ?? null;
	const actorRole = txCtx?.userRole ?? directRole ?? getRequestIdentity(request)?.role ?? null;

	const run = async (tx: TenantDb) => {
		const allowed = await enforceNonSoloPosReconciliationRole(tx, orgId, actorRole, reply);
		if (!allowed) return;
		await acquireSberTxAdvisoryLock(tx, orgId, orderId);
		const lookup = await findUniqueSberbankTxInTenant(tx, orgId, orderId, true);
		if (lookup.kind === "ambiguous") {
			return reply.code(409).send({
				error: "AmbiguousOrderId",
				message: "Обнаружено несколько транзакций с одинаковым orderId.",
			});
		}
		if (lookup.kind === "not_found") {
			return reply.code(404).send({
				error: "TransactionNotFound",
				message: `Транзакция с идентификатором '${orderId || rrn}' не найдена для отмены.`,
			});
		}
		const lockedTx = lookup.txRow;

		const [lockedPayment] = await tx
			.select()
			.from(payments)
			.where(
				and(
					eq(payments.organizationId, orgId),
					buildSberPaymentLookupPredicates(lockedTx.orderId),
				),
			)
			.orderBy(asc(payments.id))
			.for("update")
			.limit(1);

		if (
			isSberTerminalRefundedOrReversed(lockedTx.status) &&
			lockedPayment?.status !== "paid"
		) {
			return reply.code(200).send({
				success: true,
				processed: false,
				reason: "already_refunded",
				status: lockedTx.status,
				orderId: lockedTx.orderId,
				message: "Операция уже отменена или возвращена.",
			});
		}

		const periodCheck = await ensureSberAccountingPeriodOpenInTx(tx, orgId, new Date());
		if (!periodCheck.ok) {
			return reply.code(periodCheck.statusCode).send(periodCheck.body);
		}

		const hasPendingSaga = await hasPendingSberRefundSagaInTx(
			tx,
			orgId,
			lockedTx.orderId,
			lockedPayment?.id,
		);
		if (hasPendingSaga) {
			return reply.code(409).send({
				error: "RefundInProgress",
				message: "Возврат по этому заказу уже выполняется или ожидает сверки с банком.",
			});
		}

		const alreadyRefundedKop = await sumSberPriorRefundsKopecksInTx(
			tx,
			orgId,
			lockedTx.orderId,
			lockedPayment?.id,
		);
		const origAmountKop =
			lockedPayment?.amountKopecks !== null &&
			lockedPayment?.amountKopecks !== undefined &&
			lockedPayment.amountKopecks > 0n
				? lockedPayment.amountKopecks
				: lockedTx.amountKopecks;
		const remainingRefundKop =
			origAmountKop > alreadyRefundedKop ? origAmountKop - alreadyRefundedKop : 0n;

		if (lockedPayment && lockedPayment.status === "paid" && remainingRefundKop <= 0n) {
			await tx
				.update(sberbankTransactions)
				.set({ status: "REVERSED", updatedAt: new Date() })
				.where(
					and(
						eq(sberbankTransactions.id, lockedTx.id),
						eq(sberbankTransactions.organizationId, orgId),
					),
				);
			return reply.code(200).send({
				success: true,
				processed: false,
				reason: "already_refunded",
				status: "REVERSED",
				orderId: lockedTx.orderId,
				message: "Операция уже полностью возвращена ранее.",
			});
		}

		await tx
			.update(sberbankTransactions)
			.set({ status: "REVERSED", updatedAt: new Date() })
			.where(
				and(
					eq(sberbankTransactions.id, lockedTx.id),
					eq(sberbankTransactions.organizationId, orgId),
				),
			);

		if (lockedPayment) {
			const voidPaymentMethod: "card" | "online" =
				lockedPayment.method === "online" ? "online" : "card";
			let refundLedgerPaymentId = lockedPayment.id;
			let insertedNewCounterRow = true;
			const returnReceiptMutationId =
				alreadyRefundedKop > 0n
					? `sberpos:${lockedTx.orderId}:return:final`
					: `sberpos:${lockedTx.orderId}:return`;

			if (lockedPayment.status === "paid" && alreadyRefundedKop > 0n) {
				const [counterRow] = await tx
					.insert(payments)
					.values({
						organizationId: orgId,
						patientId: lockedTx.patientId,
						visitId: lockedTx.visitId || null,
						documentId: lockedTx.documentId || null,
						parentPaymentId: lockedPayment.id,
						invoiceId:
							lockedTx.invoiceId && isValidUuid(lockedTx.invoiceId)
								? lockedTx.invoiceId
								: null,
						method: voidPaymentMethod,
						status: "refunded",
						amountKopecks: -remainingRefundKop,
						paidAt: new Date(),
						clientMutationId: `sberpos:${lockedTx.orderId}:refund:void`,
						fiscalReceipt: {
							operationType: "income_return",
							provider: "sber_pos",
						},
						note: `Отмена остатка операции терминала ${lockedTx.orderId}`,
					})
					.onConflictDoNothing({
						target: [payments.organizationId, payments.clientMutationId],
					})
					.returning({ id: payments.id });
				if (counterRow) {
					refundLedgerPaymentId = counterRow.id;
				} else {
					insertedNewCounterRow = false;
				}
			}

			await tx
				.update(payments)
				.set({
					status: "refunded",
					fiscalReceipt: sql`jsonb_set(coalesce(${payments.fiscalReceipt}, '{}'::jsonb), '{refundedInPlace}', 'true'::jsonb)`,
					updatedAt: new Date(),
				})
				.where(
					and(
						eq(payments.organizationId, orgId),
						eq(payments.id, lockedPayment.id),
					),
				);

			if (
				lockedPayment.status === "paid" &&
				remainingRefundKop > 0n &&
				insertedNewCounterRow
			) {
				const refundKopecks = Number(remainingRefundKop);

				await applyAcquiringCashboxLedgerInTx(tx, {
					organizationId: orgId,
					direction: "refund",
					amountKopecks: refundKopecks,
					paymentMethod: voidPaymentMethod,
					patientId: lockedTx.patientId,
					paymentId: refundLedgerPaymentId,
					invoiceId: lockedTx.invoiceId,
					reasonText: `Отмена операции терминала ${lockedTx.orderId}`,
					sourceTag: `sberpos:${lockedTx.orderId}:void`,
				});

				const fiscalMeta = await resolveSberFiscalMetaInTx(tx, orgId, {
					patientId: lockedTx.patientId,
					visitId: lockedTx.visitId,
					operatorUserId: txCtx?.userId ?? null,
				});
				const returnFfdPayload = FiscalReceiptFactory.buildFfd12Receipt({
					patientId: lockedTx.patientId,
					visitId: lockedTx.visitId || undefined,
					documentId: lockedTx.documentId || undefined,
					invoiceId: lockedTx.invoiceId || undefined,
					clientMutationId: returnReceiptMutationId,
					customerContact: fiscalMeta.customerContact,
					cashierFullName: fiscalMeta.cashierFullName,
					operationType: "income_return",
					taxationSystem: fiscalMeta.taxationSystem,
					electronicCardKopecks: voidPaymentMethod === "card" ? refundKopecks : 0,
					sbpKopecks: voidPaymentMethod === "online" ? refundKopecks : 0,
					totalKopecks: refundKopecks,
					items: [
						{
							name: `Отмена операции терминала ${lockedTx.orderId}`,
							priceKopecks: refundKopecks,
							quantity: 1,
							amountKopecks: refundKopecks,
							subject: "service",
							method: "full_payment",
							vatRate: fiscalMeta.vatRate,
							measure: "piece",
						},
					],
				});
				await tx
					.insert(fiscalReceiptQueue)
					.values({
						organizationId: orgId,
						paymentId: refundLedgerPaymentId,
						visitId: lockedTx.visitId || null,
						clientMutationId: returnReceiptMutationId,
						receiptType: "income_return",
						status: "pending_print",
						payloadJson: {
							...returnFfdPayload,
							clientMutationId: returnReceiptMutationId,
							orderId: lockedTx.orderId,
							invoiceId: lockedTx.invoiceId,
						},
						retryCount: 0,
					})
					.onConflictDoNothing({
						target: [fiscalReceiptQueue.organizationId, fiscalReceiptQueue.clientMutationId],
					});
			}
		}

		await reconcileAcquiringRefundInDb(tx, orgId, {
			invoiceId: lockedTx.invoiceId,
			visitId: lockedTx.visitId,
		});

		await resolveDuplicatePaymentAlertInTx(tx, {
			organizationId: orgId,
			invoiceId: lockedTx.invoiceId,
			orderIds: [lockedTx.orderId, lockedTx.id],
			resolutionNote: `Отмена операции терминала подтверждена — задача закрыта (${lockedTx.orderId})`,
		});

		await recordAuditEventInDb(
			orgId,
			{
				entityType: "sberbank_transaction",
				entityId: lockedTx.id,
				action: "sber_pos_voided",
				reason: reason?.trim()
					? `Отмена операции терминала Сбербанк (${lockedTx.orderId}): ${reason.trim()}`
					: `Ручная отмена операции терминала Сбербанк (${lockedTx.orderId})`,
				actorUserId,
			},
			tx,
		);

		return reply.code(200).send({
			success: true,
			status: "REVERSED",
			orderId: lockedTx.orderId,
			message: "Операция отменена на терминале.",
		});
	};
	return txCtx ? run(txCtx.tx) : withTenantWriteCtx(orgId, run);
};

export const sberPosTransactionHandler = async (
	request: FastifyRequest,
	reply: FastifyReply,
	txCtx?: SberPosRouteTxContext,
) => {
	let orgId: string | null = txCtx?.organizationId ?? null;
	let directUserId: string | null = null;
	if (!orgId) {
		const principal = await resolveDirectFinancePrincipal(request, reply);
		if (!principal) return;
		orgId = principal.organizationId;
		directUserId = principal.userId;
	}

	const parsed = executeSberPosTransactionSchema.safeParse(request.body);
	if (!parsed.success) {
		return reply.code(400).send({
			error: "ValidationError",
			message:
				"Некорректные параметры для выполнения транзакции POS-терминала Сбербанк.",
			details: parsed.error.issues,
		});
	}

	const input = parsed.data;
	const rrn = typeof input.originalRrn === "string" ? input.originalRrn.trim() : "";
	const authCode =
		typeof input.originalAuthCode === "string" ? input.originalAuthCode.trim() : "";

	// Zero fake bank slips: server refuses to fabricate RRN/authCode/PAN/MIR approval when hardware PIN-pad is offline.
	if (!isValidRrn(rrn) || !isValidAuthCode(authCode)) {
		return reply.code(503).send({
			error: "TERMINAL_OFFLINE",
			message:
				"POS-терминал Сбербанка недоступен или не передал подтверждённые банком RRN и AuthCode. Выполните операцию на физическом терминале или выберите другой способ оплаты.",
		});
	}

	const orderId =
		input.orderId ||
		`POS-${crypto.randomUUID().slice(0, 18).toUpperCase()}`;
	const nowIso = new Date().toISOString();
	const op: SberPosOperationType = input.operation;
	const actorUserId = txCtx?.userId ?? directUserId ?? getRequestIdentity(request)?.userId ?? null;

	const run = async (tx: TenantDb) => {
		await acquireSberTxAdvisoryLock(tx, orgId, orderId);
		const lookup = await findUniqueSberbankTxInTenant(tx, orgId, orderId, true);
		if (lookup.kind === "ambiguous") {
			return reply.code(409).send({
				error: "AmbiguousOrderId",
				message: "Обнаружено несколько транзакций с одинаковым orderId.",
			});
		}
		const existingTx = lookup.kind === "ok" ? lookup.txRow : undefined;

		const status =
			op === "refund" ? "REFUNDED" : op === "void" ? "REVERSED" : "SETTLED";

		if (
			(status === "REFUNDED" || status === "REVERSED") &&
			existingTx &&
			isSberTerminalRefundedOrReversed(existingTx.status)
		) {
			const [lockedPaymentCheck] = await tx
				.select({ status: payments.status })
				.from(payments)
				.where(
					and(
						eq(payments.organizationId, orgId),
						buildSberPaymentLookupPredicates(orderId),
					),
				)
				.orderBy(asc(payments.id))
				.for("update")
				.limit(1);
			if (lockedPaymentCheck?.status !== "paid") {
				return reply.code(200).send({
					success: true,
					processed: false,
					reason: "already_refunded",
					status: existingTx.status.toUpperCase(),
					orderId,
				});
			}
		}

		if (
			status === "SETTLED" &&
			existingTx &&
			isSberTerminalRefundedOrReversed(existingTx.status)
		) {
			return reply.code(200).send({
				success: true,
				processed: false,
				reason: "already_refunded",
				status: existingTx.status.toUpperCase(),
				orderId,
			});
		}

		if (status === "SETTLED" && existingTx && isSberSettledOrPaid(existingTx.status)) {
			// Keep already-settled amount intact on repeat terminal confirmation
			return reply.code(200).send({
				success: true,
				processed: false,
				reason: "already_processed",
				status: existingTx.status.toUpperCase(),
				orderId,
			});
		}

		if (status === "SETTLED" && input.amountKopecks <= 0) {
			return reply.code(400).send({
				error: "InvalidAmount",
				message: "Сумма продажи POS-терминала должна быть строго больше нуля в копейках.",
			});
		}

		if (existingTx && input.patientId && input.patientId !== existingTx.patientId) {
			return reply.code(400).send({
				error: "PatientMismatch",
				message: "Пациент в запросе не совпадает с пациентом зарегистрированной транзакции терминала.",
			});
		}

		if (
			existingTx &&
			status === "SETTLED" &&
			existingTx.amountKopecks > 0n &&
			BigInt(input.amountKopecks) !== existingTx.amountKopecks
		) {
			return reply.code(400).send({
				error: "AmountMismatch",
				message: "Сумма подтверждения не совпадает с суммой зарегистрированной транзакции терминала.",
			});
		}

		const patientId = existingTx?.patientId || input.patientId;
		if (!patientId) {
			return reply.code(400).send({
				error: "PatientRequired",
				message: "Необходимо указать идентификатор пациента (patientId) для проведения транзакции.",
			});
		}

		if (!existingTx) {
			const [patient] = await tx
				.select({ id: patients.id })
				.from(patients)
				.where(and(eq(patients.organizationId, orgId), eq(patients.id, patientId)))
				.limit(1);
			if (!patient) {
				return reply.code(404).send({
					error: "PatientNotFound",
					message: `Пациент с ID '${patientId}' не найден.`,
				});
			}
		}

		const effectiveInvoiceForValidation = input.invoiceId || existingTx?.invoiceId || null;
		const invoiceCheck = await validateSberInvoiceInTx(
			tx,
			orgId,
			effectiveInvoiceForValidation,
			patientId,
			{ requireOpenForSale: status === "SETTLED" },
		);
		if (!invoiceCheck.ok) {
			return reply.code(invoiceCheck.statusCode).send(invoiceCheck.body);
		}

		const periodCheck = await ensureSberAccountingPeriodOpenInTx(tx, orgId, new Date());
		if (!periodCheck.ok) {
			return reply.code(periodCheck.statusCode).send(periodCheck.body);
		}

		const lockedRefundPayment =
			status === "REFUNDED" || status === "REVERSED"
				? (
						await tx
							.select()
							.from(payments)
							.where(
								and(
									eq(payments.organizationId, orgId),
									buildSberPaymentLookupPredicates(orderId),
								),
							)
							.orderBy(asc(payments.id))
							.for("update")
							.limit(1)
					)[0]
				: undefined;

		let refundAlreadyKop = 0n;
		let refundRequestedKop = 0n;
		let refundIsFull = true;
		let refundOrigAmountKop = 0n;

		if (status === "REFUNDED" || status === "REVERSED") {
			const hasPendingSaga = await hasPendingSberRefundSagaInTx(
				tx,
				orgId,
				orderId,
				lockedRefundPayment?.id,
			);
			if (hasPendingSaga) {
				return reply.code(409).send({
					error: "RefundInProgress",
					message: "Возврат по этому заказу уже выполняется или ожидает сверки с банком.",
				});
			}

			refundAlreadyKop = await sumSberPriorRefundsKopecksInTx(
				tx,
				orgId,
				orderId,
				lockedRefundPayment?.id,
			);
			refundOrigAmountKop =
				lockedRefundPayment?.amountKopecks !== null &&
				lockedRefundPayment?.amountKopecks !== undefined &&
				lockedRefundPayment.amountKopecks > 0n
					? lockedRefundPayment.amountKopecks
					: existingTx?.amountKopecks !== undefined && existingTx.amountKopecks > 0n
						? existingTx.amountKopecks
						: BigInt(input.amountKopecks);
			const remainingRefundKop =
				refundOrigAmountKop > refundAlreadyKop
					? refundOrigAmountKop - refundAlreadyKop
					: 0n;

			if (lockedRefundPayment && lockedRefundPayment.status === "paid") {
				if (remainingRefundKop <= 0n) {
					return reply.code(200).send({
						success: true,
						processed: false,
						reason: "already_refunded",
						status,
						orderId,
					});
				}
				if (input.amountKopecks > 0 && BigInt(input.amountKopecks) > remainingRefundKop) {
					return reply.code(409).send({
						error: "RefundAmountExceedsRemaining",
						message: `Сумма возврата (${input.amountKopecks} коп.) превышает доступный остаток (${remainingRefundKop.toString()} коп.).`,
					});
				}
				refundRequestedKop =
					input.amountKopecks > 0 ? BigInt(input.amountKopecks) : remainingRefundKop;
			} else {
				refundRequestedKop =
					input.amountKopecks > 0 ? BigInt(input.amountKopecks) : remainingRefundKop;
			}

			const hasTargetRecord = Boolean(existingTx || lockedRefundPayment);
			refundIsFull =
				hasTargetRecord &&
				(status === "REVERSED" ||
					(refundOrigAmountKop > 0n &&
						refundAlreadyKop + refundRequestedKop >= refundOrigAmountKop));
		}

		if (existingTx) {
			if (status === "SETTLED" || refundIsFull) {
				await tx
					.update(sberbankTransactions)
					.set({
						status,
						updatedAt: new Date(),
					})
					.where(
						and(
							eq(sberbankTransactions.id, existingTx.id),
							eq(sberbankTransactions.organizationId, orgId),
						),
					);
			}
		} else {
			await tx
				.insert(sberbankTransactions)
				.values({
					organizationId: orgId,
					patientId,
					visitId: input.visitId || null,
					invoiceId: input.invoiceId || null,
					orderId,
					amountKopecks: BigInt(input.amountKopecks),
					status: status === "SETTLED" || refundIsFull ? status : "SETTLED",
				})
				.onConflictDoNothing({
					target: [sberbankTransactions.organizationId, sberbankTransactions.orderId],
				});
		}

		// Synchronize ledger payments table & cashless shift box
		if (status === "SETTLED") {
			const clientMutationId = `sberpos:${orderId}`;

			const [existingPayment] = await tx
				.select()
				.from(payments)
				.where(
					and(
						eq(payments.organizationId, orgId),
						buildSberPaymentLookupPredicates(orderId),
					),
				)
				.orderBy(asc(payments.id))
				.for("update")
				.limit(1);

			if (!existingPayment) {
				const effectiveInvoiceId = input.invoiceId || existingTx?.invoiceId || null;
				const resolvedDocumentId =
					existingTx?.documentId ||
					(effectiveInvoiceId && isValidUuid(effectiveInvoiceId) ? effectiveInvoiceId : null);
				const resolvedInvoiceId =
					effectiveInvoiceId && isValidUuid(effectiveInvoiceId) ? effectiveInvoiceId : null;
				const [insertedPayment] = await tx
					.insert(payments)
					.values({
						organizationId: orgId,
						patientId,
						visitId: input.visitId || existingTx?.visitId || null,
						documentId: resolvedDocumentId,
						invoiceId: resolvedInvoiceId,
						method: "card",
						status: "paid",
						amountKopecks: BigInt(input.amountKopecks),
						paidAt: new Date(),
						clientMutationId,
						note: `Оплата через Sberbank POS терминал (заказ ${orderId}, RRN ${rrn})`,
					})
					.onConflictDoNothing({
						target: [payments.organizationId, payments.clientMutationId],
					})
					.returning();

				if (insertedPayment) {
					const settledAmountKop = Number(insertedPayment.amountKopecks);
					await applyAcquiringCashboxLedgerInTx(tx, {
						organizationId: orgId,
						direction: "income",
						amountKopecks: settledAmountKop,
						paymentMethod: "card",
						patientId,
						paymentId: insertedPayment.id,
						invoiceId: effectiveInvoiceId,
						reasonText: `Оплата через Sberbank POS терминал (${orderId})`,
						sourceTag: clientMutationId,
					});

					const incomeFiscalMeta = await resolveSberFiscalMetaInTx(tx, orgId, {
						patientId,
						visitId: input.visitId || existingTx?.visitId || null,
						operatorUserId: txCtx?.userId ?? null,
					});
					const incomeFfdPayload = FiscalReceiptFactory.buildFfd12Receipt({
						patientId,
						visitId: input.visitId || existingTx?.visitId || undefined,
						documentId: resolvedDocumentId || undefined,
						invoiceId: effectiveInvoiceId || undefined,
						clientMutationId,
						customerContact: incomeFiscalMeta.customerContact,
						cashierFullName: incomeFiscalMeta.cashierFullName,
						operationType: "income",
						taxationSystem: incomeFiscalMeta.taxationSystem,
						electronicCardKopecks: settledAmountKop,
						totalKopecks: settledAmountKop,
						items: [
							{
								name: `Медицинские стоматологические услуги (терминал ${orderId})`,
								priceKopecks: settledAmountKop,
								quantity: 1,
								amountKopecks: settledAmountKop,
								subject: "service",
								method: "full_payment",
								vatRate: incomeFiscalMeta.vatRate,
								measure: "piece",
							},
						],
					});
					await tx
						.insert(fiscalReceiptQueue)
						.values({
							organizationId: orgId,
							paymentId: insertedPayment.id,
							visitId: input.visitId || existingTx?.visitId || null,
							clientMutationId,
							receiptType: "income",
							status: "pending_print",
							payloadJson: {
								...incomeFfdPayload,
								clientMutationId,
								orderId,
								invoiceId: effectiveInvoiceId,
							},
							retryCount: 0,
						})
						.onConflictDoNothing({
							target: [fiscalReceiptQueue.organizationId, fiscalReceiptQueue.clientMutationId],
						});
				}

				if (effectiveInvoiceId && isValidUuid(effectiveInvoiceId)) {
					await reconcileInvoiceBalanceInDb(tx, orgId, effectiveInvoiceId);
				}

				if (insertedPayment) {
					await recordAuditEventInDb(
						orgId,
						{
							entityType: "payment",
							entityId: insertedPayment.id,
							action: "sber_pos_settled",
							reason: `Проведена оплата через терминал Сбербанк (${orderId}, RRN ${rrn}, ${Number(insertedPayment.amountKopecks)} коп.)`,
							actorUserId,
						},
						tx,
					);
				}
			}
		} else if (status === "REFUNDED" || status === "REVERSED") {
			const lockedPayment = lockedRefundPayment;
			const effectiveInvoiceId = input.invoiceId || existingTx?.invoiceId || null;
			const effectiveVisitId = input.visitId || existingTx?.visitId || null;
			const rawRefundKeyHeader =
				typeof request.headers["idempotency-key"] === "string"
					? request.headers["idempotency-key"].trim()
					: typeof request.headers["x-idempotency-key"] === "string"
						? request.headers["x-idempotency-key"].trim()
						: "";
			const refundKeyHash = crypto
				.createHash("sha256")
				.update(
					rawRefundKeyHeader ||
						`${orderId}:${rrn}:${authCode}:${refundRequestedKop.toString()}:${refundAlreadyKop.toString()}`,
					"utf8",
				)
				.digest("hex")
				.slice(0, 24);
			const partialRefundMutationId = `sberpos:${orderId}:refund:${refundKeyHash}`;

			if (lockedPayment) {
				const refundPaymentMethod: "card" | "online" =
					lockedPayment.method === "online" ? "online" : "card";
				if (lockedPayment.status === "paid" && refundRequestedKop > 0n) {
					const refundKopecks = Number(refundRequestedKop);
					const isInPlaceFullRefund = refundIsFull && refundAlreadyKop === 0n;
					let refundLedgerPaymentId = lockedPayment.id;
					const returnReceiptMutationId = isInPlaceFullRefund
						? `sberpos:${orderId}:return`
						: `${partialRefundMutationId}:return`;
					let insertedNewCounterRow = true;

					if (isInPlaceFullRefund) {
						await tx
							.update(payments)
							.set({
								status: "refunded",
								fiscalReceipt: sql`jsonb_set(coalesce(${payments.fiscalReceipt}, '{}'::jsonb), '{refundedInPlace}', 'true'::jsonb)`,
								updatedAt: new Date(),
							})
							.where(
								and(
									eq(payments.organizationId, orgId),
									eq(payments.id, lockedPayment.id),
								),
							);
					} else {
						const [counterRow] = await tx
							.insert(payments)
							.values({
								organizationId: orgId,
								patientId,
								visitId: effectiveVisitId,
								documentId: existingTx?.documentId || null,
								parentPaymentId: lockedPayment.id,
								invoiceId:
									effectiveInvoiceId && isValidUuid(effectiveInvoiceId)
										? effectiveInvoiceId
										: null,
								method: refundPaymentMethod,
								status: "refunded",
								amountKopecks: -refundRequestedKop,
								paidAt: new Date(),
								clientMutationId: partialRefundMutationId,
								fiscalReceipt: {
									operationType: "income_return",
									provider: "sber_pos",
									rrn,
								},
								note: `${refundIsFull ? "Окончательный" : "Частичный"} возврат POS терминала ${orderId} (RRN ${rrn})`,
							})
							.onConflictDoNothing({
								target: [payments.organizationId, payments.clientMutationId],
							})
							.returning({ id: payments.id });
						if (counterRow) {
							refundLedgerPaymentId = counterRow.id;
						} else {
							insertedNewCounterRow = false;
						}
						if (refundIsFull) {
							await tx
								.update(payments)
								.set({
									status: "refunded",
									fiscalReceipt: sql`jsonb_set(coalesce(${payments.fiscalReceipt}, '{}'::jsonb), '{refundedInPlace}', 'true'::jsonb)`,
									updatedAt: new Date(),
								})
								.where(
									and(
										eq(payments.organizationId, orgId),
										eq(payments.id, lockedPayment.id),
									),
								);
						}
					}

					if (insertedNewCounterRow) {
						await applyAcquiringCashboxLedgerInTx(tx, {
							organizationId: orgId,
							direction: "refund",
							amountKopecks: refundKopecks,
							paymentMethod: refundPaymentMethod,
							patientId,
							paymentId: refundLedgerPaymentId,
							invoiceId: effectiveInvoiceId,
							reasonText: `${refundIsFull ? "Возврат" : "Частичный возврат"} POS терминала ${orderId}`,
							sourceTag: isInPlaceFullRefund
								? `sberpos:${orderId}:refund`
								: partialRefundMutationId,
						});

						const refundFiscalMeta = await resolveSberFiscalMetaInTx(tx, orgId, {
							patientId,
							visitId: effectiveVisitId,
							operatorUserId: txCtx?.userId ?? null,
						});
						const returnFfdPayload = FiscalReceiptFactory.buildFfd12Receipt({
							patientId,
							visitId: effectiveVisitId || undefined,
							documentId: existingTx?.documentId || undefined,
							invoiceId: effectiveInvoiceId || undefined,
							clientMutationId: returnReceiptMutationId,
							customerContact: refundFiscalMeta.customerContact,
							cashierFullName: refundFiscalMeta.cashierFullName,
							operationType: "income_return",
							taxationSystem: refundFiscalMeta.taxationSystem,
							electronicCardKopecks: refundPaymentMethod === "card" ? refundKopecks : 0,
							sbpKopecks: refundPaymentMethod === "online" ? refundKopecks : 0,
							totalKopecks: refundKopecks,
							items: [
								{
									name: `${refundIsFull ? "Возврат" : "Частичный возврат"} POS терминала ${orderId}`,
									priceKopecks: refundKopecks,
									quantity: 1,
									amountKopecks: refundKopecks,
									subject: "service",
									method: "full_payment",
									vatRate: refundFiscalMeta.vatRate,
									measure: "piece",
								},
							],
						});
						await tx
							.insert(fiscalReceiptQueue)
							.values({
								organizationId: orgId,
								paymentId: refundLedgerPaymentId,
								visitId: effectiveVisitId,
								clientMutationId: returnReceiptMutationId,
								receiptType: "income_return",
								status: "pending_print",
								payloadJson: {
									...returnFfdPayload,
									clientMutationId: returnReceiptMutationId,
									orderId,
									invoiceId: effectiveInvoiceId,
								},
								retryCount: 0,
							})
							.onConflictDoNothing({
								target: [fiscalReceiptQueue.organizationId, fiscalReceiptQueue.clientMutationId],
							});

						await recordAuditEventInDb(
							orgId,
							{
								entityType: "payment",
								entityId: refundLedgerPaymentId,
								action: status === "REFUNDED" ? "sber_pos_refunded" : "sber_pos_reversed",
								reason: `${status === "REFUNDED" ? (refundIsFull ? "Возврат" : "Частичный возврат") : "Отмена"} через терминал Сбербанк (${orderId}, RRN ${rrn}, ${refundKopecks} коп.)`,
								actorUserId,
							},
							tx,
						);
					}
				} else if (refundIsFull) {
					await tx
						.update(payments)
						.set({
							status: "refunded",
							fiscalReceipt: sql`jsonb_set(coalesce(${payments.fiscalReceipt}, '{}'::jsonb), '{refundedInPlace}', 'true'::jsonb)`,
							updatedAt: new Date(),
						})
						.where(
							and(
								eq(payments.organizationId, orgId),
								eq(payments.id, lockedPayment.id),
							),
						);
				}
			}

			await reconcileAcquiringRefundInDb(tx, orgId, {
				invoiceId: effectiveInvoiceId,
				visitId: effectiveVisitId,
			});

			if (refundIsFull) {
				const resolvedOrderIds = [orderId];
				if (existingTx?.orderId) resolvedOrderIds.push(existingTx.orderId);
				if (existingTx?.id) resolvedOrderIds.push(existingTx.id);
				await resolveDuplicatePaymentAlertInTx(tx, {
					organizationId: orgId,
					invoiceId: effectiveInvoiceId,
					orderIds: resolvedOrderIds,
					resolutionNote:
						status === "REFUNDED"
							? `Возврат POS терминала подтверждён — задача закрыта (${orderId})`
							: `Отмена POS терминала подтверждена — задача закрыта (${orderId})`,
				});
			}
		}

		const [org] = await tx
			.select({
				name: organizations.name,
				inn: organizations.inn,
				legalAddress: organizations.legalAddress,
			})
			.from(organizations)
			.where(eq(organizations.id, orgId))
			.limit(1);

		const config = {
			terminalId: input.terminalId ?? "",
			merchantId: input.merchantId?.trim() || "",
			hostIp: "127.0.0.1",
			hostPort: 4190,
			protocol: "pilot_nt" as const,
			hardwareModel: "sber_smartpos" as const,
			timeoutMs: 60000,
			retryCount: 2,
			clinicName: org?.name?.trim() || "",
			clinicAddress: org?.legalAddress || "",
			clinicInn: org?.inn || "",
		};

		// Zero fabricated EMV tags / card issuers / cross-tenant env merchantId: pass only terminal-provided fields.
		const resolvedCardHash = input.cardHash?.trim() || "";
		const resolvedCardIssuer = input.cardIssuer?.trim() || null;
		const resolvedAid = input.aid?.trim() || null;
		const resolvedTvr = input.tvr?.trim() || null;
		const slipData = {
			operation: op,
			amountKop: input.amountKopecks,
			rrn,
			authCode,
			cardHash: resolvedCardHash,
			cardIssuer: resolvedCardIssuer,
			aid: resolvedAid,
			tvr: resolvedTvr,
			dateTime: nowIso.slice(0, 19).replace("T", " "),
			responseCode: "00",
			orderId,
		};

		const customerSlip = formatSberBankSlip(config, {
			...slipData,
			isCustomerCopy: true,
		});
		const merchantSlip = formatSberBankSlip(config, {
			...slipData,
			isCustomerCopy: false,
		});

		const responsePayload: SberPosTransactionResponse = {
			success: true,
			responseCode: "00",
			responseMessageRu: "Одобрено",
			terminalId: input.terminalId ?? "",
			merchantId: config.merchantId,
			rrn,
			authCode,
			cardHash: resolvedCardHash,
			cardIssuer: resolvedCardIssuer,
			aid: resolvedAid,
			tvr: resolvedTvr,
			amountKop: input.amountKopecks,
			transactionDateTime: nowIso,
			operationType: op,
			customerSlip,
			merchantSlip,
		};

		return reply.code(200).send(responsePayload);
	};
	return txCtx ? run(txCtx.tx) : withTenantWriteCtx(orgId, run);
};
