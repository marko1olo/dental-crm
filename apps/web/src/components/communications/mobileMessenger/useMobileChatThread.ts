import { useCallback, useEffect, useRef, useState } from "react";
import { isDemoShowcaseMode } from "../../../lib/demoMode";
import {
	fetchCommunicationChatLockStatusApi,
	fetchMobileInboxThreadApi,
	heartbeatCommunicationChatLockApi,
	lockCommunicationChatApi,
	takeoverMobileBotChatApi,
	unlockCommunicationChatApi,
} from "../../../services/communicationsApi";
import { clientLogger } from "../../../services/logging/clientLogger";
import { showToast } from "../../GlobalToast";
import { scrollElementIntoLocalContainer } from "../../../utils/localScroll";
import type { ChatChannel, MobileChatMessageItem, MobileCommunicationsMessengerProps } from "./types";

const CHAT_LOCK_UUID_RE =
	/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const CHAT_LOCK_HEARTBEAT_MS = 120_000;

interface RawCommunicationEvent {
	id?: string;
	patientId?: string;
	message?: string;
	direction?: string;
	channel?: string;
	createdAt?: string;
	status?: string;
}

function parseChannel(rawChannel?: string): ChatChannel {
	if (rawChannel === "telegram" || rawChannel === "sms" || rawChannel === "max") {
		return rawChannel;
	}
	return "whatsapp";
}

function parseMessageStatus(rawStatus?: string): "delivered" | "read" | "failed" | "sent" {
	if (rawStatus === "failed") return "failed";
	if (rawStatus === "read") return "read";
	if (rawStatus === "sent") return "sent";
	return "delivered";
}

