/**
 * paymentSagaEngine.ts — Crash-Safe Payment Execution Saga (`POS/SBP -> PG18 Ledger -> KKT`) (H4 / GAP-02)
 *
 * Strictly executes TX-Split:
 * - Micro-TX 1 (`INITIATED` -> `TERMINAL_PENDING`): locks `client_mutation_id` idempotently.
 * - Micro-TX 2 (`TERMINAL_APPROVED` -> `LEDGER_COMMITTED`): writes `payments` & `fiscal_receipt_queue` atomically.
 * - Off-TX 3: runs physical/cloud KKT print via `FiscalQueueRetryWorker.retrySingleReceipt`.
 * - Micro-TX 4 (`FISCAL_PRINTING` -> `COMPLETED` | `FISCAL_DEFERRED`): records outcome without ever rolling back a paid terminal charge.
 */

import {
	type ConfirmPaymentSagaTerminalInput,
	type InitiatePaymentSagaInput,
	type PaymentExecutionSagaDto,
	type PaymentSagaOperationKind,
	type PaymentSagaState,
} from "@dental/shared";
import { and, asc, eq } from "drizzle-orm";
import { toSafeKopecksNumber } from "../../core/safeJson.js";
import { type TenantDb, withTenantWriteCtx } from "../../db/rls.js";
import * as schema from "../../db/schema.js";
import { toBigIntKopecks } from "../../lib/moneyBigint.js";
import { buildAndPersistMixedPaymentFiscalPayloadInTx } from "../fiscal/invoiceMixedFiscalBuilder.js";
import { resolveAcquiringFiscalTaxationInTx } from "../../routes/sberbankRoutes/fiscalTaxation.js";
import { closeKktShift, openKktShift } from "../hardware/kktModules/kktShiftOperations.js";
import { checkKktDeviceStatus } from "../hardware/kktModules/kktStatusChecker.js";
import { FiscalQueueRetryWorker } from "../hardware/queueModules/fiscalQueueWorker.js";
import type { KktLanConfig } from "../hardware/types.js";
import { FiscalReceiptFactory, type Ffd12ReceiptPayload } from "../kkt/FiscalReceiptFactory.js";
import { resolveEffectiveCashierFullName } from "../kkt/resolveCashierFullName.js";
import { clinicTimeZone } from "../reports/managerReports/timezone.js";

function toOpKind(raw: string): PaymentSagaOperationKind {
	if (raw === "refund" || raw === "void" || raw === "sale") return raw;
	return "sale";
}

function toSagaState(raw: string): PaymentSagaState {
	switch (raw) {
		case "INITIATED":
		case "TERMINAL_PENDING":
		case "TERMINAL_APPROVED":
		case "TERMINAL_DECLINED":
		case "RECONCILING_CRASH":
		case "NEEDS_MANUAL_RECONCILIATION":
		case "LEDGER_COMMITTED":
		case "FISCAL_PRINTING":
		case "FISCAL_DEFERRED":
		case "COMPLETED":
			return raw;
		default:
			return "RECONCILING_CRASH";
	}
}

function mapSagaRowToDto(
	row: typeof schema.paymentExecutionSagas.$inferSelect,
): PaymentExecutionSagaDto {
	return {
		id: row.id,
		organizationId: row.organizationId,
		workstationId: row.workstationId ?? null,
		patientId: row.patientId,
		invoiceId: row.invoiceId ?? null,
		visitId: row.visitId ?? null,
		clientMutationId: row.clientMutationId,
		operationKind: toOpKind(row.operationKind),
		paymentChannel: row.paymentChannel,
		amountKopecks: toSafeKopecksNumber(row.amountKopecks),
		state: toSagaState(row.state),
		providerOrderId: row.providerOrderId ?? null,
		qrcId: row.qrcId ?? null,
		providerTrxId: row.providerTrxId ?? null,
		rrn: row.rrn ?? null,
		authCode: row.authCode ?? null,
		cardMask: row.cardMask ?? null,
		slipText: row.slipText ?? null,
		paymentId: row.paymentId ?? null,
		fiscalQueueId: row.fiscalQueueId ?? null,
		lastError: row.lastError ?? null,
		expiresAt: row.expiresAt ? row.expiresAt.toISOString() : null,
		createdAt: row.createdAt.toISOString(),
		updatedAt: row.updatedAt.toISOString(),
	};
}

