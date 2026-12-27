import type { Dispatch, SetStateAction } from "react";
import type { Dashboard, RecommendedAction, StaffRole } from "@dental/shared";
import type {
	ShiftVisitAppointment,
	ShiftVisitDoctor,
	ShiftVisitPatient,
} from "../components/shift/visitsKpi/visitsKpiTypes";
import type { ShiftHeroPatient } from "../components/shift/heroCard/DoctorShiftInChairHero";
import type { ShiftHeroAppointment } from "../components/shift/heroCard/DoctorShiftNextAppointmentHero";

export type { ShiftVisitAppointment, ShiftVisitDoctor, ShiftVisitPatient, ShiftHeroPatient, ShiftHeroAppointment };

export interface ShiftViewStats {
	readonly totalAppointments: number;
	readonly completedCount: number;
	readonly inProgressCount: number;
	readonly totalRevenueRub: number;
	readonly plannedRevenueRub?: number | undefined;
	readonly directPaymentsRub?: number | undefined;
	readonly appointmentBilledRub?: number | undefined;
	readonly cashBreakdown?: {
		readonly cashRub?: number | undefined;
		readonly cardRub?: number | undefined;
		readonly sbpRub?: number | undefined;
		readonly depositRub?: number | undefined;
	} | undefined;
	readonly doctorCommissionPct: number | null;
	readonly estimatedDoctorPayoutRub: number;
	readonly hasActiveOvertime: boolean;
	readonly chairOccupancyPct?: number | undefined;
	readonly shiftDurationSeconds?: number | undefined;
	readonly shiftStartTimeIso?: string | undefined;
}

export interface ShiftDashboardRuntimeMeta {
	readonly activeDoctor?: {
		readonly fullName?: string;
		readonly specialty?: string;
	};
	readonly activeAppointment?: {
		readonly doctorId?: string;
		readonly doctorName?: string;
	};
	readonly shiftNumber?: number;
	readonly shiftOpenedAt?: string;
}

export function getDashboardRuntimeMeta(dashboard: Dashboard | undefined): ShiftDashboardRuntimeMeta | null {
	if (!dashboard || typeof dashboard !== "object") return null;
	const rawDoctor = "activeDoctor" in dashboard ? dashboard.activeDoctor : undefined;
	const activeDoctor =
		rawDoctor && typeof rawDoctor === "object"
			? {
					...("fullName" in rawDoctor && typeof rawDoctor.fullName === "string"
						? { fullName: rawDoctor.fullName }
						: {}),
					...("specialty" in rawDoctor && typeof rawDoctor.specialty === "string"
						? { specialty: rawDoctor.specialty }
						: {}),
				}
			: undefined;
	const rawAppt = "activeAppointment" in dashboard ? dashboard.activeAppointment : undefined;
	const activeAppointment =
		rawAppt && typeof rawAppt === "object"
			? {
					...("doctorId" in rawAppt && typeof rawAppt.doctorId === "string"
						? { doctorId: rawAppt.doctorId }
						: {}),
					...("doctorName" in rawAppt && typeof rawAppt.doctorName === "string"
						? { doctorName: rawAppt.doctorName }
						: {}),
				}
			: undefined;
	const shiftNumber =
		"shiftNumber" in dashboard && typeof dashboard.shiftNumber === "number"
			? dashboard.shiftNumber
			: undefined;
	const shiftOpenedAt =
		"shiftOpenedAt" in dashboard && typeof dashboard.shiftOpenedAt === "string"
			? dashboard.shiftOpenedAt
			: undefined;
	return {
		...(activeDoctor ? { activeDoctor } : {}),
		...(activeAppointment ? { activeAppointment } : {}),
		...(shiftNumber !== undefined ? { shiftNumber } : {}),
		...(shiftOpenedAt !== undefined ? { shiftOpenedAt } : {}),
	};
}

import type { ShellTranslateFn } from "../i18n";

export function getAppointmentCabinetName(appointment: unknown, defaultName = "Кабинет №1"): string {
	if (!appointment || typeof appointment !== "object") return defaultName;
	if ("cabinetName" in appointment && typeof appointment.cabinetName === "string" && appointment.cabinetName.trim()) {
		return appointment.cabinetName.trim();
	}
	if ("room" in appointment && typeof appointment.room === "string" && appointment.room.trim()) {
		return appointment.room.trim();
	}
	return defaultName;
}

