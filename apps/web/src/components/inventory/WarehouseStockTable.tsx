/**
 * apps/web/src/components/inventory/WarehouseStockTable.tsx
 *
 * Каноническая SSOT-таблица складских остатков и материалов DENTE CRM.
 * Построена поверх UI Kit: <DenteVirtualTable> (оконная виртуализация + Mobile HIG
 * GroupedList), <DenteButton>, <DenteInput>, <DenteSegmented>, <DenteMoney>,
 * <DenteBadge>, <DenteEmptyState>, <DenteStatusBanner>.
 */

import React, { useEffect, useMemo, useRef, useState } from "react";
import { multiplyKopecksFractional, type WorldCurrencyCode } from "@dental/shared";
import { useClinicLocale } from "../../i18n/ClinicLocaleContext.js";
import {
	formatCompactMinorDisplayMoney,
	parseNonNegativeMajorDraft,
} from "../../i18n/formatDisplayMoney.js";
import {
	AlertTriangle,
	Edit2,
	Layers,
	MinusCircle,
	Package,
	PlusCircle,
	Search,
	Zap,
} from "lucide-react";
import {
	DenteBadge,
	DenteButton,
	DenteEmptyState,
	DenteInput,
	DenteMoney,
	DenteSegmented,
	DenteStatusBanner,
	DenteVirtualTable,
	type DenteVirtualColumn,
} from "../ui/index.js";
import { parseStrictFiniteNumber } from "../../utils/strictNumberParsing.js";
import { WarehouseBatchTrackingModal } from "./WarehouseBatchTrackingModal.js";
import { inventoryItemFromServer } from "./inventoryDataMappers.js";
import { formatInventoryMaterialName, formatInventoryUnit } from "./inventoryDisplayFormatters.js";
import type { InventoryItem } from "./useInventoryLogic.js";
import {
	getExpiryTrafficLight,
	getWarehouseFefoTrafficLight,
	getFefoTrafficLight,
	getCategoryBadge,
	formatExpDate,
	type ExpiryTrafficLightInfo,
	type ExpiryTrafficStatus,
	type FefoTrafficLightInfo,
} from "./inventoryExpiryUtils.js";

export {
	getExpiryTrafficLight,
	getWarehouseFefoTrafficLight,
	getFefoTrafficLight,
	getCategoryBadge,
	type ExpiryTrafficLightInfo,
	type ExpiryTrafficStatus,
	type FefoTrafficLightInfo,
};

export interface WarehouseStockItem {
	id: string;
	name: string;
	sku?: string | null | undefined;
	barcode?: string | null | undefined;
	category?: string | null | undefined;
	stockQuantity?: number | string | null | undefined;
	currentQty?: number | string | null | undefined;
	currentStock?: number | string | null | undefined;
	unit?: string | null | undefined;
	unitOfMeasure?: string | null | undefined;
	unitCostRub?: string | number | null | undefined;
	averageCostRub?: string | number | null | undefined;
	unitCost?: string | number | null | undefined;
	criticalThreshold?: number | string | null | undefined;
	minStockLevel?: number | string | null | undefined;
	minStock?: number | string | null | undefined;
	expirationDate?: string | null | undefined;
	lotNumber?: string | null | undefined;
	batchNumber?: string | null | undefined;
	updatedAt?: string | null | undefined;
	supplier?: string | null | undefined;
}

