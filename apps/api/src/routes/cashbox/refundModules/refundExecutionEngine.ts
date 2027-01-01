/**
 * apps/api/src/routes/cashbox/refundModules/refundExecutionEngine.ts
 * Stage 2: Atomic ACID cashbox refund, deposit restoration, 54-FZ queue & invoice recalculation.
 */

import { and, asc, eq, inArray, isNotNull, lt, or, sql } from "drizzle-orm";
import { requireSafeKopecksNumber, toSafeKopecksNumber } from "../../../core/safeJson.js";
import {
	buildCanonicalRefundPaymentAmounts,
	classifyPaymentFlowRecord,
	isValidUuid,
	kopecksToNumericString,
	normalizePaymentMethod,
} from "@dental/shared";
import {
	advanceDepositTaggings,
	appointments,
	cashBoxes,
	cashBoxShifts,
	cashOperations,
	familyGroups,
	fiscalReceiptQueue,
	patientInvoices,
	patientRelationships,
	patients,
	paymentExecutionSagas,
	payments,
	treatmentItems,
	users,
	visits,
} from "../../../db/schema.js";
import { onTenantTxCommit, type TenantDb, withTenantWriteCtx } from "../../../db/rls.js";
import {
	recordAuditWithMetaInTx,
	serializeAuditMetaKopecks,
} from "../../../db/auditQuery.js";
import { ensureOrganizationCashBoxes } from "../../../db/seeds/seed_cash_and_reasons.js";
import {
	isNotVoidedOrCancelledInvoicePaymentSql,
	paymentAbsKopecksSql,
	paymentFlowSignSql,
} from "../../../db/paymentRefundSql.js";
import { isNotSandboxPaymentSql } from "../../../services/finance/trainingSandboxIsolation.js";
import { createApiLogger } from "../../../observability/logger.js";
import { buildAndPersistMixedRefundFiscalPayloadInTx } from "../../../services/fiscal/invoiceMixedFiscalBuilder.js";
import { enqueueVisitUnitMarginRecompute } from "../../../services/supplyEdo/unitEconomicsMaterializer.js";
import { onPaymentRefundedForTaxInTx } from "../../../services/medlegal/taxDeductionBatchService.js";
import { syncRefundToAttributionInTx } from "../../../services/revenue/attribution/revenueAttributionEngine.js";
import { resolveEffectiveCashierFullName } from "../../../services/kkt/resolveCashierFullName.js";
import {
	assertAccountingPeriodOpen,
	createPayrollClawbackAdjustmentForClosedPeriodRefund,
} from "../../../services/finance/accountingPeriodsService.js";
import {
	checkCashRefundReplay,
	lockAndValidateRefundTargets,
	resolveInvoiceTotalKopecks,
} from "./refundLookupAndValidation.js";
import { resolveFamilyBalanceKopecks } from "../../../services/familyWallet/familyWalletTypes.js";
import {
	extractAcquiringOrderIdFromClientMutationId,
	PENDING_REFUND_SAGA_STATES,
	resolveOriginalPaymentFiscalizationOwnerInTx,
} from "../../../services/acquiring/acquiringGatewayService.js";
import { acquireSberTxAdvisoryLock } from "../../sberbankRoutes/sberbankUtils.js";
import {
	reconcileInvoiceBalanceInDb,
	revertTreatmentItemsOnFullRefundTx,
} from "../../billingRoutes/invoiceBalanceReconciler.js";
import type { CashRefundTxResult, ExecuteCashRefundParams } from "./types.js";

const refundLogger = createApiLogger("refundExecutionEngine");

/** Pure BigInt decimal-to-milli parser (rounds half-up at 1e-3 without IEEE-754 float math). */
function parseDecimalToMilliBigInt(raw: string | number | null): bigint | null {
	if (raw === null || raw === undefined) return null;
	const text = typeof raw === "number" ? (Number.isFinite(raw) ? raw.toString() : "") : String(raw).trim();
	if (!text) return null;
	if (text.startsWith("-")) return 0n;
	const match = /^(\d+)(?:\.(\d+))?$/.exec(text);
	if (!match || !match[1]) return null;
	const whole = BigInt(match[1]);
	const fracRaw = match[2] ?? "";
	const fracPadded = fracRaw.padEnd(4, "0");
	let milli = whole * 1000n + BigInt(fracPadded.slice(0, 3));
	const roundDigit = Number(fracPadded[3] ?? "0");
	if (roundDigit >= 5) {
		milli += 1n;
	}
	return milli;
}

function resolveTreatmentItemNetKopecks(row: {
	priceKopecks: bigint | null;
	unitPriceKopecks: bigint | null;
	discountKopecks: bigint | null;
	quantity: string | number | null;
}): bigint {
	if (row.priceKopecks !== null && row.priceKopecks > 0n) {
		return row.priceKopecks;
	}
	if (row.unitPriceKopecks !== null && row.unitPriceKopecks > 0n) {
		const qtyMilli = parseDecimalToMilliBigInt(row.quantity);
		if (qtyMilli === null) {
			throw new RangeError(
				`Invalid treatment_item quantity during refund reconciliation: ${String(row.quantity)}`,
			);
		}
		if (qtyMilli <= 0n) {
			return 0n;
		}
		const gross = (row.unitPriceKopecks * qtyMilli + 500n) / 1000n;
		const disc =
			row.discountKopecks !== null && row.discountKopecks > 0n
				? row.discountKopecks
				: 0n;
		return gross > disc ? gross - disc : 0n;
	}
	return 0n;
}

function allocateAmountAcrossItemsBigInt(
	items: readonly { readonly id: string; readonly remainingKop: bigint }[],
	totalKop: bigint,
): Map<string, bigint> {
	const result = new Map<string, bigint>();
	if (totalKop <= 0n || items.length === 0) return result;
	const eligible = items.filter((item) => item.remainingKop > 0n);
	if (eligible.length === 0) return result;
	const totalRemaining = eligible.reduce((acc, item) => acc + item.remainingKop, 0n);
	if (totalRemaining <= 0n) return result;
	const cappedTotal = totalKop < totalRemaining ? totalKop : totalRemaining;
	if (cappedTotal === totalRemaining) {
		for (const item of eligible) result.set(item.id, item.remainingKop);
		return result;
	}
	const prelim = eligible.map((item, idx) => {
		const numerator = cappedTotal * item.remainingKop;
		const floor = numerator / totalRemaining;
		const rem = numerator % totalRemaining;
		return { id: item.id, cap: item.remainingKop, floor, rem, idx };
	});
	let allocated = 0n;
	for (const p of prelim) {
		const safe = p.floor < p.cap ? p.floor : p.cap;
		if (safe > 0n) result.set(p.id, safe);
		allocated += safe;
	}
	let leftover = cappedTotal - allocated;
	if (leftover > 0n) {
		const byRem = [...prelim].sort((a, b) =>
			a.rem === b.rem ? a.idx - b.idx : a.rem > b.rem ? -1 : 1,
		);
		for (const p of byRem) {
			if (leftover <= 0n) break;
			const cur = result.get(p.id) ?? 0n;
			if (cur < p.cap) {
				result.set(p.id, cur + 1n);
				leftover -= 1n;
			}
		}
	}
	return result;
}

