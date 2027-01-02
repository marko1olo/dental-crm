/**
 * receiptSelfCorrectionHandler.ts — 54-FZ Self-Initiated Correction Receipts (Tag 1173 = 0).
 * Implements 3-Phase Outbox Pattern + SHA-256 Composite Idempotency Conflict Guard.
 */

import {
	buildFiscalReceiptPayloadSignature,
	type CreateFiscalReceiptPayloadInput,
	kopecksToNumericString,
	resolveValidIanaTimeZone,
	todayDateKeyInTimeZone,
	verifyFiscalCompositeIdempotencyKey,
} from "@dental/shared";
import { and, eq, sql } from "drizzle-orm";
import type { FastifyReply, FastifyRequest } from "fastify";
import { requireClinicalMutationContext } from "../../../../security/tenantContext.js";
import { withTenantReadCtx, withTenantWriteCtx } from "../../../../db/rls.js";
import { fiscalReceiptQueue } from "../../../../db/schema.js";
import { toPlainRecord } from "../../../../lib/safeHttpJson.js";
import { resolveAcquiringFiscalTaxationInTx } from "../../../sberbankRoutes/fiscalTaxation.js";
import { LanKktDriverService } from "../../../../services/hardware/index.js";
import { buildTransientOfflinePatch } from "../../../../services/hardware/queueModules/fiscalQueueWorker.js";
import { FiscalReceiptFactory } from "../../../../services/kkt/FiscalReceiptFactory.js";
import { clinicTimeZone } from "../../../../services/reports/managerReports/timezone.js";
import { extractIdempotencyKey, isValidUuid } from "../../../../utils/httpIdempotency.js";
import {
	fiscalCorrectionPayloadSchema,
	resolvePatientCustomerContact,
	validateCorrectionKopecks,
} from "./receiptCorrectionValidation.js";

function readOptionalString(val: unknown): string | undefined {
	return typeof val === "string" && val.length > 0 ? val : undefined;
}

/**
 * POST /api/fiscal/correction/self-calculation
 * Issues 54-FZ Self-Initiated Correction Receipt (Tag 1173 = 0, self_initiated).
 */
