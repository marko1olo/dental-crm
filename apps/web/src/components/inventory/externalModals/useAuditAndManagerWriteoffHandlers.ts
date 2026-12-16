import { generateUuidV7 } from "@dental/shared";
import { isPlainRecord, unwrapApiEnvelope } from "../../../lib/apiResponseHandler.js";
import { clientLogger } from "../../../services/logging/clientLogger.js";
import { showToast } from "../../GlobalToast.js";
import type { WarehouseInventoryAuditDocument } from "../warehouseInventoryEngine.js";

async function readInventoryErrorMessage(
	res: Response,
	contextLabel: string,
	fallbackMessage: string,
): Promise<string> {
	try {
		const rawJson: unknown = await res.json();
		const unwrapped = unwrapApiEnvelope(rawJson);
		for (const candidate of [unwrapped, rawJson]) {
			if (!isPlainRecord(candidate)) continue;
			if (typeof candidate.message === "string" && candidate.message.trim()) {
				return candidate.message;
			}
			if (typeof candidate.error === "string" && candidate.error.trim()) {
				return candidate.error;
			}
		}
	} catch (parseErr) {
		clientLogger.warn(
			`[useAuditAndManagerWriteoffHandlers] ${contextLabel} error JSON parse failed`,
			{ status: res.status, error: String(parseErr) },
			{ module: "Inventory" },
		);
	}
	return fallbackMessage;
}

export interface WarehouseWriteoffItem {
	readonly id: string;
	readonly name: string;
	readonly writeoffQuantity: number;
	readonly unitCostRub?: number | string | undefined;
}

export function useAuditAndManagerWriteoffHandlers(
	organizationId: string,
	fetchItems: () => void,
	getHeaders: (headers?: Record<string, string>) => Record<string, string>,
) {
	const handleInventoryAudit = async (
		doc: WarehouseInventoryAuditDocument,
		onClose: () => void,
	) => {
		try {
			const discrepancyItems = doc.items.filter((it) => it.discrepancyQuantity !== 0);
			if (discrepancyItems.length > 0) {
				const res = await fetch(`/api/inventory/${organizationId}/stock/batch-adjust`, {
					method: "POST",
					headers: getHeaders({
						"Content-Type": "application/json",
						"Idempotency-Key": generateUuidV7(),
					}),
					body: JSON.stringify({
						reason: `Инвентаризация ${doc.documentNumber}`,
						items: discrepancyItems.map((it) => ({
							itemId: it.itemId,
							adjustment: it.discrepancyQuantity,
						})),
					}),
				});
				if (!res.ok) {
					const errMsg = await readInventoryErrorMessage(
						res,
						"Audit",
						`Ошибка корректировки остатков (${res.status})`,
					);
					throw new Error(errMsg);
				}
				try {
					const okJson: unknown = await res.json();
					const okPayload = unwrapApiEnvelope(okJson);
					void okPayload;
				} catch (parseErr) {
					clientLogger.warn("[useAuditAndManagerWriteoffHandlers] Audit response JSON parse failed", {
						error: String(parseErr),
					}, { module: "Inventory" });
				}
				showToast(`Инвентаризация утверждена: скорректировано ${discrepancyItems.length} позиций на складе`, "info");
			} else {
				showToast("Инвентаризация утверждена: расхождений по остаткам не выявлено", "info");
			}
			// Закрываем модалку только при успехе: при ошибке черновик инвентаризации не теряется (мандат 8d/8zq).
			onClose();
		} catch (err) {
			clientLogger.error("[useAuditAndManagerWriteoffHandlers] Inventory audit failed", err, { module: "Inventory" });
			const message = err instanceof Error ? err.message : "Не удалось провести списание/оприходование по инвентаризации";
			showToast(message, "error");
		} finally {
			fetchItems();
		}
	};

	const handleWarehouseManagerWriteoff = async (
		writeoffLines: readonly WarehouseWriteoffItem[],
		onClose: () => void,
	) => {
		try {
			const res = await fetch(`/api/inventory/${organizationId}/deduct`, {
				method: "POST",
				headers: getHeaders({
					"Content-Type": "application/json",
					"Idempotency-Key": generateUuidV7(),
				}),
				body: JSON.stringify({
					organizationId,
					items: (writeoffLines || []).map((line) => ({
						id: line.id,
						inventoryItemId: line.id,
						name: line.name,
						quantity: line.writeoffQuantity,
						unitCostRub: line.unitCostRub,
						allowOverdraft: true,
						reason: `Ручное списание: ${line.name}`,
					})),
					reason: "Ручное списание со склада",
					allowOverdraft: true,
				}),
			});
			if (!res.ok) {
				const errMsg = await readInventoryErrorMessage(
					res,
					"Writeoff",
					`Ошибка списания (${res.status})`,
				);
				throw new Error(errMsg);
			}
			showToast(`Списание материалов успешно проведено (${writeoffLines?.length ?? 0} поз.)`, "success");
			// Закрываем модалку только при успехе: при ошибке список позиций остаётся у руководителя (мандат 8d/8zq).
			onClose();
		} catch (e) {
			clientLogger.error("[useAuditAndManagerWriteoffHandlers] Manager writeoff failed", e, { module: "Inventory" });
			showToast(e instanceof Error ? e.message : "Не удалось провести списание материалов на сервере", "error");
		} finally {
			fetchItems();
		}
	};

	return { handleInventoryAudit, handleWarehouseManagerWriteoff };
}
