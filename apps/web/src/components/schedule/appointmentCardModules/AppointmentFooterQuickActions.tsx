import { CreditCard, Stethoscope, UserCheck } from "lucide-react";
import React from "react";
import { playIntercomChime } from "../../../lib/intercomSound";
import { resolveClinicMode } from "../../../lib/clinicCapabilities";
import { useAppStore } from "../../../store/appStore";
import { usePatientStore } from "../../../store/patientStore";
import { useSettingsStore } from "../../../store/settingsStore";
import { getFilteredAppViews } from "../../../utils/routeUtils";
import { showToast } from "../../GlobalToast";
import { DenteButton } from "../../ui";
import {
	formatDoctorShortName,
	getCanonicalScheduleQuickAction,
} from "../appointmentCardHelpers";
import type { AppointmentQuickActionsMenuProps } from "./appointmentCardTypes";
import { triggerAppointmentCheckout } from "./appointmentCheckoutHelper";

export const AppointmentFooterQuickActions: React.FC<
	AppointmentQuickActionsMenuProps
> = (props) => {
	const { appointment: a, pName, patObj, docObj, leftSlot, onQuickStatusChange } = props;
	const selectedWorkspaceRole = useAppStore((s) => s.selectedWorkspaceRole);
	const dashboardMode = useAppStore((s) => s.dashboard?.clinicSettings?.profile?.mode);
	const storeClinicMode = useSettingsStore((s) => s.clinicMode);
	const effectiveClinicMode = resolveClinicMode(dashboardMode) ?? storeClinicMode;
	const canOpenFinance = getFilteredAppViews(selectedWorkspaceRole, {
		clinicMode: effectiveClinicMode,
	}).includes("finance");

	const handleCheckoutClick = (e: React.MouseEvent) => {
		e.stopPropagation();
		triggerAppointmentCheckout(a, pName, patObj?.phone, patObj?.id);
	};

	const handleArrivedClick = (e: React.MouseEvent) => {
		e.stopPropagation();
		if (onQuickStatusChange) onQuickStatusChange(a.id, "arrived");
		playIntercomChime("urgent");
		showToast(`Пациент «${pName}» прибыл в холл`, "info");
	};

	const handleOpenVisitClick = (e: React.MouseEvent) => {
		e.stopPropagation();
		const patientId = a.patientId || patObj?.id;
		if (patientId) usePatientStore.getState().setSelectedPatientId(patientId);
		if (a.status !== "in_treatment" && a.status !== "completed") {
			if (onQuickStatusChange) onQuickStatusChange(a.id, "in_treatment");
		}
		useAppStore.getState().setCurrentView("visit");
		if (typeof window !== "undefined") window.location.hash = "#visit";
		showToast(`Открыт приём: ${pName}`, "info");
	};

	const uniformBtnClass =
		"px-2 text-[11.5px] font-medium rounded-md border border-[var(--line)] bg-[var(--paper-soft)] hover:bg-[var(--paper)] hover:border-[var(--primary)]/60 text-[var(--ink)] hover:text-[var(--primary)] shrink-0 transition-colors";
	const uniformBtnStyle: React.CSSProperties = {
		height: "32px",
		minHeight: "32px",
		maxHeight: "32px",
		padding: "0 8px",
	};

	const quickAction = getCanonicalScheduleQuickAction(a.status, canOpenFinance);

	const actionBtn =
		quickAction.kind === "pay" ? (
			<DenteButton
				variant="secondary"
				size="sm"
				onClick={handleCheckoutClick}
				className={`appointment-action-pay ${uniformBtnClass}`}
				style={uniformBtnStyle}
				title={`${quickAction.title}: ${pName}`}
				aria-label={`${quickAction.title} ${pName}`}
				data-testid={`appointment-action-pay-${a.id}`}
				leftIcon={<CreditCard />}
			>
				{quickAction.label}
			</DenteButton>
		) : quickAction.kind === "arrived" ? (
			<DenteButton
				variant="secondary"
				size="sm"
				onClick={handleArrivedClick}
				className={`appointment-action-arrived ${uniformBtnClass}`}
				style={uniformBtnStyle}
				title={`${quickAction.title}: ${pName}`}
				aria-label={`${quickAction.title} ${pName}`}
				data-testid={`appointment-action-arrived-${a.id}`}
				leftIcon={<UserCheck />}
			>
				{quickAction.label}
			</DenteButton>
		) : quickAction.kind === "start_visit" || quickAction.kind === "visit" ? (
			<DenteButton
				variant="secondary"
				size="sm"
				onClick={handleOpenVisitClick}
				className={`appointment-action-visit ${uniformBtnClass}`}
				style={uniformBtnStyle}
				title={`${quickAction.title}: ${pName}`}
				aria-label={`${quickAction.title} ${pName}`}
				data-testid={`appointment-action-start-${a.id}`}
				leftIcon={<Stethoscope />}
			>
				{quickAction.label}
			</DenteButton>
		) : null;

	return (
		<div
			className="appointment-card-row-footer flex items-center justify-between gap-1.5 w-full min-w-0"
			data-testid={`appointment-card-footer-${a.id}`}
		>
			<div className="flex items-center gap-1.5 text-[12px] text-[var(--muted)] font-normal min-w-0 flex-1 overflow-hidden">
				{leftSlot ??
					(docObj ? (
						<span className="truncate whitespace-nowrap" title={`Врач: ${docObj.fullName}`}>
							{formatDoctorShortName(docObj.fullName)}
						</span>
					) : null)}
			</div>

			{actionBtn}
		</div>
	);
};
