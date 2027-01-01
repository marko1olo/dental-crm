import type { Payment } from "@dental/shared";
import { kopecksToRub, rublesToKopecks } from "@dental/shared";
import { and, asc, eq, or, sql } from "drizzle-orm";
import { toSafeKopecksNumber } from "../../core/safeJson.js";
import { db, type TenantDb } from "../client.js";
import { withTenantReadCtx, withTenantWriteCtx } from "../rls.js";
import * as schema from "../schema.js";
import { narrowTaxDeductionCode } from "./types.js";

export interface BillingDocumentLookupResult {
	id: string;
	organizationId: string;
	patientId: string;
	visitId: string | null;
	kind: string;
	status: string;
	totalAmountRub: number | null;
	[key: string]: unknown;
}

export async function findPaymentByClientMutationIdInDb(
	organizationId: string,
	clientMutationId: string | null | undefined,
	tx?: TenantDb,
): Promise<Payment | null> {
	if (!clientMutationId) return null;
	const runQuery = (executor: TenantDb) =>
		executor
			.select()
			.from(schema.payments)
			.where(
				and(
					eq(schema.payments.organizationId, organizationId),
					or(
						eq(schema.payments.clientMutationId, clientMutationId),
						eq(schema.payments.clientMutationId, `${clientMutationId}:cash`),
						eq(schema.payments.clientMutationId, `${clientMutationId}:card`),
						eq(schema.payments.clientMutationId, `${clientMutationId}:sbp`),
						eq(schema.payments.clientMutationId, `${clientMutationId}:electronic`),
						eq(schema.payments.clientMutationId, `${clientMutationId}:deposit`),
						eq(schema.payments.clientMutationId, `${clientMutationId}:advance`),
						eq(schema.payments.clientMutationId, `${clientMutationId}:bonus`),
						eq(schema.payments.clientMutationId, `${clientMutationId}:certificate`),
						eq(schema.payments.clientMutationId, `${clientMutationId}:dms`),
					),
				),
			);
	const matchedPayments = tx
		? await runQuery(tx)
		: await withTenantReadCtx(organizationId, runQuery);
	if (matchedPayments.length === 0) return null;
	const payment = matchedPayments[0];
	if (!payment) return null;
	const isSplitMatch = matchedPayments.length > 1 || (payment.clientMutationId?.includes(":") ?? false);
	const totalAmountKopBi = matchedPayments.reduce(
		(acc, p) => acc + BigInt(toSafeKopecksNumber(p.amountKopecks)),
		0n,
	);
	const totalAmountKop = toSafeKopecksNumber(totalAmountKopBi);
	const totalAmountRub = kopecksToRub(totalAmountKop);
	return {
		id: payment.id,
		organizationId: payment.organizationId,
		patientId: payment.patientId,
		visitId: payment.visitId,
		documentId: payment.documentId,
		invoiceId: payment.invoiceId,
		amountRub: totalAmountRub,
		method: isSplitMatch ? "split" : payment.method,
		clientMutationId,
		fiscalReceiptNumber: payment.fiscalReceiptNumber,
		fiscalReceiptIssuedAt: payment.fiscalReceiptIssuedAt,
		fiscalReceiptUrl: payment.fiscalReceiptUrl,
		fiscalReceipt: payment.fiscalReceipt,
		payerFullName: payment.payerFullName,
		payerInn: payment.payerInn,
		payerBirthDate: payment.payerBirthDate,
		payerIdentityDocument: payment.payerIdentityDocument,
		payerRelationship: payment.payerRelationship,
		taxDeductionCode: narrowTaxDeductionCode(payment.taxDeductionCode),
		note: payment.note,
		createdAt: payment.createdAt.toISOString(),
		paidAt: payment.paidAt.toISOString(),
		status: payment.status,
	};
}

const UUID_PATTERN =
	/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function getPatientForBilling(
	organizationId: string,
	patientId: string,
	tx?: TenantDb,
) {
	if (!patientId || !UUID_PATTERN.test(patientId.trim())) return null;
	const runQuery = async (executor: TenantDb) => {
		const [patient] = await executor
			.select()
			.from(schema.patients)
			.where(
				and(
					eq(schema.patients.organizationId, organizationId),
					eq(schema.patients.id, patientId),
				),
			)
			.limit(1);
		return patient || null;
	};
	return tx ? runQuery(tx) : withTenantReadCtx(organizationId, runQuery);
}