export interface WarehouseStockTableProps {
	items: readonly WarehouseStockItem[];
	isLoading?: boolean | undefined;
	loadError?: string | null | undefined;
	searchQuery?: string | undefined;
	organizationId?: string | undefined;
	hasMore?: boolean | undefined;
	remainingCount?: number | undefined;
	onShowMore?: (() => void) | undefined;
	onOpenWarehouseManager?: (() => void) | undefined;
	onOpenInventoryAudit?: (() => void) | undefined;
	onCreateDisposalAct?: ((item: WarehouseStockItem) => void) | undefined;
	onSelectItem?: ((item: WarehouseStockItem) => void) | undefined;
	onReceiveItem?: ((item: WarehouseStockItem, ...args: unknown[]) => void) | undefined;
	onDeductItem?: ((item: WarehouseStockItem, ...args: unknown[]) => void) | undefined;
	onEditItem?: ((item: WarehouseStockItem) => void) | undefined;
	onDeleteItem?: ((itemOrId: WarehouseStockItem | string, name?: string | undefined) => void) | undefined;
	onOpenAddModal?: (() => void) | undefined;
	onOpenWaybills?: (() => void) | undefined;
	onOpenShiftDeduction?: (() => void) | undefined;
	onRetry?: (() => void) | undefined;
	readonly className?: string | undefined;
	readonly hideInternalToolbar?: boolean | undefined;
	readonly currencyCode?: WorldCurrencyCode | undefined;
	readonly locale?: string | undefined;
}

export const INVENTORY_TOOLBAR_DENSITY_CLASS = "min-h-[36px] h-9";

function resolveItemMinStock(item: WarehouseStockItem): number | null {
	const parsed = parseStrictFiniteNumber(item.criticalThreshold ?? item.minStockLevel ?? item.minStock);
	return parsed !== null && parsed >= 0 ? parsed : null;
}

const CATEGORY_OPTIONS = [
	{ value: "all", label: "Все категории" },
	{ value: "therapy", label: "Терапия" },
	{ value: "orthopedic", label: "Ортопедия" },
	{ value: "surgery", label: "Хирургия" },
	{ value: "consumable", label: "Расходники" },
	{ value: "anesthesia", label: "Анестетики" },
	{ value: "hygiene", label: "Гигиена" },
] as const;

