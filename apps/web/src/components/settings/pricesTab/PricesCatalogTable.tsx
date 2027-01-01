import { FolderTree, Loader2, Plus, Sparkles, UploadCloud } from "lucide-react";
import type React from "react";
import { countLabel, pluralizeRu } from "../../../lib/russianPlural";
import { BASELINE_PRICELIST_SERVICES } from "../../catalog/pricelist/servicePricelistPresets";
import { DenteButton } from "../../ui";
import { SettingsPricesCategoryGroup } from "../SettingsPricesCategoryGroup";
import type { PricesCatalogTableProps } from "./types";

const BASELINE_SERVICE_COUNT = BASELINE_PRICELIST_SERVICES.length;
const BASELINE_SERVICE_COUNT_LABEL = countLabel(
	BASELINE_SERVICE_COUNT,
	"услуга",
	"услуги",
	"услуг",
);
const BASELINE_SERVICE_TITLE_LABEL = `${BASELINE_SERVICE_COUNT} ${pluralizeRu(
	BASELINE_SERVICE_COUNT,
	"базовая услуга",
	"базовые услуги",
	"базовых услуг",
)}`;

export function PricesCatalogTable({
	groupedCatalog,
	categoryLimits,
	setCategoryLimits,
	serviceCategoryLabels,
	specialtyLabels,
	deletingServiceId,
	onEditService,
	onDeleteService,
	searchQuery,
	selectedCategoryFilter,
	onResetFilters,
	isSeedingBaseline,
	onSeedBaseline,
	onAddNewService,
	onOpenScannerDropzone,
	onOpenAiImportTab,
}: PricesCatalogTableProps) {
	const hasGroups = Object.keys(groupedCatalog).length > 0;

	return (
		<div className="catalog-groups">
			{hasGroups &&
				Object.entries(groupedCatalog).map(([category, items]) => (
					<SettingsPricesCategoryGroup
						key={category}
						category={category}
						items={items}
						categoryLimits={categoryLimits}
						setCategoryLimits={setCategoryLimits}
						serviceCategoryLabels={serviceCategoryLabels || {}}
						specialtyLabels={specialtyLabels || {}}
						deletingServiceId={deletingServiceId}
						onEditService={onEditService}
						onDeleteService={onDeleteService}
					/>
				))}

			{!hasGroups &&
				(searchQuery.trim() || selectedCategoryFilter !== "all" ? (
					<div className="empty-catalog-state">
						<FolderTree size={48} color="var(--line-strong)" />
						<p>По фильтрам ничего не найдено</p>
						<small style={{ color: "var(--muted)", marginTop: "4px" }}>
							Проверьте критерии поиска или очистите фильтры.
						</small>
						<DenteButton
							type="button"
							variant="secondary"
							size="sm"
							onClick={onResetFilters}
							className="mt-2"
						>
							Сбросить фильтры
						</DenteButton>
					</div>
				) : (
					<div className="empty-catalog-state p-6 max-w-lg mx-auto my-6 bg-[var(--paper)] border border-[var(--line)] rounded-2xl shadow-sm text-center flex flex-col items-center gap-3">
						<div className="w-12 h-12 rounded-full bg-[var(--primary-soft)] text-[var(--primary-text)] flex items-center justify-center shrink-0">
							<Sparkles size={24} />
						</div>
						<div className="flex flex-col gap-1">
							<h4 className="text-base font-bold text-[var(--ink)] m-0">
								Прейскурант пока пуст
							</h4>
							<p className="text-xs text-[var(--muted)] leading-relaxed max-w-sm m-0">
								{`Загрузите базовый набор (${BASELINE_SERVICE_COUNT_LABEL}) с рекомендованными ценами, добавьте позиции вручную или импортируйте файл.`}
							</p>
						</div>
						<div className="flex flex-col sm:flex-row items-center gap-2 mt-2 w-full justify-center">
							<DenteButton
								type="button"
								variant="primary"
								data-testid="pricelist-seed-standard-catalog-btn"
								data-testid-alias="pricelist-seed-baseline-804n-btn"
								title={`Заполнить рекомендованный прейскурант (${BASELINE_SERVICE_TITLE_LABEL})`}
								onClick={() => {
									if (!isSeedingBaseline) onSeedBaseline?.();
								}}
								className={`w-full sm:w-auto ${
									isSeedingBaseline ? "pointer-events-none opacity-70" : ""
								}`}
								leftIcon={isSeedingBaseline ? <Loader2 size={15} className="shrink-0 animate-spin" /> : <Sparkles size={15} className="shrink-0" />}
							>
								<span>
									{isSeedingBaseline
										? "Наполняем прейскурант"
										: `Заполнить базовый прейскурант (${BASELINE_SERVICE_COUNT_LABEL})`}
								</span>
							</DenteButton>
						</div>
						<div className="flex flex-wrap items-center justify-center gap-2 mt-2">
							<DenteButton
								type="button"
								variant="secondary"
								size="sm"
								onClick={onAddNewService}
								data-testid="btn-add-service-catalog"
								leftIcon={<Plus size={14} className="text-[var(--primary-text)] shrink-0" />}
							>
								Добавить услугу
							</DenteButton>
							<DenteButton
								type="button"
								variant="secondary"
								size="sm"
								onClick={onOpenScannerDropzone}
								data-testid="btn-empty-pricelist-import"
								leftIcon={<UploadCloud size={14} className="text-[var(--primary-text)] shrink-0" />}
							>
								Импортировать файл
							</DenteButton>
						</div>
						{onOpenAiImportTab && (
							<DenteButton
								type="button"
								variant="ghost"
								size="sm"
								onClick={onOpenAiImportTab}
								data-testid="btn-empty-pricelist-ai-import"
								className="text-[var(--primary-text)]"
							>
								Загрузить из текста или фото
							</DenteButton>
						)}
					</div>
				))}
		</div>
	);
}