export function useMobileChatThread(
	selectedPatientId: string | null,
	activeChannel: ChatChannel,
	dashboard: MobileCommunicationsMessengerProps["dashboard"],
) {
	const [chatMessages, setChatMessages] = useState<MobileChatMessageItem[]>([]);
	const [isFetchingChat, setIsFetchingChat] = useState(false);
	const [interceptedDialogs, setInterceptedDialogs] = useState<Record<string, boolean>>({});
	const [lockedChatId, setLockedChatId] = useState<string | null>(null);
	const [chatLockNotice, setChatLockNotice] = useState<string | null>(null);
	const messagesEndRef = useRef<HTMLDivElement | null>(null);

	const isCurrentMobileIntercepted = Boolean(selectedPatientId && interceptedDialogs[selectedPatientId]);

	const handleReleaseChatLock = useCallback(async (chatIdOverride?: string | null) => {
		const targetChatId = chatIdOverride ?? lockedChatId ?? selectedPatientId;
		if (!targetChatId || !CHAT_LOCK_UUID_RE.test(targetChatId)) {
			setLockedChatId(null);
			setChatLockNotice(null);
			return;
		}
		setChatLockNotice(null);
		if (lockedChatId === targetChatId) {
			// Clearing lockedChatId triggers the effect cleanup: clearInterval + single unlockCommunicationChatApi call.
			setLockedChatId(null);
			return;
		}
		try {
			await unlockCommunicationChatApi(targetChatId);
		} catch (err: unknown) {
			clientLogger.warn("[useMobileChatThread] Chat unlock failed", err);
		}
	}, [lockedChatId, selectedPatientId]);

	const handleMobileTakeoverChat = useCallback(async () => {
		if (!selectedPatientId) return;
		try {
			await takeoverMobileBotChatApi(selectedPatientId, {
				channel: activeChannel,
				operatorName: "Оператор клиники",
			});
		} catch (err) {
			clientLogger.error("[useMobileChatThread] Takeover failed:", err);
			showToast("Не удалось перехватить диалог на сервере", "error");
			return;
		}

		if (CHAT_LOCK_UUID_RE.test(selectedPatientId)) {
			try {
				const lockRes = await lockCommunicationChatApi(selectedPatientId, {
					durationMinutes: 5,
				});
				setLockedChatId(selectedPatientId);
				setChatLockNotice(`Диалог закреплён: ${lockRes.lockedByAgent}`);
			} catch (lockErr: unknown) {
				clientLogger.warn("[useMobileChatThread] Chat lock acquire failed", lockErr);
			}
		}

		setInterceptedDialogs((prev) => ({ ...prev, [selectedPatientId]: true }));
		const takeoverMsg: MobileChatMessageItem = {
			id: `mobile-takeover-${Date.now()}`,
			patientId: selectedPatientId,
			text: "Оператор клиники подключился к диалогу. Бот переведён в спящий режим. Чем я могу вам помочь?",
			direction: "outbound",
			channel: activeChannel,
			timestamp: new Date().toISOString(),
			status: "delivered",
		};
		setChatMessages((prev) => [...prev, takeoverMsg]);
		showToast("Диалог переведён на оператора", "success");
	}, [selectedPatientId, activeChannel]);

	const fetchChatThread = useCallback(async (pId: string) => {
		setIsFetchingChat(true);
		try {
			const list = await fetchMobileInboxThreadApi(pId);
			if (list.length > 0) {
				setChatMessages(
					list.map((m, idx: number) => ({
						id: m.id || `msg-${idx}`,
						patientId: pId,
						text: m.message || m.bodyText || "",
						direction: m.direction === "inbound" ? "inbound" : "outbound",
						channel: parseChannel(m.channel),
						timestamp: m.createdAt || new Date().toISOString(),
						status:
							m.direction === "inbound"
								? undefined
								: parseMessageStatus(m.status),
					})),
				);
				setIsFetchingChat(false);
				return;
			}
		} catch (err) {
			clientLogger.debug("[useMobileChatThread] Inbox thread fallback:", err);
		}

		const events = dashboard?.communicationEvents ?? [];
		const matching = events.filter((ev) => ev.patientId === pId);
		if (matching.length > 0) {
			setChatMessages(
				matching.map((ev, idx: number) => ({
					id: ev.id || `ev-${idx}`,
					patientId: pId,
					text: ev.message || "Сообщение в чате",
					direction: ev.direction === "inbound" ? "inbound" : "outbound",
					channel: parseChannel(ev.channel),
					timestamp: ev.createdAt || new Date().toISOString(),
					status: ev.status === "failed" ? "failed" : "read",
				})),
			);
		} else if (isDemoShowcaseMode()) {
			const now = Date.now();
			setChatMessages([
				{ id: `seed-1-${pId}`, patientId: pId, text: "Здравствуйте! Напоминаем о вашей записи на приём к лечащему врачу. Если планы поменялись — напишите нам.", direction: "outbound", channel: "whatsapp", timestamp: new Date(now - 14400000).toISOString(), status: "read" },
				{ id: `seed-2-${pId}`, patientId: pId, text: "Добрый день! Да, спасибо, буду вовремя. Подскажите, нужно ли взять с собой снимок КТ?", direction: "inbound", channel: "whatsapp", timestamp: new Date(now - 10800000).toISOString() },
				{ id: `seed-3-${pId}`, patientId: pId, text: "Если снимок на диске или флешке — возьмите с собой. При необходимости сможем сделать прицельный снимок в клинике.", direction: "outbound", channel: "whatsapp", timestamp: new Date(now - 7200000).toISOString(), status: "read" },
				{ id: `seed-4-${pId}`, patientId: pId, text: "Хорошо, возьму диск. До встречи!", direction: "inbound", channel: "whatsapp", timestamp: new Date(now - 1800000).toISOString() },
			]);
		} else {
			setChatMessages([]);
		}
		setIsFetchingChat(false);
	}, [dashboard?.communicationEvents]);

	useEffect(() => {
		if (selectedPatientId) void fetchChatThread(selectedPatientId);
	}, [selectedPatientId, fetchChatThread]);

	useEffect(() => {
		if (!selectedPatientId || !CHAT_LOCK_UUID_RE.test(selectedPatientId)) {
			setChatLockNotice(null);
			return;
		}
		const controller = new AbortController();
		void fetchCommunicationChatLockStatusApi(selectedPatientId, { signal: controller.signal })
			.then((status) => {
				if (controller.signal.aborted) return;
				const isLocked = status.locked === true || status.isLocked === true;
				const holder =
					typeof status.lockedByAgent === "string" && status.lockedByAgent.trim()
						? status.lockedByAgent.trim()
						: null;
				if (isLocked && holder) {
					setChatLockNotice(`Диалог занят: ${holder}`);
				} else {
					setChatLockNotice(null);
				}
			})
			.catch((err: unknown) => {
				if (controller.signal.aborted) return;
				clientLogger.warn("[useMobileChatThread] Chat lock status check failed", err);
			});

		return () => {
			controller.abort();
		};
	}, [selectedPatientId]);

	useEffect(() => {
		if (!lockedChatId || !CHAT_LOCK_UUID_RE.test(lockedChatId)) return;
		const activeLockedId = lockedChatId;
		const intervalId = window.setInterval(() => {
			void heartbeatCommunicationChatLockApi(activeLockedId, { durationMinutes: 5 }).catch(
				(err: unknown) => {
					clientLogger.warn("[useMobileChatThread] Chat lock heartbeat failed", err);
				},
			);
		}, CHAT_LOCK_HEARTBEAT_MS);

		return () => {
			window.clearInterval(intervalId);
			void unlockCommunicationChatApi(activeLockedId).catch((err: unknown) => {
				clientLogger.warn("[useMobileChatThread] Chat lock cleanup unlock failed", err);
			});
		};
	}, [lockedChatId]);

	useEffect(() => {
		if (lockedChatId && lockedChatId !== selectedPatientId) {
			setLockedChatId(null);
			setChatLockNotice(null);
		}
	}, [lockedChatId, selectedPatientId]);

	useEffect(() => {
		if (selectedPatientId && messagesEndRef.current) {
			scrollElementIntoLocalContainer(messagesEndRef.current, {
				block: "end",
				behavior: "smooth",
			});
		}
	}, [chatMessages, selectedPatientId]);

	return {
		chatMessages, setChatMessages, isFetchingChat,
		isCurrentMobileIntercepted, handleMobileTakeoverChat,
		chatLockNotice, isChatLockedByMe: Boolean(lockedChatId && lockedChatId === selectedPatientId),
		handleReleaseChatLock,
		fetchChatThread, messagesEndRef,
	};
}
