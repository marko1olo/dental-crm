/**
 * useFiscalOperations.ts
 *
 * DENTE Dental CRM — 54-FZ Fiscal Operations & Hardware Queue Hook.
 * Governed by Mandate 8e (Doctor & Cashier Autonomy) and Mandate 8bi.
 *
 * Consolidates around canonical FiscalReceiptQueueManager (SSOT).
 */

import { useCallback, useEffect, useState } from "react";
import { kopecksToRubles } from "@dental/shared";
import { showToast } from "../components/GlobalToast.js";
import { clientLogger } from "../services/logging/clientLogger.js";
import { FiscalReceiptQueueManager } from "../services/hardware/fiscalReceiptQueueManager.js";
import type {
	FiscalReceiptLineItem,
	FiscalReceiptPrintPayload,
	QueuedFiscalReceiptItem,
} from "../services/hardware/hardwareTypes.js";
import { parseStrictFiniteNumber } from "../utils/strictNumberParsing.js";

export type OfflineFiscalReceipt = QueuedFiscalReceiptItem;

export interface FiscalOperationInput {
	visitId?: string;
	paymentId?: string;
	payload: FiscalReceiptPrintPayload | Record<string, unknown>;
	amountRub?: number;
	clientMutationId?: string;
}

export interface FiscalOperationResult {
	success: boolean;
	isOfflineQueued: boolean;
	receiptId?: string;
	persisted?: boolean;
	message: string;
	error?: string;
}

function readProp(source: unknown, key: string): unknown {
	return typeof source === "object" && source !== null ? Reflect.get(source, key) : undefined;
}

function parseFiscalVatRate(value: unknown): FiscalReceiptLineItem["vatRate"] {
	if (value === "vat_20" || value === "vat_10" || value === "vat_0" || value === "vat_none") {
		return value;
	}
	return undefined;
}