export function localizeCabinetName(rawCabinet: string, t: ShellTranslateFn): string {
	const trimmed = rawCabinet.trim();
	if (!trimmed) return t("nav.shiftDefaultCabinet");
	const numbered = /^(?:Кабинет|Room)\s*(?:№|#)?\s*(\d+)$/i.exec(trimmed);
	if (numbered?.[1]) {
		return t("nav.shiftCabinetNumber", { number: numbered[1] });
	}
	return trimmed;
}

export interface ShiftCloseSummary {
	readonly calculatedPayoutRub?: number;
	readonly countedCashRub?: number;
	readonly printZReport?: boolean;
}

export type ShiftRecommendedAction = RecommendedAction;

export type ShiftViewProps = {
	activePatientHasCallablePhone?: boolean;
	activePatientCallablePhone?: string | null;
	visibleRecommendedActions?: readonly RecommendedAction[];
	recommendedActionPriorityLabels?: Record<string, string>;
	staffRoleLabels?: Record<string, string>;
	dashboard?: Dashboard | null | undefined;
	forceMobile?: boolean;
	activeQueueRole?: unknown;
	setError?: Dispatch<SetStateAction<string | null>> | undefined;
	mostLoadedResource?: unknown;
	setSelectedPatientId?: (id: string | null) => void;
	onSelectAppointment?: (appointmentId: string) => void;
	onUpdateAppointmentStatus?: (appointmentId: string, status: string) => void;
	selectedWorkspaceRole?: StaffRole | string;
	[key: string]: unknown;
};

export type CockpitPatient = Dashboard["patients"][number];
export type CockpitPatientInsight = Dashboard["patientInsights"][number];

export type PatientCockpitProps = {
	activePatient: CockpitPatient | null | undefined;
	activePatientInsight: CockpitPatientInsight | null | undefined;
	dashboard: Dashboard | null | undefined;
	activeCommunicationTasks: readonly unknown[];
	activeImagingStudies: readonly unknown[];
	activeUsableDocuments: readonly unknown[];
};

export type ShiftFinancialMode = "piece_rate" | "chair_rental" | "standard";

export interface ShiftMetricsHeaderProps {
	doctorName: string;
	cabinetName: string;
	isShiftOpen: boolean;
	onToggleShift: () => void;
	onOpenPayrollModal: () => void;
	onOpenT13Timesheet: () => void;
	shiftStats: ShiftViewStats;
	financialMode: ShiftFinancialMode;
	onChangeFinancialMode: (mode: ShiftFinancialMode) => void;
	chairRentalNetIncomeRub: number;
	chairRentalRentExpenseRub: number;
	onOpenChairRentalAct: () => void;
	hidePayrollControls?: boolean | undefined;
	hideDoctorIncomeMetrics?: boolean | undefined;
	hideOpenShiftWhenClosed?: boolean | undefined;
	userRole?: string | undefined;
}

export interface ShiftVisitsQueueProps {
	todayAppointments: readonly ShiftVisitAppointment[];
	inChairAppointments: readonly ShiftVisitAppointment[];
	waitingAppointments: readonly ShiftVisitAppointment[];
	awaitingPaymentAppointments: readonly ShiftVisitAppointment[];
	patientsById: ReadonlyMap<string, ShiftVisitPatient>;
	staffById: ReadonlyMap<string, ShiftVisitDoctor>;
	currentPatient?: ShiftVisitPatient | null | undefined;
	inChairAppointment?: ShiftVisitAppointment | null | undefined;
	manyDoctors: boolean;
	onSelectPatient: (patientId: string) => void;
	onOpenAppointmentEmk: (patientId: string) => void;
	onOpenCashier: (patientId: string) => void;
	onOpenQueueBoardModal: () => void;
	onOpenSchedule: () => void;
	canOpenCashier?: boolean | undefined;
}

export interface ShiftChairStatusCardProps {
	isShiftOpen?: boolean | undefined;
	onToggleShift?: (() => void) | undefined;
	inChairAppointment?: ShiftVisitAppointment | null | undefined;
	doctorFullName: string;
	cabinetName?: string;
	isSterilized?: boolean;
	assistantReady?: boolean;
	currentPatient?: ShiftHeroPatient | null | undefined;
	currentPatientHasCallablePhone?: boolean;
	currentPatientCallablePhone?: string | null;
	currentAppointmentReason?: string;
	nextAppointment?: ShiftHeroAppointment | null | undefined;
	nextAppointmentPatient?: ShiftHeroPatient | null | undefined;
	todayAppointmentsCount?: number;
	formatClockTime?: (isoString?: string) => string;
	onOpenVisit?: (patientId: string) => void;
	onOpenImaging?: (patientId: string) => void;
	onCallPatientError?: (msg: string) => void;
	onStartNextAppointment?: (patientId: string) => void;
	onOpenSchedule?: () => void;
	onConfirmHandover?: ((notes?: string) => void) | undefined;
	showHandoverBar?: boolean | undefined;
}
