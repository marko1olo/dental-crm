import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { generateUuidV7, shiftCalendarDay } from "@dental/shared";
import { getClinicTodayYmd } from "@dental/shared/time/clinicTime";
import { useOptionalAppLogicContext } from "../../../contexts/AppLogicContext";
import { useWebsocket } from "../../../hooks/useWebsocket";
import { isPlainRecord, unwrapApiEnvelope } from "../../../lib/apiResponseHandler";
import { isBotChannelPlaceholderName } from "../../../lib/channelLabels";
import { getDenteAuthHeaders } from "../../../lib/denteRequestHeaders";
import { useEffectiveClinicTimezone } from "../../../lib/effectiveClinicTimezone";
import { resolveClinicWsUrl } from "../../../lib/wsUrlResolver";
import { showToast } from "../../GlobalToast";
import {
	linkOmnichannelChatPatientApi,
	takeoverMobileBotChatApi,
} from "../../../services/communicationsApi";
import { clientLogger } from "../../../services/logging/clientLogger";
import { useClinicShellStore } from "../../../store/useClinicShellStore";
import { formatPatientReplyWsToast } from "../../notifications/patientReplyAlerts";
import {
	filterInboxConversations,
	isConversationUnlinked,
	type BotChannel,
	type ChatMessageItem,
	type DoctorOption,
	type InboxConversation,
	type InboxStatusFilter,
	type OmnichannelOperatorDeskProps,
} from "./types";

export interface QuickBookingToastOutcome {
	readonly message: string;
	readonly tone: "success" | "warning" | "info";
	readonly durationMs?: number | undefined;
}

export function resolveQuickBookingToast(
	data: Record<string, unknown>,
	sendConfirmationRequested: boolean,
): QuickBookingToastOutcome {
	const confirmationSent =
		typeof data.confirmationSent === "boolean" ? data.confirmationSent : undefined;
	const confirmationError =
		typeof data.confirmationError === "string" && data.confirmationError.trim()
			? data.confirmationError.trim()
			: undefined;

	if (confirmationSent === false && (sendConfirmationRequested || confirmationError)) {
		const reason = confirmationError ?? "сообщение не доставлено";
		return {
			message: `Запись на приём оформлена, но сообщение в чат не отправилось: ${reason}. Свяжитесь с пациентом вручную.`,
			tone: "warning",
			durationMs: 7000,
		};
	}
	if (!sendConfirmationRequested) {
		return {
			message: "Запись на приём оформлена. Подтверждение в чат не отправляли.",
			tone: "success",
		};
	}
	if (confirmationSent === true) {
		return {
			message: "Запись на приём оформлена, подтверждение отправили в чат.",
			tone: "success",
		};
	}
	return {
		message: "Запись на приём оформлена. Проверьте доставку подтверждения в переписке.",
		tone: "info",
	};
}

