/**
 * acquiringGatewayService.ts — Crash-Safe RF Acquiring Orchestrator (W49A / H-21).
 *
 * Guarantees:
 * - Zero open PG18 transactions during external bank HTTP calls (Micro-Read TX -> Off-TX HTTP -> Micro-Write TX)
 * - Mixed-VAT FFD 1.2 receipt allocation via `@dental/shared/finance` `splitMixedVatReceiptBigInt` & `allocatePartialRefundBigInt`
 * - Strict `fiscalizationOwner` lock (`local_kkt` vs `acquirer_cloud_kkt`) against double FNS receipts
 * - Idempotent webhook settlement with pessimistic row locks (`ORDER BY id ASC FOR UPDATE`) + advisory locks
 * - Cashless/SBP box accounting strictly excluding physical cash drawer `"main"`
 */

import { createHash } from "node:crypto";
import { generateUuidV7, isUuidV7 } from "@dental/shared";
import {
	allocatePartialRefundBigInt,
	type MixedVatAllocatedLineBigInt,
	splitMixedVatReceiptBigInt,
} from "@dental/shared/finance";
import type { Ffd12TaxationSystem } from "@dental/shared";
import { and, asc, eq, inArray, ne, or, sql } from "drizzle-orm";
import type { TenantDb } from "../../db/client.js";
import {
	appointments,
	cashBoxes,
	cashBoxShifts,
	cashOperations,
	countryFiscalCodes,
	fiscalReceiptQueue,
	invoiceItems,
	patientInvoices,
	patients,
	paymentExecutionSagas,
	payments,
	sberbankTransactions,
	serviceCatalogItems,
	treatmentItems,
	visits,
} from "../../db/schema.js";
import { ensureOrganizationCashBoxes } from "../../db/seeds/seed_cash_and_reasons.js";
import { createApiLogger, safeLogError } from "../../observability/index.js";
import { parseStrictKopecksBigInt } from "../../lib/moneyBigint.js";
import { parseSafeHttpUrl } from "../../lib/publicOrigin.js";
import { isValidUuid } from "../../plugins/idempotencyModules/idempotencyHeaderParser.js";
import { reconcileInvoiceBalanceInDb } from "../../routes/billingRoutes/invoiceBalanceReconciler.js";
import {
	acquireSberTxAdvisoryLock,
	reconcileAcquiringRefundInDb,
	resolveSberReturnUrl,
} from "../../routes/sberbankRoutes/sberbankUtils.js";
import { resolveSberOrderOrganizationId } from "../../security/publicTokenResolver.js";
import { resolveDuplicatePaymentAlertInTx } from "../daemons/proactiveAlertsRepository.js";
import {
	AccountingPeriodClosedError,
	assertAccountingPeriodOpen,
	createPayrollClawbackAdjustmentForClosedPeriodRefund,
} from "../finance/accountingPeriodsService.js";
import { buildAndPersistMixedPaymentFiscalPayloadInTx } from "../fiscal/invoiceMixedFiscalBuilder.js";
import {
	resolveClinicTaxProfile,
	resolvePositionTaxation,
} from "../fiscal/taxProfileResolver.js";
import { FiscalReceiptFactory } from "../kkt/FiscalReceiptFactory.js";
import { resolveEffectiveCashierFullName } from "../kkt/resolveCashierFullName.js";
import {
	createAcquiringProviderAdapter,
	loadClinicAcquiringContextInTx,
	type ResolvedClinicAcquiringContext,
} from "./acquiringAdapterFactory.js";
import {
	AcquiringGatewayError,
	type AcquiringCurrencyCode,
	type AcquiringHttpTransportOptions,
	type AcquiringPaymentStatusResult,
	type AcquiringProviderAdapter,
	type AcquiringProviderCode,
	type AcquiringReceiptLineInput,
	type AcquiringTaxSystem,
	type AcquiringWebhookVerifyInput,
	AcquiringWebhookVerificationError,
	assertPositiveKopecksBigInt,
	type FiscalizationOwner,
	fromHamiltonMixedLines,
	type IntegrationHealthProbeResult,
	isAcquirerFiscalizing,
	isPlainRecord,
	normalizeFiscalizationOwner,
	readHeaderCaseInsensitive,
	readStringProp,
	safeBigIntToNumber,
} from "./acquiringProviderAdapter.js";

const logger = createApiLogger("acquiringGatewayService");

const FISCALIZATION_OWNER_TOKEN_RE =
	/(?:^|[;\s|])fiscalizationOwner:(acquirer_cloud_kkt|local_kkt)(?=$|[;\s|])/;

export const PENDING_REFUND_SAGA_STATES = new Set<string>([
	"TERMINAL_PENDING",
	"TERMINAL_APPROVED",
	"RECONCILING_CRASH",
	"NEEDS_MANUAL_RECONCILIATION",
]);

export interface ParsedAcquiringMutationOrder {
	readonly compositeOrderId: string;
	readonly rawOrderId: string;
	readonly channel: "acquiring" | "sbp";
}

/** Extracts acquiring or SBP order identifiers from `payments.clientMutationId` for cross-path locking. */
export function extractAcquiringOrderIdFromClientMutationId(
	clientMutationId: string | null | undefined,
): ParsedAcquiringMutationOrder | null {
	if (!clientMutationId) return null;
	const trimmed = clientMutationId.trim();
	if (trimmed.startsWith("acquiring:")) {
		const rest = trimmed.slice("acquiring:".length);
		const refundMarkerIdx = rest.indexOf(":refund:");
		const compositeOrderId = refundMarkerIdx > 0 ? rest.slice(0, refundMarkerIdx) : rest;
		if (!compositeOrderId) return null;
		const providerSepIdx = compositeOrderId.indexOf(":");
		const rawOrderId =
			providerSepIdx > 0 ? compositeOrderId.slice(providerSepIdx + 1) : compositeOrderId;
		return {
			compositeOrderId,
			rawOrderId: rawOrderId || compositeOrderId,
			channel: "acquiring",
		};
	}
	if (trimmed.startsWith("sbp:")) {
		const rest = trimmed.slice("sbp:".length);
		const refundMarkerIdx = rest.indexOf(":refund:");
		const opId = refundMarkerIdx > 0 ? rest.slice(0, refundMarkerIdx) : rest;
		if (!opId) return null;
		return {
			compositeOrderId: opId,
			rawOrderId: opId,
			channel: "sbp",
		};
	}
	return null;
}

export function parseFiscalizationOwnerFromSagaLastError(
	lastError: string | null | undefined,
): FiscalizationOwner | undefined {
	if (!lastError) return undefined;
	const trimmed = lastError.trim();
	if (trimmed.startsWith("fiscalizationOwner:")) {
		const candidate = trimmed.slice("fiscalizationOwner:".length).split(/[;\s|]/, 1)[0];
		if (candidate === "acquirer_cloud_kkt" || candidate === "local_kkt") {
			return candidate;
		}
		return normalizeFiscalizationOwner(candidate);
	}
	const match = FISCALIZATION_OWNER_TOKEN_RE.exec(trimmed);
	if (match?.[1]) {
		return normalizeFiscalizationOwner(match[1]);
	}
	return undefined;
}

export function mergeSagaLastErrorPreservingOwner(
	existingLastError: string | null | undefined,
	newErrorMessage: string | null | undefined,
	explicitOwner?: FiscalizationOwner,
): string | null {
	const owner = explicitOwner ?? parseFiscalizationOwnerFromSagaLastError(existingLastError);
	const cleanError = newErrorMessage
		?.replace(/(?:^|[;\s|])fiscalizationOwner:(?:acquirer_cloud_kkt|local_kkt)(?=$|[;\s|])/g, " ")
		.replace(/\s+/g, " ")
		.trim();
	if (owner && cleanError) {
		return `fiscalizationOwner:${owner};error:${cleanError}`;
	}
	if (owner) {
		return `fiscalizationOwner:${owner}`;
	}
	return cleanError || null;
}

export function readFiscalizationOwnerFromPaymentReceipt(
	fiscalReceipt: unknown,
): FiscalizationOwner | undefined {
	if (!isPlainRecord(fiscalReceipt)) return undefined;
	const raw = fiscalReceipt.fiscalizationOwner;
	if (raw === "acquirer_cloud_kkt" || raw === "local_kkt") {
		return raw;
	}
	return undefined;
}

export function isSaleSagaRow(saga: {
	readonly operationKind?: string | null | undefined;
}): boolean {
	const kind = saga.operationKind?.trim().toLowerCase();
	return kind !== "refund" && kind !== "void";
}

/**
 * SSOT fiscalization owner resolver:
 * 1. `payments.fiscalReceipt.fiscalizationOwner`
 * 2. Deterministic oldest `payment_execution_sagas` row strictly with sale semantics (never refund/void).
 */
export async function resolveOriginalPaymentFiscalizationOwnerInTx(
	tx: TenantDb,
	organizationId: string,
	paymentId: string | null | undefined,
	fiscalReceipt?: unknown,
): Promise<FiscalizationOwner | undefined> {
	const fromReceipt = readFiscalizationOwnerFromPaymentReceipt(fiscalReceipt);
	if (fromReceipt) return fromReceipt;
	if (!paymentId || !isValidUuid(paymentId)) return undefined;
	const sagaRows = await tx
		.select({
			operationKind: paymentExecutionSagas.operationKind,
			lastError: paymentExecutionSagas.lastError,
		})
		.from(paymentExecutionSagas)
		.where(
			and(
				eq(paymentExecutionSagas.organizationId, organizationId),
				eq(paymentExecutionSagas.paymentId, paymentId),
				ne(paymentExecutionSagas.operationKind, "refund"),
				ne(paymentExecutionSagas.operationKind, "void"),
			),
		)
		.orderBy(asc(paymentExecutionSagas.createdAt), asc(paymentExecutionSagas.id))
		.limit(5);
	const saleSaga = sagaRows.find((row) => isSaleSagaRow(row));
	return parseFiscalizationOwnerFromSagaLastError(saleSaga?.lastError);
}

async function resolveRefundDoctorIdInTx(
	tx: TenantDb,
	organizationId: string,
	visitId: string | null,
	invoiceId: string | null,
): Promise<string | null> {
	if (visitId && isValidUuid(visitId)) {
		const [visitRow] = await tx
			.select({ appointmentId: visits.appointmentId })
			.from(visits)
			.where(and(eq(visits.id, visitId), eq(visits.organizationId, organizationId)))
			.limit(1);
		if (visitRow?.appointmentId) {
			const [apptRow] = await tx
				.select({ doctorUserId: appointments.doctorUserId })
				.from(appointments)
				.where(
					and(
						eq(appointments.id, visitRow.appointmentId),
						eq(appointments.organizationId, organizationId),
					),
				)
				.limit(1);
			if (apptRow?.doctorUserId) return apptRow.doctorUserId;
		}
	}
	if (invoiceId && isValidUuid(invoiceId)) {
		const [tiRow] = await tx
			.select({ doctorId: treatmentItems.plannedDoctorUserId })
			.from(treatmentItems)
			.where(
				and(
					eq(treatmentItems.organizationId, organizationId),
					eq(treatmentItems.invoiceId, invoiceId),
				),
			)
			.limit(1);
		return tiRow?.doctorId ?? null;
	}
	return null;
}

interface AcquiringPriorRefundSummary {
	readonly alreadyRefundedKop: bigint;
	readonly matchedRefundRow:
		| {
				readonly id: string;
				readonly clientMutationId: string | null;
				readonly amountKopecks: bigint;
		  }
		| undefined;
}

async function sumAlreadyRefundedKopecksInTx(
	tx: TenantDb,
	params: {
		readonly organizationId: string;
		readonly compositeOrderId: string;
		readonly origPaymentId: string | null | undefined;
		readonly targetProviderRefundId?: string | undefined;
		readonly targetClientMutationId?: string | undefined;
	},
): Promise<AcquiringPriorRefundSummary> {
	const mutationPrefix = `acquiring:${params.compositeOrderId}:`;
	const orderMatchPredicate = params.origPaymentId
		? or(
				eq(payments.parentPaymentId, params.origPaymentId),
				sql`${payments.note} like ${`%[ref:${params.origPaymentId}]%`}`,
				sql`${payments.clientMutationId} like ${`${mutationPrefix}%refund%`}`,
			)
		: sql`${payments.clientMutationId} like ${`${mutationPrefix}%refund%`}`;
	const refundScopeWhere = and(
		eq(payments.organizationId, params.organizationId),
		sql`${payments.amountKopecks} < 0`,
		inArray(payments.status, ["refunded", "paid"]),
		orderMatchPredicate,
	);

	// Pure SQL BIGINT aggregate avoids .limit(500) truncation on long partial-refund histories.
	const [sumRow] = await tx
		.select({
			totalRefundKop: sql<string>`coalesce(sum(-${payments.amountKopecks}), 0)::text`,
		})
		.from(payments)
		.where(refundScopeWhere);

	const alreadyRefundedKop = parseStrictKopecksBigInt(
		sumRow?.totalRefundKop ?? "0",
		"payments.sumRefundedKopecks",
		{ allowNegative: false },
	);

	let matchedRefundRow: AcquiringPriorRefundSummary["matchedRefundRow"];
	const normalizedTargetRefundId = params.targetProviderRefundId?.trim() || undefined;
	const dedupPredicates = [
		...(normalizedTargetRefundId
			? [sql`${payments.fiscalReceipt}->>'providerRefundId' = ${normalizedTargetRefundId}`]
			: []),
		...(params.targetClientMutationId
			? [eq(payments.clientMutationId, params.targetClientMutationId)]
			: []),
	];

	if (dedupPredicates.length > 0) {
		const [matched] = await tx
			.select({
				id: payments.id,
				clientMutationId: payments.clientMutationId,
				amountKopecks: payments.amountKopecks,
			})
			.from(payments)
			.where(and(refundScopeWhere, or(...dedupPredicates)))
			.orderBy(asc(payments.id))
			.limit(1);
		if (matched) {
			const amtKop = parseStrictKopecksBigInt(matched.amountKopecks, "payments.amountKopecks");
			if (amtKop < 0n) {
				matchedRefundRow = {
					id: matched.id,
					clientMutationId: matched.clientMutationId,
					amountKopecks: amtKop,
				};
			}
		}
	}

	return { alreadyRefundedKop, matchedRefundRow };
}

