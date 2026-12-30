import { Phone, Send } from "lucide-react";
import type React from "react";
import { DenteButton } from "../ui/DenteButton";

export interface BookingTelegram1TapProps {
	readonly patientName: string;
	readonly onShareContact: () => void;
}

export const BookingTelegram1Tap: React.FC<BookingTelegram1TapProps> = ({
	patientName,
	onShareContact,
}) => {
	return (
		<div className="dbw-tg-1tap-card mb-4" data-testid="telegram-1tap-card">
			<div className="flex items-center justify-between gap-3 flex-wrap">
				<div className="flex items-center gap-2.5 min-w-0">
					<div className="w-8 h-8 rounded-full bg-[var(--info-bg)] text-[var(--info-fg)] flex items-center justify-center shrink-0">
						<Send size={15} />
					</div>
					<div className="min-w-0">
						<div className="text-xs font-bold text-[var(--ink)] flex items-center gap-1.5">
							<span>Быстрая запись через Telegram</span>
							<span className="text-[10px] bg-[var(--teal-soft)] text-[var(--primary-text)] px-1.5 py-0.5 rounded font-semibold">
								Без ввода
							</span>
						</div>
						<div className="text-[11px] text-[var(--ink-muted)] truncate">
							{patientName ? `Профиль: ${patientName}` : "Автозаполнение данных профиля"}
						</div>
					</div>
				</div>

				<DenteButton
					variant="secondary"
					size="md"
					type="button"
					onClick={onShareContact}
					className="dbw-tg-share-btn secondary-button text-xs font-bold px-3 py-2 rounded-lg border-[var(--line)] bg-[var(--paper)] hover:bg-[var(--paper-soft)] text-[var(--ink)] min-h-[44px] shadow-sm"
					aria-label="Поделиться номером в Telegram"
				>
					<Phone size={13} />
					<span>Поделиться номером в Telegram</span>
				</DenteButton>
			</div>
		</div>
	);
};
