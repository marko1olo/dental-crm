import type { Appointment, Dashboard, Patient } from "@dental/shared";
import { useEffect, useMemo, useRef, useState } from "react";
import { checkAppointmentResourceCollision } from "../../utils/scheduleCollisionUtils";
import { isTechnicalBreakAppointment } from "./scheduleCatalogData";
import { isNegativeAllergyStatement } from "../../utils/somaticNorm";
import {
	buildLabOrderLookupMaps,
	findLabOrderO1,
	getAppointmentDurationMinutes,
	calculateAppointmentSpan,
	resolveAppointmentLabStatus,
	isAppointmentCito,
} from "./appointmentCardHelpers";
import type { AppointmentCardProps } from "./AppointmentCardTypes";
import { extractTeethList } from "./appointmentCardModules/AppointmentCardTeethList";
import { useAppointmentCardActions } from "./useAppointmentCardActions";
import { useAppointmentCardDrag } from "./useAppointmentCardDrag";
import { useAppStore } from "../../store/appStore";
import { useEffectiveClinicTimezone } from "../../lib/effectiveClinicTimezone";
import { isPlainRecord, readOptionalStringProp } from "../../utils/typeGuards";

function readStateProp(obj: unknown, key: string): unknown {
	return isPlainRecord(obj) ? obj[key] : undefined;
}

export * from "./useAppointmentCardActions";
export * from "./useAppointmentCardDrag";

export interface PatientClinicalAnamnesis {
	readonly balance?: number | string | null | undefined;
	readonly allergies?: string | null | undefined;
	readonly chronicDiseases?: string | null | undefined;
	readonly anamnesis?: {
		readonly allergies?: string | null | undefined;
		readonly chronicDiseases?: string | null | undefined;
	} | undefined;
}

export interface AppointmentScheduleMeta {
	readonly durationMinutes?: number | undefined;
	readonly isCito?: boolean | undefined;
	readonly cito?: boolean | undefined;
}

export interface LabOrderLookupItem {
	readonly id?: string | undefined;
	readonly appointmentId?: string | number | undefined;
	readonly patientId?: string | number | undefined;
	readonly [key: string]: unknown;
}