export async function handleFiscalSelfCorrection(
	request: FastifyRequest,
	reply: FastifyReply,
): Promise<void> {
	const ctx = await requireClinicalMutationContext(request, reply, "fiscal self correction create");
	if (!ctx) return;
	const orgId = ctx.organizationId;

	const rawBody = request.body;
	const body: Record<string, unknown> =
		rawBody && typeof rawBody === "object" && !Array.isArray(rawBody)
			? Object.fromEntries(Object.entries(rawBody))
			: {};
	let knownClinicTimeZone: string | null | undefined;
	let rawDocDate: string;
	if (typeof body["correctionDocDate"] === "string") {
		rawDocDate = body["correctionDocDate"];
	} else {
		knownClinicTimeZone = await clinicTimeZone(orgId);
		rawDocDate = todayDateKeyInTimeZone(resolveValidIanaTimeZone(knownClinicTimeZone));
	}
	// Приказ ФНС от 14.09.2020 № ЕД-7-20/662@, Табл. 122 прим. 2: при самостоятельной коррекции в ФФД 1.2
	// тег 1179 не заполняется (передаём null, без фейкового номера «АКТ-САМОКОРРЕКЦИЯ»).
	const normalizedInput = {
		...body,
		isCorrection: true,
		correctionType: "self_initiated",
		correctionDocDate: rawDocDate,
		correctionDocNumber: null,
	};

	const parsed = fiscalCorrectionPayloadSchema.safeParse(normalizedInput);
	if (!parsed.success) {
		return reply.status(400).send({
			error: "ValidationError",
			message: "Некорректные параметры чека самостоятельной коррекции",
			details: parsed.error.issues,
		});
	}

	const data = parsed.data;
	const headerIdempotencyKey = extractIdempotencyKey(request);
	const rawMutationId = data.clientMutationId?.trim() || headerIdempotencyKey?.trim();
	const baseMutationId = rawMutationId?.includes("#")
		? rawMutationId.split("#")[0]
		: rawMutationId;

	if (!rawMutationId || !isValidUuid(baseMutationId || "")) {
		return reply.status(400).send({
			error: "IdempotencyKeyRequired",
			message: "Для чека коррекции обязателен валидный заголовок Idempotency-Key (UUIDv7)",
		});
	}
	const clientMutationId = rawMutationId;

	const kopecksValidation = validateCorrectionKopecks(data);
	if (!kopecksValidation.valid) {
		return reply.status(400).send({
			error: "ValidationError",
			message: kopecksValidation.error,
		});
	}

	reply.header("Idempotency-Key", clientMutationId);
	reply.header("X-Idempotency-Key", clientMutationId);

	const resolvedTaxationSystem =
		data.taxationSystem ??
		(await withTenantReadCtx(orgId, async (tx) => (await resolveAcquiringFiscalTaxationInTx(tx, orgId)).taxationSystem));

	const patientContact = await resolvePatientCustomerContact(orgId, data.patientId);
	const preparedInput: CreateFiscalReceiptPayloadInput = {
		...data,
		taxationSystem: resolvedTaxationSystem,
		clientMutationId,
		customerContact: patientContact || data.customerContact || null,
		isCorrection: true,
		correctionType: "self_initiated",
		correctionDocDate: data.correctionDocDate,
		correctionDocNumber: null,
	};

	const compiled = FiscalReceiptFactory.buildFfd12Receipt(preparedInput);
	const expectedSignature = buildFiscalReceiptPayloadSignature({
		patientId: data.patientId,
		operationType: data.operationType,
		taxationSystem: resolvedTaxationSystem,
		totalKopecks: data.totalKopecks,
		cashKopecks: data.cashKopecks,
		electronicCardKopecks: data.electronicCardKopecks,
		sbpKopecks: data.sbpKopecks,
		prepaidKopecks: data.prepaidKopecks,
		creditKopecks: data.creditKopecks,
		items: data.items,
	});

	// Phase 1: Fast Transaction (Advisory Lock + Idempotency + Conflict Check + Outbox Buffer)
	const preflight = await withTenantWriteCtx(orgId, async (tx) => {
		await tx.execute(
			sql`SELECT pg_advisory_xact_lock(hashtext(${orgId} || ':' || ${clientMutationId}))`,
		);

		const [existingRow] = await tx
			.select()
			.from(fiscalReceiptQueue)
			.where(
				and(
					eq(fiscalReceiptQueue.organizationId, orgId),
					sql`${fiscalReceiptQueue.payloadJson}->>'clientMutationId' = ${clientMutationId}`,
				),
			)
			.limit(1);

		if (existingRow) {
			const storedPayload = toPlainRecord(existingRow.payloadJson);
			const verification = verifyFiscalCompositeIdempotencyKey(
				clientMutationId,
				expectedSignature,
			);
			const totalKopecksMatch = Number(storedPayload["totalKopecks"]) === data.totalKopecks;
			if (!verification.isValid || !totalKopecksMatch) {
				return { kind: "conflict" as const };
			}
			return {
				kind: "replay" as const,
				responseData: {
					success: true,
					replayed: true,
					correctionQueueId: existingRow.id,
					status: existingRow.status === "hardware_offline" ? "hardware_offline" : "completed",
					fnSerial: readOptionalString(storedPayload["fnSerial"]),
					fiscalDocumentNumber: readOptionalString(storedPayload["fiscalDocumentNumber"]),
					fiscalSign: readOptionalString(storedPayload["fiscalSign"]),
					ofdVerificationUrl: readOptionalString(storedPayload["ofdVerificationUrl"]),
					totalRub: kopecksToNumericString(data.totalKopecks),
					message: "Чек коррекции сформирован (повтор)",
				},
			};
		}

		const [queueRow] = await tx
			.insert(fiscalReceiptQueue)
			.values({
				organizationId: orgId,
				clientMutationId,
				receiptType: "correction",
				status: "pending_print",
				payloadJson: {
					...compiled,
					clientMutationId,
				},
				lastError: null,
				retryCount: 0,
				printedAt: null,
			})
			.returning();

		const timeZone =
			knownClinicTimeZone !== undefined
				? knownClinicTimeZone
				: await clinicTimeZone(orgId, tx);

		return { kind: "buffered" as const, queueRow, timeZone };
	});

	if (preflight.kind === "conflict") {
		return reply.status(409).send({
			error: "FiscalReceiptConflictError",
			message: "Чек коррекции с таким ключом операции уже зарегистрирован с другими параметрами.",
		});
	}

	if (preflight.kind === "replay") {
		reply.header("idempotency-replayed", "true");
		reply.header("x-idempotency-replayed", "true");
		return reply.status(200).send(preflight.responseData);
	}

	if (!preflight.queueRow) {
		return reply.status(500).send({
			error: "FiscalBufferError",
			message: "Не удалось буферизовать чек коррекции в очереди фискализации",
		});
	}

	const queueRow = preflight.queueRow;

	// Phase 2: Hardware Network I/O OUTSIDE database transaction
	let printResult: Awaited<ReturnType<typeof LanKktDriverService.printFiscalReceipt>>;
	try {
		printResult = await LanKktDriverService.printFiscalReceipt(
			compiled,
			preflight.timeZone ? { timeZone: preflight.timeZone } : undefined,
		);
	} catch (err: unknown) {
		const printErrorMsg =
			err instanceof Error ? err.message : "Ошибка обращения к ККТ при самостоятельной коррекции";
		request.log.warn(
			{ err: printErrorMsg, queueId: queueRow.id },
			"Phase 2 KKT self correction print threw; buffering in hardware_offline",
		);
		printResult = {
			success: false,
			status: "hardware_offline",
			receiptIssuedAt: new Date().toISOString(),
			errorCode: "PRINT_EXCEPTION",
			errorMessage: printErrorMsg,
		};
	}
	const isOffline = printResult.status === "hardware_offline";
	const now = new Date();
	const basePayloadToStore: Record<string, unknown> = {
		...compiled,
		clientMutationId,
		fnSerial: printResult.fnSerial,
		fiscalDocumentNumber: printResult.fiscalDocumentNumber,
		fiscalSign: printResult.fiscalSign,
		ofdVerificationUrl: printResult.ofdVerificationUrl,
		receiptIssuedAt: printResult.receiptIssuedAt,
	};
	const offlinePatch = isOffline
		? buildTransientOfflinePatch(basePayloadToStore, now)
		: null;
	const payloadToStore: Record<string, unknown> = offlinePatch
		? offlinePatch.payloadJson
		: { ...basePayloadToStore, offlineAttempts: 0, nextRetryAt: null };

	// Phase 3: Fast Transaction (Finalize Queue Item)
	await withTenantWriteCtx(orgId, async (tx) => {
		await tx
			.update(fiscalReceiptQueue)
			.set({
				status: offlinePatch ? offlinePatch.status : printResult.status,
				payloadJson: payloadToStore,
				lastError: isOffline ? printResult.errorMessage || "Касса оффлайн при коррекции" : null,
				retryCount: 0,
				printedAt: isOffline ? null : now,
				updatedAt: now,
			})
			.where(and(eq(fiscalReceiptQueue.id, queueRow.id), eq(fiscalReceiptQueue.organizationId, orgId)));
	});

	return reply.status(201).send({
		success: true,
		replayed: false,
		correctionQueueId: queueRow.id,
		status: isOffline ? "hardware_offline" : "completed",
		fnSerial: printResult.fnSerial,
		fiscalDocumentNumber: printResult.fiscalDocumentNumber,
		fiscalSign: printResult.fiscalSign,
		ofdVerificationUrl: printResult.ofdVerificationUrl,
		totalRub: kopecksToNumericString(data.totalKopecks),
		message: "Чек коррекции сформирован",
	});
}
