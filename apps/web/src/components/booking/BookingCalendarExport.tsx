import { CalendarPlus, Download, ExternalLink, MapPin, MessageSquare } from "lucide-react";
import type React from "react";
import { useCallback } from "react";
import { DenteButton } from "../ui/DenteButton";
import {
	generateGoogleCalendarUrl,
	generateIcsCalendarContent,
	generateYandexCalendarUrl,
} from "./engine/bookingCalendarExportUtils";

export interface BookingCalendarExportProps {
	readonly doctorFullName: string;
	readonly patientDisplayName: string;
	readonly reference: string;
	readonly branchName?: string | undefined;
	readonly branchAddress: string;
	readonly branchPhone?: string | undefined;
	readonly dateStr: string;
	readonly timeStr: string;
	readonly startsAt: string;
	readonly endsAt: string;
}

function sanitizeDownloadToken(raw: string): string {
	return raw
		.trim()
		.replace(/[^a-zA-Z0-9_-]+/g, "-")
		.replace(/^-+|-+$/g, "");
}

export const BookingCalendarExport: React.FC<BookingCalendarExportProps> = ({
	doctorFullName,
	patientDisplayName,
	reference,
	branchName,
	branchAddress,
	branchPhone,
	dateStr,
	timeStr,
	startsAt,
	endsAt,
}) => {
	const cleanDoctor = doctorFullName.trim();
	const cleanPatient = patientDisplayName.trim();
	const cleanReference = reference.trim();
	const cleanBranchName = (branchName ?? "").trim();
	const cleanAddress = branchAddress.trim();
	const calendarTitle = cleanDoctor ? `Приём у стоматолога: ${cleanDoctor}` : "Приём у стоматолога";
	const calendarLocation = [cleanBranchName, cleanAddress].filter(Boolean).join(" — ");
	const calendarDescription = [
		cleanBranchName ? `Запись в ${cleanBranchName}` : "Запись на приём",
		cleanDoctor ? `Врач: ${cleanDoctor}` : "",
		cleanPatient ? `Пациент: ${cleanPatient}` : "",
		cleanReference ? `Талон: ${cleanReference}` : "",
	]
		.filter(Boolean)
		.join("\n");

	const handleDownloadIcs = useCallback(() => {
		const icsContent = generateIcsCalendarContent({
			title: calendarTitle,
			description: calendarDescription,
			location: calendarLocation,
			startsAt,
			endsAt,
			uid: cleanReference || undefined,
		});
		const fileToken = sanitizeDownloadToken(cleanReference) || sanitizeDownloadToken(dateStr) || "visit";
		const blob = new Blob([icsContent], { type: "text/calendar;charset=utf-8" });
		const url = URL.createObjectURL(blob);
		const link = document.createElement("a");
		try {
			link.href = url;
			link.setAttribute("download", `booking-${fileToken}.ics`);
			document.body.appendChild(link);
			link.click();
		} finally {
			link.remove();
			URL.revokeObjectURL(url);
		}
	}, [calendarTitle, calendarDescription, calendarLocation, startsAt, endsAt, cleanReference, dateStr]);

	const googleUrl = generateGoogleCalendarUrl({
		title: calendarTitle,
		description: calendarDescription,
		location: calendarLocation,
		startsAt,
		endsAt,
	});

	const yandexUrl = generateYandexCalendarUrl({
		title: calendarTitle,
		description: calendarDescription,
		location: calendarLocation,
		startsAt,
		endsAt,
	});

	const mapsUrl = cleanAddress
		? `https://yandex.ru/maps/?text=${encodeURIComponent(cleanAddress)}`
		: null;
	const waDigits = (branchPhone ?? "").replace(/\D/g, "");
	const waUrl =
		waDigits.length >= 10
			? `https://wa.me/${waDigits}?text=${encodeURIComponent(`Здравствуйте! Моя онлайн-запись ${cleanReference} на ${dateStr} в ${timeStr}.`)}`
			: null;

	return (
		<div className="w-full space-y-3">
			<div>
				<div className="text-xs font-bold text-slate-600 dark:text-slate-300 mb-2 text-left">
					Добавить напоминание в календарь:
				</div>
				<div className="dbw-export-actions-grid">
					<DenteButton variant="primary" size="md" type="button" className="dbw-export-btn primary-button primary" onClick={handleDownloadIcs}>
						<Download size={16} />
						<span>Скачать .ICS файл</span>
					</DenteButton>
					<a href={googleUrl} target="_blank" rel="noreferrer" className="dbw-export-btn secondary-button">
						<CalendarPlus size={16} />
						<span>Google Календарь</span>
						<ExternalLink size={14} className="opacity-60" />
					</a>
					<a href={yandexUrl} target="_blank" rel="noreferrer" className="dbw-export-btn secondary-button">
						<CalendarPlus size={16} />
						<span>Яндекс Календарь</span>
						<ExternalLink size={14} className="opacity-60" />
					</a>
				</div>
			</div>

			{(mapsUrl || waUrl) ? (
				<div>
					<div className="text-xs font-bold text-slate-600 dark:text-slate-300 mb-2 text-left">
						Полезные сервисы:
					</div>
					<div className={`grid grid-cols-1 ${mapsUrl && waUrl ? "sm:grid-cols-2" : ""} gap-2 w-full`}>
						{mapsUrl ? (
							<a href={mapsUrl} target="_blank" rel="noreferrer" className="dbw-action-chip-btn secondary-button">
								<MapPin size={16} className="text-red-500 shrink-0" />
								<span className="truncate">Открыть маршрут в Яндекс.Картах</span>
								<ExternalLink size={13} className="opacity-50 shrink-0" />
							</a>
						) : null}
						{waUrl ? (
							<a href={waUrl} target="_blank" rel="noreferrer" className="dbw-action-chip-btn secondary-button">
								<MessageSquare size={16} className="text-green-500 shrink-0" />
								<span className="truncate">Написать в WhatsApp клиники</span>
								<ExternalLink size={13} className="opacity-50 shrink-0" />
							</a>
						) : null}
					</div>
				</div>
			) : null}
		</div>
	);
};
