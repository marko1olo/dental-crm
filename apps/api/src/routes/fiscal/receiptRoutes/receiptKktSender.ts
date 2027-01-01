/**
 * receiptKktSender.ts — Layer 3: LAN KKT Execution, FN QR-Code Generation & Offline Queueing.
 *
 * Implements:
 * - LAN KKT driver dispatch (ATOL / Shtrikh-M / Dreamkas)
 * - FNS 54-FZ FN QR-code string formatting (Tag 1196)
 * - Composite Idempotency-Key validation (<uuid>#<sha256(payload)>)
 * - Hardware offline buffering into fiscalReceiptQueue without blocking checkout
 */

import { randomUUID } from "node:crypto";
import {
	buildFiscalReceiptPayloadSignature,
	kopecksToNumericString,
	verifyFiscalCompositeIdempotencyKey,
	type CreateFiscalReceiptPayloadOutput as CreateFiscalReceiptPayload,
} from "@dental/shared";
import { getClinicWallClockParts, resolveClinicTimeZone } from "@dental/shared/time/clinicTime";
import { and, eq, or, sql } from "drizzle-orm";
import { fiscalReceiptQueue, payments } from "../../../db/schema.js";
import { toPlainRecord } from "../../../lib/safeHttpJson.js";
import { LanKktDriverService } from "../../../services/hardware/index.js";
import { buildTransientOfflinePatch } from "../../../services/hardware/queueModules/fiscalQueueWorker.js";
import { FiscalReceiptFactory, type Ffd12ReceiptPayload } from "../../../services/kkt/FiscalReceiptFactory.js";
import { clinicTimeZone } from "../../../services/reports/managerReports/timezone.js";
import { applyCashBoxFiscalReceipt } from "./receiptCashBoxLedger.js";
import type { DbClientOrTransaction, PrintResultMetadata } from "./types.js";

type FiscalQueueInsertStatus = typeof fiscalReceiptQueue.$inferInsert.status;

const FISCAL_QUEUE_STATUS_MAP: Record<string, FiscalQueueInsertStatus> = {
	pending_print: "pending_print",
	printing: "printing",
	printed: "printed",
	hardware_offline: "hardware_offline",
	offline_pending: "offline_pending",
	dead_letter: "dead_letter",
	failed: "failed",
};

function resolveFiscalQueueStatus(raw: string | undefined): FiscalQueueInsertStatus {
	return (raw ? FISCAL_QUEUE_STATUS_MAP[raw] : undefined) ?? "pending_print";
}

function readOptionalString(val: unknown): string | undefined {
	return typeof val === "string" && val.length > 0 ? val : undefined;
}

/**
 * Генерация канонической строки QR-кода ФН для кассового чека (Тег 1196 по 54-ФЗ).
 * Формат ФНС: t=YYYYMMDDTHHMM&s=000.00&fn=0000000000000000&i=00000&fp=0000000000&n=1
 */
export function generateFnQrCodeString(params: {
	readonly issuedAt: Date | string;
	readonly totalKopecks: number;
	readonly fnSerial: string;
	readonly fiscalDocumentNumber: string | number;
	readonly fiscalSign: string;
	readonly operationType?: number | string | undefined;
	/** Клиника/ККТ в РФ: FNS QR t= обязателен в локальном времени клиники, не в UTC сервера. */
	readonly timeZone?: string | null | undefined;
}): string {
	const dt = new Date(params.issuedAt);
	const resolvedTimeZone = resolveClinicTimeZone(params.timeZone);
	const wall = getClinicWallClockParts(dt, resolvedTimeZone);
	const pad2 = (value: number): string => String(value).padStart(2, "0");
	const timeStr = `${String(wall.year).padStart(4, "0")}${pad2(wall.month)}${pad2(wall.day)}T${pad2(wall.hour)}${pad2(wall.minute)}`;

	const sumStr = kopecksToNumericString(params.totalKopecks);
	const nType = params.operationType ? String(params.operationType) : "1";

	return `t=${timeStr}&s=${sumStr}&fn=${params.fnSerial}&i=${params.fiscalDocumentNumber}&fp=${params.fiscalSign}&n=${nType}`;
}

export interface ExistingReceiptCheckResult {
	readonly isExisting: boolean;
	readonly isReplayed: boolean;
	readonly isConflict: boolean;
	readonly responseData?: Record<string, unknown> | undefined;
	readonly statusCode?: number | undefined;
}

/**
 * Проверка ранее зарегистрированного чека по clientMutationId в рамках единой ACID блокировки.
 */
