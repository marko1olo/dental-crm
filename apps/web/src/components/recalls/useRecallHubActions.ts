import { useEffect, useRef, type Dispatch, type SetStateAction } from "react";
import { isAbortError } from "../../lib/abortError";
import { navigateToStudio } from "../../lib/clinicEventBus";
import { showToast } from "../GlobalToast";
import { copyToClinicClipboard } from "../ui/CopyableValue";
import { useScheduleStore } from "../../store/scheduleStore";
import { inviteRecallCandidateApi } from "../../services/patientsApi";
import { clientLogger } from "../../services/logging/clientLogger";
import type { QuickBookingSlotInfo } from "../schedule/QuickBookingDrawerTypes";
import { buildRecallQuickBookingSlot } from "./recallBookingHelper";
import {
	buildTelegramUrl,
	buildWhatsAppUrl,
	generatePdnProtectedRecallMessage,
	sendRecallCandidateInvite,
	sendRecallCandidateStatusUpdate,
	type PatientRecallRecord,
	type RecallContactStatus,
} from "./patientRecallEngine";

export interface UseRecallHubActionsParams {
	readonly clinicName: string;
	readonly candidates?: readonly PatientRecallRecord[] | undefined;
	readonly setCandidates: Dispatch<SetStateAction<readonly PatientRecallRecord[]>>;
	readonly setStatusNotice: (msg: string | null) => void;
	readonly setActivePreviewCandidate: (c: PatientRecallRecord | null) => void;
	readonly setBookingSlot: (slot: QuickBookingSlotInfo | null) => void;
	readonly onStatusChange?: ((id: string, status: RecallContactStatus) => void) | undefined;
	readonly onBookAppointment?: ((c: PatientRecallRecord) => void) | undefined;
	readonly onSendWhatsApp?: ((c: PatientRecallRecord, m: string) => Promise<void> | void) | undefined;
	readonly onSendTelegram?: ((c: PatientRecallRecord, m: string) => Promise<void> | void) | undefined;
	readonly authHeaders?: Record<string, string> | undefined;
}

