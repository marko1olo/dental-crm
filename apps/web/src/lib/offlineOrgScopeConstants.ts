/**
 * Pure DOM-free organization scope constants and normalization helper.
 * Safe to import from Web Workers without pulling safeLocalStorage, IndexedDB, or DOM modules.
 */

export const UNSCOPED_OFFLINE_ORG_SCOPE = "unscoped_pending";

export const ORG_IDENTITY_STORAGE_KEYS: ReadonlySet<string> = new Set([
	"dente_organization_id",
	"dente_active_organization_id",
	"dental-crm:organization-id",
]);

export function normalizeOfflineOrgScope(explicitOrgId?: string | null): string {
	const trimmed = typeof explicitOrgId === "string" ? explicitOrgId.trim() : "";
	return trimmed || UNSCOPED_OFFLINE_ORG_SCOPE;
}
