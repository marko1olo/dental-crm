import {
	escapeHtml,
	formatDateKeyInTimeZone,
	resolveValidIanaTimeZone,
	shiftCalendarDay,
	todayDateKeyInTimeZone,
} from "@dental/shared";
import { formatInClinicTz } from "@dental/shared/time/clinicTime";
import { useAppStore } from "../../store/appStore.js";
import { isDemoShowcaseMode } from "../../utils/demoModeEngine.js";
import { DEFAULT_CLINIC_LEGAL_INFO, type ClinicLegalInfo } from "./writeoff/presets/clinicLegalInfo.js";

export const DEFAULT_INVENTORY_CLINIC_TIMEZONE = "Europe/Moscow";

export interface InventoryClinicPrintInfo {
	readonly nameRu?: string | undefined;
	readonly inn?: string | undefined;
	readonly kpp?: string | undefined;
	readonly ogrn?: string | undefined;
	readonly address?: string | undefined;
	readonly phone?: string | undefined;
}

export interface ResolvedInventoryClinicPrintInfo {
	readonly clinicName: string;
	readonly inn: string;
	readonly kpp: string;
	readonly ogrn: string;
	readonly address: string;
	readonly phone: string;
	readonly hasClinicName: boolean;
	readonly hasInn: boolean;
	readonly isDemo: boolean;
}

export function resolveInventoryClinicTimeZone(clinicTimezone?: string | null): string {
	const storeState = useAppStore.getState();
	const draftTz = storeState.clinicProfileDraft?.timezone;
	const dashboardTz = storeState.dashboard?.clinicSettings?.profile?.timezone;
	const candidate =
		(typeof clinicTimezone === "string" && clinicTimezone.trim()) ||
		(typeof draftTz === "string" && draftTz.trim()) ||
		(typeof dashboardTz === "string" && dashboardTz.trim()) ||
		DEFAULT_INVENTORY_CLINIC_TIMEZONE;
	return resolveValidIanaTimeZone(candidate, DEFAULT_INVENTORY_CLINIC_TIMEZONE);
}

export function getInventoryClinicTodayYmd(
	clinicTimezone?: string | null,
	instant?: Date | string | number,
): string {
	const tz = resolveInventoryClinicTimeZone(clinicTimezone);
	if (typeof instant === "string") {
		const trimmed = instant.trim();
		if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
			return trimmed;
		}
		if (trimmed.length > 0) {
			const formatted = formatDateKeyInTimeZone(trimmed, tz);
			if (formatted) return formatted;
		}
	}
	if (instant !== undefined) {
		const formatted = formatDateKeyInTimeZone(instant, tz);
		if (formatted) return formatted;
	}
	return todayDateKeyInTimeZone(tz);
}

export function shiftInventoryCalendarDay(
	dateOrInstant: Date | string | number,
	deltaDays: number,
	clinicTimezone?: string | null,
): string {
	const baseYmd = getInventoryClinicTodayYmd(clinicTimezone, dateOrInstant);
	return shiftCalendarDay(baseYmd, deltaDays) ?? baseYmd;
}

export function resolveInventoryClinicPrintMeta(
	explicit?: InventoryClinicPrintInfo | null,
): ResolvedInventoryClinicPrintInfo {
	const storeState = useAppStore.getState();
	const draftProfile = storeState.clinicProfileDraft;
	const dashboardProfile = storeState.dashboard?.clinicSettings?.profile;

	const rawName =
		explicit?.nameRu?.trim() ||
		draftProfile?.legalName?.trim() ||
		draftProfile?.clinicName?.trim() ||
		dashboardProfile?.legalName?.trim() ||
		dashboardProfile?.clinicName?.trim() ||
		"";
	const rawInn =
		explicit?.inn?.trim() ||
		draftProfile?.inn?.trim() ||
		dashboardProfile?.inn?.trim() ||
		"";
	const rawKpp =
		explicit?.kpp?.trim() ||
		draftProfile?.kpp?.trim() ||
		dashboardProfile?.kpp?.trim() ||
		"";
	const rawOgrn =
		explicit?.ogrn?.trim() ||
		draftProfile?.ogrn?.trim() ||
		dashboardProfile?.ogrn?.trim() ||
		"";
	const rawAddress =
		explicit?.address?.trim() ||
		draftProfile?.address?.trim() ||
		dashboardProfile?.address?.trim() ||
		"";
	const rawPhone =
		explicit?.phone?.trim() ||
		draftProfile?.phone?.trim() ||
		dashboardProfile?.phone?.trim() ||
		"";

	const isDemo = isDemoShowcaseMode();
	return {
		clinicName:
			rawName ||
			(isDemo ? "Стоматологическая клиника DENTE" : "Наименование клиники не указано"),
		inn: rawInn,
		kpp: rawKpp,
		ogrn: rawOgrn,
		address: rawAddress,
		phone: rawPhone,
		hasClinicName: Boolean(rawName),
		hasInn: Boolean(rawInn),
		isDemo,
	};
}