export function useRecallHubActions({
	clinicName,
	candidates,
	setCandidates,
	setStatusNotice,
	setActivePreviewCandidate,
	setBookingSlot,
	onStatusChange,
	onBookAppointment,
	onSendWhatsApp,
	onSendTelegram,
	authHeaders,
}: UseRecallHubActionsParams) {
	const noticeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
	const isMountedRef = useRef(true);
	const activeControllersRef = useRef<Set<AbortController>>(new Set());

	useEffect(() => {
		isMountedRef.current = true;
		const controllers = activeControllersRef.current;
		return () => {
			isMountedRef.current = false;
			if (noticeTimerRef.current) {
				clearTimeout(noticeTimerRef.current);
				noticeTimerRef.current = null;
			}
			for (const controller of controllers) {
				controller.abort();
			}
			controllers.clear();
		};
	}, []);

	const createRequestController = () => {
		const controller = new AbortController();
		activeControllersRef.current.add(controller);
		return {
			controller,
			release: () => {
				activeControllersRef.current.delete(controller);
			},
		};
	};

	const scheduleNoticeClear = () => {
		if (!isMountedRef.current) return;
		if (noticeTimerRef.current) clearTimeout(noticeTimerRef.current);
		noticeTimerRef.current = setTimeout(() => {
			if (!isMountedRef.current) return;
			setStatusNotice(null);
			noticeTimerRef.current = null;
		}, 3500);
	};

	const handleStatusUpdate = (
		candidateId: string,
		newStatus: RecallContactStatus,
		channel?: "whatsapp" | "telegram" | "sms" | "phone",
		note?: string,
	) => {
		const matchedCandidate = candidates?.find(
			(c) => c.id === candidateId || c.patientId === candidateId,
		);
		const targetPatientId = matchedCandidate?.patientId ?? candidateId;
		const previousStatus = matchedCandidate?.status;

		setCandidates((prev) =>
			prev.map((c) =>
				c.id === candidateId || c.patientId === candidateId
					? { ...c, status: newStatus }
					: c,
			),
		);

		const req = createRequestController();
		void sendRecallCandidateStatusUpdate(
			{
				patientId: targetPatientId,
				status: newStatus,
				channel,
				note,
			},
			authHeaders,
			req.controller.signal,
		)
			.catch((err: unknown) => {
				if (isAbortError(err, req.controller.signal) || !isMountedRef.current) {
					return;
				}
				clientLogger.error("[RecallActions] Status persist error:", err);
				if (previousStatus !== undefined) {
					setCandidates((prev) =>
						prev.map((c) =>
							c.id === candidateId || c.patientId === candidateId
								? { ...c, status: previousStatus }
								: c,
						),
					);
				}
				showToast("Не удалось сохранить статус осмотра на сервере", "error");
			})
			.finally(() => {
				req.release();
			});

		if (onStatusChange) onStatusChange(candidateId, newStatus);
	};

	const applyLocalStatus = (candidateId: string, newStatus: RecallContactStatus) => {
		setCandidates((prev) =>
			prev.map((c) =>
				c.id === candidateId || c.patientId === candidateId
					? { ...c, status: newStatus }
					: c,
			),
		);
		if (onStatusChange) onStatusChange(candidateId, newStatus);
	};

	const runVerifiedMessengerInvite = async (
		candidate: PatientRecallRecord,
		channel: "whatsapp" | "telegram",
		openExternal: (message: string) => Promise<void> | void,
	) => {
		const message = generatePdnProtectedRecallMessage(candidate, { clinicName });
		if (!candidate.phone?.trim()) {
			showToast("У пациента не указан номер телефона. Заполните номер в карте или скопируйте текст.", "warning");
			return;
		}
		const req = createRequestController();
		try {
			const res = await sendRecallCandidateInvite(
				{ patientId: candidate.patientId, channel, body: message },
				authHeaders,
				undefined,
				req.controller.signal,
			);
			if (req.controller.signal.aborted || !isMountedRef.current) return;
			if (!res.ok) {
				setStatusNotice(res.message);
				showToast(res.message, "warning");
				scheduleNoticeClear();
				return;
			}
			applyLocalStatus(candidate.id, "invited");
			setStatusNotice(res.message);
			if (res.duplicate) {
				showToast(res.message, "info");
				scheduleNoticeClear();
				return;
			}
			await openExternal(message);
			if (!isMountedRef.current) return;
			scheduleNoticeClear();
		} catch (err: unknown) {
			if (isAbortError(err, req.controller.signal) || !isMountedRef.current) return;
			clientLogger.warn(`[RecallActions] ${channel} invite rejected:`, err);
			const msg =
				err instanceof Error && err.message.trim()
					? err.message
					: "Не удалось проверить согласие и отправить приглашение.";
			setStatusNotice(msg);
			showToast(msg, "error");
			scheduleNoticeClear();
		} finally {
			req.release();
		}
	};

	const handleWhatsApp = async (candidate: PatientRecallRecord) => {
		await runVerifiedMessengerInvite(candidate, "whatsapp", async (message) => {
			if (onSendWhatsApp) {
				await onSendWhatsApp(candidate, message);
			} else {
				window.open(buildWhatsAppUrl(candidate.phone, message), "_blank", "noopener,noreferrer");
			}
		});
	};

	const handleTelegram = async (candidate: PatientRecallRecord) => {
		await runVerifiedMessengerInvite(candidate, "telegram", async (message) => {
			if (onSendTelegram) {
				await onSendTelegram(candidate, message);
			} else {
				window.open(buildTelegramUrl(candidate.phone, message), "_blank", "noopener,noreferrer");
			}
		});
	};

	const handleCopySms = async (candidate: PatientRecallRecord) => {
		const smsText = generatePdnProtectedRecallMessage(candidate, { clinicName });
		const ok = await copyToClinicClipboard(smsText);
		if (ok) {
			showToast("Текст приглашения скопирован в буфер обмена", "info");
		} else {
			clientLogger.error("[RecallActions] Clipboard copy failed");
			showToast("Не удалось скопировать текст в буфер обмена", "error");
		}
	};

	const handleBook = (candidate: PatientRecallRecord) => {
		const slot = buildRecallQuickBookingSlot(candidate);
		useScheduleStore.getState().setPendingStageBooking(slot);
		if (candidate.dueDate) useScheduleStore.getState().setScheduleDateFilter(candidate.dueDate);
		if (onBookAppointment) {
			onBookAppointment(candidate);
		} else {
			navigateToStudio(
				{
					kind: "quick_booking",
					patientId: candidate.patientId,
					...(candidate.attendingDoctorId
						? { doctorId: candidate.attendingDoctorId }
						: {}),
					...(candidate.dueDate
						? { slotIso: `${candidate.dueDate}T10:00:00` }
						: {}),
				},
				{ kind: "recalls" },
			);
			setBookingSlot(null);
		}
	};

	const handleInviteCheckup = async (candidate: PatientRecallRecord) => {
		const message = generatePdnProtectedRecallMessage(candidate, { clinicName });
		const req = createRequestController();
		try {
			const res = await inviteRecallCandidateApi(
				{
					patientId: candidate.patientId,
					channel: "sms",
					body: message,
				},
				{
					...(authHeaders ? { headers: authHeaders } : {}),
					signal: req.controller.signal,
				},
			);
			if (req.controller.signal.aborted || !isMountedRef.current) return;
			if (res.ok === false) {
				const errMsg =
					typeof res.message === "string" && res.message.trim()
						? res.message
						: "Не удалось отправить приглашение на профилактический осмотр.";
				setStatusNotice(errMsg);
				showToast(errMsg, "warning");
				scheduleNoticeClear();
				return;
			}
			applyLocalStatus(candidate.id, "invited");
			const msg =
				typeof res.message === "string" && res.message.trim()
					? res.message
					: "Приглашение на профилактический осмотр поставлено в очередь.";
			setStatusNotice(msg);
			showToast(msg, res.duplicate === true ? "info" : "success");
		} catch (err: unknown) {
			if (isAbortError(err, req.controller.signal) || !isMountedRef.current) return;
			clientLogger.warn("[RecallActions] Invite checkup failed:", err);
			const msg =
				err instanceof Error
					? err.message
					: "Не удалось отправить приглашение на профилактический осмотр.";
			setStatusNotice(msg);
			showToast(msg, "error");
		} finally {
			req.release();
		}
		scheduleNoticeClear();
	};

	return { handleStatusUpdate, handleWhatsApp, handleTelegram, handleCopySms, handleInviteCheckup, handleBook };
}
