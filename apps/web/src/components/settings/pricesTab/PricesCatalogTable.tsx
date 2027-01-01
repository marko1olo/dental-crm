import { FolderTree, Loader2, Plus, Sparkles, UploadCloud } from "lucide-react";
import type React from "react";
import { countLabel, pluralizeRu } from "../../../lib/russianPlural";
import { BASELINE_PRICELIST_SERVICES } from "../../catalog/pricelist/servicePricelistPresets";
import { DenteButton } from "../../ui";
import { SettingsPricesCategoryGroup } from "../SettingsPricesCategoryGroup";
import type { PricesCatalogTableProps } from "./types";

const BASELINE_SERVICE_COUNT = BASELINE_PRICELIST_SERVICES.length;
const BASELINE_SERVICE_COUNT_GENITIVE_LABEL = countLabel(
	BASELINE_SERVICE_COUNT,
	"услуги",
	"услуг",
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
					<div className="empty-catalog-state w-full max-w-full sm:max-w-lg min-w-0 box-border p-4 sm:p-6 mx-auto my-4 sm:my-6 bg-[var(--paper)] border border-[var(--line)] rounded-2xl shadow-sm text-center flex flex-col items-center gap-3">
						<div className="w-12 h-12 rounded-full bg-[var(--primary-soft)] text-[var(--primary-text)] flex items-center justify-center shrink-0">
							<Sparkles size={24} />
						</div>
						<div className="flex flex-col gap-1 w-full min-w-0">
							<h4 className="text-base font-bold text-[var(--ink)] m-0 break-words">
								Прейскурант пока пуст
							</h4>
							<p className="text-xs text-[var(--muted)] leading-relaxed w-full max-w-sm mx-auto m-0 break-words">
								{`Загрузите готовый список из ${BASELINE_SERVICE_COUNT_GENITIVE_LABEL} с ценами, добавьте услуги вручную или загрузите таблицу.`}
							</p>
						</div>
						<div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 mt-2 w-full min-w-0 justify-center">
							<DenteButton
								type="button"
								variant="primary"
								multiline={true}
								data-testid="pricelist-seed-standard-catalog-btn"
								data-testid-alias="pricelist-seed-baseline-804n-btn"
								title={`Заполнить рекомендованный прейскурант (${BASELINE_SERVICE_TITLE_LABEL})`}
								onClick={() => {
									if (!isSeedingBaseline) onSeedBaseline?.();
								}}
								className={`w-full sm:w-auto max-w-full min-w-0 max-md:min-h-[44px] [&>span:last-child]:text-center ${
									isSeedingBaseline ? "pointer-events-none opacity-70" : "opacity-100"
								}`}
								leftIcon={isSeedingBaseline ? <Loader2 size={15} className="shrink-0 animate-spin" /> : <Sparkles size={15} className="shrink-0" />}
							>
								<span>
									{isSeedingBaseline
										? "Наполняем прейскурант"
										: `Загрузить ${BASELINE_SERVICE_TITLE_LABEL}`}
								</span>
							</DenteButton>
						</div>
						<div className="flex flex-col sm:flex-row sm:flex-wrap items-stretch sm:items-center justify-center gap-2 mt-1 w-full sm:w-auto min-w-0">
							<DenteButton
								type="button"
								variant="secondary"
								size="sm"
								multiline={true}
								onClick={onAddNewService}
								data-testid="btn-add-service-catalog"
								className="w-full sm:w-auto max-w-full min-w-0 max-md:min-h-[44px] [&>span:last-child]:text-center"
								leftIcon={<Plus size={14} className="text-[var(--primary-text)] shrink-0" />}
							>
								Добавить услугу
							</DenteButton>
							<DenteButton
								type="button"
								variant="secondary"
								size="sm"
								multiline={true}
								onClick={onOpenScannerDropzone}
								data-testid="btn-empty-pricelist-import"
								className="w-full sm:w-auto max-w-full min-w-0 max-md:min-h-[44px] [&>span:last-child]:text-center"
								leftIcon={<UploadCloud size={14} className="text-[var(--primary-text)] shrink-0" />}
							>
								Загрузить из файла
							</DenteButton>
						</div>
						{onOpenAiImportTab && (
							<DenteButton
								type="button"
								variant="ghost"
								size="sm"
								multiline={true}
								onClick={onOpenAiImportTab}
								data-testid="btn-empty-pricelist-ai-import"
								className="w-full sm:w-auto max-w-full min-w-0 max-md:min-h-[44px] !text-[var(--primary-text)] hover:!text-[var(--primary-text)] [&>span:last-child]:text-center"
							>
								Загрузить из текста или фото
							</DenteButton>
						)}
					</div>
				))}
		</div>
	);
}
