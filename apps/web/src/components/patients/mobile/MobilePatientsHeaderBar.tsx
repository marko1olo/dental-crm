import { Plus, Search, X } from "lucide-react";
import React from "react";
import { DenteButton, DenteInput } from "../../ui";
import { triggerHaptic } from "../../../native/mobileBridge";
import { MobilePatientsFilterChips } from "./MobilePatientsFilterChips";
import type { MobilePatientFilter } from "./types";

export interface MobilePatientsHeaderBarProps {
	readonly query: string;
	readonly onQueryChange: (query: string) => void;
	readonly onClearQuery: () => void;
	readonly activeFilter: MobilePatientFilter;
	readonly onSelectFilter: (filter: MobilePatientFilter) => void;
	readonly countAll: number;
	readonly countAllergy: number;
	readonly countDebt: number;
	readonly showLostPatientsOnly?: boolean | undefined;
	readonly onToggleLostPatients?: (() => void) | undefined;
	readonly isLoadingLost?: boolean | undefined;
	readonly onOpenTactileSearch: () => void;
	readonly onCreatePatient: () => void;
}

export function MobilePatientsHeaderBar({
	query,
	onQueryChange,
	onClearQuery,
	activeFilter,
	onSelectFilter,
	countAll,
	countAllergy,
	countDebt,
	showLostPatientsOnly = false,
	onToggleLostPatients,
	isLoadingLost = false,
	onOpenTactileSearch,
	onCreatePatient,
}: MobilePatientsHeaderBarProps) {
	return (
		<div className="mobile-patients-header-bar">
			<div className="mobile-patients-search-row">
				<div className="mobile-patients-search-input-wrap">
					<DenteInput
						type="search"
						className="mobile-patients-search-input"
						value={query}
						onChange={(e) => onQueryChange(e.target.value)}
						placeholder="Поиск"
						aria-label="Поиск пациента"
						data-testid="mobile-patients-search-input"
						leftIcon={<Search className="w-4 h-4 shrink-0" aria-hidden="true" />}
						rightSlot={
							query ? (
								<DenteButton
									type="button"
									variant="ghost"
									size="sm"
									className="mobile-patients-search-clear !w-8 !h-8 !min-w-[32px] !min-h-[32px] !p-0 !rounded-full"
									onClick={() => {
										triggerHaptic("light");
										onClearQuery();
									}}
									aria-label="Очистить поиск"
									data-testid="mobile-patients-search-clear"
									leftIcon={<X className="w-4 h-4 shrink-0" aria-hidden="true" />}
								/>
							) : undefined
						}
					/>
				</div>

				<DenteButton
					type="button"
					variant="primary"
					className="mobile-patients-fab"
					onClick={() => {
						triggerHaptic("medium");
						onCreatePatient();
					}}
					leftIcon={<Plus className="w-4 h-4 shrink-0" aria-hidden="true" />}
					aria-label="Зарегистрировать нового пациента"
					data-testid="mobile-fab-create-patient"
				>
					<span>Новый пациент</span>
				</DenteButton>
			</div>

			<MobilePatientsFilterChips
				activeFilter={activeFilter}
				onSelectFilter={onSelectFilter}
				countAll={countAll}
				countAllergy={countAllergy}
				countDebt={countDebt}
				showLostPatientsOnly={showLostPatientsOnly}
				onToggleLostPatients={onToggleLostPatients}
				isLoadingLost={isLoadingLost}
				onOpenTactileSearch={onOpenTactileSearch}
			/>
		</div>
	);
}