export async function ensureRetailPatientInDb(
	organizationId: string,
	tx?: TenantDb,
) {
	const runEnsure = async (executor: TenantDb) => {
		// Serialize lookup/create of the systemic retail placeholder card per org — byte-identical key to refundExecutionEngine & acquireLockAndReplayStage (until DDL 0365+ partial unique index).
		await executor.execute(
			sql`SELECT pg_advisory_xact_lock(hashtextextended(${organizationId} || ':retail_placeholder_patient', 0))`,
		);
		const [existing] = await executor
			.select()
			.from(schema.patients)
			.where(
				and(
					eq(schema.patients.organizationId, organizationId),
					eq(schema.patients.fullName, "Розничный покупатель"),
				),
			)
			.orderBy(asc(schema.patients.id))
			.limit(1);
		if (existing) return existing;

		const [created] = await executor
			.insert(schema.patients)
			.values({
				organizationId,
				fullName: "Розничный покупатель",
				notes: "Системная запись для свободных кассовых чеков и розничных продаж (54-ФЗ ст. 1.2, 4.7)",
				administrativeProfile: { isAnonymous: true },
			})
			.returning();
		return created || null;
	};
	return tx ? runEnsure(tx) : withTenantWriteCtx(organizationId, runEnsure);
}

export async function getVisitForBilling(
	organizationId: string,
	visitId: string,
	tx?: TenantDb,
) {
	if (!visitId || !UUID_PATTERN.test(visitId.trim())) return null;
	const runQuery = async (executor: TenantDb) => {
		const [visit] = await executor
			.select()
			.from(schema.visits)
			.where(
				and(
					eq(schema.visits.organizationId, organizationId),
					eq(schema.visits.id, visitId),
				),
			)
			.limit(1);
		return visit || null;
	};
	return tx ? runQuery(tx) : withTenantReadCtx(organizationId, runQuery);
}

export async function getDocumentForBilling(
	organizationId: string,
	documentId: string,
	tx?: TenantDb,
) {
	if (!documentId || !UUID_PATTERN.test(documentId.trim())) return null;
	const runQuery = async (executor: TenantDb) => {
		const [doc] = await executor
			.select()
			.from(schema.generatedDocuments)
			.where(
				and(
					eq(schema.generatedDocuments.organizationId, organizationId),
					eq(schema.generatedDocuments.id, documentId),
				),
			)
			.limit(1);
		if (doc) return doc;

		const [inv] = await executor
			.select()
			.from(schema.patientInvoices)
			.where(
				and(
					eq(schema.patientInvoices.organizationId, organizationId),
					eq(schema.patientInvoices.id, documentId),
				),
			)
			.limit(1);
		if (inv) {
			const invoiceDoc: BillingDocumentLookupResult = {
				id: inv.id,
				organizationId: inv.organizationId,
				patientId: inv.patientId,
				visitId: inv.visitId,
				kind: "payment_invoice",
				status: inv.status === "paid" ? "settled" : "issued",
				totalAmountRub: kopecksToRub(toSafeKopecksNumber(inv.totalPriceKopecks)),
			};
			return invoiceDoc;
		}
		return null;
	};
	return tx ? runQuery(tx) : withTenantReadCtx(organizationId, runQuery);
}

export async function getPaymentsByPatientIdInDb(
	organizationId: string,
	patientId: string,
	tx?: TenantDb | undefined,
): Promise<Payment[]> {
	if (!patientId || !UUID_PATTERN.test(patientId.trim())) return [];
	const runQuery = async (client: TenantDb) => {
		const res = await client
			.select()
			.from(schema.payments)
			.where(
				and(
					eq(schema.payments.organizationId, organizationId),
					eq(schema.payments.patientId, patientId),
				),
			);
		return res.map(
			(p): Payment => ({
				id: p.id,
				organizationId: p.organizationId,
				patientId: p.patientId,
				visitId: p.visitId,
				documentId: p.documentId,
				invoiceId: p.invoiceId,
				amountRub: kopecksToRub(toSafeKopecksNumber(p.amountKopecks)),
				method: p.method,
				clientMutationId: p.clientMutationId,
				fiscalReceiptNumber: p.fiscalReceiptNumber,
				fiscalReceiptIssuedAt: p.fiscalReceiptIssuedAt,
				fiscalReceiptUrl: p.fiscalReceiptUrl,
				fiscalReceipt: p.fiscalReceipt,
				payerFullName: p.payerFullName,
				payerInn: p.payerInn,
				payerBirthDate: p.payerBirthDate,
				payerIdentityDocument: p.payerIdentityDocument,
				payerRelationship: p.payerRelationship,
				taxDeductionCode: narrowTaxDeductionCode(p.taxDeductionCode),
				note: p.note,
				createdAt: p.createdAt instanceof Date ? p.createdAt.toISOString() : String(p.createdAt),
				paidAt: p.paidAt instanceof Date ? p.paidAt.toISOString() : String(p.paidAt),
				status: p.status,
			}),
		);
	};

	if (tx) {
		return runQuery(tx);
	}

	return withTenantReadCtx(organizationId, async (tenantTx) => {
		return runQuery(tenantTx);
	});
}
