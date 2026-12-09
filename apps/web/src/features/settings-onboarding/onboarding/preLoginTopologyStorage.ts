import {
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
import { clientLogger } from "../../../services/logging/clientLogger";

export const PRELOGIN_TOPOLOGY_STORAGE_KEY = "dente_prelogin_topology_v1";
export const WORKSTATION_ROLE_STORAGE_KEY = "dente_workstation_role";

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

export function clearSavedTopologyProfile(): void {
	safeLocalStorageRemoveItem(PRELOGIN_TOPOLOGY_STORAGE_KEY);
}

export function getTopologyModeLabel(mode: ClinicTopologyMode): string {
	const descriptor = CLINIC_TOPOLOGY_MODE_CATALOG.find((item) => item.mode === mode);
	return descriptor?.title ?? "Один компьютер (Соло)";
}

export async function saveTopologyProfile(
	input: {
		readonly mode: ClinicTopologyMode;
		readonly serverOrigin?: string | null | undefined;
		readonly clinicHexId?: string | null | undefined;
		readonly standbyEnabled?: boolean | undefined;
	},
): Promise<PreLoginTopologyProfile> {
	const descriptor = CLINIC_TOPOLOGY_MODE_CATALOG.find((item) => item.mode === input.mode);
	const profile: PreLoginTopologyProfile = {
		mode: input.mode,
		serverOrigin:
			input.serverOrigin !== undefined ? input.serverOrigin : descriptor?.defaultOrigin ?? null,
		clinicHexId: input.clinicHexId ?? null,
		standbyEnabled: Boolean(input.standbyEnabled),
		updatedAt: new Date().toISOString(),
	};

	safeLocalStorageSetItem(PRELOGIN_TOPOLOGY_STORAGE_KEY, JSON.stringify(profile), true);
	if (descriptor) {
		safeLocalStorageSetItem(WORKSTATION_ROLE_STORAGE_KEY, descriptor.workstationRole, true);
	}
	if (profile.serverOrigin && (input.mode === "lan_server" || input.mode === "lan_client")) {
		safeLocalStorageSetItem("dente_lan_server_url", profile.serverOrigin, true);
	}

	// Persist nodeRole to Electron desktop workstation.json when running inside desktop shell
	if (typeof window !== "undefined") {
		const bridge = window.denteDesktopNative;
		if (bridge && typeof bridge.saveWorkstationLocalConfig === "function" && descriptor) {
			try {
				const desktopRole =
					descriptor.workstationRole === "server_host" ||
					descriptor.workstationRole === "solo_local"
						? "server_host"
						: "client_workstation";
				await bridge.saveWorkstationLocalConfig({
					nodeRole: desktopRole,
				});
			} catch (err: unknown) {
				clientLogger.warn("[preLoginTopologyStorage] Desktop bridge config sync failed", err);
			}
		}
	}

	return profile;
}
