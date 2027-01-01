import React, { useEffect, useMemo, useState } from "react";
import { type Chair, type Dashboard, patientSchema, type Patient, type StaffMember } from "@dental/shared";
import { logger } from "../../../utils/logger.js";
import { useOptionalAppLogicContext } from "../../../contexts/AppLogicContext";
import { isPlainRecord } from "../../../lib/apiResponseHandler";
import { getDenteAuthHeaders } from "../../../lib/denteRequestHeaders";
import { createPatientRecord, PatientConflictError } from "../../../services/patientsApi";
import { useAppStore } from "../../../store/appStore";
import { usePatientStore } from "../../../store/patientStore";
import { useScheduleStore } from "../../../store/scheduleStore";
import {
	type CallOutcome,
	generateAppointmentConfirmationMessage,
	isTelephonyAtsConnected,
	openWhatsAppChat,
	useTelephonyStore,
} from "../../../store/telephonyStore";
import { useUiSurfaceStore } from "../../../store/uiSurfaceStore";
import { showToast } from "../../GlobalToast";
import { copyToClinicClipboard } from "../../ui/CopyableValue.js";
import { computeQuickBookingSlots, type QuickSlotType } from "../IncomingCallQuickBooking";
import { captureLeadFromIncomingCall } from "../telephonyAttribution";
import { useIncomingCallData } from "../useIncomingCallData";
import {
	DEFAULT_CLINIC_BRAND_NAME,
	DEFAULT_DOCTOR_FALLBACK_ID,
	QUICK_BOOKING_REASON_BY_SLOT,
	QUICK_BOOKING_TOAST_LABEL_BY_SLOT,
} from "./incomingCallConstants";
import {
	buildQuickBookingComment,
	isCallAnsweredStatus,
	isCallEndedStatus,
} from "./incomingCallUtils";
import type { IncomingCallPopupController } from "./types";

export function buildIncomingCallConfirmationMessage(params: {
	callerName: string;
	upcomingAppointment: { doctorName?: string | null | undefined; startsAt: string } | null | undefined;
	dashboard: Dashboard | null | undefined;
}): string | null {
	if (!params.upcomingAppointment) return null;
	const profile = params.dashboard?.clinicSettings?.profile;
	return generateAppointmentConfirmationMessage({
		patientName: params.callerName,
		doctorName: params.upcomingAppointment.doctorName || null,
		appointmentStartsAt: params.upcomingAppointment.startsAt,
		clinicName: profile?.clinicName?.trim() || DEFAULT_CLINIC_BRAND_NAME || undefined,
		clinicAddress: profile?.address?.trim() || undefined,
		clinicTimezone: profile?.timezone?.trim() || undefined,
	});
}

