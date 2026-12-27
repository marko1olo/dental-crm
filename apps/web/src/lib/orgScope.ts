import { logStorageFallback, safeLocalStorageGetItem } from "./safeLocalStorage.js";

export const UNSCOPED_OFFLINE_ORG_SCOPE = "unscoped_pending";
export const SCHEDULE_QUICK_BOOKING_DRAFT_BASE_KEY = "dente_schedule_quick_booking_draft";

const DENTE_CACHED_CLINIC_PROFILE_KEY = "dente_cached_clinic_profile";
const DENTE_CACHED_ACTIVE_STAFF_USER_KEY = "dente_cached_active_staff_user";

function extractOrgIdFromStoredJson(raw: string | null): string | null {
	if (!raw) return null;
	const orgMatch = /"organizationId"\s*:\s*"([^"\\]{1,128})"/.exec(raw);
	if (orgMatch?.[1]?.trim()) {
		return orgMatch[1].trim();
	}
	return null;
}

/**
 * Resolves the active clinic organization scope without pulling heavy offline/shared barrels.
 */
export function resolveActiveOfflineOrgScope(explicitOrgId?: string | null): string {
	const explicit = typeof explicitOrgId === "string" ? explicitOrgId.trim() : "";
	if (explicit) return explicit;

	const storage =
		typeof window !== "undefined" && window.localStorage
			? window.localStorage
			: typeof localStorage !== "undefined"
				? localStorage
				: null;

	const readKey = (key: string): string | null => {
		const cached = safeLocalStorageGetItem(key);
		if (cached !== null) return cached;
		if (!storage) return null;
		try {
			return storage.getItem(key);
		} catch (err: unknown) {
			logStorageFallback("resolveActiveOfflineOrgScope", err);
			return null;
		}
	};

	for (const key of [
		"dente_organization_id",
		"dente_active_organization_id",
		"dental-crm:organization-id",
	]) {
		const val = readKey(key)?.trim();
		if (val) return val;
	}

	for (const key of [
		DENTE_CACHED_ACTIVE_STAFF_USER_KEY,
		"dental-crm:active-user:v1",
		DENTE_CACHED_CLINIC_PROFILE_KEY,
	]) {
		const orgId = extractOrgIdFromStoredJson(readKey(key));
		if (orgId) return orgId;
	}

	return UNSCOPED_OFFLINE_ORG_SCOPE;
}

export function buildOrgScopedStorageKey(baseKey: string, explicitOrgId?: string | null): string {
	return `${baseKey}:${resolveActiveOfflineOrgScope(explicitOrgId)}`;
}

export function buildScheduleQuickBookingDraftStorageKey(explicitOrgId?: string | null): string {
	return buildOrgScopedStorageKey(SCHEDULE_QUICK_BOOKING_DRAFT_BASE_KEY, explicitOrgId);
}