export function useAppointmentCardState(props: AppointmentCardProps) {
	const {
		appointment, dashboard, appointmentLabels, appointmentDraft, appointmentEditing,
		appointmentHasOpenVisit, formatTime, patientName, openAppointmentEditor, repeatAppointment,
		copyAppointmentToBuffer, updateAppointmentScheduleDraft, saveAppointmentSchedule,
		normalizedAppointmentStatus, toDateTimeLocalValue, activeVisitLockedAppointmentStatuses,
		onOpenVisit, onOpenWaitlistForSlot,
	} = props;

	const staffList = dashboard?.clinicSettings?.staff ?? [];
	const appointmentDoctor = staffList.find((m) => m?.id === appointment?.doctorUserId);
	const appointmentAssistant = appointment?.assistantUserId ? staffList.find((m) => m?.id === appointment.assistantUserId) : null;
	const appointmentChair = (dashboard?.clinicSettings?.chairs ?? []).find((c) => c?.id === appointment?.chairId);
	const appointmentPatient = (dashboard?.patients ?? []).find((p) => p?.id === appointment?.patientId);

	const patientBalance = useMemo(() => {
		const raw = appointmentPatient?.balanceRub ?? readStateProp(appointmentPatient, "balance");
		if (raw === undefined || raw === null || raw === "") return null;
		const num = Number(raw);
		return Number.isFinite(num) ? num : null;
	}, [appointmentPatient]);

	const appointmentPatientName = isTechnicalBreakAppointment(appointment) && !appointment?.patientId
		? appointment?.reason || "Служебный перерыв"
		: (typeof patientName === "function" ? patientName(dashboard?.patients ?? [], appointment?.patientId ?? null) : "") || "";

	const durationMinutes = useMemo(() => {
		const rawDuration = readStateProp(appointment, "durationMinutes");
		const fallbackDuration = typeof rawDuration === "number" && Number.isFinite(rawDuration) ? rawDuration : 30;
		return getAppointmentDurationMinutes(appointment?.startsAt, appointment?.endsAt, fallbackDuration);
	}, [appointment]);
	const isMultiHour = durationMinutes >= 60;
	const slotSpan = calculateAppointmentSpan(durationMinutes);

	const collision = useMemo(() => {
		if (!appointmentEditing || !appointmentDraft) {
			return { hasCollision: false, conflictType: null, conflictingAppointment: null, message: null };
		}
		return checkAppointmentResourceCollision(appointmentDraft, dashboard?.appointments, {
			excludeAppointmentId: appointment.id,
			staff: dashboard?.clinicSettings?.staff,
			chairs: dashboard?.clinicSettings?.chairs,
			patients: dashboard?.patients,
			formatTimeFn: (iso) => toDateTimeLocalValue(iso, dashboard?.clinicSettings?.profile?.timezone).slice(11, 16),
		});
	}, [appointmentEditing, appointmentDraft, appointment.id, dashboard, toDateTimeLocalValue]);

	const activeScheduleCollision = useMemo(() => {
		const curDoc = appointment?.doctorUserId;
		const curCh = appointment?.chairId;
		const curPat = appointment?.patientId;
		const curStart = new Date(appointment?.startsAt ?? "").getTime();
		const curEnd = new Date(appointment?.endsAt ?? "").getTime();
		if (!curStart || !curEnd || appointment?.status === "cancelled" || appointment?.status === "no_show") return null;

		const conflicting = (dashboard?.appointments ?? []).find((other) => {
			if (other.id === appointment.id || other.status === "cancelled" || other.status === "no_show") return false;
			const isOverlap = curStart < new Date(other.endsAt).getTime() && curEnd > new Date(other.startsAt).getTime();
			if (!isOverlap) return false;
			return Boolean((curDoc && other.doctorUserId === curDoc) || (curCh && other.chairId === curCh) || (curPat && other.patientId === curPat));
		});
		if (!conflicting) return null;

		const sameDoctor = Boolean(curDoc && conflicting.doctorUserId === curDoc);
		const sameChair = Boolean(curCh && conflicting.chairId === curCh);
		const samePatient = Boolean(curPat && conflicting.patientId === curPat);
		const message = sameDoctor && !sameChair ? "Коллизия: врач записан в два кабинета одновременно"
			: sameDoctor && sameChair ? "Коллизия: двойная запись у врача в одном кабинете"
			: sameChair ? "Коллизия: наложение двух пациентов в одном кабинете"
			: "Коллизия: пациент записан на два приема одновременно";

		return { conflicting, sameDoctor, sameChair, samePatient, message };
	}, [appointment, dashboard?.appointments]);

	const activePatients = useMemo(() => (dashboard?.patients ?? []).filter((p) => p.status === "active"), [dashboard?.patients]);
	const activeDoctors = useMemo(() => staffList.filter((m) => m.active && (m.role === "doctor" || m.role === "owner")), [staffList]);
	const activeAssistants = useMemo(() => staffList.filter((m) => m.active && m.role === "assistant"), [staffList]);
	const activeChairs = useMemo(() => (dashboard?.clinicSettings?.chairs ?? []).filter((c) => c.active), [dashboard?.clinicSettings?.chairs]);

	const [isHoverPreviewOpen, setIsHoverPreviewOpen] = useState(false);
	const [isMobileSheetOpen, setIsMobileSheetOpen] = useState(false);
	const hoverTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

	const handleCardMouseEnter = () => {
		if (hoverTimeoutRef.current) clearTimeout(hoverTimeoutRef.current);
		hoverTimeoutRef.current = setTimeout(() => setIsHoverPreviewOpen(true), 80);
	};

	const handleCardMouseLeave = () => {
		if (hoverTimeoutRef.current) {
			clearTimeout(hoverTimeoutRef.current);
			hoverTimeoutRef.current = null;
		}
		setIsHoverPreviewOpen(false);
	};

	useEffect(() => {
		return () => {
			if (hoverTimeoutRef.current) clearTimeout(hoverTimeoutRef.current);
		};
	}, []);

	useEffect(() => {
		const handleKeyDown = (e: KeyboardEvent) => {
			if (e.key === "Escape") {
				setIsMobileSheetOpen(false);
				setIsHoverPreviewOpen(false);
			}
		};
		if (isMobileSheetOpen || isHoverPreviewOpen) document.addEventListener("keydown", handleKeyDown);
		return () => document.removeEventListener("keydown", handleKeyDown);
	}, [isMobileSheetOpen, isHoverPreviewOpen]);

	const cardTeeth = useMemo(() => extractTeethList(appointment), [appointment]);

	const somaticAlert = useMemo(() => {
		const anamnesis = readStateProp(appointmentPatient, "anamnesis");
		const chronic =
			readOptionalStringProp(anamnesis, "chronicDiseases") ||
			readOptionalStringProp(appointmentPatient, "chronicDiseases");
		if (chronic && chronic.trim()) return `Соматика: ${chronic.trim()}`;
		const match = (appointmentPatient?.notes || "").match(/(диабет|гипертони[яеи]|астм[аеы]|онколог|кардио|сердечн|гепатит|эпилепси)[^.;\n]*/i);
		return match ? `Соматика: ${match[0].trim()}` : null;
	}, [appointmentPatient]);

	const allergyAlert = useMemo(() => {
		const anamnesis = readStateProp(appointmentPatient, "anamnesis");
		const raw =
			readOptionalStringProp(appointmentPatient, "allergies") ||
			readOptionalStringProp(anamnesis, "allergies");
		if (raw && raw.trim() && !isNegativeAllergyStatement(raw)) return `Внимание: ${raw.trim()}`;
		const match = (appointmentPatient?.notes || "").match(/аллерги[яеи][^.;\n]*/i);
		if (match && !isNegativeAllergyStatement(match[0])) return `Внимание: ${match[0].trim()}`;
		const r = appointment?.reason || "";
		if ((/лидокаин/i.test(r) || /аллерги/i.test(r)) && !isNegativeAllergyStatement(r)) return "Внимание: Аллергия на лидокаин";
		return null;
	}, [appointmentPatient, appointment?.reason]);

	const labOrdersLookup = useMemo(() => {
		return buildLabOrderLookupMaps(dashboard?.labOrders);
	}, [dashboard?.labOrders]);

	const activeClinicId =
		useAppStore((s) => s.activeClinicId) ?? useAppStore.getState().activeClinicId;
	const effectiveClinicTimezone = useEffectiveClinicTimezone(
		activeClinicId && activeClinicId !== "all"
			? undefined
			: dashboard?.clinicSettings?.profile?.timezone,
	);
	const labReadinessAlert = useMemo(() => {
		const matchedLabOrder = findLabOrderO1(labOrdersLookup, appointment?.id, undefined, appointment?.patientId);
		const labStatus = resolveAppointmentLabStatus(
			appointment,
			matchedLabOrder,
			appointment?.startsAt ? new Date(appointment.startsAt) : new Date(),
			effectiveClinicTimezone,
		);
		if (labStatus?.state === "ready_in_clinic") {
			return (
				labStatus.readinessText ||
				`Работа из ЗТЛ доставлена${labStatus.workTypeRu ? `: ${labStatus.workTypeRu}` : ""}${labStatus.toothFdi ? `, зуб ${labStatus.toothFdi}` : ""}`
			);
		}
		return null;
	}, [appointment, labOrdersLookup, effectiveClinicTimezone]);

	const {
		isQuickStatusUpdating, optimisticStatus, setOptimisticStatus,
		handleQuickStatusChange, handleShiftAppointmentTime, handleCardKeyDown,
	} = useAppointmentCardActions({
		appointment, dashboard, appointmentDraft, appointmentEditing, appointmentHasOpenVisit,
		appointmentLabels, appointmentPatient, appointmentPatientName, appointmentDoctor, appointmentChair,
		activeVisitLockedAppointmentStatuses, formatTime, patientName, normalizedAppointmentStatus,
		updateAppointmentScheduleDraft, saveAppointmentSchedule, openAppointmentEditor, repeatAppointment,
		copyAppointmentToBuffer, onOpenVisit, onOpenWaitlistForSlot,
	});

	const dragUtils = useAppointmentCardDrag({
		appointment,
		collisionAppointments: dashboard?.appointments,
	});

	const displayStatus = optimisticStatus ?? appointment?.status;
	const isCito = isAppointmentCito(appointment);
	const isLockedStatus = Boolean(appointmentHasOpenVisit && activeVisitLockedAppointmentStatuses?.has?.(displayStatus));

	return {
		appointmentDoctor, appointmentAssistant, appointmentChair, appointmentPatient,
		appointmentPatientName, patientBalance, durationMinutes, isMultiHour, slotSpan,
		collision, activeScheduleCollision, activePatients, activeDoctors, activeAssistants,
		activeChairs, isQuickStatusUpdating, optimisticStatus, setOptimisticStatus, isHoverPreviewOpen,
		setIsHoverPreviewOpen, isMobileSheetOpen, setIsMobileSheetOpen, hoverTimeoutRef,
		handleCardMouseEnter, handleCardMouseLeave, cardTeeth, somaticAlert, allergyAlert,
		labReadinessAlert,
		handleQuickStatusChange, handleShiftAppointmentTime, handleCardKeyDown, displayStatus,
		isCito, isLockedStatus, dragUtils,
	};
}
