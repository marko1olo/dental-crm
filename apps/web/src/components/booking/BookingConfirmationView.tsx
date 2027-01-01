import { Check, CheckCircle2, Copy, Phone, Printer, RotateCcw } from "lucide-react";
import { DEFAULT_CLINIC_TIMEZONE, getClinicTodayYmd, isValidIanaTimeZone } from "@dental/shared/time/clinicTime";
import React, { useCallback, useEffect, useId, useRef, useState } from "react";
import { AuthArtBackground } from "../auth/AuthArtBackground";
import type { AuthArtPack } from "../auth/authArtSelector";
import { showToast } from "../GlobalToast";
import { copyToClinicClipboard } from "../ui/CopyableValue";
import { DenteButton } from "../ui/DenteButton";
import type { BookingConfirmationData, BookingDoctorData, BookingSlotItem, ClinicBranch } from "./contracts/bookingContracts";
import { BookingElectronicTicket } from "./BookingElectronicTicket";
import { BookingCalendarExport } from "./BookingCalendarExport";
import { formatRussianDate } from "./engine/bookingCalendarUtils";
import { generateGoogleCalendarUrl, generateIcsCalendarContent, generateYandexCalendarUrl } from "./engine/bookingCalendarExportUtils";
import "./bookingWidget.css";

export { formatRussianDate, generateGoogleCalendarUrl, generateIcsCalendarContent, generateYandexCalendarUrl };

export interface BookingConfirmationViewProps {
	readonly confirmationData?: BookingConfirmationData | null | undefined;
	readonly selectedDate?: string | undefined;
	readonly selectedSlot?: BookingSlotItem | null | undefined;
	readonly selectedDoctor?: BookingDoctorData | null | undefined;
	readonly selectedBranch?: ClinicBranch | null | undefined;
	readonly patientName?: string | undefined;
	readonly patientPhone?: string | undefined;
	readonly onReset?: (() => void) | undefined;
	readonly artPack?: AuthArtPack | string | undefined;
	readonly showArtBackdrop?: boolean | undefined;
	readonly theme?: "light" | "dark" | "night" | "calm_teal" | "contrast" | "auto" | undefined;
	readonly className?: string | undefined;
	readonly isFloating?: boolean | undefined;
	readonly clinicTimezone?: string | undefined;
	readonly referenceDate?: Date | string | number | undefined;
	readonly mapsUrlBase?: string | null | undefined;
	readonly countryCode?: string | null | undefined;
}

const COPY_FEEDBACK_RESET_MS = 2000;

