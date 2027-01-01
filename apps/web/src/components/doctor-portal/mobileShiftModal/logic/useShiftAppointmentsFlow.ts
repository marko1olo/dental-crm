import { useState, useEffect, useMemo, useCallback } from "react";
import {
	filterDoctorShiftAppointments,
	transitionAppointmentStatus,
	adaptToDoctorShiftAppointments,
	DOCTOR_APPOINTMENT_STATUS_META,
	todayDateKeyInTimeZone,
	type DoctorShiftAppointment,
	type DoctorAppointmentStatus,
	type RawAppointmentInput,
	type RawChairInput,
	type RawPatientInput,
} from "@dental/shared";
import { isDemoShowcaseMode } from "../../../../lib/demoMode.js";
import { fetchDoctorShiftAppointmentsPage } from "../../../../services/doctorWorkbenchApi.js";
import { clientLogger } from "../../../../services/logging/clientLogger.js";
import { showToast } from "../../../GlobalToast";
import { getShowcaseShiftAppointments } from "../shiftApiUtils";
import type { ChairStatusType, DoctorShiftTab } from "../types";

const EMPTY_APPOINTMENTS: readonly DoctorShiftAppointment[] = [];

export interface UseShiftAppointmentsFlowParams {
	initialDoctorId: string;
	initialDoctorName: string;
	initialDoctorSpecialty: string;
	initialShiftDateIso: string;
	initialAppointments?: readonly DoctorShiftAppointment[] | undefined;
	rawAppointments?: readonly RawAppointmentInput[] | undefined;
	patients?: readonly RawPatientInput[] | undefined;
	chairs?: readonly RawChairInput[] | undefined;
	onAppointmentUpdate?: ((appointments: readonly DoctorShiftAppointment[]) => void) | undefined;
}

export interface UseShiftAppointmentsFlowReturn {
	appointments: readonly DoctorShiftAppointment[];
	setAppointments: React.Dispatch<React.SetStateAction<readonly DoctorShiftAppointment[]>>;
	doctorAppointments: readonly DoctorShiftAppointment[];
	filteredAppointments: readonly DoctorShiftAppointment[];
	activeTab: DoctorShiftTab;
	setActiveTab: (tab: DoctorShiftTab) => void;
	expandedAptId: string | null;
	setExpandedAptId: (id: string | null | ((prev: string | null) => string | null)) => void;
	chairStatus: ChairStatusType;
	setChairStatus: (status: ChairStatusType) => void;
	loadError: string | null;
	retryLoad: () => void;
	handleStatusChange: (appointmentId: string, newStatus: DoctorAppointmentStatus) => void;
}

/**
 * Manages appointment list hydration, filtering by status tabs, chair occupancy,
 * and status transitions without blocking doctor autonomy.
 */
