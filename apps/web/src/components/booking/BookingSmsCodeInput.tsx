import type React from "react";
import { DenteButton } from "../ui/DenteButton";
import { DenteInput } from "../ui/DenteInput";

export interface BookingSmsCodeInputProps {
	readonly patientPhone: string;
	readonly enteredSmsCode: string;
	readonly onCodeChange: (val: string) => void;
	readonly onVerifySmsCode: () => void;
	readonly smsResendCountdown: number;
	readonly onSendSmsCode: () => void;
}

export const BookingSmsCodeInput: React.FC<BookingSmsCodeInputProps> = ({
	patientPhone,
	enteredSmsCode,
	onCodeChange,
	onVerifySmsCode,
	smsResendCountdown,
	onSendSmsCode,
}) => {
	return (
		<div className="flex flex-col gap-3">
			<div className="p-2.5 rounded-lg bg-[var(--primary-soft)] border border-[var(--primary)]/25 text-xs text-[var(--ink)]">
				Код подтверждения отправлен в СМС на {patientPhone || "указанный номер"}
			</div>

			<div className="dbw-sms-code-input-row">
				<DenteInput
					type="text"
					maxLength={6}
					placeholder="••••"
					value={enteredSmsCode}
					onChange={(e) => onCodeChange(e.target.value)}
					className="dbw-sms-code-input min-h-[44px]"
					containerClassName="flex-1 min-w-0"
					aria-label="Код из СМС"
				/>

				<DenteButton
					variant="primary"
					size="md"
					type="button"
					className="dbw-sms-verify-btn min-h-[44px]"
					onClick={onVerifySmsCode}
				>
					Проверить
				</DenteButton>
			</div>

			{smsResendCountdown > 0 ? (
				<div className="text-xs text-[var(--muted)] font-medium">
					Повторный код можно запросить через {smsResendCountdown} сек.
				</div>
			) : (
				<DenteButton
					variant="ghost"
					size="sm"
					type="button"
					className="text-xs text-[var(--ink-muted)] underline text-left font-medium justify-start px-0"
					onClick={onSendSmsCode}
				>
					Отправить код ещё раз
				</DenteButton>
			)}
		</div>
	);
};
