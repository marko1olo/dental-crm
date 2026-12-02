import React from "react";
import { DenteButton } from "../../ui";

interface PatientMasterPaginationProps {
	readonly displayedCount: number;
	readonly totalCount: number;
	readonly hasMore: boolean;
	readonly onLoadMore: (step?: number) => void;
	readonly onLoadAll: () => void;
}

export const PatientMasterPagination: React.FC<PatientMasterPaginationProps> = ({
	displayedCount,
	totalCount,
	hasMore,
	onLoadMore,
	onLoadAll,
}) => {
	if (!hasMore) return null;
	return (
		<div className="patient-list-pagination flex items-center justify-between p-2.5 my-1.5 rounded-xl bg-[var(--paper-soft)] border border-[var(--line)] text-xs text-[var(--muted)]">
			<span>Показано {displayedCount} из {totalCount} пациентов</span>
			<div className="flex items-center gap-2">
				<DenteButton
					type="button"
					variant="secondary"
					size="sm"
					className="px-2.5 text-xs font-semibold"
					onClick={() => onLoadMore(50)}
				>
					Загрузить ещё 50
				</DenteButton>
				<DenteButton
					type="button"
					variant="secondary"
					size="sm"
					className="px-2.5 text-xs font-semibold"
					onClick={onLoadAll}
				>
					Все ({totalCount})
				</DenteButton>
			</div>
		</div>
	);
};
