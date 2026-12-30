import React from "react";
import { Bell, Calendar, ClipboardCheck, Printer, RotateCcw } from "lucide-react";
import { useTranslation } from "../../../i18n";
import { emitClinicEvent } from "../../../lib/clinicEventBus";
import { useModalOrchestratorStore } from "../../../store/modalOrchestratorStore";
import { DenteButton } from "../../ui";

export interface DoctorShiftActionsDropdownProps {
	readonly onPrintPreliminaryReport?: (() => void) | undefined;
	readonly onCallAssistant?: (() => void) | undefined;
	readonly onOpenT13Timesheet?: (() => void) | undefined;
	readonly onClose: () => void;
}

export const DoctorShiftActionsDropdown: React.FC<DoctorShiftActionsDropdownProps> = ({
	onPrintPreliminaryReport,
	onCallAssistant,
	onOpenT13Timesheet,
	onClose,
}) => {
	const { t } = useTranslation("nav");
	return (
	<div
		role="menu"
		aria-orientation="vertical"
		style={{
			position: "absolute",
			top: "calc(100% + 4px)",
			insetInlineEnd: 0,
			zIndex: 40,
			minWidth: "210px",
			background: "var(--paper)",
			border: "1px solid var(--line)",
			borderRadius: "10px",
			boxShadow: "var(--shadow-2, 0 8px 24px rgba(0,0,0,0.12))",
			padding: "4px",
			display: "flex",
			flexDirection: "column",
			gap: "2px",
		}}
		data-testid="shift-actions-menu-dropdown"
	>
		{onPrintPreliminaryReport && (
			<DenteButton
				type="button"
				variant="ghost"
				size="sm"
				role="menuitem"
				onClick={() => { onClose(); onPrintPreliminaryReport(); }}
				className="!w-full !justify-start !px-2.5"
				data-testid="shift-action-print-report"
				leftIcon={<Printer className="w-4 h-4 shrink-0" />}
			>
				<span>{t("nav.shiftActionPrintReport")}</span>
			</DenteButton>
		)}
		{onCallAssistant && (
			<DenteButton
				type="button"
				variant="ghost"
				size="sm"
				role="menuitem"
				onClick={() => { onClose(); onCallAssistant(); }}
				className="!w-full !justify-start !px-2.5"
				data-testid="shift-action-call-assistant"
				leftIcon={<Bell className="w-4 h-4 text-[var(--warn-fg,#c2410c)] shrink-0" />}
			>
				<span>{t("nav.shiftActionCallAssistant")}</span>
			</DenteButton>
		)}
		{onOpenT13Timesheet && (
			<DenteButton
				type="button"
				variant="ghost"
				size="sm"
				role="menuitem"
				onClick={() => { onClose(); onOpenT13Timesheet(); }}
				className="!w-full !justify-start !px-2.5"
				data-testid="shift-action-timesheet"
				data-alias="shift-action-t13"
				aria-label={t("nav.shiftActionTimesheet")}
				leftIcon={<Calendar className="w-4 h-4 text-[var(--primary-text)] shrink-0" />}
			>
				<span>{t("nav.shiftActionTimesheet")}</span>
			</DenteButton>
		)}
		<DenteButton
			type="button"
			variant="ghost"
			size="sm"
			role="menuitem"
			onClick={() => {
				onClose();
				useModalOrchestratorStore.getState().open({ kind: "clinical_tasks" });
			}}
			className="!w-full !justify-start !px-2.5"
			data-testid="shift-action-clinical-tasks"
			leftIcon={<ClipboardCheck className="w-4 h-4 text-[var(--primary-text)] shrink-0" />}
		>
			<span>{t("nav.shiftActionClinicalTasks")}</span>
		</DenteButton>
		<DenteButton
			type="button"
			variant="ghost"
			size="sm"
			role="menuitem"
			onClick={() => {
				onClose();
				emitClinicEvent("patient:open-recalls-hub");
			}}
			className="!w-full !justify-start !px-2.5"
			data-testid="shift-action-recalls-hub"
			leftIcon={<RotateCcw className="w-4 h-4 text-[var(--primary-text)] shrink-0" />}
		>
			<span>{t("nav.shiftActionRecallsHub")}</span>
		</DenteButton>
	</div>
	);
};
