import React from "react";
import { Archive, CalendarCheck, Check, Edit3, FileText, Gift, GitMerge, Save, ShieldCheck, Users } from "lucide-react";
import type { Patient } from "@dental/shared";
import { printBlankMedicalConsent, printBlankMedicalContract } from "../blankContractPrint";
import type { PatientHeaderRecord } from "../headerModules/patientHeaderTypes";
import { emitClinicEvent } from "../../../lib/clinicEventBus";
import { useUiSurfaceStore } from "../../../store/uiSurfaceStore";
import { DenteButton, DenteDropdownMenu } from "../../ui";

export interface PatientTopHeaderMenuProps {
	readonly selectedPatient: PatientHeaderRecord | Patient | null | undefined;
	readonly open?: boolean | undefined;
	readonly trigger?: React.ReactNode | undefined;
	readonly onClose: () => void;
	readonly onSave: () => void;
	readonly onOpenCard: () => void;
	readonly onOpenLoyalty: () => void;
	readonly onSomaticNorm: () => void;
}

export function PatientTopHeaderMenu({
	selectedPatient,
	open,
	trigger,
	onClose,
	onSave,
	onOpenCard,
	onOpenLoyalty,
	onSomaticNorm,
}: PatientTopHeaderMenuProps) {
	const menuOpen = trigger ? open : (open ?? true);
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

	const handleArchive = () => {
		onClose();
		emitClinicEvent("patient:open-archive-panel", { patientId: selectedPatient?.id });
	};

	const menuItems = [
		{
			id: "save-core",
			label: "Сохранить изменения",
			testId: "patient-core-save-btn",
			icon: <Save size={14} className="text-[var(--teal-text)] shrink-0" />,
			onSelect: onSave,
		},
		{
			id: "somatic-norm",
			label: "Соматически здоров (норма)",
			testId: "patient-card-somatic-norm-btn",
			icon: <Check size={14} className="text-[var(--ok-fg)] shrink-0" />,
			onSelect: onSomaticNorm,
		},
		{
			id: "edit-card",
			label: "Медицинская карта приёма",
			testId: "header-edit-patient-btn",
			icon: <Edit3 size={14} className="text-[var(--teal-text)] shrink-0" />,
			onSelect: onOpenCard,
		},
		{
			id: "loyalty",
			label: "Программа лояльности",
			icon: <Gift size={14} className="text-[var(--warn-fg)] shrink-0" />,
			onSelect: onOpenLoyalty,
		},
		{
			id: "family-wallet",
			label: "Семейный счёт и баланс",
			testId: "header-open-family-btn",
			icon: <Users size={14} className="text-[var(--info-fg)] shrink-0" />,
			onSelect: handleOpenFamily,
		},
		{
			id: "recalls",
			label: "Плановые профосмотры",
			testId: "header-open-recalls-btn",
			icon: <CalendarCheck size={14} className="text-[var(--primary-text)] shrink-0" />,
			onSelect: () => emitClinicEvent("patient:open-recalls-hub", { patientId: selectedPatient?.id }),
		},
		{
			id: "print-contract",
			label: "Печать договора",
			testId: "header-print-blank-contract-btn",
			dividerBefore: true,
			icon: <FileText size={14} className="text-[var(--muted)] shrink-0" />,
			onSelect: () => void printBlankMedicalContract(selectedPatient),
		},
		{
			id: "print-consent",
			label: "Печать согласия на лечение",
			testId: "header-print-blank-consent-btn",
			icon: <ShieldCheck size={14} className="text-[var(--muted)] shrink-0" />,
			onSelect: () => void printBlankMedicalConsent(selectedPatient),
		},
		{
			id: "merge-duplicates",
			label: "Объединить дубликаты",
			testId: "header-merge-duplicates-btn",
			dividerBefore: true,
			icon: <GitMerge size={14} className="text-[var(--info-fg)] shrink-0" />,
			onSelect: handleOpenDuplicateMerge,
		},
		{
			id: "archive",
			label: "Отправить в архив",
			testId: "header-archive-btn",
			destructive: true,
			icon: <Archive size={14} className="text-[var(--bad-fg)] shrink-0" />,
			onSelect: handleArchive,
		},
	];

	if (!trigger && menuOpen && typeof document === "undefined") {
		return (
			<div
				role="menu"
				data-testid="header-actions-menu-popover"
				className="w-60 p-1.5 rounded-xl bg-[var(--paper-strong)] border border-[var(--line)] shadow-lg flex flex-col gap-0.5 text-xs"
			>
				{menuItems.map((item) => (
					<React.Fragment key={item.id}>
						{item.dividerBefore ? <div role="separator" className="my-1 border-t border-[var(--line)]" /> : null}
						<DenteButton
							type="button"
							variant="ghost"
							size="sm"
							role="menuitem"
							data-testid={item.testId}
							onClick={() => {
								onClose();
								item.onSelect();
							}}
							leftIcon={item.icon}
							className={`w-full min-h-[44px] md:min-h-[36px] justify-start text-left font-medium text-xs gap-2 ${
								item.destructive ? "text-[var(--bad-fg)] hover:bg-[var(--bad-bg)]" : ""
							}`}
						>
							{item.label}
						</DenteButton>
					</React.Fragment>
				))}
			</div>
		);
	}

	return (
		<DenteDropdownMenu
			open={menuOpen}
			onOpenChange={(next) => {
				if (!next) onClose();
			}}
			align="end"
			title="Действия с картой"
			testId="header-actions-menu-popover"
			trigger={trigger ?? <span className="sr-only" aria-hidden="true" />}
			items={menuItems}
		/>
	);
}
