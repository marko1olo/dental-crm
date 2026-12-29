/**
 * apps/web/src/components/inventory/writeoff/useConsumablesBatchWriteoff.ts
 *
 * Канонический хук логики выборки смены, подсчета дефицита, расчета овердрафта
 * и пакетного списания расходных материалов по закрытым визитам (Мандаты 8e, 8n).
 */

import { useEffect, useMemo, useState } from "react";
import {
	escapeHtml,
	generateUuidV7,
	isValidUuid,
	processClinicalMaterialWriteoff,
	formatClinicalMaterialWriteoffAct,
	type ClinicalConsumableNorm,
	type ClinicalMaterialWriteoffResult,
	type MaterialWriteoffTier,
} from "@dental/shared";
import {
	extractErrorMessageFromPayload,
	isPlainRecord,
	unwrapApiEnvelope,
} from "../../../lib/apiResponseHandler.js";
import { showToast } from "../../GlobalToast.js";
import { DentePrintEngine } from "../../print/DentePrintEngine.js";
import { clientLogger } from "../../../services/logging/clientLogger.js";
import { parseStrictRublesToKopecks } from "../../../utils/strictNumberParsing.js";
import { useInventoryStore } from "../../../store/inventoryStore.js";
import { selectActiveBranchId, useClinicShellStore } from "../../../store/useClinicShellStore.js";
import { useShallow } from "zustand/react/shallow";
import { resolveActiveOfflineOrgScope } from "../../../lib/orgScope.js";
import { getInventoryClinicTodayYmd } from "../clinicDateHelpers.js";

async function safeReadWriteoffErrorMessage(res: Response, fallback: string): Promise<string> {
	try {
		const text = await res.text();
		if (!text.trim()) return fallback;
		const parsed: unknown = JSON.parse(text);
		return extractErrorMessageFromPayload(parsed, fallback, res.status);
	} catch (err) {
		clientLogger.warn("[useConsumablesBatchWriteoff] Failed to parse error JSON", err, { status: res.status });
		return fallback;
	}
}

function readWriteoffSuccessMessage(raw: unknown, fallback: string): string {
	const unwrapped = unwrapApiEnvelope(raw);
	if (isPlainRecord(unwrapped) && typeof unwrapped.message === "string" && unwrapped.message.trim()) {
		return unwrapped.message;
	}
	if (isPlainRecord(raw) && typeof raw.message === "string" && raw.message.trim()) {
		return raw.message;
	}
	return fallback;
}

function isShiftBatchWriteoffData(value: unknown): value is ShiftBatchWriteoffData {
	return (
		isPlainRecord(value) &&
		typeof value.date === "string" &&
		isPlainRecord(value.shiftStats) &&
		Array.isArray(value.consumablesSummary)
	);
}

export interface ShiftConsumableItem {
	itemId: string;
	itemName: string;
	category?: string | undefined;
	unit: string;
	qtyToDeduct: number;
	currentStock: number;
	projectedStock: number;
	isOverdraft: boolean;
	deficit: number;
	defaultCostRub?: string | number | undefined;
	tier?: MaterialWriteoffTier | undefined;
	canOmit?: boolean | undefined;
	canAdjustQuantity?: boolean | undefined;
	isOmitted?: boolean | undefined;
	actualQuantity?: number | undefined;
	baseQtyToDeduct?: number | undefined;
}

const OVERHEAD_NAME_RE = /перчат|салфет|бахил|маск|нагрудн|слюноотсос|пылесос|стакан|валик/i;

export function resolveShiftItemTier(item: Pick<ShiftConsumableItem, "tier" | "itemName" | "category">): MaterialWriteoffTier {
	if (item.tier === "cheap_overhead" || item.tier === "expensive_clinical") {
		return item.tier;
	}
	const probe = `${item.itemName} ${item.category ?? ""}`;
	return OVERHEAD_NAME_RE.test(probe) ? "cheap_overhead" : "expensive_clinical";
}