export function useOmnichannelOperatorDesk({
	onOpenPatientCard,
	onBookAppointment,
}: OmnichannelOperatorDeskProps = {}) {
	// Conversations list
	const [conversations, setConversations] = useState<InboxConversation[]>([]);
	const [isLoadingList, setIsLoadingList] = useState(false);
	const [inboxError, setInboxError] = useState<string | null>(null);
	const [selectedKey, setSelectedKey] = useState<string | null>(null);
	const clinicMode = useClinicShellStore((s) => s.clinicMode);
	const isSoloDoctor = clinicMode === "solo_doctor";
	const seenWsEventIdsRef = useRef<Set<string>>(new Set());

	// Быстрая запись на прием из чата (Мандат 8e)
	const appLogic = useOptionalAppLogicContext();
	const clinicTimezone = useEffectiveClinicTimezone();
	const [isQuickBookingOpen, setIsQuickBookingOpen] = useState(false);
	const [bookingDate, setBookingDate] = useState(() =>
		shiftCalendarDay(getClinicTodayYmd(clinicTimezone), 1),
	);
	const [bookingTime, setBookingTime] = useState("11:00");
	const [bookingReason, setBookingReason] = useState("Первичная консультация и осмотр");
	const [bookingDoctorId, setBookingDoctorId] = useState<string>("");
	const [bookingSendConfirmation, setBookingSendConfirmation] = useState(true);
	const [isBookingSubmitting, setIsBookingSubmitting] = useState(false);

	// Быстрое создание / привязка карты пациента (Мандат 8e)
	const [isLinkPatientModalOpen, setIsLinkPatientModalOpen] = useState(false);
	const [newPatientFullName, setNewPatientFullName] = useState("");
	const [newPatientPhone, setNewPatientPhone] = useState("");
	const [isLinkingSubmitting, setIsLinkingSubmitting] = useState(false);

	// Список врачей для назначения (Мандат 8z / 8e - динамически из staff)
	const staffList = appLogic?.dashboard?.clinicSettings?.staff ?? [];

	interface StaffMemberRecord {
		id: string;
		fullName?: string;
		role?: string;
		active?: boolean;
		specialty?: string;
		specialization?: string;
	}

	const doctorsList: DoctorOption[] = useMemo(() => {
		const rawStaff = Array.isArray(staffList) ? (staffList as StaffMemberRecord[]) : [];
		const filtered = rawStaff.filter(
			(s) => s.role === "doctor" || s.role === "owner" || (s.active && !s.role),
		);
		if (filtered.length > 0) {
			return filtered.map((s) => ({
				id: s.id,
				fullName: s.specialty || s.specialization
					? `${s.fullName ?? "Врач"} (${s.specialty || s.specialization})`
					: (s.fullName ?? "Врач"),
			}));
		}
		return rawStaff.map((s) => ({
			id: s.id,
			fullName: s.fullName ?? "Сотрудник",
		}));
	}, [staffList]);

	// Filters & Search
	const [channelFilter, setChannelFilter] = useState<"all" | BotChannel>("all");
	const [statusFilter, setStatusFilter] = useState<InboxStatusFilter>("all");
	const [searchQuery, setSearchQuery] = useState("");

	// Active conversation messages
	const [messages, setMessages] = useState<ChatMessageItem[]>([]);
	const [isLoadingMessages, setIsLoadingMessages] = useState(false);
	const [inputText, setInputText] = useState("");
	const [isSending, setIsSending] = useState(false);
	const [operatorName, setOperatorName] = useState("Оператор клиники");

	// Mobile view support: toggle conversation stream
	const [isMobileThreadOpen, setIsMobileThreadOpen] = useState(false);

	const messagesEndRef = useRef<HTMLDivElement | null>(null);

	const activeConv = useMemo(() => {
		return conversations.find((c) => c.key === selectedKey) || null;
	}, [conversations, selectedKey]);

	const selectedKeyRef = useRef<string | null>(null);
	selectedKeyRef.current = selectedKey;

	// ─── 1. Fetch Conversations List from GET /api/bots/inbox ───
	const fetchConversations = useCallback(async () => {
		setIsLoadingList(true);
		setInboxError(null);
		try {
			const res = await fetch("/api/bots/inbox", {
				headers: getDenteAuthHeaders(),
			});
			if (!res.ok) {
				const msg = `Не удалось загрузить диалоги (${res.status})`;
				clientLogger.warn("[OmnichannelOperatorDesk] Inbox request failed", { status: res.status });
				setInboxError(msg);
				return;
			}
			const raw: unknown = await res.json();
			const unwrapped =
				isPlainRecord(raw) && isPlainRecord(raw.data) ? raw.data : isPlainRecord(raw) ? raw : {};
			const rawConversations = unwrapped.conversations;
			if (Array.isArray(rawConversations)) {
				const list = rawConversations as InboxConversation[];
				setConversations(list);
				if (list.length > 0 && !selectedKeyRef.current && list[0]) {
					setSelectedKey(list[0].key);
				}
			}
		} catch (err) {
			const msg = err instanceof Error ? err.message : "Нет связи с сервером";
			clientLogger.warn("[OmnichannelOperatorDesk] Error fetching inbox:", err);
			setInboxError(msg);
		} finally {
			setIsLoadingList(false);
		}
	}, []);

	const wsUrl = useMemo(() => resolveClinicWsUrl("/api/ws/schedule"), []);
	const { lastMessage } = useWebsocket(wsUrl);

	// ─── 2. Fetch Messages for Selected Conversation ───
	const fetchMessages = useCallback(async (conv: InboxConversation, showLoading = true) => {
		if (showLoading) setIsLoadingMessages(true);
		try {
			const res = await fetch(
				`/api/bots/inbox/${encodeURIComponent(conv.senderId)}/messages?channel=${conv.channel}`,
				{ headers: getDenteAuthHeaders() },
			);
			if (res.ok) {
				const raw = await res.json();
				const data = (raw?.data ?? raw) as {
					messages?: ChatMessageItem[];
					intercept?: { isIntercepted?: boolean; interceptedBy?: string | null };
				};
				if (Array.isArray(data?.messages)) {
					setMessages(data.messages);
				}
				if (data?.intercept) {
					const intercept = data.intercept;
					setConversations((prev) => {
						const current = prev.find((c) => c.key === conv.key);
						if (
							current &&
							current.isIntercepted === Boolean(intercept.isIntercepted) &&
							current.interceptedBy === (intercept.interceptedBy || null)
						) {
							return prev;
						}
						return prev.map((c) =>
							c.key === conv.key
								? {
										...c,
										isIntercepted: Boolean(intercept.isIntercepted),
										interceptedBy: intercept.interceptedBy || null,
									}
								: c,
						);
					});
				}
			}
		} catch (err) {
			clientLogger.warn("[OmnichannelOperatorDesk] Error fetching messages:", err);
		} finally {
			if (showLoading) setIsLoadingMessages(false);
		}
	}, []);

	// Первичная загрузка списка диалогов при монтировании
	useEffect(() => {
		fetchConversations();
	}, [fetchConversations]);

	// Реактивное обновление по WebSocket-событиям вместо таймерного поллинга (DEF-17-07)
	useEffect(() => {
		if (!lastMessage) return;
		const t = lastMessage.type;
		const payload = isPlainRecord(lastMessage.payload) ? lastMessage.payload : {};

		if (t === "PATIENT_REPLY_CLASSIFIED") {
			const eventId = typeof payload.eventId === "string" ? payload.eventId : "";
			const dedupeKey = `PATIENT_REPLY_CLASSIFIED:${eventId}`;
			if (!eventId || !seenWsEventIdsRef.current.has(dedupeKey)) {
				if (eventId) seenWsEventIdsRef.current.add(dedupeKey);
				const toastInfo = formatPatientReplyWsToast(payload, isSoloDoctor);
				if (toastInfo) {
					showToast(toastInfo.message, toastInfo.tone, 6000);
				}
			}
			void fetchConversations();
			if (activeConv) {
				void fetchMessages(activeConv, false);
			}
			return;
		}

		if (t === "INBOX_NEW_MESSAGE" && payload.needsPatientLink === true) {
			const msgId = typeof payload.id === "string" ? payload.id : "";
			const dedupeKey = `UNLINKED:${msgId}`;
			if (!msgId || !seenWsEventIdsRef.current.has(dedupeKey)) {
				if (msgId) seenWsEventIdsRef.current.add(dedupeKey);
				showToast("Новое сообщение без привязки к карте пациента", "warning", 5500);
			}
		}

		if (
			t === "INBOX_NEW_MESSAGE" ||
			t === "INBOX_CHAT_TAKEOVER" ||
			t === "INBOX_CHAT_RELEASED" ||
			t === "MESSENGER_INBOUND_EVENT" ||
			t === "INTERCOM_ACK" ||
			t === "STAFF_CHAT_MESSAGE"
		) {
			void fetchConversations();
			if (activeConv) {
				void fetchMessages(activeConv, false);
			}
		}
	}, [lastMessage, fetchConversations, activeConv, fetchMessages, isSoloDoctor]);

	const lastFetchedKeyRef = useRef<string | null>(null);

	useEffect(() => {
		if (!selectedKey) {
			setMessages([]);
			lastFetchedKeyRef.current = null;
			return;
		}
		const target = conversations.find((c) => c.key === selectedKey);
		if (target && lastFetchedKeyRef.current !== selectedKey) {
			lastFetchedKeyRef.current = selectedKey;
			fetchMessages(target, true);
		}
	}, [selectedKey, conversations, fetchMessages]);

	useEffect(() => {
		const container = messagesEndRef.current?.parentElement;
		if (container) {
			container.scrollTop = container.scrollHeight;
		}
	}, [messages]);

	// ─── 3. Filtered Conversations ───
	const unlinkedCount = useMemo(
		() => conversations.filter((c) => isConversationUnlinked(c)).length,
		[conversations],
	);

	const filteredConversations = useMemo(
		() =>
			filterInboxConversations(conversations, {
				channelFilter,
				statusFilter,
				searchQuery,
			}),
		[conversations, channelFilter, statusFilter, searchQuery],
	);

	// ─── 4. Takeover / Release Handlers ───
	const handleTakeover = async () => {
		if (!activeConv) return;
		try {
			await takeoverMobileBotChatApi(
				activeConv.senderId,
				{
					channel: activeConv.channel,
					operatorName,
				},
				{ idempotencyKey: generateUuidV7() },
			);
			showToast("Диалог перехвачен! Автоответчик бота поставлен на паузу.", "success");
			setConversations((prev) =>
				prev.map((c) =>
					c.key === activeConv.key
						? { ...c, isIntercepted: true, interceptedBy: operatorName }
						: c,
				),
			);
		} catch (err) {
			clientLogger.warn("[useOmnichannelOperatorDesk] Ошибка перехвата диалога", err);
			showToast(
				err instanceof Error && err.message
					? err.message
					: "Ошибка при перехвате диалога",
				"error",
			);
		}
	};

	const handleRelease = async () => {
		if (!activeConv) return;
		try {
			const res = await fetch(`/api/bots/chats/${encodeURIComponent(activeConv.senderId)}/release`, {
				method: "POST",
				headers: getDenteAuthHeaders({
					"Content-Type": "application/json",
					"Idempotency-Key": generateUuidV7(),
				}),
				body: JSON.stringify({
					channel: activeConv.channel,
				}),
			});
			if (res.ok) {
				showToast("Диалог возвращён боту. Автоответчик возобновил работу.", "info");
				setConversations((prev) =>
					prev.map((c) =>
						c.key === activeConv.key
							? { ...c, isIntercepted: false, interceptedBy: null }
							: c,
					),
				);
			} else {
				showToast("Ошибка при возврате диалога боту", "error");
			}
		} catch (err) {
			showToast("Сетевая ошибка", "error");
		}
	};

	// ─── 5. Send Operator Message ───
	const handleSendMessage = async (textToSend?: string) => {
		const message = (textToSend ?? inputText).trim();
		if (!message || !activeConv || isSending) return;

		setIsSending(true);
		try {
			const res = await fetch("/api/bots/send-message", {
				method: "POST",
				headers: getDenteAuthHeaders({
					"Content-Type": "application/json",
					"Idempotency-Key": generateUuidV7(),
				}),
				body: JSON.stringify({
					channel: activeConv.channel,
					senderId: activeConv.senderId,
					message,
					operatorName,
				}),
			});

			const rawData = await res.json();
			const data = (rawData?.data ?? rawData) as { ok?: boolean; messageId?: string; message?: string };
			if (res.ok && data.ok) {
				setInputText("");
				showToast("Сообщение отправлено пациенту", "success");
				// Optimistically append message
				const newMsg: ChatMessageItem = {
					id: data.messageId || `op-${Date.now()}`,
					channel: activeConv.channel,
					senderId: activeConv.senderId,
					direction: "outbound",
					sender: "operator",
					senderName: operatorName,
					text: message,
					createdAt: new Date().toISOString(),
				};
				setMessages((prev) => [...prev, newMsg]);
				// Ensure activeConv marked intercepted
				setConversations((prev) =>
					prev.map((c) =>
						c.key === activeConv.key
							? {
									...c,
									lastMessage: message,
									lastMessageAt: new Date().toISOString(),
									lastMessageDirection: "outbound",
									isIntercepted: true,
									interceptedBy: operatorName,
								}
							: c,
					),
				);
			} else {
				showToast(data.message || "Не удалось отправить сообщение", "error");
			}
		} catch (err) {
			showToast("Сетевая ошибка отправки", "error");
		} finally {
			setIsSending(false);
		}
	};

	// ─── 7. Quick Booking Handler (Mandate 8e) ───
	const handleQuickBookingSubmit = async (e: React.FormEvent) => {
		e.preventDefault();
		if (!activeConv) return;

		if (onBookAppointment) {
			onBookAppointment({
				patientId: activeConv.patientId,
				patientName: activeConv.patientName,
				phone: activeConv.phone,
			});
			setIsQuickBookingOpen(false);
			return;
		}

		if (!activeConv.patientId) {
			showToast("Сначала привяжите диалог к карте пациента", "warning");
			setIsQuickBookingOpen(false);
			setIsLinkPatientModalOpen(true);
			return;
		}

		setIsBookingSubmitting(true);
		try {
			const startsAt = `${bookingDate}T${bookingTime}:00Z`;
			const [hours, minutes] = bookingTime.split(":").map(Number);
			const endMinutes = ((minutes ?? 0) + 45) % 60;
			const endHours = (hours ?? 10) + Math.floor(((minutes ?? 0) + 45) / 60);
			const endsAt = `${bookingDate}T${String(endHours).padStart(2, "0")}:${String(endMinutes).padStart(2, "0")}:00Z`;

			const res = await fetch(`/api/bots/chats/${encodeURIComponent(activeConv.senderId)}/book-appointment`, {
				method: "POST",
				headers: getDenteAuthHeaders({
					"Content-Type": "application/json",
					"Idempotency-Key": generateUuidV7(),
				}),
				body: JSON.stringify({
					channel: activeConv.channel,
					patientId: activeConv.patientId,
					doctorUserId: bookingDoctorId || undefined,
					startsAt,
					endsAt,
					reason: bookingReason,
					sendConfirmationToChat: bookingSendConfirmation,
					operatorName,
				}),
			});

			let rawData: unknown = null;
			try {
				rawData = await res.json();
			} catch (parseErr: unknown) {
				clientLogger.warn("[OmnichannelOperatorDesk] Invalid booking response JSON:", parseErr);
			}
			const unwrapped = unwrapApiEnvelope(rawData);
			const data = isPlainRecord(unwrapped) ? unwrapped : {};
			if (res.ok && data.ok === true) {
				const toast = resolveQuickBookingToast(data, bookingSendConfirmation);
				showToast(toast.message, toast.tone, toast.durationMs);
				setIsQuickBookingOpen(false);
				await fetchMessages(activeConv, false);
			} else {
				const errMsg =
					typeof data.message === "string" && data.message.trim()
						? data.message.trim()
						: "Не удалось оформить запись. Повторите попытку.";
				showToast(errMsg, "error");
			}
		} catch (err: unknown) {
			clientLogger.warn("[OmnichannelOperatorDesk] Error booking appointment:", err);
			showToast("Сетевая ошибка при бронировании приёма", "error");
		} finally {
			setIsBookingSubmitting(false);
		}
	};

	// ─── 8. Link Existing or Create New Patient Handler (Mandate 8e / RT-6) ───
	const handleLinkExistingPatient = useCallback(
		async (patientId: string): Promise<boolean> => {
			if (!activeConv || !patientId.trim()) return false;
			setIsLinkingSubmitting(true);
			try {
				const res = await linkOmnichannelChatPatientApi(activeConv.senderId, {
					channel: activeConv.channel,
					patientId: patientId.trim(),
				});
				const linkedPatient = res.patient;
				if (linkedPatient) {
					showToast(`Диалог привязан к карте: ${linkedPatient.fullName}`, "success");
					setConversations((prev) =>
						prev.map((c) =>
							c.key === activeConv.key
								? {
										...c,
										patientId: linkedPatient.id,
										patientName: linkedPatient.fullName,
										phone: linkedPatient.phone ?? c.phone,
										needsPatientLink: false,
									}
								: c,
						),
					);
					setIsLinkPatientModalOpen(false);
					return true;
				}
				showToast(res.message || "Не удалось привязать карту", "error");
				return false;
			} catch (err: unknown) {
				clientLogger.warn("[OmnichannelOperatorDesk] Error linking existing patient:", err);
				showToast(
					err instanceof Error ? err.message : "Не удалось привязать карту пациента",
					"error",
				);
				return false;
			} finally {
				setIsLinkingSubmitting(false);
			}
		},
		[activeConv],
	);

	const handleLinkPatientSubmit = async (e: React.FormEvent) => {
		e.preventDefault();
		if (!activeConv) return;
		const name = newPatientFullName.trim();
		if (!name) {
			showToast("Укажите ФИО пациента", "warning");
			return;
		}

		setIsLinkingSubmitting(true);
		try {
			const res = await linkOmnichannelChatPatientApi(activeConv.senderId, {
				channel: activeConv.channel,
				createNew: {
					fullName: name,
					phone: newPatientPhone.trim() || activeConv.phone,
				},
			});
			const linkedPatient = res.patient;
			if (linkedPatient) {
				showToast(`Карта пациента ${linkedPatient.fullName} создана и привязана`, "success");
				setConversations((prev) =>
					prev.map((c) =>
						c.key === activeConv.key
							? {
									...c,
									patientId: linkedPatient.id,
									patientName: linkedPatient.fullName,
									phone: linkedPatient.phone ?? c.phone,
									needsPatientLink: false,
								}
							: c,
					),
				);
				setNewPatientFullName("");
				setNewPatientPhone("");
				setIsLinkPatientModalOpen(false);
			} else {
				showToast(res.message || "Ошибка привязки карты", "error");
			}
		} catch (err: unknown) {
			clientLogger.warn("[OmnichannelOperatorDesk] Error linking patient:", err);
			showToast(
				err instanceof Error ? err.message : "Сетевая ошибка при создании пациента",
				"error",
			);
		} finally {
			setIsLinkingSubmitting(false);
		}
	};

	const handleOpenQuickBooking = useCallback(() => {
		if (!activeConv) return;
		if (!activeConv.patientId) {
			setNewPatientFullName(
				!isBotChannelPlaceholderName(activeConv.senderName, activeConv.channel)
					? activeConv.senderName
					: "",
			);
			setNewPatientPhone(activeConv.phone || "");
			setIsLinkPatientModalOpen(true);
		} else {
			setIsQuickBookingOpen(true);
		}
	}, [activeConv]);

	const handleOpenLinkPatient = useCallback(() => {
		if (!activeConv) return;
		setNewPatientFullName(
			!isBotChannelPlaceholderName(activeConv.senderName, activeConv.channel)
				? activeConv.senderName
				: "",
		);
		setNewPatientPhone(activeConv.phone || "");
		setIsLinkPatientModalOpen(true);
	}, [activeConv]);

	return {
		conversations, setConversations, isLoadingList, inboxError, unlinkedCount, selectedKey, setSelectedKey,
		activeConv, filteredConversations, channelFilter, setChannelFilter, statusFilter, setStatusFilter,
		searchQuery, setSearchQuery, messages, isLoadingMessages, inputText, setInputText,
		isSending, operatorName, setOperatorName, isMobileThreadOpen, setIsMobileThreadOpen,
		messagesEndRef, isQuickBookingOpen, setIsQuickBookingOpen, bookingDate, setBookingDate,
		bookingTime, setBookingTime, bookingReason, setBookingReason, bookingDoctorId, setBookingDoctorId,
		bookingSendConfirmation, setBookingSendConfirmation, isBookingSubmitting, doctorsList,
		isLinkPatientModalOpen, setIsLinkPatientModalOpen, newPatientFullName, setNewPatientFullName,
		newPatientPhone, setNewPatientPhone, isLinkingSubmitting, fetchConversations, fetchMessages,
		handleTakeover, handleRelease, handleSendMessage,
		handleQuickBookingSubmit, handleLinkExistingPatient, handleLinkPatientSubmit, handleOpenQuickBooking, handleOpenLinkPatient,
	};
}

export type UseOmnichannelOperatorDeskReturn = ReturnType<typeof useOmnichannelOperatorDesk>;
