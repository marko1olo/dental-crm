import { parseStrictRublesToKopecks } from "@dental/shared";
import { and, eq, or } from "drizzle-orm";
import { requireSafeKopecksNumber } from "../../core/safeJson.js";
import { withTenantReadCtx } from "../../db/rls.js";
import { patientInvoices, patients, payments, sberbankTransactions } from "../../db/schema.js";
import { isValidUuid } from "../../plugins/idempotencyModules/idempotencyHeaderParser.js";
import { explicitProductionModeActive } from "../../security/bypass.js";
import { resolveSbpWebhookOrganizationId } from "../../security/publicTokenResolver.js";
import type { SbpWebhookTargetContext } from "./types.js";

function parseSafeIntegerPayloadKopecks(raw: unknown, field: string): number | null {
	if (typeof raw === "bigint") {
		return requireSafeKopecksNumber(raw, field);
	}
	if (typeof raw === "number") {
		if (!Number.isSafeInteger(raw)) {
			return null;
		}
		return requireSafeKopecksNumber(raw, field);
	}
	if (typeof raw === "string") {
		const trimmed = raw.trim();
		if (!/^-?\d+$/.test(trimmed)) {
			return null;
		}
		return requireSafeKopecksNumber(BigInt(trimmed), field);
	}
	return null;
}

/**
 * Strictly extracts fallback webhook amount in safe integer kopecks (zero silent `"" -> 0`,
 * `NaN -> 0`, or `"1e5"` parsing). Throws `RangeError` if a bigint/integer overflows safe JS integer.
 */
function resolveStrictFallbackAmountKopecks(payload: Record<string, unknown>): number | null {
	if (payload.amountKopecks !== undefined && payload.amountKopecks !== null) {
		return parseSafeIntegerPayloadKopecks(
			payload.amountKopecks,
			"sbpWebhookContext.payload.amountKopecks",
		);
	}
	if (payload.amount !== undefined && payload.amount !== null) {
		return parseSafeIntegerPayloadKopecks(
			payload.amount,
			"sbpWebhookContext.payload.amount",
		);
	}
	if (payload.amountRub !== undefined && payload.amountRub !== null) {
		const parsedKop = parseStrictRublesToKopecks(payload.amountRub);
		if (parsedKop === null) {
			return null;
		}
		return requireSafeKopecksNumber(parsedKop, "sbpWebhookContext.payload.amountRub");
	}
	return null;
}

export interface LocateSbpWebhookOptions {
	readonly allowPayloadFallback?: boolean | undefined;
}

