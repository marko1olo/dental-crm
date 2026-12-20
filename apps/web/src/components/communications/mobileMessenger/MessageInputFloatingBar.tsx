import React, { useRef } from "react";
import { Paperclip, Send, X } from "lucide-react";
import { SmartMicrophoneButton } from "../../SmartMicrophoneButton";
import { DenteButton, DenteFileDropzone, DenteTextarea } from "../../ui";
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
	onFileChange?: ((input: React.ChangeEvent<HTMLInputElement> | readonly File[]) => void) | undefined;
}

export const MessageInputFloatingBar: React.FC<MessageInputFloatingBarProps> = ({
	inputText, setInputText, activeChannel, onToggleChannel, attachedFileName,
	onAttachFile, onRemoveAttachedFile, onSendMessage, isSendingMessage, textareaRef,
	fileInputRef: _fileInputRef, onFileChange,
}) => {
	const dropzoneHostRef = useRef<HTMLDivElement | null>(null);
	const channelColor = activeChannel === "whatsapp" ? "text-emerald-600" : activeChannel === "telegram" ? "text-sky-600" : "text-blue-600";
	const channelText = activeChannel === "whatsapp" ? "WA" : activeChannel === "telegram" ? "TG" : "SMS";

	const handleTriggerAttach = () => {
		const input = dropzoneHostRef.current?.querySelector<HTMLInputElement>('input[type="file"]');
		if (input) {
			input.click();
			return;
		}
		onAttachFile();
	};

	return (
		<>
			<div ref={dropzoneHostRef} className="hidden" aria-hidden="true">
				<DenteFileDropzone
					compact
					accept="image/*,.pdf,.dcm,application/dicom"
					selectLabel="Прикрепить файл"
					onFilesSelected={(files) => {
						onFileChange?.(files);
					}}
				/>
			</div>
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
						leftIcon={<X className="w-4 h-4 shrink-0 text-current" />}
					/>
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
					onClick={handleTriggerAttach}
					aria-label="Прикрепить снимок"
					title="Прикрепить снимок"
					leftIcon={<Paperclip className="w-4 h-4 shrink-0 text-[var(--muted)]" />}
				/>

				<DenteTextarea
					ref={textareaRef}
					containerClassName="flex-1 min-w-0"
					className="mobile-chat-textarea !py-2 !min-h-[40px] !resize-none"
					placeholder="Сообщение..."
					rows={1}
					value={inputText}
					onChange={(e) => setInputText(e.target.value)}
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
					leftIcon={<Send className="w-4 h-4 shrink-0 text-current" />}
				/>
			</div>
		</>
	);
};
