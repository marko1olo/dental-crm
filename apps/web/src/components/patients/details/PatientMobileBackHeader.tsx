import React from "react";
import type { Patient } from "@dental/shared";
import { ArrowLeft, FileText, ShieldCheck, Stethoscope } from "lucide-react";
import { DenteButton } from "../../ui";
import { printBlankMedicalConsent, printBlankMedicalContract } from "../blankContractPrint";

export interface PatientMobileBackHeaderProps {
	readonly selectedPatient: Patient | null | undefined;
	readonly onBackToList: () => void;
	readonly onOpenVisit: () => void;
}

export function PatientMobileBackHeader({
	selectedPatient,
	onBackToList,
	onOpenVisit,
}: PatientMobileBackHeaderProps) {
	return (
		<div className="patient-mobile-back-header md:hidden flex items-center justify-between gap-2 flex-wrap w-full mb-3">
			<DenteButton
				type="button"
				variant="ghost"
				className="mobile-back-to-list-btn !min-h-[44px] !h-11 !px-3"
				onClick={onBackToList}
				leftIcon={<ArrowLeft className="w-4 h-4 shrink-0" aria-hidden="true" />}
				aria-label="Вернуться к списку пациентов"
			>
				<span>Назад</span>
			</DenteButton>
			{selectedPatient && (
				<div className="flex items-center gap-1.5 flex-wrap shrink-0">
					<DenteButton
						type="button"
						variant="primary"
						size="sm"
						onClick={onOpenVisit}
						leftIcon={<Stethoscope className="w-4 h-4 shrink-0" aria-hidden="true" />}
						title="Открыть приём"
						data-testid="patient-mobile-header-open-visit-btn"
					>
						<span>Приём</span>
					</DenteButton>
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						onClick={() => void printBlankMedicalContract(selectedPatient)}
						leftIcon={<FileText className="w-4 h-4 shrink-0" aria-hidden="true" />}
						title="Распечатать бланк договора"
						data-testid="patient-mobile-header-print-contract-btn"
					>
						<span>Договор</span>
					</DenteButton>
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						onClick={() => void printBlankMedicalConsent(selectedPatient)}
						leftIcon={<ShieldCheck className="w-4 h-4 shrink-0" aria-hidden="true" />}
						title="Распечатать бланк согласия на лечение"
						data-testid="patient-mobile-header-print-consent-btn"
					>
						<span>Согласие</span>
					</DenteButton>
				</div>
			)}
		</div>
	);
}
