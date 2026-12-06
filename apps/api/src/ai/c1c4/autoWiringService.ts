import type { AutoWiringRule } from "@dental/shared";
import { and, eq } from "drizzle-orm";
import { type TenantDb, withTenantReadCtx } from "../../db/rls.js";
import { clinicHardwareDevices, organizations } from "../../db/schema.js";
import { resolveEffectiveSettings } from "../../services/settings/clinicSettingsEngine.js";

export interface ActiveTenantCapabilities {
	organizationId: string;
	clinicMode: "solo" | "team" | "enterprise";
	userRole: string;
	activeSettingValues: Record<string, unknown>;
	hardwareKinds: Set<string>;
	featureFlags: Set<string>;
}

function normalizeClinicMode(raw: string | null | undefined): "solo" | "team" | "enterprise" {
	const v = (raw ?? "solo_doctor").trim().toLowerCase();
	if (v === "team" || v === "group" || v === "small_clinic") {
		return "team";
	}
	if (v === "enterprise" || v === "network" || v === "network_clinic") {
		return "enterprise";
	}
	return "solo";
}

export async function resolveActiveCapabilitiesForTenant(input: {
	organizationId: string;
	userRole?: string | undefined;
	branchId?: string | null | undefined;
	tx?: TenantDb | undefined;
}): Promise<ActiveTenantCapabilities> {
	const run = async (tx: TenantDb): Promise<ActiveTenantCapabilities> => {
		const [orgRow] = await tx
			.select({
				clinicMode: organizations.clinicMode,
			})
			.from(organizations)
			.where(eq(organizations.id, input.organizationId))
			.limit(1);

		const effective = await resolveEffectiveSettings(input.organizationId, {
			branchId: input.branchId ?? undefined,
			tx,
		});

		const hardwareRows = await tx
			.select({
				category: clinicHardwareDevices.category,
				presetId: clinicHardwareDevices.presetId,
				protocol: clinicHardwareDevices.protocol,
			})
			.from(clinicHardwareDevices)
			.where(
				and(
					eq(clinicHardwareDevices.organizationId, input.organizationId),
					eq(clinicHardwareDevices.isActive, true),
				),
			);

		const activeSettingValues: Record<string, unknown> = {};
		const featureFlags = new Set<string>();
		for (const [key, entry] of Object.entries(effective)) {
			activeSettingValues[key] = entry.value;
			if (entry.value === true) {
				featureFlags.add(key);
			}
		}

		const hardwareKinds = new Set<string>();
		for (const hw of hardwareRows) {
			if (hw.category) hardwareKinds.add(hw.category.toLowerCase());
			if (hw.presetId) hardwareKinds.add(hw.presetId.toLowerCase());
			if (hw.protocol) hardwareKinds.add(hw.protocol.toLowerCase());
		}

		return {
			organizationId: input.organizationId,
			clinicMode: normalizeClinicMode(orgRow?.clinicMode),
			userRole: (input.userRole ?? "doctor").trim().toLowerCase(),
			activeSettingValues,
			hardwareKinds,
			featureFlags,
		};
	};

	return input.tx ? run(input.tx) : withTenantReadCtx(input.organizationId, run);
}

export function doesAutoWiringRuleMatch(
	rule: AutoWiringRule | null | undefined,
	caps: ActiveTenantCapabilities,
): boolean {
	if (!rule) {
		return true;
	}
	if (rule.requiredClinicModes && rule.requiredClinicModes.length > 0) {
		if (!rule.requiredClinicModes.includes(caps.clinicMode)) {
			return false;
		}
	}
	if (rule.requiredRoles && rule.requiredRoles.length > 0) {
		const lowerRoles = rule.requiredRoles.map((r) => r.trim().toLowerCase());
		if (!lowerRoles.includes(caps.userRole)) {
			return false;
		}
	}
	if (rule.requiredSettingKeys && rule.requiredSettingKeys.length > 0) {
		for (const key of rule.requiredSettingKeys) {
			const val = caps.activeSettingValues[key];
			if (val !== true && val !== "enabled" && val !== "on") {
				return false;
			}
		}
	}
	if (rule.requiredFeatureFlags && rule.requiredFeatureFlags.length > 0) {
		for (const flag of rule.requiredFeatureFlags) {
			if (!caps.featureFlags.has(flag)) {
				return false;
			}
		}
	}
	if (rule.requiredHardwareKinds && rule.requiredHardwareKinds.length > 0) {
		let matchedAny = false;
		for (const kind of rule.requiredHardwareKinds) {
			if (caps.hardwareKinds.has(kind.toLowerCase())) {
				matchedAny = true;
				break;
			}
		}
		if (!matchedAny) {
			return false;
		}
	}
	return true;
}
