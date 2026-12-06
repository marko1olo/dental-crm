import {
	DLP_DEFAULT_FOREIGN_CARDS_HOURLY_LIMIT,
	DLP_DEFAULT_KEYSET_PAGES_PER_MINUTE_LIMIT,
	type DlpClinicPolicy,
	type DlpClinicPolicyUpdate,
	type DlpEffectivePolicy,
	type DlpPolicyResponse,
	type DlpSoloBypassReason,
} from "@dental/shared";
import { and, count, eq } from "drizzle-orm";
import type { TenantDb } from "../../db/client.js";
import { dlpClinicPolicies, organizations, users } from "../../db/schema.js";
import { BoundedTtlMap } from "../../lib/boundedTtlMap.js";

const POLICY_CACHE_TTL_MS = 30_000;

interface CachedDlpContext {
	policy: DlpClinicPolicy;
	policyConfigured: boolean;
	clinicMode: string;
	activeStaffCount: number;
}

const effectivePolicyCache = new BoundedTtlMap<string, CachedDlpContext>({
	maxEntries: 5_000,
	ttlMs: POLICY_CACHE_TTL_MS,
});

export function invalidateDlpPolicyCache(organizationId: string): void {
	effectivePolicyCache.delete(organizationId);
}

export function clearDlpPolicyCacheForTests(): void {
	effectivePolicyCache.clear();
}

export function buildDefaultDlpPolicy(organizationId: string): DlpClinicPolicy {
	return {
		organizationId,
		enabled: true,
		autoBypassSoloDoctor: true,
		maskPhonesInLists: true,
		maskExemptRoles: ["owner"],
		foreignCardsHourlyLimit: DLP_DEFAULT_FOREIGN_CARDS_HOURLY_LIMIT,
		keysetPagesPerMinuteLimit: DLP_DEFAULT_KEYSET_PAGES_PER_MINUTE_LIMIT,
		requireOwnerStepupForExport: true,
		watermarkPdfExports: true,
		notifyOwnerTelegram: true,
		updatedByUserId: null,
		updatedAt: new Date(0).toISOString(),
	};
}

export function computeEffectivePolicyState(params: {
	policy: DlpClinicPolicy;
	policyConfigured: boolean;
	clinicMode: string;
	activeStaffCount: number;
}): DlpEffectivePolicy {
	const { policy, policyConfigured, clinicMode, activeStaffCount } = params;
	let soloBypassReason: DlpSoloBypassReason = null;
	if (policy.autoBypassSoloDoctor) {
		if (clinicMode === "solo_doctor") {
			soloBypassReason = "clinic_mode_solo";
		} else if (activeStaffCount <= 1) {
			soloBypassReason = "single_staff_member";
		}
	}
	const bypassSoloMode = soloBypassReason !== null;
	const shieldActive = policyConfigured && policy.enabled && !bypassSoloMode;
	return {
		policyConfigured,
		shieldActive,
		bypassSoloMode,
		soloBypassReason,
		clinicMode,
		activeStaffCount,
	};
}

export function isRoleExemptFromDlpMasking(
	role: string | null | undefined,
	policy: DlpClinicPolicy,
): boolean {
	if (!role) return false;
	const normalized = role.trim().toLowerCase();
	if (!normalized) return false;
	return policy.maskExemptRoles.some((entry) => entry.trim().toLowerCase() === normalized);
}

export async function getEffectiveDlpPolicy(
	organizationId: string,
	tx: TenantDb,
	options?: { bypassCache?: boolean | undefined },
): Promise<DlpPolicyResponse> {
	if (!options?.bypassCache) {
		const cached = effectivePolicyCache.get(organizationId);
		if (cached) {
			return {
				policy: cached.policy,
				effective: computeEffectivePolicyState(cached),
			};
		}
	}

	const policyRows = await tx
		.select({
			organizationId: dlpClinicPolicies.organizationId,
			enabled: dlpClinicPolicies.enabled,
			autoBypassSoloDoctor: dlpClinicPolicies.autoBypassSoloDoctor,
			maskPhonesInLists: dlpClinicPolicies.maskPhonesInLists,
			maskExemptRoles: dlpClinicPolicies.maskExemptRoles,
			foreignCardsHourlyLimit: dlpClinicPolicies.foreignCardsHourlyLimit,
			keysetPagesPerMinuteLimit: dlpClinicPolicies.keysetPagesPerMinuteLimit,
			requireOwnerStepupForExport: dlpClinicPolicies.requireOwnerStepupForExport,
			watermarkPdfExports: dlpClinicPolicies.watermarkPdfExports,
			notifyOwnerTelegram: dlpClinicPolicies.notifyOwnerTelegram,
			updatedByUserId: dlpClinicPolicies.updatedByUserId,
			updatedAt: dlpClinicPolicies.updatedAt,
		})
		.from(dlpClinicPolicies)
		.where(eq(dlpClinicPolicies.organizationId, organizationId))
		.limit(1);

	const orgRows = await tx
		.select({ clinicMode: organizations.clinicMode })
		.from(organizations)
		.where(eq(organizations.id, organizationId))
		.limit(1);

	const staffCountRows = await tx
		.select({ total: count() })
		.from(users)
		.where(and(eq(users.organizationId, organizationId), eq(users.isActive, true)));

	const row = policyRows[0];
	const orgRow = orgRows[0];
	const activeStaffCount = Number(staffCountRows[0]?.total ?? 0);
	const clinicMode = orgRow?.clinicMode ?? "small_clinic";

	const policy: DlpClinicPolicy = row
		? {
				organizationId: row.organizationId,
				enabled: row.enabled,
				autoBypassSoloDoctor: row.autoBypassSoloDoctor,
				maskPhonesInLists: row.maskPhonesInLists,
				maskExemptRoles: row.maskExemptRoles,
				foreignCardsHourlyLimit: row.foreignCardsHourlyLimit,
				keysetPagesPerMinuteLimit: row.keysetPagesPerMinuteLimit,
				requireOwnerStepupForExport: row.requireOwnerStepupForExport,
				watermarkPdfExports: row.watermarkPdfExports,
				notifyOwnerTelegram: row.notifyOwnerTelegram,
				updatedByUserId: row.updatedByUserId ?? null,
				updatedAt: row.updatedAt.toISOString(),
			}
		: buildDefaultDlpPolicy(organizationId);

	const context: CachedDlpContext = {
		policy,
		policyConfigured: Boolean(row),
		clinicMode,
		activeStaffCount,
	};
	effectivePolicyCache.set(organizationId, context);

	return {
		policy,
		effective: computeEffectivePolicyState(context),
	};
}

