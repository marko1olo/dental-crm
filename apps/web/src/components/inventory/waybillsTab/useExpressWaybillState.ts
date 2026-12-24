import { useRef, useState } from "react";
import {
	parseNonNegativeRublesDraft,
	parseStrictFiniteNumber,
} from "../../../utils/strictNumberParsing.js";
import { showToast } from "../../GlobalToast.js";
import {
	type AcceptanceWaybillDocument,
	type AcceptanceWaybillItem,
	calculateWaybillTotals,
	createWaybillItem,
	getCanonicalDentalSuppliers,
	reconcileOverdraftOnReceipt,
} from "../acceptanceWaybillsEngine.js";
import { getInventoryClinicTodayYmd, shiftInventoryCalendarDay } from "../clinicDateHelpers.js";
import type { InventoryItem } from "../useInventoryLogic.js";

export function useExpressWaybillState(
	inventoryItems: readonly InventoryItem[],
	onWaybillPosted?: (wb: AcceptanceWaybillDocument) => void | Promise<void>,
	onRefreshStock?: () => void,
	onAddPostedWaybill?: (wb: AcceptanceWaybillDocument) => void,
) {
	const [isExpressModalOpen, setIsExpressModalOpen] = useState(false);
	const initialSuppliers = getCanonicalDentalSuppliers();
	const [expressSupplierId, setExpressSupplierId] = useState(
		initialSuppliers[0]?.id || "",
	);
	const [expressWaybillNum, setExpressWaybillNum] = useState("ПРХ-2026/10-091");
	const [expressDate, setExpressDate] = useState(() =>
		getInventoryClinicTodayYmd(),
	);
	const [expressAmountRub, setExpressAmountRubState] = useState("45000");
	const [expressAmountError, setExpressAmountError] = useState<string | null>(null);
	const inFlightRef = useRef(false);

	const setExpressAmountRub = (nextValue: string) => {
		setExpressAmountRubState(nextValue);
		if (expressAmountError) setExpressAmountError(null);
	};

	const handlePostExpressWaybill = async () => {
		if (inFlightRef.current) return;
		const parsedAmount = parseNonNegativeRublesDraft(expressAmountRub);
		if (parsedAmount.kind === "invalid") {
			const msg = "Укажите сумму накладной цифрами, например 45 000 или 1 250,50";
			setExpressAmountError(msg);
			showToast(msg, "warning");
			return;
		}
		setExpressAmountError(null);
		const unitPriceKopecks = parsedAmount.kind === "valid" ? Number(parsedAmount.kopecks) : 0;

		inFlightRef.current = true;
		try {
			const num =
				expressWaybillNum.trim() || `ПРХ-${Date.now().toString().slice(-4)}`;
			const currentSuppliers = getCanonicalDentalSuppliers();
			const supplier = currentSuppliers.find(
				(s) => s.id === expressSupplierId,
			) ||
				currentSuppliers[0] || {
					id: "supp-custom",
					name: "",
					inn: "",
					isPrimary: true,
				};

			const defaultItem: AcceptanceWaybillItem = createWaybillItem({
				name: "Расходные материалы стоматологические (пакет поставки)",
				sku: "EXP-PKG-01",
				unit: "упак.",
				category: "Расходные",
				quantity: 1,
				unitPriceKopecks,
				vatRate: 0,
				batchNumber: `LOT-${Date.now().toString().slice(-6)}`,
				expirationDate: shiftInventoryCalendarDay(getInventoryClinicTodayYmd(), 365),
			});

			const items = [defaultItem];
			const totals = calculateWaybillTotals(items);
			const postedDoc: AcceptanceWaybillDocument = {
				id: `wb-express-${Date.now()}`,
				waybillNumber: num,
				receiptDate: expressDate,
				supplier,
				warehouseName: "Центральный склад клиники",
				receiverFullName: "Ответственный за снабжение",
				receiverPosition: "Ответственный за снабжение",
				status: "posted",
				items,
				totals,
				postedAt: new Date().toISOString(),
			};

			const overdraftItems = inventoryItems.filter((inv) => {
				const qty = parseStrictFiniteNumber(inv.stockQuantity);
				return qty !== null && qty < 0;
			});
			let overdraftResolvedCount = 0;
			for (const d of overdraftItems) {
				const curDeficit = parseStrictFiniteNumber(d.stockQuantity);
				if (curDeficit === null || curDeficit >= 0) continue;
				const reconciliation = reconcileOverdraftOnReceipt(curDeficit, 10);
				if (reconciliation.clearedDeficit > 0) overdraftResolvedCount++;
			}

			if (onAddPostedWaybill) onAddPostedWaybill(postedDoc);
			setIsExpressModalOpen(false);

			if (onWaybillPosted) await onWaybillPosted(postedDoc);
			if (onRefreshStock) onRefreshStock();

			showToast(
				overdraftResolvedCount > 0
					? `Накладная №${postedDoc.waybillNumber} оприходована. Погашен овердрафт: ${overdraftResolvedCount} поз.`
					: `Накладная №${postedDoc.waybillNumber} успешно оприходована. Склад пополнен.`,
				"success",
			);
		} finally {
			inFlightRef.current = false;
		}
	};

	return {
		isExpressModalOpen,
		setIsExpressModalOpen,
		expressSupplierId,
		setExpressSupplierId,
		expressWaybillNum,
		setExpressWaybillNum,
		expressDate,
		setExpressDate,
		expressAmountRub,
		setExpressAmountRub,
		expressAmountError,
		handlePostExpressWaybill,
	};
}
