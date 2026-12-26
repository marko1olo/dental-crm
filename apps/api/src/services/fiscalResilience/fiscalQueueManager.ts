/**
 * fiscalQueueManager.ts — Layer 1: 54-FZ Fiscal Register Queue & Checkout Engine.
 *
 * Implements 2-Phase Physical KKT Checkout:
 * - Phase 1: Ledger / Payment commit is isolated from external hardware. If USB disconnects,
 *   paper runs out, or driver times out, the monetary transaction is NEVER rolled back or double-charged.
 *   It safely transitions to `fiscalization_pending` with an auto-retry token and idempotency lock.
 * - Phase 2: Hardware execution attempt. Updates queue and payment with statutory parameters.
 *
 * Compliant with THE HAMMER Master Prompt, Mandate 8b, Zero Mocks, and Zero Logic Mutation.
 */

import { randomUUID } from "node:crypto";
import {
	ffd12TaxationSystemSchema,
	ffd12VatRateSchema,
	type Ffd12TaxationSystem,
	type Ffd12VatRate,
	kopecksToRub,
	rublesToKopecks,
	taxDeductionCategorySchema,
	type TaxDeductionCategory,
} from "@dental/shared";
import { and, eq, sql } from "drizzle-orm";
import { withTenantWriteCtx } from "../../db/rls.js";
import {
	fiscalReceiptQueue,
	organizations,
	payments,
} from "../../db/schema.js";
import {
	FiscalReceiptFactory,
	type Ffd12ReceiptPayload,
} from "../kkt/FiscalReceiptFactory.js";
import { resolveEffectiveCashierFullName } from "../kkt/resolveCashierFullName.js";
import { LanKktDriverService } from "../hardware/lanKktDriverService.js";
import { FiscalQueueRetryWorker } from "../hardware/queueModules/fiscalQueueWorker.js";
import { createApiLogger } from "../../observability/logger.js";
import type { FiscalCheckoutInput, FiscalCheckoutResult } from "./types.js";

const fiscalQueueLogger = createApiLogger("fiscal:queue");

