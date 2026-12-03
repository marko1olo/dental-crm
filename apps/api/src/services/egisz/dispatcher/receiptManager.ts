/**
 * Layer 2: EGISZ REMD Registration Receipt Query Service.
 * Manages retrieval and hydration of formal REMD registration receipts
 * from egisz_outbox and legacy egisz_logs.
 * Compliant with Minzdrav Order 911n and FZ-63.
 */

import { and, desc, eq } from "drizzle-orm";
import { withTenantReadCtx } from "../../../db/rls.js";
import { egiszLogs, egiszOutbox } from "../../../db/schema.js";
import type { OiisGatewayClient } from "../OiisGatewayClient.js";
import type { EgiszRemdRegistrationReceipt } from "./types.js";
import { createEgiszRemdReceipt } from "./egiszGatewayClient.js";
import { isPlainRecord } from "../../../lib/safeHttpJson.js";

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function isEgiszRemdRegistrationReceipt(
	value: unknown,
): value is EgiszRemdRegistrationReceipt {
	return (
		isPlainRecord(value) &&
		typeof value.receiptId === "string" &&
		typeof value.remdDocumentId === "string" &&
		typeof value.transactionId === "string"
	);
}

/**
 * Retrieves the formal REMD Registration Receipt by outbox package ID.
 */
export async function getReceiptByOutboxId(
	client: OiisGatewayClient,
	organizationId: string,
	outboxId: string,
): Promise<EgiszRemdRegistrationReceipt | null> {
	if (!UUID_REGEX.test(organizationId) || !UUID_REGEX.test(outboxId)) {
		return null;
	}

	const [row] = await withTenantReadCtx(organizationId, async (tx) =>
		tx
			.select({
				gatewayResponseJson: egiszOutbox.gatewayResponseJson,
				status: egiszOutbox.status,
				remdDocumentId: egiszOutbox.remdDocumentId,
				remdTransactionId: egiszOutbox.remdTransactionId,
				organizationId: egiszOutbox.organizationId,
				patientId: egiszOutbox.patientId,
				visitId: egiszOutbox.visitId,
				documentId: egiszOutbox.documentId,
				docTypeNsiCode: egiszOutbox.docTypeNsiCode,
				payloadHashSha256: egiszOutbox.payloadHashSha256,
				doctorCertSerial: egiszOutbox.doctorCertSerial,
				doctorCertSubject: egiszOutbox.doctorCertSubject,
				moCertSerial: egiszOutbox.moCertSerial,
				updatedAt: egiszOutbox.updatedAt,
			})
			.from(egiszOutbox)
			.where(
				and(
					eq(egiszOutbox.id, outboxId),
					eq(egiszOutbox.organizationId, organizationId),
				),
			)
			.limit(1),
	);

	if (!row) return null;

	const json = isPlainRecord(row.gatewayResponseJson)
		? row.gatewayResponseJson
		: null;
	if (json && isEgiszRemdRegistrationReceipt(json.receipt)) {
		return json.receipt;
	}

	if (row.status === "registered_in_remd" && row.remdDocumentId && row.remdTransactionId) {
		const rawReceiptId = typeof json?.receiptId === "string" ? json.receiptId : `RCP-REMD-${row.remdDocumentId}`;
		return createEgiszRemdReceipt({
			receiptId: rawReceiptId,
			remdDocumentId: row.remdDocumentId,
			transactionId: row.remdTransactionId,
			registeredAt: row.updatedAt?.toISOString(),
			organizationId: row.organizationId,
			patientId: row.patientId,
			visitId: row.visitId,
			documentId: row.documentId,
			docTypeNsiCode: row.docTypeNsiCode,
			clinicOid: client.getConfig().clinicOid,
			payloadHashSha256: row.payloadHashSha256,
			doctorCertSerial: row.doctorCertSerial,
			doctorCertSubject: row.doctorCertSubject,
			moCertSerial: row.moCertSerial,
			serviceEndpoint: client.getConfig().baseUrl,
		});
	}

	return null;
}

/**
 * Retrieves the formal REMD Registration Receipt by clinical visit ID.
 */
export async function getReceiptByVisitId(
	client: OiisGatewayClient,
	organizationId: string,
	visitId: string,
): Promise<EgiszRemdRegistrationReceipt | null> {
	if (!UUID_REGEX.test(organizationId) || !UUID_REGEX.test(visitId)) {
		return null;
	}

	return withTenantReadCtx(organizationId, async (tx) => {
		const [row] = await tx
			.select({ id: egiszOutbox.id })
			.from(egiszOutbox)
			.where(
				and(
					eq(egiszOutbox.visitId, visitId),
					eq(egiszOutbox.organizationId, organizationId),
					eq(egiszOutbox.status, "registered_in_remd"),
				),
			)
			.orderBy(desc(egiszOutbox.createdAt))
			.limit(1);

		if (row) {
			return getReceiptByOutboxId(client, organizationId, row.id);
		}

		// Check legacy egiszLogs
		const [logRow] = await tx
			.select({ errorDetails: egiszLogs.errorDetails, status: egiszLogs.status })
			.from(egiszLogs)
			.where(
				and(
					eq(egiszLogs.visitId, visitId),
					eq(egiszLogs.organizationId, organizationId),
				),
			)
			.orderBy(desc(egiszLogs.createdAt))
			.limit(1);

		const details = isPlainRecord(logRow?.errorDetails)
			? logRow.errorDetails
			: null;
		if (details && isEgiszRemdRegistrationReceipt(details.receipt)) {
			return details.receipt;
		}

		return null;
	});
}