function normalizeShiftItemWithClinicalFlags(item: ShiftConsumableItem): ShiftConsumableItem {
	const tier = resolveShiftItemTier(item);
	const canOmit = item.canOmit ?? tier === "expensive_clinical";
	const canAdjustQuantity = item.canAdjustQuantity ?? tier === "expensive_clinical";
	const baseQtyToDeduct = item.baseQtyToDeduct ?? item.qtyToDeduct;
	const isOmitted = Boolean(canOmit && item.isOmitted);
	const effectiveQty = isOmitted
		? 0
		: canAdjustQuantity && item.actualQuantity !== undefined && item.actualQuantity > 0
			? item.actualQuantity
			: item.qtyToDeduct;
	const projectedStock = Number((item.currentStock - effectiveQty).toFixed(2));
	const isOverdraft = projectedStock < 0;
	const deficit = isOverdraft ? Math.abs(projectedStock) : 0;

	return {
		...item,
		tier,
		canOmit,
		canAdjustQuantity,
		isOmitted,
		baseQtyToDeduct,
		qtyToDeduct: effectiveQty,
		projectedStock,
		isOverdraft,
		deficit,
	};
}

export interface ShiftBatchWriteoffData {
	date: string;
	shiftStats: {
		completedVisitsCount: number;
		totalProceduresCount: number;
		breakdown: Array<{ name: string; count: number; code?: string | undefined }>;
	};
	consumablesSummary: ShiftConsumableItem[];
	totalItemsCount: number;
	overdraftItemsCount: number;
	isAlreadyDeducted: boolean;
}

export const DEFAULT_SHIFT_DATA: ShiftBatchWriteoffData = {
	date: getInventoryClinicTodayYmd(),
	shiftStats: {
		completedVisitsCount: 0,
		totalProceduresCount: 0,
		breakdown: [],
	},
	consumablesSummary: [],
	totalItemsCount: 0,
	overdraftItemsCount: 0,
	isAlreadyDeducted: false,
};

export interface UseConsumablesBatchWriteoffOptions {
	isOpen: boolean;
	organizationId?: string | undefined;
	initialShiftData?: ShiftBatchWriteoffData | undefined;
	getHeaders?: ((extra?: Record<string, string> | undefined) => Record<string, string>) | undefined;
	stockBatches?: readonly unknown[] | undefined;
	warehouseItems?: readonly unknown[] | undefined;
	onWriteoffCompleted?: (() => void | Promise<void>) | undefined;
	onDeductionComplete?: (() => void | Promise<void>) | undefined;
	onConfirmWriteoff?: ((doc?: ShiftBatchWriteoffData) => void | Promise<void>) | undefined;
	onClose: () => void;
}

export function buildConsumablesWriteoffActHtml(
	data: ShiftBatchWriteoffData,
	twoLevelWriteoff: ClinicalMaterialWriteoffResult,
): string {
	const actText = formatClinicalMaterialWriteoffAct(twoLevelWriteoff);
	const rowsHtml = data.consumablesSummary.map((c, i) => `
			<tr>
				<td style="border:1px solid #cbd5e1;padding:6px;text-align:center;">${i + 1}</td>
				<td style="border:1px solid #cbd5e1;padding:6px;text-align:left;">${escapeHtml(c.itemName)}${c.isOmitted ? " (ВН: не использован)" : ""}</td>
				<td style="border:1px solid #cbd5e1;padding:6px;text-align:center;">${escapeHtml(c.unit)}</td>
				<td style="border:1px solid #cbd5e1;padding:6px;text-align:center;font-weight:bold;">${escapeHtml(c.isOmitted ? 0 : c.qtyToDeduct)}</td>
				<td style="border:1px solid #cbd5e1;padding:6px;text-align:center;">${escapeHtml(c.currentStock)}</td>
				<td style="border:1px solid #cbd5e1;padding:6px;text-align:center;color:${c.isOverdraft ? "#b45309" : "#0f172a"};">${escapeHtml(c.projectedStock)}${c.isOverdraft ? " (в минус)" : ""}</td>
			</tr>`).join("");
	return `<!DOCTYPE html><html lang="ru"><head><meta charset="utf-8"/><title>Акт списания материалов — ${escapeHtml(data.date)}</title>
			<style>body{font-family:-apple-system,BlinkMacSystemFont,sans-serif;padding:24px;color:#0f172a}table{width:100%;border-collapse:collapse;margin:16px 0;font-size:13px}th{background:#f8fafc;border:1px solid #cbd5e1;padding:8px}pre{background:#f8fafc;border:1px solid #e2e8f0;padding:12px;border-radius:8px;font-size:11px;white-space:pre-wrap}.footer{margin-top:32px;display:flex;justify-content:space-between;font-size:13px}</style>
			</head><body><h2>Акт 2-уровневого списания материалов смены (${escapeHtml(data.date)})</h2><p style="font-size:13px;color:#64748b">Завершено приёмов: <strong>${escapeHtml(data.shiftStats.completedVisitsCount)}</strong></p><table><thead><tr><th>№</th><th>Материал</th><th>Ед.</th><th>Списано</th><th>Было</th><th>Остаток</th></tr></thead><tbody>${rowsHtml}</tbody></table><pre>${escapeHtml(actText)}</pre><div class="footer"><div>Отпустил со склада: _________</div><div>Принял в кабинете: _________</div></div></body></html>`;
}