export interface AcquiringTxRunner {
	readonly runReadTx: <T>(fn: (tx: TenantDb) => Promise<T>) => Promise<T>;
	readonly runWriteTx: <T>(fn: (tx: TenantDb) => Promise<T>) => Promise<T>;
}

export interface AcquiringServiceDeps {
	readonly transport?: AcquiringHttpTransportOptions | undefined;
	readonly allowLocalhostReturnUrl?: boolean | undefined;
	readonly resolveClinicContext?:
		| ((
				tx: TenantDb,
				organizationId: string,
				providerCode: AcquiringProviderCode,
				fiscalizationOwnerOverride?: FiscalizationOwner,
		  ) => Promise<ResolvedClinicAcquiringContext>)
		| undefined;
	readonly createAdapter?:
		| ((ctx: ResolvedClinicAcquiringContext) => AcquiringProviderAdapter)
		| undefined;
}

export interface CreateAcquiringPaymentInput {
	readonly organizationId: string;
	readonly provider: AcquiringProviderCode;
	readonly patientId: string;
	readonly invoiceId?: string | null | undefined;
	readonly visitId?: string | null | undefined;
	readonly amountKopecks: bigint;
	readonly currencyCode?: AcquiringCurrencyCode | undefined;
	readonly description?: string | undefined;
	readonly customerEmail?: string | undefined;
	readonly customerPhone?: string | undefined;
	readonly returnUrl?: string | undefined;
	readonly failUrl?: string | undefined;
	readonly notificationUrl?: string | undefined;
	readonly preferSbpQr?: boolean | undefined;
	readonly isAdvanceDeposit?: boolean | undefined;
	readonly fiscalizationOwnerOverride?: FiscalizationOwner | undefined;
	readonly idempotencyKeyUuidV7: string;
	readonly originHeader?: string | undefined;
	readonly receiptLinesOverride?: readonly (Omit<AcquiringReceiptLineInput, "vatRate"> & {
		readonly vatRate?: AcquiringReceiptLineInput["vatRate"] | undefined;
	})[] | undefined;
}

export interface CreateAcquiringPaymentOutput {
	readonly deduplicated: boolean;
	readonly provider: AcquiringProviderCode;
	readonly providerPaymentId: string;
	readonly compositeOrderId: string;
	readonly confirmationUrl: string;
	readonly qrPayload?: string | undefined;
	readonly qrcId?: string | undefined;
	readonly fiscalizationOwner: FiscalizationOwner;
	readonly fiscalReceiptTransmittedToProvider: boolean;
	readonly amountKopecks: bigint;
	readonly allocatedLines: readonly MixedVatAllocatedLineBigInt[];
	readonly sagaId: string;
}

export interface RefundAcquiringPaymentInput {
	readonly organizationId: string;
	readonly provider: AcquiringProviderCode;
	readonly providerPaymentId: string;
	readonly refundKopecks: bigint;
	readonly reason: string;
	readonly idempotencyKeyUuidV7: string;
	readonly fiscalizationOwnerOverride?: FiscalizationOwner | undefined;
}

export interface RefundAcquiringPaymentOutput {
	readonly provider: AcquiringProviderCode;
	readonly providerPaymentId: string;
	readonly providerRefundId: string;
	readonly status: "succeeded" | "pending" | "rejected";
	readonly refundKopecks: bigint;
	readonly isFullRefund: boolean;
	readonly fiscalizationOwner: FiscalizationOwner;
	readonly fiscalReceiptTransmittedToProvider: boolean;
}

export interface ProcessAcquiringWebhookInput extends AcquiringWebhookVerifyInput {
	readonly provider: AcquiringProviderCode;
}

export interface ProcessAcquiringWebhookOutput {
	readonly statusCode: 200 | 400 | 401 | 403 | 404 | 409;
	readonly body: Record<string, unknown>;
}

function canonicalizeForHash(value: unknown): unknown {
	if (typeof value === "bigint") {
		return value.toString();
	}
	if (Array.isArray(value)) {
		return value.map((item) => canonicalizeForHash(item));
	}
	if (value && typeof value === "object") {
		const sorted: Record<string, unknown> = {};
		const entries = Object.entries(value).sort(([a], [b]) => a.localeCompare(b));
		for (const [k, v] of entries) {
			if (v !== undefined) {
				sorted[k] = canonicalizeForHash(v);
			}
		}
		return sorted;
	}
	return value;
}

const PROVIDER_EVENT_ID_HEADERS = [
	"x-event-id",
	"x-webhook-id",
	"webhook-id",
	"stripe-event-id",
	"idempotency-key",
	"x-idempotency-key",
] as const;

function buildWebhookRefundMutationId(params: {
	readonly compositeOrderId: string;
	readonly refundKop: bigint;
	readonly eventType: string;
	readonly providerRefundId?: string | undefined;
	readonly parsedBody: Record<string, unknown>;
	readonly headers: Readonly<Record<string, string | string[] | undefined>>;
}): string {
	const explicitRefundId = params.providerRefundId?.trim();
	if (explicitRefundId) {
		const digest = createHash("sha256")
			.update(explicitRefundId, "utf8")
			.digest("hex")
			.slice(0, 24);
		return `acquiring:${params.compositeOrderId}:webhook_refund:rid:${digest}`;
	}

	const headerEventIds: Record<string, string> = {};
	for (const headerName of PROVIDER_EVENT_ID_HEADERS) {
		const val = readHeaderCaseInsensitive(params.headers, headerName);
		if (val) {
			headerEventIds[headerName] = val;
		}
	}

	const canonicalEnvelope = JSON.stringify(
		canonicalizeForHash({
			eventType: params.eventType,
			refundKopecks: params.refundKop.toString(),
			headers: headerEventIds,
			payload: params.parsedBody,
		}),
	);
	const digest = createHash("sha256")
		.update(canonicalEnvelope, "utf8")
		.digest("hex")
		.slice(0, 24);
	return `acquiring:${params.compositeOrderId}:webhook_refund:ev:${digest}`;
}

export function buildCompositeOrderId(
	provider: AcquiringProviderCode,
	providerPaymentId: string,
): string {
	const prefix = `${provider}:`;
	return providerPaymentId.startsWith(prefix)
		? providerPaymentId
		: `${prefix}${providerPaymentId}`;
}

export function stripProviderPrefix(
	provider: AcquiringProviderCode,
	compositeOrRawId: string,
): string {
	const prefix = `${provider}:`;
	return compositeOrRawId.startsWith(prefix)
		? compositeOrRawId.slice(prefix.length)
		: compositeOrRawId;
}

function toFfd12TaxationSystem(taxSystem: AcquiringTaxSystem): Ffd12TaxationSystem {
	switch (taxSystem) {
		case "osn":
			return "osn";
		case "usn_income_expense":
			return "usn_income_expense";
		case "eshn":
			return "esxn";
		case "patent":
			return "psn";
		case "usn_income":
		default:
			return "usn_income";
	}
}

function mapTaxSystem(raw: string): AcquiringTaxSystem {
	switch (raw) {
		case "osn":
			return "osn";
		case "usn_income_expense":
			return "usn_income_expense";
		case "eshn":
			return "eshn";
		case "patent":
			return "patent";
		case "usn_income":
		default:
			return "usn_income";
	}
}

function resolveAdapterFromDeps(
	ctx: ResolvedClinicAcquiringContext,
	deps: AcquiringServiceDeps,
): AcquiringProviderAdapter {
	if (deps.createAdapter) {
		return deps.createAdapter(ctx);
	}
	return createAcquiringProviderAdapter(ctx.providerConfig, deps.transport);
}

/**
 * Updates strictly a cashless/SBP box (`type IN ('sbp', 'cashless')` or `isCashless = true`).
 * NEVER touches physical cash box `"main"` (Mandate 8bm).
 */
export async function applyCashlessAcquiringBoxOnlyInTx(
	tx: TenantDb,
	params: {
		readonly organizationId: string;
		readonly direction: "income" | "refund";
		readonly amountKopecks: bigint;
		readonly paymentMethod: "card" | "online";
		readonly patientId: string;
		readonly paymentId: string | null;
		readonly invoiceId?: string | null | undefined;
		readonly reasonText: string;
		readonly sourceTag: string;
	},
): Promise<{ cashBoxId: string; cashOperationId: string } | null> {
	if (params.amountKopecks <= 0n) return null;
	const amtKopNum = safeBigIntToNumber(params.amountKopecks, "cashBox.amountKopecks");
	const sourceKey = `${params.sourceTag}:${params.direction}`;

	const [existingOp] = await tx
		.select({ id: cashOperations.id, cashBoxId: cashOperations.cashBoxId })
		.from(cashOperations)
		.where(
			and(
				eq(cashOperations.organizationId, params.organizationId),
				sql`${cashOperations.metadata}->>'acquiringSourceKey' = ${sourceKey}`,
			),
		)
		.limit(1);

	if (existingOp) {
		return { cashBoxId: existingOp.cashBoxId, cashOperationId: existingOp.id };
	}

	await ensureOrganizationCashBoxes(tx, params.organizationId);

	const cashlessBoxes = await tx
		.select()
		.from(cashBoxes)
		.where(
			and(
				eq(cashBoxes.organizationId, params.organizationId),
				ne(cashBoxes.type, "main"),
				or(
					eq(cashBoxes.type, "sbp"),
					eq(cashBoxes.type, "cashless"),
					eq(cashBoxes.isCashless, true),
				),
			),
		)
		.orderBy(asc(cashBoxes.id))
		.for("update");

	const targetBox =
		(params.paymentMethod === "online"
			? cashlessBoxes.find((b) => b.type === "sbp")
			: undefined) ??
		cashlessBoxes.find((b) => b.type === "cashless") ??
		cashlessBoxes.find((b) => b.isCashless === true);

	if (!targetBox) {
		logger.warn(
			{ organizationId: params.organizationId, sourceKey },
			"No cashless/sbp cashbox available; skipping cashbox ledger without touching main cash drawer",
		);
		return null;
	}

	const now = new Date();
	const rawBeforeKop = BigInt(targetBox.balanceKopecks ?? 0);
	const beforeKop = rawBeforeKop < 0n ? 0n : rawBeforeKop;
	// Bank/SBP refund webhooks confirm money already returned at the acquiring bank.
	// To uphold DDL 0348 (chk_cash_boxes_balance_nonneg & chk_cash_operations_balance_after_nonneg)
	// and never roll back an already-settled bank refund to 500, reuse the canonical
	// `isOffRegisterCashless: true` pattern (same SSOT as routes/expenses.ts & ledgerIntegrityReconciler.ts).
	const isOffRegisterCashless =
		params.direction === "refund" && beforeKop < params.amountKopecks;
	const afterKop = isOffRegisterCashless
		? beforeKop
		: params.direction === "income"
			? beforeKop + params.amountKopecks
			: beforeKop - params.amountKopecks;

	if (isOffRegisterCashless) {
		logger.warn(
			{
				organizationId: params.organizationId,
				cashBoxId: targetBox.id,
				cashBoxType: targetBox.type,
				balanceBeforeKopecks: beforeKop.toString(),
				refundKopecks: params.amountKopecks.toString(),
				sourceKey,
			},
			"Cashless/SBP refund exceeds local register balance; recording as off-register cashless operation without violating non-negative cashbox constraint",
		);
	} else {
		await tx
			.update(cashBoxes)
			.set({
				balanceKopecks: afterKop,
				updatedAt: now,
			})
			.where(
				and(
					eq(cashBoxes.id, targetBox.id),
					eq(cashBoxes.organizationId, params.organizationId),
				),
			);
	}

	const [activeShift] = await tx
		.select()
		.from(cashBoxShifts)
		.where(
			and(
				eq(cashBoxShifts.organizationId, params.organizationId),
				eq(cashBoxShifts.cashBoxId, targetBox.id),
				eq(cashBoxShifts.status, "open"),
			),
		)
		.orderBy(asc(cashBoxShifts.id))
		.for("update")
		.limit(1);

	if (activeShift && !isOffRegisterCashless) {
		if (params.direction === "income") {
			const nextIncome =
				BigInt(activeShift.incomeTotalKopecks ?? 0) + params.amountKopecks;
			await tx
				.update(cashBoxShifts)
				.set({
					incomeTotalKopecks: nextIncome,
					updatedAt: now,
				})
				.where(
					and(
						eq(cashBoxShifts.id, activeShift.id),
						eq(cashBoxShifts.organizationId, params.organizationId),
					),
				);
		} else {
			const nextExpense =
				BigInt(activeShift.expenseTotalKopecks ?? 0) + params.amountKopecks;
			await tx
				.update(cashBoxShifts)
				.set({
					expenseTotalKopecks: nextExpense,
					updatedAt: now,
				})
				.where(
					and(
						eq(cashBoxShifts.id, activeShift.id),
						eq(cashBoxShifts.organizationId, params.organizationId),
					),
				);
		}
	}

	const [createdOp] = await tx
		.insert(cashOperations)
		.values({
			organizationId: params.organizationId,
			cashBoxId: targetBox.id,
			shiftId: activeShift?.id ?? null,
			operationType: params.direction === "income" ? "income" : "expense",
			amountKopecks: params.amountKopecks,
			balanceBeforeKopecks: beforeKop,
			balanceAfterKopecks: afterKop,
			reasonText: params.reasonText,
			patientId: params.patientId,
			invoiceId: params.invoiceId ?? null,
			metadata: {
				acquiringSourceKey: sourceKey,
				sourceTag: params.sourceTag,
				paymentId: params.paymentId,
				method: params.paymentMethod,
				isCashlessLedger: true,
				...(isOffRegisterCashless
					? {
							isOffRegisterCashless: true,
							pendingBankDebitKopecks: params.amountKopecks.toString(),
						}
					: {}),
			},
		})
		.returning({ id: cashOperations.id });

	return createdOp
		? { cashBoxId: targetBox.id, cashOperationId: createdOp.id }
		: null;
}

