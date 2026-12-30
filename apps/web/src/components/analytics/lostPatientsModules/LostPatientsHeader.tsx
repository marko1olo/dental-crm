import React from "react";
import { HeartHandshake, RefreshCw } from "lucide-react";
import type { TabMode } from "./lostPatientTypes";
import { DenteBadge, DenteButton, DenteSegmented } from "../../ui";

interface LostPatientsHeaderProps {
	readonly totalPatientsCount: number;
	readonly filteredPatientsCount: number;
	readonly activeTab: TabMode;
	readonly onTabChange: (tab: TabMode) => void;
	readonly loading: boolean;
	readonly onRefresh: () => void;
}

export function LostPatientsHeader({
	totalPatientsCount,
	filteredPatientsCount,
	activeTab,
	onTabChange,
	loading,
	onRefresh,
}: LostPatientsHeaderProps) {
	return (
		<div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 mb-4 border-b border-[var(--line)]">
			<div className="flex items-center gap-3">
				<div className="p-2 rounded-lg bg-[var(--paper-soft)] text-[var(--primary-text)] border border-[var(--line)]">
					<HeartHandshake className="w-5 h-5" />
				</div>
				<div>
					<h3 className="font-bold text-base leading-tight flex items-center gap-2 text-[var(--ink)]">
						<span>Удержание пациентов и профилактика оттока</span>
						<DenteBadge tone="neutral">{totalPatientsCount}</DenteBadge>
					</h3>
					<p className="text-xs text-[var(--ink-muted)]">
						Когортный анализ возвращаемости (Recall 6/12м), выявление зоны риска и реактивация пациентов
					</p>
				</div>
			</div>

			<div className="flex items-center gap-2 flex-wrap">
				<DenteSegmented
					options={[
						{ value: "risk_list", label: `Зона риска (${filteredPatientsCount})` },
						{ value: "recall_cohorts", label: "Когорты Recall 6/12м" },
					]}
					value={activeTab}
					onChange={onTabChange}
					size="sm"
					ariaLabel="Разделы удержания пациентов"
				/>

				<DenteButton
					variant="secondary"
					size="sm"
					onClick={onRefresh}
					clinicalAutonomy
					className="w-8 px-0"
					title="Обновить аналитику"
					aria-label="Обновить аналитику"
					data-testid="lost-patients-refresh-btn"
					leftIcon={<RefreshCw className={`w-4 h-4 ${loading ? "animate-spin text-[var(--primary-text)]" : ""}`} />}
				/>
			</div>
		</div>
	);
}
