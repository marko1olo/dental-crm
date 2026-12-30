import React from "react";
import type { Patient } from "@dental/shared";
import { FileText, Printer, Receipt, ShieldCheck, Users } from "lucide-react";
import { DenteButton } from "../../../ui";
import { printBlankMedicalConsent, printBlankMedicalContract } from "../../blankContractPrint";
import type { FastPrintDocType } from "../../../documents/FastClinicalPrintEngine";

interface PatientDocumentsBlanksMenuProps {
	patient: Patient;
	onClose: () => void;
	onPrintOutpatientCard?: (() => void) | undefined;
	onOpenFastPrint: (docType: FastPrintDocType) => void;
	onOpenTaxCert?: ((tab?: "form" | "checks" | "family" | "xml" | "registry") => void) | undefined;
}

export const PatientDocumentsBlanksMenu: React.FC<PatientDocumentsBlanksMenuProps> = ({
	patient, onClose, onPrintOutpatientCard, onOpenFastPrint, onOpenTaxCert,
}) => {
	const menuBtnCls = "w-full px-2.5 justify-start text-left text-xs font-medium hover:text-[var(--primary-text)] gap-2";

	return (
		<div
			className="absolute right-0 top-full mt-1.5 z-50 min-w-[230px] p-1.5 rounded-xl bg-[var(--paper)] border border-[var(--line)] shadow-xl animate-in fade-in zoom-in-95"
			data-testid="menu-print-blanks-dropdown"
		>
			<DenteButton
				type="button"
				variant="ghost"
				size="sm"
				onClick={() => { onClose(); void printBlankMedicalContract(patient); }}
				className={menuBtnCls}
				data-testid="btn-print-blank-contract"
				leftIcon={<FileText size={13} className="text-[var(--primary-text)] shrink-0" />}
			>
				<span className="truncate">Бланк договора</span>
			</DenteButton>
			<DenteButton
				type="button"
				variant="ghost"
				size="sm"
				onClick={() => { onClose(); void printBlankMedicalConsent(patient); }}
				className={menuBtnCls}
				data-testid="btn-print-blank-consent"
				leftIcon={<ShieldCheck size={13} className="text-[var(--primary-text)] shrink-0" />}
			>
				<span className="truncate">Бланк согласия на лечение</span>
			</DenteButton>
			<DenteButton
				type="button"
				variant="ghost"
				size="sm"
				onClick={() => { onClose(); onOpenFastPrint("clinical_protocol_entry"); }}
				className={menuBtnCls}
				data-testid="btn-patient-print-insert"
				leftIcon={<Printer size={13} className="text-[var(--primary-text)] shrink-0" />}
			>
				<span className="truncate">Вкладыш в амбулаторную карту</span>
			</DenteButton>
			<DenteButton
				type="button"
				variant="ghost"
				size="sm"
				onClick={() => {
					onClose();
					if (onPrintOutpatientCard) onPrintOutpatientCard();
					else onOpenFastPrint("medical_card");
				}}
				className={menuBtnCls}
				data-testid="btn-print-outpatient-card"
				leftIcon={<FileText size={13} className="text-[var(--primary-text)] shrink-0" />}
			>
				<span className="truncate">Выписка из карты</span>
			</DenteButton>
			<DenteButton
				type="button"
				variant="ghost"
				size="sm"
				onClick={() => {
					onClose();
					if (onOpenTaxCert) onOpenTaxCert("form");
					else onOpenFastPrint("act_and_receipt");
				}}
				className={menuBtnCls}
				data-testid="btn-print-tax-certificate"
				leftIcon={<Receipt size={13} className="text-[var(--primary-text)] shrink-0" />}
			>
				<span className="truncate">Справка для налогового вычета (13% НДФЛ)</span>
			</DenteButton>
			{Boolean(patient.familyGroupId) && (
				<DenteButton
					type="button"
					variant="ghost"
					size="sm"
					onClick={() => {
						onClose();
						if (onOpenTaxCert) onOpenTaxCert("family");
						else onOpenFastPrint("act_and_receipt");
					}}
					className={menuBtnCls}
					data-testid="btn-print-family-tax-certificates"
					leftIcon={<Users size={13} className="text-[var(--primary-text)] shrink-0" />}
				>
					<span className="truncate">Семейный пакет вычетов (13% НДФЛ)</span>
				</DenteButton>
			)}
		</div>
	);
};
