import React, { useState } from "react";
import { Filter, Plus, Search, Sparkles } from "lucide-react";
import { DenteButton, DenteInput, DenteSelect } from "../../../ui";
import type { ArchiveBindingFilter, ArchiveModalityFilter } from "./RadiologyArchiveTypes";

export interface RadiologyArchiveFiltersProps {
	readonly searchQuery: string;
	readonly setSearchQuery: (q: string) => void;
	readonly modalityFilter: ArchiveModalityFilter;
	readonly setModalityFilter: (m: ArchiveModalityFilter) => void;
	readonly bindingFilter: ArchiveBindingFilter;
	readonly setBindingFilter: (b: ArchiveBindingFilter) => void;
	readonly onUploadNew?: (() => void) | undefined;
	readonly onOpenTactileMatrix?: (() => void) | undefined;
	readonly onAutoBindScans?: (() => void) | undefined;
	readonly isAutoBinding?: boolean | undefined;
	readonly datePresetFilter?: string | undefined;
	readonly setDatePresetFilter?: ((p: string) => void) | undefined;
	readonly toothFilter?: string | undefined;
	readonly setToothFilter?: ((t: string) => void) | undefined;
}

export const RadiologyArchiveFilters: React.FC<RadiologyArchiveFiltersProps> = ({
	searchQuery, setSearchQuery, modalityFilter, setModalityFilter,
	bindingFilter, setBindingFilter, onUploadNew, onOpenTactileMatrix,
	onAutoBindScans, isAutoBinding = false,
	datePresetFilter = "all", setDatePresetFilter, toothFilter = "all", setToothFilter,
}) => {
	const [showMobileFilters, setShowMobileFilters] = useState(false);

	const modalities: Array<{ key: ArchiveModalityFilter; label: string; testId: string }> = [
		{ key: "all", label: "Все", testId: "filter-modality-all" },
		{ key: "cbct", label: "3D-томография", testId: "filter-modality-cbct" },
		{ key: "opg", label: "Панорама", testId: "filter-modality-opg" },
		{ key: "periapical", label: "Прицельные (РВГ)", testId: "filter-modality-rvg" },
		{ key: "photo", label: "Фото", testId: "filter-modality-photo" },
	];

	return (
		<div className="flex flex-col gap-2 p-2.5 sm:p-3 bg-[var(--paper-strong)] border-b border-[var(--line)] shrink-0">
			<div className="flex items-center gap-2 flex-wrap justify-between">
				<div className="flex flex-wrap sm:flex-nowrap items-center gap-2 w-full sm:flex-1 sm:min-w-[200px] sm:max-w-sm">
					<DenteInput
						type="text"
						value={searchQuery}
						onChange={(e) => setSearchQuery(e.target.value)}
						onClear={() => setSearchQuery("")}
						leftIcon={<Search className="w-4 h-4" />}
						placeholder="Поиск по ФИО или карте"
						containerClassName="w-full sm:flex-1 sm:min-w-0"
						data-testid="archive-search-input"
					/>
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						onClick={() => setShowMobileFilters((prev) => !prev)}
						aria-expanded={showMobileFilters}
						className={`sm:hidden flex-1 px-2.5 whitespace-nowrap max-sm:min-h-[44px] ${showMobileFilters ? "border-[var(--primary)] text-[var(--primary-text)]" : ""}`}
						data-testid="btn-archive-toggle-mobile-filters"
						leftIcon={<Filter className="w-3.5 h-3.5 shrink-0" />}
					>
						<span>Фильтры</span>
					</DenteButton>
					{onUploadNew && (
						<DenteButton
							type="button"
							variant="secondary"
							size="sm"
							onClick={onUploadNew}
							className="sm:hidden flex-1 px-2.5 whitespace-nowrap max-sm:min-h-[44px]"
							leftIcon={<Plus className="w-3.5 h-3.5 shrink-0" />}
						>
							<span>Загрузить</span>
						</DenteButton>
					)}
				</div>

				<div className={showMobileFilters ? "contents" : "hidden sm:contents"}>
					<DenteButton
						type="button" variant="secondary" size="sm" data-testid="btn-open-tactile-matrix" onClick={onOpenTactileMatrix}
						className="h-7 px-2.5 whitespace-nowrap"
						title="Подбор снимков по зубам"
						leftIcon={<Search className="w-3.5 h-3.5 shrink-0" />}
					>
						<span>Поиск по зубам</span>
					</DenteButton>

					<div className="flex items-center flex-wrap sm:flex-nowrap gap-0.5 sm:gap-1 bg-[var(--paper-soft)] border border-[var(--line)] rounded-xl p-1 max-w-full" data-testid="archive-date-presets-bar">
						{["all", "today", "yesterday", "3days", "last_week", "last_month"].map((p) => (
							<DenteButton
								key={p} type="button" variant={datePresetFilter === p ? "secondary" : "ghost"} size="sm"
								onClick={() => setDatePresetFilter?.(p)}
								data-testid={p === "today" ? "archive-date-today" : p === "yesterday" ? "archive-date-yesterday" : p === "3days" ? "archive-date-3days" : p === "last_week" ? "archive-date-week" : p === "last_month" ? "archive-date-month" : undefined}
								className={`h-7 px-2 text-xs font-semibold ${datePresetFilter === p ? "bg-[var(--paper)] text-[var(--ink)] border-[var(--line)] shadow-xs" : ""}`}
							>
								{p === "all" ? "Все" : p === "today" ? "Сегодня" : p === "yesterday" ? "Вчера" : p === "3days" ? "3 дня" : p === "last_week" ? "Неделя" : "Месяц"}
							</DenteButton>
						))}
					</div>

					<div className="min-w-[130px]">
						<DenteSelect
							value={toothFilter}
							onChange={(val) => setToothFilter?.(val)}
							options={[
								{ value: "all", label: "Все зубы" },
								...["18","17","16","15","14","13","12","11","21","22","23","24","25","26","27","28","48","47","46","45","44","43","42","41","31","32","33","34","35","36","37","38"].map((t) => ({
									value: t,
									label: `#${t}`,
								})),
							]}
							testId="archive-tooth-filter"
							ariaLabel="Фильтр по зубу"
						/>
					</div>

					<div className="flex items-center justify-between gap-2 flex-wrap w-full">
						<div className="flex items-center gap-1.5 flex-wrap">
							{modalities.map((m) => (
								<DenteButton
									key={m.key} type="button" variant="secondary" size="sm"
									data-testid={m.testId} onClick={() => setModalityFilter(m.key)}
									className={`h-7 px-2.5 whitespace-nowrap ${modalityFilter === m.key ? "border-[var(--primary)] bg-[var(--primary-soft)] text-[var(--primary-text)] font-semibold" : ""}`}
								>
									{m.label}
								</DenteButton>
							))}
							<DenteButton
								type="button" variant="secondary" size="sm"
								data-testid="filter-binding-pending"
								aria-pressed={bindingFilter === "pending_review"}
								onClick={() => setBindingFilter(bindingFilter === "pending_review" ? "all" : "pending_review")}
								className={`md:h-7 max-md:min-h-[44px] px-2.5 whitespace-nowrap ${bindingFilter === "pending_review" ? "bg-[var(--warn-bg)]! text-[var(--warn-fg)]! border-[var(--warn-fg)]/70! hover:bg-[var(--warn-bg)]! font-semibold" : ""}`}
							>
								Ожидают контроля
							</DenteButton>
						</div>
						<div className="flex items-center gap-1.5 shrink-0 sm:pl-2 sm:border-l sm:border-[var(--line)] sm:ml-auto">
							{onAutoBindScans && (
								<DenteButton
									type="button" variant="secondary" size="sm" data-testid="btn-auto-bind-scan"
									onClick={onAutoBindScans}
									disabled={isAutoBinding}
									className="h-7 px-2.5 whitespace-nowrap"
									title="Сопоставить неразобранные снимки по ФИО и дате рождения"
									leftIcon={<Sparkles className="w-3 h-3 shrink-0" />}
								>
									<span>{isAutoBinding ? "Сопоставляем" : "Автопривязка по ФИО"}</span>
								</DenteButton>
							)}
							{onUploadNew && (
								<DenteButton type="button" variant="secondary" size="sm" data-testid="btn-archive-upload-new" onClick={onUploadNew} className="h-7 px-2.5" leftIcon={<Plus className="w-3 h-3 shrink-0" />}>
									<span>Загрузить</span>
								</DenteButton>
							)}
						</div>
					</div>
				</div>
			</div>
		</div>
	);
};
