import React from "react";

interface PatientMasterPaginationProps {
	readonly displayedCount: number;
	readonly totalCount: number;
	readonly hasMore?: boolean | undefined;
	readonly onLoadMore?: ((step?: number) => void) | undefined;
	readonly onLoadAll?: (() => void) | undefined;
}

/**
 * Quiet record counter footer — full lists scroll natively via <DenteVirtualList>
 * (<= 28 DOM nodes at 10,000+ patients) without blocking "Load all" buttons.
 */
export const PatientMasterPagination: React.FC<PatientMasterPaginationProps> = ({
	totalCount,
}) => {
	if (totalCount <= 28) return null;
	return (
		<div
			className="patient-list-pagination flex items-center justify-between px-3 py-1.5 text-xs text-[var(--ink-muted)] border-t border-[var(--line-subtle)]"
			data-testid="patient-master-virtual-summary"
		>
			<span>Всего пациентов в выборке: {totalCount}</span>
		</div>
	);
};
