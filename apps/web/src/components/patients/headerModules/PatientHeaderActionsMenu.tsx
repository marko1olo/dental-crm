import { Archive, CreditCard, Edit3, FileText, GitMerge, HeartPulse, MessageSquare, Printer, Sparkles, UserCheck } from "lucide-react";
import React from "react";
import { usePatientStore } from "../../../store/patientStore";
import { openWhatsAppChat } from "../../../store/telephonyStore";
import { showToast } from "../../GlobalToast";
import { printBlankMedicalConsent, printBlankMedicalContract } from "../blankContractPrint";
import type { Patient } from "@dental/shared";
import type { PatientHeaderRecord } from "./patientHeaderTypes";
import { emitClinicEvent } from "../../../lib/clinicEventBus";
import { useUiSurfaceStore } from "../../../store/uiSurfaceStore";
import { DenteButton } from "../../ui";
import { buildPatientWhatsAppGreeting } from "../mobileProfile/MobilePatientCommGrid";

export interface PatientHeaderActionsMenuProps {
	readonly resolvedPatient: PatientHeaderRecord | Patient | null | undefined;
	readonly fullName: string;
	readonly phone: string;
	readonly clinicLegalName?: string | undefined;
	readonly onOpenAnamnesis?: (() => void) | undefined;
	readonly onEditPatient?: (() => void) | undefined;
	readonly onOpenFamilyWallet: () => void;
	readonly onClose: () => void;
}

export const PatientHeaderActionsMenu: React.FC<PatientHeaderActionsMenuProps> = ({
	resolvedPatient, fullName, phone, clinicLegalName, onOpenAnamnesis, onEditPatient, onOpenFamilyWallet, onClose,
}) => {
	const pid = resolvedPatient?.id;
	const openPlan = () => { onClose(); emitClinicEvent("desktop:open-treatment-plan", { patientId: pid }); showToast(`План лечения: ${fullName}`, "info"); };
	const printCard = () => { onClose(); window.print(); showToast("Печать карты", "info"); };
	const openCash = () => { onClose(); if (pid) usePatientStore.getState().setSelectedPatientId(pid); emitClinicEvent("cashbox:open", { mode: "checkout", patientId: pid, patientName: fullName, patientPhone: resolvedPatient?.phone }); };
	const mergeDuplicates = () => {
		onClose();
		useUiSurfaceStore.getState().openPrimaryModal("duplicate_merge", { patientId: pid });
	};
	const openArchivePanel = () => {
		onClose();
		emitClinicEvent("patient:open-archive-panel", { patientId: pid });
	};
	const sendWhatsApp = () => {
		onClose();
		openWhatsAppChat(phone, buildPatientWhatsAppGreeting(fullName, clinicLegalName));
	};

	const items = [
		{ testId: "header-treatment-plan-btn", Icon: Sparkles, cls: "text-teal-600 dark:text-teal-400", label: "План лечения", action: openPlan },
		{ testId: "header-export-043u-btn", Icon: Printer, cls: "text-teal-600 dark:text-teal-400", label: "Печать карты", action: printCard },
		{ testId: "header-finance-btn", Icon: CreditCard, cls: "text-emerald-600", label: "Принять оплату (Касса)", action: openCash },
		{ testId: "header-family-balance-btn", Icon: UserCheck, cls: "text-indigo-600", label: "Семейный баланс", action: () => { onClose(); onOpenFamilyWallet(); } },
		{ testId: "header-print-blank-contract-btn", Icon: FileText, cls: "text-amber-600", label: "Печать бланка договора", action: () => { onClose(); void printBlankMedicalContract(resolvedPatient, { clinicName: clinicLegalName }); } },
		{ testId: "header-print-blank-consent-btn", Icon: FileText, cls: "text-teal-600", label: "Печать согласия на лечение", action: () => { onClose(); void printBlankMedicalConsent(resolvedPatient, { clinicName: clinicLegalName }); } },
		...(onOpenAnamnesis ? [{ testId: "header-anamnesis-btn", Icon: HeartPulse, cls: "text-rose-500", label: "Анамнез", action: () => { onClose(); onOpenAnamnesis(); } }] : []),
		{ testId: "header-merge-duplicates-btn", Icon: GitMerge, cls: "text-indigo-600 dark:text-indigo-400", label: "Объединить дубликаты", action: mergeDuplicates },
		...(phone ? [{ testId: "header-whatsapp-btn", Icon: MessageSquare, cls: "text-emerald-600 dark:text-emerald-400", label: "WhatsApp", action: sendWhatsApp }] : []),
		...(onEditPatient ? [{ testId: "header-edit-patient-btn", Icon: Edit3, cls: "text-[var(--muted)]", label: "Изменить", action: () => { onClose(); onEditPatient(); } }] : []),
		{ testId: "header-archive-btn", Icon: Archive, cls: "text-rose-500", label: "Отправить в архив", action: openArchivePanel },
	];

	return (
		<div className="absolute right-0 top-full mt-1.5 w-64 p-1.5 rounded-xl bg-[var(--paper)] border border-[var(--line)] shadow-xl z-50 flex flex-col gap-0.5 text-xs animate-in fade-in zoom-95 duration-100" data-testid="header-actions-menu-popover">
			{items.map((it) => (
				<DenteButton key={it.testId} type="button" variant="ghost" size="sm" onClick={it.action} data-testid={it.testId} className="w-full px-2.5 font-medium justify-start gap-2 text-left" leftIcon={<it.Icon size={14} className={`${it.cls} shrink-0`} />}>
					<span className="truncate">{it.label}</span>
				</DenteButton>
			))}
		</div>
	);
};
