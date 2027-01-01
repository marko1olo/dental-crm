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
	readonly startsAt?: string | undefined;
	readonly endsAt?: string | undefined;
	readonly mapsUrlBase?: string | null | undefined;
	readonly countryCode?: string | null | undefined;
}

function resolveSafeMapsUrl(
	address: string,
	mapsUrlBase?: string | null,
	countryCode?: string | null,
): { url: string; isYandex: boolean } | null {
	const cleanAddress = address.trim();
	if (!cleanAddress) return null;
	const cleanBase = mapsUrlBase?.trim() || "";
	if (cleanBase) {
		if (!URL.canParse(cleanBase)) return null;
		const parsed = new URL(cleanBase);
		if (parsed.protocol === "https:" || parsed.protocol === "http:") {
			return {
				url: `${cleanBase}${encodeURIComponent(cleanAddress)}`,
				isYandex: parsed.hostname.toLowerCase().endsWith("yandex.ru"),
			};
		}
		return null;
	}
	if (countryCode?.trim().toUpperCase() === "RU") {
		return {
			url: `https://yandex.ru/maps/?text=${encodeURIComponent(cleanAddress)}`,
			isYandex: true,
		};
	}
	return null;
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
	mapsUrlBase,
	countryCode,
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

	const cleanStartsAt = (startsAt ?? "").trim();
	const cleanEndsAt = (endsAt ?? "").trim();
	const parsedStartMs = cleanStartsAt ? Date.parse(cleanStartsAt) : Number.NaN;
	const parsedEndMs = cleanEndsAt ? Date.parse(cleanEndsAt) : Number.NaN;
	const hasValidSlotRange =
		Number.isFinite(parsedStartMs) &&
		Number.isFinite(parsedEndMs) &&
		parsedEndMs > parsedStartMs;

	const handleDownloadIcs = useCallback(() => {
		if (!hasValidSlotRange || !cleanStartsAt || !cleanEndsAt) return;
		const icsContent = generateIcsCalendarContent({
			title: calendarTitle,
			description: calendarDescription,
			location: calendarLocation,
			startsAt: cleanStartsAt,
			endsAt: cleanEndsAt,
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
	}, [hasValidSlotRange, calendarTitle, calendarDescription, calendarLocation, cleanStartsAt, cleanEndsAt, cleanReference, dateStr]);

	const googleUrl = hasValidSlotRange && cleanStartsAt && cleanEndsAt
		? generateGoogleCalendarUrl({
			title: calendarTitle,
			description: calendarDescription,
			location: calendarLocation,
			startsAt: cleanStartsAt,
			endsAt: cleanEndsAt,
		})
		: null;

	const yandexUrl = hasValidSlotRange && cleanStartsAt && cleanEndsAt
		? generateYandexCalendarUrl({
			title: calendarTitle,
			description: calendarDescription,
			location: calendarLocation,
			startsAt: cleanStartsAt,
			endsAt: cleanEndsAt,
		})
		: null;

	const resolvedMaps = resolveSafeMapsUrl(cleanAddress, mapsUrlBase, countryCode);
	const mapsUrl = resolvedMaps?.url ?? null;
	const waDigits = (branchPhone ?? "").replace(/\D/g, "");
	const waTimeSuffix = timeStr.trim() ? ` в ${timeStr.trim()}` : "";
	const waUrl =
		waDigits.length >= 10
			? `https://wa.me/${waDigits}?text=${encodeURIComponent(`Здравствуйте! Моя онлайн-запись ${cleanReference} на ${dateStr}${waTimeSuffix}.`)}`
			: null;

	if (!hasValidSlotRange && !mapsUrl && !waUrl) {
		return null;
	}

	return (
		<div className="w-full space-y-3">
			{hasValidSlotRange && googleUrl && yandexUrl ? (
				<div>
					<div className="text-xs font-bold text-[var(--ink-2)] mb-2 text-left">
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
			) : null}

			{(mapsUrl || waUrl) ? (
				<div>
					<div className="text-xs font-bold text-[var(--ink-2)] mb-2 text-left">
						Полезные сервисы:
					</div>
					<div className={`grid grid-cols-1 ${mapsUrl && waUrl ? "sm:grid-cols-2" : ""} gap-2 w-full`}>
						{mapsUrl ? (
							<a href={mapsUrl} target="_blank" rel="noreferrer" className="dbw-action-chip-btn secondary-button">
								<MapPin size={16} className="text-red-500 shrink-0" />
								<span className="truncate">
									{resolvedMaps?.isYandex ? "Открыть маршрут в Яндекс.Картах" : "Открыть маршрут на карте"}
								</span>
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
