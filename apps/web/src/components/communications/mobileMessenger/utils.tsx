import React from "react";
import { Phone } from "lucide-react";
import {
	formatInClinicTz,
	getClinicTodayYmd,
	resolveClinicTimeZone,
} from "@dental/shared/time/clinicTime";
import { clientLogger } from "../../../services/logging/clientLogger";

export function formatLastMessageTime(
	dateIso: string,
	clinicTimezone?: string | null,
	now: Date | string | number = new Date(),
): string {
	const d = new Date(dateIso);
	if (Number.isNaN(d.getTime())) {
		clientLogger.warn("[mobileMessenger/utils] Invalid date format:", dateIso);
		return "";
	}
	const tz = resolveClinicTimeZone(clinicTimezone);
	const nowDate = now instanceof Date ? now : new Date(now);
	const isToday =
		!Number.isNaN(nowDate.getTime()) &&
		getClinicTodayYmd(tz, d) === getClinicTodayYmd(tz, nowDate);
	if (isToday) {
		return formatInClinicTz(d, tz, "HH:mm");
	}
	return d.toLocaleDateString("ru-RU", { day: "numeric", month: "short", timeZone: tz });
}

export function renderChannelIcon(ch: string): React.ReactElement {
	switch (ch) {
		case "whatsapp":
			return <span className="mobile-avatar-channel-badge channel-badge-whatsapp">W</span>;
		case "telegram":
			return <span className="mobile-avatar-channel-badge channel-badge-telegram">T</span>;
		case "sms":
			return <span className="mobile-avatar-channel-badge channel-badge-sms">S</span>;
		case "phone":
			return (
				<span className="mobile-avatar-channel-badge channel-badge-phone" aria-label="Телефонный вызов">
					<Phone className="w-2.5 h-2.5" strokeWidth={2.25} />
				</span>
			);
		default:
			return <span className="mobile-avatar-channel-badge channel-badge-whatsapp">W</span>;
	}
}
