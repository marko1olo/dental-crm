import { Phone } from "lucide-react";
import type React from "react";
import { DenteButton } from "../ui/DenteButton";

export interface BookingSmsFallbackNoticeProps {
	readonly patientPhone: string;
	readonly isSmsFallbackActive?: boolean | undefined;
	readonly isSmsVerified: boolean;
	readonly smsError: string | null;
	readonly onEnableSmsFallback?: (() => void) | undefined;
}

export const BookingSmsFallbackNotice: React.FC<BookingSmsFallbackNoticeProps> = ({
	patientPhone,
	isSmsFallbackActive = false,
	isSmsVerified,
	smsError,
	onEnableSmsFallback,
}) => {
	return (
		<>
			{isSmsFallbackActive ? (
				<div
					className="p-3 rounded-xl bg-[var(--primary-soft)] border border-[var(--primary)]/25 text-xs text-[var(--ink)] my-2 flex items-center gap-2.5"
					data-testid="sms-fallback-notice"
				>
					<Phone size={18} className="shrink-0 text-[var(--primary)]" />
					<div className="min-w-0 flex-1">
						<div className="font-bold">Предварительная бронь без СМС активна</div>
						<div className="text-[11px] text-[var(--ink-muted)] mt-0.5">
							Администратор клиники перезвонит вам по номеру <strong>{patientPhone || "телефона"}</strong> для согласования времени визита.
						</div>
					</div>
				</div>
			) : (
				<div className="p-2.5 rounded-lg bg-[var(--primary-soft)] border border-[var(--primary)]/25 text-xs text-[var(--ink)] mb-2 flex items-center gap-2">
					<Phone size={16} className="shrink-0 text-[var(--primary)]" />
					<span>
						Администратор клиники перезвонит вам по номеру <strong>{patientPhone || "телефона"}</strong> для согласования деталей визита.
					</span>
				</div>
			)}

			{!isSmsVerified && onEnableSmsFallback && (
				<div className="mt-2 pt-2 border-t border-slate-200/60 dark:border-slate-800/60 flex items-center justify-between gap-2 flex-wrap">
					<span className="text-[11px] text-slate-500 dark:text-slate-400">
						{smsError ? "Шлюз недоступен или не приходит код?" : "Нет доступа к СМС?"}
					</span>
					<DenteButton
						variant="ghost"
						size="sm"
						type="button"
						onClick={onEnableSmsFallback}
						className="text-xs font-bold text-[var(--primary)] hover:underline min-h-[44px] px-1"
						data-testid="bypass-sms-btn"
					>
						Записаться без СМС (звонок администратора)
					</DenteButton>
				</div>
			)}
		</>
	);
};
