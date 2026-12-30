import {
	type CommunicationEvent,
	type CommunicationTask,
	communicationEventSchema,
	communicationTaskSchema,
	type GeneratedDocument,
	generatedDocumentSchema,
	documentPayloadSchema,
	kopecksToRubles,
	parseKopecks,
	type Patient,
	patientSchema,
	type Payment,
	paymentSchema,
	staffRoleSchema,
} from "@dental/shared";
import { toSafeKopecksNumber } from "../../../core/safeJson.js";
import {
	buildPatientLedgers,
	patientAccountBalanceKopecks,
	rublesFromKopecks,
} from "../../../money/patientDebt.js";
import * as schema from "../../schema.js";
import type { DomainStateHydrationReport } from "../types.js";
import {
	collect,
	iso,
	isoOrSkipRow,
	parseJsonObject,
} from "./sliceExtractorsTypes.js";
import { createApiLogger } from "../../../observability/logger.js";

const financeHydrationLogger = createApiLogger("domainStateHydration");

export function extractPatients(
	patientRows: Array<typeof schema.patients.$inferSelect>,
	paymentRows: Array<typeof schema.payments.$inferSelect>,
	treatmentItemRows: Array<typeof schema.treatmentItems.$inferSelect>,
	report: DomainStateHydrationReport,
	patientInvoiceRows: ReadonlyArray<typeof schema.patientInvoices.$inferSelect> = [],
): Patient[] {
	const activeInvoiceRows = patientInvoiceRows.filter((inv) => !inv.isTrainingSandbox);
	const ledgers = buildPatientLedgers(
		treatmentItemRows.map((item) => ({
			patientId: item.patientId,
			organizationId: item.organizationId,
			visitId: item.visitId,
			invoiceId: item.invoiceId,
			status: item.status,
			quantity: item.quantity,
			unitPriceRub: kopecksToRubles(toSafeKopecksNumber(item.unitPriceKopecks)),
			discountRub: kopecksToRubles(toSafeKopecksNumber(item.discountKopecks)),
		})),
		paymentRows.map((payment) => ({
			patientId: payment.patientId,
			organizationId: payment.organizationId,
			visitId: payment.visitId,
			status: payment.status,
			method: payment.method,
			amountKopecks: payment.amountKopecks ?? 0n,
			fiscalReceipt: payment.fiscalReceipt ?? null,
		})),
		activeInvoiceRows.length > 0
			? {
					standaloneInvoices: activeInvoiceRows.map((inv) => ({
						id: inv.id,
						organizationId: inv.organizationId,
						patientId: inv.patientId,
						visitId: inv.visitId ?? null,
						status: inv.status,
						totalPriceKopecks: inv.totalPriceKopecks ?? 0n,
					})),
				}
			: undefined,
	);
	return collect<Patient>(
		patientRows.map((patient) => {
			const ledger = ledgers.get(patient.id);
			const balanceKopecks = ledger ? patientAccountBalanceKopecks(ledger) : 0;
			return {
				id: patient.id,
				organizationId: patient.organizationId,
				status: patient.status,
				fullName: patient.fullName,
				birthDate: patient.birthDate ?? null,
				phone: patient.phone ?? null,
				email: patient.email ?? null,
				notes: patient.notes ?? null,
				administrativeProfile: patient.administrativeProfile ?? null,
				familyGroupId: patient.familyGroupId ?? null,
				mergedIntoPatientId: patient.mergedIntoPatientId ?? null,
				balanceRub: rublesFromKopecks(balanceKopecks),
				balanceKopecks,
				createdAt: isoOrSkipRow(
					patient.createdAt,
					"patients",
					patient.id,
					"created_at",
					report,
				),
				updatedAt: isoOrSkipRow(
					patient.updatedAt,
					"patients",
					patient.id,
					"updated_at",
					report,
				),
			};
		}),
		patientSchema,
		"patients",
		report,
	);
}

