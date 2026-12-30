import { useMemo } from "react";
import { useAppLogicContext } from "../../contexts/AppLogicContext";
import { usePatientStore } from "../../store/patientStore";
import {
	calculatePatientFinancialStatus,
	formatPatientInitials,
	formatPhoneDisplay,
	getAvatarColor,
	resolvePatientFromPhone,
	resolvePatientUpcomingAppointment,
} from "../../store/telephonyStore";
import type { WhatsAppChatPanelProps } from "./WhatsAppChatPanel";

export function useWhatsAppPatientDetails({
	patientId,
	patientPhone,
	patientName,
}: WhatsAppChatPanelProps) {
	const ctx = useAppLogicContext();
	const dashboard = ctx?.dashboard;
	const selectedPatientId = usePatientStore((s) => s.selectedPatientId);
	const effectivePatientId = patientId || selectedPatientId || null;

	const patient = useMemo(() => {
		if (!dashboard?.patients) return null;
		if (effectivePatientId) {
			const p = dashboard.patients.find((item) => item.id === effectivePatientId);
			if (p) return p;
		}
		if (patientPhone) {
			return resolvePatientFromPhone(dashboard.patients, patientPhone);
		}
		return null;
	}, [dashboard?.patients, effectivePatientId, patientPhone]);

	const effectivePhone: string = (typeof patient?.phone === "string" ? patient.phone : null) || patientPhone || "";
	const effectiveName: string = (typeof patient?.fullName === "string" ? patient.fullName : null) || patientName || "Пациент клиники";
	const formattedPhone = formatPhoneDisplay(effectivePhone);
	const initials = formatPatientInitials(effectiveName);
	const avatarColors = getAvatarColor(effectiveName);

	const financialSummary = useMemo(() => {
		return calculatePatientFinancialStatus(
			patient,
			dashboard?.patientInsights?.find((pi) => pi.patientId === patient?.id),
			dashboard?.insuranceContracts,
		);
	}, [patient, dashboard?.patientInsights, dashboard?.insuranceContracts]);

	const clinicTimezone = dashboard?.clinicSettings?.profile?.timezone?.trim() || undefined;
	const upcomingAppointment = useMemo(() => {
		return resolvePatientUpcomingAppointment(
			patient?.id || null,
			dashboard?.appointments,
			dashboard?.clinicSettings?.staff,
			dashboard?.todayIso,
			clinicTimezone,
		);
	}, [patient?.id, dashboard?.appointments, dashboard?.clinicSettings?.staff, dashboard?.todayIso, clinicTimezone]);

	const activeTreatmentPlan = useMemo(() => {
		const planItems = dashboard?.treatmentPlanItems?.filter((pi) => pi.patientId === patient?.id);
		if (planItems && planItems.length > 0) {
			const totalRub = planItems.reduce(
				(acc, it) => acc + (it.unitPriceRub * it.quantity - it.discountRub),
				0,
			);
			return {
				title: planItems[0]?.snapshotServiceName || "План лечения",
				totalRub: String(totalRub),
			};
		}
		return null;
	}, [dashboard?.treatmentPlanItems, patient?.id]);

	return {
		dashboard,
		effectivePatientId,
		patient,
		effectivePhone,
		effectiveName,
		formattedPhone,
		initials,
		avatarColors,
		financialSummary,
		upcomingAppointment,
		activeTreatmentPlan,
	};
}