function resolveOptionalSafeCallbackUrl(
	provider: AcquiringProviderCode,
	label: "failUrl" | "notificationUrl",
	raw: string | undefined,
): string | undefined {
	const trimmed = raw?.trim();
	if (!trimmed) return undefined;
	const parsed = parseSafeHttpUrl(trimmed);
	if (!parsed) {
		throw new AcquiringGatewayError(
			provider,
			"ACQUIRING_FISCAL_INVARIANT_ERROR",
			`Укажите корректный адрес ${label} с протоколом http:// или https:// без логина и пароля в ссылке.`,
			400,
		);
	}
	return parsed;
}

/**
 * 1. Creates acquiring payment link / SBP QR using TX-Split pattern:
 * Micro-Read TX (validate patient/invoice + compute BigInt mixed VAT receipt) -> Off-TX HTTP -> Micro-Write TX.
 */
export async function createAcquiringPaymentLinkService(
	txRunner: AcquiringTxRunner,
	input: CreateAcquiringPaymentInput,
	deps: AcquiringServiceDeps = {},
): Promise<CreateAcquiringPaymentOutput> {
	assertPositiveKopecksBigInt(input.amountKopecks, "amountKopecks");
	if (!isUuidV7(input.idempotencyKeyUuidV7) && !isValidUuid(input.idempotencyKeyUuidV7)) {
		throw new AcquiringGatewayError(
			input.provider,
			"ACQUIRING_INVALID_RESPONSE",
			"Заголовок Idempotency-Key должен быть корректным UUID/UUIDv7.",
			400,
		);
	}

	const explicitReturnUrl = input.returnUrl?.trim();
	let effectiveReturnUrl: string | null = null;
	if (explicitReturnUrl) {
		effectiveReturnUrl = parseSafeHttpUrl(explicitReturnUrl);
		if (!effectiveReturnUrl) {
			throw new AcquiringGatewayError(
				input.provider,
				"ACQUIRING_FISCAL_INVARIANT_ERROR",
				"Укажите корректный адрес возврата (returnUrl) с протоколом http:// или https://.",
				400,
			);
		}
	} else {
		effectiveReturnUrl = resolveSberReturnUrl(input.originHeader, {
			allowLocalhostFallback: deps.allowLocalhostReturnUrl === true,
		});
		if (!effectiveReturnUrl) {
			throw new AcquiringGatewayError(
				input.provider,
				"ACQUIRING_NOT_CONFIGURED",
				"Не настроен безопасный адрес возврата (APP_URL / PUBLIC_WEB_URL) для платёжной формы.",
				500,
			);
		}
	}
	const effectiveFailUrl = resolveOptionalSafeCallbackUrl(
		input.provider,
		"failUrl",
		input.failUrl,
	);
	const effectiveNotificationUrl = resolveOptionalSafeCallbackUrl(
		input.provider,
		"notificationUrl",
		input.notificationUrl,
	);

	// 1. Short READ ONLY TX: validate entities, check idempotency, load vault config, compute Hamilton mixed VAT lines
	const preflight = await txRunner.runReadTx(async (tx) => {
		const [existingSaga] = await tx
			.select()
			.from(paymentExecutionSagas)
			.where(
				and(
					eq(paymentExecutionSagas.organizationId, input.organizationId),
					eq(paymentExecutionSagas.clientMutationId, input.idempotencyKeyUuidV7),
				),
			)
			.limit(1);

		const clinicCtx = deps.resolveClinicContext
			? await deps.resolveClinicContext(
					tx,
					input.organizationId,
					input.provider,
					input.fiscalizationOwnerOverride,
				)
			: await loadClinicAcquiringContextInTx(
					tx,
					input.organizationId,
					input.provider,
					{
						fiscalizationOwnerOverride: input.fiscalizationOwnerOverride,
						transport: deps.transport,
					},
				);

		if (existingSaga && existingSaga.providerOrderId) {
			const compositeOrderId = buildCompositeOrderId(
				input.provider,
				existingSaga.providerOrderId,
			);
			return {
				kind: "deduplicated" as const,
				saga: existingSaga,
				compositeOrderId,
				clinicCtx,
			};
		}

		const [patientRow] = await tx
			.select({
				id: patients.id,
				email: patients.email,
				phone: patients.phone,
			})
			.from(patients)
			.where(
				and(
					eq(patients.id, input.patientId),
					eq(patients.organizationId, input.organizationId),
				),
			)
			.limit(1);
		if (!patientRow) {
			throw new AcquiringGatewayError(
				input.provider,
				"ACQUIRING_INVALID_RESPONSE",
				"Пациент не найден в вашей клинике.",
				404,
			);
		}

		let clinicId: string | null = null;
		if (input.invoiceId) {
			const [inv] = await tx
				.select({
					id: patientInvoices.id,
					patientId: patientInvoices.patientId,
					clinicId: patientInvoices.clinicId,
					status: patientInvoices.status,
				})
				.from(patientInvoices)
				.where(
					and(
						eq(patientInvoices.id, input.invoiceId),
						eq(patientInvoices.organizationId, input.organizationId),
					),
				)
				.limit(1);
			if (!inv || inv.patientId !== input.patientId) {
				throw new AcquiringGatewayError(
					input.provider,
					"ACQUIRING_INVALID_RESPONSE",
					"Счёт не найден или принадлежит другому пациенту.",
					404,
				);
			}
			if (
				inv.status === "paid" ||
				inv.status === "refunded" ||
				inv.status === "voided" ||
				inv.status === "cancelled"
			) {
				throw new AcquiringGatewayError(
					input.provider,
					"ACQUIRING_INVALID_RESPONSE",
					"Счёт уже оплачен или аннулирован.",
					409,
				);
			}
			clinicId = inv.clinicId ?? null;
		}

		if (input.visitId) {
			const [visitRow] = await tx
				.select({ id: visits.id, patientId: visits.patientId })
				.from(visits)
				.where(
					and(
						eq(visits.id, input.visitId),
						eq(visits.organizationId, input.organizationId),
					),
				)
				.limit(1);
			if (!visitRow || visitRow.patientId !== input.patientId) {
				throw new AcquiringGatewayError(
					input.provider,
					"ACQUIRING_INVALID_RESPONSE",
					"Визит не найден или принадлежит другому пациенту.",
					404,
				);
			}
		}

		const profile = await resolveClinicTaxProfile(
			tx,
			input.organizationId,
			clinicId,
		);
		const taxSystem = mapTaxSystem(profile.taxSystem);

		const rawInvoiceRows =
			input.invoiceId && !input.isAdvanceDeposit
				? await tx
						.select({
							id: invoiceItems.id,
							name: invoiceItems.name,
							quantity: invoiceItems.quantity,
							unitPriceKopecks: invoiceItems.unitPriceKopecks,
							totalPriceKopecks: invoiceItems.totalPriceKopecks,
							fiscalCategory: invoiceItems.fiscalCategory,
							allowCheckDiscount: invoiceItems.allowCheckDiscount,
							catalogFiscalCategory: serviceCatalogItems.fiscalCategory,
							catalogVatOverride: serviceCatalogItems.vatRateOverride,
							uzFiscalCode: countryFiscalCodes.fiscalCode,
							uzPackageCode: countryFiscalCodes.packageCode,
						})
						.from(invoiceItems)
						.leftJoin(
							serviceCatalogItems,
							and(
								eq(invoiceItems.priceListItemId, serviceCatalogItems.id),
								eq(serviceCatalogItems.organizationId, input.organizationId),
							),
						)
						.leftJoin(
							countryFiscalCodes,
							and(
								eq(countryFiscalCodes.serviceCatalogItemId, invoiceItems.priceListItemId),
								eq(countryFiscalCodes.organizationId, input.organizationId),
								eq(countryFiscalCodes.countryCode, "UZ"),
							),
						)
						.where(
							and(
								eq(invoiceItems.organizationId, input.organizationId),
								eq(invoiceItems.invoiceId, input.invoiceId),
							),
						)
						.orderBy(asc(invoiceItems.id))
				: [];

		const mixedItems =
			rawInvoiceRows.length > 0
				? rawInvoiceRows.map((row) => {
						const qtyNum = Number.parseInt(String(row.quantity ?? 1), 10);
						const safeQty =
							Number.isFinite(qtyNum) && qtyNum > 0 ? BigInt(qtyNum) : 1n;
						const totalPriceKop = parseStrictKopecksBigInt(
							row.totalPriceKopecks,
							"invoiceItems.totalPriceKopecks",
							{ allowNegative: false },
						);
						const unitPriceKop = parseStrictKopecksBigInt(
							row.unitPriceKopecks,
							"invoiceItems.unitPriceKopecks",
							{ allowNegative: false },
						);
						const unitKop =
							totalPriceKop > 0n && totalPriceKop % safeQty === 0n
								? totalPriceKop / safeQty
								: unitPriceKop > 0n
									? unitPriceKop
									: 0n;
						const effectiveQty =
							totalPriceKop > 0n && totalPriceKop % safeQty === 0n
								? safeQty
								: 1n;
						const effectiveUnit =
							totalPriceKop > 0n && effectiveQty === 1n
								? totalPriceKop
								: unitKop;

						const categoryRaw =
							row.fiscalCategory !== "medical_service"
								? row.fiscalCategory
								: row.catalogFiscalCategory ?? row.fiscalCategory;
						const resolvedTax = resolvePositionTaxation(profile, {
							fiscalCategory:
								categoryRaw === "retail_goods" ||
								categoryRaw === "marked_goods" ||
								categoryRaw === "advance_deposit" ||
								categoryRaw === "lab_work"
									? categoryRaw
									: "medical_service",
							vatRateOverride:
								row.catalogVatOverride === "vat_none" ||
								row.catalogVatOverride === "vat_0" ||
								row.catalogVatOverride === "vat_5" ||
								row.catalogVatOverride === "vat_7" ||
								row.catalogVatOverride === "vat_10" ||
								row.catalogVatOverride === "vat_20" ||
								row.catalogVatOverride === "vat_22"
									? row.catalogVatOverride
									: null,
						});

						return {
							lineId: row.id,
							name: row.name,
							unitPriceKopecks: effectiveUnit,
							quantity: effectiveQty,
							allowCheckDiscount: row.allowCheckDiscount,
							vatRate: resolvedTax.vatRate,
							isMedicalArt149: resolvedTax.isMedicalTaxDeductible && resolvedTax.vatRate === "vat_none",
							uzFiscalCode: row.uzFiscalCode ?? undefined,
							uzPackageCode: row.uzPackageCode ?? undefined,
						};
					})
				: [
						(() => {
							const fallbackTax = resolvePositionTaxation(profile, {
								fiscalCategory: input.isAdvanceDeposit
									? "advance_deposit"
									: "medical_service",
							});
							return {
								lineId: input.idempotencyKeyUuidV7,
								name:
									input.description?.trim() ||
									(input.isAdvanceDeposit
										? "Аванс за стоматологические услуги"
										: "Стоматологические медицинские услуги"),
								unitPriceKopecks: input.amountKopecks,
								quantity: 1n,
								allowCheckDiscount: true,
								vatRate: fallbackTax.vatRate,
								isMedicalArt149:
									fallbackTax.isMedicalTaxDeductible &&
									fallbackTax.vatRate === "vat_none",
								uzFiscalCode: undefined,
								uzPackageCode: undefined,
							};
						})(),
					];

		const uzByLineId = new Map<
			string,
			{ readonly ikpuCode17?: string | undefined; readonly packageCode?: string | undefined }
		>();
		for (const item of mixedItems) {
			if (item.uzFiscalCode || item.uzPackageCode) {
				uzByLineId.set(item.lineId, {
					ikpuCode17: item.uzFiscalCode,
					packageCode: item.uzPackageCode,
				});
			}
		}

		const mixedSplit = splitMixedVatReceiptBigInt({
			items: mixedItems,
			partialPaymentTargetKopecks: input.amountKopecks,
			tenders: {
				cashKopecks: 0n,
				cardKopecks: input.preferSbpQr ? 0n : input.amountKopecks,
				sbpKopecks: input.preferSbpQr ? input.amountKopecks : 0n,
				advanceKopecks: 0n,
				creditKopecks: 0n,
			},
		});

		const baseReceiptLines = fromHamiltonMixedLines(mixedSplit.lines, {
			paymentMethod: input.isAdvanceDeposit ? "advance" : "full_payment",
			paymentSubject: input.isAdvanceDeposit ? "payment" : "service",
		}).map((line) => {
			const uz = uzByLineId.get(line.lineId);
			return uz
				? {
						...line,
						...(uz.ikpuCode17 ? { ikpuCode17: uz.ikpuCode17 } : {}),
						...(uz.packageCode ? { packageCode: uz.packageCode } : {}),
					}
				: line;
		});

		const receiptLines: AcquiringReceiptLineInput[] =
			input.receiptLinesOverride && input.receiptLinesOverride.length > 0
				? input.receiptLinesOverride.map((line) => {
						if (line.vatRate !== undefined) {
							return { ...line, vatRate: line.vatRate };
						}
						const fallbackPos = resolvePositionTaxation(profile, {
							fiscalCategory: input.isAdvanceDeposit
								? "advance_deposit"
								: "medical_service",
						});
						return { ...line, vatRate: fallbackPos.vatRate };
					})
				: baseReceiptLines;

		return {
			kind: "ready" as const,
			clinicCtx,
			taxSystem,
			allocatedLines: mixedSplit.lines,
			receiptLines,
			customerEmail: input.customerEmail ?? patientRow.email ?? undefined,
			customerPhone: input.customerPhone ?? patientRow.phone ?? undefined,
		};
	});

	if (preflight.kind === "deduplicated") {
		return {
			deduplicated: true,
			provider: input.provider,
			providerPaymentId: preflight.saga.providerOrderId ?? "",
			compositeOrderId: preflight.compositeOrderId,
			confirmationUrl: preflight.saga.slipText ?? "",
			...(preflight.saga.qrcId ? { qrcId: preflight.saga.qrcId } : {}),
			fiscalizationOwner: preflight.clinicCtx.fiscalizationOwner,
			fiscalReceiptTransmittedToProvider: isAcquirerFiscalizing(
				preflight.clinicCtx.fiscalizationOwner,
			),
			amountKopecks: BigInt(preflight.saga.amountKopecks),
			allocatedLines: [],
			sagaId: preflight.saga.id,
		};
	}

	// 2. External HTTP call strictly OUTSIDE any open PostgreSQL transaction
	const adapter = resolveAdapterFromDeps(preflight.clinicCtx, deps);
	const createdOrder = await adapter.createPaymentLink({
		organizationId: input.organizationId,
		invoiceId: input.invoiceId,
		patientId: input.patientId,
		idempotencyKeyUuidV7: input.idempotencyKeyUuidV7,
		orderNumber: input.idempotencyKeyUuidV7,
		amountKopecks: input.amountKopecks,
		currencyCode: input.currencyCode ?? "RUB",
		fiscalizationOwner: preflight.clinicCtx.fiscalizationOwner,
		taxSystem: preflight.taxSystem,
		description:
			input.description?.trim() || "Оплата стоматологических услуг",
		customerEmail: preflight.customerEmail,
		customerPhone: preflight.customerPhone,
		receiptLines: preflight.receiptLines,
		returnUrl: effectiveReturnUrl,
		failUrl: effectiveFailUrl,
		notificationUrl: effectiveNotificationUrl,
		preferSbpQr: input.preferSbpQr,
		metadata: {
			fiscalizationOwner: preflight.clinicCtx.fiscalizationOwner,
		},
	});

	const compositeOrderId = buildCompositeOrderId(
		input.provider,
		createdOrder.providerPaymentId,
	);

	// 3. Short WRITE TX: persist acquiring order + crash-safe payment saga
	const sagaRow = await txRunner.runWriteTx(async (tx) => {
		await acquireSberTxAdvisoryLock(tx, input.organizationId, compositeOrderId);

		await tx
			.insert(sberbankTransactions)
			.values({
				organizationId: input.organizationId,
				patientId: input.patientId,
				visitId: input.visitId ?? null,
				documentId: input.invoiceId ?? null,
				invoiceId: input.invoiceId ?? null,
				orderId: compositeOrderId,
				amountKopecks: input.amountKopecks,
				status: "pending",
			})
			.onConflictDoNothing({
				target: [
					sberbankTransactions.organizationId,
					sberbankTransactions.orderId,
				],
			});

		const [insertedSaga] = await tx
			.insert(paymentExecutionSagas)
			.values({
				organizationId: input.organizationId,
				patientId: input.patientId,
				invoiceId: input.invoiceId ?? null,
				visitId: input.visitId ?? null,
				clientMutationId: input.idempotencyKeyUuidV7,
				operationKind: "sale",
				paymentChannel: input.preferSbpQr
					? `${input.provider}_sbp`
					: input.provider,
				amountKopecks: input.amountKopecks,
				state: "TERMINAL_PENDING",
				providerOrderId: createdOrder.providerPaymentId,
				qrcId: createdOrder.qrcId ?? null,
				slipText: createdOrder.confirmationUrl,
				lastError: mergeSagaLastErrorPreservingOwner(
					null,
					null,
					preflight.clinicCtx.fiscalizationOwner,
				),
				expiresAt: createdOrder.expiresAtIso
					? new Date(createdOrder.expiresAtIso)
					: new Date(Date.now() + 900_000),
			})
			.onConflictDoNothing({
				target: [
					paymentExecutionSagas.organizationId,
					paymentExecutionSagas.clientMutationId,
				],
			})
			.returning();

		if (insertedSaga) {
			return insertedSaga;
		}

		const [existing] = await tx
			.select()
			.from(paymentExecutionSagas)
			.where(
				and(
					eq(paymentExecutionSagas.organizationId, input.organizationId),
					eq(paymentExecutionSagas.clientMutationId, input.idempotencyKeyUuidV7),
				),
			)
			.limit(1);
		if (!existing) {
			throw new AcquiringGatewayError(
				input.provider,
				"ACQUIRING_INVALID_RESPONSE",
				"Не удалось сохранить платёжную сессию эквайринга.",
				500,
			);
		}
		return existing;
	});

	return {
		deduplicated: false,
		provider: input.provider,
		providerPaymentId: createdOrder.providerPaymentId,
		compositeOrderId,
		confirmationUrl: createdOrder.confirmationUrl,
		...(createdOrder.qrPayload ? { qrPayload: createdOrder.qrPayload } : {}),
		...(createdOrder.qrcId ? { qrcId: createdOrder.qrcId } : {}),
		fiscalizationOwner: preflight.clinicCtx.fiscalizationOwner,
		fiscalReceiptTransmittedToProvider:
			createdOrder.fiscalReceiptTransmittedToProvider,
		amountKopecks: input.amountKopecks,
		allocatedLines: preflight.allocatedLines,
		sagaId: sagaRow.id,
	};
}

