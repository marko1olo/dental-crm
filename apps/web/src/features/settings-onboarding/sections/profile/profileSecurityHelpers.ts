import { isPlainRecord } from "../../../../lib/apiResponseHandler.js";
import type { AuthStatusResult } from "../../../../services/authApi.js";
import {
	isSoloClinicContext,
	normalizeStaffRoleForShell,
	type SettingsVisibilityContext,
} from "../../shell/types.js";

export interface StaffSecurityOption {
	readonly id: string;
	readonly fullName: string;
	readonly role?: string | undefined;
}

const CLINIC_SECURITY_ADMIN_ROLES: ReadonlySet<string> = new Set([
	"owner",
	"admin",
	"administrator",
]);

const UUID_LIKE_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Matches backend `ADMIN_ROLES` in `apps/api/src/security/identityModules/identityTypes.ts`
 * (`owner`, `admin`, `administrator`) so UI never exposes 403-only controls to non-admin roles.
 */
export function canManageClinicSecurity(role?: string | null): boolean {
	if (!role || !role.trim()) return false;
	const raw = role.trim().toLowerCase();
	if (CLINIC_SECURITY_ADMIN_ROLES.has(raw)) return true;
	const normalized = normalizeStaffRoleForShell(raw);
	return CLINIC_SECURITY_ADMIN_ROLES.has(normalized);
}

/**
 * Mandate 8n: team staff PIN reset & staff session inspection are physically hidden (0px)
 * in `solo_doctor` mode and for non-admin roles (`doctor`, `assistant`, `registrar`, etc.).
 */
export function canInspectTeamSecurity(
	visibility?: SettingsVisibilityContext | null,
	fallbackRole?: string | null,
): boolean {
	if (visibility && isSoloClinicContext(visibility)) {
		return false;
	}
	return canManageClinicSecurity(visibility?.role ?? fallbackRole);
}

export function resolveEffectiveProfileRole(
	visibility?: SettingsVisibilityContext | null,
	settingsProps?: Record<string, unknown>,
): string | null {
	if (visibility?.role && visibility.role.trim().length > 0) {
		return visibility.role.trim();
	}
	const rawUser = settingsProps?.activeStaffUser;
	if (isPlainRecord(rawUser) && typeof rawUser.role === "string" && rawUser.role.trim().length > 0) {
		return rawUser.role.trim();
	}
	return null;
}

export function resolveOrganizationIdFromProps(
	settingsProps?: Record<string, unknown>,
): string | undefined {
	if (!settingsProps) return undefined;
	if (typeof settingsProps.organizationId === "string" && settingsProps.organizationId.trim()) {
		return settingsProps.organizationId.trim();
	}
	const clinic = settingsProps.clinicSettings;
	if (isPlainRecord(clinic) && typeof clinic.organizationId === "string" && clinic.organizationId.trim()) {
		return clinic.organizationId.trim();
	}
	return undefined;
}

export function extractStaffSecurityOptions(
	settingsProps?: Record<string, unknown>,
): StaffSecurityOption[] {
	const result: StaffSecurityOption[] = [];
	const seen = new Set<string>();

	const rawOptions = settingsProps?.staffOptions;
	if (Array.isArray(rawOptions)) {
		for (const item of rawOptions) {
			if (!isPlainRecord(item)) continue;
			const id = typeof item.id === "string" ? item.id.trim() : "";
			const fullName = typeof item.fullName === "string" ? item.fullName.trim() : "";
			if (!id || !fullName || seen.has(id)) continue;
			seen.add(id);
			result.push({
				id,
				fullName,
				...(typeof item.role === "string" && item.role.trim()
					? { role: item.role.trim() }
					: {}),
			});
		}
	}

	const rawActive = settingsProps?.activeStaffUser;
	if (isPlainRecord(rawActive)) {
		const id = typeof rawActive.id === "string" ? rawActive.id.trim() : "";
		const fullName = typeof rawActive.fullName === "string" ? rawActive.fullName.trim() : "";
		if (id && fullName && !seen.has(id)) {
			seen.add(id);
			result.push({
				id,
				fullName,
				...(typeof rawActive.role === "string" && rawActive.role.trim()
					? { role: rawActive.role.trim() }
					: {}),
			});
		}
	}

	return result;
}

export function formatSessionDeviceLabel(
	deviceLabel?: string | null,
	userAgent?: string | null,
): string {
	const cleanedLabel = typeof deviceLabel === "string" ? deviceLabel.trim() : "";
	if (cleanedLabel && !UUID_LIKE_RE.test(cleanedLabel)) {
		return cleanedLabel;
	}

	const ua = typeof userAgent === "string" ? userAgent : "";
	if (!ua.trim()) {
		return "Рабочее место клиники";
	}

	let platform = "Компьютер";
	if (/iPhone/i.test(ua)) platform = "iPhone";
	else if (/iPad/i.test(ua)) platform = "iPad";
	else if (/Android/i.test(ua)) platform = "Android";
	else if (/Windows/i.test(ua)) platform = "Windows";
	else if (/Macintosh|Mac OS/i.test(ua)) platform = "Mac";
	else if (/Linux/i.test(ua)) platform = "Linux";

	let client = "Браузер";
	if (/Electron/i.test(ua)) client = "Приложение клиники";
	else if (/YaBrowser/i.test(ua)) client = "Яндекс Браузер";
	else if (/Edg\//i.test(ua)) client = "Edge";
	else if (/Chrome\//i.test(ua) && !/Chromium/i.test(ua)) client = "Chrome";
	else if (/Firefox\//i.test(ua)) client = "Firefox";
	else if (/Safari\//i.test(ua)) client = "Safari";

	return `${platform} · ${client}`;
}

export function formatSessionActivityTime(
	iso?: string | null,
	clinicTimezone?: string | null,
): string {
	if (!iso) return "Недавно";
	const parsed = new Date(iso);
	if (Number.isNaN(parsed.getTime())) return "Недавно";

	try {
		return new Intl.DateTimeFormat("ru-RU", {
			...(clinicTimezone && clinicTimezone.trim()
				? { timeZone: clinicTimezone.trim() }
				: {}),
			day: "2-digit",
			month: "short",
			hour: "2-digit",
			minute: "2-digit",
		}).format(parsed);
	} catch {
		return new Intl.DateTimeFormat("ru-RU", {
			day: "2-digit",
			month: "short",
			hour: "2-digit",
			minute: "2-digit",
		}).format(parsed);
	}
}

export function resolveAuthStatusBadge(
	status: AuthStatusResult | null,
	loadError: string | null,
): { readonly label: string; readonly tone: "success" | "warning" | "danger" | "neutral" } {
	if (loadError) {
		return { label: "Ошибка проверки", tone: "danger" };
	}
	if (!status) {
		return { label: "Проверка входа", tone: "neutral" };
	}
	if (status.staffUnlocked) {
		return { label: "Сессия активна", tone: "success" };
	}
	if (status.clinicUnlocked) {
		return { label: "Кабинет клиники", tone: "warning" };
	}
	return { label: "Вход не выполнен", tone: "neutral" };
}
