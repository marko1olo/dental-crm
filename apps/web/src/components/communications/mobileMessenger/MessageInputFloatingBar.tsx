import React, { useRef } from "react";
import { Paperclip, Send, X } from "lucide-react";
import { SmartMicrophoneButton } from "../../SmartMicrophoneButton";
import { DenteButton } from "../../ui";
import type { ChatChannel } from "./types";

export interface MessageInputFloatingBarProps {
	inputText: string;
	setInputText: React.Dispatch<React.SetStateAction<string>>;
	activeChannel: ChatChannel;
	onToggleChannel: () => void;
	attachedFileName: string | null;
	onAttachFile: () => void;
	onRemoveAttachedFile: () => void;
	onSendMessage: () => void | Promise<void>;
	isSendingMessage: boolean;
	textareaRef: React.RefObject<HTMLTextAreaElement | null>;
	fileInputRef?: React.RefObject<HTMLInputElement | null> | undefined;
	onFileChange?: ((e: React.ChangeEvent<HTMLInputElement>) => void) | undefined;
}

export const MessageInputFloatingBar: React.FC<MessageInputFloatingBarProps> = ({
	inputText, setInputText, activeChannel, onToggleChannel, attachedFileName,
	onAttachFile, onRemoveAttachedFile, onSendMessage, isSendingMessage, textareaRef,
	fileInputRef, onFileChange,
}) => {
	const localFileInputRef = useRef<HTMLInputElement | null>(null);
	const resolvedFileInputRef = fileInputRef || localFileInputRef;
	const channelColor = activeChannel === "whatsapp" ? "text-emerald-600" : activeChannel === "telegram" ? "text-sky-600" : "text-blue-600";
	const channelText = activeChannel === "whatsapp" ? "WA" : activeChannel === "telegram" ? "TG" : "SMS";

	const handleDefaultFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
		if (onFileChange) {
			onFileChange(e);
			return;
		}
		e.target.value = "";
	};

	return (
		<>
			<input
				ref={resolvedFileInputRef}
				id="mobile-chat-file-input"
				type="file"
				accept="image/*,.pdf,.dcm,application/dicom"
				className="hidden"
				style={{ display: "none" }}
				aria-hidden="true"
				tabIndex={-1}
				onChange={handleDefaultFileChange}
			/>
			{attachedFileName && (
				<div className="px-4 py-1.5 bg-teal-500/10 border-t border-teal-500/20 flex items-center justify-between text-xs text-teal-700 dark:text-teal-300">
					<span className="flex items-center gap-1.5 truncate">
						<Paperclip size={13} />
						<span>{attachedFileName}</span>
					</span>
					<DenteButton
						type="button"
						variant="ghost"
						size="sm"
						onClick={onRemoveAttachedFile}
						aria-label="Удалить вложение"
						className="!px-1.5"
					>
						<X className="w-4 h-4 shrink-0" />
					</DenteButton>
				</div>
			)}

			<div className="mobile-chat-input-bar">
				<DenteButton
					type="button"
					variant="ghost"
					size="sm"
					className="mobile-touch-btn text-xs font-bold shrink-0"
					onClick={onToggleChannel}
					title="Сменить канал отправки"
				>
					<span className={channelColor}>{channelText}</span>
				</DenteButton>

				<DenteButton
					type="button"
					variant="ghost"
					size="sm"
					className="mobile-touch-btn shrink-0"
					onClick={onAttachFile}
					aria-label="Прикрепить снимок"
					title="Прикрепить снимок"
				>
					<Paperclip className="w-4 h-4 shrink-0 text-[var(--muted)]" />
				</DenteButton>

				<textarea
					ref={textareaRef} className="mobile-chat-textarea" placeholder="Сообщение..." rows={1}
					value={inputText} onChange={(e) => setInputText(e.target.value)}
					onKeyDown={(e) => {
						if (e.key === "Enter" && !e.shiftKey) {
							e.preventDefault();
							void onSendMessage();
						}
					}}
					data-testid="input-mobile-chat-message"
				/>

				<div className="shrink-0">
					<SmartMicrophoneButton
						context="general"
						onResult={(t) => setInputText((prev) => (prev ? `${prev} ${t}` : t))}
						className="mobile-touch-btn"
					/>
				</div>

				<DenteButton
					type="button"
					variant="primary"
					size="sm"
					className="mobile-send-btn !p-0"
					onClick={() => void onSendMessage()}
					loading={isSendingMessage}
					disabled={isSendingMessage}
					clinicalAutonomy={false}
					aria-label="Отправить сообщение"
					title="Отправить"
					data-testid="btn-mobile-chat-send"
				>
					<Send className="w-4 h-4 shrink-0" />
				</DenteButton>
			</div>
		</>
	);
};
