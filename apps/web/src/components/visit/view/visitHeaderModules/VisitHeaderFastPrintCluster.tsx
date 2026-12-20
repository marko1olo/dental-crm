import { Calculator, FileText, Printer } from "lucide-react";
import { DenteButton } from "../../../ui";

export interface VisitHeaderFastPrintClusterProps {
	handlePrintMedicalCardFast?: () => void;
	/** @deprecated Используйте handlePrintMedicalCardFast */
	handlePrintForm043uFast?: () => void;
	handlePrintCompletedActFast: () => void;
	handlePrintEstimateFast: () => void;
}

export function VisitHeaderFastPrintCluster({
	handlePrintMedicalCardFast,
	handlePrintForm043uFast,
	handlePrintCompletedActFast,
	handlePrintEstimateFast,
}: VisitHeaderFastPrintClusterProps) {
	const onPrintCard = handlePrintMedicalCardFast ?? handlePrintForm043uFast;
	return (
		<div
			className="inline-flex items-center rounded-xl border border-[var(--line)] bg-[var(--paper)] h-9 min-h-[36px] divide-x divide-[var(--line)] overflow-hidden shadow-xs shrink-0"
			role="group"
			aria-label="Быстрая печать документов"
		>
			<DenteButton
				type="button"
				variant="ghost"
				size="sm"
				onClick={onPrintCard}
				data-testid="btn-visit-fast-print-card"
				data-legacy-testid="btn-visit-fast-print-medical-card"
				className="h-9 min-h-[36px] min-w-[36px] w-9 px-0 rounded-none text-[var(--ink-muted)] hover:text-[var(--ink)]"
				title="Печать дневника приёма (Медицинская карта)"
				aria-label="Печать дневника"
				leftIcon={<Printer className="w-4 h-4 shrink-0 text-current" aria-hidden="true" />}
			/>
			<DenteButton
				type="button"
				variant="ghost"
				size="sm"
				onClick={handlePrintCompletedActFast}
				data-testid="btn-visit-fast-print-act"
				className="h-9 min-h-[36px] min-w-[36px] w-9 px-0 rounded-none text-[var(--ink-muted)] hover:text-[var(--ink)]"
				title="Печать акта выполненных работ"
				aria-label="Печать Акта выполненных работ"
				leftIcon={<FileText className="w-4 h-4 shrink-0 text-current" aria-hidden="true" />}
			/>
			<DenteButton
				type="button"
				variant="ghost"
				size="sm"
				onClick={handlePrintEstimateFast}
				data-testid="btn-visit-fast-print-estimate"
				className="h-9 min-h-[36px] min-w-[36px] w-9 px-0 rounded-none text-[var(--ink-muted)] hover:text-[var(--ink)]"
				title="Печать сметы и плана лечения"
				aria-label="Печать Сметы и плана лечения"
				leftIcon={<Calculator className="w-4 h-4 shrink-0 text-current" aria-hidden="true" />}
			/>
		</div>
	);
}
