import {
	ChevronDown,
	Download,
	Loader2,
	Percent,
	Plus,
	Printer,
	Search,
	Sparkles,
	Tag,
	UploadCloud,
	X,
} from "lucide-react";
import type React from "react";
import {
	CATEGORY_TABS,
	QUICK_CLINICAL_CHIPS,
} from "../pricelistEditorHelpers";
import type { PricesFilterToolbarProps } from "./types";
import { DenteButton } from "../../ui";

export function PricesFilterToolbar({
	selectedCategoryFilter,
	onSelectCategoryFilter,
	searchQuery,
	onSearchChange,
	isCodesMenuOpen,
	setIsCodesMenuOpen,
	codesMenuRef,
	is804nCodesMenuOpen,
	setIs804nCodesMenuOpen,
	codes804nMenuRef,
	isSeedingBaseline,
	onSeedStandardCatalog,
	onSeedBaseline804n,
	onExportCsv,
	isNativeScannerDropzoneOpen,
	onToggleNativeScannerDropzone,
	onOpenServicePricelistModal,
	onPrintPricelist,
	onOpenBulkAdjust,
	selectedCount = 0,
	onOpenNewServiceModal,
}: PricesFilterToolbarProps) {
	const isMenuOpen = isCodesMenuOpen ?? is804nCodesMenuOpen ?? false;
	const toggleMenu = () => {
		if (setIsCodesMenuOpen) setIsCodesMenuOpen((prev) => !prev);
		else if (setIs804nCodesMenuOpen) setIs804nCodesMenuOpen((prev) => !prev);
	};
	const closeMenu = () => {
		if (setIsCodesMenuOpen) setIsCodesMenuOpen(false);
		if (setIs804nCodesMenuOpen) setIs804nCodesMenuOpen(false);
	};
	const menuRef = codesMenuRef ?? codes804nMenuRef;
	const seedCatalog = onSeedStandardCatalog ?? onSeedBaseline804n;

	return (
		<>
			{/* Category Quick Filter Strip — Canonical Apple-style Filter Chips (Mandate 8zf) */}
			<div className="dente-filter-chips !flex-wrap gap-1.5 pb-1 mb-1 border-b border-[var(--line)]">
				{CATEGORY_TABS.map((cat) => (
					<DenteButton
						key={cat.id}
						type="button"
						variant={selectedCategoryFilter === cat.id ? "secondary" : "ghost"}
						size="sm"
						onClick={() => onSelectCategoryFilter(cat.id)}
						className={`dente-filter-chip max-md:min-h-[44px] max-md:h-11 max-md:px-2.5 ${selectedCategoryFilter === cat.id ? "active" : ""}`}
						data-active={selectedCategoryFilter === cat.id ? "true" : undefined}
					>
						{cat.label}
					</DenteButton>
				))}
			</div>

			{/* FLEX-WRAP TOOLBAR (never crushes search icon against action buttons) */}
			<div className="pricelist-monolithic-toolbar min-h-[44px] flex flex-wrap items-center justify-between gap-2 px-2.5 py-1.5 border border-[var(--line)] bg-[var(--paper)] rounded-xl shadow-xs mb-1 overflow-visible shrink-0 select-none">
				{/* Left: Canonical Dente Search Input (Zero overlap with search icon!) */}
				<div className="dente-search-wrap pricelist-search-wrapper flex items-center min-w-[200px] w-full sm:w-auto flex-1 max-w-full sm:max-w-[280px] relative">
					<Search size={14} className="dente-search-icon" />
					<input
						type="text"
						placeholder="Поиск по услугам или коду..."
						value={searchQuery}
						onChange={(e) => onSearchChange(e.target.value)}
						className="dente-search-input"
					/>
					{searchQuery && (
						<DenteButton
							type="button"
							variant="ghost"
							size="sm"
							onClick={() => onSearchChange("")}
							className="dente-search-clear !h-6 !min-h-0 !px-1"
							title="Очистить поиск"
							aria-label="Очистить поиск"
						>
							<X size={13} />
						</DenteButton>
					)}
				</div>

				{/* Right Actions & Codes Menu Group */}
				<div className="pricelist-toolbar-actions grid grid-cols-3 sm:flex sm:flex-wrap items-center gap-1.5 w-full sm:w-auto">
					{/* Standard Codes Dropdown Menu — Mandates 8e, 8x */}
					<div
						className="relative inline-flex items-center shrink-0 w-full sm:w-auto"
						ref={menuRef}
					>
						<DenteButton
							type="button"
							variant="secondary"
							size="sm"
							onClick={toggleMenu}
							className={`shrink-0 max-md:px-2.5 ${
								isMenuOpen ||
								(searchQuery && searchQuery.startsWith("A"))
									? "border-[var(--primary)] bg-[var(--teal-soft)]"
									: ""
							}`}
							title="Выбрать типовую услугу из каталога процедур"
							aria-expanded={isMenuOpen}
							leftIcon={<Tag size={13} className="text-[var(--teal)] shrink-0" />}
							rightIcon={<ChevronDown
								size={11}
								className={`shrink-0 transition-transform ${isMenuOpen ? "rotate-180" : ""}`}
							/>}
						>
							<span className="hidden sm:inline">Справочник услуг</span>
							<span className="sm:hidden">Услуги</span>
						</DenteButton>

						{isMenuOpen && (
							<div
								className="absolute left-0 sm:left-auto sm:right-0 top-full mt-1.5 z-50 flex flex-col gap-1 p-2 bg-[var(--paper)] border border-[var(--line)] rounded-xl shadow-xl min-w-[240px] max-w-[340px] animate-in fade-in zoom-in-95 duration-100 text-xs"
								role="menu"
							>
								<div className="px-2 py-1 text-xs font-semibold text-[var(--muted)] border-b border-[var(--line)] mb-1">
									Быстрый выбор процедур
								</div>
								<div className="grid grid-cols-1 sm:grid-cols-2 gap-1">
									{QUICK_CLINICAL_CHIPS.map((chip) => (
										<DenteButton
											key={chip.code}
											type="button"
											variant={searchQuery === chip.code ? "secondary" : "ghost"}
											size="sm"
											onClick={() => {
												onSearchChange(chip.code);
												closeMenu();
											}}
											className={`w-full justify-between text-left ${
												searchQuery === chip.code
													? "border-[var(--primary)] bg-[var(--teal-soft)] font-semibold"
													: ""
											}`}
											role="menuitem"
										>
											<span className="truncate">{chip.label}</span>
											<span className="text-[10px] opacity-60 font-mono ml-1.5 shrink-0">
												{chip.code}
											</span>
										</DenteButton>
									))}
								</div>
								<div className="mt-1.5 pt-1.5 border-t border-[var(--line)]">
									<DenteButton
										type="button"
										variant="secondary"
										size="sm"
										data-testid="pricelist-seed-standard-catalog-btn"
										data-testid-alias="pricelist-seed-baseline-804n-btn"
										onClick={() => {
											if (!isSeedingBaseline) seedCatalog?.(false);
										}}
										className={`w-full h-auto py-1.5 justify-start text-left text-[var(--primary)] ${
											isSeedingBaseline ? "pointer-events-none opacity-70" : ""
										}`}
										leftIcon={isSeedingBaseline ? <Loader2
												size={14}
												className="shrink-0 text-[var(--primary)] animate-spin"
											/> : <Sparkles
												size={14}
												className="shrink-0 text-[var(--primary)]"
											/>}
									>
										<div className="flex flex-col min-w-0">
											<span className="font-bold truncate">
												{isSeedingBaseline
													? "Наполнение каталога..."
													: "Базовый прейскурант клиники (30 услуг)"}
											</span>
											<span className="text-xs opacity-80 truncate">
												Добавить недостающие типовые услуги с рекомендованными ценами
											</span>
										</div>
									</DenteButton>
								</div>
								{searchQuery && (
									<DenteButton
										type="button"
										variant="ghost"
										size="sm"
										onClick={() => {
											onSearchChange("");
											closeMenu();
										}}
										className="w-full mt-1 text-rose-600 dark:text-rose-400 border-t border-[var(--line)]"
									>
										Сбросить фильтр поиска
									</DenteButton>
								)}
							</div>
						)}
					</div>
				{/* Actions moved cleanly inside the wrapped actions flex group */}
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						className="shrink-0 max-md:px-2.5"
						onClick={onExportCsv}
						data-testid="export-pricelist-csv-btn"
						title="Экспортировать прайс-лист в Excel CSV (RFC 4180)"
						leftIcon={<Download size={13} className="text-[var(--teal)] shrink-0" />}
					>
						<span className="hidden lg:inline">Экспорт CSV</span>
						<span className="lg:hidden">CSV</span>
					</DenteButton>
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						className={`shrink-0 max-md:px-2.5 ${
							isNativeScannerDropzoneOpen ? "border-[var(--primary)] bg-[var(--teal-soft)]" : ""
						}`}
						onClick={onToggleNativeScannerDropzone}
						data-testid="btn-native-pricelist-import"
						title="Импорт прейскуранта клиники (Excel / CSV / Текст) со сканером номенклатуры услуг"
						leftIcon={<UploadCloud size={13} className="text-[var(--teal)] shrink-0" />}
					>
						<span className="hidden 2xl:inline">
							Импорт прейскуранта (Excel/CSV/Текст)
						</span>
						<span className="hidden sm:inline 2xl:hidden">Импорт</span>
						<span className="sm:hidden">Импорт</span>
					</DenteButton>
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						className="shrink-0 max-md:px-2.5"
						onClick={onPrintPricelist ?? onOpenServicePricelistModal}
						data-testid="open-service-pricelist-modal-btn"
						title="Печать официального прейскуранта клиники (А4)"
						leftIcon={<Printer size={14} className="text-[var(--teal)] shrink-0" />}
					>
						<span className="hidden sm:inline">Печать А4</span>
						<span className="sm:hidden">Печать</span>
					</DenteButton>
					{onOpenBulkAdjust && (
						<DenteButton
							type="button"
							variant="secondary"
							size="sm"
							className="shrink-0 max-md:px-2.5"
							onClick={onOpenBulkAdjust}
							data-testid="btn-bulk-price-adjust"
							title="Массовая индексация цен"
							leftIcon={<Percent size={13} className="text-[var(--teal)] shrink-0" />}
						>
							<span className="hidden sm:inline">
								{selectedCount > 0 ? `Индексация (${selectedCount})` : "Индексация"}
							</span>
							<span className="sm:hidden">
								{selectedCount > 0 ? `Цены (${selectedCount})` : "Цены"}
							</span>
						</DenteButton>
					)}
					<DenteButton
						type="button"
						variant="primary"
						size="sm"
						className="shrink-0 max-md:px-2.5"
						onClick={onOpenNewServiceModal}
						data-testid="btn-add-service-catalog"
						title="Добавить услугу в прейскурант клиники"
						leftIcon={<Plus size={15} className="shrink-0" />}
					>
						<span className="hidden sm:inline">Добавить услугу</span>
						<span className="sm:hidden">Услуга</span>
					</DenteButton>
				</div>
			</div>
		</>
	);
}
