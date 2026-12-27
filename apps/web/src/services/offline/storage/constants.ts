import {
	calibrateClockSkew,
	getAdjustedNowIso,
	getAdjustedNowMs,
	getGlobalClockSkew,
	resetGlobalClockSkew,
	setGlobalClockSkew,
} from "@dental/shared/sync/crdt";
import { generateUuidV7, isUuidV7 } from "@dental/shared/sync/hashing";
import { safeLocalStorageGetItem } from "../../../lib/safeLocalStorage.js";

export {
	calibrateClockSkew,
	generateUuidV7,
	getAdjustedNowIso,
	getAdjustedNowMs,
	getGlobalClockSkew,
	isUuidV7,
	resetGlobalClockSkew,
	setGlobalClockSkew,
};

export const OFFLINE_DB_NAME = "dente_clinic_outbox_v1";
export const LEGACY_OFFLINE_DB_NAME = "dente-crm-offline-outbox";
export const LEGACY_PATIENT_OFFLINE_DB_NAME = "dente-patient-pwa-storage";
export const LEGACY_CATALOG_DB_NAME = "dente-catalog-persistent-cache-v1";
export const LEGACY_OPG_MODELS_DB_NAME = "dente_ai_models_db";
export const LEGACY_DICTATION_SPOOL_DB_NAME = "dente_offline_dictation_spool_v1";
export const LEGACY_QUERY_CACHE_DB_NAME = "dente_clinic_query_cache_v1";
export const LEGACY_L2_DB_NAME = "dente_clinical_offline_v1";
export const OFFLINE_DB_VERSION = 6;
export const STAFF_AUDIT_STORE_NAME = "staff_events";
export const MUTATIONS_STORE_NAME = "mutations";
export const DRAFTS_STORE_NAME = "drafts";
export const CLINICAL_CACHE_STORE_NAME = "clinical_cache";
export const SCHEDULES_CACHE_STORE_NAME = "schedules_cache";
export const PATIENTS_CACHE_STORE_NAME = "patients_cache";
export const ODONTOGRAM_CACHE_STORE_NAME = "odontogram_cache";
export const PRICELIST_CACHE_STORE_NAME = "pricelist_804n_cache";
export const ICD10_CACHE_STORE_NAME = "icd10_cache";
export const PENDING_VISIT_SAVES_STORE_NAME = "pendingVisitSaves";
export const DICOM_WORKBENCH_DRAFTS_STORE_NAME = "dicomWorkbenchDrafts";
export const MPR_WORKBENCH_DRAFTS_STORE_NAME = "mprWorkbenchDrafts";
export const PENDING_SPEECH_CHUNKS_STORE_NAME = "pendingSpeechChunks";
export const VOICE_TRANSCRIPTIONS_STORE_NAME = "pending_transcriptions";
export const DICOM_PENDING_STUDIES_STORE_NAME = "pending_studies";
export const DICOM_LOCAL_STUDIES_STORE_NAME = "local_studies";
export const DICOM_LOCAL_SLICES_STORE_NAME = "local_slices";
export const MEDIA_ITEMS_STORE_NAME = "media_items";
export const MEDIA_BLOBS_STORE_NAME = "media_blobs";
export const PATIENT_UPCOMING_VISIT_STORE_NAME = "upcoming_visit";
export const PATIENT_BOOKINGS_QUEUE_STORE_NAME = "bookings_queue";
export const CATALOG_CACHE_STORE_NAME = "catalogs";
export const DICTATION_SPOOL_STORE_NAME = "spool_chunks";
export const QUERY_CACHE_ENTRIES_STORE_NAME = "react_query_entries";
export const L2_MUTATIONS_STORE_NAME = "offline_mutations";
export const L2_PATIENTS_STORE_NAME = "patient_snapshots";
export const L2_SCHEDULE_STORE_NAME = "schedule_cache";

export const LOCAL_STORAGE_MUTATIONS_KEY = "dente_offline_mutations_v1";
export const LOCAL_STORAGE_DRAFTS_PREFIX = "dente_offline_draft_v1:";

