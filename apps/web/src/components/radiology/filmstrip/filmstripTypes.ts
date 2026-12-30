import { formatInClinicTz } from "@dental/shared/time/clinicTime";
import type { RadiologyStudy } from "../types.js";
import { getEffectiveClinicTimezoneFromStore } from "../../../lib/effectiveClinicTimezone.js";
import { clientLogger } from "../../../services/logging/clientLogger";

export interface RadiologyFilmstripItem {
	readonly id: string;
	readonly title?: string | undefined;
	readonly studyDescription?: string | undefined;
	readonly modality: "intraoral_rvg" | "optg_panoramic" | "cbct_3d" | "trg_ceph" | "photo_clinical" | string;
	readonly modalityLabel?: string | undefined;
	readonly studyDate: string; // ISO date or "DD.MM.YYYY HH:mm:ss"
	readonly teethFdi?: string[] | undefined;
	readonly imageUrl?: string | undefined;
	readonly thumbnailUrl?: string | undefined;
	readonly effectiveDoseMicrosv?: number | undefined;
	readonly apparatusModel?: string | undefined;
}

export interface RadiologyFilmstripDockProps {
	readonly studies: readonly (RadiologyStudy | RadiologyFilmstripItem)[];
	readonly activeStudyId: string | null;
	readonly onSelectStudy: (study: RadiologyStudy | RadiologyFilmstripItem) => void;
	readonly onDoubleClickStudy?: (study: RadiologyStudy | RadiologyFilmstripItem) => void;
	readonly className?: string;
	readonly isCollapsed?: boolean;
	readonly onToggleCollapse?: () => void;
	readonly clinicTimezone?: string | null | undefined;
}

const DATE_ONLY_YMD_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

export function formatFilmstripDateTime(
	rawDate: string,
	clinicTimezone?: string | null,
): { dateStr: string; timeStr: string } {
	if (!rawDate) return { dateStr: "—", timeStr: "—" };

	const trimmed = rawDate.trim();
	if (!trimmed) return { dateStr: "—", timeStr: "—" };

	if (/^\d{2}\.\d{2}\.\d{4}/.test(trimmed)) {
		const parts = trimmed.split(" ");
		return { dateStr: parts[0] || trimmed, timeStr: parts[1] || "" };
	}

	const dateOnlyMatch = DATE_ONLY_YMD_RE.exec(trimmed);
	if (dateOnlyMatch) {
		const [, year, month, day] = dateOnlyMatch;
		return { dateStr: `${day}.${month}.${year}`, timeStr: "" };
	}

	try {
		const d = new Date(trimmed);
		if (!Number.isNaN(d.getTime())) {
			const resolvedTz = getEffectiveClinicTimezoneFromStore({
				explicitTimezone: clinicTimezone,
			});
			return {
				dateStr: formatInClinicTz(d, resolvedTz, "DD.MM.YYYY"),
				timeStr: formatInClinicTz(d, resolvedTz, "HH:mm:ss"),
			};
		}
	} catch (err) {
		clientLogger.warn("[filmstripTypes] Date parse fallback", err, { module: "filmstripTypes" });
	}

	return { dateStr: rawDate, timeStr: "" };
}

export function getModalityBadge(modality: string): { label: string; bg: string; color: string } {
	const norm = modality.toLowerCase();
	if (norm.includes("intraoral") || norm.includes("rvg") || norm.includes("io") || norm.includes("sensor")) {
		return { label: "IO-СЕНСОР", bg: "rgba(16, 185, 129, 0.2)", color: "#10b981" };
	}
	if (norm.includes("optg") || norm.includes("pano") || norm.includes("панорам")) {
		return { label: "ПАНОРАМА", bg: "rgba(6, 182, 212, 0.2)", color: "#06b6d4" };
	}
	if (norm.includes("cbct") || norm.includes("3d") || norm.includes("кт")) {
		return { label: "КЛКТ 3D", bg: "rgba(99, 102, 241, 0.2)", color: "#818cf8" };
	}
	if (norm.includes("ceph") || norm.includes("trg") || norm.includes("трг")) {
		return { label: "ТРГ", bg: "rgba(245, 158, 11, 0.2)", color: "#fbbf24" };
	}
	return { label: "СНИМОК", bg: "rgba(148, 163, 184, 0.2)", color: "#cbd5e1" };
}
