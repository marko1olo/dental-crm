import React, { useEffect, useRef } from "react";
import { Archive, CalendarCheck, Check, Edit3, FileText, Gift, GitMerge, Save, ShieldCheck, Users } from "lucide-react";
import type { Patient } from "@dental/shared";
import { printBlankMedicalConsent, printBlankMedicalContract } from "../blankContractPrint";
import type { PatientHeaderRecord } from "../headerModules/patientHeaderTypes";
import { emitClinicEvent } from "../../../lib/clinicEventBus";
import { useUiSurfaceStore } from "../../../store/uiSurfaceStore";
import { DenteButton } from "../../ui";

export interface PatientTopHeaderMenuProps {
	readonly selectedPatient: PatientHeaderRecord | Patient | null | undefined;
	readonly onClose: () => void;
	readonly onSave: () => void;
	readonly onOpenCard: () => void;
	readonly onOpenLoyalty: () => void;
	readonly onSomaticNorm: () => void;
}

export function PatientTopHeaderMenu({
	selectedPatient,
	onClose,
	onSave,
	onOpenCard,
	onOpenLoyalty,
	onSomaticNorm,
}: PatientTopHeaderMenuProps) {
	const ref = useRef<HTMLDivElement>(null);

	useEffect(() => {
		const handleOutside = (e: MouseEvent) => {
			if (ref.current && e.target instanceof Node && !ref.current.contains(e.target)) onClose();
		};
		document.addEventListener("mousedown", handleOutside);
		return () => document.removeEventListener("mousedown", handleOutside);
	}, [onClose]);

	const handleOpenFamily = () => {
		onClose();
		if (selectedPatient?.id) {
			emitClinicEvent("patient:open-family-wallet", { patientId: selectedPatient.id });
		}
	};

	const handleOpenDuplicateMerge = () => {
		onClose();
		useUiSurfaceStore
			.getState()
			.openPrimaryModal("duplicate_merge", { patientId: selectedPatient?.id });
	};

	const handleOpenArchivePanel = () => {
		onClose();
		emitClinicEvent("patient:open-archive-panel", { patientId: selectedPatient?.id });
	};

	const itemCls = "w-full px-2.5 py-2.5 min-h-[44px] sm:min-h-[36px] sm:py-2 justify-start text-left font-semibold text-xs gap-2";

	return (
		<div
			ref={ref}
			className="absolute right-0 top-full mt-1.5 w-60 p-1.5 rounded-xl bg-[var(--paper)] border border-[var(--line)] shadow-xl z-50 flex flex-col gap-0.5 text-xs animate-in fade-in zoom-in-95 duration-100"
			data-testid="header-actions-menu-popover"
		>
			<DenteButton type="button" variant="ghost" onClick={() => { onClose(); onSave(); }} className={itemCls} data-testid="patient-core-save-btn" leftIcon={<Save size={13} className="text-[var(--teal-text)] shrink-0" />}>
				<span>Сохранить изменения</span>
			</DenteButton>
			<DenteButton type="button" variant="ghost" onClick={() => { onClose(); onSomaticNorm(); }} className={itemCls} data-testid="patient-card-somatic-norm-btn" leftIcon={<Check size={13} className="text-emerald-600 dark:text-emerald-400 shrink-0" />}>
				<span>✓ Соматически здоров (Норма)</span>
			</DenteButton>
			<DenteButton type="button" variant="ghost" onClick={() => { onClose(); onOpenCard(); }} className={itemCls} data-testid="header-edit-patient-btn" leftIcon={<Edit3 size={13} className="text-[var(--teal-text)] shrink-0" />}>
				<span>Медицинская карта приёма</span>
			</DenteButton>
			<DenteButton type="button" variant="ghost" onClick={() => { onClose(); onOpenLoyalty(); }} className={itemCls} leftIcon={<Gift size={13} className="text-amber-500 shrink-0" />}>
				<span>Программа лояльности</span>
			</DenteButton>
			<DenteButton type="button" variant="ghost" onClick={handleOpenFamily} className={itemCls} data-testid="header-open-family-btn" leftIcon={<Users size={13} className="text-indigo-500 shrink-0" />}>
				<span>Семейный счёт и баланс</span>
			</DenteButton>
			<DenteButton
				type="button"
				variant="ghost"
				onClick={() => {
					onClose();
					emitClinicEvent("patient:open-recalls-hub", { patientId: selectedPatient?.id });
				}}
				className={itemCls}
				data-testid="header-open-recalls-btn"
				leftIcon={<CalendarCheck size={13} className="text-[var(--primary-text)] shrink-0" />}
			>
				<span>Плановые профосмотры</span>
			</DenteButton>
			<div className="h-px bg-[var(--line)] my-0.5" />
			<DenteButton type="button" variant="ghost" onClick={() => { onClose(); void printBlankMedicalContract(selectedPatient); }} className={itemCls} data-testid="header-print-blank-contract-btn" leftIcon={<FileText size={13} className="text-[var(--muted)] shrink-0" />}>
				<span>Печать договора</span>
			</DenteButton>
			<DenteButton type="button" variant="ghost" onClick={() => { onClose(); void printBlankMedicalConsent(selectedPatient); }} className={itemCls} data-testid="header-print-blank-consent-btn" leftIcon={<ShieldCheck size={13} className="text-[var(--muted)] shrink-0" />}>
				<span>Печать согласия на лечение</span>
			</DenteButton>
			<div className="h-px bg-[var(--line)] my-0.5" />
			<DenteButton type="button" variant="ghost" onClick={handleOpenDuplicateMerge} className={itemCls} data-testid="header-merge-duplicates-btn" leftIcon={<GitMerge size={13} className="text-indigo-600 dark:text-indigo-400 shrink-0" />}>
				<span>Объединить дубликаты</span>
			</DenteButton>
			<DenteButton type="button" variant="ghost" onClick={handleOpenArchivePanel} className={itemCls} data-testid="header-archive-btn" leftIcon={<Archive size={13} className="text-rose-500 shrink-0" />}>
				<span>Отправить в архив</span>
			</DenteButton>
		</div>
	);
}
