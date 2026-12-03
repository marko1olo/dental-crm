import React from "react";
import { ClipboardList, ExternalLink, Printer } from "lucide-react";
import { showToast } from "../../GlobalToast";
import { DenteButton } from "../../ui";
import type { ClinicalVisitItem } from "./types";

interface DrawerFooterProps {
	visit: ClinicalVisitItem;
	onExtractRecord?: ((visit: ClinicalVisitItem) => void) | undefined;
	onExtract043?: ((visit: ClinicalVisitItem) => void) | undefined;
	onAddToTreatmentPlan: (visit: ClinicalVisitItem) => void;
	onNavigateToVisit?: ((visitId: string) => void) | undefined;
}

export const DrawerFooter: React.FC<DrawerFooterProps> = ({
	visit, onExtractRecord, onExtract043, onAddToTreatmentPlan, onNavigateToVisit,
}) => {
	const handleExtract = onExtractRecord || onExtract043;
	return (
		<div className="p-3 border-t border-[var(--line)] bg-[var(--paper-soft)] flex flex-wrap items-center justify-between gap-2">
			<DenteButton
				type="button"
				variant="secondary"
				size="sm"
				onClick={() => handleExtract?.(visit)}
				className="clinical-btn-print"
				title="Сформировать медицинскую выписку из карты"
				leftIcon={<Printer className="w-3.5 h-3.5 text-teal-600 dark:text-teal-400 shrink-0" />}
			>
				<span>Выписка из карты</span>
			</DenteButton>

			<DenteButton
				type="button"
				variant="secondary"
				size="sm"
				onClick={() => onAddToTreatmentPlan(visit)}
				className="clinical-btn-plan"
				title="Включить в план лечения"
				leftIcon={<ClipboardList className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-400 shrink-0" />}
			>
				<span>В план лечения</span>
			</DenteButton>

			<DenteButton
				type="button"
				variant="secondary"
				size="sm"
				onClick={() => {
					if (onNavigateToVisit) onNavigateToVisit(visit.id);
					else showToast(`Переход к визиту ${visit.id}`, "info");
				}}
				className="clinical-btn-goto"
				title="Перейти в полный интерфейс приёма"
				rightIcon={<ExternalLink className="w-3.5 h-3.5 shrink-0" />}
			>
				<span>К визиту</span>
			</DenteButton>
		</div>
	);
};