/**
 * 2. Checks live payment status from provider strictly outside PG TX.
 */
export async function getAcquiringPaymentStatusService(
	txRunner: Pick<AcquiringTxRunner, "runReadTx">,
	params: {
		readonly organizationId: string;
		readonly provider: AcquiringProviderCode;
		readonly providerPaymentId: string;
	},
	deps: AcquiringServiceDeps = {},
): Promise<AcquiringPaymentStatusResult> {
	const rawPaymentId = stripProviderPrefix(
		params.provider,
		params.providerPaymentId,
	);
	const clinicCtx = await txRunner.runReadTx((tx) =>
		deps.resolveClinicContext
			? deps.resolveClinicContext(tx, params.organizationId, params.provider)
			: loadClinicAcquiringContextInTx(tx, params.organizationId, params.provider, {
					transport: deps.transport,
				}),
	);

	const adapter = resolveAdapterFromDeps(clinicCtx, deps);
	return adapter.checkPaymentStatus({
		organizationId: params.organizationId,
		providerPaymentId: rawPaymentId,
	});
}

/**
 * 3. Executes full or partial refund strictly outside PG TX, then updates ledger atomically:
 * - Uses `allocatePartialRefundBigInt` for monotonic line/VAT refund breakdown
 * - Preserves `status: "refunded"` (never `"draft"`)
 * - Never touches physical cash drawer `"main"`
 * - Enqueues KKT `income_return` ONLY when `fiscalizationOwner === "local_kkt"`
 */
