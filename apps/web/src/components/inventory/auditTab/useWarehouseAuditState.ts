import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { isDemoShowcaseMode } from "../../../utils/demoModeEngine.js";
import {
	getInventoryClinicTodayYmd,
	resolveInventoryClinicPrintMeta,
} from "../clinicDateHelpers.js";
import {
	DEFAULT_COMMISSION_MEMBERS,
	DEFAULT_INVENTORY_ITEMS_PRESET,
	SOLO_DOCTOR_COMMISSION_MEMBERS,
	type InventoryAuditTotals,
	type WarehouseAuditItemLine,
	type WarehouseInventoryAuditDocument,
	type WarehouseInventoryCommissionMember,
	type WarehouseInventoryStatus,
	type WarehouseAuditWriteoffAct,
	type WarehouseTorg16WriteoffAct,
	calculateInventoryAuditTotals,
	computeAuditLineItem,
} from "../warehouseInventoryEngine.js";
import {
	type InventoryCategoryFilter,
	useWarehouseAuditFiltering,
} from "./useWarehouseAuditFiltering.js";
import { useWarehouseAuditExportHandlers } from "./useWarehouseAuditExportHandlers.js";

export type { InventoryCategoryFilter };

export interface UseWarehouseAuditStateProps {
	readonly isOpen: boolean;
	readonly initialDocument?: WarehouseInventoryAuditDocument | undefined;
	readonly onDocumentSaved?: ((doc: WarehouseInventoryAuditDocument) => void) | undefined;
	readonly onApplyAudit?: ((doc: WarehouseInventoryAuditDocument) => void | Promise<void>) | undefined;
	readonly onAuditWriteoffGenerated?: ((act: WarehouseAuditWriteoffAct) => void) | undefined;
	readonly onTorg16Generated?: ((act: WarehouseTorg16WriteoffAct) => void) | undefined;
}

