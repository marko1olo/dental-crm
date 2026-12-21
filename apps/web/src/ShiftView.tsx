import React from "react";
import { hasPermission } from "@dental/shared";
import { buildClinicHashUrl } from "./router/routeResolver";
import { viewFromHash } from "./utils/routeUtils";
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
	// S47/8be: слепой каст слияния снесён. rawProps — переопределения поверх
	// контекста; компонент читает только поля, которые он реально потребляет.
	const props: ShiftViewProps = { ...logicContext, ...rawProps };
	const { visibleRecommendedActions, recommendedActionPriorityLabels, staffRoleLabels, activeQueueRole, setError, mostLoadedResource, setSelectedPatientId, forceMobile } = props;
	// Контекст отдаёт dashboard как Dashboard | null | undefined; вложенные
	// поверхности принимают только Dashboard | undefined — нормализуем null на границе.
	const dashboard = props.dashboard ?? undefined;
	const detectedMobile = useIsMobile(768);
	const isMobile = forceMobile ?? detectedMobile;
	const userRole = props.selectedWorkspaceRole || "doctor";
	const userRoleStr: string = String(userRole);
	const clinicMode = dashboard?.clinicSettings?.profile?.mode;
	// S47/8bo: RBAC через канонический hasPermission (матрица @dental/shared,
	// право finance.cashier_operations) — образец VisitBillingActionsFooter.
	// Захардкоженный список строк ролей снесён: новая роль больше не теряет
	// доступ молча.
	const isSoloMode = clinicMode === "solo_doctor";
	const canUseCashier =
		isSoloMode ||
		hasPermission(userRoleStr, "finance.cashier_operations", "full", {
			isSoloDoctor: isSoloMode || userRoleStr === "solo_doctor",
		});
	const filteredRecommendedActions = Array.isArray(visibleRecommendedActions)
		? visibleRecommendedActions
				.filter((action) => {
					const haystack = `${action.id} ${action.title} ${action.detail} ${action.section} ${action.source} ${action.actionLabel}`.toLowerCase();
					const isAuditOrModeNoise =
						action.section === "settings" ||
						haystack.includes("аудит") ||
						haystack.includes("импорт") ||
						haystack.includes("качество данных") ||
						haystack.includes("настроить режим") ||
						haystack.includes("готовность режима") ||
						haystack.includes("audit") ||
						haystack.includes("migration") ||
						action.id === "action-mode-fit";
					if (isAuditOrModeNoise) {
						return false;
					}
					return true;
				})
				.map((action) => {
					const isDuplicateOpenShiftCta =
						action.section === "shift" &&
						String(action.actionLabel || "").trim().toLowerCase() === "открыть смену";
					if (isDuplicateOpenShiftCta && action.patientId) {
						return {
							...action,
							section: "visit" as const,
							actionLabel: "Открыть карту",
						};
					}
					return action;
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
				// S47/8aq: возврат на смену через канонический URL-кодек —
				// без ручного присваивания location.hash мимо routeResolver.
				if (typeof window !== "undefined" && viewFromHash(window.location.hash) === "shift" && (window.location.hash.toLowerCase() === "#queue" || window.location.hash.toLowerCase() === "#/queue")) {
					window.location.hash = buildClinicHashUrl({ view: "shift" });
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
				onOpenPatientEmk={(patientId) => {
					setSelectedPatientId?.(patientId);
					// S47/8aq: единый URL-кодек сохраняет patientId в deep-link.
					window.location.hash = buildClinicHashUrl({ view: "visit", entityId: patientId });
				}}
				onOpenCashCheckout={(patientId) => {
					setSelectedPatientId?.(patientId);
					// S47/8aq: касса/приём через канонический кодек с patientId.
					window.location.hash = buildClinicHashUrl({
						view: canUseCashier ? "finance" : "visit",
						entityId: patientId,
					});
				}}
				onOpenSchedule={() => {
					window.location.hash = buildClinicHashUrl({ view: "schedule" });
				}}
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
