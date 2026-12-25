/**
 * DENTE CRM — 54-FZ Fiscal Receipt Queue Buffer & Auto-Retry Manager.
 *
 * Provides statutory resilience when fiscal register hardware is offline,
 * connection drops, or cashier paper runs out:
 * - Buffers receipts in local state and backend `fiscal_receipt_queue`
 * - Automatic background retry loop on hardware recovery
 * - Notifies subscribers when receipts are successfully printed or offline
 * - 54-FZ idempotency and audit logs
 */

import { generateUuidV7 } from "@dental/shared";
import { z } from "zod";
import { HttpResponseError } from "../../lib/apiResponseHandler.js";
import { denteClinicalMutationHeaders } from "../../lib/denteRequestHeaders.js";
import {
	safeLocalStorageGetItem,
	safeLocalStorageRemoveItem,
	safeLocalStorageSetItem,
} from "../../lib/safeLocalStorage.js";
import {
	buildCleanReadHeaders,
	buildOptionalQuerySuffix,
	buildStandardReadErrorMessage,
	readAndValidateJsonResponse,
	type ReadApiRequestOptions,
} from "../emrApi.js";
import type {
	FiscalReceiptPrintPayload,
	FiscalReceiptPrintResult,
	QueueOverflowTelemetry,
	QueuedFiscalReceiptItem,
} from "./hardwareTypes.js";
import { KktLanPrinterService } from "./kktLanPrinter.js";
import { logger } from "../../utils/logger.js";

const queuedFiscalReceiptItemSchema: z.ZodType<QueuedFiscalReceiptItem> = z.object({
	id: z.string().min(1),
	organizationId: z.string().optional(),
	paymentId: z.string().nullable().optional(),
	visitId: z.string().nullable().optional(),
	receiptType: z.string(),
	status: z.enum(["pending_print", "hardware_offline", "printed", "failed"]),
	payload: z.object({
		clinicName: z.string().optional(),
		clientMutationId: z.string().optional(),
		patientId: z.string().optional(),
		visitId: z.string().optional(),
		operationType: z.enum(["income", "income_return", "expense", "expense_return"]),
		customerContact: z.string().optional(),
		cashierFullName: z.string(),
		cashierInn: z.string().optional(),
		items: z.array(
			z.object({
				name: z.string(),
				priceRub: z.number(),
				quantity: z.number(),
				amountRub: z.number(),
				vatRate: z.enum(["vat_20", "vat_10", "vat_0", "vat_none"]).optional(),
				paymentMethod: z.enum(["full_payment", "advance", "prepayment", "full_prepayment"]).optional(),
				paymentSubject: z.enum(["service", "commodity", "goods_with_marking"]).optional(),
				medicalServiceCode804n: z.string().optional(),
				markingCode: z.string().optional(),
			}),
		),
		totalRub: z.number(),
		cashRub: z.number().optional(),
		electronicRub: z.number().optional(),
		sbpRub: z.number().optional(),
		prepaidRub: z.number().optional(),
		taxationSystem: z.enum(["usn_income", "usn_income_expense", "osn", "psn"]).optional(),
		taxDeductionCategory: z.enum(["code_1_standard", "code_2_expensive_treatment"]).optional(),
	}),
	retryCount: z.number(),
	lastError: z.string().nullable().optional(),
	printedAt: z.string().nullable().optional(),
	createdAt: z.string(),
	updatedAt: z.string(),
	persisted: z.boolean().optional(),
});

type QueueEventListener = (items: QueuedFiscalReceiptItem[]) => void;
type ReceiptPrintedListener = (receipt: QueuedFiscalReceiptItem, result: FiscalReceiptPrintResult) => void;

export class FiscalReceiptQueueManager {
	public static readonly MAX_QUEUE_CAPACITY = 2000;
	public static readonly MAX_RETRY_LIMIT = 10;
	public static readonly STORAGE_KEY = "dente_queued_fiscal_receipts_v1";
	private static inMemoryQueue = new Map<string, QueuedFiscalReceiptItem>();
	private static queueListeners = new Set<QueueEventListener>();
	private static printedListeners = new Set<ReceiptPrintedListener>();
	private static autoRetryTimer: NodeJS.Timeout | null = null;
	private static isAutoRetrying = false;
	private static evictedPrintedCount = 0;

