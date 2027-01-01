import {
	Download,
	FileSpreadsheet,
	Loader2,
	MoreHorizontal,
	Percent,
	Plus,
	Printer,
	Search,
	Sparkles,
	Tag,
	UploadCloud,
} from "lucide-react";
import React, { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
	BASELINE_PRICELIST_SERVICES,
} from "../../catalog/pricelist/servicePricelistPresets";
import { countLabel } from "../../../lib/russianPlural";
import {
	CATEGORY_TABS,
	QUICK_CLINICAL_CHIPS,
} from "../pricelistEditorHelpers";
import type { PricesFilterToolbarProps } from "./types";
import { DenteButton, DenteDropdownMenu, DenteInput, type DenteDropdownMenuItem } from "../../ui";

const BASELINE_SERVICE_COUNT = BASELINE_PRICELIST_SERVICES.length;
const BASELINE_SERVICE_COUNT_LABEL = countLabel(
	BASELINE_SERVICE_COUNT,
	"услуга",
	"услуги",
	"услуг",
);

export interface PricesMoreActionsMenuProps {
	readonly isSeedingBaseline: boolean;
	readonly onClose: () => void;
	readonly onToggleCodesMenu: () => void;
	readonly onToggleNativeScannerDropzone: () => void;
	readonly onExportCsv: () => void;
	readonly onPrint: () => void;
	readonly onOpenBulkAdjust?: (() => void) | undefined;
	readonly selectedCount: number;
	readonly onSeedCatalog?: ((replaceAll?: boolean) => void | Promise<void>) | undefined;
	readonly onOpenAiImportTab?: (() => void) | undefined;
}

export function PricesMoreActionsMenu({
	isSeedingBaseline,
	onClose,
	onToggleCodesMenu,
	onToggleNativeScannerDropzone,
	onExportCsv,
	onPrint,
	onOpenBulkAdjust,
	selectedCount,
	onSeedCatalog,
	onOpenAiImportTab,
}: PricesMoreActionsMenuProps) {
	return (
		<>
			<DenteButton
				type="button"
				variant="ghost"
				size="sm"
				multiline
				onClick={() => {
					onClose();
					onToggleCodesMenu();
				}}
				className="w-full justify-start text-left"
				role="menuitem"
				leftIcon={<Tag size={14} className="text-[var(--primary-text)] shrink-0" />}
			>
				Справочник типовых услуг
			</DenteButton>
			<DenteButton
				type="button"
				variant="ghost"
				size="sm"
				multiline
				onClick={() => {
					onClose();
					onToggleNativeScannerDropzone();
				}}
				data-testid="btn-native-pricelist-import"
				className="w-full justify-start text-left"
				role="menuitem"
				leftIcon={<UploadCloud size={14} className="text-[var(--primary-text)] shrink-0" />}
			>
				Импорт из Excel / CSV
			</DenteButton>
			{onOpenAiImportTab && (
				<DenteButton
					type="button"
					variant="ghost"
					size="sm"
					multiline
					onClick={() => {
						onClose();
						onOpenAiImportTab();
					}}
					data-testid="btn-pricelist-open-ai-import"
					className="w-full justify-start text-left"
					role="menuitem"
					leftIcon={<FileSpreadsheet size={14} className="text-[var(--primary-text)] shrink-0" />}
				>
					Импорт из текста или фото
				</DenteButton>
			)}
			<DenteButton
				type="button"
				variant="ghost"
				size="sm"
				multiline
				onClick={() => {
					onClose();
					onExportCsv();
				}}
				data-testid="export-pricelist-csv-btn"
				className="w-full justify-start text-left"
				role="menuitem"
				leftIcon={<Download size={14} className="text-[var(--primary-text)] shrink-0" />}
			>
				Экспорт в CSV
			</DenteButton>
			<DenteButton
				type="button"
				variant="ghost"
				size="sm"
				multiline
				onClick={() => {
					onClose();
					onPrint();
				}}
				data-testid="open-service-pricelist-modal-btn"
				className="w-full justify-start text-left"
				role="menuitem"
				leftIcon={<Printer size={14} className="text-[var(--primary-text)] shrink-0" />}
			>
				Печать прейскуранта (А4)
			</DenteButton>
			{onOpenBulkAdjust && selectedCount === 0 && (
				<DenteButton
					type="button"
					variant="ghost"
					size="sm"
					multiline
					onClick={() => {
						onClose();
						onOpenBulkAdjust();
					}}
					data-testid="btn-bulk-price-adjust"
					className="w-full justify-start text-left"
					role="menuitem"
					leftIcon={<Percent size={14} className="text-[var(--primary-text)] shrink-0" />}
				>
					Индексация цен
				</DenteButton>
			)}
			<div className="my-0.5 border-t border-[var(--line)]" />
			<DenteButton
				type="button"
				variant="ghost"
				size="sm"
				multiline
				data-testid="pricelist-seed-standard-catalog-btn"
				data-testid-alias="pricelist-seed-baseline-804n-btn"
				onClick={() => {
					onClose();
					if (!isSeedingBaseline) void onSeedCatalog?.(false);
				}}
				className="w-full justify-start text-left text-[var(--primary-text)]"
				role="menuitem"
				leftIcon={
					isSeedingBaseline ? (
						<Loader2 size={14} className="animate-spin shrink-0" />
					) : (
						<Sparkles size={14} className="shrink-0" />
					)
				}
			>
				{isSeedingBaseline ? "Наполняем" : `Базовый прейскурант (${BASELINE_SERVICE_COUNT_LABEL})`}
			</DenteButton>
		</>
	);
}

