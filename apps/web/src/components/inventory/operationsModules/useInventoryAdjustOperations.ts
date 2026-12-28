import React, { useCallback, useRef, useState } from "react";
import { generateUuidV7 } from "@dental/shared";
import {
	HttpResponseError,
	extractCleanServerErrorMessage,
	readApiErrorPayload,
	sanitizeServerErrorMessage,
} from "../../../lib/apiResponseHandler.js";
import { denteClinicalMutationHeaders } from "../../../lib/denteRequestHeaders.js";
import { stornoInventoryApi } from "../../../services/inventoryApi.js";
import { logger } from "../../../utils/logger.js";
import { parseStrictFiniteNumber } from "../../../utils/strictNumberParsing.js";
import { showToast } from "../../GlobalToast.js";
import type { InventoryStockAdjustMode } from "../InventoryStockAdjustTypeToggle.js";
import type { InventoryItem } from "../inventoryDataMappers.js";

export interface UseInventoryAdjustOperationsParams {
	readonly effectiveOrgId: string;
	readonly getHeaders: (extra?: Record<string, string>) => Record<string, string>;
	readonly fetchItems: () => Promise<void>;
}

export interface SubmitInventoryStockAdjustmentParams {
	readonly effectiveOrgId: string;
	readonly item: InventoryItem;
	readonly adjustType: InventoryStockAdjustMode;
	readonly adjustAmount: string;
	readonly adjustReason?: string | undefined;
	readonly getHeaders: (extra?: Record<string, string>) => Record<string, string>;
}

export type SubmitInventoryStockAdjustmentResult =
	| {
			readonly ok: true;
			readonly isDeficit: boolean;
			readonly alreadyProcessed?: boolean | undefined;
			readonly toastType: "success" | "warning" | "info";
			readonly toastMessage: string;
	  }
	| {
			readonly ok: false;
			readonly errorMessage: string;
			readonly toastMessage: string;
	  };

export async function submitInventoryStockAdjustment({
	effectiveOrgId,
	item,
	adjustType,
	adjustAmount,
	adjustReason,
	getHeaders,
}: SubmitInventoryStockAdjustmentParams): Promise<SubmitInventoryStockAdjustmentResult> {
	const parsedAmount = parseStrictFiniteNumber(adjustAmount);
	if (parsedAmount === null || parsedAmount <= 0) {
		const msg = "Укажите количество больше нуля, например 1 или 5.";
		return { ok: false, errorMessage: msg, toastMessage: msg };
	}

	const unitLabel = item.unit || "шт.";
	const idempotencyKey = generateUuidV7();

	if (adjustType === "storno") {
		const reasonText = adjustReason?.trim() || "Отмена ошибочного списания";
		try {
			const result = await stornoInventoryApi(
				{
					items: [{ inventoryItemId: item.id, quantity: parsedAmount }],
					reason: reasonText,
				},
				{
					headers: getHeaders(),
					idempotencyKey,
				},
			);
			if (result.alreadyProcessed) {
				return {
					ok: true,
					isDeficit: false,
					alreadyProcessed: true,
					toastType: "info",
					toastMessage: "Этот возврат по сторно уже проведён.",
				};
			}
			if (!result.success || result.stornoCount <= 0) {
				const msg = "Сторно не проведено: не найдена позиция для возврата на склад.";
				return { ok: false, errorMessage: msg, toastMessage: msg };
			}
			return {
				ok: true,
				isDeficit: false,
				toastType: "success",
				toastMessage: `Возвращено по сторно: +${parsedAmount} ${unitLabel}`,
			};
		} catch (err: unknown) {
			logger.error(err);
			const fallback = "Не удалось выполнить сторно. Проверьте связь и повторите попытку.";
			const cleanMessage =
				err instanceof HttpResponseError
					? sanitizeServerErrorMessage(err.message, fallback)
					: fallback;
			return { ok: false, errorMessage: cleanMessage, toastMessage: cleanMessage };
		}
	}

	const adjustment = adjustType === "in" ? parsedAmount : -parsedAmount;

	try {
		const res = await fetch(
			`/api/inventory/${encodeURIComponent(effectiveOrgId)}/${encodeURIComponent(item.id)}/stock`,
			{
				method: "PATCH",
				headers: denteClinicalMutationHeaders({
					...getHeaders({ "Content-Type": "application/json" }),
					"Idempotency-Key": idempotencyKey,
				}),
				body: JSON.stringify({ adjustment, allowOverdraft: true }),
			},
		);

		if (res.ok) {
			const isDeficit =
				adjustType === "out" &&
				(item.stockQuantity <= 0 || parsedAmount > item.stockQuantity);
			return {
				ok: true,
				isDeficit,
				toastType: isDeficit ? "warning" : "success",
				toastMessage: isDeficit
					? "Списано с дефицитом: накладная ещё не внесена, приём не заблокирован."
					: adjustType === "in"
						? `Оприходовано: +${parsedAmount} ${unitLabel}`
						: `Списано: ${parsedAmount} ${unitLabel}`,
			};
		}

		const errPayload = await readApiErrorPayload(res);
		const errorMessage = extractCleanServerErrorMessage(
			errPayload,
			"Не удалось изменить остаток. Проверьте связь и повторите попытку.",
		);
		return { ok: false, errorMessage, toastMessage: errorMessage };
	} catch (err: unknown) {
		logger.error(err);
		const msg = "Не удалось связаться со складом. Повторите попытку.";
		return { ok: false, errorMessage: msg, toastMessage: msg };
	}
}

