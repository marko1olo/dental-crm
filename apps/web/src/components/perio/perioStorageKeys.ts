/**
 * SSOT org+patient-scoped localStorage key builder for periodontal snapshot cache (ROT-041).
 */

import { resolveActiveOfflineOrgScope } from "../../services/offline/storage/constants.js";

export function resolvePerioCacheStorageKey(
	patientId: string,
	organizationId?: string | null,
): string {
	const cleanPatientId = patientId.trim();
	return `dente_perio_cache_${resolveActiveOfflineOrgScope(organizationId)}:${cleanPatientId}`;
}

export function resolvePerioDraftV2StorageKey(
	patientId: string,
	organizationId?: string | null,
): string {
	const cleanPatientId = patientId.trim();
	return `dente_perio_draft_v2_${resolveActiveOfflineOrgScope(organizationId)}:${cleanPatientId}`;
}

export function resolvePerioDraftV1StorageKey(
	patientId: string,
	organizationId?: string | null,
): string {
	const cleanPatientId = patientId.trim();
	return `dente_perio_draft_${resolveActiveOfflineOrgScope(organizationId)}:${cleanPatientId}`;
}
