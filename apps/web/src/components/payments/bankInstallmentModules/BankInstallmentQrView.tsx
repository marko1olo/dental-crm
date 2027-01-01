import { Check, Copy, QrCode, Send } from "lucide-react";
import React from "react";
import { DenteButton } from "../../ui/DenteButton";
import { TreatmentPlanQrCode } from "../../treatment-plans/qr/TreatmentPlanQrCode";
import type { BankInstallmentProviderConfig } from "../bankInstallmentEngine";

export interface BankInstallmentQrViewProps {
	readonly qrPayload: string;
	readonly activeProviderConfig: BankInstallmentProviderConfig;
	readonly isCopied: boolean;
	readonly isSmsSent: boolean;
	readonly onCopyLink: () => void;
	readonly onSendSms: () => void;
}

export const BankInstallmentQrView: React.FC<BankInstallmentQrViewProps> = ({
	qrPayload,
	activeProviderConfig,
	isCopied,
	isSmsSent,
	onCopyLink,
	onSendSms,
}) => {
	return (
		<div
			className="qr-display-box space-y-3"
			data-testid="bank-installment-qr-box"
		>
			{qrPayload ? (
				<>
					<div className="flex items-center gap-1.5 text-xs font-bold text-[var(--ink)]">
						<QrCode size={15} className="text-[var(--primary-text)]" />
						<span>Сканируйте камерой телефона</span>
					</div>

					<div
						className="p-2 rounded-xl bg-white dark:bg-white text-black border border-[var(--line)] shadow-inner"
						data-preserve-white="true"
					>
						<TreatmentPlanQrCode
							value={qrPayload}
							size={170}
							fgColor="#000000"
							bgColor="#ffffff"
							title="QR-код для оформления банковской рассрочки"
						/>
					</div>

					<p className="text-[11px] text-center text-[var(--ink-muted)] max-w-xs leading-snug">
						Пациент открывает приложение {activeProviderConfig.name} и подтверждает
						рассрочку без документов.
					</p>
				</>
			) : (
				<div
					className="p-4 rounded-xl border border-dashed border-[var(--line)] bg-[var(--paper-soft)] text-center space-y-1.5 max-w-xs"
					data-testid="bank-installment-link-unavailable"
				>
					<div className="flex items-center justify-center gap-1.5 text-xs font-bold text-[var(--ink)]">
						<QrCode size={15} className="text-[var(--ink-muted)] shrink-0" />
						<span>Автоматическая ссылка недоступна</span>
					</div>
					<p className="text-[11px] text-[var(--ink-muted)] leading-snug m-0">
						Для онлайн-ссылки и QR-кода «{activeProviderConfig.name}» требуется серверное
						подключение банка. Передайте пациенту график платежей или реквизиты вручную.
					</p>
				</div>
			)}

			{/* Actions: Copy & SMS */}
			<div className="flex items-center gap-2 w-full pt-1">
				<DenteButton
					variant="secondary"
					size="md"
					onClick={onCopyLink}
					className="flex-1"
					data-testid="copy-installment-link-btn"
					leftIcon={isCopied ? <Check size={14} className="text-[var(--ok-fg)] shrink-0" /> : <Copy size={14} className="shrink-0" />}
				>
					{isCopied ? "Скопировано" : qrPayload ? "Копировать" : "Копировать текст"}
				</DenteButton>

				<DenteButton
					variant="secondary"
					size="md"
					onClick={onSendSms}
					className="flex-1"
					data-testid="send-installment-sms-btn"
					leftIcon={isSmsSent ? <Check size={14} className="text-[var(--ok-fg)] shrink-0" /> : <Send size={14} className="shrink-0" />}
				>
					{isSmsSent ? "Отправлено" : "СМС на телефон"}
				</DenteButton>
			</div>
		</div>
	);
};
