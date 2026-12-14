import React from "react";
import { ResponsiveModalSurface } from "../../ui";
import { ScheduleMobileSheetActions } from "./scheduleMobileSheet/ScheduleMobileSheetActions";
import { ScheduleMobileSheetAdjustControls } from "./scheduleMobileSheet/ScheduleMobileSheetAdjustControls";
import { ScheduleMobileSheetHeader } from "./scheduleMobileSheet/ScheduleMobileSheetHeader";
import { ScheduleMobileSheetPatientInfo } from "./scheduleMobileSheet/ScheduleMobileSheetPatientInfo";
import { ScheduleMobileSheetStatusButtons } from "./scheduleMobileSheet/ScheduleMobileSheetStatusButtons";
import type { ScheduleMobileBottomSheetProps } from "./scheduleMobileSheet/types";
import { useScheduleMobileSheetData } from "./scheduleMobileSheet/useScheduleMobileSheetData";

export function ScheduleMobileBottomSheet(
	props: ScheduleMobileBottomSheetProps,
) {
	const {
		selectedMobileAppt,
		onClose,
		patientName,
		dashboard,
		timezone,
		toDateTimeLocalValue,
		appointmentLabels,
		effectiveChairs,
		doctors,
		onAppointmentClick,
		onQuickStatusChange,
		handleAdjustAppointmentDuration,
		handleShiftAppointmentLateness,
		handleReassignAppointmentChair,
		handleReassignAppointmentDoctor,
		handleFreeSlotToWaitlist,
	} = props;

	const resolved = useScheduleMobileSheetData(
		selectedMobileAppt,
		dashboard,
		timezone,
		patientName,
		toDateTimeLocalValue,
	);

	if (!selectedMobileAppt || !resolved) return null;

	return (
		<ResponsiveModalSurface
			open={Boolean(selectedMobileAppt)}
			onClose={onClose}
			title={resolved.mPatName}
			subtitle={
				selectedMobileAppt.reason
					? `${resolved.mStart} – ${resolved.mEnd} · ${selectedMobileAppt.reason}`
					: `${resolved.mStart} – ${resolved.mEnd}`
			}
			size="md"
			mobilePresentation="bottom-sheet"
			testId="schedule-grid-mobile-bottom-sheet"
		>
			<div className="space-y-4 text-xs text-[var(--ink)]">
				<ScheduleMobileSheetHeader
					selectedMobileAppt={selectedMobileAppt}
					mPatName={resolved.mPatName}
					mStart={resolved.mStart}
					mEnd={resolved.mEnd}
					appointmentLabels={appointmentLabels}
					onClose={onClose}
					hideModalChrome
				/>
				<ScheduleMobileSheetPatientInfo
					selectedMobileAppt={selectedMobileAppt}
					mPatName={resolved.mPatName}
					mPatObj={resolved.mPatObj}
					mDocObj={resolved.mDocObj}
					mChairObj={resolved.mChairObj}
					mBalance={resolved.mBalance}
					mAllergyAlert={resolved.mAllergyAlert}
					mTeeth={resolved.mTeeth}
					dashboard={dashboard}
				/>
				<ScheduleMobileSheetStatusButtons
					selectedMobileAppt={selectedMobileAppt}
					onQuickStatusChange={onQuickStatusChange}
					onClose={onClose}
				/>
				<ScheduleMobileSheetAdjustControls
					selectedMobileAppt={selectedMobileAppt}
					effectiveChairs={effectiveChairs}
					doctors={doctors}
					handleAdjustAppointmentDuration={handleAdjustAppointmentDuration}
					handleShiftAppointmentLateness={handleShiftAppointmentLateness}
					handleReassignAppointmentChair={handleReassignAppointmentChair}
					handleReassignAppointmentDoctor={handleReassignAppointmentDoctor}
					handleFreeSlotToWaitlist={handleFreeSlotToWaitlist}
				/>
				<ScheduleMobileSheetActions
					selectedMobileAppt={selectedMobileAppt}
					mPatName={resolved.mPatName}
					onAppointmentClick={onAppointmentClick}
					onQuickStatusChange={onQuickStatusChange}
					onClose={onClose}
				/>
			</div>
		</ResponsiveModalSurface>
	);
}
export type { ScheduleMobileBottomSheetProps } from "./scheduleMobileSheet/types";
