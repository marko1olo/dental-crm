import {
	buildCanonicalLanHttpsOrigin,
	CLINIC_TOPOLOGY_MODE_CATALOG,
	preLoginTopologyProfileSchema,
	type ClinicTopologyMode,
	type PreLoginTopologyProfile,
} from "@dental/shared";
import {
	safeLocalStorageGetItem,
	safeLocalStorageRemoveItem,
	safeLocalStorageSetItem,
} from "../../../lib/safeLocalStorage";
import type { DesktopWorkstationIdentity, WorkstationNodeRole } from "../../../native/desktop/types";
import {
	saveDesktopWorkstationLocalConfig,
} from "../../../native/workstation/workstationStandbyAndLeaseClient";
import { clientLogger } from "../../../services/logging/clientLogger";

export const PRELOGIN_TOPOLOGY_STORAGE_KEY = "dente_prelogin_topology_v1";
export const WORKSTATION_ROLE_STORAGE_KEY = "dente_workstation_role";
export const BRANCH_CACHE_PREF_STORAGE_KEY = "dente_branch_cache_enabled_v1";

export function readSavedTopologyProfile(): PreLoginTopologyProfile | null {
	const raw = safeLocalStorageGetItem(PRELOGIN_TOPOLOGY_STORAGE_KEY);
	if (!raw) return null;
	try {
		const parsedJson: unknown = JSON.parse(raw);
		const validated = preLoginTopologyProfileSchema.safeParse(parsedJson);
		return validated.success ? validated.data : null;
	} catch (err: unknown) {
		clientLogger.warn("[preLoginTopologyStorage] Failed to parse saved topology profile", err);
		return null;
	}
}

export function readSavedBranchCachePreference(): boolean {
	const raw = safeLocalStorageGetItem(BRANCH_CACHE_PREF_STORAGE_KEY);
	if (raw === "false") return false;
	return true;
}

export function readSavedDesktopTopologyRole(): WorkstationNodeRole | null {
	const raw = safeLocalStorageGetItem(WORKSTATION_ROLE_STORAGE_KEY);
	switch (raw) {
		case "solo_local":
		case "server_host":
		case "client_workstation":
		case "warm_standby":
		case "cloud_saas":
		case "branch_cache":
			return raw;
		default:
			return null;
	}
}

export function clearSavedTopologyProfile(): void {
	safeLocalStorageRemoveItem(PRELOGIN_TOPOLOGY_STORAGE_KEY);
	safeLocalStorageRemoveItem(WORKSTATION_ROLE_STORAGE_KEY);
	safeLocalStorageRemoveItem(BRANCH_CACHE_PREF_STORAGE_KEY);
}

export function getTopologyModeLabel(mode: ClinicTopologyMode): string {
	const descriptor = CLINIC_TOPOLOGY_MODE_CATALOG.find((item) => item.mode === mode);
	return descriptor?.title ?? "Один компьютер (Соло)";
}

export function resolveDesktopRoleForTopologySelection(input: {
	readonly mode: ClinicTopologyMode;
	readonly standbyEnabled?: boolean | undefined;
	readonly branchCacheEnabled?: boolean | undefined;
}): WorkstationNodeRole {
	if (input.mode === "solo_local") return "solo_local";
	if (input.mode === "lan_server") return "server_host";
	if (input.mode === "lan_client") {
		return input.standbyEnabled ? "warm_standby" : "client_workstation";
	}
	return input.branchCacheEnabled === false ? "cloud_saas" : "branch_cache";
}

