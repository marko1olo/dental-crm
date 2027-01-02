import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { clientLogger } from "../../../services/logging/clientLogger.js";
import {
	parseStrictFiniteNumber,
	parseStrictRublesToKopecks,
} from "../../../utils/strictNumberParsing.js";
import { showToast } from "../../GlobalToast.js";
import {
	getInventoryClinicTodayYmd,
	resolveInventoryClinicPrintMeta,
} from "../clinicDateHelpers.js";
import { DentePrintEngine } from "../../print/DentePrintEngine.js";
import type { InventoryItem } from "../useInventoryLogic.js";
import {
	type InventoryAuditTotals, type WarehouseAuditItemLine, type WarehouseInventoryAuditDocument,
	calculateInventoryAuditTotals, computeAuditLineItem, generateInventoryAuditStatementHtml, generateInventoryDiscrepancyStatementHtml,
	generateTorg16ActFromInventory, generateWarehouseWriteoffActHtml,
} from "../warehouseInventoryEngine.js";

export function mapInventoryItemToAuditLine(
	it: InventoryItem,
	idx: number,
	todayDate: string,
): WarehouseAuditItemLine {
	const parsedQty = parseStrictFiniteNumber(it.stockQuantity);
	if (
		parsedQty === null &&
		it.stockQuantity !== null &&
		it.stockQuantity !== undefined &&
		String(it.stockQuantity).trim() !== ""
	) {
		clientLogger.warn("[useWarehouseInventoryState] Повреждённый остаток в строке инвентаризации", {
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
		clientLogger.warn("[useWarehouseInventoryState] Повреждённая себестоимость в строке инвентаризации", {
			itemId: it.id,
			unitCostRub: String(it.unitCostRub),
		});
	}

	return computeAuditLineItem(
		{
			itemId: it.id,
			sku: it.sku?.trim() || "",
			nameRu: it.name,
			category: it.category || "Расходные материалы",
			unitRu: it.unit || "шт.",
			okeiCode: "796",
			batchNumber: it.lotNumber || "",
			expiryDate: it.expirationDate || "",
			storageLocationRu: "",
			bookQuantity: stockQty,
			actualQuantity: Math.max(0, stockQty),
			unitCostKopecks: parsedCostKop !== null && parsedCostKop >= 0 ? parsedCostKop : 0,
		},
		todayDate,
	);
}

export function useWarehouseInventoryState(
	organizationId: string, items: readonly InventoryItem[],
	onApplyAudit?: (doc: WarehouseInventoryAuditDocument) => void | Promise<void>,
	onRefresh?: () => void,
) {
	const todayDate = getInventoryClinicTodayYmd();
	const clinicMeta = resolveInventoryClinicPrintMeta();
	const [auditLines, setAuditLines] = useState<WarehouseAuditItemLine[]>(() =>
		items.map((it, idx) => mapInventoryItemToAuditLine(it, idx, todayDate)),
	);
	const dirtyItemIdsRef = useRef<Set<string>>(new Set());
	const savingRef = useRef(false);

	useEffect(() => {
		setAuditLines((prev) => {
			if (items.length === 0) return prev.length === 0 ? prev : [];
			const prevById = new Map(prev.map((l) => [l.itemId, l]));
			let changed = prev.length !== items.length;
			const next = items.map((it, idx) => {
				const mapped = mapInventoryItemToAuditLine(it, idx, todayDate);
				const existing = prevById.get(it.id);
				if (!existing) {
					changed = true;
					return mapped;
				}
				const isDirty = dirtyItemIdsRef.current.has(it.id);
				const actualQty = isDirty ? existing.actualQuantity : mapped.actualQuantity;
				if (
					existing.bookQuantity !== mapped.bookQuantity ||
					existing.actualQuantity !== actualQty ||
					existing.nameRu !== mapped.nameRu ||
					existing.sku !== mapped.sku ||
					existing.batchNumber !== mapped.batchNumber ||
					existing.expiryDate !== mapped.expiryDate ||
					existing.unitCostKopecks !== mapped.unitCostKopecks
				) {
					changed = true;
					return computeAuditLineItem({ ...mapped, actualQuantity: actualQty }, todayDate);
				}
				return existing;
			});
			return changed ? next : prev;
		});
	}, [items, todayDate]);

	const [searchQuery, setSearchQuery] = useState("");
	const [discrepancyOnly, setDiscrepancyOnly] = useState(false);
	const [isApplying, setIsApplying] = useState(false);
	const totals: InventoryAuditTotals = useMemo(() => calculateInventoryAuditTotals(auditLines), [auditLines]);

	const buildAuditDocument = useCallback(
		(lines: readonly WarehouseAuditItemLine[]): WarehouseInventoryAuditDocument => ({
			id: `audit-${Date.now()}`,
			documentNumber: `СВЕРКА-${todayDate.slice(0, 7).replace("-", "/")}-001`,
			orderNumber: "",
			orderDate: todayDate,
			auditStartDate: todayDate,
			auditEndDate: todayDate,
			auditDate: todayDate,
			branchId: organizationId,
			branchNameRu: "",
			warehouseNameRu: "Главный склад",
			molFullName: "",
			molPosition: "",
			status: "reconciliation",
			commission: [],
			items: lines,
			organizationNameRu: clinicMeta.hasClinicName ? clinicMeta.clinicName : "",
			organizationOkpo: "",
			organizationInn: clinicMeta.inn || "",
		}),
		[todayDate, organizationId, clinicMeta.hasClinicName, clinicMeta.clinicName, clinicMeta.inn],
	);

	const handleActualQtyChange = (itemId: string, newQty: number) => {
		dirtyItemIdsRef.current.add(itemId);
		setAuditLines((prev) => prev.map((l) => l.itemId === itemId ? computeAuditLineItem({ ...l, actualQuantity: Math.max(0, newQty) }, todayDate) : l));
	};
	const handleSyncWithItems = () => {
		dirtyItemIdsRef.current.clear();
		setAuditLines(items.map((it, idx) => mapInventoryItemToAuditLine(it, idx, todayDate)));
		showToast("Таблица описи обновлена по текущим остаткам", "info");
	};
	const handleReconcileAllMatch = () => {
		dirtyItemIdsRef.current.clear();
		const reconciled = auditLines.map((l) => computeAuditLineItem({ ...l, actualQuantity: l.bookQuantity }, todayDate));
		setAuditLines(reconciled);
		showToast("Фактические остатки приравнены к учётным данным", "info");
		return reconciled;
	};

	const currentDoc: WarehouseInventoryAuditDocument = useMemo(
		() => buildAuditDocument(auditLines),
		[buildAuditDocument, auditLines],
	);

	const handlePrintStockCountSheet = () => {
		DentePrintEngine.printHtml(generateInventoryAuditStatementHtml(currentDoc), {
			iframeId: "dente-inventory-audit-sheet-iframe",
			title: "Инвентаризационная опись",
		});
	};
	const handlePrintDiscrepancySheet = () => {
		DentePrintEngine.printHtml(generateInventoryDiscrepancyStatementHtml(currentDoc), {
			iframeId: "dente-inventory-discrepancy-sheet-iframe",
			title: "Сличительная ведомость",
		});
	};
	const handlePrintWriteoffAct = () => {
		const a = generateTorg16ActFromInventory(currentDoc, `Списание ${currentDoc.documentNumber}`);
		DentePrintEngine.printHtml(generateWarehouseWriteoffActHtml(a), {
			iframeId: "dente-inventory-writeoff-act-iframe",
			title: "Акт списания материалов",
		});
	};

	// Клинические алиасы вместо советских форм Госкомстата ИНВ-3/ИНВ-19/ТОРГ-16
	const handlePrintInv3 = handlePrintStockCountSheet;
	const handlePrintInv19 = handlePrintDiscrepancySheet;
	const handlePrintTorg16 = handlePrintWriteoffAct;

	const applyAuditDocument = async (docToApply: WarehouseInventoryAuditDocument) => {
		if (savingRef.current) return;
		savingRef.current = true;
		setIsApplying(true);
		try {
			if (onApplyAudit) await onApplyAudit(docToApply);
			dirtyItemIdsRef.current.clear();
			if (onRefresh) onRefresh();
			showToast("Результаты инвентаризации сохранены", "success");
		} catch (err: unknown) {
			clientLogger.warn("[useWarehouseInventoryState] Failed to apply inventory audit", err, {
				module: "Inventory",
			});
			const message =
				err instanceof Error && err.message.trim()
					? err.message.trim()
					: "Не удалось сохранить результаты инвентаризации. Проверьте связь и попробуйте ещё раз.";
			showToast(message, "error");
		} finally {
			savingRef.current = false;
			setIsApplying(false);
		}
	};

	const handleApplyAuditDoc = async () => {
		await applyAuditDocument(currentDoc);
	};

	const handleConfirmShiftActuals = async () => {
		if (savingRef.current) return;
		const reconciledLines = auditLines.map((l) =>
			computeAuditLineItem({ ...l, actualQuantity: l.bookQuantity }, todayDate),
		);
		dirtyItemIdsRef.current.clear();
		setAuditLines(reconciledLines);
		await applyAuditDocument(buildAuditDocument(reconciledLines));
	};

	const filteredLines = useMemo(() => auditLines.filter((l) => {
		if (searchQuery.trim()) {
			const q = searchQuery.toLowerCase();
			if (!l.nameRu.toLowerCase().includes(q) && !l.sku.toLowerCase().includes(q)) return false;
		}
		return !(discrepancyOnly && l.discrepancyType === "match");
	}), [auditLines, searchQuery, discrepancyOnly]);

	return {
		auditLines, totals, searchQuery, setSearchQuery, discrepancyOnly, setDiscrepancyOnly,
		isApplying, filteredLines, handleActualQtyChange, handleReconcileAllMatch, handleSyncWithItems,
		handleConfirmShiftActuals, handlePrintStockCountSheet, handlePrintDiscrepancySheet, handlePrintWriteoffAct,
		handlePrintInv3, handlePrintInv19, handlePrintTorg16, handleApplyAuditDoc,
	};
}
