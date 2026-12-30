import React from "react";
import { Phone, RefreshCw, Smartphone } from "lucide-react";
import { DenteButton } from "../../ui/DenteButton";
import { DenteInput } from "../../ui/DenteInput";

export interface SignatureSmsBlockProps {
	readonly phone: string;
	readonly setPhone: (val: string) => void;
	readonly smsCode: string;
	readonly setSmsCode: (val: string) => void;
	readonly smsSent: boolean;
	readonly countdown: number;
	readonly isRequestingSms: boolean;
	readonly onRequestSmsCode: () => void;
}

export const SignatureSmsBlock: React.FC<SignatureSmsBlockProps> = ({
	phone,
	setPhone,
	smsCode,
	setSmsCode,
	smsSent,
	countdown,
	isRequestingSms,
	onRequestSmsCode,
}) => {
	return (
		<div className="p-4 rounded-2xl bg-[var(--primary-soft)] border border-[var(--primary)]/20 space-y-3">
			<div className="flex items-center gap-2 text-xs font-extrabold text-[var(--ink)]">
				<Smartphone size={16} className="text-[var(--primary-text)] shrink-0" />
				<span>Простая электронная подпись (ПЭП) по СМС</span>
			</div>

			<div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
				<div>
					<DenteInput
						label="Номер телефона пациента:"
						type="tel"
						leftIcon={<Phone size={14} />}
						value={phone}
						onChange={(e) => setPhone(e.target.value)}
						className="text-xs font-mono"
						placeholder="+7 (999) 000-00-00"
					/>
				</div>

				<div>
					<label className="block text-[11px] font-semibold text-[var(--ink-muted)] mb-1">
						Действие:
					</label>
					<DenteButton
						variant="secondary"
						size="md"
						onClick={() => {
							if (countdown > 0 || isRequestingSms) return;
							onRequestSmsCode();
						}}
						aria-busy={isRequestingSms}
						className={`!w-full !h-10 !border-[var(--primary)]/40 !text-[var(--primary-text)] ${
							countdown > 0 || isRequestingSms ? "opacity-75" : ""
						}`}
						data-testid="request-sms-btn"
						leftIcon={countdown > 0 ? <RefreshCw className="w-3.5 h-3.5 animate-spin" /> : undefined}
					>
						{countdown > 0 ? `Повторить (${countdown}с)` : "Отправить СМС-код"}
					</DenteButton>
				</div>
			</div>

			{smsSent && (
				<div className="pt-2 border-t border-[var(--teal-border)] space-y-2">
					<label className="block text-[11px] font-semibold text-[var(--muted)]">
						Введите 6-значный проверочный код из СМС:
					</label>
					<div className="flex items-center gap-3">
						<DenteInput
							type="text"
							maxLength={6}
							value={smsCode}
							onChange={(e) => setSmsCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
							placeholder="123456"
							containerClassName="!w-40 shrink-0"
							className="!h-11 text-center font-mono text-base font-black tracking-widest"
							data-testid="sms-code-input"
						/>
						<span className="text-xs text-[var(--muted)] leading-tight">
							Код отправлен на номер пациента. Для тестовых стендов код: <strong className="text-[var(--primary-text)] font-mono">123456</strong>
						</span>
					</div>
				</div>
			)}
		</div>
	);
};