/** Locates transaction or payment context with strict tenant ownership verification */
export async function locateSbpWebhookContext(
	operationId: string,
	payload: Record<string, unknown>,
	options?: LocateSbpWebhookOptions,
): Promise<SbpWebhookTargetContext | null> {
	const resolvedOrg = await resolveSbpWebhookOrganizationId(String(operationId));
	if (resolvedOrg.status === "ambiguous") {
		return null;
	}

	const resolved =
		resolvedOrg.status === "found"
			? await withTenantReadCtx(resolvedOrg.organizationId, async (tx) => {
					if (resolvedOrg.source === "sberbankTransactions") {
						const [sberTx] = await tx
							.select()
							.from(sberbankTransactions)
							.where(
								and(
									eq(sberbankTransactions.orderId, String(operationId)),
									eq(
										sberbankTransactions.organizationId,
										resolvedOrg.organizationId,
									),
								),
							)
							.limit(1);

						if (sberTx) {
							return {
								source: "sberbankTransactions" as const,
								organizationId: sberTx.organizationId,
								patientId: sberTx.patientId,
								visitId: sberTx.visitId,
								documentId: sberTx.documentId,
								invoiceId: sberTx.invoiceId,
								amountKopecks: requireSafeKopecksNumber(
									sberTx.amountKopecks,
									"sbpWebhookContext.sberTx.amountKopecks",
								),
								sberTx,
							};
						}
					}

					const mutationId = `sbp:${operationId}`;
					const [existingPayment] = await tx
						.select()
						.from(payments)
						.where(
							and(
								eq(payments.organizationId, resolvedOrg.organizationId),
								or(
									eq(payments.clientMutationId, mutationId),
									eq(payments.clientMutationId, String(operationId)),
								),
							),
						)
						.limit(1);

					if (existingPayment) {
						let resolvedInvoiceId: string | null = null;
						const candidateInvoiceId =
							existingPayment.invoiceId ?? existingPayment.documentId;
						if (candidateInvoiceId && isValidUuid(candidateInvoiceId)) {
							const [invRow] = await tx
								.select({ id: patientInvoices.id })
								.from(patientInvoices)
								.where(
									and(
										eq(patientInvoices.id, candidateInvoiceId),
										eq(
											patientInvoices.organizationId,
											existingPayment.organizationId,
										),
									),
								)
								.limit(1);
							resolvedInvoiceId = invRow?.id ?? null;
						}

						// P2-1 (S03): a payment with NULL amount has no expected sum yet —
						// surface null (not 0) so the amount-mismatch gate accepts the
						// first honest settlement instead of rejecting every webhook.
						return {
							source: "payments" as const,
							organizationId: existingPayment.organizationId,
							patientId: existingPayment.patientId,
							visitId: existingPayment.visitId,
							documentId: existingPayment.documentId,
							invoiceId: resolvedInvoiceId,
							amountKopecks:
								existingPayment.amountKopecks !== null &&
								existingPayment.amountKopecks !== undefined
									? requireSafeKopecksNumber(
											existingPayment.amountKopecks,
											"sbpWebhookContext.payment.amountKopecks",
										)
									: null,
							existingPayment,
						};
					}

					return null;
				})
			: null;

	if (resolved) {
		return resolved;
	}

	// 3. Payload fallback is forbidden in production without an initiated transaction/payment record
	const allowPayloadFallback =
		options?.allowPayloadFallback ?? !explicitProductionModeActive();
	if (!allowPayloadFallback) {
		return null;
	}

	// In non-production environments, enforce strict UUID & tenant ownership checks via withTenantReadCtx
	if (payload.organizationId && (payload.patientId || payload.invoiceId)) {
		const orgId = String(payload.organizationId).trim();
		const rawPatientId = payload.patientId ? String(payload.patientId).trim() : null;
		const rawInvoiceId = payload.invoiceId ? String(payload.invoiceId).trim() : null;
		const rawVisitId = payload.visitId ? String(payload.visitId).trim() : null;
		const rawDocumentId = payload.documentId ? String(payload.documentId).trim() : null;

		if (!isValidUuid(orgId)) return null;
		if (rawPatientId && !isValidUuid(rawPatientId)) return null;
		if (rawInvoiceId && !isValidUuid(rawInvoiceId)) return null;
		if (rawVisitId && !isValidUuid(rawVisitId)) return null;
		if (rawDocumentId && !isValidUuid(rawDocumentId)) return null;

		const verified = await withTenantReadCtx(orgId, async (tx) => {
			let verifiedPatientId: string | null = rawPatientId;
			if (rawInvoiceId) {
				const [inv] = await tx
					.select({
						id: patientInvoices.id,
						patientId: patientInvoices.patientId,
					})
					.from(patientInvoices)
					.where(
						and(
							eq(patientInvoices.id, rawInvoiceId),
							eq(patientInvoices.organizationId, orgId),
						),
					)
					.limit(1);
				if (!inv) return null;
				if (rawPatientId && inv.patientId !== rawPatientId) {
					return null;
				}
				verifiedPatientId = inv.patientId;
			}

			if (verifiedPatientId) {
				const [pat] = await tx
					.select({ id: patients.id })
					.from(patients)
					.where(
						and(
							eq(patients.id, verifiedPatientId),
							eq(patients.organizationId, orgId),
						),
					)
					.limit(1);
				if (!pat) return null;
			} else {
				return null;
			}

			const amountKopecks = resolveStrictFallbackAmountKopecks(payload);

			return {
				source: "payload" as const,
				organizationId: orgId,
				patientId: verifiedPatientId,
				visitId: rawVisitId,
				documentId: rawDocumentId,
				invoiceId: rawInvoiceId,
				amountKopecks,
			};
		});

		return verified;
	}

	return null;
}
