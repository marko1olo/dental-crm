import React from "react";
import type { QuickTemplateItem } from "../../chat/whatsAppChatTemplates";
import { ChatTopBar } from "./ChatTopBar";
import { MessageBubbleList } from "./MessageBubbleList";
import { QuickReplyChipsBar } from "./QuickReplyChipsBar";
import { MessageInputFloatingBar } from "./MessageInputFloatingBar";
import type { ActivePatient, ChatChannel, MobileChatMessageItem } from "./types";

export interface FullscreenChatViewProps {
	activePatient: ActivePatient;
	activeChannel: ChatChannel;
	isCurrentMobileIntercepted: boolean;
	chatLockNotice?: string | null | undefined;
	isChatLockedByMe?: boolean | undefined;
	onReleaseChatLock?: (() => void | Promise<void>) | undefined;
	onBack: () => void;
	onTakeover: () => void;
	onQuickBook?: (() => void) | undefined;
	onOpenPatientCard?: (() => void) | undefined;
	chatMessages: MobileChatMessageItem[];
	messagesEndRef: React.RefObject<HTMLDivElement | null>;
	quickTemplates: QuickTemplateItem[];
	onApplyTemplate: (tmpl: QuickTemplateItem) => void;
	inputText: string;
	setInputText: React.Dispatch<React.SetStateAction<string>>;
	onToggleChannel: () => void;
	attachedFileName: string | null;
	onAttachFile: () => void;
	onRemoveAttachedFile: () => void;
	onSendMessage: () => void | Promise<void>;
	isSendingMessage: boolean;
	textareaRef: React.RefObject<HTMLTextAreaElement | null>;
	fileInputRef?: React.RefObject<HTMLInputElement | null>;
	onFileChange?: ((input: React.ChangeEvent<HTMLInputElement> | readonly File[]) => void) | undefined;
}

export const FullscreenChatView: React.FC<FullscreenChatViewProps> = ({
	activePatient,
	activeChannel,
	isCurrentMobileIntercepted,
	chatLockNotice,
	isChatLockedByMe,
	onReleaseChatLock,
	onBack,
	onTakeover,
	onQuickBook,
	onOpenPatientCard,
	chatMessages,
	messagesEndRef,
	quickTemplates,
	onApplyTemplate,
	inputText,
	setInputText,
	onToggleChannel,
	attachedFileName,
	onAttachFile,
	onRemoveAttachedFile,
	onSendMessage,
	isSendingMessage,
	textareaRef,
	fileInputRef,
	onFileChange,
}) => {
	return (
		<div
			className="mobile-chat-fullscreen animate-in slide-in-from-right duration-200"
			data-testid="mobile-chat-fullscreen"
		>
			<ChatTopBar
				activePatient={activePatient}
				activeChannel={activeChannel}
				isCurrentMobileIntercepted={isCurrentMobileIntercepted}
				chatLockNotice={chatLockNotice}
				isChatLockedByMe={isChatLockedByMe}
				onReleaseChatLock={onReleaseChatLock}
				onBack={onBack}
				onTakeover={onTakeover}
				onQuickBook={onQuickBook}
				onOpenPatientCard={onOpenPatientCard}
			/>

			<MessageBubbleList
				chatMessages={chatMessages}
				isCurrentMobileIntercepted={isCurrentMobileIntercepted}
				onTakeover={onTakeover}
				messagesEndRef={messagesEndRef}
			/>

			<QuickReplyChipsBar
				quickTemplates={quickTemplates}
				onApplyTemplate={onApplyTemplate}
			/>

			<MessageInputFloatingBar
				inputText={inputText}
				setInputText={setInputText}
				activeChannel={activeChannel}
				onToggleChannel={onToggleChannel}
				attachedFileName={attachedFileName}
				onAttachFile={onAttachFile}
				onRemoveAttachedFile={onRemoveAttachedFile}
				onSendMessage={onSendMessage}
				isSendingMessage={isSendingMessage}
				textareaRef={textareaRef}
				fileInputRef={fileInputRef}
				onFileChange={onFileChange}
			/>
		</div>
	);
};
