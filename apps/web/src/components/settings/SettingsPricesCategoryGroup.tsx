import type React from "react";
import { Edit3, Trash2 } from "lucide-react";
import { kopecksToRubles, rublesToKopecks, type ServiceCatalogItem } from "@dental/shared";
import { money } from "../../AppHelpers";
import { sliceDomList } from "../../utils/domVirtualizationHelper";
import { DenteButton } from "../ui";

export interface SettingsPricesCategoryGroupProps {
	readonly category: string;
	readonly items: readonly ServiceCatalogItem[];
	readonly categoryLimits: Record<string, number>;
	readonly setCategoryLimits: React.Dispatch<
		React.SetStateAction<Record<string, number>>
	>;
	readonly serviceCategoryLabels: Record<string, string>;
	readonly specialtyLabels: Record<string, string>;
	readonly deletingServiceId: string | null;
	readonly taxationSystem?: string | undefined;
	readonly onEditService: (item: ServiceCatalogItem) => void;
	readonly onDeleteService: (id: string) => void;
}

const CATEGORY_FALLBACK_LABELS: Record<string, string> = {
	anesthesia: "Анестезия",
	orthopedics: "Ортопедия",
	prosthetics: "Ортопедия",
	therapy: "Терапия",
	surgery: "Хирургия",
	consultation: "Консультация",
	orthodontics: "Ортодонтия",
	periodontology: "Пародонтология",
	hygiene: "Гигиена",
	imaging: "Снимки / Диагностика",
	diagnostics: "Диагностика",
	pediatric: "Детская стоматология",
	prevention: "Профилактика",
	documents: "Документы",
	materials: "Материалы",
	lab: "Зуботехническая лаборатория",
	other: "Прочее",
	all: "Все категории",
};

const SPECIALTY_FALLBACK_LABELS: Record<string, string> = {
	therapist: "Терапия",
	orthopedist: "Ортопедия",
	surgeon: "Хирургия",
	orthodontist: "Ортодонтия",
	periodontist: "Пародонтология",
	hygienist: "Гигиена",
	pediatric: "Детская",
	implantologist: "Имплантация",
	radiologist: "Рентген",
	universal: "Универсально",
	all: "Все специальности",
};

export const SettingsPricesCategoryGroup: React.FC<
	SettingsPricesCategoryGroupProps