export function resolveWriteoffClinicLegalInfo(
	explicit?: ClinicLegalInfo | null,
): ClinicLegalInfo {
	if (explicit) return explicit;
	const meta = resolveInventoryClinicPrintMeta();
	if (meta.hasClinicName || meta.hasInn) {
		return {
			clinicNameRu: meta.clinicName,
			okpoCode: "",
			ogrn: meta.ogrn,
			inn: meta.inn,
			kpp: meta.kpp,
			addressRu: meta.address,
			chiefDoctorFullName: "",
			chiefDoctorPosition: "Главный врач",
			headNurseFullName: "",
			headNursePosition: "Главная медицинская сестра",
		};
	}
	if (meta.isDemo) {
		return DEFAULT_CLINIC_LEGAL_INFO;
	}
	return {
		clinicNameRu: "Наименование клиники не указано",
		okpoCode: "",
		ogrn: "",
		inn: "",
		kpp: "",
		addressRu: "",
		chiefDoctorFullName: "",
		chiefDoctorPosition: "Главный врач",
		headNurseFullName: "",
		headNursePosition: "Главная медицинская сестра",
	};
}

export function formatWriteoffClinicHeaderBlock(info: ClinicLegalInfo): string {
	const nameEsc = escapeHtmlText(info.clinicNameRu || "Наименование клиники не указано");
	const innPart = `ИНН ${info.inn ? escapeHtmlText(info.inn) : "___________"}`;
	const kppPart = info.kpp ? ` / КПП ${escapeHtmlText(info.kpp)}` : "";
	const okpoLine = info.okpoCode ? `<br>ОКПО ${escapeHtmlText(info.okpoCode)}` : "";
	return `${innPart}${kppPart}${okpoLine}<br>${nameEsc}`;
}

/** Делегирует в единый SSOT escapeHtml из @dental/shared для безопасной вставки в HTML печати. */
export const escapeHtmlText = escapeHtml;

/**
 * Форматирует дату печатной формы склада в часовом поясе клиники и экранирует результат для HTML.
 * Календарные строки YYYY-MM-DD сохраняются без сдвига часового пояса.
 */
export function formatInventoryPrintDate(
	value: string | null | undefined,
	clinicTimezone?: string | null,
): string {
	const trimmed = typeof value === "string" ? value.trim() : "";
	if (!trimmed) return "";
	if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
		return escapeHtmlText(trimmed);
	}
	if (/^\d{4}-\d{2}-\d{2}T/.test(trimmed)) {
		const parsedMs = Date.parse(trimmed);
		if (Number.isFinite(parsedMs)) {
			const tz = resolveInventoryClinicTimeZone(clinicTimezone);
			return escapeHtmlText(formatInClinicTz(parsedMs, tz, "DD.MM.YYYY"));
		}
	}
	return escapeHtmlText(trimmed);
}

/**
 * Единый SSOT форматирования календарной даты склада в часовом поясе клиники (DD.MM.YYYY).
 */
export function formatClinicDateRu(
	isoOrDate: string | null | undefined,
	clinicTimezone?: string | null,
): string {
	if (!isoOrDate || isoOrDate.trim().length === 0) {
		return "—";
	}
	const ymd = getInventoryClinicTodayYmd(clinicTimezone, isoOrDate);
	const parts = ymd.split("-");
	if (parts.length !== 3) {
		return "—";
	}
	const [year, month, day] = parts;
	if (!year || !month || !day) {
		return "—";
	}
	return `${day}.${month}.${year}`;
}