function mapChannelToPaymentMethod(
	channel: string,
): "cash" | "card" | "online" {
	if (channel === "cash") return "cash";
	if (channel === "sbp_qr") return "online";
	return "card";
}

export interface SagaExecutionOptions {
	readonly kktConfig?: Partial<KktLanConfig> | undefined;
	/** When true, automatically performs Z-report close + openShift if FN shift age >= 23h55m (MINE-27). */
	readonly autoRotateExpiredShift?: boolean | undefined;
	/** Optional override for shift status inspection (for deterministic DI/testing without live LAN KKT). */
	readonly checkDeviceStatusFn?: typeof checkKktDeviceStatus | undefined;
	readonly terminalProbeFn?: ((
		saga: PaymentExecutionSagaDto,
	) => Promise<{
		readonly status: "approved" | "declined" | "pending" | "unknown";
		readonly rrn?: string | undefined;
		readonly authCode?: string | undefined;
		readonly cardMask?: string | undefined;
		readonly slipText?: string | undefined;
		readonly providerTrxId?: string | undefined;
		readonly errorMessage?: string | undefined;
	}>) | undefined;
}

export async function initiatePaymentSaga(
	organizationId: string,
	input: InitiatePaymentSagaInput,
	externalTx?: TenantDb,
): Promise<{ readonly saga: PaymentExecutionSagaDto; readonly deduplicated: boolean }> {
	const ttlSec = input.expiresInSeconds ?? 300;
	const expiresAt = new Date(Date.now() + ttlSec * 1000);

	const runInit = async (tx: TenantDb) => {
		const [existing] = await tx
			.select()
			.from(schema.paymentExecutionSagas)
			.where(
				and(
					eq(schema.paymentExecutionSagas.organizationId, organizationId),
					eq(
						schema.paymentExecutionSagas.clientMutationId,
						input.clientMutationId,
					),
				),
			)
			.limit(1);

		if (existing) {
			return { saga: mapSagaRowToDto(existing), deduplicated: true };
		}

		const [inserted] = await tx
			.insert(schema.paymentExecutionSagas)
			.values({
				organizationId,
				workstationId: input.workstationId ?? null,
				patientId: input.patientId,
				invoiceId: input.invoiceId ?? null,
				visitId: input.visitId ?? null,
				clientMutationId: input.clientMutationId,
				operationKind: input.operationKind,
				paymentChannel: input.paymentChannel,
				amountKopecks: toBigIntKopecks(input.amountKopecks),
				state: "TERMINAL_PENDING",
				expiresAt,
			})
			.returning();

		if (!inserted) {
			throw new Error("Не удалось создать запись платёжной саги");
		}
		return { saga: mapSagaRowToDto(inserted), deduplicated: false };
	};
	return externalTx ? runInit(externalTx) : withTenantWriteCtx(organizationId, runInit);
}

