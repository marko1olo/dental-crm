import { useMemo } from "react";
import {
	calculateDoctorShiftEarnings,
	kopecksToRubles,
	todayDateKeyInTimeZone,
} from "@dental/shared";
import { DEFAULT_CLINIC_TIMEZONE, getClinicWallClockParts } from "@dental/shared/time/clinicTime";
import { useClinicCapabilities } from "../../../hooks/useClinicCapabilities";
import { useDoctorTodayEarnings } from "../../../hooks/useDoctorTodayEarnings";
import { resolveDoctorUuid } from "../../../services/doctorWorkbenchApi";
import type { DoctorShiftStats } from "../../shift/DoctorShiftControlBar";
import type { DoctorShiftEmrSummary } from "../../shift/doctorShiftClose/doctorShiftCloseTypes";
import type { DoctorMobileShiftModalProps, UseDoctorMobileShiftReturn } from "./types";
import { useShiftAppointmentsFlow } from "./logic/useShiftAppointmentsFlow";
import { useShiftBatchSigning } from "./logic/useShiftBatchSigning";
import { useShiftEmergencyVisit } from "./logic/useShiftEmergencyVisit";

/**
 * Coordinates doctor shift schedule, chair occupancy, batch signing, and shift totals.
 */
export function useDoctorMobileShift(
	props: DoctorMobileShiftModalProps,
): UseDoctorMobileShiftReturn {
	const {
		initialDoctorId = "",
		initialDoctorName = "Врач не выбран",
		initialDoctorSpecialty = "",
		initialDoctorPhone,
		initialDoctorSnils,
		initialShiftDateIso = todayDateKeyInTimeZone(),
		clinicTimezone,
		initialAppointments,
		rawAppointments,
		patients,
		chairs,
		commissionPercent,
		onAppointmentUpdate,
		onEmergencyVisit,
		onShiftClose,
		onClose,
	} = props;

	const effectiveDoctorId = resolveDoctorUuid(initialDoctorId);

	const { isSoloDoctor } = useClinicCapabilities();
	const { summary: doctorTodaySummary } = useDoctorTodayEarnings(
		Boolean(props.isOpen && !isSoloDoctor && commissionPercent === undefined),
	);
	const resolvedCommissionPercent = isSoloDoctor
		? 0
		: (commissionPercent ?? doctorTodaySummary?.commissionPercent ?? 0);

	const flow = useShiftAppointmentsFlow({
		initialDoctorId: effectiveDoctorId,
		initialDoctorName,
		initialDoctorSpecialty,
		initialShiftDateIso,
		initialAppointments,
		rawAppointments,
		patients,
		chairs,
		onAppointmentUpdate,
	});

	const signing = useShiftBatchSigning({
		initialDoctorId: effectiveDoctorId,
		initialDoctorName,
		initialDoctorPhone,
		initialDoctorSnils,
		initialShiftDateIso,
		appointments: flow.appointments,
		setAppointments: flow.setAppointments,
		doctorAppointments: flow.doctorAppointments,
		onAppointmentUpdate,
	});

	const emergency = useShiftEmergencyVisit({
		initialDoctorId: effectiveDoctorId,
		initialDoctorName,
		initialShiftDateIso,
		clinicTimezone,
		commissionPercent: resolvedCommissionPercent,
		appointments: flow.appointments,
		setAppointments: flow.setAppointments,
		onAppointmentUpdate,
		onEmergencyVisit,
		onShiftClose,
		onClose,
	});

	const earnings = useMemo(() => {
		return calculateDoctorShiftEarnings(
			flow.doctorAppointments,
			effectiveDoctorId,
			initialShiftDateIso,
			resolvedCommissionPercent,
		);
	}, [
		flow.doctorAppointments,
		initialDoctorId,
		initialShiftDateIso,
		resolvedCommissionPercent,
	]);

	const chairLabel = useMemo(() => {
		const found = flow.doctorAppointments.find((apt) => apt.chairName?.trim());
		return found?.chairName?.trim() || undefined;
	}, [flow.doctorAppointments]);

	const shiftStats: DoctorShiftStats = useMemo(
		() => ({
			totalAppointments: earnings.totalAppointmentsCount,
			completedCount: earnings.completedAppointmentsCount,
			inProgressCount: earnings.inChairAppointmentsCount,
			totalRevenueRub: Math.round(kopecksToRubles(earnings.grossRevenueKop)),
			doctorCommissionPct: resolvedCommissionPercent,
			estimatedDoctorPayoutRub: Math.round(
				kopecksToRubles(earnings.totalEarnedDealKop),
			),
			hasActiveOvertime: getClinicWallClockParts(new Date(), DEFAULT_CLINIC_TIMEZONE).hour >= 21,
		}),
		[earnings, resolvedCommissionPercent],
	);

	const emrSummary: DoctorShiftEmrSummary = useMemo(
		() => ({
			signedCount: earnings.signedEmr043Count,
			pendingSignatureCount: signing.unsignedAppointmentIds.length,
			draftCount: Math.max(
				0,
				earnings.totalAppointmentsCount -
					earnings.signedEmr043Count -
					signing.unsignedAppointmentIds.length,
			),
		}),
		[earnings, signing.unsignedAppointmentIds.length],
	);

	return {
		appointments: flow.appointments,
		doctorAppointments: flow.doctorAppointments,
		filteredAppointments: flow.filteredAppointments,
		activeTab: flow.activeTab,
		setActiveTab: flow.setActiveTab,
		expandedAptId: flow.expandedAptId,
		setExpandedAptId: flow.setExpandedAptId,
		signingSession: signing.signingSession,
		setSigningSession: signing.setSigningSession,
		enteredSmsCode: signing.enteredSmsCode,
		setEnteredSmsCode: signing.setEnteredSmsCode,
		smsCountdown: signing.smsCountdown,
		isSubmittingCode: signing.isSubmittingCode,
		loadError: flow.loadError,
		retryLoad: flow.retryLoad,
		earnings,
		unsignedAppointmentIds: signing.unsignedAppointmentIds,
		shiftStats,
		emrSummary,
		formattedShiftDate: emergency.formattedShiftDate,
		chairStatus: flow.chairStatus,
		setChairStatus: flow.setChairStatus,
		isSoloDoctor,
		chairLabel,
		handleStatusChange: flow.handleStatusChange,
		handleInitiateBatchSigning: signing.handleInitiateBatchSigning,
		handleInitiateSingleSmsSigning: signing.handleInitiateSingleSmsSigning,
		handleConfirmSmsSigning: signing.handleConfirmSmsSigning,
		handleSessionPepSigning: signing.handleSessionPepSigning,
		handleConfirmCloseShift: emergency.handleConfirmCloseShift,
		handleEmergencyVisit: emergency.handleEmergencyVisit,
	};
}
