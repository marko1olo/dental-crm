import crypto from "node:crypto";
import {
	type SyncMutationEnvelope,
	type SyncMutationStatus,
	assertIntegerKopecks,
	parseKopecks,
} from "@dental/shared";
import { and, eq } from "drizzle-orm";
import type { TenantDb } from "../../../../db/rls.js";
import { patientInvoices } from "../../../../db/schema.js";
import { ensureEntityRecord } from "../types.js";
import { isValidUuid } from "./syncAdminMutationHelpers.js";

/**
 * S16-F2: обработчик мутаций счетов с копеечной точностью и идемпотентным
 * upsert, перенесён 1:1 из монолита syncAdministrativeHandlers.ts.
 */
export async function handleInvoiceMutation(
	tx: TenantDb,
	organizationId: string,
	mutation: SyncMutationEnvelope,
): Promise<{ status: SyncMutationStatus; entity: Record<string, unknown> }> {
	const payload = mutation.payload;
	if (!isValidUuid(payload.patientId)) {
		throw new Error(
			`Invalid or missing patientId UUID for invoice mutation: ${String(payload.patientId)}`,
		);
	}

	let totalPriceKopecks: bigint | null = null;
	const rawKopecksInput =
		payload.totalPriceKopecks !== undefined && payload.totalPriceKopecks !== null
			? payload.totalPriceKopecks
			: payload.amountKopecks !== undefined && payload.amountKopecks !== null
				? payload.amountKopecks
				: null;
	if (rawKopecksInput !== null) {
		const rawStr = String(rawKopecksInput).trim();
		if (/^-?\d+$/.test(rawStr)) {
			const rawKopecks = BigInt(rawStr);
			assertIntegerKopecks(rawKopecks);
			totalPriceKopecks = rawKopecks;
		}
	}

	if (totalPriceKopecks === null) {
		const fallbackRub =
			typeof payload.totalAmountRub === "number" || typeof payload.totalAmountRub === "string"
				? payload.totalAmountRub
				: typeof payload.totalRub === "number" || typeof payload.totalRub === "string"
					? payload.totalRub
					: 0;
		totalPriceKopecks = BigInt(parseKopecks(fallbackRub));
	}

	// Примечание S16-F2: в монолите здесь вычислялись мёртвые локали
	// totalAmountRub/totalRub (чистое форматирование, ни одного потребителя) —
	// снесены как мёртвый код, поведение идентично.

	const patientId = String(payload.patientId);
	const treatmentPlanId = isValidUuid(payload.treatmentPlanId)
		? String(payload.treatmentPlanId)
		: null;
	const visitId = isValidUuid(payload.visitId) ? String(payload.visitId) : null;
	const status = typeof payload.status === "string" ? payload.status : "draft";

	const invoiceId = isValidUuid(mutation.entityId)
		? mutation.entityId
		: crypto.randomUUID();

	const existingInvoice = isValidUuid(mutation.entityId)
		? (
				await tx
					.select()
					.from(patientInvoices)
					.where(
						and(
							eq(patientInvoices.organizationId, organizationId),
							eq(patientInvoices.id, mutation.entityId),
						),
					)
					.limit(1)
			)[0]
		: undefined;

	if (existingInvoice) {
		const [updated] = await tx
			.update(patientInvoices)
			.set({
				totalPriceKopecks,
				status: status ?? existingInvoice.status,
				isSynced: true,
			})
			.where(
				and(
					eq(patientInvoices.organizationId, organizationId),
					eq(patientInvoices.id, mutation.entityId),
				),
			)
			.returning();

		return {
			status: "applied",
			entity: ensureEntityRecord(updated),
		};
	}

	const [createdInvoice] = await tx
		.insert(patientInvoices)
		.values({
			id: invoiceId,
			organizationId,
			patientId,
			treatmentPlanId,
			visitId,
			totalPriceKopecks,
			status,
			isSynced: true,
		})
		.returning();

	return {
		status: "applied",
		entity: ensureEntityRecord(createdInvoice),
	};
}
