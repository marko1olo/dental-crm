/**
 * apps/web/src/components/billing/invoices/InvoicesEmptyState.tsx
 *
 * Clean empty state when no invoices match the current filter or search.
 */

import React from "react";
import { Receipt } from "lucide-react";
import { DenteButton } from "../../ui";

interface InvoicesEmptyStateProps {
	readonly searchQuery: string;
	readonly hasActiveFilters?: boolean | undefined;
	readonly onResetFilters: () => void;
	readonly onOpenCreate?: (() => void) | undefined;
}

export const InvoicesEmptyState: React.FC<InvoicesEmptyStateProps> = ({
	searchQuery,
	hasActiveFilters = false,
	onResetFilters,
	onOpenCreate,
}) => {
	return (
		<div className="flex-1 flex flex-col items-center justify-center p-8 text-center" data-testid="invoices-empty-state">
			<div className="w-12 h-12 rounded-2xl bg-[var(--paper-soft)] border border-[var(--line)] flex items-center justify-center text-[var(--ink-muted)] mb-3 shadow-2xs">
				<Receipt size={24} />
			</div>
			<div className="text-sm font-bold text-[var(--ink)] mb-1">Счета не найдены</div>
			<div className="text-xs text-[var(--ink-muted)] max-w-sm mb-4">
				{searchQuery
					? `По запросу «${searchQuery}» ничего не найдено. Проверьте правильность написания или сбросьте поиск.`
					: "В выбранной категории пока нет выставленных счетов."}
			</div>
			<div className="flex items-center gap-2">
				{(hasActiveFilters || Boolean(searchQuery.trim())) && (
					<DenteButton
						variant="secondary"
						size="sm"
						onClick={onResetFilters}
						clinicalAutonomy
						data-testid="btn-reset-invoices-filters"
					>
						Сбросить фильтры
					</DenteButton>
				)}
				<DenteButton
					variant="secondary"
					size="sm"
					onClick={onOpenCreate ?? onResetFilters}
					clinicalAutonomy
					data-testid="btn-create-first-invoice"
				>
					Создать первый счет
				</DenteButton>
			</div>
		</div>
	);
};
