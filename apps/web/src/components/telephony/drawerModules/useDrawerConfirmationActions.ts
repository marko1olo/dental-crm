import { useEffect, useRef, useState } from "react";
import { generateUuidV7, type Dashboard } from "@dental/shared";
import { denteClinicalMutationHeaders } from "../../../lib/denteRequestHeaders";
import type { IncomingCallPayload } from "../../../store/telephonyTypes";
import type { UseIncomingCallDataResult } from "../useIncomingCallData";
import { generateAppointmentConfirmationMessage, openWhatsAppChat } from "../../../store/telephonyStore";
import { showToast } from "../../GlobalToast";
import { copyToClinicClipboard } from "../../ui/CopyableValue.js";
import { clientLogger } from "../../../services/logging/clientLogger";
import { emitClinicEvent } from "../../../lib/clinicEventBus";

const COPY_FEEDBACK_RESET_MS = 2000;

export function buildDrawerAppointmentConfirmationMessage(params: {
	patientName: string;
	doctorName?: string | null | undefined;
	appointmentStartsAt: string;
	dashboard: Dashboard | null | undefined;
}): string {
	const profile = params.dashboard?.clinicSettings?.profile;
	const clinicName = profile?.clinicName?.trim() || undefined;
	const clinicAddress = profile?.address?.trim() || undefined;
	const clinicTimezone = profile?.timezone?.trim() || undefined;
	return generateAppointmentConfirmationMessage({
		patientName: params.patientName,
		doctorName: params.doctorName,
		appointmentStartsAt: params.appointmentStartsAt,
		clinicName,
		clinicAddress,
		clinicTimezone,
	});
}

export function useDrawerConfirmationActions(params: {
	currentCall: IncomingCallPayload | null;
	callData: UseIncomingCallDataResult;
	dashboard: Dashboard | null | undefined;
}) {
	const { currentCall, callData, dashboard } = params;
	const [smsCopied, setSmsCopied] = useState(false);
	const copiedTimerRef = useRef<number | null>(null);
	const [isConfirmingAppointment, setIsConfirmingAppointment] = useState(false);
	const [confirmedAppointmentId, setConfirmedAppointmentId] = useState<string | null>(null);

	useEffect(() => {
		return () => {
			if (copiedTimerRef.current !== null) {
				window.clearTimeout(copiedTimerRef.current);
				copiedTimerRef.current = null;
			}
		};
	}, []);

	const handleConfirmAppointment = async () => {
		const upcoming = callData.upcomingAppointment;
		if (!upcoming?.appointmentId) {
			showToast("Нет предстоящих запланированных записей для подтверждения", "info");
			return;
		}
		setIsConfirmingAppointment(true);
		try {
			const res = await fetch(`/api/appointments/${encodeURIComponent(upcoming.appointmentId)}/status`, {
				method: "PATCH",
				headers: {
					...denteClinicalMutationHeaders({ "Content-Type": "application/json" }),
					"Idempotency-Key": generateUuidV7(),
				},
				body: JSON.stringify({ status: "confirmed" }),
			});
			if (!res.ok) {
				let errJson: unknown = null;
				try {
					errJson = await res.json();
				} catch (parseErr) {
					clientLogger.warn("[useDrawerConfirmationActions] Failed to parse error JSON:", parseErr);
				}
				const root = typeof errJson === "object" && errJson !== null ? errJson : null;
				const errBody =
					root && "data" in root && typeof root.data === "object" && root.data !== null
						? root.data
						: root;
				const bodyMessage =
					errBody && "message" in errBody && typeof errBody.message === "string" && errBody.message ? errBody.message : undefined;
				const bodyError =
					errBody && "error" in errBody && typeof errBody.error === "string" && errBody.error ? errBody.error : undefined;
				const errMsg = bodyMessage || bodyError || "Не удалось подтвердить приём в расписании";
				showToast(errMsg, "error");
				return;
			}
			setConfirmedAppointmentId(upcoming.appointmentId);
			showToast(
				`Приём подтверждён в расписании (${upcoming.formattedTime}${upcoming.doctorName ? `, ${upcoming.doctorName}` : ""})`,
				"success",
			);
			emitClinicEvent("schedule:appointment-status-updated", { appointmentId: upcoming.appointmentId, status: "confirmed" });
		} catch (err: unknown) {
			const errMsg = err instanceof Error ? err.message : "Ошибка сети при подтверждении приёма";
			showToast(errMsg, "error");
		} finally {
			setIsConfirmingAppointment(false);
		}
	};

	const handleSendWhatsAppConfirmation = () => {
		if (!callData.upcomingAppointment || !currentCall?.phone) {
			showToast("Нет предстоящих запланированных записей для подтверждения", "info");
			return;
		}
		const msg = buildDrawerAppointmentConfirmationMessage({
			patientName: callData.callerName,
			doctorName: callData.upcomingAppointment.doctorName,
			appointmentStartsAt: callData.upcomingAppointment.startsAt,
			dashboard,
		});
		openWhatsAppChat(currentCall.phone, msg);
		showToast(`Подтверждение приёма отправлено в WhatsApp (${callData.callerName})`, "success");
	};

	const handleCopySmsConfirmation = () => {
		if (!callData.upcomingAppointment) {
			showToast("Нет предстоящих запланированных записей для подтверждения", "info");
			return;
		}
		const msg = buildDrawerAppointmentConfirmationMessage({
			patientName: callData.callerName,
			doctorName: callData.upcomingAppointment.doctorName,
			appointmentStartsAt: callData.upcomingAppointment.startsAt,
			dashboard,
		});
		void copyToClinicClipboard(msg).then((copied) => {
			if (copied) {
				setSmsCopied(true);
				showToast("Текст SMS-подтверждения скопирован в буфер", "success");
				if (copiedTimerRef.current !== null) {
					window.clearTimeout(copiedTimerRef.current);
				}
				copiedTimerRef.current = window.setTimeout(() => {
					copiedTimerRef.current = null;
					setSmsCopied(false);
				}, COPY_FEEDBACK_RESET_MS);
			} else {
				setSmsCopied(false);
				showToast("Не удалось скопировать текст SMS-подтверждения", "warning");
			}
		});
	};

	return {
		smsCopied,
		isConfirmingAppointment,
		confirmedAppointmentId,
		handleConfirmAppointment,
		handleSendWhatsAppConfirmation,
		handleCopySmsConfirmation,
	};
}
