import { Box, CheckCircle2, FileDown, Printer, Zap } from "lucide-react";
import React, { useEffect, useId, useMemo, useRef, useState } from "react";
import { escapeCsvCell, generateUuidV7, kopecksToRubles, multiplyKopecksFractional, rublesToKopecks } from "@dental/shared";
import {
	extractErrorMessageFromPayload,
	unwrapApiEnvelope,
} from "../../lib/apiResponseHandler.js";
import { denteClinicalMutationHeaders } from "../../lib/denteRequestHeaders.js";
import { clientLogger } from "../../services/logging/clientLogger.js";
import {
	parseNonNegativeRublesDraft,
	parseStrictFiniteNumber,
	parseStrictKopecksBigInt,
	parseStrictRublesToKopecks,
} from "../../utils/strictNumberParsing.js";
import {
	DenteBadge,
	DenteButton,
	DenteCard,
	DenteInput,
	DenteMoney,
	DenteStatusBanner,
	ResponsiveModalSurface,
} from "../ui/index.js";
import { useAppStore } from "../../store/appStore.js";
import { InboundWaybillItemsTable } from "./InboundWaybillItemsTable.js";
import { getCanonicalDentalSuppliers } from "./acceptanceWaybills/acceptanceCanonicalSuppliers.js";
import { generateAcceptanceWaybillHtml } from "./acceptanceWaybills/acceptanceWaybillPrintDocument.js";
import { createWaybillItem } from "./acceptanceWaybills/acceptanceWaybillItemFactory.js";
import type { AcceptanceWaybillDocument } from "./acceptanceWaybillsTypes.js";
import {
	getInventoryClinicTodayYmd,
	resolveInventoryClinicPrintMeta,
	shiftInventoryCalendarDay,
} from "./clinicDateHelpers.js";

function printHtmlViaHiddenIframe(htmlContent: string, documentTitle = "Приходная накладная"): void {
	if (typeof document === "undefined") return;
	const iframe = document.createElement("iframe");
	iframe.style.position = "fixed";
	iframe.style.right = "0";
	iframe.style.bottom = "0";
	iframe.style.width = "0";
	iframe.style.height = "0";
	iframe.style.border = "0";
	iframe.title = documentTitle;
	document.body.appendChild(iframe);
	const iframeDoc = iframe.contentWindow?.document;
	if (!iframeDoc) {
		if (document.body.contains(iframe)) document.body.removeChild(iframe);
		return;
	}
	iframeDoc.open();
	iframeDoc.write(htmlContent);
	iframeDoc.close();
	setTimeout(() => {
		try {
			iframe.contentWindow?.focus();
			iframe.contentWindow?.print();
		} catch (e) {
			clientLogger.warn("[InboundWaybillModal] Iframe print error", e, { module: "Inventory" });
		} finally {
			setTimeout(() => {
				if (document.body.contains(iframe)) {
					document.body.removeChild(iframe);
				}
			}, 1000);
		}
	}, 200);
}

export interface InboundInvoiceItem {
	id: string;
	inventoryItemId?: string | undefined;
	name: string;
	quantity: number;
	priceRub: number;
	priceKopecks: number;
	unitCostRub?: number | string | undefined;
	unit?: string | undefined;
	lotNumber?: string | undefined;
	expirationDate?: string | undefined;
}

export type InboundWaybillLineItem = InboundInvoiceItem;

export interface InitialWaybillItemData {
	id?: string | undefined;
	inventoryItemId?: string | undefined;
	itemId?: string | undefined;
	name?: string | undefined;
	quantity?: number | string | undefined;
	unitPriceKopecks?: number | undefined;
	unitCostRub?: number | string | undefined;
	priceRub?: number | string | undefined;
	unit?: string | undefined;
	batchNumber?: string | undefined;
	lotNumber?: string | undefined;
	lot?: string | undefined;
	expirationDate?: string | undefined;
}

export interface InitialWaybillData {
	waybillNumber?: string | undefined;
	supplierName?: string | undefined;
	supplier?: { name?: string | undefined } | undefined;
	receiptDate?: string | undefined;
	items?: readonly InitialWaybillItemData[] | undefined;
}

