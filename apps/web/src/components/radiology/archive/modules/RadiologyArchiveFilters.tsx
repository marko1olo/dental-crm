import React from "react";
import { Filter, Plus, Search, Sparkles } from "lucide-react";
import { DenteButton } from "../../../ui";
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
	readonly datePresetFilter?: string | undefined;
	readonly setDatePresetFilter?: ((p: string) => void) | undefined;
	readonly toothFilter?: string | undefined;
	readonly setToothFilter?: ((t: string) => void) | undefined;
}

export const RadiologyArchiveFilters: React.FC<RadiologyArchiveFiltersProps> = ({
	searchQuery, setSearchQuery, modalityFilter, setModalityFilter,
	bindingFilter, setBindingFilter, onUploadNew, onOpenTactileMatrix,
	datePresetFilter = "all", setDatePresetFilter, toothFilter = "all", setToothFilter,
}) => {
	const modalities: Array<{ key: ArchiveModalityFilter; label: string; testId: string }> = [
		{ key: "all", label: "Все", testId: "filter-modality-all" },
		{ key: "cbct", label: "3D КЛКТ", testId: "filter-modality-cbct" },
		{ key: "opg", label: "Панорама", testId: "filter-modality-opg" },
		{ key: "periapical", label: "Прицельные (RVG)", testId: "filter-modality-rvg" },
		{ key: "photo", label: "Фото", testId: "filter-modality-photo" },
	];

	return (
		<div className="flex flex-col gap-2 p-3 bg-[var(--paper-strong)] border-b border-[var(--line)]">
			<div className="flex items-center gap-2 flex-wrap justify-between">
				<div className="relative flex-1 min-w-[180px] max-w-sm">
					<Search className="w-4 h-4 absolute left-3 top-2.5 text-[var(--text-muted)]" />
					<input
						type="text" value={searchQuery} onChange={(e) => setSearchQuery(e.target.value)}
						placeholder="Поиск по ФИО пациента или номеру карты..." data-testid="archive-search-input"
						className="w-full pl-9 pr-3 py-1.5 bg-[var(--paper)] border border-[var(--line)] rounded-lg text-xs text-[var(--text)] outline-none focus:border-[var(--primary)]"
					/>
				</div>

				<DenteButton
					type="button" variant="secondary" size="sm" data-testid="btn-open-tactile-matrix" onClick={onOpenTactileMatrix}
					className="h-7 px-2.5 bg-teal-600/10 text-teal-600 dark:text-teal-400 hover:bg-teal-600/20 border-teal-500/30 whitespace-nowrap"
					title="Тактильная матрица поиска"
					leftIcon={<Search className="w-3.5 h-3.5 shrink-0" />}
				>
					<span>Матрица поиска</span>
				</DenteButton>

				<div className="flex items-center gap-1 bg-[var(--paper)] border border-[var(--line)] rounded-lg p-0.5" data-testid="archive-date-presets-bar">
					{["all", "today", "yesterday", "3days", "last_week", "last_month"].map((p) => (
						<DenteButton
							key={p} type="button" variant={datePresetFilter === p ? "primary" : "ghost"} size="sm"
							onClick={() => setDatePresetFilter?.(p)}
							data-testid={p === "today" ? "archive-date-today" : p === "yesterday" ? "archive-date-yesterday" : p === "3days" ? "archive-date-3days" : p === "last_week" ? "archive-date-week" : p === "last_month" ? "archive-date-month" : undefined}
							className="h-6 px-2 text-xs font-semibold"
						>
							{p === "all" ? "Все" : p === "today" ? "Сегодня" : p === "yesterday" ? "Вчера" : p === "3days" ? "3 дня" : p === "last_week" ? "Неделя" : "Месяц"}
						</DenteButton>
					))}
				</div>

				<select
					value={toothFilter} onChange={(e) => setToothFilter?.(e.target.value)}
					className="h-7 px-2 rounded-md bg-[var(--paper)] border border-[var(--line)] text-[var(--text)] text-xs outline-none cursor-pointer"
					data-testid="archive-tooth-filter"
				>
					<option value="all">Все зубы (FDI)</option>
					{["18","17","16","15","14","13","12","11","21","22","23","24","25","26","27","28","48","47","46","45","44","43","42","41","31","32","33","34","35","36","37","38"].map((t) => (
						<option key={t} value={t}>#{t}</option>
					))}
				</select>

				<div className="flex items-center gap-1 overflow-x-auto pb-0.5">
					{modalities.map((m) => (
						<DenteButton
							key={m.key} type="button" variant={modalityFilter === m.key ? "primary" : "secondary"} size="sm"
							data-testid={m.testId} onClick={() => setModalityFilter(m.key)}
							className="h-7 px-2.5 whitespace-nowrap"
						>
							{m.label}
						</DenteButton>
					))}
					<DenteButton
						type="button" variant={bindingFilter === "pending_review" ? "destructive" : "secondary"} size="sm"
						data-testid="filter-binding-pending"
						onClick={() => setBindingFilter(bindingFilter === "pending_review" ? "all" : "pending_review")}
						className={`h-7 px-2.5 whitespace-nowrap ${bindingFilter === "pending_review" ? "bg-amber-600 hover:bg-amber-700 border-amber-600" : ""}`}
					>
						Ожидают контроля
					</DenteButton>
					<DenteButton
						type="button" variant="secondary" size="sm" data-testid="btn-auto-bind-scan"
						className="h-7 px-2.5 whitespace-nowrap"
						title="Запустить алгоритм автопривязки неразобранных КТ по ФИО и дате рождения"
						leftIcon={<Sparkles className="w-3 h-3 shrink-0" />}
					>
						<span>Автопривязка по ФИО</span>
					</DenteButton>
					{onUploadNew && (
						<DenteButton type="button" variant="primary" size="sm" data-testid="btn-archive-upload-new" onClick={onUploadNew} className="h-7 px-2.5" leftIcon={<Plus className="w-3 h-3 shrink-0" />}>
							<span>Загрузить</span>
						</DenteButton>
					)}
				</div>
			</div>
		</div>
	);
};
