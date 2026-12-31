import {
	buildCanonicalRefundPaymentAmounts,
	computePayloadHash,
	SbpNotConfiguredError,
} from "@dental/shared";
import { and, asc, eq, inArray, or, sql } from "drizzle-orm";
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
import {
	mergeSagaLastErrorPreservingOwner,
	PENDING_REFUND_SAGA_STATES,
	resolveOriginalPaymentFiscalizationOwnerInTx,
} from "../../../services/acquiring/acquiringGatewayService.js";
import {
	isAcquirerFiscalizing,
	type AcquiringTaxSystem,
	type FiscalizationOwner,
} from "../../../services/acquiring/acquiringProviderAdapter.js";
import { buildTbankFfd12Receipt } from "../../../services/acquiring/tbankEacqAdapter.js";
import { resolveDuplicatePaymentAlertInTx } from "../../../services/daemons/proactiveAlertsRepository.js";
import {
	AccountingPeriodClosedError,
	assertAccountingPeriodOpen,
	createPayrollClawbackAdjustmentForClosedPeriodRefund,
} from "../../../services/finance/accountingPeriodsService.js";
import { buildAndPersistMixedRefundFiscalPayloadInTx } from "../../../services/fiscal/invoiceMixedFiscalBuilder.js";
import {
	resolveClinicTaxProfile,
	resolvePositionTaxation,
} from "../../../services/fiscal/taxProfileResolver.js";
import { resolveEffectiveCashierFullName } from "../../../services/kkt/resolveCashierFullName.js";
import { onPaymentRefundedForTaxInTx } from "../../../services/medlegal/taxDeductionModules/taxDeductionCorrectionService.js";
import { syncRefundToAttributionInTx } from "../../../services/revenue/attribution/revenueAttributionEngine.js";
import { createSbpBankAdapter } from "../../../services/sbp/sbpBankAdapters.js";
import { resolveOperationalVaultSecret } from "../../../services/settings/clinicSecretVaultService.js";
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

function mapToAcquiringTaxSystem(raw: string): AcquiringTaxSystem {
	switch (raw) {
		case "osn":
			return "osn";
		case "usn_income_expense":
			return "usn_income_expense";
		case "eshn":
			return "eshn";
		case "patent":
			return "patent";
		default:
			return "usn_income";
	}
}

class SbpRefundVaultDecryptError extends Error {
	constructor(message: string) {
		super(message);
		this.name = "SbpRefundVaultDecryptError";
	}
}

async function releaseInFlightRefundClaim(orgId: string, inflightKey: string): Promise<void> {
	await withTenantWriteCtx(orgId, async (tx) => {
		await tx
			.delete(idempotencyKeys)
			.where(and(eq(idempotencyKeys.clinicId, orgId), eq(idempotencyKeys.key, inflightKey)));
	});
}