> = ({
	category,
	items,
	categoryLimits,
	setCategoryLimits,
	serviceCategoryLabels,
	specialtyLabels,
	deletingServiceId,
	taxationSystem,
	onEditService,
	onDeleteService,
}) => {
	const currentLimit = categoryLimits[category] ?? 40;
	const listSlice = sliceDomList(items, currentLimit, 0);
	const visibleItems = listSlice.visibleItems;
	const hasMore = listSlice.hasMore;

	const categoryKey = (category || "").toLowerCase();
	const categoryTitle =
		serviceCategoryLabels[category] ||
		serviceCategoryLabels[categoryKey] ||
		CATEGORY_FALLBACK_LABELS[categoryKey] ||
		category;

	return (
		<div className="catalog-group">
			<h4 className="catalog-group-title">
				{categoryTitle}
				<span className="catalog-group-count">{items.length}</span>
			</h4>
			<div className="catalog-items-grid">
				{visibleItems.map((item) => {
					const isArchived = item.active === false || item.isActive === false;
					const resolvedKopecks =
						"basePriceKopecks" in item && typeof item.basePriceKopecks === "number" && Number.isFinite(item.basePriceKopecks)
							? item.basePriceKopecks
							: typeof item.priceKopecks === "number" && Number.isFinite(item.priceKopecks) && item.priceKopecks > 0
								? item.priceKopecks
								: rublesToKopecks(item.basePriceRub ?? item.priceRub ?? 0);
					return (
					<div
						className="catalog-item-card flex flex-col justify-between gap-1.5 sm:gap-2.5"
						key={item.id}
						style={{
							contentVisibility: "auto",
							containIntrinsicSize: "1px 110px",
							contain: "content",
						}}
					>
						{/* Top: Code on Left, Price on Right */}
						<div className="flex items-center justify-between gap-2">
							<div className="catalog-item-code">
								{item.code || "Без кода"}
							</div>
							<div className="text-right flex items-baseline gap-1.5 shrink-0">
								{resolvedKopecks > 0 ? (
									<span className="font-bold font-mono text-[var(--ink)] text-sm tabular-nums">
										{money(kopecksToRubles(resolvedKopecks))}
									</span>
								) : (
									<span className="font-medium text-[var(--ink-muted)] text-xs">
										По договорённости
									</span>
								)}
								{item.durationMinutes ? (
									<span className="text-xs font-medium text-[var(--muted)]">
										{item.durationMinutes} мин.
									</span>
								) : null}
							</div>
						</div>

						{/* Middle: Title & Badges */}
						<div className="space-y-1.5 flex-1 min-w-0">
							<div className="catalog-item-title leading-snug">{item.title}</div>
							<div className="catalog-item-badges">
								<span>
									{specialtyLabels[item.specialty] ||
										(item.specialty
											? specialtyLabels[item.specialty.toLowerCase()] ||
												SPECIALTY_FALLBACK_LABELS[item.specialty.toLowerCase()] ||
												item.specialty
											: "")}
								</span>
								{item.taxDeductible && (
									<span className="badge-tax">Вычет</span>
								)}
								{item.vatRate === "vat_20" ? (
									<span className="px-2 py-0.5 rounded text-xs font-semibold !bg-[var(--warn-bg)] !text-[var(--warn-fg)] border !border-[var(--warn-border)]">
										НДС 20%
									</span>
								) : (
									<span className="px-2 py-0.5 rounded text-xs font-medium !bg-[var(--ok-bg)] !text-[var(--ok-fg)] border !border-[var(--ok-border)]">
										{taxationSystem === "osn" &&
										"isMedicalArt149" in item &&
										item.isMedicalArt149 === true
											? "Без НДС (ст. 149)"
											: "Без НДС"}
									</span>
								)}
								{isArchived && (
									<span className="badge-inactive">Архив</span>
								)}
							</div>
						</div>

						{/* Bottom: Actions */}
						<div className="pt-2 border-t border-[var(--line)] flex items-center justify-end gap-1">
							<div className="flex items-center gap-1 shrink-0">
								<DenteButton
									type="button"
									variant="ghost"
									size="sm"
									onClick={() => onEditService(item)}
									aria-label={`Редактировать услугу ${item.title}`}
									leftIcon={<Edit3 size={15} className="shrink-0 text-current" />}
								/>
								<DenteButton
									type="button"
									variant="destructive-ghost"
									size="sm"
									className={deletingServiceId === item.id ? "opacity-60" : ""}
									aria-busy={deletingServiceId === item.id}
									onClick={() => onDeleteService(item.id)}
									aria-label={`Удалить услугу ${item.title}`}
									leftIcon={<Trash2 size={15} className="shrink-0 text-current" />}
								/>
							</div>
						</div>
					</div>
				);
				})}
			</div>
			{hasMore && (
				<div className="flex items-center justify-between p-2.5 my-2 rounded-xl bg-[var(--paper-soft)] border border-[var(--line)] text-xs text-[var(--muted)]">
					<span>
						Показано {visibleItems.length} из {items.length} услуг
					</span>
					<div className="flex items-center gap-2">
						<DenteButton
							type="button"
							variant="secondary"
							size="sm"
							onClick={() =>
								setCategoryLimits((prev) => ({
									...prev,
									[category]: (prev[category] ?? 40) + 40,
								}))
							}
						>
							Загрузить ещё 40
						</DenteButton>
						<DenteButton
							type="button"
							variant="secondary"
							size="sm"
							className="text-[var(--teal-text)]"
							onClick={() =>
								setCategoryLimits((prev) => ({
									...prev,
									[category]: items.length,
								}))
							}
						>
							Все ({items.length})
						</DenteButton>
					</div>
				</div>
			)}
		</div>
	);
};