export async function refundAcquiringPaymentService(
	txRunner: AcquiringTxRunner,
	input: RefundAcquiringPaymentInput,
	deps: AcquiringServiceDeps = {},
): Promise<RefundAcquiringPaymentOutput> {
	assertPositiveKopecksBigInt(input.refundKopecks, "refundKopecks");
	const rawPaymentId = stripProviderPrefix(
		input.provider,
		input.providerPaymentId,
	);
	const compositeOrderId = buildCompositeOrderId(input.provider, rawPaymentId);
	const paymentMutationId = `acquiring:${compositeOrderId}`;
	const refundClientMutationId = `acquiring:${compositeOrderId}:refund:${input.idempotencyKeyUuidV7}`;
	const refundDate = new Date();

	// 1. Short WRITE TX: lock order, verify open period (B3-B), check alreadyRefunded + pending sagas, reserve pending refund saga
	const preflight = await txRunner.runWriteTx(async (tx) => {
		await acquireSberTxAdvisoryLock(tx, input.organizationId, compositeOrderId);

		const [txRow] = await tx
			.select()
			.from(sberbankTransactions)
			.where(
				and(
					eq(sberbankTransactions.organizationId, input.organizationId),
					eq(sberbankTransactions.orderId, compositeOrderId),
				),
			)
			.orderBy(asc(sberbankTransactions.id))
			.for("update")
			.limit(1);

		const [origPayment] = await tx
			.select()
			.from(payments)
			.where(
				and(
					eq(payments.organizationId, input.organizationId),
					eq(payments.clientMutationId, paymentMutationId),
				),
			)
			.orderBy(asc(payments.id))
			.for("update")
			.limit(1);

		const orderSagas = await tx
			.select()
			.from(paymentExecutionSagas)
			.where(
				and(
					eq(paymentExecutionSagas.organizationId, input.organizationId),
					eq(paymentExecutionSagas.providerOrderId, rawPaymentId),
				),
			)
			.orderBy(asc(paymentExecutionSagas.id))
			.for("update");
		const sagaRow = orderSagas.find((s) => isSaleSagaRow(s));

		if (!txRow && !origPayment) {
			throw new AcquiringGatewayError(
				input.provider,
				"ACQUIRING_INVALID_RESPONSE",
				`Платёж ${rawPaymentId} не найден в клинике.`,
				404,
			);
		}

		try {
			await assertAccountingPeriodOpen(tx, input.organizationId, refundDate);
		} catch (err: unknown) {
			if (err instanceof AccountingPeriodClosedError) {
				throw new AcquiringGatewayError(
					input.provider,
					"ACQUIRING_PERIOD_CLOSED",
					err.message,
					409,
					false,
				);
			}
			throw err;
		}

		const sagaOwnerHint =
			readFiscalizationOwnerFromPaymentReceipt(origPayment?.fiscalReceipt) ??
			parseFiscalizationOwnerFromSagaLastError(sagaRow?.lastError);

		const clinicCtx = deps.resolveClinicContext
			? await deps.resolveClinicContext(
					tx,
					input.organizationId,
					input.provider,
					input.fiscalizationOwnerOverride ?? sagaOwnerHint,
				)
			: await loadClinicAcquiringContextInTx(
					tx,
					input.organizationId,
					input.provider,
					{
						fiscalizationOwnerOverride:
							input.fiscalizationOwnerOverride ?? sagaOwnerHint,
						transport: deps.transport,
					},
				);

		const origAmountKop = parseStrictKopecksBigInt(
			origPayment?.amountKopecks ?? txRow?.amountKopecks ?? 0,
			"acquiring.origAmountKopecks",
			{ allowNegative: false },
		);
		if (origAmountKop <= 0n) {
			throw new AcquiringGatewayError(
				input.provider,
				"ACQUIRING_AMOUNT_MISMATCH",
				"Некорректная исходная сумма платежа для возврата.",
				400,
			);
		}

		const existingSameKeySaga = orderSagas.find(
			(s) =>
				s.operationKind === "refund" &&
				s.clientMutationId === refundClientMutationId,
		);

		const { alreadyRefundedKop: rawAlreadyRefundedKop } =
			await sumAlreadyRefundedKopecksInTx(tx, {
				organizationId: input.organizationId,
				compositeOrderId,
				origPaymentId: origPayment?.id,
			});
		let alreadyRefundedKop = rawAlreadyRefundedKop;
		if (
			alreadyRefundedKop === 0n &&
			(origPayment?.status === "refunded" ||
				txRow?.status.toLowerCase() === "refunded")
		) {
			alreadyRefundedKop = origAmountKop;
		}

		if (existingSameKeySaga) {
			if (
				existingSameKeySaga.state === "COMPLETED" ||
				existingSameKeySaga.state === "LEDGER_COMMITTED"
			) {
				return {
					kind: "deduplicated" as const,
					providerRefundId:
						existingSameKeySaga.providerTrxId ?? input.idempotencyKeyUuidV7,
					isFullRefund: alreadyRefundedKop >= origAmountKop,
					fiscalizationOwner: clinicCtx.fiscalizationOwner,
					fiscalReceiptTransmittedToProvider: isAcquirerFiscalizing(
						clinicCtx.fiscalizationOwner,
					),
				};
			}
			if (existingSameKeySaga.state === "TERMINAL_DECLINED") {
				throw new AcquiringGatewayError(
					input.provider,
					"ACQUIRING_HTTP_ERROR",
					"Предыдущая попытка возврата по этому ключу была отклонена банком. Создайте новую попытку.",
					409,
					false,
				);
			}
			throw new AcquiringGatewayError(
				input.provider,
				"ACQUIRING_AMOUNT_MISMATCH",
				"Возврат по этому запросу уже выполняется или ожидает сверки с банком.",
				409,
				true,
			);
		}

		let pendingRefundKop = 0n;
		for (const s of orderSagas) {
			if (s.operationKind !== "refund") continue;
			if (!PENDING_REFUND_SAGA_STATES.has(s.state)) continue;
			pendingRefundKop += parseStrictKopecksBigInt(
				s.amountKopecks,
				"paymentExecutionSagas.amountKopecks",
				{ allowNegative: false },
			);
		}

		const remainingKop = origAmountKop - alreadyRefundedKop - pendingRefundKop;
		if (remainingKop <= 0n || input.refundKopecks > remainingKop) {
			throw new AcquiringGatewayError(
				input.provider,
				"ACQUIRING_AMOUNT_MISMATCH",
				pendingRefundKop > 0n
					? `Сумма возврата (${input.refundKopecks.toString()}) превышает доступный остаток (${remainingKop.toString()}) с учётом выполняемых возвратов (${pendingRefundKop.toString()}).`
					: `Сумма возврата (${input.refundKopecks.toString()}) превышает доступный остаток (${remainingKop.toString()}).`,
				409,
			);
		}

		const patientId = origPayment?.patientId ?? txRow?.patientId ?? "";
		if (!patientId) {
			throw new AcquiringGatewayError(
				input.provider,
				"ACQUIRING_INVALID_RESPONSE",
				"Не найден пациент исходного платежа для резервирования возврата.",
				409,
			);
		}

		const profile = await resolveClinicTaxProfile(tx, input.organizationId, null);
		const taxPosition = resolvePositionTaxation(profile, { fiscalCategory: "medical_service" });
		const refundPlan = allocatePartialRefundBigInt(
			[
				{
					lineId: origPayment?.id ?? compositeOrderId,
					vatRate: taxPosition.vatRate,
					paidTenders: {
						cashKopecks: 0n,
						cardKopecks: origPayment?.method === "online" ? 0n : origAmountKop,
						sbpKopecks: origPayment?.method === "online" ? origAmountKop : 0n,
						advanceKopecks: 0n,
						creditKopecks: 0n,
					},
					alreadyRefundedTenders: {
						cashKopecks: 0n,
						cardKopecks:
							origPayment?.method === "online" ? 0n : alreadyRefundedKop,
						sbpKopecks:
							origPayment?.method === "online" ? alreadyRefundedKop : 0n,
						advanceKopecks: 0n,
						creditKopecks: 0n,
					},
				},
			],
			input.refundKopecks,
		);

		const refundLines: AcquiringReceiptLineInput[] = refundPlan.lines.map(
			(line) => ({
				lineId: line.lineId,
				name: input.reason.slice(0, 128) || "Возврат оплаты",
				quantity: 1n,
				unitPriceKopecks: line.refundTotalKopecks,
				netKopecks: line.refundTotalKopecks,
				vatRate: line.vatRate,
				paymentSubject: "service",
				paymentMethod: "full_payment",
			}),
		);

		let customerEmail: string | undefined;
		let customerPhone: string | undefined;
		if (isAcquirerFiscalizing(clinicCtx.fiscalizationOwner)) {
			const [patientContact] = await tx
				.select({ email: patients.email, phone: patients.phone })
				.from(patients)
				.where(
					and(
						eq(patients.organizationId, input.organizationId),
						eq(patients.id, patientId),
					),
				)
				.limit(1);
			customerEmail = patientContact?.email?.trim() || undefined;
			customerPhone = patientContact?.phone?.trim() || undefined;
		}

		const [reservedSaga] = await tx
			.insert(paymentExecutionSagas)
			.values({
				organizationId: input.organizationId,
				patientId,
				invoiceId: origPayment?.invoiceId ?? txRow?.invoiceId ?? null,
				visitId: origPayment?.visitId ?? txRow?.visitId ?? null,
				clientMutationId: refundClientMutationId,
				operationKind: "refund",
				paymentChannel: `${input.provider}_refund`,
				amountKopecks: input.refundKopecks,
				state: "TERMINAL_PENDING",
				providerOrderId: rawPaymentId,
				paymentId: origPayment?.id ?? null,
				lastError: mergeSagaLastErrorPreservingOwner(
					sagaRow?.lastError,
					null,
					clinicCtx.fiscalizationOwner,
				),
				expiresAt: new Date(refundDate.getTime() + 900_000),
			})
			.onConflictDoNothing({
				target: [
					paymentExecutionSagas.organizationId,
					paymentExecutionSagas.clientMutationId,
				],
			})
			.returning({ id: paymentExecutionSagas.id });

		if (!reservedSaga) {
			throw new AcquiringGatewayError(
				input.provider,
				"ACQUIRING_AMOUNT_MISMATCH",
				"Параллельный запрос уже зарезервировал возврат по этому ключу.",
				409,
				true,
			);
		}

		return {
			kind: "ready" as const,
			reservedSagaId: reservedSaga.id,
			patientId,
			txRow,
			origPayment,
			sagaRow,
			clinicCtx,
			taxSystem: mapTaxSystem(profile.taxSystem),
			vatRate: taxPosition.vatRate,
			origAmountKop,
			alreadyRefundedKop,
			refundLines,
			customerEmail,
			customerPhone,
		};
	});

	if (preflight.kind === "deduplicated") {
		return {
			provider: input.provider,
			providerPaymentId: rawPaymentId,
			providerRefundId: preflight.providerRefundId,
			status: "succeeded",
			refundKopecks: input.refundKopecks,
			isFullRefund: preflight.isFullRefund,
			fiscalizationOwner: preflight.fiscalizationOwner,
			fiscalReceiptTransmittedToProvider:
				preflight.fiscalReceiptTransmittedToProvider,
		};
	}

	const markRefundSagaState = async (
		nextState: "TERMINAL_DECLINED" | "NEEDS_MANUAL_RECONCILIATION",
		errorMessage: string,
		providerTrxId?: string,
	): Promise<void> => {
		try {
			await txRunner.runWriteTx(async (tx) => {
				await tx
					.update(paymentExecutionSagas)
					.set({
						state: nextState,
						...(providerTrxId ? { providerTrxId } : {}),
						lastError: mergeSagaLastErrorPreservingOwner(
							preflight.sagaRow?.lastError,
							errorMessage,
							preflight.clinicCtx.fiscalizationOwner,
						),
						updatedAt: new Date(),
					})
					.where(
						and(
							eq(paymentExecutionSagas.organizationId, input.organizationId),
							eq(paymentExecutionSagas.id, preflight.reservedSagaId),
						),
					);
			});
		} catch (sagaErr: unknown) {
			logger.warn(
				{
					organizationId: input.organizationId,
					reservedSagaId: preflight.reservedSagaId,
					err: safeLogError(sagaErr),
				},
				"Failed to update acquiring refund saga status after bank error",
			);
		}
	};

	// 2. External HTTP call strictly OUTSIDE PG TX with the same idempotencyKeyUuidV7
	const adapter = resolveAdapterFromDeps(preflight.clinicCtx, deps);
	let refundRes;
	try {
		refundRes = await adapter.refundPayment({
			organizationId: input.organizationId,
			providerPaymentId: rawPaymentId,
			idempotencyKeyUuidV7: input.idempotencyKeyUuidV7,
			refundKopecks: input.refundKopecks,
			originalAmountKopecks: preflight.origAmountKop,
			currencyCode: "RUB",
			fiscalizationOwner: preflight.clinicCtx.fiscalizationOwner,
			taxSystem: preflight.taxSystem,
			...(preflight.customerEmail ? { customerEmail: preflight.customerEmail } : {}),
			...(preflight.customerPhone ? { customerPhone: preflight.customerPhone } : {}),
			refundItems: preflight.refundLines,
			reason: input.reason,
			qrcId: preflight.sagaRow?.qrcId ?? undefined,
			originalTrxId: preflight.sagaRow?.providerTrxId ?? rawPaymentId,
		});
	} catch (err: unknown) {
		const isDefinitiveClientReject =
			err instanceof AcquiringGatewayError &&
			err.statusCode >= 400 &&
			err.statusCode < 500 &&
			!err.retryable;
		await markRefundSagaState(
			isDefinitiveClientReject
				? "TERMINAL_DECLINED"
				: "NEEDS_MANUAL_RECONCILIATION",
			err instanceof Error ? err.message : String(err),
		);
		throw err;
	}

	if (refundRes.status === "rejected") {
		await markRefundSagaState(
			"TERMINAL_DECLINED",
			refundRes.message,
			refundRes.providerRefundId,
		);
		throw new AcquiringGatewayError(
			input.provider,
			"ACQUIRING_HTTP_ERROR",
			refundRes.message,
			502,
		);
	}

	if (refundRes.status === "pending") {
		// Async bank refund (e.g. T-Bank REFUNDING / Tochka ON-REFUND / Payme state 21): keep saga TERMINAL_PENDING
		// so cumulative balance guards block over-refunding until final webhook/reconciliation confirms.
		let persisted = false;
		let lastPersistErr: unknown;
		for (let attempt = 1; attempt <= 2; attempt += 1) {
			try {
				await txRunner.runWriteTx(async (tx) => {
					await tx
						.update(paymentExecutionSagas)
						.set({
							state: "TERMINAL_PENDING",
							providerTrxId: refundRes.providerRefundId,
							lastError: mergeSagaLastErrorPreservingOwner(
								preflight.sagaRow?.lastError,
								refundRes.message,
								preflight.clinicCtx.fiscalizationOwner,
							),
							updatedAt: new Date(),
						})
						.where(
							and(
								eq(paymentExecutionSagas.organizationId, input.organizationId),
								eq(paymentExecutionSagas.id, preflight.reservedSagaId),
							),
						);
				});
				persisted = true;
				break;
			} catch (sagaErr: unknown) {
				lastPersistErr = sagaErr;
				logger.warn(
					{
						organizationId: input.organizationId,
						reservedSagaId: preflight.reservedSagaId,
						providerRefundId: refundRes.providerRefundId,
						attempt,
						err: safeLogError(sagaErr),
					},
					"Failed to persist pending acquiring refund providerRefundId on saga",
				);
			}
		}
		if (!persisted) {
			logger.error(
				{
					organizationId: input.organizationId,
					reservedSagaId: preflight.reservedSagaId,
					provider: input.provider,
					providerRefundId: refundRes.providerRefundId,
					needsReconciliation: true,
					err: safeLogError(lastPersistErr),
				},
				"Exhausted retries persisting pending acquiring refund providerRefundId; escalating 503 needsReconciliation",
			);
			throw new AcquiringGatewayError(
				input.provider,
				"ACQUIRING_HTTP_ERROR",
				`Банк принял возврат (${refundRes.providerRefundId}) в обработку, но сохранить номер возврата не удалось. Требуется ручная сверка с банком.`,
				503,
				true,
				true,
			);
		}
		return {
			provider: input.provider,
			providerPaymentId: rawPaymentId,
			providerRefundId: refundRes.providerRefundId,
			status: "pending",
			refundKopecks: input.refundKopecks,
			isFullRefund: false,
			fiscalizationOwner: preflight.clinicCtx.fiscalizationOwner,
			fiscalReceiptTransmittedToProvider:
				refundRes.fiscalReceiptTransmittedToProvider,
		};
	}

	// 3. Short WRITE TX: re-lock, re-check cumulative sum & providerRefundId dedup, recompute isFullRefund, commit atomically
	const commitResult = await txRunner.runWriteTx(async (tx) => {
		await acquireSberTxAdvisoryLock(tx, input.organizationId, compositeOrderId);

		const [lockedTx] = await tx
			.select()
			.from(sberbankTransactions)
			.where(
				and(
					eq(sberbankTransactions.organizationId, input.organizationId),
					eq(sberbankTransactions.orderId, compositeOrderId),
				),
			)
			.orderBy(asc(sberbankTransactions.id))
			.for("update")
			.limit(1);

		const [lockedOrigPayment] = await tx
			.select()
			.from(payments)
			.where(
				and(
					eq(payments.organizationId, input.organizationId),
					eq(payments.clientMutationId, paymentMutationId),
				),
			)
			.orderBy(asc(payments.id))
			.for("update")
			.limit(1);

		const effectiveTx = lockedTx ?? preflight.txRow;
		const effectiveOrigPayment = lockedOrigPayment ?? preflight.origPayment;
		const patientId =
			effectiveOrigPayment?.patientId ?? effectiveTx?.patientId ?? preflight.patientId;
		const visitId =
			effectiveOrigPayment?.visitId ?? effectiveTx?.visitId ?? null;
		const invoiceId =
			effectiveOrigPayment?.invoiceId ?? effectiveTx?.invoiceId ?? null;
		const paymentMethod =
			effectiveOrigPayment?.method === "online" ? "online" : "card";

		const priorSummary = await sumAlreadyRefundedKopecksInTx(tx, {
			organizationId: input.organizationId,
			compositeOrderId,
			origPaymentId: effectiveOrigPayment?.id,
			targetProviderRefundId: refundRes.providerRefundId,
			targetClientMutationId: refundClientMutationId,
		});

		if (priorSummary.matchedRefundRow) {
			await tx
				.update(paymentExecutionSagas)
				.set({
					state: "COMPLETED",
					providerTrxId: refundRes.providerRefundId,
					paymentId: priorSummary.matchedRefundRow.id,
					lastError: mergeSagaLastErrorPreservingOwner(
						preflight.sagaRow?.lastError,
						null,
						preflight.clinicCtx.fiscalizationOwner,
					),
					updatedAt: refundDate,
				})
				.where(
					and(
						eq(paymentExecutionSagas.organizationId, input.organizationId),
						eq(paymentExecutionSagas.id, preflight.reservedSagaId),
					),
				);
			const dedupIsFull = priorSummary.alreadyRefundedKop >= preflight.origAmountKop;
			if (dedupIsFull && refundRes.status === "succeeded") {
				if (effectiveTx) {
					await tx
						.update(sberbankTransactions)
						.set({ status: "refunded", updatedAt: refundDate })
						.where(
							and(
								eq(sberbankTransactions.id, effectiveTx.id),
								eq(sberbankTransactions.organizationId, input.organizationId),
							),
						);
				}
				if (effectiveOrigPayment) {
					await tx
						.update(payments)
						.set({
							status: "refunded",
							fiscalReceipt: sql`jsonb_set(coalesce(${payments.fiscalReceipt}, '{}'::jsonb), '{refundedInPlace}', 'true'::jsonb)`,
							updatedAt: refundDate,
						})
						.where(
							and(
								eq(payments.id, effectiveOrigPayment.id),
								eq(payments.organizationId, input.organizationId),
							),
						);
				}
				const resolvedOrderIds = [compositeOrderId, rawPaymentId];
				if (effectiveTx?.orderId) resolvedOrderIds.push(effectiveTx.orderId);
				if (effectiveTx?.id) resolvedOrderIds.push(effectiveTx.id);
				await resolveDuplicatePaymentAlertInTx(tx, {
					organizationId: input.organizationId,
					invoiceId,
					orderIds: resolvedOrderIds,
					resolutionNote: `Полный возврат эквайринга (${input.provider}) подтверждён — задача закрыта (${rawPaymentId})`,
				});
			}
			return {
				isFullRefund: dedupIsFull,
			};
		}

		let alreadyRefundedNowKop = priorSummary.alreadyRefundedKop;
		if (
			alreadyRefundedNowKop === 0n &&
			(effectiveOrigPayment?.status === "refunded" ||
				effectiveTx?.status.toLowerCase() === "refunded")
		) {
			alreadyRefundedNowKop = preflight.origAmountKop;
		}
		if (alreadyRefundedNowKop + input.refundKopecks > preflight.origAmountKop) {
			await tx
				.update(paymentExecutionSagas)
				.set({
					state: "NEEDS_MANUAL_RECONCILIATION",
					providerTrxId: refundRes.providerRefundId,
					lastError: mergeSagaLastErrorPreservingOwner(
						preflight.sagaRow?.lastError,
						`Cumulative refund overflow on commit: already=${alreadyRefundedNowKop.toString()}, new=${input.refundKopecks.toString()}, orig=${preflight.origAmountKop.toString()}`,
						preflight.clinicCtx.fiscalizationOwner,
					),
					updatedAt: refundDate,
				})
				.where(
					and(
						eq(paymentExecutionSagas.organizationId, input.organizationId),
						eq(paymentExecutionSagas.id, preflight.reservedSagaId),
					),
				);
			throw new AcquiringGatewayError(
				input.provider,
				"ACQUIRING_AMOUNT_MISMATCH",
				`Сумма возврата (${input.refundKopecks.toString()}) превышает остаток (${(preflight.origAmountKop - alreadyRefundedNowKop).toString()}) после параллельной операции.`,
				409,
			);
		}

		try {
			await assertAccountingPeriodOpen(tx, input.organizationId, refundDate);
		} catch (err: unknown) {
			if (err instanceof AccountingPeriodClosedError) {
				await tx
					.update(paymentExecutionSagas)
					.set({
						state: "NEEDS_MANUAL_RECONCILIATION",
						providerTrxId: refundRes.providerRefundId,
						lastError: mergeSagaLastErrorPreservingOwner(
							preflight.sagaRow?.lastError,
							err.message,
							preflight.clinicCtx.fiscalizationOwner,
						),
						updatedAt: refundDate,
					})
					.where(
						and(
							eq(paymentExecutionSagas.organizationId, input.organizationId),
							eq(paymentExecutionSagas.id, preflight.reservedSagaId),
						),
					);
				throw new AcquiringGatewayError(
					input.provider,
					"ACQUIRING_PERIOD_CLOSED",
					err.message,
					409,
					false,
				);
			}
			throw err;
		}

		const isFullRefund =
			alreadyRefundedNowKop + input.refundKopecks >= preflight.origAmountKop;

		if (isFullRefund && effectiveTx) {
			await tx
				.update(sberbankTransactions)
				.set({ status: "refunded", updatedAt: refundDate })
				.where(
					and(
						eq(sberbankTransactions.id, effectiveTx.id),
						eq(sberbankTransactions.organizationId, input.organizationId),
					),
				);
		}

		const refTag = effectiveOrigPayment
			? `[ref:${effectiveOrigPayment.id}]`
			: "";

		const [insertedRefund] = patientId
			? await tx
					.insert(payments)
					.values({
						organizationId: input.organizationId,
						patientId,
						visitId,
						documentId: invoiceId ?? effectiveTx?.documentId ?? null,
						parentPaymentId: effectiveOrigPayment?.id ?? null,
						invoiceId: invoiceId && isValidUuid(invoiceId) ? invoiceId : null,
						method: paymentMethod,
						status: "refunded",
						amountKopecks: -input.refundKopecks,
						paidAt: refundDate,
						clientMutationId: refundClientMutationId,
						fiscalReceipt: {
							operationType: "income_return",
							calculationMethod: "full_payment",
							calculationSubject: "service",
							provider: input.provider,
							providerRefundId: refundRes.providerRefundId,
							fiscalizationOwner: preflight.clinicCtx.fiscalizationOwner,
						},
						note: `Возврат эквайринга ${input.provider} (${rawPaymentId}): ${input.reason} ${refTag}`.trim(),
					})
					.onConflictDoNothing({
						target: [payments.organizationId, payments.clientMutationId],
					})
					.returning()
			: [undefined];

		if (isFullRefund && effectiveOrigPayment) {
			await tx
				.update(payments)
				.set({
					status: "refunded",
					fiscalReceipt: sql`jsonb_set(coalesce(${payments.fiscalReceipt}, '{}'::jsonb), '{refundedInPlace}', 'true'::jsonb)`,
					updatedAt: refundDate,
				})
				.where(
					and(
						eq(payments.id, effectiveOrigPayment.id),
						eq(payments.organizationId, input.organizationId),
					),
				);
		}

		await tx
			.update(paymentExecutionSagas)
			.set({
				state: "COMPLETED",
				providerTrxId: refundRes.providerRefundId,
				paymentId: insertedRefund?.id ?? effectiveOrigPayment?.id ?? null,
				lastError: mergeSagaLastErrorPreservingOwner(
					preflight.sagaRow?.lastError,
					null,
					preflight.clinicCtx.fiscalizationOwner,
				),
				updatedAt: refundDate,
			})
			.where(
				and(
					eq(paymentExecutionSagas.organizationId, input.organizationId),
					eq(paymentExecutionSagas.id, preflight.reservedSagaId),
				),
			);

		if (insertedRefund && patientId) {
			await applyCashlessAcquiringBoxOnlyInTx(tx, {
				organizationId: input.organizationId,
				direction: "refund",
				amountKopecks: input.refundKopecks,
				paymentMethod,
				patientId,
				paymentId: insertedRefund.id,
				invoiceId,
				reasonText: `Возврат оплаты (${input.provider}, ${rawPaymentId})`,
				sourceTag: `${compositeOrderId}:refund:${input.idempotencyKeyUuidV7}`,
			});

			// Strict fiscal lock: enqueue local KKT return receipt ONLY if clinic owns fiscalization
			if (!isAcquirerFiscalizing(preflight.clinicCtx.fiscalizationOwner)) {
				const refundKopNum = safeBigIntToNumber(
					input.refundKopecks,
					"refundKopecks",
				);
				const refundFfd = FiscalReceiptFactory.buildFfd12Receipt({
					patientId,
					visitId: visitId ?? undefined,
					invoiceId: invoiceId ?? undefined,
					clientMutationId: refundClientMutationId,
					operationType: "income_return",
					taxationSystem: toFfd12TaxationSystem(preflight.taxSystem),
					cashierFullName: (await resolveEffectiveCashierFullName(tx, input.organizationId)) || "Автоматическая оплата (банк)",
					customerContact: "",
					electronicCardKopecks:
						paymentMethod === "card" ? refundKopNum : 0,
					sbpKopecks: paymentMethod === "online" ? refundKopNum : 0,
					totalKopecks: refundKopNum,
					items: [
						{
							name: input.reason || `Возврат оплаты (${input.provider})`,
							priceKopecks: refundKopNum,
							quantity: 1,
							amountKopecks: refundKopNum,
							subject: "service",
							method: "full_payment",
							vatRate: preflight.vatRate,
							measure: "piece",
						},
					],
				});
				await tx
					.insert(fiscalReceiptQueue)
					.values({
						organizationId: input.organizationId,
						paymentId: insertedRefund.id,
						visitId,
						clientMutationId: refundClientMutationId,
						receiptType: "income_return",
						status: "pending_print",
						payloadJson: {
							...refundFfd,
							clientMutationId: refundClientMutationId,
							provider: input.provider,
							providerPaymentId: rawPaymentId,
							providerRefundId: refundRes.providerRefundId,
						},
						retryCount: 0,
					})
					.onConflictDoNothing({
						target: [fiscalReceiptQueue.organizationId, fiscalReceiptQueue.clientMutationId],
					});
			}

			if (effectiveOrigPayment?.paidAt) {
				const doctorId = await resolveRefundDoctorIdInTx(
					tx,
					input.organizationId,
					visitId,
					invoiceId,
				);
				await createPayrollClawbackAdjustmentForClosedPeriodRefund(tx, {
					organizationId: input.organizationId,
					originalPaymentId: effectiveOrigPayment.id,
					refundPaymentId: insertedRefund.id,
					invoiceId,
					doctorId,
					originalPaidAt: new Date(effectiveOrigPayment.paidAt),
					refundDate,
					refundAmountKopecks: safeBigIntToNumber(
						input.refundKopecks,
						"refundKopecks",
					),
					reason: `Корректировка удержания комиссии при возврате эквайринга ${input.provider} (${rawPaymentId})`,
				});
			}
		}

		await reconcileAcquiringRefundInDb(tx, input.organizationId, {
			invoiceId,
			visitId,
		});

		if (isFullRefund && refundRes.status === "succeeded") {
			const resolvedOrderIds = [compositeOrderId, rawPaymentId];
			if (effectiveTx?.orderId) resolvedOrderIds.push(effectiveTx.orderId);
			if (effectiveTx?.id) resolvedOrderIds.push(effectiveTx.id);
			await resolveDuplicatePaymentAlertInTx(tx, {
				organizationId: input.organizationId,
				invoiceId,
				orderIds: resolvedOrderIds,
				resolutionNote: `Полный возврат эквайринга (${input.provider}) подтверждён — задача закрыта (${rawPaymentId})`,
			});
		}

		return { isFullRefund };
	});

	return {
		provider: input.provider,
		providerPaymentId: rawPaymentId,
		providerRefundId: refundRes.providerRefundId,
		status: refundRes.status,
		refundKopecks: input.refundKopecks,
		isFullRefund: commitResult.isFullRefund,
		fiscalizationOwner: preflight.clinicCtx.fiscalizationOwner,
		fiscalReceiptTransmittedToProvider:
			refundRes.fiscalReceiptTransmittedToProvider,
	};
}

