/**
 * DENTE CRM — Mobile Patient Profile Hook
 * Layer 3: State, Selectors & Callbacks
 */

import { DEFAULT_CLINIC_TIMEZONE, getClinicTodayYmd, getClinicWallClockParts, isValidIanaTimeZone } from "@dental/shared/time/clinicTime";
import type { Appointment, Dashboard, Patient } from "@dental/shared";
import { useCallback, useMemo, useState } from "react";
import type { PatientCoreDraft } from "../../../AppConstants";
import { useOptionalAppLogicContext } from "../../../contexts/AppLogicContext";
import { useAppStore } from "../../../store/appStore";
import { usePatientStore } from "../../../store/patientStore";
import { useScheduleStore } from "../../../store/scheduleStore";
import { showToast } from "../../GlobalToast";
import { selectMobilePatientPlans } from "./MobilePatientPlansTab";
import type { MobilePatientTab } from "./types";

export interface UseMobilePatientProfileOptions {
	patient: Patient;
	propDashboard?: Dashboard | null | undefined;
	onNewAppointment?: ((patientId: string) => void) | undefined;
	updatePatientCoreDraft?: ((field: keyof PatientCoreDraft, value: string) => void) | undefined;
}

export function useMobilePatientProfile({
	patient,
	propDashboard,
	onNewAppointment,
	updatePatientCoreDraft,
}: UseMobilePatientProfileOptions) {
	const appLogic = useOptionalAppLogicContext();
	const dashboard = propDashboard ?? appLogic?.dashboard;

	const [activeTab, setActiveTab] = useState<MobilePatientTab>("card");
	const [isTaxModalOpen, setIsTaxModalOpen] = useState(false);

	const fullName = patient.fullName || "Пациент без имени";
	const balanceRub = Number(patient.balanceRub ?? 0);

	const patientAppointments = useMemo(() => {
		const list = (dashboard?.appointments ?? []).filter(
			(a: Appointment) => a?.patientId === patient.id,
		);
		return list.sort(
			(a: Appointment, b: Appointment) =>
				new Date(b?.startsAt ?? 0).getTime() -
				new Date(a?.startsAt ?? 0).getTime(),
		);
	}, [dashboard?.appointments, patient.id]);

	const patientStudies = useMemo(() => {
		const all = dashboard?.imagingStudies ?? [];
		return all.filter((s: NonNullable<Dashboard["imagingStudies"]>[number]) => String(s?.patientId) === String(patient.id));
	}, [dashboard?.imagingStudies, patient.id]);

	const patientInvoices = useMemo(() => {
		const all = dashboard?.invoices ?? [];
		return all.filter((inv: NonNullable<Dashboard["invoices"]>[number]) => String(inv?.patientId) === String(patient.id));
	}, [dashboard?.invoices, patient.id]);

	const patientPlans = useMemo(
		() => selectMobilePatientPlans(dashboard, patient.id),
		[dashboard, patient.id],
	);
	const plansCount = patientPlans === null ? undefined : patientPlans.length;

	const handleStartVisit = useCallback(() => {
		usePatientStore.getState().setSelectedPatientId(patient.id);
		useAppStore.getState().setCurrentView("visit");
		showToast(`Открыт приём: ${fullName}`, "success");
	}, [patient.id, fullName]);

	const handleBookAppointment = useCallback(() => {
		if (onNewAppointment) {
			onNewAppointment(patient.id);
			return;
		}
		const now = new Date();
		const tzRaw = dashboard?.clinicSettings?.profile?.timezone;
		const tz = typeof tzRaw === "string" && isValidIanaTimeZone(tzRaw.trim()) ? tzRaw.trim() : DEFAULT_CLINIC_TIMEZONE;
		const pad = (n: number) => String(n).padStart(2, "0");
		const todayIso = getClinicTodayYmd(tz, now);
		const currentHour = getClinicWallClockParts(now, tz).hour;
		const startHour = Math.min(Math.max(currentHour + 1, 9), 20);
		const endHour = Math.min(startHour + 1, 21);

		useScheduleStore.getState().setNewAppointmentDraft({
			patientId: patient.id,
			doctorUserId: "",
			assistantUserId: "",
			chairId: "",
			status: "planned",
			startsAt: `${todayIso}T${pad(startHour)}:00:00.000Z`,
			endsAt: `${todayIso}T${pad(endHour)}:00:00.000Z`,
			reason: "Консультация и осмотр",
			comment: "",
		});
		useAppStore.getState().setCurrentView("schedule");
		showToast(`Пациент ${fullName} выбран для записи`, "success");
	}, [onNewAppointment, patient.id, fullName]);

	const handleApplySomaticNorm = useCallback(() => {
		showToast("Применена физиологическая норма: соматически здоров", "success");
	}, []);

	return {
		dashboard,
		activeTab,
		setActiveTab,
		isTaxModalOpen,
		setIsTaxModalOpen,
		balanceRub,
		patientAppointments,
		patientStudies,
		patientInvoices,
		plansCount,
		handleStartVisit,
		handleBookAppointment,
		handleApplySomaticNorm,
	};
}
