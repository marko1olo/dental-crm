/**
 * apps/web/src/components/catalog/PricelistStudioModal.tsx
 *
 * Каноническая студия каталога услуг и прейскуранта DENTE CRM (SSOT).
 * Мандаты: 8b/8zi (Sweet Spot ~250 строк), 8e (автономия врача, 0 disabled кнопок),
 * 8x (живой русский язык без канцелярита и приказов 804н), 8am (ровно 1 Primary CTA), Apple HIG.
 */

import React, { useState } from "react";
import { createPortal } from "react-dom";
import {
	Package,
	Plus,
	Search,
	Sparkles,
	X,
} from "lucide-react";
import "./pricelistStudio.css";
import {
	CANONICAL_CLINICAL_BUNDLES,
	CANONICAL_CLINICAL_CATEGORIES,
	type PricelistClinicalBundle,
	formatKopecksToRubles,
	kopecksToRublesExact,
} from "./pricelistCatalogData";
import { PriceItemEditModal } from "../settings/pricesTab/PriceItemEditModal";
import { isDemoShowcaseMode } from "../../utils/demoModeEngine";
import { DenteButton, DenteInput, DenteMoney, DenteSelect } from "../ui";
import { NetworkPricelistOverridesPanel } from "../../features/network-hq/NetworkPricelistOverridesPanel";
import { useActiveBranchContext } from "../../features/network-hq/useNetworkHqApi";
import { useRootInertLock } from "../../hooks/useRootInertLock";
import { BulkPriceAdjusterSheet } from "./pricelist/BulkPriceAdjusterSheet";
import { PricelistStudioHeader } from "./pricelist/PricelistStudioHeader";
import { PricelistStudioTableView } from "./pricelist/PricelistStudioTableView";
import {
	usePricelistStudioState,
	type PricelistInputItem,
	type UsePricelistStudioStateOptions,
} from "./pricelist/usePricelistStudioState";

export type { PricelistInputItem };

export function resolveQuickBundlePriceKopecks(
	bundle: PricelistClinicalBundle,
	isDemo: boolean,
): number | null {
	return isDemo ? bundle.priceKopecks : null;
}

export interface PricelistStudioModalProps extends UsePricelistStudioStateOptions {
	readonly onClose: () => void;
	readonly adminSecret?: string | undefined;
}

export type ServicePriceListStudioModalProps = PricelistStudioModalProps;
export type ServicePricelistManagerModalProps = PricelistStudioModalProps;

