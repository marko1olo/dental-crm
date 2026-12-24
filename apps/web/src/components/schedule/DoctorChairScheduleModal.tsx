/**
 * DENTE Dental CRM — Doctor-to-Chair Schedule Assignment Modal Facade (DoctorChairScheduleModal.tsx)
 *
 * DENTE Advanced Shift & Chair Roster Architecture:
 * - 1-Click shift assignment (Morning 08–14, Morning-9 09–15, Evening 14–20, Evening-15 15–21, Full 08–20, 2 Shifts)
 * - 1-Click multi-day rotation templates (2/2, 5/2, Even/Odd, Full week)
 * - Solo Doctor & Small Clinic Sovereignty (Mandate 8n): 1-click default anchor button
 * - Mandate 8e: Doctor Autonomy (0 disabled buttons, non-blocking flow)
 * - Mandate 8d: Apple HIG & Medical Density (touch targets >= 44x44px, 0 cartoon emojis)
 * - Anti-Matryoshka Sin 6: Modal depth strictly 1 (inline doctor addition without nested dialogs)
 */

import React from "react";
import { ResponsiveModalSurface } from "../ui";
import type { DoctorChairScheduleModalProps } from "./doctorChairSchedule/types";
import {
	useDoctorChairScheduleModalState,
	DoctorChairScheduleHeader,
	DoctorChairShiftSelector,
	DoctorChairScheduleGrid,
	DoctorChairFooterActions,
} from "./doctorChairSchedule";

export type { DoctorChairScheduleModalProps };

export const DoctorChairScheduleModal: React.FC<DoctorChairScheduleModalProps> = (props) => {
	const { isOpen, onClose, dateKey, doctors = [], isSoloDoctor = false } = props;
	const state = useDoctorChairScheduleModalState(props);

	if (!isOpen) return null;

	return (
		<ResponsiveModalSurface
			open={isOpen}
			onClose={onClose}
			title="Закрепление врача за установкой"
			subtitle={`${state.activeChair.name} · ${dateKey}`}
			size="md"
			mobilePresentation="bottom-sheet"
			testId="chair-doctor-assignment-modal"
			footer={
				<DoctorChairFooterActions
					hasActiveAssignment={state.hasActiveAssignment}
					onUnassign={state.handleUnassign}
					onClose={onClose}
					onConfirm={
						state.activeTab === "day"
							? state.handleConfirmDayAssignment
							: state.handleConfirmDateRange
					}
				/>
			}
		>
			<div className="space-y-4 text-[var(--ink)]">
				{state.activeWorkplaceInfo &&
				(state.activeWorkplaceInfo.equipment || state.activeWorkplaceInfo.specializations) ? (
					<div
						className="rounded-xl border border-[var(--line)] bg-[var(--paper-soft)] px-3 py-2 text-xs text-[var(--ink-muted)]"
						data-testid="chair-workplace-equipment-info"
					>
						{state.activeWorkplaceInfo.equipment ? (
							<div>
								<strong className="text-[var(--ink)]">Оснащение:</strong>{" "}
								{state.activeWorkplaceInfo.equipment}
							</div>
						) : null}
						{state.activeWorkplaceInfo.specializations ? (
							<div>
								<strong className="text-[var(--ink)]">Профиль:</strong>{" "}
								{state.activeWorkplaceInfo.specializations}
							</div>
						) : null}
					</div>
				) : null}

				<DoctorChairScheduleHeader
					activeChair={state.activeChair}
					dateKey={dateKey}
					onClose={onClose}
					isSoloDoctor={isSoloDoctor}
					doctors={doctors}
					onSoloDoctorQuickAnchor={state.handleSoloDoctorQuickAnchor}
					hideHeaderBar
				/>

				<DoctorChairScheduleGrid
					activeTab={state.activeTab}
					onSelectTab={state.setActiveTab}
					selectedShiftPreset={state.selectedShiftPreset}
					rangeStartDate={state.rangeStartDate}
					onChangeRangeStartDate={state.setRangeStartDate}
					rangeEndDate={state.rangeEndDate}
					onChangeRangeEndDate={state.setRangeEndDate}
					rangeRotationPreset={state.rangeRotationPreset}
					onSelectRangeRotationPreset={state.setRangeRotationPreset}
				/>

				{state.activeTab === "day" && (
					<DoctorChairShiftSelector
						selectedShiftPreset={state.selectedShiftPreset}
						onSelectShiftPreset={state.setSelectedShiftPreset}
						doctors={doctors}
						selectedDoctorId={state.selectedDoctorId}
						onSelectDoctorId={state.setSelectedDoctorId}
						selectedEveningDoctorId={state.selectedEveningDoctorId}
						onSelectEveningDoctorId={state.setSelectedEveningDoctorId}
						isInlineDoctorFormOpen={state.isInlineDoctorFormOpen}
						onToggleInlineDoctorForm={() => state.setIsInlineDoctorFormOpen((prev) => !prev)}
						newDocName={state.newDocName}
						onChangeNewDocName={state.setNewDocName}
						newDocSpecialty={state.newDocSpecialty}
						onChangeNewDocSpecialty={state.setNewDocSpecialty}
						onSubmitInlineDoctor={state.handleInlineDoctorSubmit}
					/>
				)}
			</div>
		</ResponsiveModalSurface>
	);
};

export default DoctorChairScheduleModal;