async function commitLedgerAndEnqueueFiscalInTx(
	organizationId: string,
	sagaId: string,
): Promise<{
	readonly saga: PaymentExecutionSagaDto;
	readonly fiscalQueueId: string | null;
}> {
	return withTenantWriteCtx(organizationId, async (tx) => {
		const [saga] = await tx
			.select()
			.from(schema.paymentExecutionSagas)
			.where(
				and(
					eq(schema.paymentExecutionSagas.id, sagaId),
					eq(schema.paymentExecutionSagas.organizationId, organizationId),
				),
			)
			.orderBy(asc(schema.paymentExecutionSagas.id))
			.for("update")
			.limit(1);

		if (!saga) {
			throw new Error("PaymentSagaNotFound");
		}

		// Already committed? Return idempotently without duplicate payment/fiscal row
		if (saga.paymentId) {
			return {
				saga: mapSagaRowToDto(saga),
				fiscalQueueId: saga.fiscalQueueId ?? null,
			};
		}

		// Check if payment already exists for this clientMutationId
		const [existingPayment] = await tx
			.select()
			.from(schema.payments)
			.where(
				and(
					eq(schema.payments.organizationId, organizationId),
					eq(schema.payments.clientMutationId, saga.clientMutationId),
				),
			)
			.limit(1);

		const paymentMethodVal = mapChannelToPaymentMethod(saga.paymentChannel);
		const isRefundOp = saga.operationKind === "refund" || saga.operationKind === "void";

		let paymentId = existingPayment?.id ?? null;
		const absSagaAmountKop =
			saga.amountKopecks < 0n ? -saga.amountKopecks : saga.amountKopecks;
		const sagaAmountKopNum = toSafeKopecksNumber(saga.amountKopecks);
		if (!paymentId) {
			const [newPay] = await tx
				.insert(schema.payments)
				.values({
					organizationId,
					patientId: saga.patientId,
					invoiceId: saga.invoiceId ?? null,
					visitId: saga.visitId ?? null,
					amountKopecks: isRefundOp ? -absSagaAmountKop : saga.amountKopecks,
					method: paymentMethodVal,
					status: isRefundOp ? "refunded" : "paid",
					clientMutationId: saga.clientMutationId,
					note: saga.rrn ? `RRN: ${saga.rrn}` : null,
				})
				.returning({ id: schema.payments.id });
			paymentId = newPay?.id ?? null;
		}

		const [existingQueue] = await tx
			.select()
			.from(schema.fiscalReceiptQueue)
			.where(
				and(
					eq(schema.fiscalReceiptQueue.organizationId, organizationId),
					eq(schema.fiscalReceiptQueue.externalRequestId, saga.id),
				),
			)
			.limit(1);

		let queueId = existingQueue?.id ?? saga.fiscalQueueId ?? null;
		if (!queueId) {
			const cashKop = paymentMethodVal === "cash" ? sagaAmountKopNum : 0;
			const cardKop =
				saga.paymentChannel !== "cash" && saga.paymentChannel !== "sbp_qr"
					? sagaAmountKopNum
					: 0;
			const sbpKop = saga.paymentChannel === "sbp_qr" ? sagaAmountKopNum : 0;

			const cashierFullName = await resolveEffectiveCashierFullName(tx, organizationId);
			let receiptPayload: Ffd12ReceiptPayload;
			if (!isRefundOp && saga.invoiceId && paymentId) {
				const mixed = await buildAndPersistMixedPaymentFiscalPayloadInTx(tx, {
					organizationId,
					paymentId,
					invoiceId: saga.invoiceId,
					visitId: saga.visitId ?? null,
					patientId: saga.patientId,
					clientMutationId: saga.clientMutationId,
					cashierFullName,
					totalKopecks: sagaAmountKopNum,
					cashKopecks: cashKop,
					cardKopecks: cardKop,
					sbpKopecks: sbpKop,
					advanceKopecks: 0,
					creditKopecks: 0,
					fallbackItemName: "Стоматологические медицинские услуги",
				});
				receiptPayload = mixed.ffdPayload;
			} else {
				let sagaClinicId: string | null = null;
				if (saga.invoiceId) {
					const [invRow] = await tx
						.select({ clinicId: schema.patientInvoices.clinicId })
						.from(schema.patientInvoices)
						.where(
							and(
								eq(schema.patientInvoices.id, saga.invoiceId),
								eq(schema.patientInvoices.organizationId, organizationId),
							),
						)
						.limit(1);
					sagaClinicId = invRow?.clinicId ?? null;
				}
				const taxation = await resolveAcquiringFiscalTaxationInTx(
					tx,
					organizationId,
					sagaClinicId,
				);
				receiptPayload = FiscalReceiptFactory.buildFfd12Receipt({
					patientId: saga.patientId,
					payerType: "individual",
					operationType: isRefundOp ? "income_return" : "income",
					taxationSystem: taxation.taxationSystem,
					cashierFullName,
					cashKopecks: cashKop,
					electronicCardKopecks: cardKop,
					sbpKopecks: sbpKop,
					prepaidKopecks: 0,
					creditKopecks: 0,
					totalKopecks: sagaAmountKopNum,
					taxDeductionSummaryCode: "code_1_standard",
					isCorrection: false,
					addendumConfirmed: false,
					items: [
						{
							name: "Стоматологические медицинские услуги",
							priceKopecks: sagaAmountKopNum,
							quantity: 1,
							amountKopecks: sagaAmountKopNum,
							method: "full_payment",
							subject: "service",
							vatRate: taxation.vatRate,
							measure: "piece",
							taxDeductionCode: "code_1_standard",
							isUpsell: false,
							requiresAddendum: false,
							addendumConfirmed: false,
						},
					],
				});
			}

			const [qRow] = await tx
				.insert(schema.fiscalReceiptQueue)
				.values({
					organizationId,
					paymentId,
					visitId: saga.visitId ?? null,
					workstationId: saga.workstationId ?? null,
					externalRequestId: saga.id,
					clientMutationId: `${saga.clientMutationId}:fiscal`,
					receiptType: isRefundOp ? "sell_return" : "sell",
					status: "pending_print",
					payloadJson: {
						...receiptPayload,
						sagaId: saga.id,
					},
				})
				.returning({ id: schema.fiscalReceiptQueue.id });
			queueId = qRow?.id ?? null;
		}

		const [updatedSaga] = await tx
			.update(schema.paymentExecutionSagas)
			.set({
				state: "LEDGER_COMMITTED",
				paymentId,
				fiscalQueueId: queueId,
				updatedAt: new Date(),
			})
			.where(
				and(
					eq(schema.paymentExecutionSagas.id, sagaId),
					eq(schema.paymentExecutionSagas.organizationId, organizationId),
				),
			)
			.returning();

		return {
			saga: mapSagaRowToDto(updatedSaga ?? saga),
			fiscalQueueId: queueId,
		};
	});
}