export function extractPayments(
	paymentRows: Array<typeof schema.payments.$inferSelect>,
	report: DomainStateHydrationReport,
): Payment[] {
	return collect<Payment>(
		paymentRows.map((payment) => {
			const rawAmountKopecks = toSafeKopecksNumber(payment.amountKopecks);
			const isNegativeRefund = rawAmountKopecks < 0 || payment.status === "refunded";
			const normalizedAmountRub = kopecksToRubles(
				isNegativeRefund ? Math.abs(rawAmountKopecks) : rawAmountKopecks,
			);
			const normalizedStatus = isNegativeRefund ? "refunded" : payment.status;
			const rawReceipt =
				payment.fiscalReceipt && typeof payment.fiscalReceipt === "object"
					? payment.fiscalReceipt
					: null;
			const normalizedReceipt = isNegativeRefund
				? {
						...(rawReceipt ?? {}),
						operationType: "income_return" as const,
					}
				: rawReceipt;

			return {
				id: payment.id,
				organizationId: payment.organizationId,
				patientId: payment.patientId,
				visitId: payment.visitId ?? null,
				documentId: payment.documentId ?? null,
				invoiceId: payment.invoiceId ?? null,
				amountRub: normalizedAmountRub,
				method: payment.method,
				status: normalizedStatus,
				paidAt: iso(payment.paidAt),
				createdAt: isoOrSkipRow(
					payment.createdAt,
					"payments",
					payment.id,
					"created_at",
					report,
				),
				fiscalReceiptNumber: payment.fiscalReceiptNumber ?? null,
				fiscalReceiptIssuedAt: payment.fiscalReceiptIssuedAt ?? null,
				fiscalReceiptUrl: payment.fiscalReceiptUrl ?? null,
				fiscalReceipt: normalizedReceipt,
				clientMutationId: payment.clientMutationId ?? null,
				payerFullName: payment.payerFullName ?? null,
				payerInn: payment.payerInn ?? null,
				payerBirthDate: payment.payerBirthDate ?? null,
				payerIdentityDocument: payment.payerIdentityDocument ?? null,
				payerRelationship: payment.payerRelationship ?? null,
				taxDeductionCode:
					payment.taxDeductionCode === "1" || payment.taxDeductionCode === "2"
						? payment.taxDeductionCode
						: null,
				note: payment.note ?? null,
			};
		}),
		paymentSchema,
		"payments",
		report,
	);
}

export function extractDocuments(
	documentRows: Array<typeof schema.generatedDocuments.$inferSelect>,
	report: DomainStateHydrationReport,
): GeneratedDocument[] {
	return collect<GeneratedDocument>(
		documentRows.map((document) => ({
			id: document.id,
			organizationId: document.organizationId,
			patientId: document.patientId,
			visitId: document.visitId ?? null,
			kind: document.kind,
			title: document.title,
			status: document.status,
			issuedAt: iso(document.issuedAt),
			totalAmountRub:
				document.totalAmountKopecks != null
					? kopecksToRubles(toSafeKopecksNumber(document.totalAmountKopecks))
					: null,
			taxYear: document.taxYear ?? null,
			taxPayerInn: document.taxPayerInn ?? null,
			taxPaymentSnapshot: parseJsonObject(
				document.taxPaymentSnapshotJson,
				null,
			),
			payload: (() => {
				const raw = parseJsonObject(document.payloadJson, null);
				if (!raw) return null;
				const check = documentPayloadSchema.safeParse(raw);
				return check.success ? check.data : null;
			})(),
			signatureAttestation: document.signatureAttestation ?? null,
			voidAttestation: document.voidAttestation ?? null,
			releaseJournalEntry: document.releaseJournalEntry ?? null,
			taxXmlSourceSnapshot: document.taxXmlSourceSnapshot ?? null,
			taxXmlSnapshot: document.taxXmlSnapshot ?? null,
			storagePath: document.storagePath ?? null,
			issuedSnapshotSha256: document.issuedSnapshotSha256 ?? null,
			issuedSnapshotCreatedAt: iso(document.issuedSnapshotCreatedAt),
			issuedByUserId: document.issuedByUserId ?? null,
			voidedAt: iso(document.voidedAt),
			voidedByUserId: document.voidedByUserId ?? null,
			cryptoSignaturePkcs7: document.cryptoSignaturePkcs7 ?? null,
			doctorSignaturePkcs7: document.doctorSignaturePkcs7 ?? null,
			doctorCertSerial: document.doctorCertSerial ?? null,
			doctorCertSubject: document.doctorCertSubject ?? null,
			doctorSignedAt: iso(document.doctorSignedAt),
		})),
		generatedDocumentSchema,
		"documents",
		report,
	);
}

