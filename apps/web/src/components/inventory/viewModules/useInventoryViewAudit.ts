import { useCallback, useMemo } from "react";
import { generateUuidV7 } from "@dental/shared";
import { denteClinicalMutationHeaders } from "../../../lib/denteRequestHeaders.js";
import { isPlainRecord, unwrapApiEnvelope } from "../../../lib/apiResponseHandler.js";
import { clientLogger } from "../../../services/logging/clientLogger.js";
import {
	parseStrictFiniteNumber,
	parseStrictRublesToKopecks,
} from "../../../utils/strictNumberParsing.js";
import { showToast } from "../../GlobalToast.js";
import { isDemoShowcaseMode } from "../../../utils/demoModeEngine.js";
import {
	getInventoryClinicTodayYmd,
	resolveInventoryClinicPrintMeta,
} from "../clinicDateHelpers.js";
import type { InventoryItem } from "../useInventoryLogic.js";
import {
	computeAuditLineItem, DEFAULT_COMMISSION_MEMBERS, DEFAULT_INVENTORY_ITEMS_PRESET,
	SOLO_DOCTOR_COMMISSION_MEMBERS, type WarehouseAuditItemLine, type WarehouseInventoryAuditDocument,
} from "../warehouseInventoryEngine.js";

export function useInventoryViewAudit(
	organizationId: string,
	items: readonly InventoryItem[],
	getHeaders: (headers?: Record<string, string>) => Record<string, string>,
	fetchItems: () => Promise<void> | void,
) {
	const auditInitialDoc: WarehouseInventoryAuditDocument = useMemo(() => {
		const auditDate = getInventoryClinicTodayYmd();
		const isDemo = isDemoShowcaseMode();
		const clinicMeta = resolveInventoryClinicPrintMeta();
		const clinicNameRu = clinicMeta.hasClinicName
			? clinicMeta.clinicName
			: "";
		const clinicInn = clinicMeta.inn || "";
		if (!items || items.length === 0) {
			return {
				id: `audit-${Date.now()}`, documentNumber: `АКТ-ИНВ-${auditDate.slice(0, 7).replace("-", "/")}-001`,
				orderNumber: "", orderDate: auditDate, auditStartDate: auditDate, auditEndDate: auditDate, auditDate,
				branchId: organizationId, branchNameRu: "Центральное отделение", warehouseNameRu: "Главный склад расходных материалов",
				molFullName: "Ответственный сотрудник", molPosition: "Старшая медсестра / Администратор", status: "reconciliation" as const,
				commission: isDemo ? DEFAULT_COMMISSION_MEMBERS : SOLO_DOCTOR_COMMISSION_MEMBERS,
				items: isDemo ? [...DEFAULT_INVENTORY_ITEMS_PRESET] : [],
				organizationNameRu: clinicNameRu, organizationOkpo: "", organizationInn: clinicInn,
			};
		}
		const auditItems: WarehouseAuditItemLine[] = items.map((it, idx) => {
			const parsedQty = parseStrictFiniteNumber(it.stockQuantity);
			if (
				parsedQty === null &&
				it.stockQuantity !== null &&
				it.stockQuantity !== undefined &&
				String(it.stockQuantity).trim() !== ""
			) {
				clientLogger.warn("[useInventoryViewAudit] Повреждённый остаток в данных склада", {
					itemId: it.id,
					stockQuantity: String(it.stockQuantity),
				});
			}
			const stockQty = parsedQty ?? 0;
			const parsedCostKop = parseStrictRublesToKopecks(it.unitCostRub);
			if (
				parsedCostKop === null &&
				it.unitCostRub !== null &&
				it.unitCostRub !== undefined &&
				String(it.unitCostRub).trim() !== ""
			) {
				clientLogger.warn("[useInventoryViewAudit] Повреждённая себестоимость в данных склада", {
					itemId: it.id,
					unitCostRub: String(it.unitCostRub),
				});
			}
			return computeAuditLineItem({
				itemId: it.id, sku: it.sku || `SKU-${String(idx + 1).padStart(4, "0")}`, nameRu: it.name,
				category: it.category || "Расходные материалы", unitRu: it.unit || "шт.", okeiCode: "796",
				batchNumber: it.lotNumber || `ПАРТИЯ-${it.id.slice(0, 6)}`, expiryDate: it.expirationDate || "2027-12-31",
				storageLocationRu: "Основной стеллаж", bookQuantity: stockQty, actualQuantity: Math.max(0, stockQty),
				unitCostKopecks: parsedCostKop !== null && parsedCostKop >= 0 ? parsedCostKop : 0,
			}, auditDate);
		});

		return {
			id: `audit-${Date.now()}`, documentNumber: `АКТ-ИНВ-${auditDate.slice(0, 7).replace("-", "/")}-001`,
			orderNumber: "", orderDate: auditDate, auditStartDate: auditDate, auditEndDate: auditDate, auditDate,
			branchId: organizationId, branchNameRu: "Центральное отделение", warehouseNameRu: "Главный склад расходных материалов",
			molFullName: "Ответственный сотрудник", molPosition: "Старшая медсестра / Администратор", status: "reconciliation" as const,
			commission: isDemo ? DEFAULT_COMMISSION_MEMBERS : SOLO_DOCTOR_COMMISSION_MEMBERS, items: auditItems,
			organizationNameRu: clinicNameRu, organizationOkpo: "", organizationInn: clinicInn,
		};
	}, [items, organizationId]);

	const handleApplyInventoryAudit = useCallback(async (doc: WarehouseInventoryAuditDocument) => {
		try {
			const discrepancyItems = doc.items.filter((it) => it.discrepancyQuantity !== 0);
			if (discrepancyItems.length > 0) {
				const headers = denteClinicalMutationHeaders({
					...getHeaders({ "Content-Type": "application/json" }),
					"Idempotency-Key": generateUuidV7(),
				});
				const res = await fetch(`/api/inventory/${organizationId}/stock/batch-adjust`, {
					method: "POST",
					headers,
					body: JSON.stringify({
						reason: `Инвентаризация ${doc.documentNumber}`,
						items: discrepancyItems.map((it) => ({
							itemId: it.itemId,
							adjustment: it.discrepancyQuantity,
						})),
					}),
				});
				if (!res.ok) {
					let errMsg: string | null = null;
					try {
						const rawJson: unknown = await res.json();
						const unwrapped = unwrapApiEnvelope(rawJson);
						for (const candidate of [unwrapped, rawJson]) {
							if (!isPlainRecord(candidate)) continue;
							if (typeof candidate.message === "string" && candidate.message.trim()) {
								errMsg = candidate.message;
								break;
							}
							if (typeof candidate.error === "string" && candidate.error.trim()) {
								errMsg = candidate.error;
								break;
							}
						}
					} catch (parseErr) {
						clientLogger.warn("[useInventoryViewAudit] Error JSON parse failed", {
							status: res.status,
							error: String(parseErr),
						}, { module: "Inventory" });
					}
					throw new Error(errMsg || `Ошибка сервера (${res.status})`);
				}
				try {
					const okJson: unknown = await res.json();
					const okPayload = unwrapApiEnvelope(okJson);
					void okPayload;
				} catch (parseErr) {
					clientLogger.warn("[useInventoryViewAudit] Response JSON parse failed", {
						error: String(parseErr),
					}, { module: "Inventory" });
				}
				showToast(`Инвентаризация утверждена: скорректировано ${discrepancyItems.length} позиций на складе`, "info");
			} else {
				showToast("Инвентаризация утверждена: расхождений по остаткам не выявлено", "info");
			}
		} catch (err) {
			showToast(err instanceof Error ? err.message : "Не удалось провести инвентаризацию", "error");
			throw err;
		} finally {
			fetchItems();
		}
	}, [organizationId, getHeaders, fetchItems]);

	return { auditInitialDoc, handleApplyInventoryAudit };
}