export async function checkExistingIdempotentReceipt(
	tx: DbClientOrTransaction,
	orgId: string,
	mutationId: string,
	data: CreateFiscalReceiptPayload,
): Promise<ExistingReceiptCheckResult> {
	const rawMutation = mutationId;
	const baseMutation = mutationId.includes("#") ? mutationId.split("#")[0] : mutationId;
	const existingQueueRows = await tx
		.select()
		.from(fiscalReceiptQueue)
		.where(
			and(
				eq(fiscalReceiptQueue.organizationId, orgId),
				or(
					sql`${fiscalReceiptQueue.payloadJson}->>'clientMutationId' = ${rawMutation}`,
					sql`${fiscalReceiptQueue.payloadJson}->>'clientMutationId' = ${baseMutation}`,
				),
			),
		)
		.limit(1);

	const existingRow = existingQueueRows[0];
	if (!existingRow) {
		return { isExisting: false, isReplayed: false, isConflict: false };
	}

	const storedPayload = toPlainRecord(existingRow.payloadJson);
	const signature = buildFiscalReceiptPayloadSignature(data);
	const verification = verifyFiscalCompositeIdempotencyKey(mutationId, signature);

	const totalKopecksMatch = Number(storedPayload["totalKopecks"]) === data.totalKopecks;
	const opTypeMatch =
		Number(storedPayload["tag1054_operationType"]) ===
		FiscalReceiptFactory.resolveTag1054(data.operationType);

	if (verification.isValid && totalKopecksMatch && opTypeMatch) {
		const isZeroAct = Boolean(storedPayload["isWarrantyZeroAct"]);
		const responseData: Record<string, unknown> = {
			success: true,
			replayed: true,
			queueId: existingRow.id,
			status: existingRow.status,
			fnSerial: isZeroAct ? null : (readOptionalString(storedPayload["fnSerial"]) ?? null),
			fiscalDocumentNumber: isZeroAct ? null : (readOptionalString(storedPayload["fiscalDocumentNumber"]) ?? null),
			fiscalSign: isZeroAct ? null : (readOptionalString(storedPayload["fiscalSign"]) ?? null),
			receiptIssuedAt: existingRow.printedAt
				? existingRow.printedAt.toISOString()
				: null,
			ofdVerificationUrl: isZeroAct
				? ""
				: (readOptionalString(storedPayload["ofdVerificationUrl"]) ?? ""),
			qrString: isZeroAct ? null : (readOptionalString(storedPayload["qrString"]) ?? null),
			compiledReceipt: storedPayload,
			hardwareWarning: existingRow.lastError ?? null,
		};

		if (isZeroAct) {
			responseData.isWarrantyZeroAct = true;
			responseData.warrantyActNumber = storedPayload["warrantyActNumber"];
		}

		return {
			isExisting: true,
			isReplayed: true,
			isConflict: false,
			statusCode: 200,
			responseData,
		};
	}

	return {
		isExisting: true,
		isReplayed: false,
		isConflict: true,
		statusCode: 409,
		responseData: {
			error: "FiscalReceiptConflictError",
			message:
				"Чек с таким ключом операции (clientMutationId) уже был зарегистрирован с другими реквизитами или суммой.",
			details: {
				expectedHash: verification.expectedHash,
				actualHash: verification.actualHash,
			},
		},
	};
}

/**
 * Создание предварительной записи чека в fiscalReceiptQueue перед сетевым обращением к ККТ (Outbox Pattern).
 */
export async function bufferPendingFiscalReceipt(
	tx: DbClientOrTransaction,
	orgId: string,
	data: CreateFiscalReceiptPayload,
	compiled: Ffd12ReceiptPayload,
): Promise<typeof fiscalReceiptQueue.$inferSelect> {
	const externalRequestId = randomUUID();
	const payloadToStore: Record<string, unknown> = {
		...compiled,
		clientMutationId: data.clientMutationId ?? null,
		externalRequestId,
	};

	const [queueRow] = await tx
		.insert(fiscalReceiptQueue)
		.values({
			organizationId: orgId,
			visitId: data.visitId || null,
			clientMutationId: data.clientMutationId ?? null,
			externalRequestId,
			receiptType: data.operationType,
			status: "pending_print",
			payloadJson: payloadToStore,
			lastError: null,
			retryCount: 0,
			printedAt: null,
		})
		.returning();

	if (!queueRow) {
		throw new Error("Не удалось создать запись в очереди фискализации");
	}

	return queueRow;
}

/**
 * Финализация записи в fiscalReceiptQueue по результатам сетевого ответа ККТ и проводка кассы.
 */