export const PricelistStudioModal: React.FC<PricelistStudioModalProps> = ({
	isOpen,
	onClose,
	organizationId,
	initialItems,
	onSaveCatalog,
	onApplyBundleToVisit,
	onAddServiceToInvoice,
	clinicName = isDemoShowcaseMode() ? "Стоматологическая клиника «DENTE»" : "",
	clinicAddress,
	clinicPhone,
	clinicLicense,
	chiefDoctorName,
}) => {
	const {
		items,
		selectedCategory,
		setSelectedCategory,
		searchQuery,
		setSearchQuery,
		toastText,
		editingPriceId,
		setEditingPriceId,
		inlinePriceInput,
		setInlinePriceInput,
		isDrawerOpen,
		setIsDrawerOpen,
		editingItem,
		formCode,
		setFormCode,
		formTitle,
		setFormTitle,
		formCategory,
		setFormCategory,
		formPriceRub,
		setFormPriceRub,
		formCostRub,
		setFormCostRub,
		formDuration,
		setFormDuration,
		fileInputRef,
		filteredItems,
		stats,
		handleOpenCreate,
		handleOpenEdit,
		handleSaveForm,
		handleInlinePriceSave,
		handleToggleActive,
		handleApplyQuickBundle,
		handleLoadPresetCatalog,
		handleExportCsv,
		handleImportFileChange,
		handlePrintA4,
		applyBulkAdjustedMap,
	} = usePricelistStudioState({
		isOpen,
		organizationId,
		initialItems,
		onSaveCatalog,
		onApplyBundleToVisit,
		onAddServiceToInvoice,
		clinicName,
		clinicAddress,
		clinicPhone,
		clinicLicense,
		chiefDoctorName,
	});

	const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
	const [isBulkAdjustOpen, setIsBulkAdjustOpen] = useState(false);
	const { isSoloDoctor, isMultiBranch, branches, activeClinicId } = useActiveBranchContext();
	const [overrideBranchId, setOverrideBranchId] = useState<string>("");

	const branchModeOptions = React.useMemo(
		() => [
			{ value: "", label: "Общий прайс сети" },
			...branches.map((b) => ({
				value: b.id,
				label: `Филиал: ${b.name}`,
			})),
		],
		[branches],
	);

	const effectiveOverrideBranch =
		!isSoloDoctor && isMultiBranch
			? branches.find((b) => b.id === (overrideBranchId || activeClinicId || "")) ?? null
			: null;

	useRootInertLock(isOpen);

	if (!isOpen) return null;

	const handleToggleSelectItem = (id: string) => {
		setSelectedIds((prev) => {
			const next = new Set(prev);
			if (next.has(id)) next.delete(id);
			else next.add(id);
			return next;
		});
	};

	const handleToggleSelectAll = (selectAll: boolean) => {
		setSelectedIds((prev) => {
			const next = new Set(prev);
			for (const it of filteredItems) {
				if (selectAll) next.add(it.id);
				else next.delete(it.id);
			}
			return next;
		});
	};

	const modalContent = (
		<div
			className="pricelist-studio-overlay"
			role="dialog"
			aria-modal="true"
			data-testid="service-pricelist-studio-modal"
		>
			<div className="pricelist-studio-modal">
				<div className="pricelist-drag-handle sm:hidden" />
				<PricelistStudioHeader
					clinicName={clinicName}
					activeItems={stats.activeItems}
					avgMarginPercent={stats.avgMarginPercent}
					hasAvgMargin={stats.hasAvgMargin}
					fileInputRef={fileInputRef}
					onImportFileChange={handleImportFileChange}
					onPrintA4={handlePrintA4}
					onExportCsv={handleExportCsv}
					onOpenBulkAdjust={() => setIsBulkAdjustOpen(true)}
					selectedCount={selectedIds.size}
					onOpenCreate={handleOpenCreate}
					onClose={onClose}
				/>

				{/* Лента готовых клинических комплексов (Мандаты 8e, 8n, 8zg) */}
				<div className="pricelist-quick-bundles-strip">
					<div className="pricelist-quick-bundles-title hidden md:flex">
						<Sparkles size={14} className="text-current" />
						<span>Готовые комплексы:</span>
					</div>
					<div className="pricelist-quick-bundles-scroll hidden md:flex">
						{CANONICAL_CLINICAL_BUNDLES.map((bundle: PricelistClinicalBundle) => {
							const displayPriceKop = resolveQuickBundlePriceKopecks(bundle, isDemoShowcaseMode());
							return (
								<DenteButton
									key={bundle.id}
									variant="secondary"
									size="sm"
									className="rounded-full"
									onClick={() => handleApplyQuickBundle(bundle)}
									title={`${bundle.description} · Нажмите для добавления`}
									leftIcon={<Package className="w-3.5 h-3.5" />}
								>
									<span className="inline-flex items-center gap-1.5">
										<span className="font-medium">{bundle.shortTitle}</span>
										{displayPriceKop !== null ? (
											<span className="text-[var(--primary-text)] font-semibold">
												<DenteMoney kopecks={displayPriceKop} size="xs" />
											</span>
										) : null}
									</span>
								</DenteButton>
							);
						})}
					</div>
					<div className="w-full min-w-0 md:hidden">
						<DenteSelect
							ariaLabel="Готовые клинические комплексы"
							testId="pricelist-mobile-bundle-select"
							className="[&>button]:min-h-[44px] [&>button]:h-11"
							placeholder={`Готовые комплексы (${CANONICAL_CLINICAL_BUNDLES.length})`}
							value=""
							onChange={(bundleId) => {
								const matched = CANONICAL_CLINICAL_BUNDLES.find((b) => b.id === bundleId);
								if (matched) handleApplyQuickBundle(matched);
							}}
							options={CANONICAL_CLINICAL_BUNDLES.map((bundle) => {
								const displayPriceKop = resolveQuickBundlePriceKopecks(bundle, isDemoShowcaseMode());
								return {
									value: bundle.id,
									label:
										displayPriceKop !== null
											? `${bundle.shortTitle} · ${formatKopecksToRubles(displayPriceKop)}`
											: bundle.shortTitle,
								};
							})}
						/>
					</div>
				</div>

				{/* Тулбар поиска */}
				<div className="pricelist-studio-toolbar">
					<div className="pricelist-search-wrapper">
						<Search size={16} className="pricelist-search-icon" />
						<DenteInput
							type="text"
							containerClassName="min-w-0"
							className="pricelist-search-input"
							placeholder="Поиск по названию, коду или процедуре..."
							value={searchQuery}
							onChange={(e) => setSearchQuery(e.target.value)}
						/>
						{searchQuery && (
							<DenteButton
								variant="ghost"
								size="sm"
								className="pricelist-search-clear"
								onClick={() => setSearchQuery("")}
								aria-label="Очистить поиск"
								leftIcon={<X className="w-3.5 h-3.5" />}
							/>
						)}
					</div>
					<div className="pricelist-toolbar-stats text-xs text-[var(--muted)]">
						Найдено: <strong>{filteredItems.length}</strong> из {items.length}
					</div>
					{!isSoloDoctor && isMultiBranch && (
						<div className="w-56 shrink-0">
							<DenteSelect
								ariaLabel="Режим прайса филиала"
								options={branchModeOptions}
								value={effectiveOverrideBranch?.id ?? ""}
								onChange={setOverrideBranchId}
								testId="pricelist-branch-override-select"
							/>
						</div>
					)}
				</div>

				{/* Мобильный селектор категорий без обрезки слов */}
				<div className="pricelist-mobile-chips-bar">
					<div className="w-full min-w-0">
						<DenteSelect
							ariaLabel="Категория услуг"
							testId="pricelist-mobile-category-select"
							className="[&>button]:min-h-[44px] [&>button]:h-11"
							value={selectedCategory}
							onChange={(val) => {
								if (val === "all") {
									setSelectedCategory("all");
									return;
								}
								const matched = CANONICAL_CLINICAL_CATEGORIES.find((cat) => cat.key === val);
								if (matched) setSelectedCategory(matched.key);
							}}
							options={[
								{ value: "all", label: `Все категории (${items.length})` },
								...CANONICAL_CLINICAL_CATEGORIES.map((cat) => ({
									value: cat.key,
									label: `${cat.title} (${items.filter((i) => i.category === cat.key).length})`,
								})),
							]}
						/>
					</div>
				</div>

				{/* Рабочая область: Сайдбар + Таблица */}
				<div className="pricelist-studio-body">
					<aside className="pricelist-categories-sidebar">
						<DenteButton
							variant={selectedCategory === "all" ? "secondary" : "ghost"}
							size="sm"
							fullWidth
							className={`justify-between ${selectedCategory === "all" ? "pricelist-category-active" : ""}`}
							onClick={() => setSelectedCategory("all")}
						>
							<span className="flex items-center justify-between w-full gap-2">
								<span>Все категории</span>
								<span className="pricelist-category-count">{items.length}</span>
							</span>
						</DenteButton>
						{CANONICAL_CLINICAL_CATEGORIES.map((cat) => (
							<DenteButton
								key={cat.key}
								variant={selectedCategory === cat.key ? "secondary" : "ghost"}
								size="sm"
								fullWidth
								className={`justify-between ${selectedCategory === cat.key ? "pricelist-category-active" : ""}`}
								onClick={() => setSelectedCategory(cat.key)}
							>
								<span className="flex items-center justify-between w-full gap-2">
									<span className="truncate">{cat.title}</span>
									<span className="pricelist-category-count">
										{items.filter((i) => i.category === cat.key).length}
									</span>
								</span>
							</DenteButton>
						))}
					</aside>

					<main className="pricelist-items-container">
						{effectiveOverrideBranch ? (
							<NetworkPricelistOverridesPanel
								clinicId={effectiveOverrideBranch.id}
								branchName={effectiveOverrideBranch.name}
								searchQuery={searchQuery}
								categoryFilter={selectedCategory}
							/>
						) : (
							<PricelistStudioTableView
								items={filteredItems}
								searchQuery={searchQuery}
								editingPriceId={editingPriceId}
								inlinePriceInput={inlinePriceInput}
								onStartEditPrice={(item) => {
									setEditingPriceId(item.id);
									setInlinePriceInput(kopecksToRublesExact(item.priceKopecks));
								}}
								onInlinePriceInputChange={setInlinePriceInput}
								onInlinePriceSave={handleInlinePriceSave}
								onCancelEditPrice={() => setEditingPriceId(null)}
								onOpenEdit={handleOpenEdit}
								onToggleActive={handleToggleActive}
								selectedIds={selectedIds}
								onToggleSelectItem={handleToggleSelectItem}
								onToggleSelectAll={handleToggleSelectAll}
								totalCatalogCount={items.length}
								onLoadPresetCatalog={handleLoadPresetCatalog}
							/>
						)}
					</main>
					<div
						aria-hidden="true"
						data-testid="pricelist-mobile-bottom-fade"
						className="pointer-events-none md:hidden absolute inset-x-0 bottom-0 h-10 z-20"
						style={{
							background:
								"linear-gradient(to top, var(--paper) 0%, color-mix(in srgb, var(--paper) 75%, transparent) 55%, transparent 100%)",
						}}
					/>
				</div>

				{/* Плавающая нижняя панель на мобильном (Thumb Zone, Мандат Apple HIG) */}
				<div className="pricelist-floating-bottom-bar md:hidden">
					<DenteButton
						variant="primary"
						size="lg"
						fullWidth
						clinicalAutonomy
						data-testid="studio-mobile-create-service-btn"
						onClick={handleOpenCreate}
						leftIcon={<Plus className="w-4 h-4" />}
					>
						Добавить услугу
					</DenteButton>
				</div>

				{toastText && (
					<div
						style={{
							position: "absolute",
							bottom: "1rem",
							left: "50%",
							transform: "translateX(-50%)",
							background: "var(--ink)",
							color: "var(--paper)",
							padding: "0.5rem 1rem",
							borderRadius: "9999px",
							fontSize: "0.8125rem",
							fontWeight: 500,
							boxShadow: "0 10px 15px -3px rgba(0, 0, 0, 0.3)",
							zIndex: 100,
						}}
					>
						{toastText}
					</div>
				)}
			</div>

			<PriceItemEditModal
				isOpen={isDrawerOpen}
				editingItem={editingItem}
				formCode={formCode}
				formTitle={formTitle}
				formCategory={formCategory}
				formPriceRub={formPriceRub}
				formCostRub={formCostRub}
				formDuration={formDuration}
				onCodeChange={setFormCode}
				onTitleChange={setFormTitle}
				onCategoryChange={setFormCategory}
				onPriceChange={setFormPriceRub}
				onCostChange={setFormCostRub}
				onDurationChange={setFormDuration}
				onClose={() => setIsDrawerOpen(false)}
				onSubmit={handleSaveForm}
			/>

			<BulkPriceAdjusterSheet
				open={isBulkAdjustOpen}
				onClose={() => setIsBulkAdjustOpen(false)}
				allItems={items}
				visibleCategoryItems={filteredItems}
				selectedIds={Array.from(selectedIds)}
				activeCategory={selectedCategory}
				onApplied={(updatedMap) => {
					applyBulkAdjustedMap(updatedMap);
					setSelectedIds(new Set());
				}}
			/>
		</div>
	);

	return typeof document !== "undefined" ? createPortal(modalContent, document.body) : modalContent;
};

export const ServicePriceListStudioModal = PricelistStudioModal;
export const ServicePricelistManagerModal = PricelistStudioModal;

export default PricelistStudioModal;
