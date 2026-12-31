import { Copy, MessageSquare, Phone } from "lucide-react";
import React from "react";
import { sanitizeTelHref } from "@dental/shared";
import { openWhatsAppChat } from "../../../../store/telephonyStore";
import { showToast } from "../../../GlobalToast";
import { DenteButton } from "../../../ui";
import { copyToClinicClipboard } from "../../../ui/CopyableValue";

export interface ScheduleMobileSheetPatientContactProps {
	phone?: string | null | undefined;
	balance: number | null;
	getReminderText: () => string;
}

export const ScheduleMobileSheetPatientContact: React.FC<
	ScheduleMobileSheetPatientContactProps
> = ({ phone, balance, getReminderText }) => {
	const telHref = sanitizeTelHref(phone);
	const handleWhatsApp = () => {
		if (phone) openWhatsAppChat(phone, getReminderText());
	};

	const handleCopySms = async () => {
		const ok = await copyToClinicClipboard(getReminderText());
		showToast(
			ok
				? "Текст напоминания скопирован"
				: "Не удалось скопировать — выделите и скопируйте вручную",
			ok ? "success" : "warning",
		);
	};

	return (
		<>
			<div className="p-3 rounded-xl bg-[var(--paper-soft)] border border-[var(--line)] flex items-center justify-between gap-2">
				<span className="font-bold text-[var(--muted)]">
					Статус оплаты / Баланс:
				</span>
				{balance !== null && Number.isFinite(balance) ? (
					<span
						className={`dente-money px-2.5 py-1 rounded-lg text-xs font-black font-sans tabular-nums whitespace-nowrap shrink-0 ${
							balance > 0
								? "bg-[var(--ok-bg)] text-[var(--ok-fg)] border border-[var(--ok-border)]"
								: balance < 0
									? "bg-[var(--bad-bg)] text-[var(--bad-fg)] border border-[var(--bad-line)]"
									: "bg-[var(--paper-soft)] text-[var(--muted)] border border-[var(--line)]"
						}`}
					>
						{balance > 0
							? `Депозит: +${balance.toLocaleString("ru-RU")} ₽`
							: balance < 0
								? `Долг: ${Math.abs(balance).toLocaleString("ru-RU")} ₽`
								: "0 ₽ (Оплачено)"}
					</span>
				) : (
					<span className="text-xs text-[var(--muted)] whitespace-nowrap shrink-0">
						Баланс не рассчитан
					</span>
				)}
			</div>

			{phone && (
				<div className="flex items-center justify-between gap-2 p-3 rounded-xl bg-[var(--paper-soft)] border border-[var(--line)]">
					{telHref ? (
						<a
							href={telHref}
							className="flex items-center gap-2 font-mono text-sm font-semibold text-[var(--ink)] hover:text-[var(--primary-text)] min-h-[44px] transition-colors"
							data-testid="mobile-sheet-phone-link"
							title={`Позвонить ${phone}`}
						>
							<Phone className="w-4 h-4 text-[var(--primary-text)] shrink-0" />
							<span>{phone}</span>
						</a>
					) : (
						<span className="flex items-center gap-2 font-mono text-sm font-semibold text-[var(--ink)] min-h-[44px]" data-testid="mobile-sheet-phone-link">
							<Phone className="w-4 h-4 text-[var(--muted)] shrink-0" />
							<span>{phone}</span>
						</span>
					)}
					<div className="flex items-center gap-1.5 shrink-0">
						{telHref ? (
							<a
								href={telHref}
								className="min-h-[44px] min-w-[44px] p-2.5 rounded-xl border border-[var(--line)] bg-[var(--paper)] hover:bg-[var(--paper-soft)] text-[var(--ink)] flex items-center justify-center cursor-pointer active:scale-95 transition-all"
								title={`Позвонить ${phone}`}
								aria-label="Позвонить пациенту"
								data-testid="mobile-sheet-direct-call-btn"
							>
								<Phone size={16} className="text-[var(--primary-text)]" />
							</a>
						) : null}
						<DenteButton
							variant="secondary"
							size="sm"
							onClick={handleWhatsApp}
							data-testid="mobile-sheet-whatsapp-btn"
							leftIcon={<MessageSquare />}
						>
							WhatsApp
						</DenteButton>
						<DenteButton
							variant="secondary"
							size="sm"
							onClick={handleCopySms}
							data-testid="mobile-sheet-copy-sms-btn"
							title="Скопировать SMS"
							aria-label="Скопировать текст напоминания"
							leftIcon={<Copy />}
						/>
					</div>
				</div>
			)}
		</>
	);
};
