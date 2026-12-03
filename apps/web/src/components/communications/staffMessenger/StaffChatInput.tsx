import { Send } from "lucide-react";
import type React from "react";
import { DenteButton } from "../../ui";
import { StaffChatPresetsBar } from "./StaffChatPresetsBar";
import type { StaffChatInputProps } from "./types";

export { StaffChatPresetsBar };

export const StaffChatInput: React.FC<StaffChatInputProps> = ({
	inputRef,
	messageText,
	isSending,
	activeChannelName,
	onChangeMessageText,
	onSendMessage,
}) => {
	const handleSubmit = (e: React.FormEvent) => {
		e.preventDefault();
		if (!messageText.trim()) {
			inputRef?.current?.focus();
			return;
		}
		onSendMessage(e);
	};

	return (
		<form
			onSubmit={handleSubmit}
			className="p-3 border-t border-[var(--line)] bg-[var(--paper-soft)]/60 flex items-center gap-2 select-none"
		>
			<input
				ref={inputRef}
				type="text"
				value={messageText}
				onChange={(e) => onChangeMessageText(e.target.value)}
				placeholder={`Сообщение в #${activeChannelName || "чат"}... (Enter для отправки)`}
				className="flex-1 bg-[var(--paper)] border border-[var(--line)] rounded-xl px-3 py-2 text-xs text-[var(--ink)] placeholder-[var(--muted)] focus:outline-none focus:border-[var(--primary)] min-h-[44px]"
				data-testid="staff-chat-input"
			/>
			<DenteButton
				type="submit"
				variant="primary"
				loading={isSending}
				disabled={isSending}
				clinicalAutonomy={false}
				data-testid="staff-chat-send-btn"
				leftIcon={<Send className="w-4 h-4 shrink-0" />}
			>
				<span className="hidden sm:inline">Отправить</span>
			</DenteButton>
		</form>
	);
};
