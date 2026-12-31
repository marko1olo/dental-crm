import {
	buildCanonicalRefundPaymentAmounts,
	computePayloadHash,
	SbpNotConfiguredError,
} from "@dental/shared";
import { and, asc, eq, or, sql } from "drizzle-orm";
import type { FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { requireSafeKopecksNumber } from "../../../core/safeJson.js";
import { recordAuditWithMetaInTx, serializeAuditMetaKopecks } from "../../../db/auditQuery.js";
import { onTenantTxCommit, withTenantWriteCtx } from "../../../db/rls.js";
import {
	appointments,
	fiscalReceiptQueue,
	idempotencyKeys,
	patients,
	paymentExecutionSagas,
	payments,
	sberbankTransactions,
	treatmentItems,
	visits,
} from "../../../db/schema.js";
import { safeLogError } from "../../../observability/logger.js";
import { isLockStale } from "../../../plugins/idempotencyModules/idempotencyStorageEngine.js";
import { namedDevelopmentModeActive } from "../../../security/bypass.js";
import { getRequestIdentity } from "../../../security/identity.js";
import { requireResolvedOrganizationId } from "../../../security/tenantContext.js";
import { resolveDuplicatePaymentAlertInTx } from "../../../services/daemons/proactiveAlertsRepository.js";
import {
	AccountingPeriodClosedError,
	assertAccountingPeriodOpen,
	createPayrollClawbackAdjustmentForClosedPeriodRefund,
} from "../../../services/finance/accountingPeriodsService.js";
import { buildAndPersistMixedRefundFiscalPayloadInTx } from "../../../services/fiscal/invoiceMixedFiscalBuilder.js";
import { resolveEffectiveCashierFullName } from "../../../services/kkt/resolveCashierFullName.js";
import { onPaymentRefundedForTaxInTx } from "../../../services/medlegal/taxDeductionModules/taxDeductionCorrectionService.js";
import { syncRefundToAttributionInTx } from "../../../services/revenue/attribution/revenueAttributionEngine.js";
import { createSbpBankAdapter } from "../../../services/sbp/sbpBankAdapters.js";
import { enqueueVisitUnitMarginRecompute } from "../../../services/supplyEdo/unitEconomicsMaterializer.js";
import { extractIdempotencyKey, isValidUuid } from "../../../utils/httpIdempotency.js";
import { applyAcquiringCashboxLedgerInTx } from "../../cashbox/cashlessAcquiringLedger.js";
import {
	acquireSberTxAdvisoryLock,
	isSberTerminalRefundedOrReversed,
	reconcileAcquiringRefundInDb,
} from "../../sberbankRoutes/sberbankUtils.js";

const sbpRefundBodySchema = z
	.object({
		provider: z.enum(["tbank", "sber", "tochka"]).optional(),
		baseUrl: z.string().url().optional(),
		bankCode: z.string().trim().min(1).max(32).optional(),
		accountCode: z.string().trim().min(1).max(64).optional(),
		merchantId: z.string().trim().min(1).max(64).optional(),
		accountId: z.string().trim().min(1).max(64).optional(),
		refundAmountKopecks: z.number().int().positive().optional(),
		reason: z.string().max(240).optional(),
		originalTrxId: z.string().max(128).optional(),
		manualConfirmation: z.boolean().optional(),
		manualBankDocumentNumber: z.string().trim().min(1).max(128).optional(),
	})
	.strict();

function resolveActorUserIdSafe(request: FastifyRequest): string | null {
	const userIdFromUser =
		typeof request.user?.id === "string" && isValidUuid(request.user.id)
			? request.user.id
			: null;
	if (userIdFromUser) return userIdFromUser;
	if (!request.headers || typeof request.headers !== "object") return null;
	const identity = getRequestIdentity(request);
	return identity.userId && isValidUuid(identity.userId) ? identity.userId : null;
}

async function releaseInFlightRefundClaim(orgId: string, inflightKey: string): Promise<void> {
	await withTenantWriteCtx(orgId, async (tx) => {
		await tx
			.delete(idempotencyKeys)
			.where(and(eq(idempotencyKeys.clinicId, orgId), eq(idempotencyKeys.key, inflightKey)));
	});
}

async function computeAlreadyRefundedKop(
	tx: Parameters<Parameters<typeof withTenantWriteCtx>[1]>[0],
	orgId: string,
	paymentId: string,
): Promise<bigint> {
	const refTag = `[ref:${paymentId}]`;
	const [refundedRow] = await tx
		.select({
			total: sql<string>`coalesce(sum(abs(${payments.amountKopecks})), 0)::text`,
		})
		.from(payments)
		.where(
			and(
				eq(payments.organizationId, orgId),
				sql`${payments.amountKopecks} < 0`,
				or(
					eq(payments.parentPaymentId, paymentId),
					sql`${payments.note} like ${`%${refTag}%`}`,
				),
			),
		);
	return refundedRow?.total ? BigInt(refundedRow.total) : 0n;
}

export async function handleRefundSbpQr(
	request: FastifyRequest<{ Params: { id: string } }>,
	reply: FastifyReply,
): Promise<void> {
	const orgId = await requireResolvedOrganizationId(
		request,
		reply,
		"refund SBP payment",
	);
	if (reply.sent || !orgId) return;

	const idempotencyKey = extractIdempotencyKey(request);
	if (!idempotencyKey || !isValidUuid(idempotencyKey)) {
		return reply.code(400).send({
			error: "IdempotencyKeyRequired",
			message: "Для возврата СБП обязателен заголовок Idempotency-Key (UUID).",
		});
	}

	const operationId = request.params?.id?.trim();
	if (!operationId) {
		return reply.code(400).send({
			error: "MissingOperationId",
			message: "Идентификатор операции СБП не указан.",
		});
	}

	const parsed = sbpRefundBodySchema.safeParse(request.body ?? {});
	if (!parsed.success) {
		return reply.code(400).send({
			error: "ValidationError",
			message: "Некорректные параметры возврата СБП.",
			issues: parsed.error.issues,
		});
	}

	if (parsed.data.manualConfirmation === true && !parsed.data.manualBankDocumentNumber) {
		return reply.code(400).send({
			error: "ManualBankDocumentRequired",
			message: "Для ручной фиксации возврата СБП укажите номер банковского документа (manualBankDocumentNumber).",
		});
	}

	const bankEndpoint = parsed.data.baseUrl?.trim() || process.env.SBP_BANK_BASE_URL?.trim();
	const hasBankProviderAndEndpoint = Boolean(parsed.data.provider && bankEndpoint);
	const isExplicitManual = Boolean(
		parsed.data.manualConfirmation && parsed.data.manualBankDocumentNumber,
	);

	// Fail-closed: specifying a provider without endpoint ALWAYS returns 501;
	// outside explicitly named dev/test modes, silent stub_manual fake-success is forbidden.
	if (parsed.data.provider && !bankEndpoint) {
		return reply.code(501).send({
			success: false,
			error: "SbpNotConfiguredError",
			message: `Шлюз возвратов СБП (${parsed.data.provider}) не настроен: отсутствует URL банковского API.`,
		});
	}
	if (!hasBankProviderAndEndpoint && !isExplicitManual && !namedDevelopmentModeActive()) {
		return reply.code(501).send({
			success: false,
			error: "SbpNotConfiguredError",
			message:
				"Платёжный шлюз СБП не настроен для автоматического возврата. Настройте банк в интеграциях или подтвердите возврат по банковской выписке с номером документа.",
		});
	}

	const refundDate = new Date();
	const actorUserId = resolveActorUserIdSafe(request);
	const replayKey = `sbp_refund_key:${idempotencyKey}`;
	const inflightKey = `sbp_refund_inflight:${operationId}`;
	const payloadHash = computePayloadHash({
		method: "POST",
		operationId,
		body: parsed.data,
	});

	// Stage 1: Micro-Write PG TX — lock rows, check replay/status/over-refund/period, and claim in-flight lock
	// strictly BEFORE calling the external bank API.
	const preflight = await withTenantWriteCtx(orgId, async (tx) => {
		await acquireSberTxAdvisoryLock(tx, orgId, operationId);

		const [replayRow] = await tx
			.select()
			.from(idempotencyKeys)
			.where(and(eq(idempotencyKeys.clinicId, orgId), eq(idempotencyKeys.key, replayKey)))
			.limit(1);

		if (replayRow?.status === "completed" && replayRow.responseBody) {
			if (replayRow.payloadHash && replayRow.payloadHash !== payloadHash) {
				return {
					kind: "error" as const,
					statusCode: 409 as const,
					code: "IdempotencyPayloadMismatch",
					message: "Ключ идемпотентности уже использован с другими параметрами возврата.",
				};
			}
			return {
				kind: "replay" as const,
				statusCode: replayRow.responseCode || 200,
				body: replayRow.responseBody,
			};
		}

		const [lockedSberTx] = await tx
			.select()
			.from(sberbankTransactions)
			.where(
				and(
					eq(sberbankTransactions.organizationId, orgId),
					eq(sberbankTransactions.orderId, operationId),
				),
			)
			.orderBy(asc(sberbankTransactions.id))
			.for("update")
			.limit(1);

		const [lockedPay] = await tx
			.select()
			.from(payments)
			.where(
				and(
					eq(payments.organizationId, orgId),
					or(
						eq(payments.clientMutationId, `sbp:${operationId}`),
						eq(payments.clientMutationId, operationId),
					),
				),
			)
			.orderBy(asc(payments.id))
			.for("update")
			.limit(1);

		if (!lockedPay && !lockedSberTx) {
			return {
				kind: "error" as const,
				statusCode: 404 as const,
				code: "PaymentNotFound",
				message: `Операция СБП '${operationId}' не найдена.`,
			};
		}

		if (lockedPay && lockedPay.status !== "paid") {
			return {
				kind: "error" as const,
				statusCode: 409 as const,
				code: "PaymentNotRefundable",
				message: `Платёж находится в статусе '${lockedPay.status}' — возврат возможен только для оплаченного платежа.`,
			};
		}
		if (!lockedPay && lockedSberTx && isSberTerminalRefundedOrReversed(lockedSberTx.status)) {
			return {
				kind: "error" as const,
				statusCode: 409 as const,
				code: "PaymentNotRefundable",
				message: `Операция СБП уже находится в статусе '${lockedSberTx.status}'.`,
			};
		}

		try {
			await assertAccountingPeriodOpen(tx, orgId, refundDate);
		} catch (err: unknown) {
			if (err instanceof AccountingPeriodClosedError) {
				return {
					kind: "error" as const,
					statusCode: 409 as const,
					code: err.code,
					message: err.message,
				};
			}
			throw err;
		}

		const rawFallbackKop =
			lockedPay?.amountKopecks !== null &&
			lockedPay?.amountKopecks !== undefined &&
			lockedPay.amountKopecks > 0n
				? lockedPay.amountKopecks
				: BigInt(lockedSberTx?.amountKopecks ?? 0n);
		const absFallbackKop = rawFallbackKop < 0n ? -rawFallbackKop : rawFallbackKop;
		const refundAmountKopecks =
			parsed.data.refundAmountKopecks ??
			requireSafeKopecksNumber(absFallbackKop, "sbpRefund.refundAmountKopecks");
		if (!Number.isSafeInteger(refundAmountKopecks) || refundAmountKopecks <= 0) {
			return {
				kind: "error" as const,
				statusCode: 400 as const,
				code: "InvalidAmount",
				message: "Сумма возврата СБП должна быть положительным целым числом в копейках.",
			};
		}

		const requestedRefundKop = BigInt(refundAmountKopecks);
		const alreadyRefundedKop = lockedPay
			? await computeAlreadyRefundedKop(tx, orgId, lockedPay.id)
			: 0n;
		if (absFallbackKop > 0n && alreadyRefundedKop + requestedRefundKop > absFallbackKop) {
			return {
				kind: "error" as const,
				statusCode: 409 as const,
				code: "RefundExceedsPayment",
				message: `Сумма возврата превышает доступный остаток: платёж ${absFallbackKop.toString()} коп., уже возвращено ${alreadyRefundedKop.toString()} коп.`,
			};
		}

		const [activeClaim] = await tx
			.select()
			.from(idempotencyKeys)
			.where(and(eq(idempotencyKeys.clinicId, orgId), eq(idempotencyKeys.key, inflightKey)))
			.limit(1);
		if (activeClaim && activeClaim.status === "in_flight" && !isLockStale(activeClaim.lockedAt)) {
			return {
				kind: "error" as const,
				statusCode: 409 as const,
				code: "RefundInProgress",
				message: "Возврат по этой операции СБП уже выполняется. Дождитесь завершения запроса.",
			};
		}

		await tx
			.insert(idempotencyKeys)
			.values({
				clinicId: orgId,
				key: inflightKey,
				status: "in_flight",
				payloadHash,
				responseCode: 102,
				lockedAt: refundDate,
			})
			.onConflictDoUpdate({
				target: [idempotencyKeys.clinicId, idempotencyKeys.key],
				set: {
					status: "in_flight",
					payloadHash,
					responseCode: 102,
					lockedAt: refundDate,
				},
			});

		return {
			kind: "claimed" as const,
			payId: lockedPay?.id ?? null,
			sberTxId: lockedSberTx?.id ?? null,
			refundAmountKopecks,
		};
	});

	if (preflight.kind === "replay") {
		return reply.code(preflight.statusCode).send(preflight.body);
	}
	if (preflight.kind === "error") {
		return reply.code(preflight.statusCode).send({
			success: false,
			error: preflight.code,
			message: preflight.message,
		});
	}

	const { refundAmountKopecks } = preflight;

	// Stage 2: External bank refund HTTP call strictly OUTSIDE any PG transaction.
	let providerResult: {
		provider: string;
		refundId: string;
		status: "accepted" | "completed" | "rejected";
		refundAmountKopecks: number;
		message: string;
		manualBankDocumentNumber?: string | undefined;
	};

	if (hasBankProviderAndEndpoint && parsed.data.provider && bankEndpoint) {
		try {
			const adapter = createSbpBankAdapter({
				provider: parsed.data.provider,
				baseUrl: bankEndpoint,
				terminalKey: process.env.TBANK_TERMINAL_KEY,
				secretPassword: process.env.TBANK_TERMINAL_PASSWORD,
				bearerToken: process.env.SBP_API_TOKEN,
				merchantId: parsed.data.merchantId ?? process.env.SBP_MERCHANT_ID,
				accountId: parsed.data.accountId ?? process.env.SBP_ACCOUNT_ID,
				bankCode: parsed.data.bankCode ?? process.env.TOCHKA_BANK_CODE,
				accountCode: parsed.data.accountCode ?? process.env.TOCHKA_ACCOUNT_CODE,
			});
			providerResult = await adapter.createRefund({
				organizationId: orgId,
				qrcId: operationId,
				providerOrderId: operationId,
				originalTrxId: parsed.data.originalTrxId || operationId,
				refundAmountKopecks,
				reason: parsed.data.reason,
				idempotencyKey,
			});
		} catch (err: unknown) {
			await releaseInFlightRefundClaim(orgId, inflightKey);
			if (err instanceof SbpNotConfiguredError) {
				request.log.warn(
					{ err: safeLogError(err), organizationId: orgId, operationId },
					"[sbpRefundRouteHandler] SBP adapter is not configured for refund",
				);
				return reply.code(501).send({
					success: false,
					error: "SbpNotConfiguredError",
					message:
						"Платёжный шлюз СБП не настроен для возвратов. Заполните параметры банка в настройках клиники.",
				});
			}
			request.log.warn(
				{ err: safeLogError(err), organizationId: orgId, operationId },
				"[sbpRefundRouteHandler] Bank refund call failed; claim released with zero ledger changes",
			);
			return reply.code(502).send({
				success: false,
				error: "SbpGatewayError",
				message:
					"Банковский шлюз СБП не смог выполнить возврат. Повторите попытку или проверьте статус операции в банке.",
			});
		}
	} else if (isExplicitManual && parsed.data.manualBankDocumentNumber) {
		providerResult = {
			provider: "stub_manual",
			refundId: idempotencyKey,
			status: "completed",
			refundAmountKopecks,
			manualBankDocumentNumber: parsed.data.manualBankDocumentNumber,
			message: `Возврат СБП зафиксирован по банковской выписке (док. № ${parsed.data.manualBankDocumentNumber})`,
		};
	} else {
		providerResult = {
			provider: "stub_manual",
			refundId: idempotencyKey,
			status: "completed",
			refundAmountKopecks,
			message: "Ручная отметка возврата СБП (тестовый режим без банка)",
		};
	}

	if (providerResult.status === "rejected") {
		await releaseInFlightRefundClaim(orgId, inflightKey);
		return reply.code(422).send({
			success: false,
			error: "RefundRejectedByBank",
			operationId,
			...providerResult,
		});
	}

	// Stage 3: Micro-Write PG TX — commit canonical refund ledger, tax/attribution/clawback/audit hooks.
	const refundOutcome = await withTenantWriteCtx(orgId, async (tx) => {
		await acquireSberTxAdvisoryLock(tx, orgId, operationId);

		let lockedSberTx: typeof sberbankTransactions.$inferSelect | undefined;
		if (preflight.sberTxId) {
			const [locked] = await tx
				.select()
				.from(sberbankTransactions)
				.where(
					and(
						eq(sberbankTransactions.id, preflight.sberTxId),
						eq(sberbankTransactions.organizationId, orgId),
					),
				)
				.orderBy(asc(sberbankTransactions.id))
				.for("update")
				.limit(1);
			lockedSberTx = locked;
		}

		let lockedPay: typeof payments.$inferSelect | undefined;
		if (preflight.payId) {
			const [locked] = await tx
				.select()
				.from(payments)
				.where(and(eq(payments.id, preflight.payId), eq(payments.organizationId, orgId)))
				.orderBy(asc(payments.id))
				.for("update")
				.limit(1);
			lockedPay = locked;
		}

		if (lockedPay && lockedPay.status !== "paid") {
			await tx
				.delete(idempotencyKeys)
				.where(and(eq(idempotencyKeys.clinicId, orgId), eq(idempotencyKeys.key, inflightKey)));
			return {
				error: {
					statusCode: 409 as const,
					code: "PaymentNotRefundable",
					message: `Платёж находится в статусе '${lockedPay.status}' — возврат возможен только для оплаченного платежа.`,
				},
			};
		}

		try {
			await assertAccountingPeriodOpen(tx, orgId, refundDate);
		} catch (err: unknown) {
			if (err instanceof AccountingPeriodClosedError) {
				await tx
					.delete(idempotencyKeys)
					.where(and(eq(idempotencyKeys.clinicId, orgId), eq(idempotencyKeys.key, inflightKey)));
				return {
					error: {
						statusCode: 409 as const,
						code: err.code,
						message: err.message,
					},
				};
			}
			throw err;
		}

		const paymentTotalKop =
			lockedPay?.amountKopecks !== null &&
			lockedPay?.amountKopecks !== undefined &&
			lockedPay.amountKopecks > 0n
				? lockedPay.amountKopecks
				: (lockedSberTx?.amountKopecks ?? 0n);
		const requestedRefundKop = BigInt(refundAmountKopecks);
		const alreadyRefundedKop = lockedPay
			? await computeAlreadyRefundedKop(tx, orgId, lockedPay.id)
			: 0n;

		if (paymentTotalKop > 0n && alreadyRefundedKop + requestedRefundKop > paymentTotalKop) {
			await tx
				.delete(idempotencyKeys)
				.where(and(eq(idempotencyKeys.clinicId, orgId), eq(idempotencyKeys.key, inflightKey)));
			return {
				error: {
					statusCode: 409 as const,
					code: "RefundExceedsPayment",
					message: `Сумма возврата превышает доступный остаток: платёж ${paymentTotalKop.toString()} коп., уже возвращено ${alreadyRefundedKop.toString()} коп.`,
				},
			};
		}

		const isFullRefund =
			paymentTotalKop > 0n && alreadyRefundedKop + requestedRefundKop >= paymentTotalKop;

		if (lockedSberTx && isFullRefund) {
			await tx
				.update(sberbankTransactions)
				.set({
					status: "refunded",
					updatedAt: refundDate,
				})
				.where(
					and(
						eq(sberbankTransactions.id, lockedSberTx.id),
						eq(sberbankTransactions.organizationId, orgId),
					),
				);
		}

		const resolvedRefundInvoiceId =
			lockedSberTx?.invoiceId ??
			lockedPay?.invoiceId ??
			lockedPay?.documentId ??
			null;
		const visitIdToReconcile = lockedPay?.visitId ?? lockedSberTx?.visitId ?? null;

		if (lockedPay) {
			if (isFullRefund) {
				await tx
					.update(payments)
					.set({
						status: "refunded",
						fiscalReceipt: sql`jsonb_set(coalesce(${payments.fiscalReceipt}, '{}'::jsonb), '{refundedInPlace}', 'true'::jsonb)`,
						updatedAt: refundDate,
					})
					.where(and(eq(payments.id, lockedPay.id), eq(payments.organizationId, orgId)));
			}

			const canonicalRefundAmounts = buildCanonicalRefundPaymentAmounts(requestedRefundKop);
			const refundMutationId = `${lockedPay.clientMutationId ?? `sbp:${operationId}`}:refund:${idempotencyKey}`;
			const [insertedRefundRow] = await tx
				.insert(payments)
				.values({
					organizationId: orgId,
					clinicId: lockedPay.clinicId,
					patientId: lockedPay.patientId,
					visitId: lockedPay.visitId,
					documentId: lockedPay.documentId,
					invoiceId: lockedPay.invoiceId,
					parentPaymentId: lockedPay.id,
					method: "online",
					status: canonicalRefundAmounts.status,
					amountKopecks: canonicalRefundAmounts.amountKopecks,
					paidAt: refundDate,
					clientMutationId: refundMutationId,
					fiscalReceipt: {
						operationType: "income_return",
						...(providerResult.manualBankDocumentNumber
							? { manualBankDocumentNumber: providerResult.manualBankDocumentNumber }
							: {}),
					},
					note: `Возврат СБП (${operationId})${parsed.data.reason ? `: ${parsed.data.reason}` : ""}${providerResult.manualBankDocumentNumber ? ` [док. ${providerResult.manualBankDocumentNumber}]` : ""}`,
				})
				.onConflictDoNothing({ target: [payments.organizationId, payments.clientMutationId] })
				.returning({ id: payments.id });

			const effectiveRefundRowId =
				insertedRefundRow?.id ??
				(
					await tx
						.select({ id: payments.id })
						.from(payments)
						.where(
							and(
								eq(payments.organizationId, orgId),
								eq(payments.clientMutationId, refundMutationId),
							),
						)
						.limit(1)
				)[0]?.id ??
				null;

			const ledgerRefund = await applyAcquiringCashboxLedgerInTx(tx, {
				organizationId: orgId,
				direction: "refund",
				amountKopecks: requestedRefundKop,
				paymentMethod: "online",
				patientId: lockedPay.patientId,
				paymentId: lockedPay.id,
				invoiceId: resolvedRefundInvoiceId,
				reasonText: `Возврат оплаты через СБП QR (${operationId})${parsed.data.reason ? `: ${parsed.data.reason}` : ""}`,
				sourceTag: `sbp-manual-refund:${lockedPay.id}:${idempotencyKey}`,
			});

			// Guard against duplicate fiscalization when acquiring gateway owns cloud KKT.
			const [sagaRow] = await tx
				.select({ lastError: paymentExecutionSagas.lastError })
				.from(paymentExecutionSagas)
				.where(
					and(
						eq(paymentExecutionSagas.organizationId, orgId),
						eq(paymentExecutionSagas.paymentId, lockedPay.id),
					),
				)
				.limit(1);
			const isAcquirerFiscalized =
				sagaRow?.lastError?.includes("fiscalizationOwner:acquirer_cloud_kkt");

			if (insertedRefundRow && !isAcquirerFiscalized && (ledgerRefund || requestedRefundKop > 0n)) {
				const [refundPatient] = await tx
					.select({
						fullName: patients.fullName,
						phone: patients.phone,
						email: patients.email,
					})
					.from(patients)
					.where(
						and(
							eq(patients.organizationId, orgId),
							eq(patients.id, lockedPay.patientId),
						),
					)
					.limit(1);
				const resolvedContact =
					refundPatient?.phone?.trim() || refundPatient?.email?.trim() || "";
				const cashierFullName = await resolveEffectiveCashierFullName(tx, orgId);
				const refundReceiptMutId = `${lockedPay.clientMutationId ?? lockedPay.id}:return:${idempotencyKey}`;
				const mixedRefund = await buildAndPersistMixedRefundFiscalPayloadInTx(tx, {
					organizationId: orgId,
					clinicId: lockedPay.clinicId,
					refundPaymentId: insertedRefundRow.id,
					originalPaymentId: lockedPay.id,
					patientId: lockedPay.patientId,
					patientName: refundPatient?.fullName ?? "",
					cashierFullName,
					totalRefundKopecks: refundAmountKopecks,
					cashKopecks: 0,
					cardKopecks: 0,
					sbpKopecks: refundAmountKopecks,
					reasonText: parsed.data.reason || "Возврат оплаты через СБП QR",
				});
				const ffdRefundPayload = {
					...mixedRefund.ffdPayload,
					tag1008_customerContact: resolvedContact,
				};

				await tx
					.insert(fiscalReceiptQueue)
					.values({
						organizationId: orgId,
						paymentId: insertedRefundRow.id,
						visitId: visitIdToReconcile,
						clientMutationId: refundReceiptMutId,
						receiptType: "income_return",
						status: "pending_print",
						payloadJson: {
							...ffdRefundPayload,
							clientMutationId: refundReceiptMutId,
							originalPaymentId: lockedPay.id,
							invoiceId: resolvedRefundInvoiceId,
						},
						retryCount: 0,
					})
					.onConflictDoNothing({
						target: [
							fiscalReceiptQueue.organizationId,
							fiscalReceiptQueue.clientMutationId,
						],
					});
			}

			if (effectiveRefundRowId && refundAmountKopecks > 0) {
				await syncRefundToAttributionInTx(tx, orgId, {
					originalPaymentId: lockedPay.id,
					refundAmountKopecks,
				});
				await onPaymentRefundedForTaxInTx(tx, {
					organizationId: orgId,
					originalPaymentId: lockedPay.id,
					refundPaymentId: effectiveRefundRowId,
					refundAmountKopecks,
					actorUserId,
					reason: parsed.data.reason || `Возврат СБП (${operationId})`,
				});

				if (lockedPay.paidAt) {
					let resolvedDoctorId: string | null = null;
					if (visitIdToReconcile) {
						const [visitRow] = await tx
							.select({ appointmentId: visits.appointmentId })
							.from(visits)
							.where(and(eq(visits.id, visitIdToReconcile), eq(visits.organizationId, orgId)))
							.limit(1);
						if (visitRow?.appointmentId) {
							const [apptRow] = await tx
								.select({ doctorUserId: appointments.doctorUserId })
								.from(appointments)
								.where(
									and(
										eq(appointments.id, visitRow.appointmentId),
										eq(appointments.organizationId, orgId),
									),
								)
								.limit(1);
							resolvedDoctorId = apptRow?.doctorUserId ?? null;
						}
					}
					if (!resolvedDoctorId && resolvedRefundInvoiceId) {
						const [tiRow] = await tx
							.select({ doctorId: treatmentItems.plannedDoctorUserId })
							.from(treatmentItems)
							.where(
								and(
									eq(treatmentItems.organizationId, orgId),
									eq(treatmentItems.invoiceId, resolvedRefundInvoiceId),
								),
							)
							.limit(1);
						resolvedDoctorId = tiRow?.doctorId ?? null;
					}
					await createPayrollClawbackAdjustmentForClosedPeriodRefund(tx, {
						organizationId: orgId,
						originalPaymentId: lockedPay.id,
						refundPaymentId: effectiveRefundRowId,
						invoiceId: resolvedRefundInvoiceId,
						doctorId: resolvedDoctorId,
						originalPaidAt: new Date(lockedPay.paidAt),
						refundDate,
						refundAmountKopecks,
						reason: parsed.data.reason || `Корректировка удержания комиссии при возврате СБП (${operationId})`,
					});
				}

				await recordAuditWithMetaInTx(tx, orgId, {
					entityType: "payment",
					entityId: effectiveRefundRowId,
					action: "payment_refund",
					reason: `sbp_refund; amountKopecks=${refundAmountKopecks}; operationId=${operationId}`,
					actorUserId,
					patientId: lockedPay.patientId,
					meta: {
						provider: providerResult.provider,
						refundId: providerResult.refundId,
						amountKopecks: refundAmountKopecks,
						originalPaymentId: lockedPay.id,
						...(providerResult.manualBankDocumentNumber
							? { manualBankDocumentNumber: providerResult.manualBankDocumentNumber }
							: {}),
						oldState: {
							paymentId: lockedPay.id,
							status: lockedPay.status,
							amountKopecks: serializeAuditMetaKopecks(lockedPay.amountKopecks),
						},
						newState: {
							refundPaymentId: effectiveRefundRowId,
							status: "refunded",
							amountKopecks: -refundAmountKopecks,
							isFullRefund,
							acquirerFiscalizedSkippedLocalKkt: isAcquirerFiscalized,
						},
					},
				});

				if (visitIdToReconcile) {
					const visitIdForMargin = visitIdToReconcile;
					onTenantTxCommit(() => {
						void enqueueVisitUnitMarginRecompute(
							orgId,
							visitIdForMargin,
							`sbp_refund:${effectiveRefundRowId}`,
						).catch((err: unknown) => {
							request.log.warn(
								{ err: safeLogError(err), organizationId: orgId, visitId: visitIdForMargin },
								"[sbpRefundRouteHandler] Failed to enqueue visit margin recompute",
							);
						});
					});
				}
			}
		}

		await reconcileAcquiringRefundInDb(tx, orgId, {
			invoiceId: resolvedRefundInvoiceId,
			visitId: visitIdToReconcile,
		});

		if (isFullRefund) {
			const resolvedOrderIds = [operationId];
			if (lockedSberTx?.orderId) resolvedOrderIds.push(lockedSberTx.orderId);
			if (lockedSberTx?.id) resolvedOrderIds.push(lockedSberTx.id);
			if (lockedPay?.clientMutationId) {
				const mutId = lockedPay.clientMutationId.trim();
				resolvedOrderIds.push(mutId.startsWith("sbp:") ? mutId.slice(4) : mutId);
			}
			await resolveDuplicatePaymentAlertInTx(tx, {
				organizationId: orgId,
				invoiceId: resolvedRefundInvoiceId,
				orderIds: resolvedOrderIds,
				resolutionNote: `Полный возврат СБП проведён — задача закрыта (${operationId})`,
			});
		}

		const responseBody: Record<string, unknown> = {
			success: true,
			operationId,
			...providerResult,
		};

		await tx
			.insert(idempotencyKeys)
			.values({
				clinicId: orgId,
				key: replayKey,
				status: "completed",
				payloadHash,
				responseCode: 200,
				responseBody,
				lockedAt: refundDate,
			})
			.onConflictDoUpdate({
				target: [idempotencyKeys.clinicId, idempotencyKeys.key],
				set: {
					status: "completed",
					payloadHash,
					responseCode: 200,
					responseBody,
					lockedAt: refundDate,
				},
			});

		await tx
			.delete(idempotencyKeys)
			.where(and(eq(idempotencyKeys.clinicId, orgId), eq(idempotencyKeys.key, inflightKey)));

		return { error: null, responseBody };
	});

	if (refundOutcome.error) {
		return reply.code(refundOutcome.error.statusCode).send({
			success: false,
			error: refundOutcome.error.code,
			message: refundOutcome.error.message,
		});
	}

	return reply.code(200).send(refundOutcome.responseBody);
}