export const VISIT_DRAFT_KEY_PREFIX = "dente_diary_draft_";
export const FORM_043_DRAFT_KEY_PREFIX = "dente_form043_draft_";
export const ODONTOGRAM_DRAFT_KEY_PREFIX = "dente_odontogram_draft_";
export const PRESCRIPTION_DRAFT_KEY_PREFIX = "dente_prescription_draft_";
export const CASH_RECEIPT_DRAFT_KEY_PREFIX = "dente_receipt_draft_";
export const APPOINTMENT_DRAFT_KEY_PREFIX = "dente_appointment_draft_";

export const DEFAULT_CLINICAL_AUTOSAVE_DEBOUNCE_MS = 3000;

export const LOCAL_STORAGE_CLINICAL_CACHE_PREFIX = "dente_clinical_cache_v1:";
export const LOCAL_STORAGE_SCHEDULES_PREFIX = "dente_schedule_cache_v1:";
export const LOCAL_STORAGE_PATIENTS_PREFIX = "dente_patient_cache_v1:";
export const LOCAL_STORAGE_ODONTOGRAM_PREFIX = "dente_odontogram_cache_v1:";
export const LOCAL_STORAGE_PRICELIST_PREFIX = "dente_pricelist_cache_v1:";
export const LOCAL_STORAGE_ICD10_PREFIX = "dente_icd10_cache_v1:";
export const DEFAULT_ICD10_DICTIONARY_ID = "icd10_dental_catalog";

/**
 * Strict allowlist of non-PII reference catalogs allowed to survive logout / org-switch
 * wipes inside `clinical_cache` and `dente_clinical_cache_v1:*` (152-ФЗ).
 * Everything else (all 10+ sync PHI prefixes, `vault_snap_*`, `conflict_audit_trail:*`,
 * and any future unknown entity kind) is purged by default.
 */
export const NON_PII_CLINICAL_CACHE_KEY_PREFIXES: readonly string[] = [
	"pricelist:",
	"pricelist_",
	"service_catalog:",
	"service_catalog_",
	"icd10:",
	"icd10_",
];

export function isNonPiiClinicalCacheKey(cacheKey: string): boolean {
	if (!cacheKey) return false;
	return (
		cacheKey === "pricelist" ||
		cacheKey === "service_catalog" ||
		cacheKey === "icd10" ||
		NON_PII_CLINICAL_CACHE_KEY_PREFIXES.some((prefix) => cacheKey.startsWith(prefix))
	);
}

export const DENTE_CACHED_DASHBOARD_KEY = "dente_cached_dashboard_v1";
export const DENTE_CACHED_CLINIC_PROFILE_KEY = "dente_cached_clinic_profile";
export const DENTE_CACHED_STAFF_LIST_KEY = "dente_cached_staff_list";
export const DENTE_CACHED_ACTIVE_STAFF_USER_KEY = "dente_cached_active_staff_user";
export const DENTE_OFFLINE_AUTONOMY_MODE_KEY = "dente_offline_autonomy_mode";
export const UNSCOPED_OFFLINE_ORG_SCOPE = "unscoped_pending";

function extractOrgIdFromStoredJson(raw: string | null): string | null {
	if (!raw) return null;
	const orgMatch = /"organizationId"\s*:\s*"([^"\\]{1,128})"/.exec(raw);
	if (orgMatch?.[1]?.trim()) {
		return orgMatch[1].trim();
	}
	return null;
}

/**
 * Resolves the active clinic organization scope for offline outbox/cache entries.
 * Never falls back to a shared "default_org" / "default" cross-tenant bucket.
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
		return storage ? storage.getItem(key) : null;
	};

	const directKeys = [
		"dente_organization_id",
		"dente_active_organization_id",
		"dental-crm:organization-id",
	];
	for (const key of directKeys) {
		const val = readKey(key)?.trim();
		if (val) return val;
	}

	const jsonKeys = [
		DENTE_CACHED_ACTIVE_STAFF_USER_KEY,
		"dental-crm:active-user:v1",
		DENTE_CACHED_CLINIC_PROFILE_KEY,
	];
	for (const key of jsonKeys) {
		const orgId = extractOrgIdFromStoredJson(readKey(key));
		if (orgId) return orgId;
	}

	return UNSCOPED_OFFLINE_ORG_SCOPE;
}
