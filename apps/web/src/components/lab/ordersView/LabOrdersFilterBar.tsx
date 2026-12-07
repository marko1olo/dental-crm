import React from "react";
import {
	FlaskConical,
	Layers,
	Plus,
	RefreshCw,
	RussianRuble,
	Search,
} from "lucide-react";
import { DenteButton, DenteSelect } from "../../ui/index.js";
import type { LabOrdersFilterBarProps } from "./types";

export function LabOrdersFilterBar({
	metrics,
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
	return (
		<header className="min-h-[44px] py-1 flex items-center justify-between gap-2 px-2.5 bg-[var(--paper)] rounded-xl border border-[var(--line)] shadow-2xs text-xs w-full max-w-full relative z-20">
			{/* Left: Brand + Inline Counters */}
			<div className="flex items-center gap-2 shrink-0">
				<FlaskConical className="w-4 h-4 text-[var(--primary)] shrink-0" />
				<span className="font-bold text-xs sm:text-sm text-[var(--ink)] whitespace-nowrap">Лаборатория</span>
				<div className="hidden 2xl:flex items-center gap-1.5 px-2 py-0.5 rounded-lg bg-[var(--paper-soft)] text-[11px] text-[var(--ink-muted)] border border-[var(--line)] font-mono">
					<span>Всего: <strong className="text-[var(--ink)]">{metrics.total}</strong></span>
					<span>•</span>
					<span>В работе: <strong className="text-[var(--primary)]">{metrics.inProgress}</strong></span>
					<span>•</span>
					<span>Готовы: <strong className="text-[var(--ok,#10b981)]">{metrics.ready}</strong></span>
					{metrics.overdue > 0 && (
						<>
							<span>•</span>
							<span className="text-[var(--danger)] font-bold">Просрочено: {metrics.overdue}</span>
						</>
					)}
				</div>
			</div>

			{/* Center: Search & Filter */}
			<div className="flex items-center gap-1.5 flex-1 min-w-0">
				<div className="dente-search-wrap relative flex-1 min-w-[140px] max-w-[260px]">
					<Search className="dente-search-icon w-3.5 h-3.5 text-[var(--ink-muted)] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
					<input
						type="text"
						placeholder="Поиск по пациенту, наряду, зубу..."
						value={searchQuery}
						onChange={(e) => onSearchChange(e.target.value)}
						className="w-full h-9 min-h-[36px] pl-[38px] pr-2 rounded-xl border border-[var(--line)] bg-[var(--paper-soft)] text-[13px] text-[var(--ink)] placeholder:text-[var(--ink-muted)] focus:ring-1 focus:ring-[var(--primary)] focus:outline-none transition-colors"
					/>
				</div>
				<div className="hidden lg:block min-w-[116px] max-w-[160px] shrink">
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

			{/* Right: Actions (Прейскурант, Обновить, Новый наряд) */}
			<div className="flex items-center gap-1.5 shrink-0">
				{onOpenHubModal && (
					<DenteButton
						type="button"
						variant="secondary"
						size="md"
						onClick={onOpenHubModal}
						data-testid="btn-open-lab-hub"
						title="Канбан-хаб лаборатории"
						leftIcon={<Layers className="w-3.5 h-3.5 text-[var(--ink-muted)]" />}
					>
						<span className="hidden sm:inline">Канбан-хаб</span>
					</DenteButton>
				)}

				<DenteButton
					type="button"
					variant="secondary"
					size="md"
					onClick={onOpenPriceMatrix}
					data-testid="btn-open-price-matrix"
					title="Прейскурант и себестоимость лаборатории"
					leftIcon={<RussianRuble className="w-3.5 h-3.5 text-[var(--ink-muted)]" />}
				>
					<span className="hidden sm:inline">Прейскурант</span>
				</DenteButton>

				<DenteButton
					type="button"
					variant="secondary"
					size="md"
					onClick={onRefresh}
					className="w-9 px-0"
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
