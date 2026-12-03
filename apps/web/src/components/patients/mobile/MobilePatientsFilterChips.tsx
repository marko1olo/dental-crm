import { AlertTriangle, Filter, Search, Zap } from "lucide-react";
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
	return (
		<div className="mobile-patients-chips-scroller" role="group" aria-label="Фильтры пациентов">
			<DenteButton
				type="button"
				variant="secondary"
				className={`mobile-filter-chip !rounded-full [&>span.truncate]:inline-flex [&>span.truncate]:items-center [&>span.truncate]:gap-1.5 ${activeFilter === "all" && !showLostPatientsOnly ? "active" : ""}`}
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
				className={`mobile-filter-chip !rounded-full [&>span.truncate]:inline-flex [&>span.truncate]:items-center [&>span.truncate]:gap-1.5 ${activeFilter === "allergy" ? "active" : ""}`}
				onClick={() => {
					triggerHaptic("light");
					onSelectFilter(activeFilter === "allergy" ? "all" : "allergy");
				}}
				leftIcon={<AlertTriangle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />}
				aria-pressed={activeFilter === "allergy"}
				data-testid="mobile-chip-allergy"
			>
				<span>С аллергией</span>
				{countAllergy > 0 && <span className="mobile-filter-chip-count">{countAllergy}</span>}
			</DenteButton>

			<DenteButton
				type="button"
				variant="secondary"
				className={`mobile-filter-chip !rounded-full [&>span.truncate]:inline-flex [&>span.truncate]:items-center [&>span.truncate]:gap-1.5 ${activeFilter === "debt" ? "active" : ""}`}
				onClick={() => {
					triggerHaptic("light");
					onSelectFilter(activeFilter === "debt" ? "all" : "debt");
				}}
				leftIcon={<Zap className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />}
				aria-pressed={activeFilter === "debt"}
				data-testid="mobile-chip-debt"
			>
				<span>С долгом</span>
				{countDebt > 0 && <span className="mobile-filter-chip-count">{countDebt}</span>}
			</DenteButton>

			<DenteButton
				type="button"
				variant="secondary"
				className={`mobile-filter-chip !rounded-full ${showLostPatientsOnly ? "active" : ""}`}
				onClick={() => {
					triggerHaptic("light");
					if (onToggleLostPatients) onToggleLostPatients();
				}}
				leftIcon={<Search className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />}
				aria-pressed={showLostPatientsOnly}
				data-testid="mobile-chip-lost"
			>
				<span>{isLoadingLost ? "Загрузка..." : "Потерянные"}</span>
			</DenteButton>

			<DenteButton
				type="button"
				variant="secondary"
				className="mobile-filter-chip mobile-filter-chip-matrix !rounded-full"
				onClick={() => {
					triggerHaptic("light");
					onOpenTactileSearch();
				}}
				leftIcon={<Filter className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />}
				title="Поиск исследований по аппаратам и датам"
				data-testid="mobile-chip-matrix"
			>
				<span>Поиск снимков</span>
			</DenteButton>
		</div>
	);
}
