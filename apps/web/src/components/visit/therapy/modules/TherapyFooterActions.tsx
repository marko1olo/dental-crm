import type React from "react";
import { FileText, Coins } from "lucide-react";
import { BLACK_CAVITY_CLASS_LABELS, type BlackCavityClass } from "@dental/shared";
import { DenteButton } from "../../../ui";

interface TherapyFooterActionsProps {
	onInsertToClinicalDiary: () => void;
	onAddServicesToInvoice: () => void;
	servicesCount: number;
	diagnosisIcd10: string;
	blackClass: BlackCavityClass;
}

export const TherapyFooterActions: React.FC<TherapyFooterActionsProps> = ({
	onInsertToClinicalDiary,
	onAddServicesToInvoice,
	servicesCount,
	diagnosisIcd10,
	blackClass,
}) => {
	return (
		<div className="flex flex-wrap items-center justify-between gap-2.5 pt-2 border-t border-[var(--line)]">
			<div className="flex items-center gap-2">
				<DenteButton
					type="button"
					variant="primary"
					onClick={onInsertToClinicalDiary}
					className="min-h-[44px] h-11 sm:h-9 sm:min-h-0"
					data-testid="therapy-btn-apply-diary"
					leftIcon={<FileText className="h-4 w-4 shrink-0" />}
				>
					<span>Внести в дневник</span>
				</DenteButton>

				<DenteButton
					type="button"
					variant="secondary"
					onClick={onAddServicesToInvoice}
					className="min-h-[44px] h-11 sm:h-9 sm:min-h-0"
					data-testid="therapy-btn-add-invoice"
					leftIcon={<Coins className="h-4 w-4 shrink-0" />}
				>
					<span>В смету ({servicesCount})</span>
				</DenteButton>
			</div>

			<div className="text-right shrink-0 max-w-[340px]">
				<div className="text-xs font-mono font-bold text-[var(--ink)]">
					{diagnosisIcd10}
				</div>
				<div className="text-[11px] text-[var(--ink-muted)] whitespace-normal leading-tight">
					{BLACK_CAVITY_CLASS_LABELS[blackClass]}
				</div>
			</div>
		</div>
	);
};
