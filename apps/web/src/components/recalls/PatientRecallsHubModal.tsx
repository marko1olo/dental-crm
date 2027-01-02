import type React from "react";
import { useOptionalAppLogicContext } from "../../contexts/AppLogicContext";
import { navigateClinicHash } from "../../router/hashRouteBus";
import { useAppStore } from "../../store/appStore";
import { isDemoShowcaseMode } from "../../utils/demoModeEngine";
import { countLabel } from "../../lib/russianPlural";
import { ResponsiveModalSurface } from "../ui/ResponsiveModalSurface";
import { mapRecallCandidateToRecord } from "./recallCandidateAdapter";
import { useRecallHubState } from "./useRecallHubState";
import { useRecallHubActions } from "./useRecallHubActions";
import { RecallHubHeader, RecallHubTabSwitcher } from "./RecallHubHeader";
import { RecallCycleSegmentedBar } from "./RecallCycleSegmentedBar";
import { PatientRecallsHubTabRouter } from "./PatientRecallsHubTabRouter";
import type { PatientRecallRecord, RecallContactStatus } from "./patientRecallEngine";
import "./recalls.css";

export { mapRecallCandidateToRecord };

export interface PatientRecallsHubModalProps {
	readonly isOpen?: boolean;
	readonly onClose?: () => void;
	readonly clinicName?: string;
	readonly initialCandidates?: readonly PatientRecallRecord[];
	readonly onBookAppointment?: (candidate: PatientRecallRecord) => void;
	readonly onSendWhatsApp?: (c: PatientRecallRecord, m: string) => Promise<void> | void;
	readonly onSendTelegram?: (c: PatientRecallRecord, m: string) => Promise<void> | void;
	readonly onStatusChange?: (id: string, s: RecallContactStatus) => void;
	readonly embedded?: boolean;
}

export function resolveRecallClinicName(params: {
	readonly clinicName?: string | undefined;
	readonly profileClinicName?: string | undefined;
	readonly dashboardClinicName?: string | undefined;
	readonly isDemo?: boolean | undefined;
}): string {
	const demo = params.isDemo ?? isDemoShowcaseMode();
	return (
		params.clinicName?.trim() ||
		params.profileClinicName?.trim() ||
		params.dashboardClinicName?.trim() ||
		(demo ? "Клиника ДЕНТЕ" : "")
	);
}

export const PatientRecallsHubModal: React.FC<PatientRecallsHubModalProps> = ({
	isOpen = true,
	onClose,
	clinicName,
	initialCandidates,
	onBookAppointment,
	onSendWhatsApp,
	onSendTelegram,
	onStatusChange,
	embedded = false,
}) => {
	const appLogic = useOptionalAppLogicContext();
	const effectiveClinicName = resolveRecallClinicName({
		clinicName,
		profileClinicName: appLogic?.dashboard?.clinicSettings?.profile?.clinicName,
		dashboardClinicName: appLogic?.dashboard?.clinicName,
	});
	const hub = useRecallHubState(isOpen, initialCandidates ?? []);
	const actions = useRecallHubActions({
		clinicName: effectiveClinicName,
		candidates: hub.candidates,
		setCandidates: hub.setCandidates,
		setStatusNotice: hub.setStatusNotice,
		setActivePreviewCandidate: hub.setActivePreviewCandidate,
		setBookingSlot: hub.setBookingSlot,
		onStatusChange,
		onBookAppointment,
		onSendWhatsApp,
		onSendTelegram,
		authHeaders: appLogic?.auth ? appLogic.auth.denteClinicalMutationHeaders() : undefined,
	});

	if (!isOpen) return null;

	const handleClose = () => {
		onClose?.();
	};

	const handleOpenSchedule = () => {
		useAppStore.getState().setCurrentView("schedule");
		navigateClinicHash({ view: "schedule" });
		onClose?.();
	};

	const isEmptyQueue = hub.candidates.length === 0;

	const innerBody = (
		<>
			{!isEmptyQueue ? (
				<RecallCycleSegmentedBar selectedCycle={hub.selectedCycle} onSelectedCycleChange={hub.setSelectedCycle} />
			) : null}

			<main className={`recall-content-area${isEmptyQueue ? " recall-content-area--empty" : ""}`}>
				<PatientRecallsHubTabRouter
					activeTab={hub.activeTab}
					candidates={hub.candidates}
					filteredCandidates={hub.filteredCandidates}
					activeScriptCandidateId={hub.activeScriptCandidate?.id ?? null}
					uniqueDoctors={hub.uniqueDoctors}
					selectedDoctorId={hub.selectedDoctorId}
					onDoctorChange={hub.setSelectedDoctorId}
					selectedPeriod={hub.selectedPeriod}
					onPeriodChange={hub.setSelectedPeriod}
					selectedWorkflowStatus={hub.selectedWorkflowStatus}
					onStatusChangeFilter={hub.setSelectedWorkflowStatus}
					statusCounts={hub.statusCounts}
					selectedTaskCallType={hub.selectedTaskCallType}
					onSelectTaskCallType={hub.setSelectedTaskCallType}
					activeTaskCallScriptType={hub.activeTaskCallScriptType}
					onToggleTaskCallScriptType={hub.setActiveTaskCallScriptType}
					searchQuery={hub.searchQuery}
					onSearchChange={hub.setSearchQuery}
					onBook={actions.handleBook}
					onToggleScript={(c) => hub.setActiveScriptCandidate(hub.activeScriptCandidate?.id === c.id ? null : c)}
					onTogglePreview={(c) => hub.setActivePreviewCandidate(c)}
					onWhatsApp={actions.handleWhatsApp}
					onTelegram={actions.handleTelegram}
					onCopySms={actions.handleCopySms}
					onInviteCheckup={actions.handleInviteCheckup}
					onStatusUpdate={actions.handleStatusUpdate}
					onOpenSchedule={handleOpenSchedule}
					clinicTimezone={hub.clinicTimezone}
				/>
			</main>
		</>
	);

	if (embedded) {
		return (
			<div
				className="recall-manager-container"
				data-testid="patient-recalls-hub-modal"
				style={{ width: "100%", maxWidth: "100%", maxHeight: "none", boxShadow: "none" }}
			>
				<RecallHubHeader activeTab={hub.activeTab} onTabChange={hub.setActiveTab} />
				{innerBody}
			</div>
		);
	}

	const subtitleText =
		hub.candidates.length > 0
			? countLabel(hub.candidates.length, "пациент в очереди", "пациента в очереди", "пациентов в очереди")
			: undefined;

	return (
		<ResponsiveModalSurface
			open={isOpen}
			onClose={handleClose}
			title="Профосмотры и гигиена"
			subtitle={subtitleText}
			titleId="recalls-hub-title"
			size={isEmptyQueue ? "lg" : "studio"}
			fillBody={!isEmptyQueue}
			initialFocus="surface"
			closeOnBackdrop
			testId="patient-recalls-hub-modal"
			headerActions={
				<RecallHubTabSwitcher activeTab={hub.activeTab} onTabChange={hub.setActiveTab} />
			}
		>
			<div className="recall-manager-container recall-manager-container--inside-surface">
				{innerBody}
			</div>
		</ResponsiveModalSurface>
	);
};

export default PatientRecallsHubModal;