function extractRawWebhookCandidatePaymentId(
	provider: AcquiringProviderCode,
	parsedBody: Record<string, unknown>,
	rawBodyBuffer: Buffer,
): string | undefined {
	if (provider === "tbank") {
		if (typeof parsedBody.PaymentId === "string" && parsedBody.PaymentId.trim()) {
			return parsedBody.PaymentId.trim();
		}
		if (typeof parsedBody.PaymentId === "number") {
			return String(parsedBody.PaymentId);
		}
		return readStringProp(parsedBody, "OrderId");
	}
	if (provider === "yookassa") {
		const obj = isPlainRecord(parsedBody.object) ? parsedBody.object : undefined;
		if (!obj) return undefined;
		return readStringProp(obj, "payment_id") ?? readStringProp(obj, "id");
	}
	if (provider === "alfa" || provider === "sberbank") {
		return readStringProp(parsedBody, "mdOrder") ?? readStringProp(parsedBody, "orderId");
	}
	if (provider === "stripe") {
		const dataObj = isPlainRecord(parsedBody.data) ? parsedBody.data : undefined;
		const obj = dataObj && isPlainRecord(dataObj.object) ? dataObj.object : undefined;
		if (!obj) return undefined;
		const eventType = readStringProp(parsedBody, "type") ?? "";
		return eventType === "charge.refunded"
			? readStringProp(obj, "payment_intent") ?? readStringProp(obj, "id")
			: readStringProp(obj, "id") ?? readStringProp(obj, "payment_intent");
	}
	if (provider === "kaspi") {
		return (
			readStringProp(parsedBody, "qrPaymentId") ??
			readStringProp(parsedBody, "transactionId") ??
			readStringProp(parsedBody, "id")
		);
	}
	if (provider === "payme") {
		const params = isPlainRecord(parsedBody.params) ? parsedBody.params : undefined;
		if (!params) return undefined;
		const account = isPlainRecord(params.account) ? params.account : undefined;
		return (
			readStringProp(params, "id") ??
			(account ? readStringProp(account, "order_id") : undefined)
		);
	}
	if (provider === "click") {
		const clickTransId = parsedBody.click_trans_id;
		if (typeof clickTransId === "string" && clickTransId.trim()) {
			return clickTransId.trim();
		}
		if (typeof clickTransId === "number") {
			return String(clickTransId);
		}
		return readStringProp(parsedBody, "merchant_trans_id");
	}
	// tochka: may arrive as JSON or JWS payload
	const dataObj = isPlainRecord(parsedBody.Data) ? parsedBody.Data : parsedBody;
	const direct =
		readStringProp(dataObj, "operationId") ?? readStringProp(dataObj, "qrcId");
	if (direct) return direct;

	const rawText = rawBodyBuffer.toString("utf8").trim();
	const parts = rawText.split(".");
	if (parts.length === 3 && parts[1]) {
		try {
			const decoded: unknown = JSON.parse(
				Buffer.from(parts[1], "base64url").toString("utf8"),
			);
			if (isPlainRecord(decoded)) {
				const inner = isPlainRecord(decoded.Data) ? decoded.Data : decoded;
				return (
					readStringProp(inner, "operationId") ??
					readStringProp(inner, "qrcId")
				);
			}
		} catch (err: unknown) {
			logger.warn(
				{ err: safeLogError(err) },
				"Failed to decode JWT payload in acquiring webhook extraction",
			);
			return undefined;
		}
	}
	return undefined;
}

/**
 * 4. Processes incoming provider webhook with strict crypto verification outside PG TX
 * and pessimistic locking + idempotency inside PG Write TX.
 */
