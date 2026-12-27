import React from "react";
import type { Dashboard, RecommendedAction } from "@dental/shared";
import type { useDoctorShiftData } from "../components/shift";
import { isDoctorEarningsRoleVisible } from "../components/shift/cashSection/DoctorShiftEarningsCard";
import { useSettingsStore } from "../store/settingsStore";
import { ShiftDesktopCockpitGrid } from "./ShiftDesktopCockpitGrid";
import { ShiftSecondaryAccordion } from "./ShiftSecondaryAccordion";
import { ShiftViewMetricsHeader } from "./ShiftViewMetricsHeader";
import type { ShiftFinancialMode, ShiftRecommendedAction } from "./shiftViewTypes";

export interface ShiftDesktopViewWrapProps {
	dashboard?: Dashboard | undefined;
	activeDoctorFullName: string;
	cabinetName: string;
	isShiftOpen: boolean;
	handleToggleShift: () => void;
	setIsPayrollModalOpen: (open: boolean) => void;
	setIsTimesheetT13ModalOpen?: ((open: boolean) => void) | undefined;
	shiftData: ReturnType<typeof useDoctorShiftData>;
	shiftFinancialMode: ShiftFinancialMode;
	handleChangeFinancialMode: (mode: ShiftFinancialMode) => void;
	chairRentalNetIncomeRub: number;
	chairRentalRentExpenseRub: number;
	setChairRentalActTrigger: React.Dispatch<React.SetStateAction<number>>;
	chairRentalActTrigger: number;
	visibleRecommendedActions?: readonly RecommendedAction[] | undefined;
	recommendedActionPriorityLabels?: Record<string, string> | undefined;
	setSelectedPatientId?: ((id: string | null) => void) | undefined;
	setError?: React.Dispatch<React.SetStateAction<string | null>> | undefined;
	setIsQueueBoardModalOpen: (open: boolean) => void;
	setIsShiftCloseModalOpen: (open: boolean) => void;
	setChairRentalNetIncomeRub: (val: number) => void;
	setChairRentalRentExpenseRub: (val: number) => void;
	runRecommendedAction: (action: ShiftRecommendedAction) => void;
	mostLoadedResource?: string | undefined;
	activeQueueRole?: string | undefined;
	staffRoleLabels?: Record<string, string> | undefined;
	modalsNode: React.ReactNode;
	userRole?: string | undefined;
}

export const ShiftDesktopViewWrap: React.FC<ShiftDesktopViewWrapProps> = (p) => {
	const storeClinicMode = useSettingsStore((s) => s.clinicMode);
	const isSoloMode =
		p.dashboard?.clinicSettings?.profile?.mode === "solo_doctor" ||
		storeClinicMode === "solo_doctor" ||
		p.userRole === "solo_doctor";
	const showDoctorEarnings = isDoctorEarningsRoleVisible(p.userRole);
	const hidePayrollControls = isSoloMode || !showDoctorEarnings;
	const hideDoctorIncomeMetrics = !showDoctorEarnings;

	return (
	<div className="shift-view-scroll-container min-w-0 pb-6" data-testid="shift-view-desktop">
		<ShiftViewMetricsHeader
			doctorName={p.activeDoctorFullName}
			cabinetName={p.cabinetName}
			isShiftOpen={p.isShiftOpen}
			onToggleShift={p.handleToggleShift}
			onOpenPayrollModal={() => p.setIsPayrollModalOpen(true)}
			onOpenT13Timesheet={() => p.setIsPayrollModalOpen(true)}
			shiftStats={p.shiftData.shiftStats}
			financialMode={p.shiftFinancialMode}
			onChangeFinancialMode={p.handleChangeFinancialMode}
			chairRentalNetIncomeRub={p.chairRentalNetIncomeRub}
			chairRentalRentExpenseRub={p.chairRentalRentExpenseRub}
			onOpenChairRentalAct={() => p.setChairRentalActTrigger((n) => n + 1)}
			hidePayrollControls={hidePayrollControls}
			hideDoctorIncomeMetrics={hideDoctorIncomeMetrics}
			hideOpenShiftWhenClosed={true}
			userRole={p.userRole}
		/>

		<ShiftDesktopCockpitGrid
			dashboard={p.dashboard}
			isShiftOpen={p.isShiftOpen}
			onToggleShift={p.handleToggleShift}
			activeDoctorId={p.shiftData.shiftActiveDoctorId}
			activeDoctorFullName={p.activeDoctorFullName}
			inChairAppointment={p.shiftData.inChairAppointment}
			currentPatient={p.shiftData.currentPatient}
			currentPatientHasCallablePhone={p.shiftData.currentPatientHasCallablePhone}
			currentPatientCallablePhone={p.shiftData.currentPatientCallablePhone}
			currentAppointmentReason={p.shiftData.currentAppointmentReason}
			nextAppointment={p.shiftData.nextAppointment}
			nextAppointmentPatient={p.shiftData.nextAppointmentPatient}
			todayAppointments={p.shiftData.todayAppointments}
			inChairAppointments={p.shiftData.inChairAppointments}
			waitingAppointments={p.shiftData.waitingAppointments}
			awaitingPaymentAppointments={p.shiftData.awaitingPaymentAppointments}
			patientsById={p.shiftData.patientsById}
			staffById={p.shiftData.staffById}
			manyDoctors={p.shiftData.manyDoctors}
			shiftStats={p.shiftData.shiftStats}
			shiftFinancialMode={p.shiftFinancialMode}
			chairRentalNetIncomeRub={p.chairRentalNetIncomeRub}
			chairRentalRentExpenseRub={p.chairRentalRentExpenseRub}
			chairRentalActTrigger={p.chairRentalActTrigger}
			visibleRecommendedActions={p.visibleRecommendedActions}
			recommendedActionPriorityLabels={p.recommendedActionPriorityLabels}
			setSelectedPatientId={p.setSelectedPatientId}
			setError={p.setError}
			setIsQueueBoardModalOpen={p.setIsQueueBoardModalOpen}
			setIsShiftCloseModalOpen={p.setIsShiftCloseModalOpen}
			setChairRentalNetIncomeRub={p.setChairRentalNetIncomeRub}
			setChairRentalRentExpenseRub={p.setChairRentalRentExpenseRub}
			runRecommendedAction={p.runRecommendedAction}
			userRole={p.userRole}
		/>

		<ShiftSecondaryAccordion
			dashboard={p.dashboard}
			mostLoadedResource={p.mostLoadedResource}
			activeQueueRole={p.activeQueueRole}
			rolesWorthShowing={p.shiftData.rolesWorthShowing}
			staffRoleLabels={p.staffRoleLabels || {}}
		/>

		{p.modalsNode}
	</div>
	);
};