export function useInventoryAdjustOperations({
	effectiveOrgId,
	getHeaders,
	fetchItems,
}: UseInventoryAdjustOperationsParams) {
	const [adjustingItem, setAdjustingItemState] = useState<InventoryItem | null>(null);
	const [adjustAmount, setAdjustAmountState] = useState("");
	const [adjustReason, setAdjustReasonState] = useState("");
	const [adjustType, setAdjustTypeState] = useState<InventoryStockAdjustMode>("in");
	const [adjustError, setAdjustError] = useState<string | null>(null);
	const isAdjustingStockRef = useRef(false);
	const [isAdjustingStock, setIsAdjustingStock] = useState(false);

	const setAdjustingItem = useCallback((nextItem: InventoryItem | null) => {
		setAdjustingItemState(nextItem);
		setAdjustError(null);
		if (nextItem === null) {
			setAdjustAmountState("");
			setAdjustReasonState("");
		}
	}, []);

	const setAdjustAmount = useCallback((nextAmount: string) => {
		setAdjustAmountState(nextAmount);
		setAdjustError(null);
	}, []);

	const setAdjustReason = useCallback((nextReason: string) => {
		setAdjustReasonState(nextReason);
		setAdjustError(null);
	}, []);

	const setAdjustType = useCallback((nextType: InventoryStockAdjustMode) => {
		setAdjustTypeState(nextType);
		setAdjustError(null);
	}, []);

	const handleAdjustStock = async (e: React.FormEvent) => {
		e.preventDefault();
		if (!adjustingItem) return;
		if (isAdjustingStockRef.current) return;
		isAdjustingStockRef.current = true;
		setIsAdjustingStock(true);
		setAdjustError(null);

		try {
			const result = await submitInventoryStockAdjustment({
				effectiveOrgId,
				item: adjustingItem,
				adjustType,
				adjustAmount,
				adjustReason,
				getHeaders,
			});

			if (result.ok) {
				setAdjustingItem(null);
				showToast(result.toastMessage, result.toastType);
				await fetchItems();
			} else {
				setAdjustError(result.errorMessage);
				showToast(result.toastMessage, "error");
			}
		} finally {
			isAdjustingStockRef.current = false;
			setIsAdjustingStock(false);
		}
	};

	return {
		adjustingItem, setAdjustingItem,
		adjustAmount, setAdjustAmount,
		adjustReason, setAdjustReason,
		adjustType, setAdjustType,
		adjustError, setAdjustError,
		isAdjustingStock,
		handleAdjustStock,
	};
}
