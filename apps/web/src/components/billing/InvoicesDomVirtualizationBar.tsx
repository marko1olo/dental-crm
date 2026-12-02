import React from "react";
import { ChevronDown, ChevronsDown, Cpu } from "lucide-react";
import {
	DEFAULT_DOM_CHUNK_STEP,
	DEFAULT_DOM_PAGE_SIZE,
} from "../../utils/domVirtualizationHelper.js";
import { DenteButton } from "../ui";

export interface InvoicesDomVirtualizationBarProps {
	listSlice: {
		displayedCount: number;
		totalCount: number;
		hasMore: boolean;
		remainingCount: number;
	};
	onLoadMore: () => void;
	onLoadAll: () => void;
	onCollapseLimit: () => void;
}

export const InvoicesDomVirtualizationBar: React.FC<InvoicesDomVirtualizationBarProps> = ({
	listSlice,
	onLoadMore,
	onLoadAll,
	onCollapseLimit,
}) => {
	return (
		<div
			className="mt-4 p-3 rounded-xl border border-[var(--line)] bg-[var(--paper)] shadow-2xs flex flex-col sm:flex-row items-center justify-between gap-3 text-xs"
			data-testid="invoices-dom-virtualization-bar"
		>
			<div className="flex items-center gap-2 text-[var(--ink-muted)]">
				<Cpu size={15} className="text-[var(--primary)] shrink-0" />
				<span>
					Отображено{" "}
					<strong className="text-[var(--ink)] font-bold">{listSlice.displayedCount}</strong> из{" "}
					<strong className="text-[var(--ink)] font-bold">{listSlice.totalCount}</strong> счетов
					{listSlice.hasMore && (
						<span className="hidden md:inline text-[11px] opacity-75">
							{" "}
							(осталось {listSlice.remainingCount})
						</span>
					)}
				</span>
			</div>

			<div className="flex items-center gap-2 flex-wrap justify-center sm:justify-end">
				{listSlice.hasMore ? (
					<>
						<DenteButton
							variant="secondary"
							size="sm"
							onClick={onLoadMore}
							clinicalAutonomy
							data-testid="btn-invoices-load-more"
							leftIcon={<ChevronDown className="w-3.5 h-3.5" />}
						>
							Показать ещё (+{Math.min(DEFAULT_DOM_CHUNK_STEP, listSlice.remainingCount)})
						</DenteButton>

						<DenteButton
							variant="secondary"
							size="sm"
							onClick={onLoadAll}
							clinicalAutonomy
							data-testid="btn-invoices-load-all"
							leftIcon={<ChevronsDown className="w-3.5 h-3.5" />}
						>
							Показать все ({listSlice.totalCount})
						</DenteButton>
					</>
				) : (
					listSlice.displayedCount > DEFAULT_DOM_PAGE_SIZE && (
						<DenteButton
							variant="secondary"
							size="sm"
							onClick={onCollapseLimit}
							clinicalAutonomy
							data-testid="btn-invoices-collapse-limit"
						>
							Свернуть до {DEFAULT_DOM_PAGE_SIZE}
						</DenteButton>
					)
				)}
			</div>
		</div>
	);
};
