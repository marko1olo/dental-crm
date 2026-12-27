import React from "react";
import {
	FlaskConical,
	Layers,
	Plus,
	RefreshCw,
	RussianRuble,
	Search,
} from "lucide-react";
import { DenteButton, DenteInput, DenteSelect } from "../../ui/index.js";
import { CopilotContextActionButton } from "../../copilot/CopilotContextActionButton";
import type { LabOrdersFilterBarProps } from "./types";

export function LabOrdersFilterBar({
	metrics,
	statusFilter,
	onStatusFilterChange,
	searchQuery,
	onSearchChange,
	doctorFilter,
	onDoctorFilterChange,
	doctorsList,
	onOpenPriceMatrix,
	onOpenHubModal,
	onRefresh,
	isLoading,
	onOpenNewOrder,
}: LabOrdersFilterBarProps): React.JSX.Element {
	const handleKpiClick = (targetFilter: string) => {
		if (!onStatusFilterChange) return;
		if (targetFilter === "all") {
			onStatusFilterChange("all");
			return;
		}
		onStatusFilterChange(statusFilter === targetFilter ? "all" : targetFilter);
	};

	const renderKpiCounter = (
		filterId: string,
		label: string,
		count: number,
		valueClassName: string,
		isOverdue = false,
	): React.JSX.Element => {
		const isActive = statusFilter === filterId;
		const resolvedValueClass =
			count > 0 ? valueClassName : "text-[var(--ink-muted)]";
		const baseClass = isOverdue
			? isActive
				? "bg-[var(--bad-bg)] text-[var(--bad-fg)] border border-[var(--bad-fg)]/30 font-semibold"
				: "text-[var(--bad-fg)] font-semibold hover:bg-[var(--bad-bg)]/60"
			: isActive
				? "bg-[var(--paper)] text-[var(--ink)] shadow-2xs border border-[var(--primary)]/40 font-semibold"
				: "text-[var(--ink-muted)] hover:bg-[var(--paper)]/70 hover:text-[var(--ink)] border border-transparent";

		if (!onStatusFilterChange) {
			return (
				<span
					key={filterId}
					className={`inline-flex items-center px-1.5 py-0.5 rounded-md whitespace-nowrap shrink-0 ${baseClass}`}
				>
					<span className="whitespace-pre font-sans">{label}: </span>
					<strong className={`font-mono tabular-nums ${resolvedValueClass}`}>{count}</strong>
				</span>
			);
		}

		return (
			<DenteButton
				key={filterId}
				type="button"
				variant={
					isOverdue
						? isActive
							? "destructive"
							: "destructive-ghost"
						: isActive
							? "secondary"
							: "ghost"
				}
				size="sm"
				onClick={() => handleKpiClick(filterId)}
				aria-pressed={isActive}
				data-testid={`lab-kpi-${filterId}`}
				className={`px-1 min-[1400px]:px-2 py-0.5 rounded-md text-[11px] gap-0 ${
					isOverdue
						? "font-semibold"
						: isActive
							? "font-semibold border-[var(--primary)]/40 text-[var(--ink)]"
							: "text-[var(--ink-muted)]"
				}`}
			>
				<span className="whitespace-pre font-sans">{label}: </span>
				<strong className={`font-mono tabular-nums ${resolvedValueClass}`}>{count}</strong>
			</DenteButton>
		);
	};

	return (
		<header className="min-h-[44px] py-1.5 flex flex-wrap xl:flex-nowrap items-center justify-between gap-1.5 min-[1400px]:gap-2 px-2.5 bg-[var(--paper)] rounded-xl border border-[var(--line)] shadow-2xs text-xs w-full max-w-full relative z-20">
			{/* Left: Brand + Inline KPI Counters (visible from 1024px+ / 1366-1440px laptops) */}
			<div className="flex items-center gap-1.5 min-[1400px]:gap-2 flex-nowrap min-w-0 max-w-full shrink-0">
				<FlaskConical className="w-4 h-4 text-[var(--primary)] shrink-0" aria-hidden="true" />
				<span className="font-bold text-xs sm:text-sm text-[var(--ink)] whitespace-nowrap hidden min-[1400px]:inline">Лаборатория</span>
				<div
					data-testid="lab-orders-kpi-counters"
					className="hidden lg:flex flex-nowrap items-center gap-0.5 min-[1400px]:gap-1 px-1 min-[1400px]:px-1.5 py-0.5 rounded-lg bg-[var(--paper-soft)] text-[11px] border border-[var(--line)] max-w-full"
				>
					{renderKpiCounter("all", "Всего", metrics.total, "text-[var(--ink)]")}
					{renderKpiCounter("in_progress", "В работе", metrics.inProgress, "text-[var(--primary)]")}
					{renderKpiCounter("in_clinic", "Готовы", metrics.ready, "text-[var(--ok,#10b981)]")}
					{metrics.overdue > 0 &&
						renderKpiCounter("overdue", "Просрочено", metrics.overdue, "text-[var(--bad-fg)]", true)}
				</div>
			</div>

			{/* Center: Search & Filter */}
			<div className="flex items-center gap-1.5 flex-1 min-w-[140px] max-w-[360px] min-[1400px]:max-w-[420px]">
				<DenteInput
					type="text"
					placeholder="Поиск наряда"
					aria-label="Поиск наряда или пациента"
					value={searchQuery}
					onChange={(e) => onSearchChange(e.target.value)}
					containerClassName="flex-1 min-w-[126px] max-w-[200px] min-[1400px]:max-w-[260px]"
					leftIcon={<Search className="w-3.5 h-3.5 shrink-0" />}
				/>
				<div className="hidden lg:block min-w-[108px] max-w-[128px] min-[1400px]:max-w-[152px] shrink-0">
					<DenteSelect
						value={doctorFilter}
						onChange={onDoctorFilterChange}
						ariaLabel="Фильтр по врачу"
						options={[
							{ value: "all", label: "Все врачи" },
							...doctorsList.map((doc: string) => ({ value: doc, label: doc })),
						]}
					/>
				</div>
			</div>

			{/* Right: Actions (Ассистент, Канбан-хаб, Прейскурант, Обновить, Новый наряд) */}
			<div className="flex items-center gap-1.5 flex-wrap sm:flex-nowrap shrink-0 max-w-full">
				<CopilotContextActionButton
					variant="secondary"
					size="md"
					label="Ассистент"
					shortLabel="Ассистент"
					iconOnlyOnMobile
					title="Спросить ассистента по активным и просроченным нарядам лаборатории"
					prompt={`Проверь активные наряды лаборатории (всего: ${metrics.total}, в работе: ${metrics.inProgress}, готовы: ${metrics.ready}, просрочено: ${metrics.overdue}), выдели риски просрочки и подготовь список действий.`}
					sourceView="lab"
					focusedEntity={{
						kind: "lab_order",
						id: statusFilter !== "all" ? statusFilter : null,
						label: "Наряды лаборатории",
						summary: `Всего: ${metrics.total}, в работе: ${metrics.inProgress}, готовы: ${metrics.ready}, просрочено: ${metrics.overdue}`,
					}}
					data-testid="btn-lab-ask-copilot"
				/>

				{onOpenHubModal && (
					<DenteButton
						type="button"
						variant="secondary"
						size="md"
						onClick={onOpenHubModal}
						data-testid="btn-open-lab-hub"
						aria-label="Канбан-хаб лаборатории"
						title="Канбан-хаб лаборатории"
						className="max-[1519px]:w-9 max-[1519px]:min-w-[36px] max-[1519px]:px-0 max-[1519px]:gap-0 max-[768px]:w-11 max-[768px]:min-w-[44px]"
						leftIcon={<Layers className="w-3.5 h-3.5 text-[var(--ink-muted)]" />}
					>
						<span className="hidden min-[1520px]:inline">Канбан-хаб</span>
					</DenteButton>
				)}

				<DenteButton
					type="button"
					variant="secondary"
					size="md"
					onClick={onOpenPriceMatrix}
					data-testid="btn-open-price-matrix"
					aria-label="Прейскурант и себестоимость лаборатории"
					title="Прейскурант и себестоимость лаборатории"
					className="max-[1519px]:w-9 max-[1519px]:min-w-[36px] max-[1519px]:px-0 max-[1519px]:gap-0 max-[768px]:w-11 max-[768px]:min-w-[44px]"
					leftIcon={<RussianRuble className="w-3.5 h-3.5 text-[var(--ink-muted)]" />}
				>
					<span className="hidden min-[1520px]:inline">Прейскурант</span>
				</DenteButton>

				<DenteButton
					type="button"
					variant="secondary"
					size="md"
					onClick={onRefresh}
					className="w-11 md:w-9 px-0"
					title="Обновить список"
					aria-label="Обновить список"
					data-testid="lab-orders-refresh-btn"
					leftIcon={<RefreshCw className={`w-3.5 h-3.5 ${isLoading ? "animate-spin text-[var(--primary)]" : ""}`} />}
				/>

				<DenteButton
					type="button"
					variant="primary"
					size="md"
					onClick={onOpenNewOrder}
					data-testid="lab-orders-new-order-btn"
					title="Создать новый наряд в лабораторию"
					leftIcon={<Plus className="w-3.5 h-3.5" />}
				>
					Новый наряд
				</DenteButton>
			</div>
		</header>
	);
}