export async function upsertDlpClinicPolicy(params: {
	organizationId: string;
	actorUserId: string | null;
	patch: DlpClinicPolicyUpdate;
	tx: TenantDb;
}): Promise<DlpPolicyResponse> {
	const { organizationId, actorUserId, patch, tx } = params;
	const defaults = buildDefaultDlpPolicy(organizationId);

	const sanitizedExemptRoles =
		patch.maskExemptRoles !== undefined
			? Array.from(
					new Set(
						patch.maskExemptRoles
							.map((role) => role.trim().toLowerCase())
							.filter((role) => role.length > 0),
					),
				)
			: undefined;

	await tx
		.insert(dlpClinicPolicies)
		.values({
			organizationId,
			enabled: patch.enabled ?? defaults.enabled,
			autoBypassSoloDoctor: patch.autoBypassSoloDoctor ?? defaults.autoBypassSoloDoctor,
			maskPhonesInLists: patch.maskPhonesInLists ?? defaults.maskPhonesInLists,
			maskExemptRoles: sanitizedExemptRoles ?? defaults.maskExemptRoles,
			foreignCardsHourlyLimit:
				patch.foreignCardsHourlyLimit ?? defaults.foreignCardsHourlyLimit,
			keysetPagesPerMinuteLimit:
				patch.keysetPagesPerMinuteLimit ?? defaults.keysetPagesPerMinuteLimit,
			requireOwnerStepupForExport:
				patch.requireOwnerStepupForExport ?? defaults.requireOwnerStepupForExport,
			watermarkPdfExports: patch.watermarkPdfExports ?? defaults.watermarkPdfExports,
			notifyOwnerTelegram: patch.notifyOwnerTelegram ?? defaults.notifyOwnerTelegram,
			updatedByUserId: actorUserId,
			updatedAt: new Date(),
		})
		.onConflictDoUpdate({
			target: dlpClinicPolicies.organizationId,
			set: {
				...(patch.enabled !== undefined ? { enabled: patch.enabled } : {}),
				...(patch.autoBypassSoloDoctor !== undefined
					? { autoBypassSoloDoctor: patch.autoBypassSoloDoctor }
					: {}),
				...(patch.maskPhonesInLists !== undefined
					? { maskPhonesInLists: patch.maskPhonesInLists }
					: {}),
				...(sanitizedExemptRoles !== undefined
					? { maskExemptRoles: sanitizedExemptRoles }
					: {}),
				...(patch.foreignCardsHourlyLimit !== undefined
					? { foreignCardsHourlyLimit: patch.foreignCardsHourlyLimit }
					: {}),
				...(patch.keysetPagesPerMinuteLimit !== undefined
					? { keysetPagesPerMinuteLimit: patch.keysetPagesPerMinuteLimit }
					: {}),
				...(patch.requireOwnerStepupForExport !== undefined
					? { requireOwnerStepupForExport: patch.requireOwnerStepupForExport }
					: {}),
				...(patch.watermarkPdfExports !== undefined
					? { watermarkPdfExports: patch.watermarkPdfExports }
					: {}),
				...(patch.notifyOwnerTelegram !== undefined
					? { notifyOwnerTelegram: patch.notifyOwnerTelegram }
					: {}),
				updatedByUserId: actorUserId,
				updatedAt: new Date(),
			},
		});

	invalidateDlpPolicyCache(organizationId);
	return getEffectiveDlpPolicy(organizationId, tx, { bypassCache: true });
}