export async function processAcquiringWebhookService(
	txRunnerFactory: (organizationId: string) => AcquiringTxRunner,
	input: ProcessAcquiringWebhookInput,
	deps: AcquiringServiceDeps & {
		readonly resolveOrganizationIdOverride?:
			| ((
					provider: AcquiringProviderCode,
					candidatePaymentId: string,
					parsedBody: Record<string, unknown>,
			  ) => Promise<string | null>)
			| undefined;
	} = {},
): Promise<ProcessAcquiringWebhookOutput> {
	const candidatePaymentId = extractRawWebhookCandidatePaymentId(
		input.provider,
		input.parsedBody,
		input.rawBodyBuffer,
	);
	if (!candidatePaymentId) {
		return {
			statusCode: 400,
			body: {
				error: "MissingPaymentId",
				message: "Идентификатор платежа отсутствует в уведомлении провайдера.",
			},
		};
	}

	const compositeCandidate = buildCompositeOrderId(
		input.provider,
		candidatePaymentId,
	);

	let organizationId: string | null = null;
	if (deps.resolveOrganizationIdOverride) {
		organizationId = await deps.resolveOrganizationIdOverride(
			input.provider,
			candidatePaymentId,
			input.parsedBody,
		);
	} else {
		const resComposite = await resolveSberOrderOrganizationId(compositeCandidate);
		if (resComposite.status === "ambiguous") {
			return {
				statusCode: 409,
				body: {
					error: "AmbiguousOrderId",
					message: "Обнаружено несколько транзакций с одинаковым идентификатором.",
				},
			};
		}
		if (resComposite.status === "found") {
			organizationId = resComposite.organizationId;
		} else {
			const resRaw = await resolveSberOrderOrganizationId(candidatePaymentId);
			if (resRaw.status === "ambiguous") {
				return {
					statusCode: 409,
					body: {
						error: "AmbiguousOrderId",
						message: "Обнаружено несколько транзакций с одинаковым идентификатором.",
					},
				};
			}
			if (resRaw.status === "found") {
				organizationId = resRaw.organizationId;
			}
		}
	}

	if (!organizationId) {
		return {
			statusCode: 404,
			body: {
				error: "TransactionNotFound",
				message: `Транзакция '${candidatePaymentId}' не найдена.`,
			},
		};
	}

	const txRunner = txRunnerFactory(organizationId);

	// 1. Short READ ONLY TX: resolve credentials & fiscalizationOwner before external verification
	const { clinicCtx, effectiveOwner } = await txRunner.runReadTx(async (tx) => {
		const orderSagas = await tx
			.select({
				operationKind: paymentExecutionSagas.operationKind,
				lastError: paymentExecutionSagas.lastError,
			})
			.from(paymentExecutionSagas)
			.where(
				and(
					eq(paymentExecutionSagas.organizationId, organizationId),
					eq(paymentExecutionSagas.providerOrderId, candidatePaymentId),
				),
			)
			.orderBy(asc(paymentExecutionSagas.id));
		const sagaRow = orderSagas.find((s) => isSaleSagaRow(s));

		const [existingOrigPayment] = await tx
			.select({ fiscalReceipt: payments.fiscalReceipt })
			.from(payments)
			.where(
				and(
					eq(payments.organizationId, organizationId),
					eq(payments.clientMutationId, `acquiring:${compositeCandidate}`),
				),
			)
			.limit(1);

		const ownerFromSaga =
			readFiscalizationOwnerFromPaymentReceipt(existingOrigPayment?.fiscalReceipt) ??
			parseFiscalizationOwnerFromSagaLastError(sagaRow?.lastError);

		const ctx = deps.resolveClinicContext
			? await deps.resolveClinicContext(
					tx,
					organizationId,
					input.provider,
					ownerFromSaga,
				)
			: await loadClinicAcquiringContextInTx(tx, organizationId, input.provider, {
					fiscalizationOwnerOverride: ownerFromSaga,
					transport: deps.transport,
				});

		return {
			clinicCtx: ctx,
			effectiveOwner: ownerFromSaga ?? ctx.fiscalizationOwner,
		};
	});

	// 2. Cryptographic & remote verification strictly OUTSIDE PG TX
	const adapter = resolveAdapterFromDeps(clinicCtx, deps);
	let verifiedEvent;
	try {
		verifiedEvent = await adapter.verifyAndParseWebhook({
			rawBodyBuffer: input.rawBodyBuffer,
			parsedBody: input.parsedBody,
			headers: input.headers,
			sourceIp: input.sourceIp,
			expectedOrganizationId: organizationId,
		});
	} catch (err: unknown) {
		if (err instanceof AcquiringWebhookVerificationError) {
			logger.warn(
				{
					provider: input.provider,
					organizationId,
					code: err.code,
					err: safeLogError(err),
				},
				"Rejected invalid acquiring webhook",
			);
			return {
				statusCode:
					err.statusCode === 403
						? 403
						: err.code === "ACQUIRING_AMOUNT_MISMATCH"
							? 400
							: 401,
				body: {
					error: err.code,
					message: err.message,
				},
			};
		}
		throw err;
	}

	const compositeOrderId = buildCompositeOrderId(
		input.provider,
		verifiedEvent.providerPaymentId,
	);
	const paymentMutationId = `acquiring:${compositeOrderId}`;

	// 3. Short WRITE TX: lock rows deterministically & commit idempotently
	return await txRunner.runWriteTx(async (tx) => {
		await acquireSberTxAdvisoryLock(tx, organizationId, compositeOrderId);

		const [lockedTx] = await tx
			.select()
			.from(sberbankTransactions)
			.where(
				and(
					eq(sberbankTransactions.organizationId, organizationId),
					or(
						eq(sberbankTransactions.orderId, compositeOrderId),
						eq(sberbankTransactions.orderId, verifiedEvent.providerPaymentId),
					),
				),
			)
			.orderBy(asc(sberbankTransactions.id))
			.for("update")
			.limit(1);

		if (!lockedTx) {
			return {
				statusCode: 404,
				body: {
					error: "TransactionNotFound",
					message: "Транзакция не найдена в контексте клиники.",
				},
			};
		}

		const orderSagas = await tx
			.select()
			.from(paymentExecutionSagas)
			.where(
				and(
					eq(paymentExecutionSagas.organizationId, organizationId),
					eq(
						paymentExecutionSagas.providerOrderId,
						verifiedEvent.providerPaymentId,
					),
				),
			)
			.orderBy(asc(paymentExecutionSagas.id))
			.for("update");
		const lockedSaga = orderSagas.find((s) => isSaleSagaRow(s));

		const [lockedPayment] = await tx
			.select()
			.from(payments)
			.where(
				and(
					eq(payments.organizationId, organizationId),
					eq(payments.clientMutationId, paymentMutationId),
				),
			)
			.orderBy(asc(payments.id))
			.for("update")
			.limit(1);

		const expectedKop = BigInt(lockedTx.amountKopecks);
		if (
			verifiedEvent.eventType === "succeeded" &&
			verifiedEvent.amountKopecks !== expectedKop
		) {
			logger.warn(
				{
					provider: input.provider,
					organizationId,
					orderId: compositeOrderId,
					expectedKopecks: expectedKop.toString(),
					receivedKopecks: verifiedEvent.amountKopecks.toString(),
				},
				"Rejected acquiring webhook: paid amount mismatch against registered order",
			);
			return {
				statusCode: 400,
				body: {
					error: "AmountMismatch",
					message: "Сумма в уведомлении не совпадает с суммой зарегистрированного заказа.",
				},
			};
		}

		const isSbp = Boolean(lockedSaga?.paymentChannel.endsWith("_sbp"));
		const paymentMethod = isSbp ? "online" : "card";
		const lockedTxStatusLower = lockedTx.status.toLowerCase();
		const isTerminalDeclined =
			lockedTxStatusLower === "failed" ||
			lockedTxStatusLower === "canceled" ||
			lockedTxStatusLower === "cancelled" ||
			lockedSaga?.state === "TERMINAL_DECLINED";

		if (
			verifiedEvent.eventType === "refunded" ||
			verifiedEvent.eventType === "partial_refunded"
		) {
			if (isTerminalDeclined) {
				return {
					statusCode: 200,
					body: {
						success: true,
						processed: false,
						reason: "already_canceled",
						status: lockedTx.status,
					},
				};
			}

			if (
				lockedTxStatusLower === "refunded" ||
				lockedPayment?.status === "refunded"
			) {
				return {
					statusCode: 200,
					body: {
						success: true,
						processed: false,
						reason: "already_refunded",
						status: "refunded",
					},
				};
			}

			const refundKop =
				verifiedEvent.refundedKopecks !== undefined
					? verifiedEvent.refundedKopecks
					: verifiedEvent.amountKopecks > 0n
						? verifiedEvent.amountKopecks
						: verifiedEvent.eventType === "refunded"
							? expectedKop
							: 0n;
			if (refundKop <= 0n || refundKop > expectedKop) {
				logger.warn(
					{
						provider: input.provider,
						organizationId,
						orderId: compositeOrderId,
						expectedKopecks: expectedKop.toString(),
						refundKopecks: refundKop.toString(),
					},
					"Rejected acquiring refund webhook: refund amount out of bounds",
				);
				return {
					statusCode: 400,
					body: {
						error: "AmountMismatch",
						message: "Сумма возврата в уведомлении превышает сумму заказа или некорректна.",
					},
				};
			}

			const refundMutationId = buildWebhookRefundMutationId({
				compositeOrderId,
				refundKop,
				eventType: verifiedEvent.eventType,
				providerRefundId: verifiedEvent.providerRefundId,
				parsedBody: input.parsedBody,
				headers: input.headers,
			});
			const explicitWebhookRefundId = verifiedEvent.providerRefundId?.trim() || undefined;
			const [existingWebhookRefund] = await tx
				.select({ id: payments.id })
				.from(payments)
				.where(
					and(
						eq(payments.organizationId, organizationId),
						eq(payments.clientMutationId, refundMutationId),
					),
				)
				.limit(1);
			const closeMatchingPendingRefundSagasInTx = async (
				matchedPaymentRowId: string | undefined,
			): Promise<void> => {
				const pendingRefundSagas = orderSagas.filter(
					(s) => s.operationKind === "refund" && PENDING_REFUND_SAGA_STATES.has(s.state),
				);
				if (pendingRefundSagas.length === 0) return;
				const matchedSaga = explicitWebhookRefundId
					? pendingRefundSagas.find((s) => s.providerTrxId === explicitWebhookRefundId) ??
						pendingRefundSagas.find(
							(s) =>
								!s.providerTrxId &&
								parseStrictKopecksBigInt(
									s.amountKopecks,
									"paymentExecutionSagas.amountKopecks",
									{ allowNegative: false },
								) === refundKop,
						)
					: pendingRefundSagas.find(
							(s) =>
								parseStrictKopecksBigInt(
									s.amountKopecks,
									"paymentExecutionSagas.amountKopecks",
									{ allowNegative: false },
								) === refundKop,
						);
				if (!matchedSaga) return;
				await tx
					.update(paymentExecutionSagas)
					.set({
						state: "COMPLETED",
						...(explicitWebhookRefundId
							? { providerTrxId: explicitWebhookRefundId }
							: {}),
						...(matchedPaymentRowId ? { paymentId: matchedPaymentRowId } : {}),
						lastError: mergeSagaLastErrorPreservingOwner(
							matchedSaga.lastError,
							null,
							effectiveOwner,
						),
						updatedAt: new Date(),
					})
					.where(
						and(
							eq(paymentExecutionSagas.organizationId, organizationId),
							eq(paymentExecutionSagas.id, matchedSaga.id),
						),
					);
			};

			if (existingWebhookRefund) {
				await closeMatchingPendingRefundSagasInTx(existingWebhookRefund.id);
				return {
					statusCode: 200,
					body: {
						success: true,
						processed: false,
						reason: "already_refunded",
						status: lockedTx.status,
					},
				};
			}

			const priorSummary = await sumAlreadyRefundedKopecksInTx(tx, {
				organizationId,
				compositeOrderId,
				origPaymentId: lockedPayment?.id,
				targetProviderRefundId: explicitWebhookRefundId,
				targetClientMutationId: refundMutationId,
			});
			const matchingCompletedRefundSaga = explicitWebhookRefundId
				? orderSagas.find(
						(s) =>
							s.operationKind === "refund" &&
							s.providerTrxId === explicitWebhookRefundId &&
							(s.state === "COMPLETED" || s.state === "LEDGER_COMMITTED"),
					)
				: undefined;
			if (priorSummary.matchedRefundRow || matchingCompletedRefundSaga) {
				await closeMatchingPendingRefundSagasInTx(priorSummary.matchedRefundRow?.id);
				return {
					statusCode: 200,
					body: {
						success: true,
						processed: false,
						reason: "already_refunded",
						status: lockedTx.status,
					},
				};
			}

			const alreadyRefundedKop = priorSummary.alreadyRefundedKop;
			if (alreadyRefundedKop + refundKop > expectedKop) {
				logger.warn(
					{
						provider: input.provider,
						organizationId,
						orderId: compositeOrderId,
						expectedKopecks: expectedKop.toString(),
						alreadyRefundedKopecks: alreadyRefundedKop.toString(),
						refundKopecks: refundKop.toString(),
					},
					"Rejected acquiring refund webhook: cumulative refunds exceed order amount",
				);
				return {
					statusCode: 400,
					body: {
						error: "AmountMismatch",
						message: "Суммарная сумма возвратов по заказу превышает сумму платежа.",
					},
				};
			}

			const webhookNow = new Date();
			try {
				await assertAccountingPeriodOpen(tx, organizationId, webhookNow);
			} catch (err: unknown) {
				if (err instanceof AccountingPeriodClosedError) {
					return {
						statusCode: 409,
						body: {
							error: err.code,
							message: err.message,
						},
					};
				}
				throw err;
			}

			const isFull = alreadyRefundedKop + refundKop >= expectedKop;

			if (isFull) {
				await tx
					.update(sberbankTransactions)
					.set({ status: "refunded", updatedAt: webhookNow })
					.where(
						and(
							eq(sberbankTransactions.id, lockedTx.id),
							eq(sberbankTransactions.organizationId, organizationId),
						),
					);
				if (lockedPayment) {
					await tx
						.update(payments)
						.set({
							status: "refunded",
							fiscalReceipt: sql`jsonb_set(coalesce(${payments.fiscalReceipt}, '{}'::jsonb), '{refundedInPlace}', 'true'::jsonb)`,
							updatedAt: webhookNow,
						})
						.where(
							and(
								eq(payments.id, lockedPayment.id),
								eq(payments.organizationId, organizationId),
							),
						);
				}
			}

			const [insertedRefund] = await tx
				.insert(payments)
				.values({
					organizationId,
					patientId: lockedTx.patientId,
					visitId: lockedTx.visitId ?? null,
					documentId: lockedTx.invoiceId ?? lockedTx.documentId ?? null,
					parentPaymentId: lockedPayment?.id ?? null,
					invoiceId:
						lockedTx.invoiceId && isValidUuid(lockedTx.invoiceId)
							? lockedTx.invoiceId
							: null,
					method: paymentMethod,
					status: "refunded",
					amountKopecks: -BigInt(refundKop),
					paidAt: webhookNow,
					clientMutationId: refundMutationId,
					fiscalReceipt: {
						operationType: "income_return",
						calculationMethod: "full_payment",
						calculationSubject: "service",
						provider: input.provider,
						...(explicitWebhookRefundId
							? { providerRefundId: explicitWebhookRefundId }
							: {}),
						fiscalizationOwner: effectiveOwner,
					},
					note: `Возврат эквайринга ${input.provider} (${verifiedEvent.providerPaymentId}) ${lockedPayment ? `[ref:${lockedPayment.id}]` : ""}`.trim(),
				})
				.onConflictDoNothing({
					target: [payments.organizationId, payments.clientMutationId],
				})
				.returning();

			if (!insertedRefund) {
				return {
					statusCode: 200,
					body: {
						success: true,
						processed: false,
						reason: "already_refunded",
						status: isFull ? "refunded" : "partial_refunded",
					},
				};
			}

			if (insertedRefund) {
				await applyCashlessAcquiringBoxOnlyInTx(tx, {
					organizationId,
					direction: "refund",
					amountKopecks: refundKop,
					paymentMethod,
					patientId: lockedTx.patientId,
					paymentId: insertedRefund.id,
					invoiceId: lockedTx.invoiceId,
					reasonText: `Возврат оплаты (${input.provider}, ${verifiedEvent.providerPaymentId})`,
					sourceTag: refundMutationId,
				});

				if (!isAcquirerFiscalizing(effectiveOwner)) {
					const refundKopNum = safeBigIntToNumber(refundKop, "refundKopNum");
					const webhookTaxProfile = await resolveClinicTaxProfile(tx, organizationId, null);
					const webhookTaxPos = resolvePositionTaxation(webhookTaxProfile, {
						fiscalCategory: "medical_service",
					});
					const refundPayload = FiscalReceiptFactory.buildFfd12Receipt({
						patientId: lockedTx.patientId,
						visitId: lockedTx.visitId ?? undefined,
						invoiceId: lockedTx.invoiceId ?? undefined,
						clientMutationId: refundMutationId,
						operationType: "income_return",
						taxationSystem: toFfd12TaxationSystem(mapTaxSystem(webhookTaxProfile.taxSystem)),
						cashierFullName: (await resolveEffectiveCashierFullName(tx, organizationId)) || "Автоматическая оплата (банк)",
						customerContact: "",
						electronicCardKopecks:
							paymentMethod === "card" ? refundKopNum : 0,
						sbpKopecks: paymentMethod === "online" ? refundKopNum : 0,
						totalKopecks: refundKopNum,
						items: [
							{
								name: `Возврат оплаты (${input.provider})`,
								priceKopecks: refundKopNum,
								quantity: 1,
								amountKopecks: refundKopNum,
								subject: "service",
								method: "full_payment",
								vatRate: webhookTaxPos.vatRate,
								measure: "piece",
							},
						],
					});
					await tx
						.insert(fiscalReceiptQueue)
						.values({
							organizationId,
							paymentId: insertedRefund.id,
							visitId: lockedTx.visitId ?? null,
							clientMutationId: refundMutationId,
							receiptType: "income_return",
							status: "pending_print",
							payloadJson: {
								...refundPayload,
								clientMutationId: refundMutationId,
								provider: input.provider,
								...(explicitWebhookRefundId
									? { providerRefundId: explicitWebhookRefundId }
									: {}),
							},
							retryCount: 0,
						})
						.onConflictDoNothing({
							target: [fiscalReceiptQueue.organizationId, fiscalReceiptQueue.clientMutationId],
						});
				}

				if (lockedPayment?.paidAt) {
					const doctorId = await resolveRefundDoctorIdInTx(
						tx,
						organizationId,
						lockedTx.visitId ?? null,
						lockedTx.invoiceId ?? null,
					);
					await createPayrollClawbackAdjustmentForClosedPeriodRefund(tx, {
						organizationId,
						originalPaymentId: lockedPayment.id,
						refundPaymentId: insertedRefund.id,
						invoiceId: lockedTx.invoiceId ?? null,
						doctorId,
						originalPaidAt: new Date(lockedPayment.paidAt),
						refundDate: webhookNow,
						refundAmountKopecks: safeBigIntToNumber(refundKop, "refundKop"),
						reason: `Корректировка удержания комиссии при возврате эквайринга ${input.provider} (${verifiedEvent.providerPaymentId})`,
					});
				}
			}

			await closeMatchingPendingRefundSagasInTx(insertedRefund.id);

			await reconcileAcquiringRefundInDb(tx, organizationId, {
				invoiceId: lockedTx.invoiceId,
				visitId: lockedTx.visitId,
			});

			if (isFull) {
				await resolveDuplicatePaymentAlertInTx(tx, {
					organizationId,
					invoiceId: lockedTx.invoiceId,
					orderIds: [
						compositeOrderId,
						verifiedEvent.providerPaymentId,
						lockedTx.orderId,
						lockedTx.id,
					],
					resolutionNote: `Полный возврат эквайринга (${input.provider}) подтверждён уведомлением банка — задача закрыта (${verifiedEvent.providerPaymentId})`,
				});
			}

			return {
				statusCode: 200,
				body: {
					success: true,
					processed: true,
					status: isFull ? "refunded" : "partial_refunded",
				},
			};
		}

		if (verifiedEvent.eventType === "succeeded") {
			if (
				lockedTxStatusLower === "refunded" ||
				lockedPayment?.status === "refunded"
			) {
				return {
					statusCode: 200,
					body: {
						success: true,
						processed: false,
						reason: "already_refunded",
						status: "refunded",
					},
				};
			}

			if (isTerminalDeclined) {
				return {
					statusCode: 200,
					body: {
						success: true,
						processed: false,
						reason: "already_canceled",
						status: lockedTx.status,
					},
				};
			}

			if (
				lockedTxStatusLower === "success" ||
				lockedPayment?.status === "paid"
			) {
				return {
					statusCode: 200,
					body: {
						success: true,
						processed: false,
						reason: "already_processed",
						status: "success",
						paymentId: lockedPayment?.id,
					},
				};
			}

			const succeededNow = new Date();
			try {
				await assertAccountingPeriodOpen(tx, organizationId, succeededNow);
			} catch (err: unknown) {
				if (err instanceof AccountingPeriodClosedError) {
					return {
						statusCode: 409,
						body: {
							error: err.code,
							message: err.message,
						},
					};
				}
				throw err;
			}

			await tx
				.update(sberbankTransactions)
				.set({ status: "success", updatedAt: succeededNow })
				.where(
					and(
						eq(sberbankTransactions.id, lockedTx.id),
						eq(sberbankTransactions.organizationId, organizationId),
					),
				);

			const resolvedInvoiceId =
				lockedTx.invoiceId && isValidUuid(lockedTx.invoiceId)
					? lockedTx.invoiceId
					: null;

			const [insertedPayment] = await tx
				.insert(payments)
				.values({
					organizationId,
					patientId: lockedTx.patientId,
					visitId: lockedTx.visitId ?? null,
					documentId: resolvedInvoiceId || lockedTx.documentId || null,
					invoiceId: resolvedInvoiceId,
					method: paymentMethod,
					status: "paid",
					amountKopecks: expectedKop,
					paidAt: succeededNow,
					clientMutationId: paymentMutationId,
					fiscalReceipt: {
						operationType: "income",
						calculationMethod: "full_payment",
						calculationSubject: "service",
						provider: input.provider,
						fiscalizationOwner: effectiveOwner,
					},
					note: `Оплата через ${input.provider} (${verifiedEvent.providerPaymentId})`,
				})
				.onConflictDoNothing({
					target: [payments.organizationId, payments.clientMutationId],
				})
				.returning();

			const effectivePaymentId = insertedPayment?.id ?? lockedPayment?.id ?? null;

			if (lockedSaga) {
				await tx
					.update(paymentExecutionSagas)
					.set({
						state: "COMPLETED",
						paymentId: effectivePaymentId,
						rrn: verifiedEvent.rrn ?? lockedSaga.rrn,
						authCode: verifiedEvent.authCode ?? lockedSaga.authCode,
						lastError: mergeSagaLastErrorPreservingOwner(
							lockedSaga.lastError,
							null,
							effectiveOwner,
						),
						updatedAt: succeededNow,
					})
					.where(
						and(
							eq(paymentExecutionSagas.id, lockedSaga.id),
							eq(paymentExecutionSagas.organizationId, organizationId),
						),
					);
			}

			if (resolvedInvoiceId) {
				await reconcileInvoiceBalanceInDb(tx, organizationId, resolvedInvoiceId);
			}

			if (insertedPayment) {
				await applyCashlessAcquiringBoxOnlyInTx(tx, {
					organizationId,
					direction: "income",
					amountKopecks: expectedKop,
					paymentMethod,
					patientId: lockedTx.patientId,
					paymentId: insertedPayment.id,
					invoiceId: resolvedInvoiceId,
					reasonText: `Оплата через ${input.provider} (${verifiedEvent.providerPaymentId})`,
					sourceTag: compositeOrderId,
				});

				// Strict fiscal lock: enqueue local KKT receipt ONLY when clinic owns fiscalization
				if (!isAcquirerFiscalizing(effectiveOwner)) {
					const expectedKopNum = safeBigIntToNumber(expectedKop, "expectedKopNum");
					const mixedResult = await buildAndPersistMixedPaymentFiscalPayloadInTx(
						tx,
						{
							organizationId,
							paymentId: insertedPayment.id,
							invoiceId: resolvedInvoiceId,
							visitId: lockedTx.visitId ?? null,
							patientId: lockedTx.patientId,
							clientMutationId: paymentMutationId,
							cashierFullName: (await resolveEffectiveCashierFullName(tx, organizationId)) || "Автоматическая оплата (банк)",
							totalKopecks: expectedKopNum,
							cashKopecks: 0,
							cardKopecks: paymentMethod === "card" ? expectedKopNum : 0,
							sbpKopecks: paymentMethod === "online" ? expectedKopNum : 0,
							advanceKopecks: 0,
							fallbackItemName: `Стоматологические услуги (${input.provider})`,
						},
					);
					await tx
						.insert(fiscalReceiptQueue)
						.values({
							organizationId,
							paymentId: insertedPayment.id,
							visitId: lockedTx.visitId ?? null,
							clientMutationId: paymentMutationId,
							receiptType: "income",
							status: "pending_print",
							payloadJson: {
								...mixedResult.ffdPayload,
								clientMutationId: paymentMutationId,
								provider: input.provider,
								providerPaymentId: verifiedEvent.providerPaymentId,
							},
							retryCount: 0,
						})
						.onConflictDoNothing({
							target: [fiscalReceiptQueue.organizationId, fiscalReceiptQueue.clientMutationId],
						});
				}
			}

			return {
				statusCode: 200,
				body: {
					success: true,
					processed: true,
					status: "success",
					paymentId: effectivePaymentId,
					fiscalizationOwner: effectiveOwner,
					localKktQueued: !isAcquirerFiscalizing(effectiveOwner),
				},
			};
		}

		// Canceled / rejected / waiting_for_capture — strictly monotonic state transitions
		if (
			lockedTxStatusLower === "refunded" ||
			lockedPayment?.status === "refunded"
		) {
			return {
				statusCode: 200,
				body: {
					success: true,
					processed: false,
					reason: "already_refunded",
					status: "refunded",
				},
			};
		}
		if (
			lockedTxStatusLower === "success" ||
			lockedPayment?.status === "paid"
		) {
			return {
				statusCode: 200,
				body: {
					success: true,
					processed: false,
					reason: "already_processed",
					status: "success",
					paymentId: lockedPayment?.id,
				},
			};
		}
		if (isTerminalDeclined) {
			return {
				statusCode: 200,
				body: {
					success: true,
					processed: false,
					reason: "already_canceled",
					status: lockedTx.status,
				},
			};
		}

		const nextTxStatus =
			verifiedEvent.eventType === "waiting_for_capture"
				? "approved"
				: "failed";
		await tx
			.update(sberbankTransactions)
			.set({ status: nextTxStatus, updatedAt: new Date() })
			.where(
				and(
					eq(sberbankTransactions.id, lockedTx.id),
					eq(sberbankTransactions.organizationId, organizationId),
				),
			);
		if (lockedSaga) {
			await tx
				.update(paymentExecutionSagas)
				.set({
					state:
						verifiedEvent.eventType === "waiting_for_capture"
							? "TERMINAL_APPROVED"
							: "TERMINAL_DECLINED",
					updatedAt: new Date(),
				})
				.where(
					and(
						eq(paymentExecutionSagas.id, lockedSaga.id),
						eq(paymentExecutionSagas.organizationId, organizationId),
					),
				);
		}

		return {
			statusCode: 200,
			body: {
				success: true,
				processed: true,
				status: verifiedEvent.eventType,
			},
		};
	});
}

export async function probeAcquiringProviderHealthService(
	txRunner: AcquiringTxRunner,
	organizationId: string,
	provider: AcquiringProviderCode,
	deps: AcquiringServiceDeps = {},
): Promise<IntegrationHealthProbeResult> {
	const clinicCtx = await txRunner.runReadTx((tx) =>
		deps.resolveClinicContext
			? deps.resolveClinicContext(tx, organizationId, provider)
			: loadClinicAcquiringContextInTx(tx, organizationId, provider, {
					transport: deps.transport,
				}),
	);
	const adapter = resolveAdapterFromDeps(clinicCtx, deps);
	return adapter.healthProbe(organizationId);
}
