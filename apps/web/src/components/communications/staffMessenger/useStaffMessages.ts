import type { StaffChatChannel, StaffChatMessage } from "@dental/shared";
import type React from "react";
import { useCallback, useRef, useState } from "react";
import { isDemoShowcaseMode } from "../../../lib/demoMode";
import {
	fetchStaffChatMessagesApi,
	sendStaffChatMessageApi,
} from "../../../services/communicationsApi";
import { showToast } from "../../GlobalToast";
import { clientLogger } from "../../../services/logging/clientLogger";
import { getDemoMessages } from "./staffMessengerDemoData";

export function useStaffMessages(channels: StaffChatChannel[], activeChannelId: string | null) {
	const [messages, setMessages] = useState<StaffChatMessage[]>([]);
	const [messageText, setMessageText] = useState("");
	const [isSending, setIsSending] = useState(false);
	const messagesEndRef = useRef<HTMLDivElement>(null);
	const inputRef = useRef<HTMLInputElement>(null);

	const loadMessages = useCallback(async (channelId: string) => {
		try {
			const loaded = await fetchStaffChatMessagesApi(channelId);
			if (loaded.length > 0) {
				setMessages(loaded);
				return;
			}
			if (isDemoShowcaseMode()) {
				const activeCh = channels.find((c) => c.id === channelId);
				setMessages(getDemoMessages(channelId, activeCh?.slug || undefined));
			}
		} catch (e) {
			clientLogger.error("Ошибка загрузки сообщений:", e);
			if (isDemoShowcaseMode()) {
				const activeCh = channels.find((c) => c.id === channelId);
				setMessages(getDemoMessages(channelId, activeCh?.slug || undefined));
			}
		}
	}, [channels]);

	const handleSendMessage = useCallback(async (e?: React.FormEvent) => {
		if (e) e.preventDefault();
		const text = messageText.trim();
		if (!text || !activeChannelId || isSending) return;

		try {
			setIsSending(true);
			const message = await sendStaffChatMessageApi({
				channelId: activeChannelId,
				content: text,
				messageType: "text",
				urgency: "normal",
			});
			setMessages((prev) => [...prev, message]);
			setMessageText("");
			inputRef.current?.focus();
		} catch (e) {
			clientLogger.error("Ошибка отправки сообщения:", e);
			showToast("Не удалось отправить сообщение", "error");
		} finally {
			setIsSending(false);
		}
	}, [messageText, activeChannelId, isSending]);

	return {
		messages, setMessages, messageText, setMessageText, isSending,
		messagesEndRef, inputRef, loadMessages, handleSendMessage,
	};
}