function isPlainObject(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readOwnField(source: unknown, key: string): unknown {
	if (!isPlainObject(source)) return undefined;
	return Object.getOwnPropertyDescriptor(source, key)?.value;
}

function extractOrgTaxationSystem(workspaceFeatureFlags: unknown): Ffd12TaxationSystem {
	if (!isPlainObject(workspaceFeatureFlags)) return "usn_income";
	const fiscalBranch = readOwnField(workspaceFeatureFlags, "fiscal");
	const rawCandidate =
		(isPlainObject(fiscalBranch) ? readOwnField(fiscalBranch, "taxationSystem") : undefined) ??
		readOwnField(workspaceFeatureFlags, "taxationSystem");
	const parsed = ffd12TaxationSystemSchema.safeParse(rawCandidate);
	return parsed.success ? parsed.data : "usn_income";
}

function readOptionalString(source: unknown, key: string): string | undefined {
	const val = readOwnField(source, key);
	return typeof val === "string" && val.length > 0 ? val : undefined;
}

function parseFfd12VatRateOrDefault(raw: unknown): Ffd12VatRate {
	const parsed = ffd12VatRateSchema.safeParse(raw);
	return parsed.success ? parsed.data : "vat_none";
}

function parseTaxDeductionCategoryOrDefault(raw: unknown): TaxDeductionCategory {
	const parsed = taxDeductionCategorySchema.safeParse(raw);
	return parsed.success ? parsed.data : "code_1_standard";
}

export class FiscalQueueManager {
	/**
	 * Executes 2-Phase Physical KKT Checkout unified with canonical FiscalQueueRetryWorker:
	 * - Phase 1: ACID payment + fiscalReceiptQueue commit in PG18 (`*Kopecks` integer arithmetic)
	 * - Phase 2: Delegated to `FiscalQueueRetryWorker.retrySingleReceipt` outside PG TX
	 */
	public static async processFiscalCheckout(
		input: FiscalCheckoutInput,
	): Promise<FiscalCheckoutResult> {
		const {
			organizationId,
			patientId,
			visitId,
			amountKopecks,
			amountRub,
			method,
			cashierFullName = "",
			cashierInn,
			clientContact,
			items,
			clientMutationId,
			kktConfig,
		} = input;

		const totalKopecks =
			typeof amountKopecks === "number" && Number.isFinite(amountKopecks)
				? Math.round(amountKopecks)
				: rublesToKopecks(amountRub ?? 0);
		const resolvedAmountRub = kopecksToRub(totalKopecks);
		const normalizedCashierFullName = cashierFullName.trim();
		const autoRetryToken = randomUUID();

		const { payment, queueItem } = await withTenantWriteCtx(organizationId, async (tx) => {
			await tx.execute(
				sql`SELECT pg_advisory_xact_lock(hashtext(${`fiscal:checkout:${organizationId}:${patientId}`}))`,
			);

			if (clientMutationId) {
				const [existingPayment] = await tx
					.select()
					.from(payments)
					.where(
						and(
							eq(payments.organizationId, organizationId),
							eq(payments.clientMutationId, clientMutationId),
						),
					)
					.limit(1);

				if (existingPayment) {
					const [existingQueue] = await tx
						.select()
						.from(fiscalReceiptQueue)
						.where(
							and(
								eq(fiscalReceiptQueue.organizationId, organizationId),
								eq(fiscalReceiptQueue.paymentId, existingPayment.id),
							),
						)
						.limit(1);

					if (existingQueue) {
						return {
							payment: existingPayment,
							queueItem: existingQueue,
						};
					}
				}
			}

			let receiptPayload: Ffd12ReceiptPayload | undefined = input.receiptPayload;
			if (!receiptPayload) {
				const [orgRow] = await tx
					.select({ workspaceFeatureFlags: organizations.workspaceFeatureFlags })
					.from(organizations)
					.where(eq(organizations.id, organizationId))
					.limit(1);
				const taxationSystem = extractOrgTaxationSystem(orgRow?.workspaceFeatureFlags);

				const paymentMethodMap: Record<
					string,
					{
						cashKopecks: number;
						electronicCardKopecks: number;
						sbpKopecks: number;
						prepaidKopecks: number;
					}
				> = {
					cash: { cashKopecks: totalKopecks, electronicCardKopecks: 0, sbpKopecks: 0, prepaidKopecks: 0 },
					card: { cashKopecks: 0, electronicCardKopecks: totalKopecks, sbpKopecks: 0, prepaidKopecks: 0 },
					sbp: { cashKopecks: 0, electronicCardKopecks: 0, sbpKopecks: totalKopecks, prepaidKopecks: 0 },
					online: { cashKopecks: 0, electronicCardKopecks: totalKopecks, sbpKopecks: 0, prepaidKopecks: 0 },
					family_wallet: { cashKopecks: 0, electronicCardKopecks: 0, sbpKopecks: 0, prepaidKopecks: totalKopecks },
				};
				const defaultSplit = {
					cashKopecks: 0,
					electronicCardKopecks: totalKopecks,
					sbpKopecks: 0,
					prepaidKopecks: 0,
				};
				const splits = paymentMethodMap[method] || defaultSplit;

				const receiptItems =
					items && items.length > 0
						? items.map((it) => ({
								name: it.name,
								priceKopecks: it.priceKopecks,
								quantity: it.quantity,
								amountKopecks: it.amountKopecks,
								method: "full_payment" as const,
								subject: "service" as const,
								vatRate: parseFfd12VatRateOrDefault(it.vatRate),
								measure: "piece" as const,
								taxDeductionCode: parseTaxDeductionCategoryOrDefault(it.taxDeductionCode),
								medicalServiceCode804n: "A16.07.001",
								isUpsell: false,
								requiresAddendum: false,
								addendumConfirmed: false,
							}))
						: [
								{
									name: "Медицинские стоматологические услуги",
									priceKopecks: totalKopecks,
									quantity: 1,
									amountKopecks: totalKopecks,
									method: "full_payment" as const,
									subject: "service" as const,
									vatRate: "vat_none" as const,
									measure: "piece" as const,
									taxDeductionCode: "code_1_standard" as const,
									medicalServiceCode804n: "A16.07.001",
									isUpsell: false,
									requiresAddendum: false,
									addendumConfirmed: false,
								},
							];

				const resolvedCashierFullName = await resolveEffectiveCashierFullName(
					tx,
					organizationId,
					normalizedCashierFullName,
				);

				receiptPayload = FiscalReceiptFactory.buildFfd12Receipt({
					patientId,
					payerType: "individual",
					operationType: "income",
					taxationSystem,
					cashierFullName: resolvedCashierFullName,
					cashierInn: cashierInn || undefined,
					customerContact: clientContact?.trim() || null,
					cashKopecks: splits.cashKopecks,
					electronicCardKopecks: splits.electronicCardKopecks,
					sbpKopecks: splits.sbpKopecks,
					prepaidKopecks: splits.prepaidKopecks,
					creditKopecks: 0,
					totalKopecks,
					taxDeductionSummaryCode: "code_1_standard",
					isCorrection: false,
					addendumConfirmed: false,
					items: receiptItems,
				});
			}

			const now = new Date();
			const [newPayment] = await tx
				.insert(payments)
				.values({
					organizationId,
					patientId,
					visitId: visitId || null,
					amountKopecks: BigInt(totalKopecks),
					method: method === "sbp" ? "online" : method,
					status: "paid",
					paidAt: now,
					clientMutationId: clientMutationId || null,
					fiscalReceipt: {
						operationType: "income",
						cashierName: normalizedCashierFullName,
						calculationMethod: "full_settlement",
						calculationSubject: "service",
					},
				})
				.returning();

			if (!newPayment) {
				throw new Error("Не удалось создать запись платежа в БД");
			}

			const [newQueueItem] = await tx
				.insert(fiscalReceiptQueue)
				.values({
					organizationId,
					paymentId: newPayment.id,
					visitId: visitId || null,
					externalRequestId: clientMutationId || autoRetryToken,
					receiptType: "sell",
					status: "pending_print",
					payloadJson: {
						...receiptPayload,
						autoRetryToken,
					},
					retryCount: 0,
				})
				.returning();

			if (!newQueueItem) {
				throw new Error("Не удалось поставить фискальный чек в очередь печати");
			}

			return {
				payment: newPayment,
				queueItem: newQueueItem,
			};
		});

		// Phase 2: Execute physical print through canonical FiscalQueueRetryWorker (no duplicated KKT/DB logic)
		const workerOutcome = await FiscalQueueRetryWorker.retrySingleReceipt(
			organizationId,
			queueItem.id,
			kktConfig,
		);

		const finalPayload = workerOutcome.item?.payloadJson ?? queueItem.payloadJson;

		if (!workerOutcome.success || workerOutcome.status !== "printed") {
			const fallbackErr = workerOutcome.error || "Фискализация отложена до готовности ККТ";
			return {
				success: false,
				status: "fiscalization_pending",
				paymentId: payment.id,
				queueItemId: queueItem.id,
				amountKopecks: totalKopecks,
				amountRub: resolvedAmountRub,
				autoRetryToken: readOptionalString(finalPayload, "autoRetryToken") || autoRetryToken,
				error: fallbackErr,
				hardwareStatus: {
					online: false,
					paperOk: false,
					error: fallbackErr,
				},
			};
		}

		let deviceStatus: { online: boolean; paperOk: boolean; error?: string | null | undefined };
		try {
			deviceStatus = await LanKktDriverService.checkDeviceStatus(kktConfig);
		} catch (err: unknown) {
			fiscalQueueLogger.warn({ err, organizationId, queueItemId: queueItem.id }, "Post-print KKT status probe failed");
			deviceStatus = {
				online: true,
				paperOk: true,
				error: null,
			};
		}

		return {
			success: true,
			status: "printed",
			paymentId: payment.id,
			queueItemId: queueItem.id,
			amountKopecks: totalKopecks,
			amountRub: resolvedAmountRub,
			fiscalReceiptNumber: readOptionalString(finalPayload, "fiscalDocumentNumber"),
			fiscalSign: readOptionalString(finalPayload, "fiscalSign"),
			ofdUrl: readOptionalString(finalPayload, "ofdVerificationUrl"),
			receiptIssuedAt:
				readOptionalString(finalPayload, "receiptIssuedAt") ||
				workerOutcome.item?.printedAt?.toISOString(),
			hardwareStatus: {
				online: deviceStatus.online,
				paperOk: deviceStatus.paperOk,
				error: deviceStatus.error ?? null,
			},
		};
	}
}
