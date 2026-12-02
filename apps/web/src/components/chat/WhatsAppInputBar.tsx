import type React from "react";
import { useRef } from "react";
import { Paperclip, Send } from "lucide-react";
import { showToast } from "../GlobalToast";
import { DenteButton } from "../ui/DenteButton";

export interface WhatsAppInputBarProps {
	inputText: string;
	isSending: boolean;
	onChangeText: (text: string) => void;
	onSendMessage: () => void;
	onAttachFile?: (file: File) => void;
	textareaRef: React.RefObject<HTMLTextAreaElement | null>;
}

/**
 * WhatsApp Message Composer Input Bar.
 * Strict Mandate 8e: Send button is NEVER permanently disabled on empty text;
 * triggers instant clinical reminder template guidance instead.
 * Apple HIG: Touch targets >= 44x44px for both Send and Attachment buttons.
 */
export function WhatsAppInputBar({
	inputText,
	isSending,
	onChangeText,
	onSendMessage,
	onAttachFile,
	textareaRef,
}: WhatsAppInputBarProps) {
	const fileInputRef = useRef<HTMLInputElement | null>(null);

	const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
		if (e.key === "Enter" && !e.shiftKey) {
			e.preventDefault();
			onSendMessage();
		}
	};

	const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
		const files = e.target.files;
		if (!files || files.length === 0) return;
		const file = files[0];
		if (!file) return;
		if (file.size > 16 * 1024 * 1024) {
			showToast("Максимальный размер вложения — 16 МБ", "error");
			e.target.value = "";
			return;
		}

		if (onAttachFile) {
			onAttachFile(file);
		} else {
			onChangeText(inputText ? `${inputText}\n[Вложение: ${file.name}]` : `[Вложение: ${file.name}]`);
			showToast(`Файл «${file.name}» прикреплен к сообщению`, "info");
		}
		e.target.value = "";
	};

	return (
		<div className="p-3 bg-[var(--paper)] border-t border-[var(--line)] flex flex-col gap-2">
			<div className="flex items-end gap-2">
				{/* Hidden file input */}
				<input
					type="file"
					ref={fileInputRef}
					className="hidden"
					aria-hidden="true"
					tabIndex={-1}
					accept="image/png,image/jpeg,image/webp,application/pdf"
					onChange={handleFileChange}
				/>

				{/* Attachment Paperclip Button >= 44x44px */}
				<DenteButton
					variant="secondary"
					size="md"
					type="button"
					onClick={() => fileInputRef.current?.click()}
					className="min-h-[44px] min-w-[44px] px-0 text-[var(--ink-muted)] hover:text-[var(--ink)]"
					title="Прикрепить план лечения, рентген-снимок или документ (до 16 МБ)"
					aria-label="Прикрепить файл"
					data-testid="whatsapp-attach-file-btn"
				>
					<Paperclip size={18} />
				</DenteButton>

				<div className="flex-1 min-w-0 rounded-xl bg-[var(--paper-soft)] border border-[var(--line)] focus-within:border-[var(--primary)] focus-within:ring-2 focus-within:ring-[var(--primary)]/20 transition-all p-2 flex flex-col">
					<textarea
						ref={textareaRef}
						value={inputText}
						onChange={(e) => onChangeText(e.target.value)}
						onKeyDown={handleKeyDown}
						rows={Math.min(5, Math.max(1, inputText.split("\n").length))}
						placeholder="Введите текст сообщения (Enter для отправки)..."
						className="w-full bg-transparent text-xs sm:text-sm text-[var(--ink)] focus:outline-none resize-none leading-relaxed min-w-0 break-words"
					/>
				</div>

				{/* Send Button >= 44x44px (Mandate 8e: disabled ONLY while sending) */}
				<DenteButton
					variant="primary"
					size="md"
					type="button"
					onClick={onSendMessage}
					loading={isSending}
					className="min-h-[44px] min-w-[44px]"
					aria-label="Отправить сообщение"
				>
					<Send size={16} className={isSending ? "animate-pulse" : ""} />
					<span className="hidden sm:inline">{isSending ? "Отправка..." : "Отправить"}</span>
				</DenteButton>
			</div>
		</div>
	);
}