	/**
	 * Loads pending receipts from persistent offline storage into memory.
	 */
	public static loadFromStorage(): void {
		try {
			const raw = safeLocalStorageGetItem(this.STORAGE_KEY);
			if (raw) {
				const rawParsed: unknown = JSON.parse(raw);
				const listParsed = z.array(queuedFiscalReceiptItemSchema).safeParse(rawParsed);
				if (listParsed.success) {
					for (const item of listParsed.data) {
						if (item.id && !this.inMemoryQueue.has(item.id)) {
							this.inMemoryQueue.set(item.id, item);
						}
					}
				} else {
					logger.warn("[FiscalReceiptQueueManager] Invalid stored queue payload ignored", listParsed.error.issues);
				}
			}
		} catch (err) {
			logger.warn("[FiscalReceiptQueueManager] Storage load error:", err);
		}
	}

	/**
	 * Persists unprinted and offline receipts to offline storage.
	 * Returns `false` when storage is unavailable or exceeds quota (item remains in memory only).
	 */
	public static saveToStorage(): boolean {
		try {
			const itemsToSave = Array.from(this.inMemoryQueue.values())
				.filter((i) => i.status === "pending_print" || i.status === "hardware_offline" || i.status === "failed")
				.slice(-200);
			const saved = safeLocalStorageSetItem(this.STORAGE_KEY, JSON.stringify(itemsToSave), true);
			if (!saved) {
				logger.warn("[FiscalReceiptQueueManager] Storage save returned false (quota exceeded or unavailable)");
			}
			return saved;
		} catch (err) {
			logger.warn("[FiscalReceiptQueueManager] Storage save error:", err);
			return false;
		}
	}

	/**
	 * Subscribes to queue changes.
	 */
	public static subscribe(listener: QueueEventListener): () => void {
		this.queueListeners.add(listener);
		listener(this.getAllQueuedItems());
		return () => {
			this.queueListeners.delete(listener);
		};
	}

	/**
	 * Subscribes to receipt printed events.
	 */
	public static onReceiptPrinted(listener: ReceiptPrintedListener): () => void {
		this.printedListeners.add(listener);
		return () => {
			this.printedListeners.delete(listener);
		};
	}

	private static notifyListeners(): void {
		const items = this.getAllQueuedItems();
		for (const listener of this.queueListeners) {
			try {
				listener(items);
			} catch (err) {
				logger.error("[FiscalReceiptQueueManager] Listener error:", err);
			}
		}
	}

	/**
	 * Returns queue telemetry and capacity metrics.
	 */
	public static getQueueTelemetry(): QueueOverflowTelemetry {
		const items = this.getAllQueuedItems();
		const pendingCount = items.filter((i) => i.status === "pending_print" || i.status === "hardware_offline").length;
		const printedCount = items.filter((i) => i.status === "printed").length;
		const failedCount = items.filter((i) => i.status === "failed").length;

		return {
			maxCapacity: this.MAX_QUEUE_CAPACITY,
			currentSize: items.length,
			pendingCount,
			printedCount,
			failedCount,
			evictedPrintedCount: this.evictedPrintedCount,
		};
	}

	/**
	 * Calculates exponential backoff delay with jitter (in ms).
	 */
	public static calculateBackoffDelay(retryCount: number, baseMs = 1000, maxMs = 60000): number {
		const exponential = baseMs * Math.pow(2, Math.min(retryCount, 6));
		let jitter = 0;
		if (typeof globalThis !== "undefined" && globalThis.crypto?.getRandomValues) {
			const buf = new Uint32Array(1);
			globalThis.crypto.getRandomValues(buf);
			jitter = (buf[0] ?? 0) % 500;
		} else {
			jitter = (retryCount * 73 + 127) % 500;
		}
		return Math.min(maxMs, exponential + jitter);
	}