export function extractCommunicationTasks(
	taskRows: Array<typeof schema.communicationTasks.$inferSelect>,
	report: DomainStateHydrationReport,
): CommunicationTask[] {
	return collect<CommunicationTask>(
		taskRows.map((task) => ({
			id: task.id,
			organizationId: task.organizationId,
			patientId: task.patientId,
			appointmentId: task.appointmentId ?? null,
			visitId: task.visitId ?? null,
			documentId: task.documentId ?? null,
			assignedRole: staffRoleSchema
				.catch("administrator")
				.parse(task.assignedRole),
			channel: task.channel,
			intent: task.intent,
			status: task.status,
			priority: task.priority,
			dueAt: isoOrSkipRow(
				task.dueAt,
				"communication_tasks",
				task.id,
				"due_at",
				report,
			),
			title: task.title,
			body: task.body,
			workflowCode: task.workflowCode ?? null,
			lastEventAt: iso(task.lastEventAt),
			createdAt: isoOrSkipRow(
				task.createdAt,
				"communication_tasks",
				task.id,
				"created_at",
				report,
			),
		})),
		communicationTaskSchema,
		"communicationTasks",
		report,
	);
}

export function extractCommunicationEvents(
	eventRows: Array<typeof schema.communicationEvents.$inferSelect>,
	report: DomainStateHydrationReport,
): CommunicationEvent[] {
	// `communication_events.patient_id` is nullable in PG18 (unmatched inbound/outbound calls
	// before patient binding), whereas `@dental/shared` `communicationEventSchema` currently
	// requires a UUID `patientId`. Separate valid unlinked rows explicitly instead of failing
	// them as corrupt records or fabricating a fake UUID; still check timestamps strictly.
	const linkedRows: Array<{
		event: typeof schema.communicationEvents.$inferSelect;
		createdAt: string;
	}> = [];
	let unlinkedCount = 0;
	let invalidTimeCount = 0;
	for (const event of eventRows) {
		const createdAt = isoOrSkipRow(
			event.createdAt,
			"communication_events",
			event.id,
			"created_at",
			report,
		);
		if (createdAt === null) {
			invalidTimeCount += 1;
			continue;
		}
		if (event.patientId === null || event.patientId === undefined) {
			unlinkedCount += 1;
			continue;
		}
		linkedRows.push({ event, createdAt });
	}
	if (unlinkedCount > 0) {
		report.counts.communicationEventsUnlinked = unlinkedCount;
		financeHydrationLogger.debug(
			{ organizationId: report.organizationId, unlinkedCount },
			"communication_events rows without patient_id skipped from patient-scoped DomainState (nullable in PG18, required in shared schema)",
		);
	}

	const accepted = collect<CommunicationEvent>(
		linkedRows.map(({ event, createdAt }) => ({
			id: event.id,
			organizationId: event.organizationId,
			taskId: event.taskId ?? null,
			patientId: event.patientId,
			actorUserId: event.actorUserId ?? null,
			channel: event.channel,
			direction: event.direction,
			status: event.status,
			message: event.message,
			createdAt,
		})),
		communicationEventSchema,
		"communicationEvents",
		report,
	);
	if (invalidTimeCount > 0) {
		report.skipped.communicationEvents =
			(report.skipped.communicationEvents ?? 0) + invalidTimeCount;
	}
	return accepted;
}
