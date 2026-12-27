/**
 * SurgeryHubHeader.tsx — Шапка хирургического хаба у кресла (DENTE CRM).
 * Мандаты 8d, 8am, 8ze (Apple HIG, Zero-Clipping, доступность).
 */

import React from "react";
import { Printer, X } from "lucide-react";
import { DentalImplant } from "../../icons/DentalIcons";
import { DenteButton } from "../../ui/DenteButton";

export interface SurgeryHubHeaderProps {
	readonly titleId: string;
	readonly toothBadge: string;
	readonly patientName: string;
	readonly doctorName: string;
	readonly hidePrintButton?: boolean | undefined;
	readonly onPrint: () => void;
	readonly onClose: () => void;
}

export const SurgeryHubHeader: React.FC<SurgeryHubHeaderProps> = ({
	titleId,
	toothBadge,
	patientName,
	doctorName,
	hidePrintButton = false,
	onPrint,
	onClose,
}) => {
	return (
		<>
			<div className="surgery-hub-drag-handle" aria-hidden="true" />
			<header className="surgery-hub-header-bar">
				<div className="surgery-hub-header-title">
					<div className="w-9 h-9 rounded-xl bg-[var(--primary-soft,rgba(var(--primary-rgb),0.12))] text-[var(--primary)] flex items-center justify-center shrink-0 border border-[var(--primary-soft,rgba(var(--primary-rgb),0.3))]">
						<DentalImplant size={19} />
					</div>
					<div className="min-w-0 flex-1 overflow-hidden">
						<h2 id={titleId}>
							<span>Хирургический хаб и Паспорт имплантации</span>
							{toothBadge ? (
								<span className="text-xs px-2 py-0.5 rounded-lg font-mono font-bold bg-[var(--primary)] text-white shrink-0">
									{toothBadge}
								</span>
							) : null}
						</h2>
						<p
							className="text-[11px] sm:text-xs text-[var(--muted)] leading-tight"
							title={`${patientName} · ${doctorName}`}
						>
							{patientName} · {doctorName}
						</p>
					</div>
				</div>
				<div className="surgery-hub-header-actions">
					{!hidePrintButton && (
						<span className="hidden sm:inline-flex shrink-0">
							<DenteButton
								variant="secondary"
								size="md"
								onClick={onPrint}
								leftIcon={<Printer size={15} className="text-[var(--primary)] shrink-0" />}
								className="secondary-button min-h-[44px] h-11 px-3.5 text-xs font-semibold rounded-xl"
								data-testid="btn-print-surgery-hub"
								title="Распечатать медицинскую документацию"
								aria-label="Распечатать медицинскую документацию"
							>
								<span>Печать</span>
							</DenteButton>
						</span>
					)}
					<DenteButton
						variant="secondary"
						size="md"
						onClick={onClose}
						className="min-h-[44px] h-11 w-11 max-md:min-h-[46px] max-md:min-w-[46px] max-md:h-[46px] max-md:w-[46px] px-0 rounded-xl"
						aria-label="Закрыть хирургический хаб"
						data-testid="btn-close-surgery-hub"
					>
						<X size={18} />
					</DenteButton>
				</div>
			</header>
		</>
	);
};
