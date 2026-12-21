import { Box, CheckCircle2, FileDown, Printer, Zap } from "lucide-react";
import React, { useEffect, useId, useMemo, useRef, useState } from "react";
import { escapeCsvCell, generateUuidV7, kopecksToRubles, rublesToKopecks } from "@dental/shared";
import {
	extractErrorMessageFromPayload,
	unwrapApiEnvelope,
} from "../../lib/apiResponseHandler.js";
import { denteClinicalMutationHeaders } from "../../lib/denteRequestHeaders.js";
import { clientLogger } from "../../services/logging/clientLogger.js";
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

const DEFAULT_SUPPLIERS = getCanonicalDentalSuppliers(true).map((s) => s.name);

const PRESETS = [
	{ label: "Септанест", items: [{ name: "Септанест с адреналином 1:100 000 (50 карпул/уп)", quantity: 5, priceRub: 5400, unit: "упак", lot: "SEPT-2026-A", exp: "2028-12-31" }] },
	{ label: "Filtek", items: [{ name: "Filtek Ultimate A2 (шприц 4г)", quantity: 10, priceRub: 3200, unit: "шт.", lot: "FLTK-2026-X", exp: "2027-10-31" }] },
	{ label: "OptiBond", items: [{ name: "OptiBond FL набор", quantity: 2, priceRub: 6800, unit: "набор", lot: "OPT-2026-F", exp: "2027-05-31" }] },
	{ label: "ProTaper", items: [{ name: "ProTaper Gold ассорти", quantity: 5, priceRub: 2900, unit: "упак", lot: "PTG-2026-G", exp: "2029-01-31" }] },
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

function buildInitialLines(initialWaybill?: InitialWaybillData, clinicTimezone?: string | null): InboundInvoiceItem[] {
	const defaultExpiryYmd = shiftInventoryCalendarDay(
		getInventoryClinicTodayYmd(clinicTimezone),
		365,
		clinicTimezone,
	);
	if (initialWaybill?.items?.length) {
		return initialWaybill.items.map((it, idx: number) => ({
			id: it.id || `line-${idx}`,
			inventoryItemId: it.inventoryItemId || it.itemId,
			name: it.name || "",
			quantity: Number(it.quantity) || 1,
			priceRub: Number(it.unitPriceKopecks ? kopecksToRubles(it.unitPriceKopecks) : (it.unitCostRub || it.priceRub)) || 0,
			priceKopecks: Number(it.unitPriceKopecks || (it.unitCostRub ? rublesToKopecks(Number(it.unitCostRub)) : 0)) || 0,
			unit: it.unit || "шт.",
			lotNumber: it.batchNumber || it.lotNumber || it.lot || `LOT-${idx + 1}`,
			expirationDate: it.expirationDate || defaultExpiryYmd,
		}));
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
	}, [isOpen, initialWaybill]);

	const totalKopecks = useMemo(
		() =>
			Math.round(
				lines.reduce(
					(acc, l) => acc + Math.round((Number(l.quantity) || 0) * (Number(l.priceKopecks) || 0)),
					0,
				),
			),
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
				const rub = Math.max(0, Number(val) || 0);
				updated.priceRub = rub;
				updated.priceKopecks = rublesToKopecks(rub);
				updated.unitCostRub = rub;
			}
			if (field === "quantity") {
				updated.quantity = Math.max(0, Number(val) || 0);
			}
			if (field === "name") {
				const matched = inventoryItems.find((it) => it.name.toLowerCase() === String(val).toLowerCase());
				if (matched) {
					updated.inventoryItemId = matched.id;
					if (matched.unit) updated.unit = matched.unit;
					if (matched.unitCostRub) {
						const rub = Number(matched.unitCostRub);
						updated.priceRub = rub;
						updated.priceKopecks = rublesToKopecks(rub);
						updated.unitCostRub = rub;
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
		const cost = Math.max(0, parseFloat(newItemCost) || 0);
		setLines((prev) => [
			...prev,
			{
				id: `new-${Date.now()}`,
				name: newItemName.trim(),
				quantity: 1,
				priceRub: cost,
				priceKopecks: rublesToKopecks(cost),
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
				const qty = Number(l.quantity) || 1;
				const costKopecks = Number(l.priceKopecks) || 0;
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
				totalQuantity: lines.reduce((acc, l) => acc + (Number(l.quantity) || 0), 0),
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

	const negativeItem = inventoryItems.find((it) => Number(it.stockQuantity ?? 0) < 0);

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
				items: lines.map((l) => ({
					...(l.inventoryItemId ? { inventoryItemId: l.inventoryItemId } : {}),
					name: l.name,
					quantity: Number(l.quantity) || 1,
					purchasePriceKopecks: l.priceKopecks,
					unitPriceKopecks: l.priceKopecks,
					purchasePricePerUnit: l.priceRub,
					unit: l.unit || "шт.",
					batchNumber: l.lotNumber || `LOT-${Date.now().toString().slice(-4)}`,
					lotNumber: l.lotNumber || `LOT-${Date.now().toString().slice(-4)}`,
					expirationDate: l.expirationDate || "2028-12-31",
				})),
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
			headerActions={<DenteBadge tone="accent">FEFO контроль</DenteBadge>}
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
							{isPosting ? "Проводим…" : "Оприходовать накладную"}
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
							? `Позиция ушла в минус у кресла (мягкий овердрафт: ${negativeItem.stockQuantity} ед.)`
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
							{DEFAULT_SUPPLIERS.map((s) => (
								<option key={s} value={s}>{s}</option>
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
							<div className="flex items-center gap-2">
								<DenteInput
									type="number"
									placeholder="Цена ₽"
									value={newItemCost}
									onChange={(e) => setNewItemCost(e.target.value)}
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