export function useShiftAppointmentsFlow({
	initialDoctorId,
	initialDoctorName,
	initialDoctorSpecialty,
	initialShiftDateIso,
	initialAppointments = EMPTY_APPOINTMENTS,
	rawAppointments,
	patients,
	chairs,
	onAppointmentUpdate,
}: UseShiftAppointmentsFlowParams): UseShiftAppointmentsFlowReturn {
	const [appointments, setAppointments] = useState<readonly DoctorShiftAppointment[]>(() => {
		if (initialAppointments && initialAppointments.length > 0) {
			return initialAppointments;
		}
		if (rawAppointments && rawAppointments.length > 0) {
			const adapted = adaptToDoctorShiftAppointments({
				appointments: rawAppointments,
				doctorId: initialDoctorId,
				doctorName: initialDoctorName,
				doctorSpecialty: initialDoctorSpecialty,
				shiftDateIso: initialShiftDateIso,
				patients,
				chairs,
			});
			if (adapted.length > 0) {
				return adapted;
			}
		}
		if (isDemoShowcaseMode()) {
			return getShowcaseShiftAppointments(
				initialDoctorId,
				initialDoctorName,
				initialDoctorSpecialty,
				initialShiftDateIso,
			);
		}
		return EMPTY_APPOINTMENTS;
	});

	const [activeTab, setActiveTab] = useState<DoctorShiftTab>("all");
	const [expandedAptId, setExpandedAptId] = useState<string | null>(null);
	const [loadError, setLoadError] = useState<string | null>(null);
	const [reloadTick, setReloadTick] = useState<number>(0);
	const [chairStatus, setChairStatus] = useState<ChairStatusType>(() => {
		return appointments.some((a) => a.status === "in_chair") ? "in_chair" : "free";
	});

	const retryLoad = useCallback(() => {
		setReloadTick((prev) => prev + 1);
	}, []);

	useEffect(() => {
		if (initialAppointments && initialAppointments.length > 0) {
			setAppointments(initialAppointments);
			setLoadError(null);
			return;
		}
		if (rawAppointments && rawAppointments.length > 0) {
			const adapted = adaptToDoctorShiftAppointments({
				appointments: rawAppointments,
				doctorId: initialDoctorId,
				doctorName: initialDoctorName,
				doctorSpecialty: initialDoctorSpecialty,
				shiftDateIso: initialShiftDateIso,
				patients,
				chairs,
			});
			if (adapted.length > 0) {
				setAppointments(adapted);
				setLoadError(null);
				return;
			}
		}
		if (isDemoShowcaseMode()) {
			setAppointments(
				getShowcaseShiftAppointments(
					initialDoctorId,
					initialDoctorName,
					initialDoctorSpecialty,
					initialShiftDateIso,
				),
			);
			setLoadError(null);
			return;
		}

		if (!initialDoctorId) return;
		const controller = new AbortController();
		const targetDate = initialShiftDateIso?.split("T")[0] || todayDateKeyInTimeZone();

		const loadLiveAppointments = async () => {
			setLoadError(null);
			try {
				const page = await fetchDoctorShiftAppointmentsPage({
					doctorId: initialDoctorId,
					date: targetDate,
					signal: controller.signal,
				});
				if (controller.signal.aborted) return;
				if (page.truncated) {
					showToast(
						"Показаны первые 1 000 записей смены. Уточните дату или врача, чтобы увидеть остальные.",
						"warning",
						6000,
					);
				}
				const adapted = adaptToDoctorShiftAppointments({
					appointments: page.appointments,
					doctorId: initialDoctorId,
					doctorName: initialDoctorName,
					doctorSpecialty: initialDoctorSpecialty,
					shiftDateIso: targetDate,
					patients,
					chairs,
				});
				setAppointments(adapted);
				onAppointmentUpdate?.(adapted);
			} catch (err: unknown) {
				if (controller.signal.aborted || (err instanceof Error && err.name === "AbortError")) {
					return;
				}
				clientLogger.warn(
					"[DoctorMobileShiftModal] Ошибка загрузки расписания смены",
					err,
				);
				setLoadError(
					err instanceof Error
						? err.message
						: "Не удалось загрузить расписание смены врача",
				);
			}
		};

		void loadLiveAppointments();
		return () => {
			controller.abort();
		};
	}, [
		initialAppointments,
		rawAppointments,
		initialDoctorId,
		initialDoctorName,
		initialDoctorSpecialty,
		initialShiftDateIso,
		patients,
		chairs,
		onAppointmentUpdate,
		reloadTick,
	]);

	const doctorAppointments = useMemo(() => {
		return filterDoctorShiftAppointments(
			appointments,
			initialDoctorId,
			initialShiftDateIso,
		);
	}, [appointments, initialDoctorId, initialShiftDateIso]);

	const filteredAppointments = useMemo(() => {
		return doctorAppointments.filter((apt) => {
			if (activeTab === "in_chair") return apt.status === "in_chair";
			if (activeTab === "waiting") return apt.status === "waiting";
			if (activeTab === "completed") return apt.status === "completed";
			if (activeTab === "needs_sign") {
				return apt.status === "completed" && apt.emrCard043uStatus !== "signed";
			}
			return true;
		});
	}, [doctorAppointments, activeTab]);

	const handleStatusChange = useCallback(
		(appointmentId: string, newStatus: DoctorAppointmentStatus) => {
			const updated = appointments.map((apt) => {
				if (apt.id === appointmentId) {
					return transitionAppointmentStatus(apt, newStatus);
				}
				return apt;
			});
			setAppointments(updated);
			onAppointmentUpdate?.(updated);

			if (newStatus === "in_chair") {
				setChairStatus("in_chair");
			} else if (newStatus === "completed") {
				const hasOtherInChair = updated.some(
					(a) => a.id !== appointmentId && a.status === "in_chair",
				);
				if (!hasOtherInChair) {
					setChairStatus("free");
				}
			}

			const statusTitle = DOCTOR_APPOINTMENT_STATUS_META[newStatus].labelRu;
			showToast(`Статус приема изменен: ${statusTitle}`, "info");
		},
		[appointments, onAppointmentUpdate],
	);

	return {
		appointments,
		setAppointments,
		doctorAppointments,
		filteredAppointments,
		activeTab,
		setActiveTab,
		expandedAptId,
		setExpandedAptId,
		chairStatus,
		setChairStatus,
		loadError,
		retryLoad,
		handleStatusChange,
	};
}
