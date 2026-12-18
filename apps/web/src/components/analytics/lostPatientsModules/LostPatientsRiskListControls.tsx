import React from "react";
import { Search, X } from "lucide-react";
import { DenteButton, DenteInput, DenteSelect } from "../../ui";

interface RiskListControlsProps {
	readonly searchQuery: string;
	readonly onSearchChange: (q: string) => void;
	readonly categoryFilter: string;
	readonly onCategoryChange: (cat: string) => void;
	readonly riskBandFilter: string;
	readonly onRiskBandChange: (rb: string) => void;
}

const CATEGORY_OPTIONS = [
	{ value: "all", label: "Все профили лечения" },
	{ value: "sanitation", label: "После санации полости рта" },
	{ value: "implantation", label: "После имплантации и протезирования" },
	{ value: "general_therapy", label: "Терапевтический приём" },
] as const;

const RISK_BAND_OPTIONS = [
	{ value: "all", label: "Любой срок риска" },
	{ value: "due_6m", label: "6+ мес (срок профгигиены)" },
	{ value: "overdue_12m", label: "12+ мес (пропущен осмотр)" },
	{ value: "critical_24m", label: "24+ мес (критический отток)" },
] as const;

export function LostPatientsRiskListControls({
	searchQuery,
	onSearchChange,
	categoryFilter,
	onCategoryChange,
	riskBandFilter,
	onRiskBandChange,
}: RiskListControlsProps) {
	return (
		<div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-2.5 mb-3">
			<div className="dente-search-wrap flex-1">
				<DenteInput
					type="text"
					leftIcon={<Search size={14} aria-hidden="true" />}
					value={searchQuery}
					onChange={(e) => onSearchChange(e.target.value)}
					placeholder="Поиск по ФИО или номеру телефона..."
					className="dente-search-input"
				/>
				{searchQuery && (
					<DenteButton
						variant="ghost"
						size="sm"
						onClick={() => onSearchChange("")}
						clinicalAutonomy
						className="dente-search-clear h-6 w-6 px-0"
						aria-label="Очистить поиск"
						leftIcon={<X className="w-3.5 h-3.5" />}
					/>
				)}
			</div>

			<div className="flex items-center gap-2 flex-wrap">
				<DenteSelect
					value={categoryFilter}
					onChange={onCategoryChange}
					options={[...CATEGORY_OPTIONS]}
					ariaLabel="Фильтр по типу лечения"
					className="min-w-[200px]"
				/>

				<DenteSelect
					value={riskBandFilter}
					onChange={onRiskBandChange}
					options={[...RISK_BAND_OPTIONS]}
					ariaLabel="Фильтр по сроку отсутствия"
					className="min-w-[200px]"
				/>
			</div>
		</div>
	);
}