async function runFiscalStepOffTx(
	organizationId: string,
	sagaId: string,
	fiscalQueueId: string | null,
	deferOnOffline: boolean,
	options: SagaExecutionOptions = {},
): Promise<PaymentExecutionSagaDto> {
	if (!fiscalQueueId) {
		const [row] = await withTenantWriteCtx(organizationId, async (tx) =>
			tx
				.update(schema.paymentExecutionSagas)
				.set({ state: "COMPLETED", updatedAt: new Date() })
				.where(
					and(
						eq(schema.paymentExecutionSagas.id, sagaId),
						eq(schema.paymentExecutionSagas.organizationId, organizationId),
					),
				)
				.returning(),
		);
		if (!row) throw new Error("PaymentSagaNotFound");
		return mapSagaRowToDto(row);
	}

	const resolvedTimeZone = options.kktConfig?.timeZone
		? options.kktConfig.timeZone
		: await withTenantWriteCtx(organizationId, async (tx) => {
				const [updated] = await tx
					.update(schema.paymentExecutionSagas)
					.set({ state: "FISCAL_PRINTING", updatedAt: new Date() })
					.where(
						and(
							eq(schema.paymentExecutionSagas.id, sagaId),
							eq(schema.paymentExecutionSagas.organizationId, organizationId),
						),
					)
					.returning({
						paymentId: schema.paymentExecutionSagas.paymentId,
						invoiceId: schema.paymentExecutionSagas.invoiceId,
					});
				if (updated?.paymentId) {
					const [payClinic] = await tx
						.select({ timezone: schema.clinics.timezone })
						.from(schema.payments)
						.innerJoin(
							schema.clinics,
							and(
								eq(schema.clinics.id, schema.payments.clinicId),
								eq(schema.clinics.organizationId, organizationId),
							),
						)
						.where(
							and(
								eq(schema.payments.id, updated.paymentId),
								eq(schema.payments.organizationId, organizationId),
							),
						)
						.limit(1);
					if (payClinic?.timezone) return payClinic.timezone;
				}
				if (updated?.invoiceId) {
					const [invClinic] = await tx
						.select({ timezone: schema.clinics.timezone })
						.from(schema.patientInvoices)
						.innerJoin(
							schema.clinics,
							and(
								eq(schema.clinics.id, schema.patientInvoices.clinicId),
								eq(schema.clinics.organizationId, organizationId),
							),
						)
						.where(
							and(
								eq(schema.patientInvoices.id, updated.invoiceId),
								eq(schema.patientInvoices.organizationId, organizationId),
							),
						)
						.limit(1);
					if (invClinic?.timezone) return invClinic.timezone;
				}
				return await clinicTimeZone(organizationId, tx);
			});
	if (options.kktConfig?.timeZone) {
		await withTenantWriteCtx(organizationId, async (tx) => {
			await tx
				.update(schema.paymentExecutionSagas)
				.set({ state: "FISCAL_PRINTING", updatedAt: new Date() })
				.where(
					and(
						eq(schema.paymentExecutionSagas.id, sagaId),
						eq(schema.paymentExecutionSagas.organizationId, organizationId),
					),
				);
		});
	}
	const effectiveKktConfig: Partial<KktLanConfig> | undefined =
		options.kktConfig?.timeZone || !resolvedTimeZone
			? options.kktConfig
			: { ...options.kktConfig, timeZone: resolvedTimeZone };

	// MINE-27: Off-TX 24h FN shift safety guard (23h55m threshold) before sending receipt to KKT
	const statusChecker = options.checkDeviceStatusFn ?? checkKktDeviceStatus;
	const kktStatus = await statusChecker(effectiveKktConfig);
	const shiftNearOrPast24h =
		kktStatus.shiftExceeded24h === true ||
		(typeof kktStatus.shiftExpiresInMinutes === "number" &&
			kktStatus.shiftExpiresInMinutes <= 5);

	if (shiftNearOrPast24h) {
		let rotated = false;
		if (options.autoRotateExpiredShift === true && kktStatus.online && kktStatus.paperOk) {
			const closed = await closeKktShift(undefined, effectiveKktConfig);
			if (closed.success) {
				const opened = await openKktShift(undefined, effectiveKktConfig);
				rotated = opened.success;
			}
		}
		if (!rotated) {
			return withTenantWriteCtx(organizationId, async (tx) => {
				const [deferred] = await tx
					.update(schema.paymentExecutionSagas)
					.set({
						state: "FISCAL_DEFERRED",
						lastError:
							"FN_SHIFT_24H_EXPIRED: Смена ФН открыта >= 23ч55м — закройте Z-отчёт перед фискализацией чека.",
						updatedAt: new Date(),
					})
					.where(
						and(
							eq(schema.paymentExecutionSagas.id, sagaId),
							eq(schema.paymentExecutionSagas.organizationId, organizationId),
						),
					)
					.returning();
				if (!deferred) throw new Error("PaymentSagaNotFound");
				return mapSagaRowToDto(deferred);
			});
		}
	}

	const workerOutcome = await FiscalQueueRetryWorker.retrySingleReceipt(
		organizationId,
		fiscalQueueId,
		effectiveKktConfig,
	);

	const finalState: PaymentSagaState =
		workerOutcome.success && workerOutcome.status === "printed"
			? "COMPLETED"
			: "FISCAL_DEFERRED";

	return withTenantWriteCtx(organizationId, async (tx) => {
		const [updated] = await tx
			.update(schema.paymentExecutionSagas)
			.set({
				state: finalState,
				lastError:
					finalState === "COMPLETED"
						? null
						: workerOutcome.error ?? "ККТ офлайн — чек поставлен в автодопечатку",
				updatedAt: new Date(),
			})
			.where(
				and(
					eq(schema.paymentExecutionSagas.id, sagaId),
					eq(schema.paymentExecutionSagas.organizationId, organizationId),
				),
			)
			.returning();
		if (!updated) throw new Error("PaymentSagaNotFound");
		return mapSagaRowToDto(updated);
	});
}

