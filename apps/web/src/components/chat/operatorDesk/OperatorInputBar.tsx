import React from "react";
import { RefreshCw, Send } from "lucide-react";
import { showToast } from "../../GlobalToast";
import { DenteButton } from "../../ui/DenteButton";
import { DenteInput } from "../../ui/DenteInput";
import { DenteTextarea } from "../../ui/DenteTextarea";

export interface OperatorInputBarProps {
	inputText: string;
	isSending: boolean;
	operatorName: string;
	clinicName?: string | undefined;
	onInputChange: (value: string) => void;
	onOperatorNameChange: (value: string) => void;
	onSendMessage: () => void;
}

export function OperatorInputBar({
	inputText,
	isSending,
	operatorName,
	clinicName,
	onInputChange,
	onOperatorNameChange,
	onSendMessage,
}: OperatorInputBarProps) {
	const handleSend = () => {
		if (isSending) return;
		if (!inputText.trim()) {
			showToast("Введите сообщение или выберите шаблон", "info");
			return;
		}
		onSendMessage();
	};

	return (
		<div className="p-2 sm:p-3 border-t border-[var(--line,#e2e8f0)] bg-[var(--paper,#ffffff)] flex flex-col gap-1.5 sm:gap-2 shrink-0">
			<div className="flex items-end gap-2">
				<DenteTextarea
					rows={2}
					placeholder="Напишите ответ пациенту"
					value={inputText}
					onChange={(e) => onInputChange(e.target.value)}
					onKeyDown={(e) => {
						if (e.key === "Enter" && !e.shiftKey) {
							e.preventDefault();
							handleSend();
						}
					}}
					containerClassName="flex-1 min-w-0"
					className="resize-none"
					data-testid="operator-message-input"
				/>
				<DenteButton
					variant="primary"
					size="md"
					type="button"
					onClick={handleSend}
					disabled={isSending}
					className="min-w-[44px] min-h-[44px]"
					leftIcon={isSending ? <RefreshCw size={15} className="animate-spin" /> : <Send size={15} />}
					data-testid="operator-send-btn"
					aria-label="Отправить сообщение"
				>
					<span>Отправить</span>
				</DenteButton>
			</div>

			<div className="flex items-center justify-end text-xs text-[var(--muted,#64748b)] px-1 gap-2">
				<div className="flex items-center gap-2 shrink-0 min-w-0">
					<span className="whitespace-nowrap">Оператор:</span>
					<DenteInput
						type="text"
						value={operatorName}
						onChange={(e) => onOperatorNameChange(e.target.value)}
						containerClassName="w-44 sm:w-48 min-w-0 shrink-0"
						title="Имя оператора для подписи в чате"
						aria-label="Имя оператора"
					/>
				</div>
			</div>
		</div>
	);
}
