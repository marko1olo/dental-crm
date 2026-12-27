/**
 * Layer 2: EGISZ REMD Registration Receipt Query Service.
 * Manages retrieval and hydration of formal REMD registration receipts
 * from egisz_outbox and legacy egisz_logs.
 * Compliant with Minzdrav Order 911n and FZ-63.
 */

import { egiszRemdRegistrationReceiptSchema } from "@dental/shared";
import { and, desc, eq } from "drizzle-orm";
import { withTenantReadCtx } from "../../../db/rls.js";
import { egiszLogs, egiszOutbox } from "../../../db/schema.js";
import type { OiisGatewayClient } from "../OiisGatewayClient.js";
import type { EgiszRemdRegistrationReceipt } from "./types.js";
import { createEgiszRemdReceipt } from "./egiszGatewayClient.js";
import { isPlainRecord } from "../../../lib/safeHttpJson.js";

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type ReceiptGatewayClientInput =
	| OiisGatewayClient
	| (() => Promise<OiisGatewayClient>);

const OUTBOX_RECEIPT_SELECT = {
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
};

type OutboxReceiptRow = Pick<
	typeof egiszOutbox.$inferSelect,
	keyof typeof OUTBOX_RECEIPT_SELECT
>;

function parseEgiszRemdRegistrationReceipt(
	value: unknown,
): EgiszRemdRegistrationReceipt | null {
	const parsed = egiszRemdRegistrationReceiptSchema.safeParse(value);
	return parsed.success ? parsed.data : null;
}

async function resolveClientLazy(
	clientOrResolver: ReceiptGatewayClientInput,
): Promise<OiisGatewayClient> {
	return typeof clientOrResolver === "function"
		? await clientOrResolver()
		: clientOrResolver;
}

async function materializeReceiptFromOutboxRow(
	row: OutboxReceiptRow,
	clientOrResolver: ReceiptGatewayClientInput,
): Promise<EgiszRemdRegistrationReceipt | null> {
	const json = isPlainRecord(row.gatewayResponseJson)
		? row.gatewayResponseJson
		: null;
	const persistedReceipt = json
		? parseEgiszRemdRegistrationReceipt(json.receipt)
		: null;
	if (persistedReceipt) {
		return persistedReceipt;
	}

	if (row.status === "registered_in_remd" && row.remdDocumentId && row.remdTransactionId) {
		const client = await resolveClientLazy(clientOrResolver);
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
 * Retrieves the formal REMD Registration Receipt by outbox package ID.
 * Checks tenant-scoped DB row existence FIRST; resolves the gateway client lazily
 * only when synthesizing a receipt for a registered row without a persisted receipt JSON.
 */
export async function getReceiptByOutboxId(
	clientOrResolver: ReceiptGatewayClientInput,
	organizationId: string,
	outboxId: string,
): Promise<EgiszRemdRegistrationReceipt | null> {
	if (!UUID_REGEX.test(organizationId) || !UUID_REGEX.test(outboxId)) {
		return null;
	}

	const [row] = await withTenantReadCtx(organizationId, async (tx) =>
		tx
			.select(OUTBOX_RECEIPT_SELECT)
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

	return materializeReceiptFromOutboxRow(row, clientOrResolver);
}

/**
 * Retrieves the formal REMD Registration Receipt by clinical visit ID.
 * Checks tenant-scoped DB row existence FIRST (single read TX, zero nested TX);
 * resolves the gateway client lazily only when synthesizing a missing receipt JSON.
 */
export async function getReceiptByVisitId(
	clientOrResolver: ReceiptGatewayClientInput,
	organizationId: string,
	visitId: string,
): Promise<EgiszRemdRegistrationReceipt | null> {
	if (!UUID_REGEX.test(organizationId) || !UUID_REGEX.test(visitId)) {
		return null;
	}

	const lookup = await withTenantReadCtx(organizationId, async (tx) => {
		const [row] = await tx
			.select(OUTBOX_RECEIPT_SELECT)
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
			return { kind: "outbox_row" as const, row };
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
		const logReceipt = details
			? parseEgiszRemdRegistrationReceipt(details.receipt)
			: null;
		if (logReceipt) {
			return { kind: "receipt" as const, receipt: logReceipt };
		}

		return null;
	});

	if (!lookup) return null;
	if (lookup.kind === "receipt") return lookup.receipt;
	return materializeReceiptFromOutboxRow(lookup.row, clientOrResolver);
}
