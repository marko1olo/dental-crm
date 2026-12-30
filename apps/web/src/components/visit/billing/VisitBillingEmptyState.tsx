/**
 * apps/web/src/components/visit/billing/VisitBillingEmptyState.tsx
 * Empty state placeholder when no billing items are attached to visit.
 * Compliant with Mandate 8b (<= 120 lines).
 */

import React from "react";
import { Plus } from "lucide-react";
import { DenteButton } from "../../ui";

export interface VisitBillingEmptyStateProps {
	readOnly?: boolean | undefined;
	onAddService: () => void;
}

export const VisitBillingEmptyState: React.FC<VisitBillingEmptyStateProps> = ({
	readOnly = false,
	onAddService,
}) => {
	return (
		<div
			className="p-8 text-center border-2 border-dashed border-[var(--line)] rounded-xl text-xs text-[var(--ink-muted)] space-y-2.5"
			data-testid="billing-empty-state"
		>
			<p className="m-0 font-medium text-[var(--ink)] text-xs">
				Услуги приёма ещё не добавлены. Примените клинический протокол или выберите услугу из прейскуранта.
			</p>
			{!readOnly && (
				<DenteButton
					type="button"
					variant="secondary"
					size="sm"
					onClick={onAddService}
					className="bg-[var(--teal-surface)] border-[var(--teal-border)] text-[var(--teal-text)] font-bold hover:bg-[var(--teal-soft)]"
					data-testid="btn-empty-add-service"
					leftIcon={<Plus className="w-3.5 h-3.5 shrink-0" />}
				>
					<span>Выбрать услугу из прейскуранта</span>
				</DenteButton>
			)}
		</div>
	);
};