export async function finalizeKktPrintAndBuffer(
	tx: DbClientOrTransaction,
	orgId: string,
	queueId: string,
	data: CreateFiscalReceiptPayload,
	compiled: Ffd12ReceiptPayload,
	printResult: PrintResultMetadata,
	options?: { readonly timeZone?: string | null | undefined },
): Promise<Record<string, unknown>> {
	const isOffline = printResult.status === "hardware_offline";
	const now = new Date();

	// Ensure payment record exists if clientMutationId was provided and not yet created
	let paymentId =
		"paymentId" in data && typeof data.paymentId === "string"
			? data.paymentId
			: null;
	let insertedPaymentNow = false;
	if (data.clientMutationId && data.patientId) {
		const totalKop = data.totalKopecks || 0;
		const [existing] = await tx
			.select({ id: payments.id })
			.from(payments)
			.where(
				and(
					eq(payments.organizationId, orgId),
					eq(payments.clientMutationId, data.clientMutationId),
				),
			)
			.limit(1);

		if (!existing) {
			const [inserted] = await tx
				.insert(payments)
				.values({
					organizationId: orgId,
					patientId: data.patientId,
					visitId: data.visitId || null,
					method: data.electronicCardKopecks ? "card" : data.sbpKopecks ? "online" : "cash",
					status: "paid",
					amountKopecks: BigInt(totalKop),
					paidAt: now,
					clientMutationId: data.clientMutationId,
					note: `Фискальный платёж (${data.operationType})`,
				})
				.onConflictDoNothing()
				.returning({ id: payments.id });
			if (inserted) {
				paymentId = inserted.id;
				insertedPaymentNow = true;
			} else {
				const [raced] = await tx
					.select({ id: payments.id })
					.from(payments)
					.where(
						and(
							eq(payments.organizationId, orgId),
							eq(payments.clientMutationId, data.clientMutationId),
						),
					)
					.limit(1);
				if (raced) {
					paymentId = raced.id;
				}
			}
		} else {
			paymentId = existing.id;
		}
	}

	let effectiveQrString: string | null = printResult.qrString || null;
	if (!effectiveQrString && printResult.fnSerial && printResult.fiscalDocumentNumber && printResult.fiscalSign) {
		const resolvedTz = resolveClinicTimeZone(
			options?.timeZone !== undefined ? options.timeZone : await clinicTimeZone(orgId, tx),
		);
		effectiveQrString = generateFnQrCodeString({
			issuedAt: printResult.receiptIssuedAt || now,
			totalKopecks: data.totalKopecks,
			fnSerial: printResult.fnSerial,
			fiscalDocumentNumber: printResult.fiscalDocumentNumber,
			fiscalSign: printResult.fiscalSign,
			operationType: FiscalReceiptFactory.resolveTag1054(data.operationType),
			timeZone: resolvedTz,
		});
	}

	const effectiveOfdVerificationUrl = printResult.ofdVerificationUrl ?? "";
	const effectiveLastError = isOffline
		? printResult.errorMessage || "Касса не отвечает или закончилась чековая лента — чек поставлен в очередь"
		: null;

	const basePayloadToStore: Record<string, unknown> = {
		...compiled,
		clientMutationId: data.clientMutationId ?? null,
		fnSerial: printResult.fnSerial,
		fiscalDocumentNumber: printResult.fiscalDocumentNumber,
		fiscalSign: printResult.fiscalSign,
		ofdVerificationUrl: effectiveOfdVerificationUrl,
		qrString: effectiveQrString,
		receiptIssuedAt: printResult.receiptIssuedAt,
	};

	const offlinePatch = isOffline
		? buildTransientOfflinePatch(basePayloadToStore, now)
		: null;

	const payloadToStore: Record<string, unknown> = offlinePatch
		? offlinePatch.payloadJson
		: { ...basePayloadToStore, offlineAttempts: 0, nextRetryAt: null };

	const [queueRow] = await tx
		.update(fiscalReceiptQueue)
		.set({
			paymentId: paymentId ?? undefined,
			status: offlinePatch ? offlinePatch.status : resolveFiscalQueueStatus(printResult.status),
			payloadJson: payloadToStore,
			lastError: effectiveLastError,
			retryCount: 0,
			printedAt: isOffline ? null : now,
			updatedAt: now,
		})
		.where(
			and(
				eq(fiscalReceiptQueue.id, queueId),
				eq(fiscalReceiptQueue.organizationId, orgId),
			),
		)
		.returning();

	await applyCashBoxFiscalReceipt(tx, orgId, data, printResult, {
		skipDuplicatePaymentCheck: insertedPaymentNow,
	});

	return {
		success: true,
		replayed: false,
		queueId: queueRow?.id || queueId,
		status: queueRow?.status,
		queueStatus: queueRow?.status,
		fnSerial: printResult.fnSerial,
		fiscalDocumentNumber: printResult.fiscalDocumentNumber,
		fiscalSign: printResult.fiscalSign,
		receiptIssuedAt: printResult.receiptIssuedAt,
		ofdVerificationUrl: effectiveOfdVerificationUrl,
		qrString: effectiveQrString,
		compiledReceipt: compiled,
		hardwareWarning: effectiveLastError,
	};
}