async function markRefundSagaState(params: {
	orgId: string;
	sagaId: string | null;
	state: string;
	providerTrxId?: string | undefined;
	errorMessage?: string | null | undefined;
	explicitOwner?: FiscalizationOwner | undefined;
	updatedAt: Date;
}): Promise<void> {
	const { sagaId } = params;
	if (!sagaId) return;
	await withTenantWriteCtx(params.orgId, async (tx) => {
		const [existing] = await tx
			.select({ lastError: paymentExecutionSagas.lastError })
			.from(paymentExecutionSagas)
			.where(
				and(
					eq(paymentExecutionSagas.organizationId, params.orgId),
					eq(paymentExecutionSagas.id, sagaId),
				),
			)
			.limit(1);
		await tx
			.update(paymentExecutionSagas)
			.set({
				state: params.state,
				...(params.providerTrxId ? { providerTrxId: params.providerTrxId } : {}),
				lastError: mergeSagaLastErrorPreservingOwner(
					existing?.lastError,
					params.errorMessage ?? null,
					params.explicitOwner,
				),
				updatedAt: params.updatedAt,
			})
			.where(
				and(
					eq(paymentExecutionSagas.organizationId, params.orgId),
					eq(paymentExecutionSagas.id, sagaId),
				),
			);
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

	const requestedBankEndpoint = parsed.data.baseUrl?.trim();
	const isExplicitManual = Boolean(
		parsed.data.manualConfirmation && parsed.data.manualBankDocumentNumber,
	);
	const refundDate = new Date();
	const actorUserId = resolveActorUserIdSafe(request);
	const replayKey = `sbp_refund_key:${idempotencyKey}`;
	const inflightKey = `sbp_refund_inflight:${operationId}`;
	const payloadHash = computePayloadHash({
		method: "POST",
		operationId,
		body: parsed.data,
	});

	// Stage 1: Micro-Write PG TX — lock rows, check replay/status/over-refund/period/pending refund sagas,
	// read clinic vault credentials & T-Bank cloud-KKT Receipt data, and claim saga + in-flight lock
	// strictly BEFORE calling the external bank API.
	let preflight;
	try {
		preflight = await withTenantWriteCtx(orgId, async (tx) => {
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

			// Cross-path guard: reject if another SBP/acquiring refund saga is in flight or awaiting reconciliation.
			const sagaTargetConds = [eq(paymentExecutionSagas.providerOrderId, operationId)];
			if (lockedPay?.id) {
				sagaTargetConds.push(eq(paymentExecutionSagas.paymentId, lockedPay.id));
			}
			const existingPendingSagas = await tx
				.select({
					id: paymentExecutionSagas.id,
					state: paymentExecutionSagas.state,
					amountKopecks: paymentExecutionSagas.amountKopecks,
					providerTrxId: paymentExecutionSagas.providerTrxId,
				})
				.from(paymentExecutionSagas)
				.where(
					and(
						eq(paymentExecutionSagas.organizationId, orgId),
						eq(paymentExecutionSagas.operationKind, "refund"),
						inArray(paymentExecutionSagas.state, Array.from(PENDING_REFUND_SAGA_STATES)),
						sagaTargetConds.length === 1 ? sagaTargetConds[0] : or(...sagaTargetConds),
					),
				)
				.orderBy(asc(paymentExecutionSagas.id))
				.for("update");
			if (existingPendingSagas.length > 0) {
				const pending = existingPendingSagas[0];
				return {
					kind: "error" as const,
					statusCode: 409 as const,
					code:
						pending?.state === "NEEDS_MANUAL_RECONCILIATION"
							? "RefundNeedsManualReconciliation"
							: "RefundInProgress",
					message:
						pending?.state === "NEEDS_MANUAL_RECONCILIATION"
							? "Предыдущая попытка возврата в банке требует ручной сверки. Повторный возврат заблокирован во избежание двойного списания."
							: "Возврат по этой операции СБП уже выполняется. Дождитесь завершения запроса.",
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

			// Vault-first secret resolution (never silently fall back to env on corrupt vault ciphertext).
			const readVaultOptional = async (secretKey: string): Promise<string | undefined> => {
				try {
					const resolved = await resolveOperationalVaultSecret(orgId, secretKey, { tx });
					const plain = resolved?.plaintext?.trim();
					return plain && plain.length > 0 ? plain : undefined;
				} catch (err: unknown) {
					request.log.error(
						{ err: safeLogError(err), organizationId: orgId, secretKey },
						"[sbpRefundRouteHandler] Failed to decrypt SBP vault secret; refusing env fallback",
					);
					throw new SbpRefundVaultDecryptError(
						"Не удалось расшифровать ключ СБП из хранилища клиники. Сохраните его заново в настройках.",
					);
				}
			};
			const vaultBaseUrl = await readVaultOptional("acquiring.sbp.qrc_endpoint");
			const vaultApiToken = await readVaultOptional("acquiring.sbp.api_token");
			const vaultMerchantId = await readVaultOptional("acquiring.sbp.merchant_id");
			const vaultTbankKey = await readVaultOptional("acquiring.tbank.terminal_key");
			const vaultTbankPassword = await readVaultOptional("acquiring.tbank.password");
			const vaultTochkaToken = await readVaultOptional("acquiring.tochka.bearer_token");
			const vaultTochkaBankCode = await readVaultOptional("acquiring.tochka.bank_code");
			const vaultTochkaAccountCode = await readVaultOptional("acquiring.tochka.account_code");

			const resolvedBankEndpoint =
				requestedBankEndpoint ||
				vaultBaseUrl ||
				process.env.SBP_BANK_BASE_URL?.trim() ||
				undefined;
			const hasBankProviderAndEndpoint = Boolean(parsed.data.provider && resolvedBankEndpoint);

			if (parsed.data.provider && !resolvedBankEndpoint) {
				return {
					kind: "error" as const,
					statusCode: 501 as const,
					code: "SbpNotConfiguredError",
					message: `Шлюз возвратов СБП (${parsed.data.provider}) не настроен: отсутствует URL банковского API.`,
				};
			}
			if (!hasBankProviderAndEndpoint && !isExplicitManual && !namedDevelopmentModeActive()) {
				return {
					kind: "error" as const,
					statusCode: 501 as const,
					code: "SbpNotConfiguredError",
					message:
						"Платёжный шлюз СБП не настроен для автоматического возврата. Настройте банк в интеграциях или подтвердите возврат по банковской выписке с номером документа.",
				};
			}

			const effectiveFiscalOwner = lockedPay
				? await resolveOriginalPaymentFiscalizationOwnerInTx(
						tx,
						orgId,
						lockedPay.id,
						lockedPay.fiscalReceipt,
					)
				: undefined;

			let tbankReceipt: Record<string, unknown> | undefined;
			if (
				hasBankProviderAndEndpoint &&
				parsed.data.provider === "tbank" &&
				isAcquirerFiscalizing(effectiveFiscalOwner)
			) {
				const taxProfile = await resolveClinicTaxProfile(tx, orgId, lockedPay?.clinicId ?? null);
				const taxPos = resolvePositionTaxation(taxProfile, {
					fiscalCategory: "medical_service",
				});
				const targetPatientId = lockedPay?.patientId ?? lockedSberTx?.patientId ?? null;
				let customerEmail: string | undefined;
				let customerPhone: string | undefined;
				if (targetPatientId) {
					const [pat] = await tx
						.select({ email: patients.email, phone: patients.phone })
						.from(patients)
						.where(and(eq(patients.organizationId, orgId), eq(patients.id, targetPatientId)))
						.limit(1);
					customerEmail = pat?.email?.trim() || undefined;
					customerPhone = pat?.phone?.trim() || undefined;
				}
				const refundKopBig = BigInt(refundAmountKopecks);
				tbankReceipt = buildTbankFfd12Receipt({
					taxSystem: mapToAcquiringTaxSystem(taxProfile.taxSystem),
					customerEmail,
					customerPhone,
					expectedTotalKopecks: refundKopBig,
					lines: [
						{
							lineId: lockedPay?.id ?? operationId,
							name: (parsed.data.reason?.trim() || "Возврат оплаты через СБП").slice(0, 128),
							quantity: 1n,
							unitPriceKopecks: refundKopBig,
							netKopecks: refundKopBig,
							vatRate: taxPos.vatRate,
							paymentSubject: "service",
							paymentMethod: "full_payment",
						},
					],
				});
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

			let reservedSagaId: string | null = null;
			const sagaPatientId = lockedPay?.patientId ?? lockedSberTx?.patientId ?? null;
			if (sagaPatientId && isValidUuid(sagaPatientId)) {
				const sagaMutId = `sbp_refund_saga:${operationId}:${idempotencyKey}`;
				const [reservedSaga] = await tx
					.insert(paymentExecutionSagas)
					.values({
						organizationId: orgId,
						patientId: sagaPatientId,
						invoiceId: lockedSberTx?.invoiceId ?? lockedPay?.invoiceId ?? null,
						visitId: lockedPay?.visitId ?? lockedSberTx?.visitId ?? null,
						clientMutationId: sagaMutId,
						operationKind: "refund",
						paymentChannel: parsed.data.provider ? `${parsed.data.provider}_sbp_refund` : "sbp_refund",
						amountKopecks: BigInt(refundAmountKopecks),
						state: "TERMINAL_PENDING",
						providerOrderId: operationId,
						paymentId: lockedPay?.id ?? null,
						lastError: mergeSagaLastErrorPreservingOwner(null, null, effectiveFiscalOwner),
						expiresAt: new Date(refundDate.getTime() + 900_000),
					})
					.onConflictDoNothing({
						target: [
							paymentExecutionSagas.organizationId,
							paymentExecutionSagas.clientMutationId,
						],
					})
					.returning({ id: paymentExecutionSagas.id });
				reservedSagaId = reservedSaga?.id ?? null;
			}

			return {
				kind: "claimed" as const,
				payId: lockedPay?.id ?? null,
				sberTxId: lockedSberTx?.id ?? null,
				refundAmountKopecks,
				reservedSagaId,
				effectiveFiscalOwner,
				hasBankProviderAndEndpoint,
				resolvedBankEndpoint,
				tbankReceipt,
				adapterCredentials: {
					terminalKey: vaultTbankKey ?? process.env.TBANK_TERMINAL_KEY,
					secretPassword: vaultTbankPassword ?? process.env.TBANK_TERMINAL_PASSWORD,
					bearerToken:
						(parsed.data.provider === "tochka" ? vaultTochkaToken : undefined) ??
						vaultApiToken ??
						process.env.SBP_API_TOKEN,
					merchantId: parsed.data.merchantId ?? vaultMerchantId ?? process.env.SBP_MERCHANT_ID,
					accountId: parsed.data.accountId ?? process.env.SBP_ACCOUNT_ID,
					bankCode: parsed.data.bankCode ?? vaultTochkaBankCode ?? process.env.TOCHKA_BANK_CODE,
					accountCode: parsed.data.accountCode ?? vaultTochkaAccountCode ?? process.env.TOCHKA_ACCOUNT_CODE,
				},
			};
		});
	} catch (err: unknown) {
		if (err instanceof SbpRefundVaultDecryptError) {
			request.log.error(
				{ err, orgId, operationId },
				"[sbpRefund] Vault secret decrypt failed",
			);
			return reply.code(500).send({
				success: false,
				error: "SBP_SECRET_DECRYPT_FAILED",
				message:
					"Не удалось расшифровать сохранённые реквизиты банка. Проверьте настройки интеграции СБП.",
			});
		}
		throw err;
	}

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

	const { refundAmountKopecks, reservedSagaId, effectiveFiscalOwner } = preflight;

	// Stage 2: External bank refund HTTP call strictly OUTSIDE any PG transaction.
	let providerResult: {
		provider: string;
		refundId: string;
		status: "accepted" | "completed" | "rejected";
		refundAmountKopecks: number;
		message: string;
		manualBankDocumentNumber?: string | undefined;
	};

	if (preflight.hasBankProviderAndEndpoint && parsed.data.provider && preflight.resolvedBankEndpoint) {
		try {
			const adapter = createSbpBankAdapter({
				provider: parsed.data.provider,
				baseUrl: preflight.resolvedBankEndpoint,
				...preflight.adapterCredentials,
			});
			providerResult = await adapter.createRefund({
				organizationId: orgId,
				qrcId: operationId,
				providerOrderId: operationId,
				originalTrxId: parsed.data.originalTrxId || operationId,
				refundAmountKopecks,
				reason: parsed.data.reason,
				idempotencyKey,
				...(preflight.tbankReceipt ? { receipt: preflight.tbankReceipt } : {}),
			});
		} catch (err: unknown) {
			if (err instanceof SbpNotConfiguredError) {
				await markRefundSagaState({
					orgId,
					sagaId: reservedSagaId,
					state: "TERMINAL_DECLINED",
					errorMessage: err.message,
					explicitOwner: effectiveFiscalOwner,
					updatedAt: new Date(),
				});
				await releaseInFlightRefundClaim(orgId, inflightKey);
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
			// Ambiguous network/timeout/5xx error: bank MAY have executed the refund already.
			// Keep refund saga locked in NEEDS_MANUAL_RECONCILIATION so duplicate refunds are blocked!
			await markRefundSagaState({
				orgId,
				sagaId: reservedSagaId,
				state: "NEEDS_MANUAL_RECONCILIATION",
				errorMessage: err instanceof Error ? err.message : String(err),
				explicitOwner: effectiveFiscalOwner,
				updatedAt: new Date(),
			});
			await releaseInFlightRefundClaim(orgId, inflightKey);
			request.log.warn(
				{ err: safeLogError(err), organizationId: orgId, operationId },
				"[sbpRefundRouteHandler] Ambiguous bank refund failure; saga marked NEEDS_MANUAL_RECONCILIATION",
			);
			return reply.code(502).send({
				success: false,
				error: "SbpGatewayError",
				message:
					"Не удалось получить подтверждение возврата от банка. Проверьте статус операции в банке — повторная отправка заблокирована до сверки.",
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
		await markRefundSagaState({
			orgId,
			sagaId: reservedSagaId,
			state: "TERMINAL_DECLINED",
			providerTrxId: providerResult.refundId,
			errorMessage: providerResult.message,
			explicitOwner: effectiveFiscalOwner,
			updatedAt: new Date(),
		});
		await releaseInFlightRefundClaim(orgId, inflightKey);
		return reply.code(422).send({
			success: false,
			error: "RefundRejectedByBank",
			operationId,
			...providerResult,
		});
	}

	// Async bank status (e.g. Tochka Initiated / WaitingForClientConfirm):
	// DO NOT insert negative refund payment, emit income_return receipt, or roll back items yet.
	if (providerResult.status === "accepted") {
		const pendingBody: Record<string, unknown> = {
			success: true,
			operationId,
			...providerResult,
			status: "refund_pending",
		};
		await withTenantWriteCtx(orgId, async (tx) => {
			if (reservedSagaId) {
				await tx
					.update(paymentExecutionSagas)
					.set({
						state: "TERMINAL_PENDING",
						providerTrxId: providerResult.refundId,
						lastError: mergeSagaLastErrorPreservingOwner(
							null,
							"Awaiting final bank confirmation for SBP refund",
							effectiveFiscalOwner,
						),
						updatedAt: new Date(),
					})
					.where(
						and(
							eq(paymentExecutionSagas.organizationId, orgId),
							eq(paymentExecutionSagas.id, reservedSagaId),
						),
					);
			}
			await tx
				.insert(idempotencyKeys)
				.values({
					clinicId: orgId,
					key: replayKey,
					status: "completed",
					payloadHash,
					responseCode: 202,
					responseBody: pendingBody,
					lockedAt: new Date(),
				})
				.onConflictDoUpdate({
					target: [idempotencyKeys.clinicId, idempotencyKeys.key],
					set: {
						status: "completed",
						payloadHash,
						responseCode: 202,
						responseBody: pendingBody,
						lockedAt: new Date(),
					},
				});
			await tx
				.delete(idempotencyKeys)
				.where(and(eq(idempotencyKeys.clinicId, orgId), eq(idempotencyKeys.key, inflightKey)));
		});
		return reply.code(202).send(pendingBody);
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
			// Bank already approved this refund in Stage 2; NEVER drop trace with bare 409.
			if (reservedSagaId) {
				await tx
					.update(paymentExecutionSagas)
					.set({
						state: "NEEDS_MANUAL_RECONCILIATION",
						providerTrxId: providerResult.refundId,
						lastError: mergeSagaLastErrorPreservingOwner(
							null,
							`Payment status changed to '${lockedPay.status}' after bank approved refund`,
							effectiveFiscalOwner,
						),
						updatedAt: refundDate,
					})
					.where(
						and(
							eq(paymentExecutionSagas.organizationId, orgId),
							eq(paymentExecutionSagas.id, reservedSagaId),
						),
					);
			}
			await recordAuditWithMetaInTx(tx, orgId, {
				entityType: "payment",
				entityId: lockedPay.id,
				action: "payment_refund_needs_reconciliation",
				reason: `stage3_status_changed=${lockedPay.status}; providerRefundId=${providerResult.refundId}; operationId=${operationId}`,
				actorUserId,
				patientId: lockedPay.patientId,
				meta: {
					provider: providerResult.provider,
					providerRefundId: providerResult.refundId,
					amountKopecks: refundAmountKopecks,
					paymentStatusAtCommit: lockedPay.status,
				},
			});
			await tx
				.delete(idempotencyKeys)
				.where(and(eq(idempotencyKeys.clinicId, orgId), eq(idempotencyKeys.key, inflightKey)));
			return {
				error: {
					statusCode: 409 as const,
					code: "RefundNeedsManualReconciliation",
					providerRefundId: providerResult.refundId,
					message: `Банк подтвердил возврат (${providerResult.refundId}), но статус платежа изменился на '${lockedPay.status}'. Операция зафиксирована для ручной сверки.`,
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
				paymentId: effectiveRefundRowId ?? lockedPay.id,
				invoiceId: resolvedRefundInvoiceId,
				reasonText: `Возврат оплаты через СБП QR (${operationId})${parsed.data.reason ? `: ${parsed.data.reason}` : ""}`,
				sourceTag: `sbp-manual-refund:${lockedPay.id}:${idempotencyKey}`,
			});

			// Guard against duplicate fiscalization when acquiring gateway owns cloud KKT (SSOT resolver).
			const fiscalOwner = await resolveOriginalPaymentFiscalizationOwnerInTx(
				tx,
				orgId,
				lockedPay.id,
				lockedPay.fiscalReceipt,
			);
			const isAcquirerFiscalized = isAcquirerFiscalizing(fiscalOwner);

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

		if (reservedSagaId) {
			await tx
				.update(paymentExecutionSagas)
				.set({
					state: "COMPLETED",
					providerTrxId: providerResult.refundId,
					lastError: mergeSagaLastErrorPreservingOwner(null, null, effectiveFiscalOwner),
					updatedAt: refundDate,
				})
				.where(
					and(
						eq(paymentExecutionSagas.organizationId, orgId),
						eq(paymentExecutionSagas.id, reservedSagaId),
					),
				);
		}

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
			...("providerRefundId" in refundOutcome.error && refundOutcome.error.providerRefundId
				? { providerRefundId: refundOutcome.error.providerRefundId }
				: {}),
		});
	}

	return reply.code(200).send(refundOutcome.responseBody);
}