export interface InboundWaybillModalProps {
	readonly isOpen: boolean;
	readonly onClose: () => void;
	readonly organizationId?: string | undefined;
	readonly initialWaybill?: InitialWaybillData | undefined;
	readonly inventoryItems?: readonly {
		readonly id: string;
		readonly name: string;
		readonly unitCostRub?: string | number | null | undefined;
		readonly unit?: string | null | undefined;
		readonly sku?: string | null | undefined;
		readonly stockQuantity?: number | string | null | undefined;
	}[] | undefined;
	readonly onInvoicePosted?: ((doc: unknown) => void | Promise<void>) | undefined;
	readonly onWaybillPosted?: ((doc: unknown) => void | Promise<void>) | undefined;
	readonly getHeaders?: ((extra?: Record<string, string> | undefined) => Record<string, string>) | undefined;
}

export type WarehouseInboundInvoiceModalProps = InboundWaybillModalProps;
export type AcceptanceWaybillsModalProps = InboundWaybillModalProps;

const PRESETS = [
	{ label: "Анестетик", items: [{ name: "Артикаин 4% с эпинефрином 1:100 000 (50 карпул/уп)", quantity: 5, priceRub: 5400, unit: "упак", lot: "ART-2026-A", exp: "2028-12-31" }] },
	{ label: "Композит", items: [{ name: "Композит универсальный A2 (шприц 4 г)", quantity: 10, priceRub: 3200, unit: "шт.", lot: "COMP-2026-X", exp: "2027-10-31" }] },
	{ label: "Адгезив", items: [{ name: "Адгезивная система (набор)", quantity: 2, priceRub: 6800, unit: "набор", lot: "ADH-2026-F", exp: "2027-05-31" }] },
	{ label: "NiTi-файлы", items: [{ name: "Никель-титановые файлы ассорти", quantity: 5, priceRub: 2900, unit: "упак", lot: "NITI-2026-G", exp: "2029-01-31" }] },
];

function buildInitialInvoiceNumber(initialWaybill?: InitialWaybillData, clinicTimezone?: string | null): string {
	return initialWaybill?.waybillNumber || `Приходная накладная № ${getInventoryClinicTodayYmd(clinicTimezone).replace(/-/g, "")}-1`;
}

function buildInitialSupplierName(initialWaybill?: InitialWaybillData): string {
	return initialWaybill?.supplier?.name || initialWaybill?.supplierName || "";
}

function buildInitialReceiptDate(initialWaybill?: InitialWaybillData, clinicTimezone?: string | null): string {
	return initialWaybill?.receiptDate || getInventoryClinicTodayYmd(clinicTimezone);
}

function resolveInitialWaybillLinePriceKopecks(it: InitialWaybillItemData): number {
	if (it.unitPriceKopecks !== undefined && it.unitPriceKopecks !== null) {
		const kop = parseStrictKopecksBigInt(it.unitPriceKopecks);
		if (kop !== null && kop >= 0n && Number.isSafeInteger(Number(kop))) {
			return Number(kop);
		}
		clientLogger.warn("[InboundWaybillModal] Некорректная цена в копейках в начальной строке накладной", {
			itemId: it.id,
			unitPriceKopecks: it.unitPriceKopecks,
		});
	}
	const rawRub = it.unitCostRub ?? it.priceRub;
	if (rawRub !== undefined && rawRub !== null && String(rawRub).trim() !== "") {
		const kop = parseStrictRublesToKopecks(rawRub);
		if (kop !== null && kop >= 0) {
			return kop;
		}
		clientLogger.warn("[InboundWaybillModal] Некорректная рублёвая цена в начальной строке накладной", {
			itemId: it.id,
			rawRub: String(rawRub),
		});
	}
	return 0;
}

function resolveInitialWaybillLineQuantity(rawQuantity: number | string | undefined, itemId?: string): number {
	if (rawQuantity === undefined || rawQuantity === null || String(rawQuantity).trim() === "") {
		return 1;
	}
	const parsed = parseStrictFiniteNumber(rawQuantity);
	if (parsed === null || parsed <= 0) {
		clientLogger.warn("[InboundWaybillModal] Некорректное количество в начальной строке накладной", {
			itemId,
			rawQuantity: String(rawQuantity),
		});
		return 1;
	}
	return parsed;
}

