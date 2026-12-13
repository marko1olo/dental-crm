import { Filter } from "lucide-react";
import React from "react";
import { DenteButton } from "../../ui";
import { triggerHaptic } from "../../../native/mobileBridge";
import type { MobilePatientFilter } from "./types";

export interface MobilePatientsFilterChipsProps {
	readonly activeFilter: MobilePatientFilter;
	readonly onSelectFilter: (filter: MobilePatientFilter) => void;
	readonly countAll: number;
	readonly countAllergy: number;
	readonly countDebt: number;
	readonly showLostPatientsOnly?: boolean | undefined;
	readonly onToggleLostPatients?: (() => void) | undefined;
	readonly isLoadingLost?: boolean | undefined;
	readonly onOpenTactileSearch: () => void;
}

export function MobilePatientsFilterChips({
	activeFilter,
	onSelectFilter,
	countAll,
	countAllergy,
	countDebt,
	showLostPatientsOnly = false,
	onToggleLostPatients,
	isLoadingLost = false,
	onOpenTactileSearch,
}: MobilePatientsFilterChipsProps) {
	const chipCls =
		"mobile-filter-chip !rounded-full !px-1.5 !text-[11px] !gap-1 !min-h-[44px] !h-11 [&>span.truncate]:inline-flex [&>span.truncate]:items-center [&>span.truncate]:gap-1";

	return (
		<div className="flex items-center gap-1.5 w-full min-w-0" role="group" aria-label="Фильтры пациентов">
			<div className="mobile-patients-chips-scroller flex-1 min-w-0">
				<DenteButton
					type="button"
					variant="secondary"
					size="sm"
					className={`${chipCls} ${activeFilter === "all" && !showLostPatientsOnly ? "active" : ""}`}
					onClick={() => {
						triggerHaptic("light");
						onSelectFilter("all");
						if (showLostPatientsOnly && onToggleLostPatients) onToggleLostPatients();
					}}
					aria-pressed={activeFilter === "all" && !showLostPatientsOnly}
					data-testid="mobile-chip-all"
				>
					<span>Все</span>
					<span className="mobile-filter-chip-count">{countAll}</span>
				</DenteButton>

				<DenteButton
					type="button"
					variant="secondary"
					size="sm"
					className={`${chipCls} ${activeFilter === "allergy" ? "active" : ""}`}
					onClick={() => {
						triggerHaptic("light");
						onSelectFilter(activeFilter === "allergy" ? "all" : "allergy");
					}}
					aria-pressed={activeFilter === "allergy"}
					data-testid="mobile-chip-allergy"
				>
					<span>С аллергией</span>
					{countAllergy > 0 && <span className="mobile-filter-chip-count">{countAllergy}</span>}
				</DenteButton>

				<DenteButton
					type="button"
					variant="secondary"
					size="sm"
					className={`${chipCls} ${activeFilter === "debt" ? "active" : ""}`}
					onClick={() => {
						triggerHaptic("light");
						onSelectFilter(activeFilter === "debt" ? "all" : "debt");
					}}
					aria-pressed={activeFilter === "debt"}
					data-testid="mobile-chip-debt"
				>
					<span>С долгом</span>
					{countDebt > 0 && <span className="mobile-filter-chip-count">{countDebt}</span>}
				</DenteButton>

				<DenteButton
					type="button"
					variant="secondary"
					size="sm"
					className={`${chipCls} ${showLostPatientsOnly ? "active" : ""}`}
					onClick={() => {
						triggerHaptic("light");
						if (onToggleLostPatients) onToggleLostPatients();
					}}
					aria-pressed={showLostPatientsOnly}
					data-testid="mobile-chip-lost"
				>
					<span>{isLoadingLost ? "Загрузка..." : "Потерянные"}</span>
				</DenteButton>
			</div>

			<div className="shrink-0 pb-1">
				<DenteButton
					type="button"
					variant="secondary"
					size="sm"
					className="mobile-filter-chip mobile-filter-chip-matrix !rounded-full !w-11 !min-w-[44px] !h-11 !min-h-[44px] !px-0 shrink-0"
					onClick={() => {
						triggerHaptic("light");
						onOpenTactileSearch();
					}}
					leftIcon={<Filter className="w-4 h-4 shrink-0" aria-hidden="true" />}
					aria-label="Поиск снимков"
					title="Поиск снимков по аппаратам и датам"
					data-testid="mobile-chip-matrix"
				>
					<span className="sr-only">Поиск снимков</span>
				</DenteButton>
			</div>
		</div>
	);
}
