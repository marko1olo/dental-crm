import { AlertCircle, Phone, RotateCw, WifiOff } from "lucide-react";
import type React from "react";
import { sanitizeTelHref } from "../../utils/inputSanitation";
import { DenteButton } from "../ui/DenteButton";

export interface BookingSlotsErrorFallbackProps {
	readonly slotError: string;
	readonly clinicPhone?: string | undefined;
	readonly countryCode?: string | null | undefined;
	readonly onRetry?: (() => void) | undefined;
}

export const BookingSlotsErrorFallback: React.FC<BookingSlotsErrorFallbackProps> = ({
	slotError,
	clinicPhone,
	countryCode,
	onRetry,
}) => {
	const clinicTelHref = sanitizeTelHref(clinicPhone, countryCode);
	const isNetworkOrOffline =
		slotError.toLowerCase().includes("интернет") ||
		slotError.toLowerCase().includes("сетев") ||
		slotError.toLowerCase().includes("таймаут") ||
		slotError.toLowerCase().includes("связи") ||
		slotError.toLowerCase().includes("offline") ||
		slotError.toLowerCase().includes("timeout") ||
		slotError.toLowerCase().includes("connection") ||
		slotError.toLowerCase().includes("connect");

	return (
		<div className="dbw-slots-section" aria-live="polite">
			<div
				className="dbw-slots-offline-container text-center p-6 flex flex-col items-center justify-center rounded-xl border border-dashed border-[var(--warn-border)] bg-[var(--warn-bg)]"
				data-testid="slots-offline-fallback"
			>
				<div className="w-12 h-12 rounded-full bg-[var(--paper)] border border-[var(--warn-border)] text-[var(--warn-fg)] flex items-center justify-center mb-3">
					{isNetworkOrOffline ? <WifiOff size={24} className="text-current shrink-0" aria-hidden="true" /> : <AlertCircle size={24} className="text-current shrink-0" aria-hidden="true" />}
				</div>
				<h4 className="text-base font-bold text-[var(--ink)] mb-1">
					{isNetworkOrOffline
						? "Связь с сервером клиники временно недоступна"
						: "Не удалось загрузить свободное время"}
				</h4>
				<p className="text-sm text-[var(--ink)] max-w-md mb-4">
					{slotError}
					<span className="block mt-1 text-xs text-[var(--ink-2)]">
						Выбранные параметры записи сохранены.
					</span>
				</p>
				<div className="flex flex-wrap items-center justify-center gap-2">
					{clinicTelHref ? (
						<a
							href={clinicTelHref}
							className="primary-button inline-flex items-center gap-2 py-2.5 px-4 rounded-lg font-semibold text-sm min-h-[44px]"
							data-testid="call-clinic-btn"
						>
							<Phone size={16} className="text-current shrink-0" aria-hidden="true" />
							<span>Позвонить в клинику</span>
						</a>
					) : null}
					{onRetry && (
						<DenteButton
							variant={clinicTelHref ? "secondary" : "primary"}
							size="md"
							type="button"
							className={clinicTelHref ? "secondary-button min-h-[44px]" : "min-h-[44px]"}
							onClick={onRetry}
							data-testid="retry-slots-btn"
							leftIcon={<RotateCw size={16} className="text-current shrink-0" aria-hidden="true" />}
						>
							Повторить попытку
						</DenteButton>
					)}
				</div>
			</div>
		</div>
	);
};
