import { generateUuidV7, kopecksToRubles } from "@dental/shared";
import {
	extractErrorMessageFromPayload,
	isPlainRecord,
	unwrapApiEnvelope,
} from "../../../lib/apiResponseHandler.js";
import { getDenteAuthHeaders } from "../../../lib/denteRequestHeaders.js";
import { clientLogger } from "../../../services/logging/clientLogger.js";
import { showToast } from "../../GlobalToast.js";
import type { AcceptanceWaybillDocument } from "../acceptanceWaybillsEngine.js";
import { reconcileOverdraftOnReceipt } from "../acceptanceWaybillsEngine.js";

export function reconcileOverdraftForWaybill(
	items: AcceptanceWaybillDocument["items"],
	inventoryItems: ReadonlyArray<{ name: string; stockQuantity: number | string }>,
): number {
	const overdraftItems = inventoryItems.filter((inv) => Number(inv.stockQuantity) < 0);
	let resolvedCount = 0;
	for (const wbItem of items) {
		const matching = overdraftItems.find((d) =>
			d.name.toLowerCase().includes(wbItem.name.toLowerCase().slice(0, 15)),
		);
		if (
			matching &&
			reconcileOverdraftOnReceipt(Number(matching.stockQuantity), wbItem.quantity).clearedDeficit > 0
		) {
			resolvedCount++;
		}
	}
	return resolvedCount;
}

export async function fetchWaybillsFromApi(organizationId: string): Promise<AcceptanceWaybillDocument[]> {
	try {
		const res = await fetch(`/api/inventory/${organizationId}/waybills`, {
			headers: getDenteAuthHeaders(),
		});
		if (!res.ok) {
			clientLogger.warn(
				"[waybillPostingUtils] fetchWaybills HTTP error",
				{ status: res.status },
				{ module: "Inventory" },
			);
			return [];
		}
		const json: unknown = await res.json();
		const payload = unwrapApiEnvelope(json);
		if (isPlainRecord(payload) && Array.isArray(payload.waybills)) {
			return payload.waybills.filter((item): item is AcceptanceWaybillDocument => isPlainRecord(item) && typeof item.id === "string");
		}
	} catch (err) {
		clientLogger.warn("[waybillPostingUtils] fetchWaybills error", err, { module: "Inventory" });
	}
	return [];
}

export async function postWaybillToApi(waybill: AcceptanceWaybillDocument, organizationId?: string): Promise<void> {
	if (!organizationId) return;
	try {
		const isEmptyWarehouse = !waybill.warehouseName.trim();
		const payload = {
			supplierName: waybill.supplier.name.trim(),
			supplierInn: waybill.supplier.inn || null,
			waybillNumber: waybill.waybillNumber,
			receiptDate: waybill.receiptDate,
			...(isEmptyWarehouse ? {} : { warehouseName: waybill.warehouseName.trim() }),
			items: waybill.items.map((it) => {
				const trimmedBatchNumber = it.batchNumber?.trim() ?? "";
				const trimmedExpirationDate = it.expirationDate?.trim() ?? "";
				return {
					...(it.inventoryItemId ? { inventoryItemId: it.inventoryItemId } : {}),
					name: it.name,
					unit: it.unit || "шт",
					...(trimmedBatchNumber ? { batchNumber: trimmedBatchNumber } : {}),
					...(trimmedExpirationDate ? { expirationDate: trimmedExpirationDate } : {}),
					quantity: Number(it.quantity) || 1,
					purchasePricePerUnit: it.unitPriceKopecks ? kopecksToRubles(it.unitPriceKopecks) : 0,
					...(it.unitPriceKopecks !== undefined ? { purchasePriceKopecks: it.unitPriceKopecks } : {}),
				};
			}),
		};
		const res = await fetch(`/api/inventory/${organizationId}/acceptance-waybill`, {
			method: "POST",
			headers: getDenteAuthHeaders({
				"Content-Type": "application/json",
				"Idempotency-Key": generateUuidV7(),
			}),
			body: JSON.stringify(payload),
		});
		if (!res.ok) {
			let msg = `Ошибка проведения накладной (${res.status})`;
			try {
				const rawErr: unknown = await res.json();
				const unwrappedErr = unwrapApiEnvelope(rawErr);
				const fallbackMsg =
					isPlainRecord(unwrappedErr) && typeof unwrappedErr.message === "string" && unwrappedErr.message.trim()
						? unwrappedErr.message.trim()
						: msg;
				msg = extractErrorMessageFromPayload(rawErr, fallbackMsg, res.status);
			} catch (parseErr) {
				clientLogger.warn("[waybillPostingUtils] postWaybill error JSON parse failed", {
					status: res.status,
					error: String(parseErr),
				}, { module: "Inventory" });
			}
			clientLogger.warn("[waybillPostingUtils] postWaybill HTTP error", { status: res.status, msg }, { module: "Inventory" });
			showToast(msg, "error");
			throw new Error(msg);
		}
	} catch (err) {
		clientLogger.warn("[waybillPostingUtils] postWaybill error", err, { module: "Inventory" });
		throw err;
	}
}