export async function confirmPaymentSagaTerminal(
	organizationId: string,
	sagaId: string,
	input: ConfirmPaymentSagaTerminalInput,
	options: SagaExecutionOptions = {},
): Promise<PaymentExecutionSagaDto> {
	const stage1 = await withTenantWriteCtx(organizationId, async (tx) => {
		const [row] = await tx
			.select()
			.from(schema.paymentExecutionSagas)
			.where(
				and(
					eq(schema.paymentExecutionSagas.id, sagaId),
					eq(schema.paymentExecutionSagas.organizationId, organizationId),
				),
			)
			.orderBy(asc(schema.paymentExecutionSagas.id))
			.for("update")
			.limit(1);

		if (!row) throw new Error("PaymentSagaNotFound");
		if (
			row.state === "COMPLETED" ||
			row.state === "TERMINAL_DECLINED" ||
			row.state === "FISCAL_DEFERRED"
		) {
			return { alreadyDone: true as const, saga: mapSagaRowToDto(row) };
		}

		if (!input.approved) {
			const [declined] = await tx
				.update(schema.paymentExecutionSagas)
				.set({
					state: "TERMINAL_DECLINED",
					lastError: input.errorMessage || "Оплата отклонена терминалом/банком",
					updatedAt: new Date(),
				})
				.where(
					and(
						eq(schema.paymentExecutionSagas.id, sagaId),
						eq(schema.paymentExecutionSagas.organizationId, organizationId),
					),
				)
				.returning();
			return {
				alreadyDone: true as const,
				saga: mapSagaRowToDto(declined ?? row),
			};
		}

		const [approved] = await tx
			.update(schema.paymentExecutionSagas)
			.set({
				state: "TERMINAL_APPROVED",
				providerOrderId: input.providerOrderId ?? row.providerOrderId,
				qrcId: input.qrcId ?? row.qrcId,
				providerTrxId: input.providerTrxId ?? row.providerTrxId,
				rrn: input.rrn ?? row.rrn,
				authCode: input.authCode ?? row.authCode,
				cardMask: input.cardMask ?? row.cardMask,
				slipText: input.slipText ?? row.slipText,
				lastError: null,
				updatedAt: new Date(),
			})
			.where(
				and(
					eq(schema.paymentExecutionSagas.id, sagaId),
					eq(schema.paymentExecutionSagas.organizationId, organizationId),
				),
			)
			.returning();

		return {
			alreadyDone: false as const,
			saga: mapSagaRowToDto(approved ?? row),
		};
	});

	if (stage1.alreadyDone) {
		return stage1.saga;
	}

	const committed = await commitLedgerAndEnqueueFiscalInTx(organizationId, sagaId);
	return runFiscalStepOffTx(
		organizationId,
		sagaId,
		committed.fiscalQueueId,
		input.deferFiscalOnOffline !== false,
		options,
	);
}

