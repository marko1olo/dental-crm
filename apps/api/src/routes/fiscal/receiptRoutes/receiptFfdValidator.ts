/**
 * receiptFfdValidator.ts — Layer 1 & 2: 54-FZ FFD 1.2 Validation, Catalog Guard & Zero-Act Builder.
 *
 * Implements:
 * - Schema validation for 54-FZ FFD 1.2 receipt payload
 * - Organization taxation system resolution and fallback normalization
 * - Catalog prices enforcement (prevents price manipulation)
 * - 100% warranty discount zero-due statutory act generation (Mandate 8e)
 */

import {
	createFiscalReceiptPayloadSchema,
	resolveValidIanaTimeZone,
	type CreateFiscalReceiptPayloadOutput as CreateFiscalReceiptPayload,
} from "@dental/shared";
import { DEFAULT_CLINIC_TIMEZONE, getClinicWallClockParts } from "@dental/shared/time/clinicTime";
import { eq } from "drizzle-orm";
import type { FastifyReply, FastifyRequest } from "fastify";
import { withTenantReadCtx } from "../../../db/rls.js";
import { organizations } from "../../../db/schema.js";
import { normalizeTaxationSystem } from "../../../db/settings/clinicFiscalQueries.js";
import { toPlainRecord } from "../../../lib/safeHttpJson.js";
import { FiscalReceiptFactory, type Ffd12ReceiptPayload } from "../../../services/kkt/FiscalReceiptFactory.js";
import { extractIdempotencyKey } from "../../../utils/httpIdempotency.js";
import { verifyAndEnforceCatalogPrices } from "./receiptDraftHandlers.js";

export interface PreparedFiscalDataResult {
	readonly success: boolean;
	readonly data?: CreateFiscalReceiptPayload | undefined;
	readonly statusCode?: number | undefined;
	readonly errorResponse?: Record<string, unknown> | undefined;
}

export async function validateAndPrepareFiscalData(
	request: FastifyRequest,
	orgId: string,
): Promise<PreparedFiscalDataResult> {
	const parsed = createFiscalReceiptPayloadSchema.safeParse(request.body);
	if (!parsed.success) {
		return {
			success: false,
			statusCode: 400,
			errorResponse: {
				error: "ValidationError",
				message: "Некорректные параметры фискального чека 54-ФЗ",
				details: parsed.error.issues,
			},
		};
	}

	const rawData = parsed.data;
	const headerIdempotencyKey = extractIdempotencyKey(request);
	const effectiveMutationId =
		rawData.clientMutationId?.trim() || headerIdempotencyKey?.trim() || undefined;

	let resolvedTaxationSystem = rawData.taxationSystem;
	const rawBody = toPlainRecord(request.body);
	if (rawBody.taxationSystem === undefined) {
		try {
			const [orgRow] = await withTenantReadCtx(orgId, async (tx) => {
				return tx
					.select({ flags: organizations.workspaceFeatureFlags })
					.from(organizations)
					.where(eq(organizations.id, orgId))
					.limit(1);
			});
			const orgFlags = toPlainRecord(orgRow?.flags);
			if (typeof orgFlags.taxationSystem === "string") {
				resolvedTaxationSystem = normalizeTaxationSystem(orgFlags.taxationSystem);
			}
		} catch (err) {
			request.log.warn({ err, orgId }, "Failed to resolve organization taxationSystem; using parsed default");
		}
	}

	const verification = await verifyAndEnforceCatalogPrices(orgId, rawData.items);
	if (!verification.success) {
		return {
			success: false,
			statusCode: verification.statusCode,
			errorResponse: { ...verification.response },
		};
	}

	const data: CreateFiscalReceiptPayload = {
		...rawData,
		items: verification.normalizedItems,
		taxationSystem: resolvedTaxationSystem,
		clientMutationId: effectiveMutationId,
	};

	return {
		success: true,
		data,
	};
}

/**
 * 54-FZ & FFD 1.2: 100% Warranty Discount / 0.00 ₽ Internal Act Payload Builder.
 * Zero-total receipts must NEVER be sent to physical KKT (causes hardware errors).
 * An internal statutory warranty/write-off act is generated instead.
 */
export function buildWarrantyZeroActPayload(
	data: CreateFiscalReceiptPayload,
	now: Date = new Date(),
	timeZone?: string | null,
): {
	readonly actNumber: string;
	readonly compiled: Ffd12ReceiptPayload;
	readonly payloadToStore: Record<string, unknown>;
} {
	const resolvedTz = resolveValidIanaTimeZone(timeZone, DEFAULT_CLINIC_TIMEZONE);
	const wallYear = getClinicWallClockParts(now, resolvedTz).year;
	const actNumber = `АКТ-ГАР-${wallYear}-${now.getTime().toString().slice(-4)}`;
	const compiled = FiscalReceiptFactory.buildFfd12Receipt(data);
	const payloadToStore: Record<string, unknown> = {
		...compiled,
		clientMutationId: data.clientMutationId ?? null,
		isWarrantyZeroAct: true,
		warrantyActNumber: actNumber,
		receiptNumber: actNumber,
		fnSerial: "0000000000000000",
		fiscalDocumentNumber: "0",
		fiscalSign: "0000000000",
		ofdVerificationUrl: "",
		qrString: null,
		receiptIssuedAt: now.toISOString(),
	};

	return { actNumber, compiled, payloadToStore };
}