	/**
	 * Returns all items in the queue.
	 */
	public static getAllQueuedItems(): QueuedFiscalReceiptItem[] {
		return Array.from(this.inMemoryQueue.values()).sort(
			(a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime(),
		);
	}

	/**
	 * Returns items pending print or offline.
	 */
	public static getPendingItems(): QueuedFiscalReceiptItem[] {
		return this.getAllQueuedItems().filter(
			(item) => item.status === "pending_print" || item.status === "hardware_offline",
		);
	}

	/**
	 * Buffers a receipt in the queue when KKT hardware is offline or out of paper.
	 * Enforces capacity limits and evicts oldest already-printed receipts if full.
	 */
	public static enqueueReceipt(
		payload: FiscalReceiptPrintPayload,
		reason = "Кассовый аппарат временно недоступен или закончилась бумага",
		queueId?: string,
	): QueuedFiscalReceiptItem {
		const trimmedQueueId = queueId?.trim();
		const trimmedMutationId = payload.clientMutationId?.trim();
		// Deduplicate double-tap offline receipt submissions sharing queueId or clientMutationId
		if (trimmedQueueId) {
			const byId = this.inMemoryQueue.get(trimmedQueueId);
			if (byId) return byId;
		}
		if (trimmedMutationId) {
			for (const existing of this.inMemoryQueue.values()) {
				if (existing.payload.clientMutationId === trimmedMutationId) {
					return existing;
				}
			}
		}

		const id = trimmedQueueId || generateUuidV7();
		const now = new Date().toISOString();

		// Reject invalid negative or non-finite totals — never treat as warranty or printed.
		if (!Number.isFinite(payload.totalRub) || payload.totalRub < 0) {
			const item: QueuedFiscalReceiptItem = {
				id,
				paymentId: undefined,
				visitId: payload.visitId,
				receiptType: payload.operationType,
				status: "failed",
				payload,
				retryCount: 0,
				lastError: "Сумма чека должна быть неотрицательным числом. Для возврата используйте операцию «Возврат прихода».",
				createdAt: now,
				updatedAt: now,
			};
			this.inMemoryQueue.set(id, item);
			const persisted = this.saveToStorage();
			const finalItem: QueuedFiscalReceiptItem = { ...item, persisted };
			this.inMemoryQueue.set(id, finalItem);
			this.notifyListeners();
			return finalItem;
		}

		// Mandate 8e: Гарантийный прием и 100% скидки (0.00 ₽) — фискальный чек в ККТ не направляется
		if (payload.totalRub === 0) {
			const item: QueuedFiscalReceiptItem = {
				id,
				paymentId: undefined,
				visitId: payload.visitId,
				receiptType: payload.operationType,
				status: "printed",
				payload,
				retryCount: 0,
				lastError: null,
				printedAt: now,
				createdAt: now,
				updatedAt: now,
			};
			this.inMemoryQueue.set(id, item);
			const persisted = this.saveToStorage();
			const finalItem: QueuedFiscalReceiptItem = { ...item, persisted };
			this.inMemoryQueue.set(id, finalItem);
			this.notifyListeners();
			return finalItem;
		}

		// Enforce capacity bounds
		if (this.inMemoryQueue.size >= this.MAX_QUEUE_CAPACITY) {
			// Find and evict oldest printed receipts first
			const printedItems = this.getAllQueuedItems()
				.filter((i) => i.status === "printed")
				.reverse();

			const toEvict = printedItems[0];
			if (toEvict) {
				this.inMemoryQueue.delete(toEvict.id);
				this.evictedPrintedCount++;
			} else {
				// If queue is completely full of unprinted/failed items, evict oldest failed item
				const failedItems = this.getAllQueuedItems()
					.filter((i) => i.status === "failed")
					.reverse();
				const oldestFailed = failedItems[0];
				if (oldestFailed) {
					this.inMemoryQueue.delete(oldestFailed.id);
				} else {
					logger.warn("[FiscalReceiptQueueManager] Queue capacity reached max limit, forcing oldest unprinted item eviction to prevent OOM.");
					const oldest = this.getAllQueuedItems().reverse()[0];
					if (oldest) this.inMemoryQueue.delete(oldest.id);
				}
			}
		}

		const item: QueuedFiscalReceiptItem = {
			id,
			paymentId: undefined,
			visitId: payload.visitId,
			receiptType: payload.operationType,
			status: "hardware_offline",
			payload,
			retryCount: 1,
			lastError: reason,
			createdAt: now,
			updatedAt: now,
		};

		this.inMemoryQueue.set(id, item);
		const persisted = this.saveToStorage();
		const finalItem: QueuedFiscalReceiptItem = { ...item, persisted };
		this.inMemoryQueue.set(id, finalItem);
		this.notifyListeners();
		return finalItem;
	}

	/**
	 * Instant 1-click fallback: queues receipt as offline buffered when KKT hardware is offline or cashier uses autonomous terminal.
	 */
	public static enqueueOfflineFallback(
		payload: FiscalReceiptPrintPayload,
		reason = "Оплата через автономный терминал (без ККТ) / чек отложен",
		queueId?: string,
	): QueuedFiscalReceiptItem {
		return this.enqueueReceipt(payload, reason, queueId);
	}

	/**
	 * Retries printing a specific queued receipt.
	 * Implements Dead Letter Queue (DLQ) state when exceeding MAX_RETRY_LIMIT.
	 */
	public static async retryReceipt(id: string): Promise<FiscalReceiptPrintResult> {
		const item = this.inMemoryQueue.get(id);
		if (!item) {
			return {
				success: false,
				status: "hardware_offline",
				error: "Запись в очереди чеков не найдена",
			};
		}

		const nextRetryCount = item.retryCount + 1;
		const now = new Date().toISOString();

		// Reject invalid negative or non-finite totals — never fabricate fiscal signs or mark printed.
		if (!Number.isFinite(item.payload.totalRub) || item.payload.totalRub < 0) {
			const errorMsg = "Сумма чека должна быть неотрицательным числом. Для возврата используйте операцию «Возврат прихода».";
			const failedItem: QueuedFiscalReceiptItem = {
				...item,
				status: "failed",
				lastError: errorMsg,
				retryCount: nextRetryCount,
				updatedAt: now,
			};
			this.inMemoryQueue.set(id, failedItem);
			const persisted = this.saveToStorage();
			this.inMemoryQueue.set(id, { ...failedItem, persisted });
			this.notifyListeners();
			return {
				success: false,
				status: "hardware_offline",
				error: errorMsg,
			};
		}

		// Mandate 8e: Гарантийный прием и 100% скидки (0.00 ₽) — фискальный чек в ККТ не направляется (без ФН/ФД/ФПД)
		if (item.payload.totalRub === 0) {
			const printedAt = item.printedAt || now;
			const updatedItem: QueuedFiscalReceiptItem = {
				...item,
				status: "printed",
				printedAt,
				lastError: null,
				retryCount: nextRetryCount,
				updatedAt: now,
			};
			this.inMemoryQueue.set(id, updatedItem);
			const persisted = this.saveToStorage();
			this.inMemoryQueue.set(id, { ...updatedItem, persisted });
			this.notifyListeners();
			return {
				success: true,
				status: "printed",
				printedAt,
			};
		}

		// Dead Letter Queue transition
		if (nextRetryCount > this.MAX_RETRY_LIMIT) {
			const failedItem: QueuedFiscalReceiptItem = {
				...item,
				status: "failed",
				lastError: `Превышен лимит попыток печати (${this.MAX_RETRY_LIMIT}). Чек помещен в карантин ошибок для ручной обработки кассиром.`,
				retryCount: nextRetryCount,
				updatedAt: now,
			};
			this.inMemoryQueue.set(id, failedItem);
			this.notifyListeners();
			this.saveToStorage();
			return {
				success: false,
				status: "hardware_offline",
				error: failedItem.lastError || "Превышен лимит попыток печати",
			};
		}

		const printResult = await KktLanPrinterService.printReceipt(item.payload);

		if (printResult.success && printResult.status === "printed") {
			const updatedItem: QueuedFiscalReceiptItem = {
				...item,
				status: "printed",
				printedAt: printResult.printedAt || now,
				lastError: null,
				retryCount: nextRetryCount,
				updatedAt: now,
			};
			this.inMemoryQueue.set(id, updatedItem);
			this.notifyListeners();
			this.saveToStorage();

			for (const listener of this.printedListeners) {
				try {
					listener(updatedItem, printResult);
				} catch (err) {
					logger.error("[FiscalReceiptQueueManager] OnPrinted listener error:", err);
				}
			}

			return printResult;
		}

		// Still offline
		const updatedItem: QueuedFiscalReceiptItem = {
			...item,
			status: "hardware_offline",
			lastError: printResult.error || "Кассовый аппарат по-прежнему недоступен",
			retryCount: nextRetryCount,
			updatedAt: now,
		};
		this.inMemoryQueue.set(id, updatedItem);
		this.notifyListeners();
		this.saveToStorage();
		return printResult;
	}

	/**
	 * Flushes all pending and offline receipts in the queue.
	 */
	public static async flushAllPending(): Promise<{
		totalProcessed: number;
		printedCount: number;
		failedCount: number;
	}> {
		const pending = this.getPendingItems();
		if (pending.length === 0) {
			return { totalProcessed: 0, printedCount: 0, failedCount: 0 };
		}

		// First, check device health
		const health = await KktLanPrinterService.checkDeviceHealth();
		if (!health.online || !health.paperOk) {
			// Update errors
			for (const item of pending) {
				const updated: QueuedFiscalReceiptItem = {
					...item,
					status: "hardware_offline",
					lastError: health.error || "Кассовый аппарат недоступен или закончилась бумага",
					retryCount: item.retryCount + 1,
					updatedAt: new Date().toISOString(),
				};
				this.inMemoryQueue.set(item.id, updated);
			}
			this.notifyListeners();
			this.saveToStorage();
			return {
				totalProcessed: pending.length,
				printedCount: 0,
				failedCount: pending.length,
			};
		}

		let printedCount = 0;
		let failedCount = 0;

		for (const item of pending) {
			const res = await this.retryReceipt(item.id);
			if (res.success) {
				printedCount++;
			} else {
				failedCount++;
			}
		}

		return {
			totalProcessed: pending.length,
			printedCount,
			failedCount,
		};
	}

	private static visibilityListener: (() => void) | null = null;

	/**
	 * Starts background auto-retry loop for offline receipts.
	 */
	public static startAutoRetryLoop(intervalMs = 15000): void {
		if (this.isAutoRetrying) return;
		this.isAutoRetrying = true;

		if (typeof document !== "undefined" && !this.visibilityListener) {
			this.visibilityListener = () => {
				if (!document.hidden && this.getPendingItems().length > 0) {
					void this.flushAllPending().catch((err) => {
						logger.error("[FiscalReceiptQueueManager] Visibility resume flush error:", err);
					});
				}
			};
			document.addEventListener("visibilitychange", this.visibilityListener);
		}

		this.autoRetryTimer = setInterval(async () => {
			if (typeof document !== "undefined" && document.hidden) return;
			const pending = this.getPendingItems();
			if (pending.length > 0) {
				try {
					await this.flushAllPending();
				} catch (err) {
					logger.error("[FiscalReceiptQueueManager] Auto-retry loop error:", err);
				}
			}
		}, intervalMs);
		if (this.autoRetryTimer && typeof this.autoRetryTimer === "object" && "unref" in this.autoRetryTimer && typeof this.autoRetryTimer.unref === "function") {
			this.autoRetryTimer.unref();
		}
	}

	/**
	 * Stops background auto-retry loop.
	 */
	public static stopAutoRetryLoop(): void {
		if (this.autoRetryTimer) {
			clearInterval(this.autoRetryTimer);
			this.autoRetryTimer = null;
		}
		if (typeof document !== "undefined" && this.visibilityListener) {
			document.removeEventListener("visibilitychange", this.visibilityListener);
			this.visibilityListener = null;
		}
		this.isAutoRetrying = false;
	}

	/**
	 * Resets in-memory queue state (useful for tests).
	 */
	public static clearQueue(): void {
		this.inMemoryQueue.clear();
		this.queueListeners.clear();
		this.printedListeners.clear();
		safeLocalStorageRemoveItem(this.STORAGE_KEY);
	}
}

// Auto-hydrate pending offline fiscal receipts from persistent storage on module load
FiscalReceiptQueueManager.loadFromStorage();

export const fiscalQueueFilterStatusSchema = z.enum([
	"pending_print",
	"hardware_offline",
	"offline_pending",
	"printed",
	"failed",
	"dead_letter",
	"all",
]);

export const fiscalQueueItemStatusSchema = z.enum([
	"pending_print",
	"printing",
	"printed",
	"hardware_offline",
	"offline_pending",
	"dead_letter",
	"failed",
]);

export const fiscalQueueItemSchema = z
	.object({
		id: z.string(),
		organizationId: z.string(),
		paymentId: z.string().nullable(),
		visitId: z.string().nullable(),
		workstationId: z.string().nullable(),
		fiscalProvider: z.string(),
		externalRequestId: z.string().nullable(),
		nextRetryAt: z.string(),
		markingValidationJson: z.record(z.string(), z.unknown()).nullable(),
		clientMutationId: z.string().nullable(),
		receiptType: z.string(),
		status: fiscalQueueItemStatusSchema,
		payloadJson: z.unknown(),
		retryCount: z.number().int().nonnegative(),
		lastError: z.string().nullable(),
		printedAt: z.string().nullable(),
		createdAt: z.string(),
		updatedAt: z.string(),
	})
	.passthrough();

export const fiscalQueueResponseSchema = z
	.object({
		items: z.array(fiscalQueueItemSchema),
		total: z.number().int().nonnegative(),
	})
	.passthrough();

export type FiscalQueueFilterStatus = z.infer<
	typeof fiscalQueueFilterStatusSchema
>;
export type FiscalQueueItemStatus = z.infer<typeof fiscalQueueItemStatusSchema>;
export type FiscalQueueItem = z.infer<typeof fiscalQueueItemSchema>;
export type FiscalQueueResponse = z.infer<typeof fiscalQueueResponseSchema>;

export interface FiscalQueueQuery {
	readonly status?: FiscalQueueFilterStatus | undefined;
	readonly limit?: number | undefined;
}

function fallbackFiscalQueueError(status: number): string {
	return buildStandardReadErrorMessage(
		status,
		"очереди кассовых чеков",
		"Очередь кассовых чеков не найдена.",
	);
}

export async function fetchFiscalQueueApi(
	query?: FiscalQueueQuery,
	options?: ReadApiRequestOptions,
): Promise<FiscalQueueResponse> {
	const search = new URLSearchParams();
	if (query?.status !== undefined) {
		search.set("status", query.status);
	}
	if (query?.limit !== undefined) {
		if (!Number.isInteger(query.limit) || query.limit < 1 || query.limit > 100) {
			throw new HttpResponseError(
				"Ограничение очереди чеков должно быть целым числом от 1 до 100.",
				400,
			);
		}
		search.set("limit", String(query.limit));
	}
	const suffix = buildOptionalQuerySuffix(search);

	const res = await fetch(`/api/fiscal/queue${suffix}`, {
		method: "GET",
		headers: buildCleanReadHeaders(options?.headers),
		...(options?.signal ? { signal: options.signal } : {}),
	});

	return readAndValidateJsonResponse(
		res,
		fiscalQueueResponseSchema,
		"fiscalReceiptQueueManager",
		"очереди кассовых чеков",
		fallbackFiscalQueueError,
	);
}

const fiscalQueueRetryResponseSchema = z
	.object({
		success: z.boolean(),
		status: z.string().optional(),
		retryCount: z.number().int().nonnegative().optional(),
		item: z.unknown().optional(),
		error: z.string().optional(),
	})
	.passthrough();

const fiscalQueueRetryAllResponseSchema = z
	.object({
		success: z.literal(true),
		totalProcessed: z.number().int().nonnegative(),
		processedCount: z.number().int().nonnegative(),
		printedCount: z.number().int().nonnegative(),
		failedCount: z.number().int().nonnegative(),
		deviceStatus: z.unknown().optional(),
	})
	.passthrough();

const fiscalAutoRetryToggleResponseSchema = z
	.object({
		success: z.literal(true),
		message: z.string(),
	})
	.passthrough();

const kktTestConnectionResponseSchema = z
	.object({
		success: z.boolean(),
		host: z.string(),
		port: z.number().int(),
		latencyMs: z.number().optional(),
		error: z.string().nullable().optional(),
	})
	.passthrough();

const fiscalValidateResponseSchema = z.record(z.string(), z.unknown());

export interface FiscalMutationRequestOptions {
	readonly headers?: Readonly<Record<string, string>> | undefined;
	readonly idempotencyKey?: string | undefined;
	readonly signal?: AbortSignal | undefined;
}

function buildFiscalMutationHeaders(
	options?: FiscalMutationRequestOptions,
): Record<string, string> {
	const cleaned = buildCleanReadHeaders(options?.headers);
	return denteClinicalMutationHeaders({
		...cleaned,
		"Content-Type": "application/json",
		"Idempotency-Key": options?.idempotencyKey?.trim() || generateUuidV7(),
	});
}

export async function retryFiscalQueueItemApi(
	queueItemId: string,
	options?: FiscalMutationRequestOptions,
): Promise<z.infer<typeof fiscalQueueRetryResponseSchema>> {
	const trimmedId = queueItemId.trim();
	if (!trimmedId) {
		throw new HttpResponseError("Укажите запись очереди кассовых чеков.", 400);
	}
	const res = await fetch(
		`/api/fiscal/queue/${encodeURIComponent(trimmedId)}/retry`,
		{
			method: "POST",
			headers: buildFiscalMutationHeaders(options),
			body: JSON.stringify({}),
			...(options?.signal ? { signal: options.signal } : {}),
		},
	);
	return readAndValidateJsonResponse(
		res,
		fiscalQueueRetryResponseSchema,
		"fiscalReceiptQueueManager",
		"повторной отправки чека",
		(status) =>
			buildStandardReadErrorMessage(
				status,
				"повторной отправки чека",
				"Запись очереди кассовых чеков не найдена.",
			),
	);
}

export async function retryAllFiscalQueueItemsApi(
	options?: FiscalMutationRequestOptions,
): Promise<z.infer<typeof fiscalQueueRetryAllResponseSchema>> {
	const res = await fetch("/api/fiscal/queue/retry-all", {
		method: "POST",
		headers: buildFiscalMutationHeaders(options),
		body: JSON.stringify({}),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	return readAndValidateJsonResponse(
		res,
		fiscalQueueRetryAllResponseSchema,
		"fiscalReceiptQueueManager",
		"повторной отправки очереди чеков",
		(status) =>
			buildStandardReadErrorMessage(
				status,
				"повторной отправки очереди чеков",
				"Очередь кассовых чеков не найдена.",
			),
	);
}

export async function startFiscalQueueAutoRetryApi(
	options?: FiscalMutationRequestOptions,
): Promise<z.infer<typeof fiscalAutoRetryToggleResponseSchema>> {
	const res = await fetch("/api/fiscal/queue/auto-retry/start", {
		method: "POST",
		headers: buildFiscalMutationHeaders(options),
		body: JSON.stringify({}),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	return readAndValidateJsonResponse(
		res,
		fiscalAutoRetryToggleResponseSchema,
		"fiscalReceiptQueueManager",
		"запуска автоповтора печати чеков",
		(status) =>
			buildStandardReadErrorMessage(
				status,
				"запуска автоповтора печати чеков",
				"Служба автоповтора печати недоступна.",
			),
	);
}

export async function stopFiscalQueueAutoRetryApi(
	options?: FiscalMutationRequestOptions,
): Promise<z.infer<typeof fiscalAutoRetryToggleResponseSchema>> {
	const res = await fetch("/api/fiscal/queue/auto-retry/stop", {
		method: "POST",
		headers: buildFiscalMutationHeaders(options),
		body: JSON.stringify({}),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	return readAndValidateJsonResponse(
		res,
		fiscalAutoRetryToggleResponseSchema,
		"fiscalReceiptQueueManager",
		"остановки автоповтора печати чеков",
		(status) =>
			buildStandardReadErrorMessage(
				status,
				"остановки автоповтора печати чеков",
				"Служба автоповтора печати недоступна.",
			),
	);
}

export async function testKktDeviceConnectionApi(
	payload: { readonly host: string; readonly port?: number | undefined; readonly timeoutMs?: number | undefined },
	options?: FiscalMutationRequestOptions,
): Promise<z.infer<typeof kktTestConnectionResponseSchema>> {
	const trimmedHost = payload.host.trim();
	if (!trimmedHost) {
		throw new HttpResponseError("Укажите сетевой адрес кассового аппарата.", 400);
	}
	const res = await fetch("/api/fiscal/devices/test-connection", {
		method: "POST",
		headers: buildFiscalMutationHeaders(options),
		body: JSON.stringify({
			host: trimmedHost,
			...(payload.port !== undefined ? { port: payload.port } : {}),
			...(payload.timeoutMs !== undefined ? { timeoutMs: payload.timeoutMs } : {}),
		}),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	return readAndValidateJsonResponse(
		res,
		kktTestConnectionResponseSchema,
		"fiscalReceiptQueueManager",
		"проверки связи с кассовым аппаратом",
		(status) =>
			buildStandardReadErrorMessage(
				status,
				"проверки связи с кассовым аппаратом",
				"Кассовый аппарат не отвечает по указанному адресу.",
			),
	);
}

export async function validateFiscalReceiptDraftApi(
	payload: Record<string, unknown>,
	options?: FiscalMutationRequestOptions,
): Promise<Record<string, unknown>> {
	const res = await fetch("/api/fiscal/validate", {
		method: "POST",
		headers: buildFiscalMutationHeaders(options),
		body: JSON.stringify(payload),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	return readAndValidateJsonResponse(
		res,
		fiscalValidateResponseSchema,
		"fiscalReceiptQueueManager",
		"проверки позиций кассового чека",
		(status) =>
			buildStandardReadErrorMessage(
				status,
				"проверки позиций кассового чека",
				"Не удалось проверить состав кассового чека.",
			),
	);
}