export const BookingConfirmationView: React.FC<BookingConfirmationViewProps> = ({
	confirmationData,
	selectedDate = "",
	selectedSlot = null,
	selectedDoctor = null,
	selectedBranch = null,
	patientName = "",
	patientPhone = "",
	onReset,
	artPack = "nature",
	showArtBackdrop = true,
	theme,
	className = "",
	isFloating = true,
	clinicTimezone,
	referenceDate,
	mapsUrlBase,
	countryCode,
}) => {
	const [copiedTicket, setCopiedTicket] = useState(false);
	const copiedTimerRef = useRef<number | null>(null);
	const headingId = useId();
	const candidateTz = clinicTimezone?.trim();
	const resolvedTz = candidateTz && isValidIanaTimeZone(candidateTz) ? candidateTz : DEFAULT_CLINIC_TIMEZONE;

	useEffect(() => {
		return () => {
			if (copiedTimerRef.current !== null) {
				window.clearTimeout(copiedTimerRef.current);
				copiedTimerRef.current = null;
			}
		};
	}, []);

	const reference = confirmationData?.referenceNumber?.trim() || "";
	const dateStr = confirmationData?.date || selectedDate || getClinicTodayYmd(resolvedTz, referenceDate);
	const timeStr = confirmationData?.time?.trim() || selectedSlot?.time?.trim() || "";
	const doctorFullName = confirmationData?.doctor?.fullName?.trim() || selectedDoctor?.fullName?.trim() || "";
	const branchName = confirmationData?.branch?.name || selectedBranch?.name || "";
	const branchAddress = confirmationData?.branch?.address || selectedBranch?.address || "";
	const cabinet = confirmationData?.cabinetNumber || "Уточняется на ресепшене";
	const patientDisplayName = confirmationData?.patientName?.trim() || patientName?.trim() || "";
	const patientDisplayPhone = confirmationData?.patientPhone || patientPhone || "";
	const isUnconfirmed = Boolean(confirmationData?.status === "unconfirmed" || confirmationData?.isPreBooking || confirmationData?.comment?.includes("Предварительная бронь"));
	const startsAt = (confirmationData?.startsAt || selectedSlot?.startsAt || "").trim() || undefined;
	const endsAt = (confirmationData?.endsAt || selectedSlot?.endsAt || "").trim() || undefined;

	const handleCopyTicket = useCallback(() => {
		if (!reference) return;
		void copyToClinicClipboard(reference).then((ok) => {
			if (ok) {
				setCopiedTicket(true);
				if (copiedTimerRef.current !== null) {
					window.clearTimeout(copiedTimerRef.current);
				}
				copiedTimerRef.current = window.setTimeout(() => {
					setCopiedTicket(false);
					copiedTimerRef.current = null;
				}, COPY_FEEDBACK_RESET_MS);
			} else {
				showToast("Не удалось скопировать номер талона", "error");
			}
		});
	}, [reference]);

	return (
		<div className={`dbw-confirmation-view-container ${isFloating ? "dbw-floating-wrapper" : ""} ${className}`} data-theme={theme}>
			{showArtBackdrop && (
				<div className="dbw-confirmation-art-wrapper" aria-hidden="true">
					<AuthArtBackground settings={{ enabled: true, pack: artPack, dynamicByTimeOfDay: true }} overlayAlpha={0.2} className="dbw-confirmation-art-layer" />
					<div className="dbw-confirmation-scrim" />
				</div>
			)}
			<section className="dbw-confirmation-card" aria-labelledby={headingId}>
				<div className="dbw-success-badge-icon"><CheckCircle2 size={44} /></div>
				<h3 id={headingId} className="dbw-confirmation-title min-w-0 break-words">Запись создана</h3>
				{isUnconfirmed ? (
					<div className="bg-[var(--primary-soft)] border border-[var(--primary)]/25 rounded-xl p-3.5 text-xs text-[var(--ink)] flex items-start gap-3 my-2 max-w-md text-left w-full" data-testid="prebooking-banner">
						<Phone size={18} className="shrink-0 mt-0.5 text-[var(--primary-text)]" />
						<div className="min-w-0 flex-1"><div className="font-bold text-sm text-[var(--ink)]">Предварительная бронь принята!</div><div className="mt-1 leading-relaxed">Администратор клиники перезвонит вам по номеру <strong>{patientDisplayPhone || "телефона"}</strong> для согласования деталей визита.</div></div>
					</div>
				) : (
					<p className="text-sm font-medium text-[var(--ink-2)] max-w-md min-w-0 break-words">Мы забронировали время и ждём вас в клинике. Предъявите электронный талон на ресепшене:</p>
				)}
				{reference ? (
					<div className="dbw-ticket-pill">
						<span>Талон:</span><strong>{reference}</strong>
						<DenteButton variant="ghost" size="sm" type="button" onClick={handleCopyTicket} className="text-[var(--ink-muted)] hover:text-[var(--primary-text)] ml-1 min-h-[44px] min-w-[44px] p-2.5" title="Скопировать номер талона" aria-label="Скопировать номер талона">
							{copiedTicket ? <Check size={18} className="text-green-600" /> : <Copy size={18} />}
						</DenteButton>
					</div>
				) : null}
				<BookingElectronicTicket reference={reference} isUnconfirmed={isUnconfirmed} dateStr={dateStr} timeStr={timeStr} cabinet={cabinet} doctorFullName={doctorFullName} branchName={branchName} branchAddress={branchAddress} patientDisplayName={patientDisplayName} patientDisplayPhone={patientDisplayPhone} />
				<BookingCalendarExport doctorFullName={doctorFullName} patientDisplayName={patientDisplayName} reference={reference} branchName={branchName} branchAddress={branchAddress} branchPhone={confirmationData?.branch ? confirmationData.branch.phone : selectedBranch?.phone} dateStr={dateStr} timeStr={timeStr} startsAt={startsAt} endsAt={endsAt} mapsUrlBase={mapsUrlBase} countryCode={countryCode} />
				<div className="flex items-center justify-between w-full pt-4 border-t border-[var(--line)] text-xs font-semibold text-[var(--ink-muted)] flex-wrap gap-2">
					<DenteButton variant="secondary" size="sm" type="button" className="secondary-button p-2 min-h-[44px]" onClick={() => window.print()}><Printer size={16} /><span>Распечатать талон</span></DenteButton>
					{onReset && (<DenteButton variant="ghost" size="sm" type="button" className="secondary-button text-[var(--primary-text)] hover:underline p-2 min-h-[44px]" onClick={onReset}><RotateCcw size={16} /><span>Записаться ещё раз</span></DenteButton>)}
				</div>
			</section>
		</div>
	);
};

export default BookingConfirmationView;
