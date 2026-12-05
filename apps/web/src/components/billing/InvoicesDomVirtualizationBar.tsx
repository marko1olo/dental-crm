import React from "react";
import { Cpu } from "lucide-react";

export interface InvoicesDomVirtualizationBarProps {
	listSlice: {
		displayedCount: number;
		totalCount: number;
		hasMore: boolean;
		remainingCount: number;
	};
	onLoadMore?: () => void;
	onLoadAll?: () => void;
	onCollapseLimit?: () => void;
}

/**
 * Compact status strip for large invoice lists; full window virtualization is handled by <DenteVirtualList>.
 */
export const InvoicesDomVirtualizationBar: React.FC<InvoicesDomVirtualizationBarProps> = ({
	listSlice,
}) => {
	return (
		<div
			className="mt-2 px-3 py-2 rounded-xl border border-[var(--line)] bg-[var(--paper)] shadow-2xs flex items-center justify-between gap-3 text-xs"
			data-testid="invoices-dom-virtualization-bar"
		>
			<div className="flex items-center gap-2 text-[var(--ink-muted)]">
				<Cpu size={15} className="text-[var(--primary)] shrink-0" />
				<span>
					Всего счетов в списке:{" "}
					<strong className="text-[var(--ink)] font-bold">{listSlice.totalCount}</strong>
				</span>
			</div>
		</div>
	);
};