export function useIncomingCallPopupController(
	initialExpanded = false,
	suppressCallModal = false,
): IncomingCallPopupController {
	const activeCall = useTelephonyStore((s) => s.activeCall);
	const dismissCall = useTelephonyStore((s) => s.dismissCall);
	const answerCall = useTelephonyStore((s) => s.answerCall);
	const rejectCall = useTelephonyStore((s) => s.rejectCall);
	const endCall = useTelephonyStore((s) => s.endCall);
	const connectCall = useTelephonyStore((s) => s.connectCall);
	const isMuted = useTelephonyStore((s) => s.isMuted);
	const toggleMute = useTelephonyStore((s) => s.toggleMute);
	const agentState = useTelephonyStore((s) => s.agentState);
	const setAgentState = useTelephonyStore((s) => s.setAgentState);
	const isCallDrawerOpen = useTelephonyStore((s) => s.isCallDrawerOpen);
	const openCallDrawer = useTelephonyStore((s) => s.openCallDrawer);
	const closeCallDrawer = useTelephonyStore((s) => s.closeCallDrawer);
	const toggleCallDrawer = useTelephonyStore((s) => s.toggleCallDrawer);
	const recordCallOutcome = useTelephonyStore((s) => s.recordCallOutcome);
	const switchLine = useTelephonyStore((s) => s.switchLine);
	const activeLineId = useTelephonyStore((s) => s.activeLineId);
	const line1 = useTelephonyStore((s) => s.line1);
	const line2 = useTelephonyStore((s) => s.line2);
	const isRealtimeWsConnected = useTelephonyStore((s) => s.isWsConnected);
	const sipStatus = useTelephonyStore((s) => s.sipStatus);
	const isAtsConnected = isTelephonyAtsConnected(sipStatus);
	const secondaryLine = activeLineId === 1 ? line2 : line1;

	const ctx = useOptionalAppLogicContext();
	const dashboard = ctx?.dashboard;
	const currentViewHook = useAppStore((s) => s.currentView);
	const currentView =
		typeof window === "undefined"
			? useAppStore.getState().currentView
			: currentViewHook;
	const setCurrentView = useAppStore((s) => s.setCurrentView);
	const selectedWorkspaceRoleHook = useAppStore((s) => s.selectedWorkspaceRole);
	const selectedWorkspaceRole =
		typeof window === "undefined"
			? useAppStore.getState().selectedWorkspaceRole
			: selectedWorkspaceRoleHook;
	const isFullScreenStudioActive = useUiSurfaceStore((s) => s.isFullScreenStudioActive);
	const setSelectedPatientId = usePatientStore((s) => s.setSelectedPatientId);
	const setNewPatientPhone = usePatientStore((s) => s.setNewPatientPhone);
	const setNewAppointmentDraft = useScheduleStore((s) => s.setNewAppointmentDraft);

	const hash = typeof window !== "undefined" ? window.location.hash : "";
	const sterileViews = new Set(["visit", "odontogram", "periodontics", "xray", "radiology", "cbct"]);
	const isSterileClinicalScreen =
		(Boolean(currentView) && sterileViews.has(String(currentView))) ||
		/#(visit|odontogram|periodontics|xray|radiology|cbct)/.test(hash);
	const isDoctorMode =
		selectedWorkspaceRole === "doctor" || currentView === "visit" ||
		isSterileClinicalScreen ||
		Boolean(suppressCallModal);
	const isDndActive = agentState === "dnd";

	const [isExpanded, setIsExpanded] = useState(() => {
		if (initialExpanded) return true;
		if (typeof window !== "undefined") {
			return (window.location.search || "").includes("callExpanded=true");
		}
		return false;
	});
	const isPopupExpanded = isExpanded && !isCallDrawerOpen;

	useEffect(() => {
		const isFullyVisible =
			isPopupExpanded &&
			!isDoctorMode &&
			Boolean(activeCall) &&
			!isDndActive &&
			!isFullScreenStudioActive &&
			activeCall?.direction !== "outbound";
		useTelephonyStore.getState().setIsIncomingCallPopupExpanded(isFullyVisible);
		return () => {
			useTelephonyStore.getState().setIsIncomingCallPopupExpanded(false);
		};
	}, [isPopupExpanded, isDoctorMode, activeCall, isDndActive, isFullScreenStudioActive]);
	const [newPatientNameInput, setNewPatientNameInput] = useState("");
	const [showTransferPanel, setShowTransferPanel] = useState(false);
	const [transferType, setTransferType] = useState<"blind" | "attended">("blind");
	const [showBadgeMoreMenu, setShowBadgeMoreMenu] = useState(false);
	const [showQuickBooking, setShowQuickBooking] = useState(false);
	const [showOutcomePanel, setShowOutcomePanel] = useState(false);
	const [smsCopied, setSmsCopied] = useState(false);
	const [isCreatingPatient, setIsCreatingPatient] = useState(false);
	const [isCapturingLead, setIsCapturingLead] = useState(false);

	const handleDismissCall = () => {
		setIsExpanded(false);
		setShowOutcomePanel(false);
		setShowTransferPanel(false);
		setShowQuickBooking(false);
		setShowBadgeMoreMenu(false);
		dismissCall();
	};

	const incomingData = useIncomingCallData(activeCall, dashboard, handleDismissCall);
	const { currentCall, resolvedPatient, upcomingAppointment, callerName, formattedPhone } = incomingData;

	const callIdentifier = activeCall?.callId || activeCall?.id;
	useEffect(() => {
		if (activeCall && callIdentifier) {
			setIsExpanded(initialExpanded);
			setShowOutcomePanel(false);
			setShowTransferPanel(false);
			setShowQuickBooking(false);
			setShowBadgeMoreMenu(false);
		}
	}, [callIdentifier, initialExpanded]);

	// Keyboard & Outside Click listener
	useEffect(() => {
		const handleKeyDown = (e: KeyboardEvent) => {
			if (e.key === "Escape") {
				if (showBadgeMoreMenu) setShowBadgeMoreMenu(false);
				else if (isCallDrawerOpen) closeCallDrawer();
			}
		};
		window.addEventListener("keydown", handleKeyDown);
		return () => window.removeEventListener("keydown", handleKeyDown);
	}, [isCallDrawerOpen, closeCallDrawer, showBadgeMoreMenu]);

	useEffect(() => {
		if (!showBadgeMoreMenu) return;
		const handleClickOutside = (e: MouseEvent) => {
			const target = e.target;
			if (target instanceof Element && !target.closest("[data-badge-more-container]")) {
				setShowBadgeMoreMenu(false);
			}
		};
		window.addEventListener("click", handleClickOutside);
		return () => window.removeEventListener("click", handleClickOutside);
	}, [showBadgeMoreMenu]);

	const { slots: quickSlots, getSlotInterval } = useMemo(
		() => computeQuickBookingSlots(dashboard, resolvedPatient?.id),
		[dashboard, resolvedPatient?.id],
	);

	// Quick Booking (1-click schedule reservation)
	const handleQuickBook = (slotType: QuickSlotType = "today_standard") => {
		const defaultDoctorId =
			dashboard?.clinicSettings?.staff?.find((s: StaffMember) => s.active && (s.role === "doctor" || s.role === "owner"))?.id ||
			dashboard?.clinicSettings?.staff?.find((s: StaffMember) => s.role === "doctor" || s.role === "owner")?.id ||
			dashboard?.clinicSettings?.staff?.[0]?.id ||
			DEFAULT_DOCTOR_FALLBACK_ID ||
			"";
		const defaultChairId =
			dashboard?.clinicSettings?.chairs?.find((c: Chair) => c.active)?.id ||
			dashboard?.clinicSettings?.chairs?.[0]?.id || "";

		const { startsAt, endsAt } = getSlotInterval(slotType);
		const comment = buildQuickBookingComment(slotType, formattedPhone);

		if (resolvedPatient) {
			setSelectedPatientId(resolvedPatient.id);
		} else if (currentCall?.phone) {
			setNewPatientPhone(currentCall.phone);
			usePatientStore.getState().setPatientCoreDraft((d) => ({ ...d, phone: currentCall.phone }));
		}

		setNewAppointmentDraft({
			patientId: resolvedPatient?.id || null, doctorUserId: defaultDoctorId,
			status: "confirmed", chairId: defaultChairId, startsAt, endsAt,
			reason: QUICK_BOOKING_REASON_BY_SLOT[slotType], notes: comment, assistantUserId: "",
		});

		const slotInfo = {
			patientId: resolvedPatient?.id || null,
			patientName: resolvedPatient?.fullName || (callerName && callerName !== "Неизвестный номер" ? callerName : ""),
			patientPhone: currentCall?.phone || "", doctorUserId: defaultDoctorId || null, chairId: defaultChairId || null,
			startsAt, endsAt, reason: QUICK_BOOKING_REASON_BY_SLOT[slotType] || "Запись по входящему звонку",
			isCitoEmergency: slotType === "today_cito",
		};
		useScheduleStore.getState().setPendingStageBooking(slotInfo);
		if (useAppStore.getState().currentView !== "schedule") {
			useAppStore.getState().setCurrentView("schedule");
		}
		useUiSurfaceStore.getState().openDrawer("quick_booking");

		useTelephonyStore.getState().recordCallOutcome("booked");
		const targetSlot = quickSlots.find((s) => s.type === slotType);
		const slotLabel = targetSlot?.title || QUICK_BOOKING_TOAST_LABEL_BY_SLOT[slotType] || "Слот зарезервирован";
		showToast(`Запись подтверждена: ${slotLabel}. Слот зарезервирован в расписании.`, "success");
	};

	// Fast Patient Registration (Mandates 8e, 8bm, 8bo)
	const handleQuickCreatePatient = async (customName?: string) => {
		if (!currentCall?.phone || isCreatingPatient) return;
		setIsCreatingPatient(true);
		try {
			const entered = typeof customName === "string" ? customName : newPatientNameInput;
			const targetName = entered.trim() || `Пациент ${formattedPhone}`;
			const unwrapped = await createPatientRecord({
				fullName: targetName,
				phone: currentCall.phone,
			});
			const parsed = patientSchema.safeParse(unwrapped);
			const createdPatient: Patient | null = parsed.success ? parsed.data : null;
			const createdId =
				createdPatient?.id ||
				(typeof unwrapped.id === "string" ? unwrapped.id : null);
			const createdName =
				createdPatient?.fullName ||
				(typeof unwrapped.fullName === "string" && unwrapped.fullName.trim()
					? unwrapped.fullName
					: targetName);

			if (!createdId) {
				showToast("Не удалось определить идентификатор созданного пациента", "error");
				return;
			}

			setSelectedPatientId(createdId);
			setNewPatientNameInput("");

			const active = useTelephonyStore.getState().activeCall;
			if (active) {
				useTelephonyStore.getState().triggerIncomingCall({
					...active,
					patientId: createdId,
					patientName: createdName,
				});
			}
			if (ctx?.setDashboard && createdPatient) {
				ctx.setDashboard((curr: Dashboard | null) =>
					curr
						? {
								...curr,
								patients: [
									createdPatient,
									...curr.patients.filter((p: Patient) => p.id !== createdPatient.id),
								],
							}
						: null,
				);
			}
			showToast(`Создана медкарта: ${createdName} (${formattedPhone})`, "success");
		} catch (err: unknown) {
			if (err instanceof PatientConflictError && err.status === 409) {
				const dup = isPlainRecord(err.duplicateData) ? err.duplicateData : null;
				const existingObj = dup && isPlainRecord(dup.existingPatient) ? dup.existingPatient : null;
				const existingId =
					(dup && typeof dup.existingPatientId === "string" ? dup.existingPatientId : "") ||
					(existingObj && typeof existingObj.id === "string" ? existingObj.id : "");
				const existingName =
					(existingObj && typeof existingObj.fullName === "string" && existingObj.fullName.trim()
						? existingObj.fullName
						: "") || newPatientNameInput.trim() || `Пациент ${formattedPhone}`;
				if (existingId) {
					setSelectedPatientId(existingId);
					setNewPatientNameInput("");
					const active = useTelephonyStore.getState().activeCall;
					if (active) {
						useTelephonyStore.getState().triggerIncomingCall({
							...active,
							patientId: existingId,
							patientName: existingName,
						});
					}
					showToast(`Привязана существующая карта: ${existingName} (${formattedPhone})`, "info");
					return;
				}
			}
			logger.warn("[IncomingCallPopup] Quick create patient failed", {
				error: err instanceof Error ? err.message : String(err),
			});
			showToast(err instanceof Error ? err.message : "Не удалось сохранить пациента", "error");
		} finally {
			setIsCreatingPatient(false);
		}
	};

	const handleCaptureLead = async () => {
		if (!currentCall || isCapturingLead) return;
		setIsCapturingLead(true);
		try {
			const res = await captureLeadFromIncomingCall(currentCall, { customName: newPatientNameInput });
			showToast(res.message, res.success ? "success" : "error");
		} finally {
			setIsCapturingLead(false);
		}
	};

	const handleStartQuickCreateFromMenu = () => {
		if (currentCall?.phone) setNewPatientPhone(currentCall.phone);
		void handleQuickCreatePatient();
	};

	// Messaging actions
	const handleSendWhatsAppConfirmation = () => {
		if (!upcomingAppointment || !currentCall?.phone) {
			showToast("Нет предстоящих запланированных записей для подтверждения", "info");
			return;
		}
		const msg = buildIncomingCallConfirmationMessage({
			callerName,
			upcomingAppointment,
			dashboard,
		});
		if (!msg) {
			showToast("Нет предстоящих запланированных записей для подтверждения", "info");
			return;
		}
		openWhatsAppChat(currentCall.phone, msg);
		if (resolvedPatient?.id) {
			void (async () => {
				try {
					const waRes = await fetch("/api/whatsapp/send", {
						method: "POST",
						headers: getDenteAuthHeaders({ "Content-Type": "application/json" }),
						body: JSON.stringify({ patientId: resolvedPatient.id, message: msg }),
					});
					if (!waRes.ok) {
						logger.warn("[IncomingCallPopup] WhatsApp direct send HTTP error:", waRes.status);
					}
				} catch (err) {
					logger.warn("[IncomingCallPopup] WhatsApp direct send API error:", err);
				}
			})();
		}
		showToast(`Чат WhatsApp открыт для ${callerName} (${formattedPhone})`, "success");
	};

	const handleCopySmsConfirmation = () => {
		const msg = buildIncomingCallConfirmationMessage({
			callerName,
			upcomingAppointment,
			dashboard,
		});
		if (!msg) {
			showToast("Нет предстоящих запланированных записей для подтверждения", "info");
			return;
		}
		void copyToClinicClipboard(msg).then((copied) => {
			if (copied) {
				setSmsCopied(true);
				showToast("Текст SMS-подтверждения скопирован в буфер", "success");
			} else {
				setSmsCopied(false);
				showToast("Не удалось скопировать текст SMS-подтверждения", "warning");
			}
		});
	};

	// Telephony Controls
	const handleAnswerCall = () => {
		answerCall();
		openCallDrawer();
		setIsExpanded(false);
		setShowOutcomePanel(false);
		showToast(`Вызов принят (${formattedPhone})`, "success");
	};

	const handleReject = () => {
		rejectCall();
		setIsExpanded(false);
		setShowOutcomePanel(false);
		showToast(`Вызов ${formattedPhone} отклонён`, "info");
	};

	const handleEndCall = () => {
		endCall();
		setIsExpanded(true);
		setShowOutcomePanel(true);
		showToast(`Разговор завершён (${formattedPhone})`, "info");
	};

	const handleSwitchAndAnswerSecondaryLine = (mode: "capsule" | "expanded" = "expanded") => {
		if (!secondaryLine?.call) return;
		const lineId: 1 | 2 = secondaryLine.lineId === 1 ? 1 : 2;
		switchLine(lineId);
		answerCall();
		showToast(
			mode === "capsule"
				? `Линия ${secondaryLine.lineId} активна (Линия ${activeLineId} на удержании)`
				: `Переключено на Линию ${secondaryLine.lineId} (Линия ${activeLineId} на удержании)`,
			"info",
		);
	};

	const handleResumeSecondaryLine = () => {
		if (!secondaryLine?.call) return;
		const lineId: 1 | 2 = secondaryLine.lineId === 1 ? 1 : 2;
		switchLine(lineId);
		showToast(`Возврат к Линии ${secondaryLine.lineId}`, "info");
	};

	const handleCopyPhone = () => {
		if (!currentCall?.phone) return;
		void copyToClinicClipboard(currentCall.phone).then((copied) => {
			if (copied) {
				showToast("Номер телефона скопирован", "info");
			} else {
				showToast("Не удалось скопировать номер телефона", "warning");
			}
		});
	};

	const handleToggleDnd = () => {
		setAgentState(isDndActive ? "online" : "dnd");
		showToast(
			isDndActive ? "Режим «Не беспокоить» выключен" : "Включен режим «Не беспокоить» (DND)",
			"info",
		);
	};

	const handleRecordOutcome = (outcome: CallOutcome) => {
		recordCallOutcome(outcome);
		setIsExpanded(false);
		setShowOutcomePanel(false);
		dismissCall();
		showToast(
			outcome === "callback_15m" ? "Запланирован перезвон через 15 минут" : "Исход зафиксирован",
			"info",
		);
	};

	const handleToggleCardDrawer = () => {
		if (resolvedPatient) setSelectedPatientId(resolvedPatient.id);
		else if (currentCall?.phone) {
			setNewPatientPhone(currentCall.phone);
			usePatientStore.getState().setPatientCoreDraft((d) => ({ ...d, phone: currentCall.phone }));
		}
		if (activeCall && activeCall.status === "ringing") connectCall();
		toggleCallDrawer();
		if (!isCallDrawerOpen) {
			showToast(
				Boolean(resolvedPatient)
					? `Карточка ${callerName} открыта в боковой шторке (визит сохранён)`
					: `Регистрация нового пациента (${formattedPhone}) в боковой шторке`,
				"info",
			);
		}
	};

	const handleOpenFullPatientView = () => {
		if (currentView === "visit") {
			showToast("Приём пациента активен. Карта доступна в текущей шторке без сброса визита.", "warning");
			return;
		}
		if (resolvedPatient) {
			setSelectedPatientId(resolvedPatient.id);
			setCurrentView("patients");
			if (activeCall && activeCall.status === "ringing") connectCall();
			showToast(`Открыта карта: ${resolvedPatient.fullName}`, "info");
		} else {
			if (currentCall?.phone) {
				setNewPatientPhone(currentCall.phone);
				usePatientStore.getState().setPatientCoreDraft((d) => ({ ...d, phone: currentCall.phone }));
			}
			setCurrentView("patients");
			showToast(`Переход к созданию пациента по номеру ${formattedPhone}`, "info");
		}
	};

	const isCallAnswered = isCallAnsweredStatus(activeCall);
	const isCallEnded = isCallEndedStatus(activeCall);

	return {
		...incomingData,
		activeCall,
		activeLineId,
		secondaryLine,
		isMuted,
		isDndActive,
		isAtsConnected,
		isRealtimeWsConnected,
		isConnected: isRealtimeWsConnected,
		isDoctorMode,
		suppressCallModal: Boolean(suppressCallModal),
		isFullScreenStudioActive,
		isCallDrawerOpen,
		isPopupExpanded,
		isCallAnswered,
		isCallEnded,
		smsCopied,
		newPatientNameInput,
		showTransferPanel,
		transferType,
		showBadgeMoreMenu,
		showQuickBooking,
		showOutcomePanel,
		isCreatingPatient,
		isCapturingLead,
		quickSlots,
		currentView,
		selectedWorkspaceRole,
		setIsExpanded,
		setNewPatientNameInput,
		setShowTransferPanel,
		setTransferType,
		setShowBadgeMoreMenu,
		setShowQuickBooking,
		setShowOutcomePanel,
		closeCallDrawer,
		dismissCall: handleDismissCall,
		toggleMute,
		handleToggleCardDrawer,
		handleOpenFullPatientView,
		handleQuickBook,
		handleQuickCreatePatient,
		handleCaptureLead,
		handleSendWhatsAppConfirmation,
		handleCopySmsConfirmation,
		handleAnswerCall,
		handleReject,
		handleEndCall,
		handleSwitchAndAnswerSecondaryLine,
		handleResumeSecondaryLine,
		handleCopyPhone,
		handleToggleDnd,
		handleRecordOutcome,
		handleStartQuickCreateFromMenu,
	};
}

export default useIncomingCallPopupController;
