import {
	generateUuidV7,
	kopecksToRubles,
	type EndoMaterialConsumableEstimate,
	type EndoStageStamp,
} from "@dental/shared";
import { emitClinicEvent } from "../../../lib/clinicEventBus";
import { denteQueryClient } from "../../../lib/queryClient";
import { deductEndoInventoryMaterialsApi } from "../../../services/endoApi";
import { clientLogger } from "../../../services/logging/clientLogger";
import { showToast } from "../../GlobalToast";

export interface DispatchEndoMaterialsDeductionParams {
	readonly activeTooth: number;
	readonly stageStamp: EndoStageStamp;
	readonly materials: readonly EndoMaterialConsumableEstimate[];
	readonly moduleName: "EndodonticStudioModal" | "ChairsideEndoQuickBar";
	readonly baseUrl?: string | undefined;
}

function resolveBrowserOrigin(): string {
	if (typeof window === "undefined") return "";
	const origin = window.location?.origin;
	return origin && origin !== "null" ? origin : "";
}

/**
 * Списывает расходники эндодонтического протокола в фоне (списание в минус без блокировки приёма)
 * и после подтверждения сервера обновляет живой список остатков через `inventory:reload` и React Query.
 */
export function dispatchEndoMaterialsDeductionInBackground(
	params: DispatchEndoMaterialsDeductionParams,
): Promise<void> | null {
	const { activeTooth, stageStamp, materials, moduleName } = params;
	if (materials.length === 0) return null;
	const baseUrl = params.baseUrl ?? resolveBrowserOrigin();
	if (!baseUrl || baseUrl === "null") return null;

	const idempotencyKey = generateUuidV7();
	const stageLabel = stageStamp === "COMPLETED" ? "постоянная обтурация" : "временная паста";

	return deductEndoInventoryMaterialsApi(
		{
			materials: materials.map((m) => ({
				inventoryItemId: m.itemId,
				id: m.itemId,
				itemId: m.itemId,
				name: m.itemName,
				itemName: m.itemName,
				quantity: m.quantity,
				unitCostRub: m.costPriceKopecks ? kopecksToRubles(m.costPriceKopecks) : 0,
			})),
			allowOverdraft: true,
			reason: `Автоматическое списание материалов для зуба #${activeTooth} (списание в минус)`,
			notes: `Эндодонтический протокол #${activeTooth} (${stageLabel})`,
		},
		{ baseUrl, idempotencyKey },
	)
		.then(() => {
			emitClinicEvent("inventory:reload", {
				source: "endo-materials-deduct",
				toothNumber: activeTooth,
				stageStamp,
			});
			void denteQueryClient.invalidateQueries({ queryKey: ["inventory"] });
			void denteQueryClient.invalidateQueries({ queryKey: ["warehouse"] });
		})
		.catch((err: unknown) => {
			clientLogger.error("Ошибка фонового списания материалов", err, { module: moduleName });
			showToast(
				"Склад: не удалось списать материалы в фоне — приём можно продолжать, проверьте остатки позже",
				"warning",
				3000,
			);
		});
}