export function syncTopologyProfileFromDesktopIdentity(
	identity: DesktopWorkstationIdentity,
): PreLoginTopologyProfile | null {
	if (identity.needsTopologySetup === true || !identity.nodeRole) {
		return null;
	}

	let mode: ClinicTopologyMode = "solo_local";
	let standbyEnabled = false;
	let branchCacheEnabled = true;

	switch (identity.nodeRole) {
		case "solo_local":
			mode = "solo_local";
			break;
		case "server_host":
			mode = "lan_server";
			break;
		case "warm_standby":
			mode = "lan_client";
			standbyEnabled = true;
			break;
		case "client_workstation":
		case "kiosk":
		case "lounge_display":
		case "second_monitor":
			mode = "lan_client";
			break;
		case "cloud_saas":
			mode = "cloud_hybrid";
			branchCacheEnabled = false;
			break;
		case "branch_cache":
			mode = "cloud_hybrid";
			branchCacheEnabled = true;
			break;
	}

	const descriptor = CLINIC_TOPOLOGY_MODE_CATALOG.find((item) => item.mode === mode);
	const profile: PreLoginTopologyProfile = {
		mode,
		serverOrigin:
			identity.clinicServerUrl ??
			(mode === "lan_server" || mode === "lan_client"
				? buildCanonicalLanHttpsOrigin({ preferLocalMdns: true })
				: descriptor?.defaultOrigin ?? null),
		clinicHexId: identity.clinicHexId ?? null,
		standbyEnabled,
		updatedAt: identity.updatedAt ?? new Date().toISOString(),
	};

	safeLocalStorageSetItem(PRELOGIN_TOPOLOGY_STORAGE_KEY, JSON.stringify(profile), true);
	safeLocalStorageSetItem(WORKSTATION_ROLE_STORAGE_KEY, identity.nodeRole, true);
	safeLocalStorageSetItem(BRANCH_CACHE_PREF_STORAGE_KEY, branchCacheEnabled ? "true" : "false", true);
	if (profile.serverOrigin && (mode === "lan_server" || mode === "lan_client")) {
		safeLocalStorageSetItem("dente_lan_server_url", profile.serverOrigin, true);
	}

	return profile;
}

export async function saveTopologyProfile(
	input: {
		readonly mode: ClinicTopologyMode;
		readonly serverOrigin?: string | null | undefined;
		readonly clinicHexId?: string | null | undefined;
		readonly standbyEnabled?: boolean | undefined;
		readonly branchCacheEnabled?: boolean | undefined;
	},
): Promise<PreLoginTopologyProfile> {
	const descriptor = CLINIC_TOPOLOGY_MODE_CATALOG.find((item) => item.mode === input.mode);
	const desktopRole = resolveDesktopRoleForTopologySelection({
		mode: input.mode,
		standbyEnabled: input.standbyEnabled,
		branchCacheEnabled: input.branchCacheEnabled,
	});

	const profile: PreLoginTopologyProfile = {
		mode: input.mode,
		serverOrigin:
			input.serverOrigin !== undefined ? input.serverOrigin : descriptor?.defaultOrigin ?? null,
		clinicHexId: input.clinicHexId ?? null,
		standbyEnabled: Boolean(input.standbyEnabled),
		updatedAt: new Date().toISOString(),
	};

	safeLocalStorageSetItem(PRELOGIN_TOPOLOGY_STORAGE_KEY, JSON.stringify(profile), true);
	safeLocalStorageSetItem(WORKSTATION_ROLE_STORAGE_KEY, desktopRole, true);
	safeLocalStorageSetItem(
		BRANCH_CACHE_PREF_STORAGE_KEY,
		input.branchCacheEnabled === false ? "false" : "true",
		true,
	);
	if (profile.serverOrigin && (input.mode === "lan_server" || input.mode === "lan_client")) {
		safeLocalStorageSetItem("dente_lan_server_url", profile.serverOrigin, true);
		safeLocalStorageSetItem("dente_active_api_base_url", `${profile.serverOrigin}/api`, true);
	} else if (profile.serverOrigin && input.mode === "cloud_hybrid") {
		safeLocalStorageRemoveItem("dente_lan_server_url");
		safeLocalStorageSetItem("dente_active_api_base_url", `${profile.serverOrigin}/api`, true);
	} else if (input.mode === "solo_local") {
		safeLocalStorageRemoveItem("dente_lan_server_url");
		safeLocalStorageRemoveItem("dente_active_api_base_url");
	}

	// Persist exact nodeRole & topologyConfigured to Electron desktop workstation.json when running inside desktop shell
	await saveDesktopWorkstationLocalConfig({
		nodeRole: desktopRole,
		topologyConfigured: true,
		clinicServerUrl: profile.serverOrigin ?? null,
		clinicHexId: profile.clinicHexId ?? null,
	});

	return profile;
}