function buildInitialLines(initialWaybill?: InitialWaybillData, clinicTimezone?: string | null): InboundInvoiceItem[] {
	const defaultExpiryYmd = shiftInventoryCalendarDay(
		getInventoryClinicTodayYmd(clinicTimezone),
		365,
		clinicTimezone,
	);
	if (initialWaybill?.items?.length) {
		return initialWaybill.items.map((it, idx: number) => {
			const priceKopecks = resolveInitialWaybillLinePriceKopecks(it);
			return {
				id: it.id || `line-${idx}`,
				inventoryItemId: it.inventoryItemId || it.itemId,
				name: it.name || "",
				quantity: resolveInitialWaybillLineQuantity(it.quantity, it.id),
				priceRub: kopecksToRubles(priceKopecks),
				priceKopecks,
				unit: it.unit || "шт.",
				lotNumber: it.batchNumber || it.lotNumber || it.lot || `LOT-${idx + 1}`,
				expirationDate: it.expirationDate || defaultExpiryYmd,
			};
		});
	}
	return [
		{
			id: "line-1",
			name: "",
			quantity: 1,
			priceRub: 0,
			priceKopecks: 0,
			unit: "шт.",
			lotNumber: "",
			expirationDate: defaultExpiryYmd,
		},
	];
}

