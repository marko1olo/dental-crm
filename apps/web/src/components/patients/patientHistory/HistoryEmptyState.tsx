import React from "react";
import { DenteEmptyState } from "../../ui/DenteEmptyState";

export interface HistoryEmptyStateProps {
	searchQuery?: string;
}

export const HistoryEmptyState: React.FC<HistoryEmptyStateProps> = React.memo(
	function HistoryEmptyState({ searchQuery = "" }) {
		return (
			<DenteEmptyState
				illustration="patients"
				compact
				testId="timeline-empty-state"
				title="Приёмы не найдены"
				description={
					searchQuery
						? `По запросу «${searchQuery}» визитов не обнаружено. Попробуйте ввести другой номер зуба (11..48) или код диагноза (K02.1).`
						: "В выбранной категории у пациента нет зафиксированных визитов."
				}
			/>
		);
	},
);

HistoryEmptyState.displayName = "HistoryEmptyState";