function readRefundedItemAllocations(
	fiscalReceipt: unknown,
): Array<{ itemId: string; amountKopecks: bigint }> | null {
	if (typeof fiscalReceipt !== "object" || fiscalReceipt === null) return null;
	const raw = Reflect.get(fiscalReceipt, "refundedItemAllocations");
	if (!Array.isArray(raw) || raw.length === 0) return null;
	const parsed: Array<{ itemId: string; amountKopecks: bigint }> = [];
	for (const entry of raw) {
		if (typeof entry !== "object" || entry === null) return null;
		const itemId = Reflect.get(entry, "itemId");
		const amtRaw = Reflect.get(entry, "amountKopecks");
		if (typeof itemId !== "string" || !itemId) return null;
		let amtKop = -1n;
		if (typeof amtRaw === "string" && /^\d+$/.test(amtRaw)) amtKop = BigInt(amtRaw);
		else if (typeof amtRaw === "number" && Number.isSafeInteger(amtRaw) && amtRaw >= 0) amtKop = BigInt(amtRaw);
		else if (typeof amtRaw === "bigint" && amtRaw >= 0n) amtKop = amtRaw;
		if (amtKop < 0n) return null;
		parsed.push({ itemId, amountKopecks: amtKop });
	}
	return parsed;
}

function resolveRefundMethodForPayment(params: {
	readonly isFamilyWalletRefund: boolean;
	readonly isDepositRefund: boolean;
	readonly explicitMethod: string | undefined;
	readonly paymentMethod: string | null | undefined;
	readonly targetBoxType: string;
	readonly targetBoxIsCashless: boolean;
}): { readonly method: string; readonly isCashlessOfd: boolean } {
	if (params.isFamilyWalletRefund) {
		return { method: "family_wallet", isCashlessOfd: false };
	}
	if (params.isDepositRefund) {
		return { method: "other", isCashlessOfd: false };
	}
	if (params.explicitMethod === "sbp") {
		return { method: "online", isCashlessOfd: true };
	}
	if (params.explicitMethod === "bank_transfer") {
		return { method: "bank_transfer", isCashlessOfd: true };
	}
	if (params.explicitMethod === "card") {
		return { method: "card", isCashlessOfd: true };
	}
	if (params.explicitMethod === "cash") {
		return { method: "cash", isCashlessOfd: false };
	}
	if (params.paymentMethod === "online" || params.paymentMethod === "sbp") {
		return { method: "online", isCashlessOfd: true };
	}
	if (params.paymentMethod === "bank_transfer") {
		return { method: "bank_transfer", isCashlessOfd: true };
	}
	if (params.paymentMethod === "card") {
		return { method: "card", isCashlessOfd: true };
	}
	if (params.paymentMethod === "cash") {
		return { method: "cash", isCashlessOfd: false };
	}
	if (params.paymentMethod) {
		return {
			method: params.paymentMethod,
			isCashlessOfd: params.targetBoxIsCashless,
		};
	}
	if (params.targetBoxType === "sbp") {
		return { method: "online", isCashlessOfd: true };
	}
	if (params.targetBoxIsCashless) {
		return { method: "card", isCashlessOfd: true };
	}
	return { method: "cash", isCashlessOfd: false };
}

function readRefundedItemIds(fiscalReceipt: unknown): string[] {
	if (typeof fiscalReceipt !== "object" || fiscalReceipt === null) return [];
	const raw = Reflect.get(fiscalReceipt, "refundedItemIds");
	if (!Array.isArray(raw)) return [];
	return raw.filter((id): id is string => typeof id === "string" && id.length > 0);
}