export async function syncShiftWriteoffLocalStock(
	organizationId: string | undefined,
	activeItems: readonly ShiftConsumableItem[],
	deductStock: (
		orgId: string,
		deductions: readonly { inventoryItemId: string; itemName: string; quantity: number }[],
		options?: { skipNetworkSync?: boolean },
	) => Promise<unknown>,
): Promise<string | null> {
	if (activeItems.length === 0) return null;
	const resolvedOrgScope = resolveActiveOfflineOrgScope(organizationId);
	const deductions = activeItems.map((item) => ({
		inventoryItemId: item.itemId,
		itemName: item.itemName,
		quantity: item.qtyToDeduct,
	}));
	await deductStock(resolvedOrgScope, deductions, { skipNetworkSync: true });
	return resolvedOrgScope;
}

export function buildQuickSurgeryWriteoffPayload(
	activeBranchId: string | null | undefined,
): { readonly clinicId?: string } {
	const trimmed = typeof activeBranchId === "string" ? activeBranchId.trim() : "";
	return trimmed && isValidUuid(trimmed) ? { clinicId: trimmed } : {};
}

export function useConsumablesBatchWriteoff({
	isOpen,
	organizationId = "",
	initialShiftData,
	getHeaders,
	stockBatches,
	warehouseItems,
	onWriteoffCompleted,
	onDeductionComplete,
	onConfirmWriteoff,
	onClose,
}: UseConsumablesBatchWriteoffOptions) {
	const [data, setData] = useState<ShiftBatchWriteoffData>(
		() => initialShiftData || { ...DEFAULT_SHIFT_DATA, date: getInventoryClinicTodayYmd() },
	);
	const [isLoading, setIsLoading] = useState(false);
	const [isSubmitting, setIsSubmitting] = useState(false);
	const [statusMessage, setStatusMessage] = useState<string | null>(null);

	const inventoryStore = useInventoryStore(useShallow((s) => s));
	const activeBranchId = useClinicShellStore(selectActiveBranchId);

	useEffect(() => {
		if (!isOpen) return;
		let isMounted = true;
		const loadSummary = async () => {
			setIsLoading(true);
			try {
				const headers = getHeaders ? getHeaders() : {};
				const res = await fetch("/api/inventory/shift-summary", { headers });
				if (res.ok) {
					const resJson: unknown = await res.json();
					const payload = unwrapApiEnvelope(resJson);
					if (isMounted && isShiftBatchWriteoffData(payload)) setData(payload);
				} else {
					const errMsg = await safeReadWriteoffErrorMessage(res, "Не удалось загрузить сводку списания смены");
					clientLogger.warn("[useConsumablesBatchWriteoff] Shift summary request failed", { status: res.status, errMsg }, { module: "Inventory" });
				}
			} catch (err) {
				clientLogger.warn("[useConsumablesBatchWriteoff] Не удалось загрузить сводку списания смены, используются техкарты по умолчанию", err, { module: "Inventory" });
			} finally {
				if (isMounted) setIsLoading(false);
			}
		};
		loadSummary();
		return () => { isMounted = false; };
	}, [isOpen, organizationId, getHeaders]);

	const hasOverdraft =
		Boolean(stockBatches?.some((b) => isPlainRecord(b) && typeof b.quantityAvailable === "number" && b.quantityAvailable <= 0)) ||
		Boolean(warehouseItems?.some((w) => {
			if (!isPlainRecord(w)) return false;
			const qty = typeof w.stockQuantity === "number" ? w.stockQuantity : typeof w.quantity === "number" ? w.quantity : undefined;
			return typeof qty === "number" && qty <= 0;
		})) ||
		data.consumablesSummary.some((c) => c.isOverdraft);

	const twoLevelWriteoff: ClinicalMaterialWriteoffResult = useMemo(() => {
		const norms: ClinicalConsumableNorm[] = data.consumablesSummary.map((raw) => {
			const item = normalizeShiftItemWithClinicalFlags(raw);
			const parsedCostKop = parseStrictRublesToKopecks(item.defaultCostRub);
			if (
				parsedCostKop === null &&
				item.defaultCostRub !== null &&
				item.defaultCostRub !== undefined &&
				String(item.defaultCostRub).trim() !== ""
			) {
				clientLogger.warn("[useConsumablesBatchWriteoff] Повреждённая себестоимость расходника", {
					itemId: item.itemId,
					defaultCostRub: String(item.defaultCostRub),
				});
			}
			return {
				inventoryItemId: item.itemId,
				itemName: item.itemName,
				tier: item.tier ?? "expensive_clinical",
				defaultQuantity: item.baseQtyToDeduct ?? Math.max(0.01, item.qtyToDeduct || 1),
				unit: item.unit || "шт.",
				costPriceKopecks: parsedCostKop !== null && parsedCostKop >= 0 ? parsedCostKop : 0,
				canOmit: Boolean(item.canOmit),
				canAdjustQuantity: Boolean(item.canAdjustQuantity),
				isOmitted: Boolean(item.isOmitted),
				...(item.actualQuantity !== undefined && item.actualQuantity > 0
					? { actualQuantity: item.actualQuantity }
					: {}),
			};
		});
		const currentStocks: Record<string, number> = {};
		for (const item of data.consumablesSummary) {
			currentStocks[item.itemId] = item.currentStock;
		}
		return processClinicalMaterialWriteoff({
			visitId: `shift-${data.date}`,
			treatmentServiceId: "shift-batch-bom",
			treatmentServiceTitle: `Пакетное списание за смену (${data.shiftStats.completedVisitsCount} приёмов)`,
			norms,
			currentStocks,
			allowOverdraft: true,
		});
	}, [data]);

	const handleToggleOmit = (itemId: string) => {
		setData((prev) => ({
			...prev,
			consumablesSummary: prev.consumablesSummary.map((raw) => {
				if (raw.itemId !== itemId) return raw;
				const normalized = normalizeShiftItemWithClinicalFlags(raw);
				if (!normalized.canOmit) return normalized;
				return normalizeShiftItemWithClinicalFlags({
					...normalized,
					isOmitted: !normalized.isOmitted,
				});
			}),
		}));
	};

	const handleAdjustQuantity = (itemId: string, nextQty: number) => {
		const clampedQty = Number(Math.max(0.1, nextQty).toFixed(2));
		setData((prev) => ({
			...prev,
			consumablesSummary: prev.consumablesSummary.map((raw) => {
				if (raw.itemId !== itemId) return raw;
				const normalized = normalizeShiftItemWithClinicalFlags(raw);
				if (!normalized.canAdjustQuantity) return normalized;
				return normalizeShiftItemWithClinicalFlags({
					...normalized,
					isOmitted: false,
					actualQuantity: clampedQty,
					qtyToDeduct: clampedQty,
				});
			}),
		}));
	};

	const handleConfirmWriteoff = async () => {
		setIsSubmitting(true);
		setStatusMessage(null);
		try {
			const activeItems = data.consumablesSummary.filter((c) => !c.isOmitted && c.qtyToDeduct > 0);
			const omittedCount = data.consumablesSummary.filter((c) => c.isOmitted).length;

			if (activeItems.length === 0 && omittedCount > 0) {
				const omitMsg = `Все вариативные позиции (${omittedCount}) отмечены как неиспользованные (ВН). Списание не требуется.`;
				setStatusMessage(omitMsg);
				showToast(omitMsg, "info");
				if (onConfirmWriteoff) await onConfirmWriteoff(data);
				setTimeout(() => onClose(), 300);
				return;
			}

			const idempotencyKey = generateUuidV7();
			const headers: Record<string, string> = {
				...(getHeaders ? getHeaders({ "Content-Type": "application/json" }) : { "Content-Type": "application/json" }),
				"Idempotency-Key": idempotencyKey,
			};
			const payload = {
				date: data.date,
				notes: `Пакетное списание расходников за смену (${data.shiftStats.completedVisitsCount} приёмов${omittedCount > 0 ? `, исключено ВН: ${omittedCount}` : ""})`,
				items: activeItems.map((c) => ({ itemId: c.itemId, qty: c.qtyToDeduct, name: c.itemName })),
			};

			const res = await fetch("/api/inventory/shift-batch-deduct", {
				method: "POST",
				headers,
				body: JSON.stringify(payload),
			});

			if (res.ok) {
				const resJson: unknown = unwrapApiEnvelope(await res.json());
				if (inventoryStore?.deductStock && activeItems.length > 0) {
					await syncShiftWriteoffLocalStock(organizationId, activeItems, inventoryStore.deductStock);
				}
				const successMsg = readWriteoffSuccessMessage(resJson, "Расходники смены списаны");
				setStatusMessage(successMsg);
				showToast(successMsg, "success");
				if (onWriteoffCompleted) await onWriteoffCompleted();
				if (onDeductionComplete) await onDeductionComplete();
				if (onConfirmWriteoff) await onConfirmWriteoff(data);
				setTimeout(() => onClose(), 400);
			} else {
				const errMsg = await safeReadWriteoffErrorMessage(res, "Не удалось списать материалы: сбой сервера");
				setStatusMessage(errMsg);
				showToast(errMsg, "error");
			}
		} catch (err: unknown) {
			const errMsg = err instanceof Error ? err.message : "Не удалось списать материалы: сбой сети";
			setStatusMessage(errMsg);
			showToast(errMsg, "error");
		} finally {
			setIsSubmitting(false);
		}
	};

	const handlePrintAct = () => {
		const html = buildConsumablesWriteoffActHtml(data, twoLevelWriteoff);
		DentePrintEngine.printHtml(html, {
			iframeId: "dente-writeoff-act-print-iframe",
			title: `Акт списания материалов — ${data.date}`,
		});
	};

	const handleQuickCarpules = async () => {
		try {
			const headers: Record<string, string> = {
				...(getHeaders ? getHeaders({ "Content-Type": "application/json" }) : { "Content-Type": "application/json" }),
				"Idempotency-Key": generateUuidV7(),
			};
			const res = await fetch("/api/inventory/quick-writeoff-carpules", {
				method: "POST",
				headers,
				body: JSON.stringify({ carpulesCount: 1, drugName: "Анестетик артикаинового ряда (карпулы)" }),
			});
			if (res.ok) {
				const d: unknown = unwrapApiEnvelope(await res.json());
				showToast(readWriteoffSuccessMessage(d, "Пакет анестезии списан по техкарте (при нехватке — в минус, работу можно продолжать)"), "success");
			} else {
				const msg = await safeReadWriteoffErrorMessage(res, "Не удалось списать анестезию: сбой сервера");
				showToast(msg, "error");
			}
		} catch (err: unknown) {
			const msg = err instanceof Error ? err.message : "Не удалось списать материалы: сбой сервера";
			showToast(msg, "error");
		}
	};

	const handleQuickAnesthesiaPackage = async () => {
		try {
			const headers: Record<string, string> = {
				...(getHeaders ? getHeaders({ "Content-Type": "application/json" }) : { "Content-Type": "application/json" }),
				"Idempotency-Key": generateUuidV7(),
			};
			const res = await fetch("/api/inventory/quick-writeoff-package", {
				method: "POST",
				headers,
				body: JSON.stringify({ packageId: "anesthesia" }),
			});
			if (res.ok) {
				const d: unknown = unwrapApiEnvelope(await res.json());
				showToast(readWriteoffSuccessMessage(d, "Полный пакет анестезии списан по техкарте"), "success");
			} else {
				const msg = await safeReadWriteoffErrorMessage(res, "Не удалось списать пакет анестезии: сбой сервера");
				showToast(msg, "error");
			}
		} catch (err: unknown) {
			const msg = err instanceof Error ? err.message : "Не удалось списать материалы: сбой сервера";
			showToast(msg, "error");
		}
	};

	const handleQuickTherapy = async () => {
		try {
			const headers: Record<string, string> = {
				...(getHeaders ? getHeaders({ "Content-Type": "application/json" }) : { "Content-Type": "application/json" }),
				"Idempotency-Key": generateUuidV7(),
			};
			const res = await fetch("/api/inventory/quick-writeoff-visit-bundle", {
				method: "POST",
				headers,
				body: JSON.stringify({ visitType: "therapy" }),
			});
			if (res.ok) {
				const d: unknown = unwrapApiEnvelope(await res.json());
				showToast(readWriteoffSuccessMessage(d, "Расходники терапии списаны по техкарте"), "success");
			} else {
				const msg = await safeReadWriteoffErrorMessage(res, "Не удалось списать расходники терапии: сбой сервера");
				showToast(msg, "error");
			}
		} catch (err: unknown) {
			const msg = err instanceof Error ? err.message : "Не удалось списать материалы: сбой сервера";
			showToast(msg, "error");
		}
	};

	const handleQuickSurgery = async () => {
		try {
			const headers: Record<string, string> = {
				...(getHeaders ? getHeaders({ "Content-Type": "application/json" }) : { "Content-Type": "application/json" }),
				"Idempotency-Key": generateUuidV7(),
			};
			const res = await fetch("/api/inventory/quick-writeoff-surgery", {
				method: "POST",
				headers,
				body: JSON.stringify(buildQuickSurgeryWriteoffPayload(activeBranchId)),
			});
			if (res.ok) {
				const d: unknown = unwrapApiEnvelope(await res.json());
				showToast(readWriteoffSuccessMessage(d, "Расходники хирургии списаны по техкарте"), "success");
			} else {
				const msg = await safeReadWriteoffErrorMessage(res, "Не удалось списать расходники хирургии: сбой сервера");
				showToast(msg, "error");
			}
		} catch (err: unknown) {
			const msg = err instanceof Error ? err.message : "Не удалось списать материалы: сбой сервера";
			showToast(msg, "error");
		}
	};

	const handleQuickHygiene = async () => {
		try {
			const headers: Record<string, string> = {
				...(getHeaders ? getHeaders({ "Content-Type": "application/json" }) : { "Content-Type": "application/json" }),
				"Idempotency-Key": generateUuidV7(),
			};
			const res = await fetch("/api/inventory/quick-writeoff-hygiene", {
				method: "POST",
				headers,
				body: JSON.stringify({}),
			});
			if (res.ok) {
				const d: unknown = unwrapApiEnvelope(await res.json());
				showToast(readWriteoffSuccessMessage(d, "Расходники профгигиены списаны по техкарте"), "success");
			} else {
				const msg = await safeReadWriteoffErrorMessage(res, "Не удалось списать расходники профгигиены: сбой сервера");
				showToast(msg, "error");
			}
		} catch (err: unknown) {
			const msg = err instanceof Error ? err.message : "Не удалось списать материалы: сбой сервера";
			showToast(msg, "error");
		}
	};

	return {
		data,
		setData,
		isLoading,
		isSubmitting,
		statusMessage,
		hasOverdraft,
		twoLevelWriteoff,
		handleToggleOmit,
		handleAdjustQuantity,
		handleConfirmWriteoff,
		handlePrintAct,
		handleQuickCarpules,
		handleQuickAnesthesiaPackage,
		handleQuickTherapy,
		handleQuickSurgery,
		handleQuickHygiene,
	};
}
