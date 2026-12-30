import React from "react";
import { FileCheck, FileText, Receipt, UserCheck } from "lucide-react";
import { DenteButton } from "../../ui/index.js";

export interface FilterDocumentKindChipsProps {
	readonly kindFilter: string;
	readonly onKindFilterChange: (kind: string) => void;
}

const KIND_CHIPS: readonly {
	readonly id: string;
	readonly label: string;
	readonly testId: string;
	readonly icon: React.ReactNode;
}[] = [
	{ id: "all", label: "Все типы", testId: "filter-kind-all", icon: <FileText className="w-3.5 h-3.5" /> },
	{ id: "paid_medical_services_contract", label: "Договоры", testId: "filter-kind-contracts", icon: <FileText className="w-3.5 h-3.5" /> },
	{ id: "informed_consent", label: "Согласия (ИДС)", testId: "filter-kind-consents", icon: <UserCheck className="w-3.5 h-3.5" /> },
	{ id: "completed_works_act", label: "Акты выполненных работ", testId: "filter-kind-acts", icon: <FileCheck className="w-3.5 h-3.5" /> },
	{ id: "tax_deduction_certificate", label: "Справки для ФНС", testId: "filter-kind-fns", icon: <Receipt className="w-3.5 h-3.5" /> },
];

export function FilterDocumentKindChips({
	kindFilter,
	onKindFilterChange,
}: FilterDocumentKindChipsProps): React.JSX.Element {
	return (
		<div className="document-filters-row document-filters-row--kinds">
			<div className="document-filter-group flex items-center gap-1.5 flex-wrap" role="group" aria-label="Быстрый фильтр по типам документов">
				<span className="document-filter-label">Документы:</span>
				{KIND_CHIPS.map((chip) => {
					const active = kindFilter === chip.id;
					return (
						<DenteButton
							key={chip.id}
							type="button"
							variant="secondary"
							size="sm"
							onClick={() => onKindFilterChange(chip.id)}
							leftIcon={chip.icon}
							data-testid={chip.testId}
							className={active ? "border-[var(--primary)] bg-[var(--teal-surface)] text-[var(--primary-text)] font-semibold" : ""}
						>
							{chip.label}
						</DenteButton>
					);
				})}
			</div>
		</div>
	);
}