export function computeClampedPopoverPosition(
	rect: { readonly bottom: number; readonly right: number; readonly left: number },
	viewportWidth: number,
	popoverWidth = 272,
	margin = 12,
): { readonly top: number; readonly left: number; readonly width: number } {
	const safeViewportWidth = Number.isFinite(viewportWidth) && viewportWidth > 0 ? viewportWidth : 390;
	const width = Math.min(popoverWidth, Math.max(200, safeViewportWidth - margin * 2));
	const desiredLeft = rect.right - width;
	const maxLeft = Math.max(margin, safeViewportWidth - width - margin);
	const left = Math.max(margin, Math.min(desiredLeft, maxLeft));
	return { top: rect.bottom + 6, left, width };
}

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
	isCatalogEmpty = false,
	onOpenAiImportTab,
}: PricesFilterToolbarProps) {
	const isMenuOpen = isCodesMenuOpen ?? is804nCodesMenuOpen ?? false;
	const closeMenu = () => {
		if (setIsCodesMenuOpen) setIsCodesMenuOpen(false);
		if (setIs804nCodesMenuOpen) setIs804nCodesMenuOpen(false);
	};
	const toggleMenu = () => {
		if (setIsCodesMenuOpen) setIsCodesMenuOpen((prev) => !prev);
		else if (setIs804nCodesMenuOpen) setIs804nCodesMenuOpen((prev) => !prev);
	};
	const menuRef = codesMenuRef ?? codes804nMenuRef;
	const seedCatalog = onSeedStandardCatalog ?? onSeedBaseline804n;

	const [isMoreOpen, setIsMoreOpen] = useState(false);
	const moreTriggerRef = useRef<HTMLButtonElement | null>(null);
	const morePopoverRef = useRef<HTMLDivElement | null>(null);
	const [moreCoords, setMoreCoords] = useState<{ top: number; left: number; width: number } | null>(null);

	useEffect(() => {
		if (!isMoreOpen) return;
		const updatePos = () => {
			const rect = moreTriggerRef.current?.getBoundingClientRect();
			if (!rect) return;
			setMoreCoords(computeClampedPopoverPosition(rect, window.innerWidth, 272, 12));
		};
		updatePos();
		const handleOutside = (e: MouseEvent) => {
			const target = e.target as Node | null;
			if (
				target &&
				!moreTriggerRef.current?.contains(target) &&
				!morePopoverRef.current?.contains(target)
			) {
				setIsMoreOpen(false);
			}
		};
		const handleKey = (e: KeyboardEvent) => {
			if (e.key === "Escape") setIsMoreOpen(false);
		};
		window.addEventListener("resize", updatePos);
		window.addEventListener("scroll", updatePos, true);
		document.addEventListener("mousedown", handleOutside);
		document.addEventListener("keydown", handleKey);
		return () => {
			window.removeEventListener("resize", updatePos);
			window.removeEventListener("scroll", updatePos, true);
			document.removeEventListener("mousedown", handleOutside);
			document.removeEventListener("keydown", handleKey);
		};
	}, [isMoreOpen]);

	const quickChipMenuItems = useMemo<readonly DenteDropdownMenuItem[]>(() => {
		const items: DenteDropdownMenuItem[] = QUICK_CLINICAL_CHIPS.map((chip) => ({
			id: chip.code,
			label: chip.label,
			shortcutHint: chip.code,
			onSelect: () => {
				onSearchChange(chip.code);
				closeMenu();
			},
		}));
		if (searchQuery) {
			items.push({
				id: "__reset_quick_filter",
				label: "Сбросить фильтр поиска",
				destructive: true,
				dividerBefore: true,
				onSelect: () => {
					onSearchChange("");
					closeMenu();
				},
			});
		}
		return items;
	}, [searchQuery, onSearchChange]);

	const shouldHideEmptyChrome =
		isCatalogEmpty && !searchQuery.trim() && selectedCategoryFilter === "all";

	if (shouldHideEmptyChrome) {
		return null;
	}

	return (
		<div className="space-y-1.5 mb-1.5 shrink-0 select-none">
			{/* Mobile: Search on its own full row so "+ Добавить" never clips past 390px; Desktop: single compact row */}
			<div className="pricelist-monolithic-toolbar flex flex-wrap sm:flex-nowrap items-center justify-between gap-1.5 px-2 py-1.5 sm:py-1 sm:h-11 border border-[var(--line)] bg-[var(--paper)] rounded-xl shadow-xs overflow-visible">
				<div className="min-w-0 w-full sm:w-auto sm:flex-1 sm:max-w-[340px]">
					<DenteInput
						type="text"
						placeholder="Название услуги или код, например «Чистка»"
						value={searchQuery}
						onChange={(e) => onSearchChange(e.target.value)}
						onClear={() => onSearchChange("")}
						leftIcon={<Search size={14} />}
						aria-label="Поиск по услугам или коду"
						className="h-9 max-md:min-h-[44px] max-md:h-11"
					/>
				</div>

				<div className="pricelist-toolbar-actions flex items-center justify-end sm:justify-start gap-1.5 w-full sm:w-auto shrink-0">
					{/* Inline bulk adjustment when rows are checked (0px noise when nothing selected) */}
					{onOpenBulkAdjust && selectedCount > 0 && (
						<DenteButton
							type="button"
							variant="secondary"
							size="sm"
							onClick={onOpenBulkAdjust}
							data-testid="btn-bulk-price-adjust"
							className="shrink-0 whitespace-nowrap max-md:min-h-[44px] max-md:h-11 max-md:px-2.5"
							leftIcon={<Percent size={14} className="text-[var(--primary-text)] shrink-0" />}
						>
							{`Индексация (${selectedCount})`}
						</DenteButton>
					)}
					{/* Secondary tools collapsed cleanly into portal "Ещё" menu (Mandate 8am / 8d) */}
					<div className="relative inline-flex items-center shrink-0" ref={menuRef}>
						<DenteDropdownMenu
							title="Быстрый выбор процедур"
							align="end"
							open={isMenuOpen}
							onOpenChange={(next) => {
								if (next && !isMenuOpen) toggleMenu();
								else if (!next && isMenuOpen) closeMenu();
							}}
							testId="pricelist-quick-codes-menu"
							items={quickChipMenuItems}
							trigger={
								<span
									className="inline-flex items-center"
									onClick={(e) => {
										e.stopPropagation();
									}}
								>
									<DenteButton
										ref={moreTriggerRef}
										type="button"
										variant="secondary"
										size="sm"
										onClick={(e) => {
											e.stopPropagation();
											if (isMenuOpen) closeMenu();
											else setIsMoreOpen((prev) => !prev);
										}}
										className="shrink-0 max-md:min-h-[44px] max-md:h-11 max-md:px-2.5"
										title="Импорт, экспорт, печать, индексация и справочник процедур"
										aria-expanded={isMoreOpen || isMenuOpen}
										aria-haspopup="menu"
										data-testid="pricelist-more-actions-btn"
										leftIcon={<MoreHorizontal size={15} className="shrink-0" />}
									>
										<span className="inline">Ещё</span>
									</DenteButton>
								</span>
							}
						/>

						{isMoreOpen &&
							moreCoords &&
							typeof document !== "undefined" &&
							createPortal(
								<div
									ref={morePopoverRef}
									style={{
										position: "fixed",
										top: moreCoords.top,
										left: moreCoords.left,
										width: moreCoords.width,
										zIndex: 140,
									}}
									className="max-w-[calc(100vw-24px)] p-1.5 rounded-xl bg-[var(--paper)] border border-[var(--line)] shadow-xl flex flex-col gap-1 text-xs"
									role="menu"
									data-testid="pricelist-more-actions-menu"
								>
									<PricesMoreActionsMenu
										isSeedingBaseline={isSeedingBaseline}
										onClose={() => setIsMoreOpen(false)}
										onToggleCodesMenu={toggleMenu}
										onToggleNativeScannerDropzone={onToggleNativeScannerDropzone}
										onExportCsv={onExportCsv}
										onPrint={onPrintPricelist ?? onOpenServicePricelistModal}
										onOpenBulkAdjust={onOpenBulkAdjust}
										selectedCount={selectedCount}
										onSeedCatalog={seedCatalog}
										onOpenAiImportTab={onOpenAiImportTab}
									/>
								</div>,
								document.body,
							)}
					</div>

					<DenteButton
						type="button"
						variant="primary"
						size="sm"
						className="flex-1 sm:flex-initial shrink-0 max-md:min-h-[44px] max-md:h-11 max-md:px-3"
						onClick={onOpenNewServiceModal}
						data-testid="btn-add-service-catalog"
						title="Добавить услугу в прейскурант клиники"
						leftIcon={<Plus size={15} className="shrink-0" />}
					>
						<span className="hidden sm:inline">Добавить услугу</span>
						<span className="sm:hidden">Добавить</span>
					</DenteButton>
				</div>
			</div>

			{/* Single-row horizontal scrollable category strip (zero multi-row wrapping!) */}
			<div className="dente-filter-chips flex flex-nowrap items-center gap-1 overflow-x-auto no-scrollbar pb-1 border-b border-[var(--line)]">
				{CATEGORY_TABS.map((cat) => (
					<DenteButton
						key={cat.id}
						type="button"
						variant={selectedCategoryFilter === cat.id ? "secondary" : "ghost"}
						size="sm"
						onClick={() => onSelectCategoryFilter(cat.id)}
						className={`dente-filter-chip shrink-0 whitespace-nowrap max-md:min-h-[44px] max-md:h-11 max-md:px-2.5 ${
							selectedCategoryFilter === cat.id
								? "active text-[var(--ink)] dark:text-white font-semibold"
								: "text-[var(--ink-2)]"
						}`}
						data-active={selectedCategoryFilter === cat.id ? "true" : undefined}
					>
						{cat.label}
					</DenteButton>
				))}
			</div>
		</div>
	);
}