export function useWarehouseAuditState({
	isOpen,
	initialDocument,
	onDocumentSaved,
	onApplyAudit,
	onAuditWriteoffGenerated,
	onTorg16Generated,
}: UseWarehouseAuditStateProps) {
	const todayYmd = getInventoryClinicTodayYmd();
	const clinicMeta = resolveInventoryClinicPrintMeta();
	const [docNumber, setDocNumber] = useState<string>(
		() => initialDocument?.documentNumber || `АКТ-ИНВ-${todayYmd.slice(0, 7).replace("-", "/")}-ЧЕРНОВИК`,
	);
	const [orderNumber] = useState<string>(initialDocument?.orderNumber || "");
	const [orderDate] = useState<string>(initialDocument?.orderDate || todayYmd);
	const [auditDate] = useState<string>(initialDocument?.auditDate || todayYmd);
	const [branchNameRu] = useState<string>(initialDocument?.branchNameRu || "");
	const [warehouseNameRu] = useState<string>(initialDocument?.warehouseNameRu || "");
	const [molFullName] = useState<string>(initialDocument?.molFullName || "");
	const [molPosition] = useState<string>(initialDocument?.molPosition || "");
	const [status, setStatus] = useState<WarehouseInventoryStatus>(initialDocument?.status || "reconciliation");
	const [commission] = useState<readonly WarehouseInventoryCommissionMember[]>(
		initialDocument?.commission || (isDemoShowcaseMode() ? DEFAULT_COMMISSION_MEMBERS : SOLO_DOCTOR_COMMISSION_MEMBERS),
	);

	const [items, setItems] = useState<readonly WarehouseAuditItemLine[]>([]);
	const [toastMessage, setToastMessage] = useState<string | null>(null);
	const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

	useEffect(() => {
		return () => {
			if (toastTimerRef.current !== null) {
				clearTimeout(toastTimerRef.current);
				toastTimerRef.current = null;
			}
		};
	}, []);

	useEffect(() => {
		if (!isOpen) {
			if (toastTimerRef.current !== null) {
				clearTimeout(toastTimerRef.current);
				toastTimerRef.current = null;
			}
			setToastMessage(null);
			return;
		}
		if (initialDocument && initialDocument.items.length > 0) setItems([...initialDocument.items]);
		else if (isDemoShowcaseMode()) setItems([...DEFAULT_INVENTORY_ITEMS_PRESET]);
		else setItems([]);
	}, [isOpen, initialDocument]);

	useEffect(() => {
		if (toastTimerRef.current !== null) {
			clearTimeout(toastTimerRef.current);
			toastTimerRef.current = null;
		}
		setToastMessage(null);
	}, [initialDocument?.branchId]);

	const showToast = useCallback((msg: string) => {
		if (toastTimerRef.current !== null) {
			clearTimeout(toastTimerRef.current);
		}
		setToastMessage(msg);
		toastTimerRef.current = setTimeout(() => {
			setToastMessage(null);
			toastTimerRef.current = null;
		}, 3500);
	}, []);

	const handleQuantityChange = useCallback((itemId: string, newActual: number) => {
		setItems((prev) => prev.map((it) => (it.itemId !== itemId ? it : computeAuditLineItem({ ...it, actualQuantity: Math.max(0, newActual) }))));
	}, []);

	const handleAutofillFactByBook = useCallback(() => {
		setItems((prev) => prev.map((it) => computeAuditLineItem({ ...it, actualQuantity: it.bookQuantity })));
		showToast("Факт приравнен к учету по всем строкам описи (расхождений нет).");
	}, [showToast]);

	const totals: InventoryAuditTotals = useMemo(() => calculateInventoryAuditTotals(items), [items]);

	const {
		searchQuery, setSearchQuery, filterTab, setFilterTab, categoryFilter, setCategoryFilter,
		sortOrder, setSortOrder, categoryCounts, filteredItems,
	} = useWarehouseAuditFiltering(items);

	const currentDocument: WarehouseInventoryAuditDocument = useMemo(() => ({
		id: initialDocument?.id || `doc-${Date.now()}`,
		documentNumber: docNumber, orderNumber, orderDate,
		auditStartDate: initialDocument?.auditStartDate || orderDate || auditDate,
		auditEndDate: initialDocument?.auditEndDate || auditDate, auditDate,
		branchId: initialDocument?.branchId || "", branchNameRu, warehouseNameRu,
		molFullName, molPosition, status, commission, items, totals,
		notes: initialDocument?.notes,
		organizationNameRu:
			initialDocument?.organizationNameRu ||
			(clinicMeta.hasClinicName ? clinicMeta.clinicName : isDemoShowcaseMode() ? "Стоматологическая клиника (демо)" : ""),
		organizationOkpo: initialDocument?.organizationOkpo || "",
		organizationInn:
			initialDocument?.organizationInn ||
			clinicMeta.inn ||
			"",
	}), [
		initialDocument?.id, initialDocument?.auditStartDate, initialDocument?.auditEndDate, initialDocument?.branchId,
		initialDocument?.notes, initialDocument?.organizationNameRu, initialDocument?.organizationOkpo, initialDocument?.organizationInn,
		clinicMeta.hasClinicName, clinicMeta.clinicName, clinicMeta.inn,
		docNumber, orderNumber, orderDate, auditDate, branchNameRu, warehouseNameRu, molFullName, molPosition, status, commission, items, totals,
	]);

	const {
		handlePrintDocument, handleExportCsv, handleExportDiscrepanciesCsv, handleExportInv19Csv, handleExport1C,
		handleCreateAuditWriteoffAct, handleCreateTorg16, handleSave, handleApply,
	} = useWarehouseAuditExportHandlers({
		currentDocument, onDocumentSaved, onApplyAudit, onAuditWriteoffGenerated, onTorg16Generated, setStatus, showToast,
	});

	return {
		docNumber, orderNumber, orderDate, warehouseNameRu, molFullName, molPosition, status, commission,
		items, searchQuery, setSearchQuery, filterTab, setFilterTab, categoryFilter, setCategoryFilter,
		sortOrder, setSortOrder, toastMessage, totals, categoryCounts, currentDocument, filteredItems,
		handleQuantityChange, handleAutofillFactByBook, handlePrintDocument, handleExportCsv,
		handleExportDiscrepanciesCsv, handleExportInv19Csv, handleExport1C, handleCreateAuditWriteoffAct,
		handleCreateTorg16, handleSave, handleApply,
	};
}
