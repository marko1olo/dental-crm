import { CreditCard, FileText, UserCheck } from "lucide-react";
import React from "react";
import { resolveClinicMode } from "../../../lib/clinicCapabilities";
import { useAppStore } from "../../../store/appStore";
import { usePatientStore } from "../../../store/patientStore";
import { useSettingsStore } from "../../../store/settingsStore";
import { getFilteredAppViews } from "../../../utils/routeUtils";
import { showToast } from "../../GlobalToast";
import { DenteButton } from "../../ui";
import { formatDoctorShortName } from "../appointmentCardHelpers";
import type { AppointmentQuickActionsMenuProps } from "./appointmentCardTypes";
import { triggerAppointmentCheckout } from "./appointmentCheckoutHelper";

export const AppointmentFooterQuickActions: React.FC<
	AppointmentQuickActionsMenuProps
> = (props) => {
	const { appointment: a, pName, patObj, docObj, onQuickStatusChange } = props;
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

	return (
		<div
			className="appointment-card-row-footer flex items-center justify-between gap-1 w-full min-w-0 pt-1 border-t border-[var(--line)]/50 mt-auto"
			data-testid={`appointment-card-footer-${a.id}`}
		>
			<div className="flex items-center gap-1 text-[11px] text-[var(--muted)] font-medium min-w-0 flex-1 overflow-hidden">
				{docObj && (
					<span
						className="truncate flex items-center gap-1 text-[var(--ink)] opacity-90 min-w-0 flex-1"
						title={`Врач: ${docObj.fullName}`}
					>
						<UserCheck
							size={10}
							className="shrink-0 text-[var(--teal)] opacity-70"
						/>
						<span className="truncate whitespace-nowrap">
							{formatDoctorShortName(docObj.fullName)}
						</span>
					</span>
				)}
			</div>

			{a.status === "completed" && canOpenFinance ? (
				<DenteButton
					variant="secondary"
					size="sm"
					onClick={handleCheckoutClick}
					className="appointment-action-pay h-[26px] min-h-[26px] px-2 text-[11px] shrink-0"
					title={`К оплате на кассе: ${pName}`}
					aria-label={`К оплате на кассе ${pName}`}
					data-testid={`appointment-action-pay-${a.id}`}
					leftIcon={<CreditCard />}
				>
					К оплате
				</DenteButton>
			) : (
				<DenteButton
					variant="secondary"
					size="sm"
					onClick={handleOpenVisitClick}
					className="appointment-action-visit h-[26px] min-h-[26px] px-2 text-[11px] border-[var(--primary)]/40 bg-[var(--primary-soft)] text-[var(--primary)] shrink-0"
					title={`Открыть приём: ${pName}`}
					aria-label={`Открыть приём ${pName}`}
					data-testid={`appointment-action-start-${a.id}`}
					leftIcon={<FileText />}
				>
					В приём
				</DenteButton>
			)}
		</div>
	);
};
