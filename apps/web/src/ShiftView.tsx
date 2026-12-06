import React from "react";
import { useDoctorShiftData } from "./components/shift";
import { useAppLogicContext } from "./contexts/AppLogicContext";
import { useIsMobile } from "./hooks/useIsMobile";
import { ShiftDesktopViewWrap } from "./shiftViewModules/ShiftDesktopViewWrap";
import { ShiftMobileCockpitWrap } from "./shiftViewModules/ShiftMobileCockpitWrap";
import { ShiftViewModals } from "./shiftViewModules/ShiftViewModals";
import { useShiftViewController } from "./shiftViewModules/useShiftViewController";
import {
	type CockpitPatient,
	type CockpitPatientInsight,
	type PatientCockpitProps,
	type ShiftFinancialMode,
	type ShiftViewProps,
	getAppointmentCabinetName,
} from "./shiftViewModules/shiftViewTypes";

export { PatientCockpit } from "./shiftViewModules/PatientCockpit";
export type { ShiftViewProps, CockpitPatient, CockpitPatientInsight, PatientCockpitProps };

export function ShiftView(rawProps?: Partial<ShiftViewProps>) {
	const logicContext = useAppLogicContext();
	const props = { ...logicContext, ...rawProps } as ReturnType<typeof useAppLogicContext> & ShiftViewProps;
	const { visibleRecommendedActions, recommendedActionPriorityLabels, staffRoleLabels, dashboard, activeQueueRole, setError, mostLoadedResource, setSelectedPatientId, forceMobile } = props;
	const detectedMobile = useIsMobile(768);
	const isMobile = forceMobile ?? detectedMobile;
	const userRole = props.selectedWorkspaceRole || "doctor";
	const filteredRecommendedActions =
		userRole === "doctor" && Array.isArray(visibleRecommendedActions)
			? visibleRecommendedActions.filter((action) => {
					const haystack = `${action.id} ${action.title} ${action.detail} ${action.section} ${action.source} ${action.actionLabel}`.toLowerCase();
					return !(
						action.section === "settings" ||
						haystack.includes("аудит") ||
						haystack.includes("импорт") ||
						haystack.includes("качество данных") ||
						haystack.includes("настроить режим") ||
						haystack.includes("audit") ||
						haystack.includes("migration")
					);
				})
			: visibleRecommendedActions;

	const shiftData = useDoctorShiftData({ dashboard });

	const c = useShiftViewController({
		dashboard,
		inChairAppointment: shiftData.inChairAppointment,
		staffById: shiftData.staffById,
		shiftStats: shiftData.shiftStats,
		patientsById: shiftData.patientsById,
		setSelectedPatientId,
	});

	const cabinetName = getAppointmentCabinetName(shiftData.inChairAppointment);

	const modalsNode = (
		<ShiftViewModals
			dashboard={dashboard}
			todayIso={shiftData.todayIso}
			activeDoctorFullName={c.activeDoctorFullName}
			shiftStats={shiftData.shiftStats}
			cashSummary={shiftData.shiftStats?.cashBreakdown ? {
				cashRub: shiftData.shiftStats.cashBreakdown.cashRub,
				cardRub: shiftData.shiftStats.cashBreakdown.cardRub,
				sbpRub: shiftData.shiftStats.cashBreakdown.sbpRub,
				depositRub: shiftData.shiftStats.cashBreakdown.depositRub,
				totalRevenueRub: shiftData.shiftStats.totalRevenueRub,
			} : undefined}
			shiftDoctorsList={shiftData.shiftDoctorsList || []}
			shiftActiveDoctorId={shiftData.shiftActiveDoctorId || ""}
			shiftCompletedServices={[...shiftData.shiftCompletedServices]}
			isPayrollModalOpen={c.isPayrollModalOpen}
			onClosePayrollModal={() => c.setIsPayrollModalOpen(false)}
			isShiftCloseModalOpen={c.isShiftCloseModalOpen}
			onCloseShiftCloseModal={() => c.setIsShiftCloseModalOpen(false)}
			onConfirmCloseShift={c.handleConfirmCloseShift}
			isQueueBoardModalOpen={c.isQueueBoardModalOpen}
			onCloseQueueBoardModal={() => {
				c.setIsQueueBoardModalOpen(false);
				if (typeof window !== "undefined" && (window.location.hash.toLowerCase() === "#queue" || window.location.hash.toLowerCase() === "#/queue")) {
					window.location.hash = "shift";
				}
			}}
			todayAppointments={shiftData.todayAppointments}
			onUpdateAppointmentStatus={(id, s) => { props.onUpdateAppointmentStatus?.(id, s); }}
			onSelectAppointment={(id) => { props.onSelectAppointment?.(id); }}
		/>
	);

	if (isMobile) {
		return (
			<ShiftMobileCockpitWrap
				dashboard={dashboard}
				todayIso={shiftData.todayIso}
				isShiftOpen={c.isShiftOpen}
				onToggleShift={c.handleToggleShift}
				activeDoctorId={shiftData.shiftActiveDoctorId}
				activeDoctorFullName={c.activeDoctorFullName}
				cabinetName={cabinetName}
				shiftStats={shiftData.shiftStats}
				mobileAppointments={[...shiftData.mobileAppointments]}
				onSelectAppointment={(appId) => { props.onSelectAppointment?.(appId); }}
				onOpenPatientEmk={(patientId) => { setSelectedPatientId?.(patientId); window.location.hash = "emk"; }}
				onOpenCashCheckout={(patientId) => { setSelectedPatientId?.(patientId); window.location.hash = "invoices"; }}
				modalsNode={modalsNode}
				userRole={userRole}
			/>
		);
	}

	return (
		<ShiftDesktopViewWrap
			dashboard={dashboard}
			activeDoctorFullName={c.activeDoctorFullName}
			cabinetName={cabinetName}
			isShiftOpen={c.isShiftOpen}
			handleToggleShift={c.handleToggleShift}
			setIsPayrollModalOpen={c.setIsPayrollModalOpen}
			shiftData={shiftData}
			shiftFinancialMode={c.shiftFinancialMode}
			handleChangeFinancialMode={c.handleChangeFinancialMode}
			chairRentalNetIncomeRub={c.chairRentalNetIncomeRub}
			chairRentalRentExpenseRub={c.chairRentalRentExpenseRub}
			setChairRentalActTrigger={c.setChairRentalActTrigger}
			chairRentalActTrigger={c.chairRentalActTrigger}
			visibleRecommendedActions={filteredRecommendedActions}
			recommendedActionPriorityLabels={recommendedActionPriorityLabels}
			setSelectedPatientId={setSelectedPatientId}
			setError={setError}
			setIsQueueBoardModalOpen={c.setIsQueueBoardModalOpen}
			setIsShiftCloseModalOpen={c.setIsShiftCloseModalOpen}
			setChairRentalNetIncomeRub={c.setChairRentalNetIncomeRub}
			setChairRentalRentExpenseRub={c.setChairRentalRentExpenseRub}
			runRecommendedAction={c.runRecommendedAction}
			mostLoadedResource={typeof mostLoadedResource === "string" ? mostLoadedResource : undefined}
			activeQueueRole={typeof activeQueueRole === "string" ? activeQueueRole : undefined}
			staffRoleLabels={typeof staffRoleLabels === "object" && staffRoleLabels !== null ? (staffRoleLabels as Record<string, string>) : undefined}
			modalsNode={modalsNode}
			userRole={userRole}
		/>
	);
}