export const WarehouseStockTable: React.FC<WarehouseStockTableProps> = ({
	items = [],
	isLoading = false,
	loadError = null,
	searchQuery: externalSearch = "",
	hasMore = false,
	remainingCount = 0,
	onShowMore,
	onCreateDisposalAct,
	onSelectItem,
	onReceiveItem,
	onDeductItem,
	onEditItem,
	onOpenAddModal,
	onOpenWaybills,
	onOpenShiftDeduction,
	onRetry,
	className = "",
	hideInternalToolbar = false,
	currencyCode,
	locale,
}) => {
	const clinicLocale = useClinicLocale();
	const effectiveCurrency = currencyCode ?? clinicLocale.currencyCode;
	const effectiveLocale = locale ?? (currencyCode ? undefined : clinicLocale.staffUiLocale);
	const moneyOpts = { currencyCode: effectiveCurrency, locale: effectiveLocale };
	const [localSearch, setLocalSearch] = useState("");
	const [activeCategory, setActiveCategory] = useState<string>("all");
	const [batchTrackingModalOpen, setBatchTrackingModalOpen] = useState(false);
	const [selectedBatchItem, setSelectedBatchItem] = useState<WarehouseStockItem | null>(null);
	const searchInputRef = useRef<HTMLInputElement>(null);
	const effectiveSearch = externalSearch || localSearch;

	useEffect(() => {
		const handleKeyDown = (e: KeyboardEvent) => {
			if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
				e.preventDefault();
				searchInputRef.current?.focus();
			}
		};
		window.addEventListener("keydown", handleKeyDown);
		return () => window.removeEventListener("keydown", handleKeyDown);
	}, []);

	const itemsById = useMemo(
		() => new Map(items.map((item) => [item.id, item])),
		[items],
	);

	const filteredItems = useMemo(() => {
		if (hideInternalToolbar) return [...items];
		let res = items;
		if (activeCategory !== "all") {
			const cat = activeCategory.toLowerCase();
			res = res.filter((it) => {
				const c = (it.category || "").toLowerCase();
				if (cat === "therapy") return c.includes("терап") || c.includes("пломб") || c.includes("композ");
				if (cat === "orthopedic") return c.includes("ортоп") || c.includes("слепоч");
				if (cat === "surgery") return c.includes("хирург") || c.includes("имплант") || c.includes("шовн");
				if (cat === "consumable") return c.includes("расход") || c.includes("перчат") || c.includes("маск") || c.includes("валик");
				if (cat === "anesthesia") return c.includes("анест") || c.includes("артик") || c.includes("убистезин");
				if (cat === "hygiene") return c.includes("гигиен") || c.includes("чистк") || c.includes("порошок");
				return c.includes(cat);
			});
		}
		if (effectiveSearch.trim()) {
			const q = effectiveSearch.trim().toLowerCase();
			res = res.filter(
				(it) =>
					(it.name || "").toLowerCase().includes(q) ||
					(it.sku || "").toLowerCase().includes(q) ||
					(it.barcode || "").toLowerCase().includes(q),
			);
		}
		return res;
	}, [hideInternalToolbar, items, activeCategory, effectiveSearch]);

	const stats = useMemo(() => {
		let total = items.length;
		let overdraft = 0;
		let low = 0;
		let totalKopecks = 0n;
		for (const it of items) {
			const qty = parseStrictFiniteNumber(it.stockQuantity ?? it.currentStock ?? it.currentQty) ?? 0;
			const min = resolveItemMinStock(it);
			const rawCost = it.averageCostRub ?? it.unitCostRub;
			if (qty < 0) overdraft++;
			else if (qty > 0 && min !== null && min > 0 && qty <= min) low++;
			if (qty > 0 && rawCost !== null && rawCost !== undefined) {
				const parsedCost = parseNonNegativeMajorDraft(String(rawCost), effectiveCurrency);
				if (parsedCost.kind === "valid" && parsedCost.minorUnits <= BigInt(Number.MAX_SAFE_INTEGER)) {
					totalKopecks += BigInt(multiplyKopecksFractional(Number(parsedCost.minorUnits), qty));
				}
			}
		}
		return { total, overdraft, low, totalKopecks };
	}, [items, effectiveCurrency]);

	const mappedInventoryItems = useMemo<readonly InventoryItem[]>(
		() => items.map((it) => inventoryItemFromServer(it)),
		[items],
	);

	const selectedMappedBatchItem = useMemo<InventoryItem | undefined>(
		() => (selectedBatchItem ? inventoryItemFromServer(selectedBatchItem) : undefined),
		[selectedBatchItem],
	);

	const columns = useMemo<readonly DenteVirtualColumn<WarehouseStockItem>[]>(
		() => [
			{
				key: "sku",
				header: "Артикул",
				widthClass: "w-[110px]",
				render: (item) => {
					const sku = item.sku || item.barcode || item.lotNumber || "—";
					return (
						<span
							data-testid={`stock-row-${item.id}`}
							className={`font-mono text-xs text-[var(--ink-muted)] truncate block stock-row-${item.id}`}
							title={sku}
						>
							{sku}
						</span>
					);
				},
			},
			{
				key: "name",
				header: "Наименование",
				render: (item) => {
					const traffic = getExpiryTrafficLight(item.expirationDate);
					const formattedName = formatInventoryMaterialName(item.name);
					return (
						<div className="min-w-0">
							<div className="font-medium text-[var(--ink)] break-words leading-snug" title={formattedName}>
								{formattedName}
							</div>
							{item.expirationDate ? (
								<div className="flex items-center gap-1.5 mt-0.5 flex-wrap">
									<span className={`inline-flex px-1.5 py-0.5 rounded font-medium text-[11px] border ${traffic.className}`}>
										{traffic.badgeTextRu}
									</span>
									<span className="text-[11px] font-mono text-[var(--ink-muted)]">
										{formatExpDate(item.expirationDate)}
									</span>
									{traffic.status === "expired" && (
										<DenteButton
											variant="destructive-ghost"
											size="sm"
											data-testid={`btn-sanpin-disposal-act-${item.id}`}
											onClick={(e) => {
												e.stopPropagation();
												onCreateDisposalAct?.(item);
											}}
											className="h-6 min-h-[24px] px-2 text-[11px]"
										>
											Акт утилизации
										</DenteButton>
									)}
								</div>
							) : null}
						</div>
					);
				},
			},
			{
				key: "category",
				header: "Категория",
				widthClass: "w-[130px]",
				render: (item) => {
					const label = getCategoryBadge(item.category || "").label;
					return (
						<span className="text-xs text-[var(--ink-muted)] whitespace-nowrap" title={label}>
							{label}
						</span>
					);
				},
			},
			{
				key: "qty",
				header: "Остаток",
				widthClass: "w-[205px]",
				align: "right",
				render: (item) => {
					const qty = Number(item.stockQuantity ?? item.currentStock ?? item.currentQty ?? 0);
					const minStock = resolveItemMinStock(item);
					const isOverdraft = qty < 0;
					const isLow = minStock !== null && minStock > 0 && qty <= minStock && qty > 0;
					return (
						<div className="flex flex-col items-end justify-center gap-0.5 leading-tight whitespace-nowrap">
							<span
								className={`font-mono font-bold tabular-nums ${
									isOverdraft || qty === 0 || isLow ? "text-[var(--warn-fg)]" : "text-[var(--ink)]"
								}`}
							>
								{qty}
							</span>
							{isOverdraft || qty === 0 ? (
								<span
									data-testid={`soft-overdraft-badge-${item.id}`}
									title="Списано в минус под операцию до внесения прихода"
								>
									<DenteBadge tone="warning" icon={<AlertTriangle strokeWidth={1.75} />}>
										{qty < 0 ? `Минус (${qty})` : "Остаток 0 · можно в минус"}
									</DenteBadge>
								</span>
							) : isLow ? (
								<DenteBadge tone="warning">Мало</DenteBadge>
							) : null}
						</div>
					);
				},
			},
			{
				key: "unit",
				header: "Ед. изм.",
				widthClass: "w-[70px]",
				align: "center",
				render: (item) => (
					<span className="text-xs text-[var(--ink-muted)] font-medium">
						{formatInventoryUnit(item.unit)}
					</span>
				),
			},
			{
				key: "minStock",
				header: "Мин. запас",
				widthClass: "w-[95px]",
				align: "right",
				render: (item) => {
					const minStock = resolveItemMinStock(item);
					return (
						<span className="font-mono text-xs text-[var(--ink-muted)] tabular-nums">
							{minStock !== null ? minStock : "—"}
						</span>
					);
				},
			},
			{
				key: "costAndActions",
				header: "Себестоимость и действия",
				widthClass: "w-[260px]",
				align: "right",
				render: (item) => {
					const qty = Number(item.stockQuantity ?? item.currentStock ?? item.currentQty ?? 0);
					const isOverdraft = qty < 0;
					const formattedName = formatInventoryMaterialName(item.name);
					const parsedUnitCost =
						item.unitCostRub !== null && item.unitCostRub !== undefined
							? parseNonNegativeMajorDraft(String(item.unitCostRub), effectiveCurrency)
							: ({ kind: "empty" } as const);
					const unitCostKopecks = parsedUnitCost.kind === "valid" ? parsedUnitCost.minorUnits : null;

					return (
						<div className="inline-flex items-center gap-2 justify-end whitespace-nowrap w-full">
							<span
								className="inline-flex justify-end min-w-[78px] shrink-0"
								title="Себестоимость за единицу"
							>
								<DenteMoney
									kopecks={unitCostKopecks}
									currencyCode={effectiveCurrency}
									locale={effectiveLocale}
									size="xs"
								/>
							</span>
							<DenteButton
								variant="secondary"
								size="sm"
								leftIcon={<Layers strokeWidth={1.75} />}
								onClick={(e) => {
									e.stopPropagation();
									setSelectedBatchItem(item);
									setBatchTrackingModalOpen(true);
								}}
								title="Партии по сроку"
								data-testid={`btn-batch-tracking-${item.id}`}
							>
								Партии
							</DenteButton>
							<DenteButton
								variant="ghost"
								size="sm"
								leftIcon={<MinusCircle strokeWidth={1.75} />}
								onClick={(e) => {
									e.stopPropagation();
									onDeductItem?.(item);
								}}
								title={isOverdraft || qty === 0 ? "Списать (с дефицитом)" : "Списать расходник"}
								aria-label={isOverdraft || qty === 0 ? `Списать ${formattedName} (с дефицитом)` : `Списать ${formattedName}`}
							>
								Списать
							</DenteButton>
						</div>
					);
				},
			},
		],
		[onCreateDisposalAct, onDeductItem, effectiveCurrency, effectiveLocale],
	);

	if (isLoading && items.length === 0) {
		return (
			<div className="flex flex-col items-center justify-center p-12 text-[var(--ink-muted)] gap-3 bg-[var(--paper)] rounded-2xl border border-[var(--line)]">
				<Package className="animate-spin text-[var(--primary-text)]" size={32} strokeWidth={1.75} />
				<span className="text-sm font-medium">Загрузка складских остатков...</span>
			</div>
		);
	}

	if (loadError && items.length === 0) {
		return (
			<DenteEmptyState
				icon={<AlertTriangle className="w-10 h-10 text-[var(--warn-fg)]" strokeWidth={1.75} />}
				title="Не удалось загрузить остатки склада"
				description={loadError}
				actionLabel={onRetry ? "Повторить попытку" : undefined}
				onAction={onRetry}
			/>
		);
	}

	return (
		<div className={`w-full flex flex-col gap-3 min-w-0 ${className}`} data-testid="warehouse-stock-table-root">
			{/* Верхняя статусная панель KPI */}
			<div className="grid grid-cols-2 sm:grid-cols-4 gap-2 shrink-0">
				<div className="p-3 bg-[var(--paper-soft)] rounded-xl border border-[var(--line)] flex flex-col">
					<span className="text-xs font-medium text-[var(--ink-muted)]">Всего материалов</span>
					<span className="text-xl font-bold text-[var(--ink)] tabular-nums">{stats.total} поз.</span>
				</div>
				<div className="p-3 bg-[var(--paper-soft)] rounded-xl border border-[var(--line)] flex flex-col">
					<span className="text-xs font-medium text-[var(--ink-muted)]">Оценка остатка</span>
					<span className="text-xl font-bold text-[var(--ink)] tabular-nums">
						{formatCompactMinorDisplayMoney(stats.totalKopecks, moneyOpts)}
					</span>
				</div>
				<div className="p-3 bg-[var(--paper-soft)] rounded-xl border border-[var(--line)] flex flex-col">
					<span className="text-xs font-medium text-[var(--ink-muted)]">Мало на складе</span>
					<span className={`text-xl font-bold tabular-nums ${stats.low > 0 ? "text-[var(--warn-fg)]" : "text-[var(--ink-muted)]"}`}>
						{stats.low} поз.
					</span>
				</div>
				<div className="p-3 bg-[var(--paper-soft)] rounded-xl border border-[var(--line)] flex flex-col">
					<span className="text-xs font-medium text-[var(--ink-muted)]">Отрицательный остаток</span>
					<span className={`text-xl font-bold tabular-nums ${stats.overdraft > 0 ? "text-[var(--warn-fg)]" : "text-[var(--ink-muted)]"}`}>
						{stats.overdraft} поз.
					</span>
				</div>
			</div>

			{/* Тулбар поиска и фильтрации */}
			{!hideInternalToolbar && (
				<div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-2.5 shrink-0 bg-[var(--paper)] p-2.5 rounded-xl border border-[var(--line)]">
					<div className="flex-1 min-w-[220px]">
						<DenteInput
							ref={searchInputRef}
							value={localSearch}
							onChange={(e) => setLocalSearch(e.target.value)}
							onClear={() => setLocalSearch("")}
							leftIcon={<Search strokeWidth={1.75} />}
							placeholder="Поиск по артикулу, названию или категории (Ctrl+K)..."
							data-testid="warehouse-search-input"
						/>
					</div>
					<DenteSegmented
						options={CATEGORY_OPTIONS}
						value={activeCategory}
						onChange={setActiveCategory}
						size="sm"
						ariaLabel="Фильтр по категориям склада"
					/>
					<div className="flex items-center gap-1.5 shrink-0 flex-wrap sm:flex-nowrap">
						<DenteButton
							variant="secondary"
							size="md"
							leftIcon={<Layers strokeWidth={1.75} />}
							onClick={() => {
								setSelectedBatchItem(null);
								setBatchTrackingModalOpen(true);
							}}
							data-testid="btn-warehouse-batch-tracking-toolbar"
							title="Партионный учёт и контроль сроков годности"
						>
							Партии и сроки
						</DenteButton>
						{onOpenShiftDeduction && (
							<DenteButton
								variant="primary"
								size="md"
								leftIcon={<Zap strokeWidth={1.75} />}
								onClick={onOpenShiftDeduction}
								data-testid="btn-warehouse-shift-deduction"
								title="Списать расходники за смену"
							>
								Списать смену
							</DenteButton>
						)}
						{onOpenWaybills && (
							<DenteButton
								variant="secondary"
								size="md"
								leftIcon={<Package strokeWidth={1.75} />}
								onClick={onOpenWaybills}
								data-testid="btn-warehouse-waybills"
							>
								Приходная накладная
							</DenteButton>
						)}
						{onOpenAddModal && !onOpenWaybills && (
							<DenteButton
								variant="secondary"
								size="md"
								leftIcon={<PlusCircle strokeWidth={1.75} />}
								onClick={onOpenAddModal}
								data-testid="btn-warehouse-add-item"
							>
								Позиция
							</DenteButton>
						)}
					</div>
				</div>
			)}

			{/* Предупреждение о списании в минус */}
			<DenteStatusBanner
				visible={stats.overdraft > 0}
				tone="warning"
				message={`Списание в минус: ${stats.overdraft} поз. списаны под приём до внесения накладной`}
				detail="Работа клиники не блокируется"
				actionLabel={onOpenWaybills ? "Внести накладную" : undefined}
				onAction={onOpenWaybills}
			/>

			{/* Контент: единый DenteVirtualTable (Desktop 7 колонок + Mobile Apple HIG Grouped Cards) */}
			<DenteVirtualTable
				rows={filteredItems}
				columns={columns}
				getRowKey={(item) => item.id}
				rowHeightPx={64}
				containerHeightPx={540}
				onRowClick={onSelectItem}
				ariaLabel="Складские остатки и материалы"
				emptyState={
					items.length === 0 && !localSearch.trim() && activeCategory === "all" ? (
						<DenteEmptyState
							icon={<Package className="w-10 h-10" strokeWidth={1.5} />}
							title="Склад пока пуст"
							description="Добавьте первую приходную накладную или позицию материала для учёта остатков."
							actionLabel={
								onOpenWaybills
									? "Принять накладную"
									: onOpenAddModal
										? "Добавить позицию"
										: undefined
							}
							onAction={onOpenWaybills || onOpenAddModal}
						/>
					) : (
						<DenteEmptyState
							icon={<Package className="w-10 h-10" strokeWidth={1.5} />}
							title="Материалов по заданным критериям не найдено"
							description="Попробуйте изменить фильтр или строку поиска."
						/>
					)
				}
				renderMobileCard={(item) => {
					const qty = Number(item.stockQuantity ?? item.currentStock ?? item.currentQty ?? 0);
					const unit = formatInventoryUnit(item.unit);
					const formattedName = formatInventoryMaterialName(item.name);
					const isOverdraft = qty < 0;
					const isZero = qty === 0;
					const minStock = resolveItemMinStock(item);
					const isLow = minStock !== null && minStock > 0 && qty <= minStock && qty > 0;
					const sku = item.sku || item.barcode || item.lotNumber || "—";
					const traffic = getExpiryTrafficLight(item.expirationDate);

					return (
						<div className="flex flex-col gap-2.5 min-w-0 w-full">
							<div className="flex items-start justify-between gap-2">
								<div className="flex-1 min-w-0">
									<span className="text-xs font-mono text-[var(--ink-muted)]">#{sku}</span>
									<h4 className="m-0 font-semibold text-sm text-[var(--ink)] break-words leading-snug">
										{formattedName}
									</h4>
									<div className="flex items-center gap-2 mt-0.5 flex-wrap">
										<span className="text-xs text-[var(--ink-muted)]">
											{getCategoryBadge(item.category || "").label}
										</span>
										{item.expirationDate ? (
											<span className={`inline-flex px-1.5 py-0.5 rounded font-medium text-[11px] border ${traffic.className}`}>
												{traffic.badgeTextRu}
											</span>
										) : null}
									</div>
								</div>
								{isOverdraft || isZero || isLow ? (
									<DenteBadge
										tone="warning"
										icon={isOverdraft || isZero ? <AlertTriangle strokeWidth={1.75} /> : undefined}
									>
										{isOverdraft ? `${qty} ${unit}` : isZero ? "Остаток 0 · можно в минус" : `Мало (${qty})`}
									</DenteBadge>
								) : (
									<span className="text-xs font-mono tabular-nums text-[var(--ink-muted)] shrink-0">
										{qty} {unit}
									</span>
								)}
							</div>

							<div className="min-h-[48px] flex items-center justify-between text-xs pt-2 border-t border-[var(--line)] gap-2">
								<div className="flex flex-col font-mono text-[var(--ink-muted)] text-xs tabular-nums">
									<span>
										Остаток: <strong className="text-[var(--ink)] font-bold">{qty} {unit}</strong>
									</span>
									<span>Мин. запас: {minStock !== null ? `${minStock} ${unit}` : "не задан"}</span>
								</div>
								<div className="flex items-center gap-1.5 shrink-0">
									{onReceiveItem && (
										<DenteButton
											variant="secondary"
											size="sm"
											leftIcon={<PlusCircle strokeWidth={1.75} />}
											onClick={(e) => {
												e.stopPropagation();
												onReceiveItem(item);
											}}
											title="Оприходовать партию"
											aria-label={`Приход ${formattedName}`}
										/>
									)}
									<DenteButton
										variant="secondary"
										size="sm"
										leftIcon={<MinusCircle strokeWidth={1.75} />}
										onClick={(e) => {
											e.stopPropagation();
											onDeductItem?.(item);
										}}
										title="Списать расходник в минус"
										aria-label={`Списать ${formattedName}`}
									/>
									{onEditItem && (
										<DenteButton
											variant="ghost"
											size="sm"
											leftIcon={<Edit2 strokeWidth={1.75} />}
											onClick={(e) => {
												e.stopPropagation();
												onEditItem(item);
											}}
											title="Редактировать"
											aria-label={`Редактировать ${formattedName}`}
										/>
									)}
								</div>
							</div>
						</div>
					);
				}}
			/>

			<WarehouseBatchTrackingModal
				isOpen={batchTrackingModalOpen}
				onClose={() => {
					setBatchTrackingModalOpen(false);
					setSelectedBatchItem(null);
				}}
				items={mappedInventoryItems}
				selectedItem={selectedMappedBatchItem}
				onDeductBatch={(batchItem, qty) => {
					if (onDeductItem) {
						const target = itemsById.get(batchItem.id) ?? selectedBatchItem;
						if (target) onDeductItem(target, qty);
					}
				}}
				onReceiveBatch={(batchItem, qty) => {
					if (onReceiveItem) {
						const target = itemsById.get(batchItem.id) ?? selectedBatchItem;
						if (target) onReceiveItem(target, qty);
					}
				}}
			/>
		</div>
	);
};

export type InventoryStockTableProps = WarehouseStockTableProps;
export const InventoryStockTable: React.FC<InventoryStockTableProps> = WarehouseStockTable;
export const WarehouseItemsTable: React.FC<WarehouseStockTableProps> = WarehouseStockTable;
export const StockBalanceTable: React.FC<WarehouseStockTableProps> = WarehouseStockTable;

export default WarehouseStockTable;