export async function reconcilePaymentSaga(
	organizationId: string,
	sagaId: string,
	options: SagaExecutionOptions = {},
): Promise<PaymentExecutionSagaDto> {
	const current = await withTenantWriteCtx(organizationId, async (tx) => {
		const [row] = await tx
			.select()
			.from(schema.paymentExecutionSagas)
			.where(
				and(
					eq(schema.paymentExecutionSagas.id, sagaId),
					eq(schema.paymentExecutionSagas.organizationId, organizationId),
				),
			)
			.limit(1);
		if (!row) throw new Error("PaymentSagaNotFound");
		return mapSagaRowToDto(row);
	});

	if (current.state === "COMPLETED" || current.state === "TERMINAL_DECLINED") {
		return current;
	}

	if (
		current.state === "TERMINAL_PENDING" ||
		current.state === "INITIATED" ||
		current.state === "RECONCILING_CRASH" ||
		current.state === "NEEDS_MANUAL_RECONCILIATION"
	) {
		await withTenantWriteCtx(organizationId, async (tx) => {
			await tx
				.update(schema.paymentExecutionSagas)
				.set({ state: "RECONCILING_CRASH", updatedAt: new Date() })
				.where(
					and(
						eq(schema.paymentExecutionSagas.id, sagaId),
						eq(schema.paymentExecutionSagas.organizationId, organizationId),
					),
				);
		});

		if (options.terminalProbeFn) {
			const probe = await options.terminalProbeFn(current);
			if (probe.status === "approved") {
				return confirmPaymentSagaTerminal(
					organizationId,
					sagaId,
					{
						approved: true,
						...(probe.rrn ? { rrn: probe.rrn } : {}),
						...(probe.authCode ? { authCode: probe.authCode } : {}),
						...(probe.cardMask ? { cardMask: probe.cardMask } : {}),
						...(probe.slipText ? { slipText: probe.slipText } : {}),
						...(probe.providerTrxId
							? { providerTrxId: probe.providerTrxId }
							: {}),
					},
					options,
				);
			}
			if (probe.status === "declined") {
				return confirmPaymentSagaTerminal(
					organizationId,
					sagaId,
					{
						approved: false,
						errorMessage:
							probe.errorMessage || "Транзакция не подтверждена на терминале",
					},
					options,
				);
			}
		}

		return withTenantWriteCtx(organizationId, async (tx) => {
			const [manual] = await tx
				.update(schema.paymentExecutionSagas)
				.set({
					state: "NEEDS_MANUAL_RECONCILIATION",
					lastError:
						"Статус терминала после сбоя не подтверждён — проверьте слип на терминале.",
					updatedAt: new Date(),
				})
				.where(
					and(
						eq(schema.paymentExecutionSagas.id, sagaId),
						eq(schema.paymentExecutionSagas.organizationId, organizationId),
					),
				)
				.returning();
			return manual
				? mapSagaRowToDto(manual)
				: {
						...current,
						state: "NEEDS_MANUAL_RECONCILIATION",
						lastError:
							"Статус терминала после сбоя не подтверждён — проверьте слип на терминале.",
						updatedAt: new Date().toISOString(),
					};
		});
	}

	if (current.state === "TERMINAL_APPROVED") {
		const committed = await commitLedgerAndEnqueueFiscalInTx(
			organizationId,
			sagaId,
		);
		return runFiscalStepOffTx(
			organizationId,
			sagaId,
			committed.fiscalQueueId,
			true,
			options,
		);
	}

	// LEDGER_COMMITTED / FISCAL_PRINTING / FISCAL_DEFERRED
	if (!current.fiscalQueueId) {
		const committed = await commitLedgerAndEnqueueFiscalInTx(
			organizationId,
			sagaId,
		);
		return runFiscalStepOffTx(
			organizationId,
			sagaId,
			committed.fiscalQueueId,
			true,
			options,
		);
	}
	return runFiscalStepOffTx(
		organizationId,
		sagaId,
		current.fiscalQueueId,
		true,
		options,
	);
}
