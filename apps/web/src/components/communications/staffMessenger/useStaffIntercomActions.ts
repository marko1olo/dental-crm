import { INTERCOM_PRESETS, type IntercomPresetKey, type StaffChatChannel, type StaffChatMessage } from "@dental/shared";
import type React from "react";
import { useCallback, useState } from "react";
import { playIntercomChime } from "../../../lib/intercomSound";
import {
	ackStaffIntercomApi,
	openStaffDirectChannelApi,
	sendStaffIntercomPingApi,
} from "../../../services/communicationsApi";
import { clientLogger } from "../../../services/logging/clientLogger";
import { showToast } from "../../GlobalToast";
import type { IntercomAckType, MobileViewMode } from "./types";

export function useStaffIntercomActions(
	channels: StaffChatChannel[],
	setChannels: React.Dispatch<React.SetStateAction<StaffChatChannel[]>>,
	activeChannelId: string | null,
	setActiveChannelId: (id: string) => void,
	setMessages: React.Dispatch<React.SetStateAction<StaffChatMessage[]>>,
	selectedLocation: string,
	setMobileView: (mode: MobileViewMode) => void,
) {
	const [quickNotePrompt, setQuickNotePrompt] = useState<string | null>(null);
	const [quickNoteText, setQuickNoteText] = useState("");

	const handleIntercomPing = useCallback(async (presetKey: IntercomPresetKey, customNote?: string) => {
		try {
			const data = await sendStaffIntercomPingApi({
				presetKey,
				cabinetNumber: selectedLocation,
				customNote,
			});
			playIntercomChime(presetKey === "urgent_doctor_call" ? "critical" : "urgent");
			showToast(`Интерком: ${INTERCOM_PRESETS[presetKey].label} отправлен!`, "success");
			const targetCh = channels.find((c) => c.slug === data.channelSlug);
			if (targetCh) {
				setActiveChannelId(targetCh.id);
				setMobileView("chat");
			}
			const current = channels.find((c) => c.id === activeChannelId);
			if (current?.slug === data.channelSlug && data.message) {
				const newMessage = data.message;
				setMessages((prev) => [...prev, newMessage]);
			}
		} catch (e) {
			clientLogger.error("Ошибка интеркома:", e);
			showToast("Ошибка отправки сигнала интеркома", "error");
		} finally {
			setQuickNotePrompt(null);
			setQuickNoteText("");
		}
	}, [channels, activeChannelId, selectedLocation, setActiveChannelId, setMessages, setMobileView]);

	const handleIntercomAck = useCallback(async (messageId: string, ackType: IntercomAckType) => {
		try {
			const message = await ackStaffIntercomApi({ messageId, ackType });
			playIntercomChime("normal");
			showToast(ackType === "on_my_way" ? "Статус: Иду! (1 мин) передан врачу" : ackType === "coming_soon" ? "Статус: Через 3-5 мин передан" : "Статус: Занят передан", "success");
			setMessages((prev) => prev.map((m) => (m.id === messageId ? message : m)));
		} catch (e) {
			clientLogger.error("Ошибка подтверждения интеркома:", e);
			showToast("Не удалось подтвердить сигнал интеркома", "error");
		}
	}, [setMessages]);

	const handleOpenDirectChat = useCallback(async (targetUserId: string) => {
		try {
			const channel = await openStaffDirectChannelApi(targetUserId);
			setChannels((prev) => (prev.some((c) => c.id === channel.id) ? prev : [...prev, channel]));
			setActiveChannelId(channel.id);
			setMobileView("chat");
		} catch (e) {
			clientLogger.error("Ошибка открытия чата:", e);
			showToast("Не удалось открыть личный чат", "error");
		}
	}, [setChannels, setActiveChannelId, setMobileView]);

	return {
		quickNotePrompt, setQuickNotePrompt, quickNoteText, setQuickNoteText,
		handleIntercomPing, handleIntercomAck, handleOpenDirectChat,
	};
}