export const InboundWaybillModal: React.FC<InboundWaybillModalProps> = ({
	isOpen,
	onClose,
	organizationId = "",
	initialWaybill,
	inventoryItems = [],
	onInvoicePosted,
	onWaybillPosted,
	getHeaders,
}) => {
	const defaultId = useId();
	const clinicTimezone = useAppStore(
		(s) => s.clinicProfileDraft?.timezone ?? s.dashboard?.clinicSettings?.profile?.timezone,
	);
	const clinicPrintMeta = resolveInventoryClinicPrintMeta();
	const [invoiceNumber, setInvoiceNumber] = useState(() => buildInitialInvoiceNumber(initialWaybill, clinicTimezone));
	const [supplierName, setSupplierName] = useState(() => buildInitialSupplierName(initialWaybill));
	const [receiptDate, setReceiptDate] = useState(() => buildInitialReceiptDate(initialWaybill, clinicTimezone));
	const [isPosting, setIsPosting] = useState(false);
	const [errorBanner, setErrorBanner] = useState<string | null>(null);
	const [isAddingNewItem, setIsAddingNewItem] = useState(false);
	const [newItemName, setNewItemName] = useState("");
	const [newItemUnit, setNewItemUnit] = useState("шт.");
	const [newItemCost, setNewItemCost] = useState("1000");
	const [newItemCostError, setNewItemCostError] = useState<string | null>(null);
	const [lines, setLines] = useState<InboundInvoiceItem[]>(() => buildInitialLines(initialWaybill, clinicTimezone));

	const wasOpenRef = useRef(false);

	useEffect(() => {
		const justOpened = isOpen && !wasOpenRef.current;
		const justClosed = !isOpen && wasOpenRef.current;
		wasOpenRef.current = isOpen;
		if (!justOpened && !justClosed) return;
		setInvoiceNumber(buildInitialInvoiceNumber(initialWaybill, clinicTimezone));
		setSupplierName(buildInitialSupplierName(initialWaybill));
		setReceiptDate(buildInitialReceiptDate(initialWaybill, clinicTimezone));
		setLines(buildInitialLines(initialWaybill, clinicTimezone));
		setErrorBanner(null);
		setIsAddingNewItem(false);
		setNewItemName("");
		setNewItemUnit("шт.");
		setNewItemCost("1000");
		setNewItemCostError(null);
	}, [isOpen, initialWaybill]);

	const totalKopecks = useMemo(
		() =>
			lines.reduce((acc, l) => {
				const qty = parseStrictFiniteNumber(l.quantity);
				const kop = parseStrictKopecksBigInt(l.priceKopecks);
				if (qty === null || qty <= 0 || kop === null || kop <= 0n) {
					return acc;
				}
				return acc + multiplyKopecksFractional(Number(kop), qty);
			}, 0),
		[lines],
	);
	const totalRub = kopecksToRubles(totalKopecks);

	const handleAddLine = () => {
		setLines((prev) => [...prev, { id: `line-${Date.now()}`, name: "", quantity: 1, priceRub: 0, priceKopecks: 0, unit: "шт." }]);
	};

	const handleRemoveLine = (id: string) => setLines((prev) => prev.filter((l) => l.id !== id));

	const handleUpdateLine = (id: string, field: "name" | "quantity" | "priceRub" | "unit" | "lotNumber" | "expirationDate", val: string | number) => {
		setLines((prev) => prev.map((l) => {
			if (l.id !== id) return l;
			const updated = { ...l, [field]: val };
			if (field === "priceRub") {
				if (typeof val === "string" && val.trim() === "") {
					updated.priceRub = 0;
					updated.priceKopecks = 0;
					updated.unitCostRub = 0;
				} else {
					const parsedKop = parseStrictRublesToKopecks(val);
					if (parsedKop === null || parsedKop < 0) {
						return l;
					}
					const rub = kopecksToRubles(parsedKop);
					updated.priceRub = rub;
					updated.priceKopecks = parsedKop;
					updated.unitCostRub = rub;
				}
			}
			if (field === "quantity") {
				if (typeof val === "string" && val.trim() === "") {
					updated.quantity = 0;
				} else {
					const parsedQty = parseStrictFiniteNumber(val);
					if (parsedQty === null || parsedQty < 0) {
						return l;
					}
					updated.quantity = parsedQty;
				}
			}
			if (field === "name") {
				const matched = inventoryItems.find((it) => it.name.toLowerCase() === String(val).toLowerCase());
				if (matched) {
					updated.inventoryItemId = matched.id;
					if (matched.unit) updated.unit = matched.unit;
					if (matched.unitCostRub !== null && matched.unitCostRub !== undefined) {
						const parsedKop = parseStrictRublesToKopecks(matched.unitCostRub);
						if (parsedKop !== null && parsedKop >= 0) {
							const rub = kopecksToRubles(parsedKop);
							updated.priceRub = rub;
							updated.priceKopecks = parsedKop;
							updated.unitCostRub = rub;
						}
					}
				}
			}
			return updated;
		}));
	};

	const handleApplyPreset = (preset: typeof PRESETS[0]) => {
		setLines(preset.items.map((it, idx) => ({
			id: `preset-${idx}-${Date.now()}`,
			name: it.name,
			quantity: it.quantity,
			priceRub: it.priceRub,
			priceKopecks: rublesToKopecks(it.priceRub),
			unit: it.unit,
			lotNumber: it.lot,
			expirationDate: it.exp,
		})));
	};

	const handleCreateNewCatalogItem = () => {
		if (!newItemName.trim()) return;
		const parsedCost = parseNonNegativeRublesDraft(newItemCost);
		if (parsedCost.kind === "invalid") {
			setNewItemCostError("Укажите цену цифрами, например 1 500 или 250,50");
			return;
		}
		setNewItemCostError(null);
		const costKopecks = parsedCost.kind === "valid" ? Number(parsedCost.kopecks) : 0;
		const costRub = parsedCost.kind === "valid" ? parsedCost.rubles : 0;
		setLines((prev) => [
			...prev,
			{
				id: `new-${Date.now()}`,
				name: newItemName.trim(),
				quantity: 1,
				priceRub: costRub,
				priceKopecks: costKopecks,
				unit: newItemUnit,
				lotNumber: `LOT-${Date.now().toString().slice(-4)}`,
				expirationDate: "2028-12-31",
			},
		]);
		setNewItemName("");
		setIsAddingNewItem(false);
	};

	const handlePrintWaybill = () => {
		const supplierObj = getCanonicalDentalSuppliers().find(
			(s) => s.name.toLowerCase() === supplierName.toLowerCase(),
		) || {
			id: `sup-${supplierName || "custom"}`,
			name: supplierName || "Поставщик не указан",
			inn: "",
			isPreferred: false,
		};
		const defaultExpiryYmd = shiftInventoryCalendarDay(
			getInventoryClinicTodayYmd(clinicTimezone),
			365,
			clinicTimezone,
		);

		const waybillDoc: AcceptanceWaybillDocument = {
			id: `wb-print-${Date.now()}`,
			waybillNumber: invoiceNumber,
			receiptDate,
			supplier: supplierObj,
			warehouseName: "Основной склад",
			status: "posted",
			items: lines.map((l, idx) => {
				const parsedQty = parseStrictFiniteNumber(l.quantity);
				const qty = parsedQty !== null && parsedQty > 0 ? parsedQty : 1;
				const parsedCostKop = parseStrictKopecksBigInt(l.priceKopecks);
				const costKopecks = parsedCostKop !== null && parsedCostKop >= 0n ? Number(parsedCostKop) : 0;
				return createWaybillItem({
					id: l.id || `line-${idx}`,
					inventoryItemId: l.inventoryItemId,
					name: l.name || "Материал стоматологический",
					category: "Расходные",
					unit: l.unit || "шт.",
					batchNumber: l.lotNumber || `LOT-${idx + 1}`,
					expirationDate: l.expirationDate || defaultExpiryYmd,
					quantity: qty,
					unitPriceKopecks: costKopecks,
					vatRate: 0,
				});
			}),
			totals: {
				totalPositions: lines.length,
				totalQuantity: lines.reduce((acc, l) => {
					const parsedQty = parseStrictFiniteNumber(l.quantity);
					return parsedQty !== null && parsedQty > 0 ? acc + parsedQty : acc;
				}, 0),
				subtotalKopecks: totalKopecks,
				totalVatKopecks: 0,
				totalCostKopecks: totalKopecks,
				subtotalRubles: totalRub,
				totalVatRubles: 0,
				totalCostRubles: totalRub,
			},
			receiverFullName: "Ответственный за снабжение",
			receiverPosition: "Ответственный за снабжение",
			postedAt: new Date().toISOString(),
		};
		const html = generateAcceptanceWaybillHtml(waybillDoc);
		printHtmlViaHiddenIframe(html, `Приходная_накладная_${invoiceNumber}`);
	};

	const handleExportCsv = () => {
		const headers = ["Наименование", "Количество", "Ед. изм.", "Цена (руб.)", "Сумма (руб.)", "Партия", "Срок годности"];
		const csvCell = (val: string | number | null | undefined) => escapeCsvCell(val, { delimiter: ";" });
		const rows = lines.map((l) => [
			csvCell(l.name || ""),
			csvCell(l.quantity),
			csvCell(l.unit || "шт."),
			csvCell(l.priceRub),
			csvCell(l.quantity * l.priceRub),
			csvCell(l.lotNumber || ""),
			csvCell(l.expirationDate || ""),
		]);
		const csvContent = "\uFEFF" + [headers.map((h) => csvCell(h)).join(";"), ...rows.map((r) => r.join(";"))].join("\r\n");
		const blob = new Blob([csvContent], { type: "text/csv;charset=utf-8;" });
		const url = URL.createObjectURL(blob);
		const link = document.createElement("a");
		try {
			link.href = url;
			link.setAttribute("download", `Накладная_${invoiceNumber.replace(/[^\wа-яА-Я0-9_-]/g, "_")}.csv`);
			document.body.appendChild(link);
			link.click();
		} finally {
			link.remove();
			URL.revokeObjectURL(url);
		}
	};

	const negativeItem = inventoryItems.find((it) => {
		const qty = parseStrictFiniteNumber(it.stockQuantity);
		return qty !== null && qty < 0;
	});

	const handlePostInvoice = async () => {
		setIsPosting(true);
		setErrorBanner(null);
		try {
			const idempotencyHeaders = {
				"Content-Type": "application/json",
				"Idempotency-Key": generateUuidV7(),
			};
			const headers = getHeaders
				? getHeaders(idempotencyHeaders)
				: denteClinicalMutationHeaders(idempotencyHeaders);
			const payload = {
				waybillNumber: invoiceNumber,
				supplierName,
				receiptDate,
				items: lines.map((l) => {
					const parsedQty = parseStrictFiniteNumber(l.quantity);
					return {
						...(l.inventoryItemId ? { inventoryItemId: l.inventoryItemId } : {}),
						name: l.name,
						quantity: parsedQty !== null && parsedQty > 0 ? parsedQty : 1,
						purchasePriceKopecks: l.priceKopecks,
						unitPriceKopecks: l.priceKopecks,
						purchasePricePerUnit: l.priceRub,
						unit: l.unit || "шт.",
						batchNumber: l.lotNumber || `LOT-${Date.now().toString().slice(-4)}`,
						lotNumber: l.lotNumber || `LOT-${Date.now().toString().slice(-4)}`,
						expirationDate: l.expirationDate || "2028-12-31",
					};
				}),
			};

			const url = organizationId ? `/api/inventory/${organizationId}/acceptance-waybill` : `/api/inventory/acceptance-waybill`;
			const res = await fetch(url, { method: "POST", headers, body: JSON.stringify(payload) });

			if (!res.ok) {
				let errorMessage = "Не удалось провести накладную — данные остались в окне, попробуйте ещё раз";
				try {
					const errorJson: unknown = await res.json();
					errorMessage = extractErrorMessageFromPayload(errorJson, errorMessage, res.status);
				} catch (parseErr) {
					clientLogger.warn("[InboundWaybillModal] Failed to parse error JSON", parseErr, { module: "Inventory" });
					errorMessage = "Сервер не ответил понятным сообщением — данные остались в окне, попробуйте ещё раз";
				}
				clientLogger.warn("[InboundWaybillModal] Acceptance waybill rejected", { status: res.status }, { module: "Inventory" });
				setErrorBanner(errorMessage);
				return;
			}

			let resData: unknown = payload;
			try {
				const rawSuccess: unknown = await res.json();
				resData = unwrapApiEnvelope(rawSuccess);
			} catch (parseErr) {
				clientLogger.warn("[InboundWaybillModal] Non-JSON success response; falling back to submitted payload", parseErr, { module: "Inventory" });
			}
			if (onInvoicePosted) await onInvoicePosted(resData);
			if (onWaybillPosted) await onWaybillPosted(resData);
			onClose();
		} catch (err: unknown) {
			const msg = err instanceof Error ? err.message : String(err);
			setErrorBanner(msg || "Не удалось провести накладную — данные остались в окне, попробуйте ещё раз");
		} finally {
			setIsPosting(false);
		}
	};

	return (
		<ResponsiveModalSurface
			open={isOpen}
			onClose={onClose}
			title="Приходная накладная поставщика"
			subtitle="Оприходуйте материалы на склад — остатки в минусе закроются сами"
			size="xl"
			testId="inbound-waybill-modal"
			headerActions={<DenteBadge tone="accent">Контроль сроков годности</DenteBadge>}
			footer={
				<div className="flex flex-wrap sm:flex-nowrap items-center justify-between gap-3 w-full">
					<div className="flex items-center gap-2 flex-wrap shrink-0">
						<span className="text-sm font-medium text-[var(--ink-muted)]">Итого по накладной:</span>
						<DenteMoney kopecks={totalKopecks} size="md" />
						<DenteButton
							variant="secondary"
							size="md"
							leftIcon={<Printer strokeWidth={1.75} />}
							onClick={handlePrintWaybill}
							title="Печать приходной накладной"
							data-testid="print-waybill"
						>
							Печать накладной
						</DenteButton>
						<DenteButton
							variant="secondary"
							size="md"
							leftIcon={<FileDown strokeWidth={1.75} />}
							onClick={handleExportCsv}
							title="Экспорт накладной в CSV"
							data-testid="btn-export-invoice-csv"
						>
							CSV
						</DenteButton>
					</div>
					<div className="flex items-center gap-3 shrink-0 ml-auto">
						<DenteButton variant="secondary" size="md" onClick={onClose}>
							Отмена
						</DenteButton>
						<DenteButton
							variant="primary"
							size="md"
							loading={isPosting}
							leftIcon={<CheckCircle2 strokeWidth={1.75} />}
							onClick={handlePostInvoice}
							data-testid="btn-post-acceptance-waybill"
							data-cy="btn-post-inbound-invoice"
						>
							{isPosting ? "Проводим…" : "Принять накладную"}
						</DenteButton>
					</div>
				</div>
			}
		>
			<div data-testid="warehouse-inbound-invoice-modal" className="space-y-4">
				<DenteStatusBanner visible={Boolean(errorBanner)} tone="warning" message={errorBanner} />
				<DenteStatusBanner
					visible={!clinicPrintMeta.hasClinicName || !clinicPrintMeta.hasInn}
					tone="info"
					message="Заполните реквизиты в Настройках клиники (название и ИНН), чтобы они подставлялись в печатную накладную"
				/>
				<DenteStatusBanner
					visible={Boolean(negativeItem)}
					tone="warning"
					message={
						negativeItem
							? `Недостаточно остатков на складе — списание прошло в минус (${negativeItem.stockQuantity} ед.), работу можно продолжать`
							: null
					}
					detail="Когда оприходуете накладную, минус закроется сам"
				/>

				<div className="grid grid-cols-1 sm:grid-cols-3 gap-3 p-3.5 bg-[var(--paper-soft)] rounded-xl border border-[var(--line)]">
					<DenteInput
						label="Номер приходной накладной"
						value={invoiceNumber}
						onChange={(e) => setInvoiceNumber(e.target.value)}
						data-testid="inbound-invoice-number-input"
					/>
					<div>
						<DenteInput
							label="Поставщик"
							value={supplierName}
							onChange={(e) => setSupplierName(e.target.value)}
							list={`sup-list-${defaultId}`}
							data-testid="inbound-invoice-supplier-input"
						/>
						<datalist id={`sup-list-${defaultId}`}>
							{getCanonicalDentalSuppliers().map((s) => (
								<option key={s.id} value={s.name}>{s.name}</option>
							))}
						</datalist>
					</div>
					<DenteInput
						label="Дата поступления"
						type="date"
						value={receiptDate}
						onChange={(e) => setReceiptDate(e.target.value)}
						data-testid="inbound-invoice-date-input"
					/>
				</div>

				<div className="flex flex-wrap items-center justify-between gap-2">
					<div className="flex items-center gap-2 overflow-x-auto no-scrollbar">
						<span className="text-xs font-medium text-[var(--ink-muted)] shrink-0">Шаблон:</span>
						{PRESETS.map((p) => (
							<DenteButton
								key={p.label}
								variant="secondary"
								size="sm"
								leftIcon={<Zap strokeWidth={1.75} />}
								onClick={() => handleApplyPreset(p)}
							>
								{p.label}
							</DenteButton>
						))}
					</div>
					<DenteButton
						variant="secondary"
						size="sm"
						leftIcon={<Box strokeWidth={1.75} />}
						onClick={() => setIsAddingNewItem(!isAddingNewItem)}
					>
						{isAddingNewItem ? "Скрыть форму карточки" : "+ Новый материал в каталог"}
					</DenteButton>
				</div>

				{isAddingNewItem && (
					<DenteCard title="Быстрая карточка нового материала" padding="sm">
						<div className="grid grid-cols-1 sm:grid-cols-4 gap-2.5 text-xs items-end">
							<DenteInput
								containerClassName="sm:col-span-2"
								placeholder="Наименование материала"
								value={newItemName}
								onChange={(e) => setNewItemName(e.target.value)}
							/>
							<DenteInput
								placeholder="Ед. (шт, уп)"
								value={newItemUnit}
								onChange={(e) => setNewItemUnit(e.target.value)}
							/>
							<div className="flex items-start gap-2">
								<DenteInput
									type="text"
									inputMode="decimal"
									placeholder="Цена ₽"
									value={newItemCost}
									error={newItemCostError ?? undefined}
									onChange={(e) => {
										setNewItemCost(e.target.value);
										if (newItemCostError) setNewItemCostError(null);
									}}
								/>
								<DenteButton variant="secondary" size="md" onClick={handleCreateNewCatalogItem}>
									Добавить
								</DenteButton>
							</div>
						</div>
					</DenteCard>
				)}

				<InboundWaybillItemsTable
					lines={lines}
					inventoryItems={inventoryItems}
					onAddLine={handleAddLine}
					onRemoveLine={handleRemoveLine}
					onUpdateLine={handleUpdateLine}
					datalistId={`cat-items-${defaultId}`}
				/>
			</div>
		</ResponsiveModalSurface>
	);
};

export { InboundWaybillModal as default };
export { InboundWaybillModal as WarehouseInboundInvoiceModal };
export { InboundWaybillModal as AcceptanceWaybillsModal };
export { InboundWaybillModal as InventoryInboundInvoiceModal };
