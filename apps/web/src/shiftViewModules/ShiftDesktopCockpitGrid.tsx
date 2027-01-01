import { hasPermission, type Dashboard, type RecommendedAction } from "@dental/shared";
import React from "react";
import { navigateClinicHash } from "../router/hashRouteBus";
import { useSettingsStore } from "../store/settingsStore";
import { ShiftViewChairStatusCard } from "./ShiftViewChairStatusCard";
import type {
	ShiftFinancialMode,
	ShiftHeroAppointment,
	ShiftHeroPatient,
	ShiftRecommendedAction,
	ShiftViewStats,
	ShiftVisitAppointment,
	ShiftVisitDoctor,
	ShiftVisitPatient,
} from "./shiftViewTypes";
import { ShiftViewVisitsQueue } from "./ShiftViewVisitsQueue";
import { ShiftDesktopRightColumn } from "./ShiftDesktopRightColumn";

export interface ShiftDesktopCockpitGridProps {
	dashboard?: Dashboard | undefined;
	isShiftOpen?: boolean | undefined;
	onToggleShift?: (() => void) | undefined;
	activeDoctorId?: string | undefined;
	activeDoctorFullName: string;
	inChairAppointment?: ShiftVisitAppointment | null | undefined;
	currentPatient?: ShiftVisitPatient | null | undefined;
	currentPatientHasCallablePhone: boolean;
	currentPatientCallablePhone: string | null;
	currentAppointmentReason: string;
	nextAppointment?: ShiftHeroAppointment | null | undefined;
	nextAppointmentPatient?: ShiftHeroPatient | null | undefined;
	todayAppointments: readonly ShiftVisitAppointment[];
	inChairAppointments: readonly ShiftVisitAppointment[];
	waitingAppointments: readonly ShiftVisitAppointment[];
	awaitingPaymentAppointments: readonly ShiftVisitAppointment[];
	patientsById: ReadonlyMap<string, ShiftVisitPatient>;
	staffById: ReadonlyMap<string, ShiftVisitDoctor>;
	manyDoctors: boolean;
	shiftStats: ShiftViewStats;
	shiftFinancialMode: ShiftFinancialMode;
	chairRentalNetIncomeRub: number;
	chairRentalRentExpenseRub: number;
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
	userRole?: string | undefined;
}

export const ShiftDesktopCockpitGrid: React.FC<ShiftDesktopCockpitGridProps> = (p) => {
	const storeClinicMode = useSettingsStore((s) => s.clinicMode);
	const userRoleStr = String(p.userRole || "doctor");
	const isSoloMode =
		p.dashboard?.clinicSettings?.profile?.mode === "solo_doctor" ||
		storeClinicMode === "solo_doctor" ||
		userRoleStr === "solo_doctor";
	const canOpenCashier =
		isSoloMode ||
		hasPermission(userRoleStr, "finance.cashier_operations", "full", {
			isSoloDoctor: isSoloMode,
		});

	return (
	<div className="shift-cockpit-split-grid grid grid-cols-1 lg:grid-cols-[minmax(0,1.85fr)_minmax(280px,0.95fr)] has-[>[data-testid='shift-right-column']:empty]:lg:grid-cols-1 gap-4 mt-3 pb-2" style={{ alignItems: "start" }}>
		<div className="space-y-4 min-w-0" data-testid="shift-left-column">
			<ShiftViewChairStatusCard
				isShiftOpen={p.isShiftOpen}
				onToggleShift={p.onToggleShift}
				inChairAppointment={p.inChairAppointment}
				doctorFullName={p.activeDoctorFullName}
				currentPatient={p.currentPatient}
				currentPatientHasCallablePhone={p.currentPatientHasCallablePhone}
				currentPatientCallablePhone={p.currentPatientCallablePhone}
				currentAppointmentReason={p.currentAppointmentReason}
				nextAppointment={p.nextAppointment}
				nextAppointmentPatient={p.nextAppointmentPatient}
				todayAppointmentsCount={p.todayAppointments.length}
				onOpenVisit={(pId) => { p.setSelectedPatientId?.(pId); navigateClinicHash({ view: "visit", patientId: pId, preserveParams: true }); }}
				onOpenImaging={(pId) => { p.setSelectedPatientId?.(pId); navigateClinicHash({ view: "imaging", patientId: pId, preserveParams: true }); }}
				onCallPatientError={(msg) => p.setError?.(msg)}
				onStartNextAppointment={(pId) => { p.setSelectedPatientId?.(pId); navigateClinicHash({ view: "visit", patientId: pId, preserveParams: true }); }}
				onOpenSchedule={() => { navigateClinicHash({ view: "schedule", preserveParams: true }); }}
			/>

			<ShiftViewVisitsQueue
				todayAppointments={p.todayAppointments}
				inChairAppointments={p.inChairAppointments}
				waitingAppointments={p.waitingAppointments}
				awaitingPaymentAppointments={p.awaitingPaymentAppointments}
				patientsById={p.patientsById}
				staffById={p.staffById}
				currentPatient={p.currentPatient}
				inChairAppointment={p.inChairAppointment}
				manyDoctors={!isSoloMode && p.manyDoctors}
				onSelectPatient={(pId) => p.setSelectedPatientId?.(pId)}
				onOpenAppointmentEmk={(pId) => { p.setSelectedPatientId?.(pId); navigateClinicHash({ view: "visit", patientId: pId, preserveParams: true }); }}
				onOpenCashier={(pId) => { p.setSelectedPatientId?.(pId); navigateClinicHash({ view: "finance", patientId: pId, preserveParams: true }); }}
				onOpenQueueBoardModal={() => p.setIsQueueBoardModalOpen(true)}
				onOpenSchedule={() => { navigateClinicHash({ view: "schedule", preserveParams: true }); }}
				canOpenCashier={canOpenCashier}
			/>
		</div>

		<ShiftDesktopRightColumn
			shiftFinancialMode={p.shiftFinancialMode}
			doctorId={p.activeDoctorId}
			activeDoctorFullName={p.activeDoctorFullName}
			clinicName={p.dashboard?.clinicName || ""}
			clinicTimezone={p.dashboard?.clinicSettings?.profile?.timezone}
			shiftStats={p.shiftStats}
			chairRentalActTrigger={p.chairRentalActTrigger}
			setChairRentalNetIncomeRub={p.setChairRentalNetIncomeRub}
			setChairRentalRentExpenseRub={p.setChairRentalRentExpenseRub}
			setIsShiftCloseModalOpen={p.setIsShiftCloseModalOpen}
			visibleRecommendedActions={p.visibleRecommendedActions}
			recommendedActionPriorityLabels={p.recommendedActionPriorityLabels}
			patientsById={p.patientsById}
			runRecommendedAction={p.runRecommendedAction}
			setSelectedPatientId={p.setSelectedPatientId}
			isSoloDoctor={isSoloMode}
			userRole={p.userRole}
		/>
	</div>
	);
};