export function useFiscalOperations() {
	const [isOnline, setIsOnline] = useState<boolean>(() => {
		return typeof navigator !== "undefined" ? navigator.onLine : true;
	});

	const [pendingReceipts, setPendingReceipts] = useState<QueuedFiscalReceiptItem[]>(() => {
		return FiscalReceiptQueueManager.getPendingItems();
	});
	const [isSyncing, setIsSyncing] = useState<boolean>(false);

	useEffect(() => {
		const handleOnline = () => {
			setIsOnline(true);
			void FiscalReceiptQueueManager.flushAllPending();
		};
		const handleOffline = () => setIsOnline(false);

		if (typeof window !== "undefined") {
			window.addEventListener("online", handleOnline);
			window.addEventListener("offline", handleOffline);
		}

		FiscalReceiptQueueManager.startAutoRetryLoop(15000);

		const unsubscribe = FiscalReceiptQueueManager.subscribe(() => {
			setPendingReceipts(FiscalReceiptQueueManager.getPendingItems());
		});

		return () => {
			if (typeof window !== "undefined") {
				window.removeEventListener("online", handleOnline);
				window.removeEventListener("offline", handleOffline);
			}
			unsubscribe();
		};
	}, []);

	const queueOfflineReceipt = useCallback(
		async (input: FiscalOperationInput, reason?: string): Promise<QueuedFiscalReceiptItem> => {
			const p: Record<string, unknown> = Object.fromEntries(Object.entries(input.payload));
			const rawItems = Array.isArray(p.items) ? p.items : [];
			const parsedTotalRub =
				input.amountRub !== undefined
					? parseStrictFiniteNumber(input.amountRub)
					: p.totalRub !== undefined
						? parseStrictFiniteNumber(p.totalRub)
						: (() => {
								const totalKop = parseStrictFiniteNumber(p.totalKopecks);
								return totalKop !== null ? kopecksToRubles(totalKop) : null;
							})();
			if (parsedTotalRub === null || !Number.isFinite(parsedTotalRub) || parsedTotalRub < 0) {
				throw new Error("Сумма чека должна быть неотрицательным числом.");
			}
			const parsedElectronicRub = p.electronicRub !== undefined ? parseStrictFiniteNumber(p.electronicRub) : undefined;
			const parsedCashRub = p.cashRub !== undefined ? parseStrictFiniteNumber(p.cashRub) : undefined;
			const parsedSbpRub = p.sbpRub !== undefined ? parseStrictFiniteNumber(p.sbpRub) : undefined;
			const parsedPrepaidRub = p.prepaidRub !== undefined ? parseStrictFiniteNumber(p.prepaidRub) : undefined;

			const printPayload: FiscalReceiptPrintPayload = {
				clinicName: typeof p.clinicName === "string" ? p.clinicName : "",
				cashierFullName: typeof p.cashierFullName === "string" ? p.cashierFullName : "",
				customerContact: typeof p.customerContact === "string" ? p.customerContact : typeof p.clientContact === "string" ? p.clientContact : "",
				operationType: p.operationType === "income_return" || p.operationType === "expense" || p.operationType === "expense_return" ? p.operationType : "income",
				items: rawItems.map((it) => {
					const rawPriceRub = readProp(it, "priceRub");
					const rawPriceKop = readProp(it, "priceKopecks");
					const rawAmountRub = readProp(it, "amountRub");
					const rawAmountKop = readProp(it, "amountKopecks");
					const rawName = readProp(it, "name");
					const rawQty = readProp(it, "quantity");
					const rawVatRate = readProp(it, "vatRate");
					const priceFromRub = rawPriceRub !== undefined ? parseStrictFiniteNumber(rawPriceRub) : null;
					const priceFromKop = rawPriceKop !== undefined ? parseStrictFiniteNumber(rawPriceKop) : null;
					const priceRub = priceFromRub !== null ? priceFromRub : priceFromKop !== null ? kopecksToRubles(priceFromKop) : Number.NaN;
					const amountFromRub = rawAmountRub !== undefined ? parseStrictFiniteNumber(rawAmountRub) : null;
					const amountFromKop = rawAmountKop !== undefined ? parseStrictFiniteNumber(rawAmountKop) : null;
					const amountRub = amountFromRub !== null ? amountFromRub : amountFromKop !== null ? kopecksToRubles(amountFromKop) : Number.NaN;
					const parsedQty = rawQty !== undefined ? parseStrictFiniteNumber(rawQty) : 1;
					if (!Number.isFinite(priceRub) || priceRub < 0 || !Number.isFinite(amountRub) || amountRub < 0) {
						throw new Error("Позиция чека содержит некорректную цену или сумму.");
					}
					if (parsedQty === null || parsedQty <= 0) {
						throw new Error("Позиция чека содержит некорректное количество.");
					}
					const vatRate = parseFiscalVatRate(rawVatRate);
					return {
						name: typeof rawName === "string" ? rawName.trim() : "",
						priceRub,
						quantity: parsedQty,
						amountRub,
						...(vatRate !== undefined ? { vatRate } : {}),
					};
				}),
				totalRub: parsedTotalRub,
				...(parsedElectronicRub !== undefined && parsedElectronicRub !== null ? { electronicRub: parsedElectronicRub } : {}),
				...(parsedCashRub !== undefined && parsedCashRub !== null ? { cashRub: parsedCashRub } : {}),
				...(parsedSbpRub !== undefined && parsedSbpRub !== null ? { sbpRub: parsedSbpRub } : {}),
				...(parsedPrepaidRub !== undefined && parsedPrepaidRub !== null ? { prepaidRub: parsedPrepaidRub } : {}),
				visitId: input.visitId || (typeof p.visitId === "string" ? p.visitId : undefined),
			};

			const item = FiscalReceiptQueueManager.enqueueReceipt(
				printPayload,
				reason || (!isOnline ? "Отсутствует сетевое подключение" : "Сбой сетевого запроса к ОФД"),
				input.clientMutationId,
			);

			if (item.status === "failed") {
				showToast(item.lastError || "Не удалось поставить чек в очередь печати.", "error", 5000);
			} else if (item.persisted === false) {
				showToast(
					"Чек удержан только в памяти вкладки — не удалось сохранить в браузер. Не закрывайте страницу до печати.",
					"warning",
					7000,
				);
			} else {
				showToast("Оплачено (Ожидает фискализации в очереди)", "info", 5000);
			}

			return item;
		},
		[isOnline],
	);

	const executeFiscalOperation = useCallback(
		async (
			input: FiscalOperationInput,
			onlineOperation: () => Promise<void | Response | unknown>,
		): Promise<FiscalOperationResult> => {
			if (!isOnline || (typeof navigator !== "undefined" && !navigator.onLine)) {
				try {
					const item = await queueOfflineReceipt(
						input,
						"Офлайн-режим: касса сохранена в локальный буфер",
					);
					if (item.status === "failed") {
						return {
							success: false,
							isOfflineQueued: false,
							receiptId: item.id,
							...(item.persisted !== undefined ? { persisted: item.persisted } : {}),
							message: "Не удалось поставить чек в очередь фискализации",
							...(item.lastError ? { error: item.lastError } : {}),
						};
					}
					return {
						success: true,
						isOfflineQueued: true,
						receiptId: item.id,
						...(item.persisted !== undefined ? { persisted: item.persisted } : {}),
						message:
							item.persisted === false
								? "Чек удержан только в памяти вкладки — не удалось сохранить в браузер"
								: "Оплата зафиксирована, чек в очереди фискализации",
					};
				} catch (queueErr: unknown) {
					const queueErrorMsg = queueErr instanceof Error ? queueErr.message : String(queueErr);
					clientLogger.warn("[useFiscalOperations] Не удалось поставить чек в офлайн-очередь", queueErr, {
						module: "useFiscalOperations",
					});
					showToast("Не удалось поставить чек в очередь печати — проверьте связь и повторите.", "error", 5000);
					return {
						success: false,
						isOfflineQueued: false,
						message: "Не удалось поставить чек в очередь фискализации",
						error: queueErrorMsg,
					};
				}
			}

			try {
				await onlineOperation();
				return {
					success: true,
					isOfflineQueued: false,
					message: "Чек фискализирован",
				};
			} catch (err: unknown) {
				const errorMsg = err instanceof Error ? err.message : String(err);
				clientLogger.warn("[useFiscalOperations] Ошибка фискализации, ставим чек в очередь", err, {
					module: "useFiscalOperations",
				});
				try {
					const item = await queueOfflineReceipt(input, errorMsg);
					if (item.status === "failed") {
						return {
							success: false,
							isOfflineQueued: false,
							receiptId: item.id,
							...(item.persisted !== undefined ? { persisted: item.persisted } : {}),
							message: "Не удалось фискализировать чек и поставить его в очередь",
							error: item.lastError || errorMsg,
						};
					}
					return {
						success: true,
						isOfflineQueued: true,
						receiptId: item.id,
						...(item.persisted !== undefined ? { persisted: item.persisted } : {}),
						message:
							item.persisted === false
								? "Чек удержан только в памяти вкладки — не удалось сохранить в браузер"
								: "Оплата зафиксирована, чек в очереди фискализации",
						error: errorMsg,
					};
				} catch (queueErr: unknown) {
					const queueErrorMsg = queueErr instanceof Error ? queueErr.message : String(queueErr);
					clientLogger.warn("[useFiscalOperations] Не удалось поставить чек в очередь после сбоя", queueErr, {
						module: "useFiscalOperations",
					});
					showToast("Не удалось отправить чек и сохранить его в очередь. Повторите печать чека.", "error", 5000);
					return {
						success: false,
						isOfflineQueued: false,
						message: "Не удалось фискализировать чек и поставить его в очередь",
						error: `${errorMsg}; ошибка очереди: ${queueErrorMsg}`,
					};
				}
			}
		},
		[isOnline, queueOfflineReceipt],
	);

	const syncQueue = useCallback(async () => {
		if (isSyncing) return;
		setIsSyncing(true);
		try {
			const result = await FiscalReceiptQueueManager.flushAllPending();
			if (result.printedCount > 0) {
				showToast(
					`Синхронизировано чеков из очереди: ${result.printedCount}`,
					"success",
					4000,
				);
			}
			return {
				syncedCount: result.printedCount,
				failedCount: result.failedCount,
				total: result.totalProcessed,
			};
		} finally {
			setIsSyncing(false);
		}
	}, [isSyncing]);

	return {
		isOnline,
		pendingCount: pendingReceipts.length,
		pendingReceipts,
		hasPendingReceipts: pendingReceipts.length > 0,
		isSyncing,
		queueOfflineReceipt,
		executeFiscalOperation,
		syncQueue,
	};
}

export default useFiscalOperations;