export async function executeCashRefundTransaction(
	orgId: string,
	params: ExecuteCashRefundParams,
	externalTx?: TenantDb,
): Promise<CashRefundTxResult> {
	const {
		cashBoxId,
		refundKop,
		amountRub,
		method,
		reasonText,
		operatorId,
		invoiceId,
		paymentId,
		patientId,
		refundedItemIds,
		cashierFullName,
		refundDate,
		effectiveMutationId,
	} = params;

	const runRefund = async (tx: TenantDb): Promise<CashRefundTxResult> => {
		await tx.execute(
			sql`SELECT pg_advisory_xact_lock(hashtext(${orgId} || ':cashbox_refund:' || ${effectiveMutationId}))`,
		);

		const replayResult = await checkCashRefundReplay(
			tx,
			orgId,
			effectiveMutationId,
			cashBoxId,
		);
		if (replayResult) {
			return replayResult;
		}

		const parsedRefundDate = refundDate ? new Date(refundDate) : null;
		const effectiveRefundDate =
			parsedRefundDate && !Number.isNaN(parsedRefundDate.getTime())
				? parsedRefundDate
				: new Date();
		await assertAccountingPeriodOpen(tx, orgId, refundDate ?? effectiveRefundDate);

		// Acquire acquiring/SBP advisory locks BEFORE locking `payments` rows to match
		// `acquiringGatewayService` / `sbpRefundRouteHandler` lock ordering (prevents 40P01 ABBA deadlocks).
		const preLockOrderKeys = new Set<string>();
		const preLockTargets = paymentId && isValidUuid(paymentId)
			? await tx
					.select({
						id: payments.id,
						clientMutationId: payments.clientMutationId,
					})
					.from(payments)
					.where(and(eq(payments.organizationId, orgId), eq(payments.id, paymentId)))
					.limit(1)
			: invoiceId && isValidUuid(invoiceId)
				? await tx
						.select({
							id: payments.id,
							clientMutationId: payments.clientMutationId,
						})
						.from(payments)
						.where(
							and(
								eq(payments.organizationId, orgId),
								sql`coalesce(${payments.invoiceId}, ${payments.documentId}) = ${invoiceId}`,
								sql`${payments.amountKopecks} > 0`,
							),
						)
						.limit(200)
				: [];
		for (const row of preLockTargets) {
			const parsedOrder = extractAcquiringOrderIdFromClientMutationId(row.clientMutationId);
			if (parsedOrder) {
				preLockOrderKeys.add(parsedOrder.compositeOrderId);
				preLockOrderKeys.add(parsedOrder.rawOrderId);
			}
		}
		for (const lockKey of Array.from(preLockOrderKeys).sort()) {
			await acquireSberTxAdvisoryLock(tx, orgId, lockKey);
		}

		const validation = await lockAndValidateRefundTargets(
			tx,
			orgId,
			refundKop,
			paymentId,
			invoiceId,
		);
		if (!validation.ok) {
			return validation.failure;
		}
		const { linkedPayment, inferredPayment, inferredAllocations, linkedInvoice } = validation.targets;
		const effectivePayment = linkedPayment ?? inferredPayment;
		const attributedPayment = linkedPayment ?? inferredPayment;
		const refundKopBig = BigInt(refundKop);
		const refundAllocations: Array<{
			readonly payment: typeof payments.$inferSelect | undefined;
			readonly amountKopecks: bigint;
		}> = linkedPayment
			? [{ payment: linkedPayment, amountKopecks: refundKopBig }]
			: inferredAllocations.length > 0
				? inferredAllocations.map((a) => ({ payment: a.payment, amountKopecks: a.amountKopecks }))
				: [{ payment: undefined, amountKopecks: refundKopBig }];
		const attributedPaymentIds = refundAllocations
			.map((a) => a.payment?.id)
			.filter((id): id is string => typeof id === "string" && id.length > 0);

		// Cross-path guard: acquire any missed acquiring/SBP locks (e.g., if invoice payments differed)
		// and block manual cashbox refund while an acquiring/SBP refund saga is pending or awaiting reconciliation.
		const allocOrderIds = new Set<string>();
		for (const alloc of refundAllocations) {
			const parsedOrder = extractAcquiringOrderIdFromClientMutationId(alloc.payment?.clientMutationId);
			if (parsedOrder) {
				allocOrderIds.add(parsedOrder.compositeOrderId);
				allocOrderIds.add(parsedOrder.rawOrderId);
				if (!preLockOrderKeys.has(parsedOrder.compositeOrderId)) {
					await acquireSberTxAdvisoryLock(tx, orgId, parsedOrder.compositeOrderId);
				}
				if (
					parsedOrder.rawOrderId !== parsedOrder.compositeOrderId &&
					!preLockOrderKeys.has(parsedOrder.rawOrderId)
				) {
					await acquireSberTxAdvisoryLock(tx, orgId, parsedOrder.rawOrderId);
				}
			}
		}
		if (attributedPaymentIds.length > 0 || allocOrderIds.size > 0) {
			const sagaTargetConds = [];
			if (attributedPaymentIds.length > 0) {
				sagaTargetConds.push(inArray(paymentExecutionSagas.paymentId, attributedPaymentIds));
			}
			if (allocOrderIds.size > 0) {
				sagaTargetConds.push(inArray(paymentExecutionSagas.providerOrderId, Array.from(allocOrderIds)));
			}
			const pendingRefundSagas = await tx
				.select({
					id: paymentExecutionSagas.id,
					state: paymentExecutionSagas.state,
					providerOrderId: paymentExecutionSagas.providerOrderId,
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
				.limit(1);
			if (pendingRefundSagas.length > 0) {
				const pending = pendingRefundSagas[0];
				return {
					kind: "refund_in_progress",
					reason:
						pending?.state === "NEEDS_MANUAL_RECONCILIATION"
							? "По этому платежу возврат в банке требует ручной сверки. Повторный ручной возврат заблокирован во избежание двойного списания."
							: "По этому платежу уже выполняется возврат в банке. Дождитесь завершения операции.",
				};
			}
		}

		await ensureOrganizationCashBoxes(tx, orgId);

		const isPaymentDepositLike = (
			p: typeof payments.$inferSelect | undefined,
		): boolean => {
			if (!p) return false;
			if (p.method === "family_wallet" || String(p.method ?? "") === "deposit") {
				return true;
			}
			return (
				p.method === "other" &&
				typeof p.fiscalReceipt === "object" &&
				p.fiscalReceipt !== null &&
				Reflect.get(p.fiscalReceipt, "isPersonalAdvanceOffset") === true
			);
		};
		const isPaymentFamilyWallet = (
			p: typeof payments.$inferSelect | undefined,
		): boolean => Boolean(p && p.method === "family_wallet");

		if (!method && refundAllocations.length > 1) {
			const hasDepositAlloc = refundAllocations.some((a) => isPaymentDepositLike(a.payment));
			const hasCashLikeAlloc = refundAllocations.some((a) => !isPaymentDepositLike(a.payment));
			if (hasDepositAlloc && hasCashLikeAlloc) {
				return {
					kind: "mixed_refund_requires_split",
					message:
						"Счёт оплачен сплитом (депозит/семейный кошелёк + деньги). Оформите возврат депозита и денежный возврат отдельными операциями.",
				};
			}
		}

		const isDepositRefund =
			method === "advance_deposit" ||
			(!method && isPaymentDepositLike(effectivePayment));

		const methodHint =
			method ?? (typeof effectivePayment?.method === "string" ? effectivePayment.method : undefined);
		const isNonCashRefundMethod =
			!isDepositRefund &&
			(methodHint === "card" ||
				methodHint === "sbp" ||
				methodHint === "online" ||
				methodHint === "bank_transfer");

		let targetBox: typeof cashBoxes.$inferSelect | undefined;
		if (cashBoxId) {
			const [box] = await tx
				.select()
				.from(cashBoxes)
				.where(and(eq(cashBoxes.id, cashBoxId), eq(cashBoxes.organizationId, orgId)))
				.orderBy(asc(cashBoxes.id))
				.for("update")
				.limit(1);
			if (
				box &&
				isNonCashRefundMethod &&
				(box.type === "main" || (!box.isCashless && box.type !== "cashless" && box.type !== "sbp" && box.type !== "account"))
			) {
				return {
					kind: "invalid_cashbox_for_method",
					method: methodHint || "card",
				};
			}
			// Зеркальная проверка к ветке выше: наличный возврат обязан списываться
			// только с наличного ящика. Без неё cash-возврат с явным cashBoxId
			// проходил по cashless-ящику и уводил его баланс в минус (R10 R-1).
			if (
				box &&
				!isDepositRefund &&
				methodHint === "cash" &&
				(box.isCashless || box.type === "cashless" || box.type === "sbp" || box.type === "account")
			) {
				return {
					kind: "invalid_cashbox_for_method",
					method: methodHint,
				};
			}
			targetBox = box;
		} else {
			const preferredBoxTypes: string[] = isDepositRefund
				? ["main", "cashless", "account"]
				: methodHint === "bank_transfer"
					? ["account", "cashless"]
					: methodHint === "sbp" || methodHint === "online"
						? ["sbp", "cashless", "account"]
						: methodHint === "card"
							? ["cashless", "account"]
							: ["main"];

			for (const boxType of preferredBoxTypes) {
				const [box] = await tx
					.select()
					.from(cashBoxes)
					.where(and(eq(cashBoxes.organizationId, orgId), eq(cashBoxes.type, boxType)))
					.orderBy(asc(cashBoxes.id))
					.for("update")
					.limit(1);
				if (box) {
					targetBox = box;
					break;
				}
			}

			if (!targetBox && !isDepositRefund && (methodHint === "card" || methodHint === "sbp" || methodHint === "online" || methodHint === "bank_transfer")) {
				const [cashlessFallback] = await tx
					.select()
					.from(cashBoxes)
					.where(and(eq(cashBoxes.organizationId, orgId), eq(cashBoxes.isCashless, true)))
					.orderBy(asc(cashBoxes.id))
					.for("update")
					.limit(1);
				targetBox = cashlessFallback;
			}
		}

		if (!targetBox) {
			return { kind: "box_not_found" };
		}

		const rawBalanceBeforeKop = BigInt(targetBox.balanceKopecks ?? 0n);
		const balanceBeforeKop = rawBalanceBeforeKop < 0n ? 0n : rawBalanceBeforeKop;
		const isOffRegisterCashless =
			!isDepositRefund && isNonCashRefundMethod && balanceBeforeKop < refundKopBig;

		if (!isDepositRefund && !isNonCashRefundMethod && balanceBeforeKop < refundKopBig) {
			return {
				kind: "insufficient_funds",
				balanceBeforeKop: requireSafeKopecksNumber(balanceBeforeKop, "balanceBeforeKop"),
				requestedKop: refundKop,
			};
		}

		// Предварительно проверяем пациента и семейный кошелёк ДО любых изменений кассы/смен/проводок,
		// чтобы при отсутствующей семейной группе вернуть 409 без записи в личный аванс пациента.
		const hasFamilyWalletAlloc = refundAllocations.some((a) => isPaymentFamilyWallet(a.payment));
		const isFamilyWalletRefund =
			isDepositRefund && (isPaymentFamilyWallet(effectivePayment) || hasFamilyWalletAlloc);
		let effectivePatientId = patientId || effectivePayment?.patientId || linkedInvoice?.patientId || null;
		let patientName = "Розничный покупатель";
		let lockedFamilyGroup: { id: string; balanceKopecks: bigint; balance: string } | null = null;

		if (effectivePatientId) {
			const [pat] = await tx
				.select({ id: patients.id, fullName: patients.fullName, familyGroupId: patients.familyGroupId })
				.from(patients)
				.where(and(eq(patients.id, effectivePatientId), eq(patients.organizationId, orgId)))
				.limit(1);
			if (pat?.fullName) {
				patientName = pat.fullName;
			}

			if (isFamilyWalletRefund) {
				let targetFamilyGroupId = pat?.familyGroupId || null;
				if (!targetFamilyGroupId && effectivePayment?.documentId && isValidUuid(effectivePayment.documentId)) {
					const [docFg] = await tx
						.select({ id: familyGroups.id })
						.from(familyGroups)
						.where(
							and(
								eq(familyGroups.id, effectivePayment.documentId),
								eq(familyGroups.organizationId, orgId),
							),
						)
						.orderBy(asc(familyGroups.id))
						.for("update")
						.limit(1);
					if (docFg) targetFamilyGroupId = docFg.id;
				}
				if (!targetFamilyGroupId) {
					const [headFg] = await tx
						.select({ id: familyGroups.id })
						.from(familyGroups)
						.where(
							and(
								or(
									eq(familyGroups.headPatientId, effectivePatientId),
									eq(familyGroups.primaryPatientId, effectivePatientId),
								),
								eq(familyGroups.organizationId, orgId),
							),
						)
						.orderBy(asc(familyGroups.id))
						.for("update")
						.limit(1);
					if (headFg) targetFamilyGroupId = headFg.id;
				}
				if (!targetFamilyGroupId) {
					const relRows = await tx
						.select({
							patientId: patientRelationships.patientId,
							relatedPatientId: patientRelationships.relatedPatientId,
						})
						.from(patientRelationships)
						.where(
							and(
								eq(patientRelationships.organizationId, orgId),
								eq(patientRelationships.canSpendFamilyWallet, true),
								or(
									eq(patientRelationships.patientId, effectivePatientId),
									eq(patientRelationships.relatedPatientId, effectivePatientId),
								),
							),
						);
					const otherIds = Array.from(
						new Set(
							relRows
								.map((r) =>
									r.patientId === effectivePatientId ? r.relatedPatientId : r.patientId,
								)
								.filter((id): id is string => Boolean(id)),
						),
					);
					if (otherIds.length > 0) {
						const [relFg] = await tx
							.select({ id: familyGroups.id })
							.from(familyGroups)
							.where(
								and(
									eq(familyGroups.organizationId, orgId),
									or(
										inArray(familyGroups.headPatientId, otherIds),
										inArray(familyGroups.primaryPatientId, otherIds),
									),
								),
							)
							.orderBy(asc(familyGroups.id))
							.for("update")
							.limit(1);
						if (relFg) {
							targetFamilyGroupId = relFg.id;
						} else {
							const [relPat] = await tx
								.select({ familyGroupId: patients.familyGroupId })
								.from(patients)
								.where(
									and(
										eq(patients.organizationId, orgId),
										inArray(patients.id, otherIds),
										isNotNull(patients.familyGroupId),
									),
								)
								.orderBy(asc(patients.id))
								.limit(1);
							targetFamilyGroupId = relPat?.familyGroupId ?? null;
						}
					}
				}

				if (targetFamilyGroupId) {
					const [fgRow] = await tx
						.select({
							id: familyGroups.id,
							balanceKopecks: familyGroups.balanceKopecks,
							balance: familyGroups.balance,
						})
						.from(familyGroups)
						.where(
							and(
								eq(familyGroups.id, targetFamilyGroupId),
								eq(familyGroups.organizationId, orgId),
							),
						)
						.orderBy(asc(familyGroups.id))
						.for("update")
						.limit(1);
					lockedFamilyGroup = fgRow ?? null;
				}
			}
		}

		if (isFamilyWalletRefund && !lockedFamilyGroup) {
			return {
				kind: "family_group_not_found",
				patientId: effectivePatientId ?? undefined,
			};
		}

		const [activeShift] = await tx
			.select()
			.from(cashBoxShifts)
			.where(
				and(
					eq(cashBoxShifts.organizationId, orgId),
					eq(cashBoxShifts.cashBoxId, targetBox.id),
					eq(cashBoxShifts.status, "open"),
				),
			)
			.orderBy(asc(cashBoxShifts.id))
			.for("update")
			.limit(1);

		const isBackdatedBeforeActiveShift = Boolean(
			refundDate &&
				activeShift?.openedAt &&
				effectiveRefundDate.getTime() < new Date(activeShift.openedAt).getTime(),
		);
		const shiftForOperation = isBackdatedBeforeActiveShift ? null : activeShift ?? null;

		let updatedBox = targetBox;
		let balanceAfterKop = balanceBeforeKop;

		if (isOffRegisterCashless) {
			refundLogger.warn(
				{
					organizationId: orgId,
					cashBoxId: targetBox.id,
					cashBoxType: targetBox.type,
					balanceBeforeKopecks: balanceBeforeKop.toString(),
					refundKopecks: refundKopBig.toString(),
					effectiveMutationId,
				},
				"Non-cash refund exceeds local cashless register balance; recording as off-register cashless operation without violating non-negative constraint",
			);
		} else if (!isDepositRefund) {
			balanceAfterKop = balanceBeforeKop - refundKopBig;

			const [savedBox] = await tx
				.update(cashBoxes)
				.set({
					balanceKopecks: balanceAfterKop,
					updatedAt: new Date(),
				})
				.where(and(eq(cashBoxes.id, targetBox.id), eq(cashBoxes.organizationId, orgId)))
				.returning();
			if (savedBox) updatedBox = savedBox;

			if (shiftForOperation) {
				const prevExpenseKop = BigInt(shiftForOperation.expenseTotalKopecks ?? 0n);
				const nextExpenseKop = prevExpenseKop + refundKopBig;
				await tx
					.update(cashBoxShifts)
					.set({
						expenseTotalKopecks: nextExpenseKop,
						updatedAt: new Date(),
					})
					.where(
						and(
							eq(cashBoxShifts.id, shiftForOperation.id),
							eq(cashBoxShifts.organizationId, orgId),
						),
					);
			}
		}

		// 54-ФЗ тег 1021: реальный сотрудник-кассир (никогда не ФИО пациента/плательщика и не фантом)
		let resolvedCashierName = cashierFullName?.trim() || "";
		if (!resolvedCashierName && operatorId) {
			const [opUser] = await tx
				.select({ fullName: users.fullName })
				.from(users)
				.where(and(eq(users.id, operatorId), eq(users.organizationId, orgId)))
				.limit(1);
			if (opUser?.fullName?.trim()) {
				resolvedCashierName = opUser.fullName.trim();
			}
		}
		if (!resolvedCashierName) {
			resolvedCashierName = await resolveEffectiveCashierFullName(tx, orgId, "");
		}

		// Все возвраты пациентам отражаются типом "expense" с флагом isDepositRefund в metadata
		// ("withdrawal" зарезервирован исключительно под инкассацию).
		const [operation] = await tx
			.insert(cashOperations)
			.values({
				organizationId: orgId,
				cashBoxId: targetBox.id,
				shiftId: shiftForOperation?.id ?? null,
				operationType: "expense",
				amountKopecks: refundKopBig,
				balanceBeforeKopecks: balanceBeforeKop,
				balanceAfterKopecks: balanceAfterKop,
				reasonText:
					reasonText ||
					(isDepositRefund
						? "Возврат средств на депозит пациента (без выдачи наличных)"
						: "Возврат денежных средств покупателю"),
				operatorId: operatorId ?? null,
				operatorName: resolvedCashierName || null,
				createdAt: effectiveRefundDate,
				metadata: {
					idempotencyKey: effectiveMutationId,
					isRefund: true,
					isDepositRefund,
					...(isOffRegisterCashless
						? {
								isOffRegisterCashless: true,
								pendingBankDebitKopecks: refundKopBig.toString(),
							}
						: {}),
					...(method ? { refundMethod: method } : {}),
					...(attributedPayment ? { originalPaymentId: attributedPayment.id } : {}),
					...(attributedPaymentIds.length > 1
						? { originalPaymentIds: attributedPaymentIds }
						: {}),
				},
			})
			.returning();

		if (effectivePatientId) {
			if (isDepositRefund) {
				if (isFamilyWalletRefund && lockedFamilyGroup) {
					const currentKopBig = resolveFamilyBalanceKopecks(lockedFamilyGroup);
					const newBalanceKopBig = currentKopBig + refundKopBig;
					const newBalanceRubStr = kopecksToNumericString(newBalanceKopBig);

					await tx
						.update(familyGroups)
						.set({
							balanceKopecks: newBalanceKopBig,
							balance: newBalanceRubStr,
							updatedAt: new Date(),
						})
						.where(and(eq(familyGroups.id, lockedFamilyGroup.id), eq(familyGroups.organizationId, orgId)));
				} else {
					await tx.insert(advanceDepositTaggings).values({
						organizationId: orgId,
						patientId: effectivePatientId,
						patientName,
						depositAmountKopecks: refundKopBig,
						taggedTargetType: "deposit_refund",
						taggedTargetName: `Возврат средств на авансовый депозит (${linkedInvoice?.id || effectivePayment?.id || "б/н"})`,
						allocationStatus: "unallocated",
					});
				}
			}
		} else {
			// Serialize lookup/create of the systemic retail placeholder card per org until DDL 0365+ adds a partial unique index.
			await tx.execute(
				sql`SELECT pg_advisory_xact_lock(hashtextextended(${orgId} || ':retail_placeholder_patient', 0))`,
			);
			const [existingRetail] = await tx
				.select({ id: patients.id, fullName: patients.fullName })
				.from(patients)
				.where(and(eq(patients.organizationId, orgId), eq(patients.fullName, "Розничный покупатель")))
				.orderBy(asc(patients.id))
				.limit(1);
			if (existingRetail) {
				effectivePatientId = existingRetail.id;
			} else {
				const [createdRetail] = await tx
					.insert(patients)
					.values({
						organizationId: orgId,
						fullName: "Розничный покупатель",
						notes: "Системная запись для возвратов и розничных продаж (54-ФЗ)",
					})
					.returning({ id: patients.id });
				effectivePatientId = createdRetail?.id ?? null;
			}
		}

		// До подтверждения от ККТ номер ФД строго null
		const refundReceiptNumber = null;

		let refundPaymentId: string | undefined;
		let fiscalizedRefundPaymentId: string | undefined;
		let firstFiscalizedOriginalPayment: typeof payments.$inferSelect | undefined;
		const fiscalizedOriginalPaymentIds: string[] = [];
		let queuedReceiptId: string | undefined;
		let isFullPaymentRefund = false;
		const createdRefundAllocations: Array<{
			readonly originalPayment: typeof payments.$inferSelect | undefined;
			readonly refundPaymentId: string;
			readonly amountKopecks: number;
			readonly isFullPaymentRefund: boolean;
			readonly refundMethod: string;
		}> = [];
		const aggregatedFfdItems: Array<Record<string, unknown>> = [];
		let primaryFfdPayload: Awaited<
			ReturnType<typeof buildAndPersistMixedRefundFiscalPayloadInTx>
		>["ffdPayload"] | undefined;
		let totalFiscalizedRefundKop = 0;
		let combinedCashKop = 0;
		let combinedCardKop = 0;
		let combinedSbpKop = 0;
		let combinedPrepaidKop = 0;
		let combinedCreditKop = 0;

		if (effectivePatientId) {
			// Precompute exact per-item refund allocations in BigInt so mixed partial refunds
			// never falsely revert an under-refunded item (replaces subset-sum `coveredAgg`).
			const itemPoolForAlloc: Array<{ id: string; remainingKop: bigint }> = [];
			if (refundedItemIds && refundedItemIds.length > 0) {
				const selectedItemScopeConds = [
					eq(treatmentItems.organizationId, orgId),
					inArray(treatmentItems.id, [...refundedItemIds]),
					eq(treatmentItems.status, "completed"),
				];
				if (effectivePatientId) {
					selectedItemScopeConds.push(eq(treatmentItems.patientId, effectivePatientId));
				}
				if (linkedInvoice) {
					const scopeVisitId = linkedPayment?.visitId ?? linkedInvoice.visitId;
					const invScope = scopeVisitId
						? or(
								eq(treatmentItems.invoiceId, linkedInvoice.id),
								eq(treatmentItems.visitId, scopeVisitId),
							)
						: eq(treatmentItems.invoiceId, linkedInvoice.id);
					if (invScope) selectedItemScopeConds.push(invScope);
				} else if (linkedPayment?.visitId) {
					selectedItemScopeConds.push(eq(treatmentItems.visitId, linkedPayment.visitId));
				}
				const selectedItemRows = await tx
					.select({
						id: treatmentItems.id,
						priceKopecks: treatmentItems.priceKopecks,
						unitPriceKopecks: treatmentItems.unitPriceKopecks,
						discountKopecks: treatmentItems.discountKopecks,
						quantity: treatmentItems.quantity,
					})
					.from(treatmentItems)
					.where(and(...selectedItemScopeConds))
					.orderBy(asc(treatmentItems.id));
				if (selectedItemRows.length > 0) {
					const priorScopeCond = linkedInvoice
						? sql`coalesce(${payments.invoiceId}, ${payments.documentId}) = ${linkedInvoice.id}`
						: linkedPayment?.visitId
							? eq(payments.visitId, linkedPayment.visitId)
							: attributedPaymentIds.length > 0
								? inArray(payments.parentPaymentId, attributedPaymentIds)
								: null;
					const priorRefundRows = priorScopeCond
						? await tx
								.select({
									amountKopecks: payments.amountKopecks,
									fiscalReceipt: payments.fiscalReceipt,
								})
								.from(payments)
								.where(
									and(
										eq(payments.organizationId, orgId),
										lt(payments.amountKopecks, 0n),
										priorScopeCond,
									),
								)
								.orderBy(asc(payments.createdAt), asc(payments.id))
								.limit(500)
						: [];
					const netByItem = new Map<string, bigint>();
					for (const ci of selectedItemRows) {
						netByItem.set(ci.id, resolveTreatmentItemNetKopecks(ci));
					}
					const coveredByItem = new Map<string, bigint>();
					for (const pr of priorRefundRows) {
						const absKop = pr.amountKopecks < 0n ? -pr.amountKopecks : pr.amountKopecks;
						const explicitAllocs = readRefundedItemAllocations(pr.fiscalReceipt);
						if (explicitAllocs) {
							for (const ea of explicitAllocs) {
								if (netByItem.has(ea.itemId)) {
									coveredByItem.set(
										ea.itemId,
										(coveredByItem.get(ea.itemId) ?? 0n) + ea.amountKopecks,
									);
								}
							}
							continue;
						}
						const refIds = readRefundedItemIds(pr.fiscalReceipt);
						if (refIds.length === 1 && refIds[0] && netByItem.has(refIds[0])) {
							coveredByItem.set(
								refIds[0],
								(coveredByItem.get(refIds[0]) ?? 0n) + absKop,
							);
						} else if (refIds.length > 1) {
							const groupItems = refIds
								.filter((id) => netByItem.has(id))
								.map((id) => {
									const net = netByItem.get(id) ?? 0n;
									const cov = coveredByItem.get(id) ?? 0n;
									return { id, remainingKop: net > cov ? net - cov : 0n };
								});
							const dist = allocateAmountAcrossItemsBigInt(groupItems, absKop);
							for (const [id, amt] of dist.entries()) {
								coveredByItem.set(id, (coveredByItem.get(id) ?? 0n) + amt);
							}
						}
					}
					for (const ci of selectedItemRows) {
						const net = netByItem.get(ci.id) ?? 0n;
						const cov = coveredByItem.get(ci.id) ?? 0n;
						itemPoolForAlloc.push({ id: ci.id, remainingKop: net > cov ? net - cov : 0n });
					}
				}
			}

			for (let allocIdx = 0; allocIdx < refundAllocations.length; allocIdx += 1) {
				const alloc = refundAllocations[allocIdx];
				if (!alloc || alloc.amountKopecks <= 0n) continue;
				const allocKopNum = toSafeKopecksNumber(alloc.amountKopecks);
				const allocAmountRubStr = kopecksToNumericString(alloc.amountKopecks);
				const allocMutationId =
					allocIdx === 0 ? effectiveMutationId : `${effectiveMutationId}:fifo:${allocIdx}`;
				const allocTargetPayment = alloc.payment;
				const allocIsDeposit =
					method === "advance_deposit" || (!method && isPaymentDepositLike(allocTargetPayment));
				const allocIsFamilyWallet =
					allocIsDeposit &&
					(allocTargetPayment ? isPaymentFamilyWallet(allocTargetPayment) : isFamilyWalletRefund);
				const allocMethodInfo = resolveRefundMethodForPayment({
					isFamilyWalletRefund: allocIsFamilyWallet,
					isDepositRefund: allocIsDeposit,
					explicitMethod: method,
					paymentMethod: allocTargetPayment?.method ?? effectivePayment?.method,
					targetBoxType: targetBox.type,
					targetBoxIsCashless: targetBox.isCashless,
				});
				const canonicalRefundAmounts = buildCanonicalRefundPaymentAmounts(alloc.amountKopecks);

				// Preserve DMS guarantee letter id in fiscalReceipt so invoiceBalanceReconciler can release usage
				// even when `payments.documentId` points to `linkedInvoice.id`.
				const origGuaranteeLetterId = (() => {
					const srcPay = allocTargetPayment ?? effectivePayment;
					if (srcPay?.method !== "insurance") return null;
					const fromReceipt =
						typeof srcPay.fiscalReceipt === "object" && srcPay.fiscalReceipt !== null
							? Reflect.get(srcPay.fiscalReceipt, "guaranteeLetterId")
							: undefined;
					if (typeof fromReceipt === "string" && isValidUuid(fromReceipt) && fromReceipt !== linkedInvoice?.id) {
						return fromReceipt;
					}
					if (srcPay.documentId && isValidUuid(srcPay.documentId) && srcPay.documentId !== linkedInvoice?.id) {
						return srcPay.documentId;
					}
					return null;
				})();

				const currentItemAllocs =
					itemPoolForAlloc.length > 0
						? allocateAmountAcrossItemsBigInt(itemPoolForAlloc, alloc.amountKopecks)
						: new Map<string, bigint>();
				if (currentItemAllocs.size > 0) {
					for (const entry of itemPoolForAlloc) {
						const used = currentItemAllocs.get(entry.id) ?? 0n;
						if (used > 0n) {
							entry.remainingKop = entry.remainingKop > used ? entry.remainingKop - used : 0n;
						}
					}
				}
				const serializedItemAllocs =
					currentItemAllocs.size > 0
						? Array.from(currentItemAllocs.entries()).map(([itemId, amt]) => ({
								itemId,
								amountKopecks: amt.toString(),
							}))
						: [];

				const [insertedPayment] = await tx
					.insert(payments)
					.values({
						organizationId: orgId,
						patientId: effectivePatientId,
						visitId: allocTargetPayment?.visitId || effectivePayment?.visitId || linkedInvoice?.visitId || null,
						documentId:
							linkedInvoice?.id ||
							(allocTargetPayment?.documentId ?? effectivePayment?.documentId ?? null),
						parentPaymentId: allocTargetPayment?.id ?? null,
						invoiceId: linkedInvoice?.id ?? allocTargetPayment?.invoiceId ?? effectivePayment?.invoiceId ?? null,
						installmentContractId: allocTargetPayment?.installmentContractId ?? effectivePayment?.installmentContractId ?? null,
						clientMutationId: allocMutationId,
						amountKopecks: canonicalRefundAmounts.amountKopecks,
						method: normalizePaymentMethod(allocMethodInfo.method),
						status: canonicalRefundAmounts.status,
						paidAt: effectiveRefundDate,
						fiscalReceiptNumber: refundReceiptNumber,
						fiscalReceiptIssuedAt: null,
						fiscalReceipt: {
							operationType: "income_return",
							...(allocIsFamilyWallet ? { isFamilyWallet: true } : {}),
							...(allocIsDeposit && !allocIsFamilyWallet ? { isPersonalAdvanceRefund: true } : {}),
							...(origGuaranteeLetterId ? { guaranteeLetterId: origGuaranteeLetterId } : {}),
							...(refundedItemIds && refundedItemIds.length > 0 ? { refundedItemIds: [...refundedItemIds] } : {}),
							...(serializedItemAllocs.length > 0
								? { refundedItemAllocations: serializedItemAllocs }
								: {}),
						},
						payerFullName: allocTargetPayment?.payerFullName ?? effectivePayment?.payerFullName ?? null,
						note: (() => {
							const baseNote =
								reasonText ||
								(allocIsDeposit
									? `Возврат на депозит на сумму -${allocAmountRubStr} ₽`
									: `Возврат денежных средств на сумму -${allocAmountRubStr} ₽`);
							return allocTargetPayment ? `${baseNote} [ref:${allocTargetPayment.id}]` : baseNote;
						})(),
					})
					.returning({ id: payments.id });

				if (!insertedPayment) continue;
				if (!refundPaymentId) {
					refundPaymentId = insertedPayment.id;
				}

				// Internal deposit / family_wallet refunds restore patient credit without paying cash/card out of KKT drawer.
				// Online acquiring payments owned by acquirer_cloud_kkt MUST NOT enqueue a duplicate local KKT return receipt.
				let isAcquirerFiscalizedOriginal = false;
				if (!allocIsDeposit && allocTargetPayment?.id) {
					const owner = await resolveOriginalPaymentFiscalizationOwnerInTx(
						tx,
						orgId,
						allocTargetPayment.id,
						allocTargetPayment.fiscalReceipt,
					);
					if (owner === "acquirer_cloud_kkt") {
						isAcquirerFiscalizedOriginal = true;
					}
				}
				if (!allocIsDeposit && !isAcquirerFiscalizedOriginal) {
					if (!fiscalizedRefundPaymentId) {
						fiscalizedRefundPaymentId = insertedPayment.id;
					}
					if (!firstFiscalizedOriginalPayment && allocTargetPayment) {
						firstFiscalizedOriginalPayment = allocTargetPayment;
					}
					if (allocTargetPayment?.id) {
						fiscalizedOriginalPaymentIds.push(allocTargetPayment.id);
					}
					const mixedRefund = await buildAndPersistMixedRefundFiscalPayloadInTx(tx, {
						organizationId: orgId,
						clinicId: allocTargetPayment?.clinicId ?? effectivePayment?.clinicId ?? linkedInvoice?.clinicId ?? null,
						refundPaymentId: insertedPayment.id,
						originalPaymentId: allocTargetPayment?.id ?? null,
						refundedItemIds: refundedItemIds ?? undefined,
						patientId: effectivePatientId,
						patientName,
						cashierFullName: resolvedCashierName,
						totalRefundKopecks: allocKopNum,
						cashKopecks: !allocMethodInfo.isCashlessOfd ? allocKopNum : 0,
						cardKopecks:
							allocMethodInfo.isCashlessOfd && allocMethodInfo.method !== "online" ? allocKopNum : 0,
						sbpKopecks: allocMethodInfo.isCashlessOfd && allocMethodInfo.method === "online" ? allocKopNum : 0,
						reasonText: reasonText || "Возврат денежных средств покупателю",
					});
					if (!primaryFfdPayload) {
						primaryFfdPayload = mixedRefund.ffdPayload;
					}
					totalFiscalizedRefundKop += allocKopNum;
					combinedCashKop += mixedRefund.ffdPayload.payments.cashKopecks;
					combinedCardKop += mixedRefund.ffdPayload.payments.electronicCardKopecks;
					combinedSbpKop += mixedRefund.ffdPayload.payments.sbpKopecks;
					combinedPrepaidKop += mixedRefund.ffdPayload.payments.prepaidKopecks;
					combinedCreditKop += mixedRefund.ffdPayload.payments.creditKopecks ?? 0;
					for (const item of mixedRefund.ffdPayload.items) {
						aggregatedFfdItems.push({ ...item });
					}
				}

				// При полном возврате по исходному платежу переводим его в status = "refunded" с пометкой refundedInPlace,
				// чтобы леджер/отчёты по потоку учитывали ровно отрицательную контр-строку без двойного списания.
				let allocFullRefund = false;
				if (allocTargetPayment && allocTargetPayment.status !== "refunded") {
					const origFlow = classifyPaymentFlowRecord(allocTargetPayment, "ledger");
					const origKop = origFlow.absKopecks;
					if (origKop > 0n) {
						const refTag = `[ref:${allocTargetPayment.id}]`;
						const [linkedRefundAgg] = await tx
							.select({
								totalRefundKop: sql<string>`coalesce(sum(abs(coalesce(${payments.amountKopecks}, 0))::bigint), 0)::text`,
							})
							.from(payments)
							.where(
								and(
									eq(payments.organizationId, orgId),
									or(
										eq(payments.parentPaymentId, allocTargetPayment.id),
										sql`${payments.note} like ${`%${refTag}%`}`,
									),
									or(
										lt(payments.amountKopecks, 0n),
										eq(payments.status, "refunded"),
									),
								),
							);
						let cumulativeRefundKop = BigInt(linkedRefundAgg?.totalRefundKop ?? "0");
						if (cumulativeRefundKop === 0n) {
							cumulativeRefundKop = alloc.amountKopecks;
						}
						if (cumulativeRefundKop >= origKop) {
							allocFullRefund = true;
							isFullPaymentRefund = true;
							await tx
								.update(payments)
								.set({
									status: "refunded",
									fiscalReceipt: sql`jsonb_set(coalesce(${payments.fiscalReceipt}, '{}'::jsonb), '{refundedInPlace}', 'true'::jsonb)`,
									updatedAt: new Date(),
								})
								.where(
									and(
										eq(payments.id, allocTargetPayment.id),
										eq(payments.organizationId, orgId),
									),
								);
						}
					}
				}

				createdRefundAllocations.push({
					originalPayment: allocTargetPayment,
					refundPaymentId: insertedPayment.id,
					amountKopecks: allocKopNum,
					isFullPaymentRefund: allocFullRefund,
					refundMethod: allocMethodInfo.method,
				});
			}

			if (!isDepositRefund && primaryFfdPayload && fiscalizedRefundPaymentId && totalFiscalizedRefundKop > 0) {
				const combinedTotalKop = totalFiscalizedRefundKop;
				const combinedElectronicKop = combinedCardKop + combinedSbpKop;
				const fiscalSourcePayment =
					linkedPayment ?? firstFiscalizedOriginalPayment ?? effectivePayment;
				const [queuedReceipt] = await tx
					.insert(fiscalReceiptQueue)
					.values({
						organizationId: orgId,
						paymentId: fiscalizedRefundPaymentId,
						visitId: fiscalSourcePayment?.visitId || linkedInvoice?.visitId || null,
						clientMutationId: effectiveMutationId,
						receiptType: "income_return",
						status: "pending_print",
						payloadJson: {
							...primaryFfdPayload,
							tag1020_totalRub: kopecksToNumericString(combinedTotalKop),
							totalKopecks: combinedTotalKop,
							payments: {
								...primaryFfdPayload.payments,
								tag1031_cashRub: kopecksToNumericString(combinedCashKop),
								cashKopecks: combinedCashKop,
								tag1081_electronicRub: kopecksToNumericString(combinedElectronicKop),
								electronicCardKopecks: combinedCardKop,
								sbpKopecks: combinedSbpKop,
								tag1215_prepaidAdvanceOffsetRub: kopecksToNumericString(combinedPrepaidKop),
								prepaidKopecks: combinedPrepaidKop,
								...(combinedCreditKop > 0
									? {
											tag1216_creditRub: kopecksToNumericString(combinedCreditKop),
											creditKopecks: combinedCreditKop,
										}
									: {}),
							},
							items: aggregatedFfdItems,
							clientMutationId: effectiveMutationId,
							originalFiscalReceiptNumber: fiscalSourcePayment?.fiscalReceiptNumber || null,
							originalPaymentId:
								linkedPayment?.id ||
								firstFiscalizedOriginalPayment?.id ||
								attributedPayment?.id ||
								null,
							...(fiscalizedOriginalPaymentIds.length > 1
								? { originalPaymentIds: fiscalizedOriginalPaymentIds }
								: {}),
							patientId: effectivePatientId,
							patientName,
							invoiceId: linkedInvoice?.id || null,
							refundedItemIds: refundedItemIds ? [...refundedItemIds] : [],
							reasonText: reasonText || "Возврат денежных средств покупателю",
						},
						retryCount: 0,
					})
					.returning({ id: fiscalReceiptQueue.id });

				queuedReceiptId = queuedReceipt?.id;
			}
		}

		let didFullItemRevert = false;
		if (linkedInvoice) {
			// Single SSOT balance reconciliation: preserves `paidAt` / `"paid"` if net paid still covers total,
			// releases DMS guarantee letter limits, reconciles installments, and reverts items on full refund.
			const reconciled = await reconcileInvoiceBalanceInDb(tx, orgId, linkedInvoice.id);
			if (reconciled.paidKopecks <= 0) {
				didFullItemRevert = true;
			}
		} else if (linkedPayment?.visitId && isFullPaymentRefund) {
			didFullItemRevert = true;
			await revertTreatmentItemsOnFullRefundTx(tx, orgId, {
				visitId: linkedPayment.visitId,
			});
		}

		if (!didFullItemRevert && refundedItemIds && refundedItemIds.length > 0 && (effectivePatientId || linkedInvoice || linkedPayment?.visitId)) {
			const itemScopeConds = [
				eq(treatmentItems.organizationId, orgId),
				inArray(treatmentItems.id, [...refundedItemIds]),
				eq(treatmentItems.status, "completed"),
			];
			if (effectivePatientId) {
				itemScopeConds.push(eq(treatmentItems.patientId, effectivePatientId));
			}
			if (linkedInvoice) {
				const scopeVisitId = linkedPayment?.visitId ?? linkedInvoice.visitId;
				const invScope = scopeVisitId
					? or(
							eq(treatmentItems.invoiceId, linkedInvoice.id),
							eq(treatmentItems.visitId, scopeVisitId),
						)
					: eq(treatmentItems.invoiceId, linkedInvoice.id);
				if (invScope) itemScopeConds.push(invScope);
			} else if (linkedPayment?.visitId) {
				itemScopeConds.push(eq(treatmentItems.visitId, linkedPayment.visitId));
			}
			const candidateItems = await tx
				.select({
					id: treatmentItems.id,
					priceKopecks: treatmentItems.priceKopecks,
					unitPriceKopecks: treatmentItems.unitPriceKopecks,
					discountKopecks: treatmentItems.discountKopecks,
					quantity: treatmentItems.quantity,
				})
				.from(treatmentItems)
				.where(and(...itemScopeConds))
				.orderBy(asc(treatmentItems.id))
				.for("update");

			if (candidateItems.length > 0) {
				const refundScopeCond = linkedInvoice
					? sql`coalesce(${payments.invoiceId}, ${payments.documentId}) = ${linkedInvoice.id}`
					: linkedPayment?.visitId
						? eq(payments.visitId, linkedPayment.visitId)
						: attributedPaymentIds.length > 0
							? inArray(payments.parentPaymentId, attributedPaymentIds)
							: inArray(
									payments.id,
									createdRefundAllocations.map((a) => a.refundPaymentId),
								);
				const allScopeRefunds = await tx
					.select({
						amountKopecks: payments.amountKopecks,
						fiscalReceipt: payments.fiscalReceipt,
					})
					.from(payments)
					.where(
						and(
							eq(payments.organizationId, orgId),
							lt(payments.amountKopecks, 0n),
							refundScopeCond,
						),
					)
					.orderBy(asc(payments.createdAt), asc(payments.id))
					.limit(500);

				const candidateNetById = new Map<string, bigint>();
				for (const ci of candidateItems) {
					candidateNetById.set(ci.id, resolveTreatmentItemNetKopecks(ci));
				}
				const coveredByItem = new Map<string, bigint>();
				for (const rf of allScopeRefunds) {
					const absKop = rf.amountKopecks < 0n ? -rf.amountKopecks : rf.amountKopecks;
					const explicitAllocs = readRefundedItemAllocations(rf.fiscalReceipt);
					if (explicitAllocs) {
						for (const ea of explicitAllocs) {
							if (candidateNetById.has(ea.itemId)) {
								coveredByItem.set(
									ea.itemId,
									(coveredByItem.get(ea.itemId) ?? 0n) + ea.amountKopecks,
								);
							}
						}
						continue;
					}
					const refIds = readRefundedItemIds(rf.fiscalReceipt);
					if (refIds.length === 1 && refIds[0] && candidateNetById.has(refIds[0])) {
						coveredByItem.set(
							refIds[0],
							(coveredByItem.get(refIds[0]) ?? 0n) + absKop,
						);
					} else if (refIds.length > 1) {
						const groupItems = refIds
							.filter((id) => candidateNetById.has(id))
							.map((id) => {
								const net = candidateNetById.get(id) ?? 0n;
								const cov = coveredByItem.get(id) ?? 0n;
								return { id, remainingKop: net > cov ? net - cov : 0n };
							});
						const dist = allocateAmountAcrossItemsBigInt(groupItems, absKop);
						for (const [id, amt] of dist.entries()) {
							coveredByItem.set(id, (coveredByItem.get(id) ?? 0n) + amt);
						}
					}
				}

				const idsToRevert = candidateItems
					.filter((ci) => {
						const net = candidateNetById.get(ci.id) ?? 0n;
						const cov = coveredByItem.get(ci.id) ?? 0n;
						return net > 0n && cov >= net;
					})
					.map((ci) => ci.id);

				if (idsToRevert.length > 0) {
					await tx
						.update(treatmentItems)
						.set({
							status: "approved",
							version: sql`${treatmentItems.version} + 1`,
						})
						.where(
							and(
								eq(treatmentItems.organizationId, orgId),
								inArray(treatmentItems.id, idsToRevert),
								eq(treatmentItems.status, "completed"),
							),
						);
				}
			}
		}

		if (!operation || !updatedBox) {
			throw new Error("Не удалось зафиксировать операцию возврата из кассы");
		}

		// При возврате за закрытый прошлый период создаём payroll_clawback_adjustment в текущем открытом периоде
		let payrollClawbackAdjustment: Awaited<
			ReturnType<typeof createPayrollClawbackAdjustmentForClosedPeriodRefund>
		> | null = null;
		for (const createdAlloc of createdRefundAllocations) {
			const origPay = createdAlloc.originalPayment;
			if (!origPay?.paidAt) continue;
			let resolvedDoctorId: string | null = null;
			const targetVisitId = origPay.visitId ?? linkedInvoice?.visitId ?? null;
			if (targetVisitId) {
				const [visitRow] = await tx
					.select({
						appointmentId: visits.appointmentId,
					})
					.from(visits)
					.where(and(eq(visits.id, targetVisitId), eq(visits.organizationId, orgId)))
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
			if (!resolvedDoctorId && linkedInvoice) {
				const [tiRow] = await tx
					.select({ doctorId: treatmentItems.plannedDoctorUserId })
					.from(treatmentItems)
					.where(
						and(
							eq(treatmentItems.organizationId, orgId),
							eq(treatmentItems.invoiceId, linkedInvoice.id),
						),
					)
					.limit(1);
				resolvedDoctorId = tiRow?.doctorId ?? null;
			}

			const createdClawback =
				await createPayrollClawbackAdjustmentForClosedPeriodRefund(tx, {
					organizationId: orgId,
					originalPaymentId: origPay.id,
					refundPaymentId: createdAlloc.refundPaymentId,
					invoiceId: linkedInvoice?.id ?? origPay.invoiceId ?? null,
					doctorId: resolvedDoctorId,
					originalPaidAt: new Date(origPay.paidAt),
					refundDate: effectiveRefundDate,
					refundAmountKopecks: createdAlloc.amountKopecks,
					reason:
						reasonText ||
						"Корректировка удержания комиссии при возврате за закрытый период",
				});
			if (!payrollClawbackAdjustment && createdClawback) {
				payrollClawbackAdjustment = createdClawback;
			}
		}

		for (const createdAlloc of createdRefundAllocations) {
			const origPay = createdAlloc.originalPayment;
			if (origPay?.id && createdAlloc.amountKopecks > 0) {
				await syncRefundToAttributionInTx(tx, orgId, {
					originalPaymentId: origPay.id,
					refundAmountKopecks: createdAlloc.amountKopecks,
				});
				await onPaymentRefundedForTaxInTx(tx, {
					organizationId: orgId,
					originalPaymentId: origPay.id,
					refundPaymentId: createdAlloc.refundPaymentId,
					refundAmountKopecks: createdAlloc.amountKopecks,
					refundedItemIds,
					actorUserId: operatorId ?? null,
					reason: reasonText || undefined,
				});
			}
		}

		for (const createdAlloc of createdRefundAllocations) {
			const origPay = createdAlloc.originalPayment;
			const auditReasonParts = [
				`amountKopecks=${createdAlloc.amountKopecks}`,
				...(origPay?.id ? [`paymentId=${origPay.id}`] : []),
				...(reasonText ? [`reason=${reasonText}`] : []),
			];
			// Финансовый аудит строго атомарен с возвратом: при сбое записи в audit_events
			// исключение откатывает всю транзакцию (emergencyRecord уже пишется в auditQuery).
			await recordAuditWithMetaInTx(tx, orgId, {
				entityType: "payment",
				entityId: createdAlloc.refundPaymentId,
				action: "payment_refund",
				reason: auditReasonParts.join("; "),
				actorUserId: operatorId ?? null,
				patientId: effectivePatientId ?? null,
				meta: {
					amountKopecks: createdAlloc.amountKopecks,
					...(origPay?.id
						? { originalPaymentId: origPay.id }
						: {}),
					oldState: origPay
						? {
								paymentId: origPay.id,
								status: origPay.status,
								method: origPay.method,
								amountKopecks: serializeAuditMetaKopecks(
									origPay.amountKopecks,
								),
							}
						: null,
					newState: {
						refundPaymentId: createdAlloc.refundPaymentId,
						status: "refunded",
						method: createdAlloc.refundMethod,
						amountKopecks: -createdAlloc.amountKopecks,
						isDepositRefund,
						isFullPaymentRefund: createdAlloc.isFullPaymentRefund,
						isOffRegisterCashless,
					},
				},
			});
		}

		const refundVisitId = effectivePayment?.visitId ?? linkedInvoice?.visitId ?? null;
		if (refundVisitId) {
			onTenantTxCommit(() => {
				void enqueueVisitUnitMarginRecompute(
					orgId,
					refundVisitId,
					`cashbox_refund:${refundPaymentId ?? effectiveMutationId}`,
				);
			});
		}

		return {
			kind: "ok",
			operation,
			cashBox: updatedBox,
			refundPaymentId,
			queuedReceiptId,
			fiscalReceiptNumber: refundReceiptNumber,
			payrollClawbackAdjustment,
		};
	};

	return externalTx ? runRefund(externalTx) : withTenantWriteCtx(orgId, runRefund);
}
