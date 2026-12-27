import { useEffect } from "react";
import { bootstrapResponseSchema, type BootstrapResponse } from "@dental/shared";
import { apiAuthFetch } from "../apiAuthFetch";
import { getExplicitDemoScaleClinicMode, isDemoUrlActive } from "../../appModules/appRoutingHelpers";
import { resolveClinicMode } from "../clinicCapabilities";
import { denteClinicalReadHeaders, isDemoRuntimeContext } from "../denteRequestHeaders";
import {
	clearInMemoryStorageCache,
	readDenteClinicToken,
	readDenteStaffToken,
	safeLocalStorageGetItem,
	safeLocalStorageRemoveItem,
	safeLocalStorageSetItem,
} from "../safeLocalStorage";
import {
	ensureWorkspaceProfileLoaded,
	useWorkspaceProfileStore,
} from "../../hooks/useWorkspaceProfile";
import { useAppStore } from "../../store/appStore";
import {
	clearLegacyUnscopedCopilotStorage,
	reloadCopilotStateForActiveOrg,
} from "../../store/copilotStore";
import { useClinicShellStore } from "../../store/useClinicShellStore";
import { useSettingsStore } from "../../store/settingsStore";
import { purgePatientClinicalCacheFromIdb } from "../../services/offline/storage/idbClinicalCache";
import { logger } from "../../utils/logger";
import { clinicQueryKeys, resolveActiveClinicQueryOrgId } from "./clinicQueryKeys";
import { useClinicQuery } from "./useClinicQuery";

export interface ClinicBootstrapQueryOptions {
	orgId?: string | undefined;
	clinicId?: string | undefined;
	deviceFingerprint?: string | undefined;
	enabled?: boolean | undefined;
	onHydrated?: ((data: BootstrapResponse) => void) | undefined;
	fetchFn?: typeof fetch | undefined;
}

export function hasClinicBootstrapCredentials(): boolean {
	if (typeof window === "undefined") {
		return false;
	}
	const staffToken = readDenteStaffToken();
	if (staffToken && staffToken.trim().length > 0) {
		return true;
	}
	const clinicToken = readDenteClinicToken();
	if (clinicToken && clinicToken.trim().length > 0) {
		return true;
	}
	return isDemoRuntimeContext();
}

const ORG_IDENTITY_STORAGE_KEYS: ReadonlySet<string> = new Set([
	"dente_organization_id",
	"dente_active_organization_id",
	"dental-crm:organization-id",
]);

/**
 * Resets branch-scoped and legacy unscoped client state when active organizationId changes,
 * and reloads org-scoped Copilot history/memory/settings without leaking Clinic A into Clinic B.
 */
export function applyOrganizationSwitchBarrier(nextOrgId: string, prevOrgId?: string | null): boolean {
	const cleanNext = nextOrgId.trim();
	const cleanPrev = (prevOrgId ?? safeLocalStorageGetItem("dente_organization_id") ?? "").trim();
	if (!cleanNext) return false;
	const changed = Boolean(cleanPrev && cleanPrev !== cleanNext);
	if (changed) {
		safeLocalStorageRemoveItem("dente_active_branch_id");
		clearLegacyUnscopedCopilotStorage();
		useClinicShellStore.getState().setActiveBranchId(null);
		useAppStore.getState().setActiveClinicId(null);
		void purgePatientClinicalCacheFromIdb().catch((err: unknown) => {
			logger.warn("[ClinicBootstrap] Failed to purge offline PHI cache on organization switch:", err);
		});
	}
	safeLocalStorageSetItem("dente_organization_id", cleanNext, true);
	if (changed) {
		reloadCopilotStateForActiveOrg(cleanNext);
	}
	return changed;
}

export function attachOrganizationStorageListener(): () => void {
	if (typeof window === "undefined" || typeof window.addEventListener !== "function") {
		return () => {};
	}
	let lastKnownOrgId = safeLocalStorageGetItem("dente_organization_id")?.trim() ?? "";
	const handleStorage = (event: StorageEvent) => {
		if (!event.key || !ORG_IDENTITY_STORAGE_KEYS.has(event.key)) return;
		clearInMemoryStorageCache();
		const nextOrgId = (event.newValue ?? "").trim();
		if (!nextOrgId) {
			lastKnownOrgId = "";
			safeLocalStorageRemoveItem("dente_active_branch_id");
			clearLegacyUnscopedCopilotStorage();
			useClinicShellStore.getState().setActiveBranchId(null);
			useAppStore.getState().setActiveClinicId(null);
			void purgePatientClinicalCacheFromIdb().catch((err: unknown) => {
				logger.warn("[ClinicBootstrap] Failed to purge offline PHI cache on organization clear:", err);
			});
			reloadCopilotStateForActiveOrg();
			return;
		}
		if (nextOrgId === lastKnownOrgId) return;
		const prevOrgId = lastKnownOrgId;
		lastKnownOrgId = nextOrgId;
		applyOrganizationSwitchBarrier(nextOrgId, prevOrgId);
	};
	window.addEventListener("storage", handleStorage);
	return () => {
		window.removeEventListener("storage", handleStorage);
	};
}

export function hydrateStoresFromBootstrap(data: BootstrapResponse): void {
	if (data.organization?.id) {
		applyOrganizationSwitchBarrier(data.organization.id);
	}
	const resolvedMode = resolveClinicMode(
		data.organization?.clinicMode ??
			(data.capabilities?.isSoloDoctor ? "solo_doctor" : null),
	);
	const settingsStore = useSettingsStore.getState();
	const explicitDemoScale = isDemoUrlActive()
		? getExplicitDemoScaleClinicMode()
		: null;
	if (explicitDemoScale !== null) {
		if (settingsStore.clinicMode === null) {
			settingsStore.setClinicMode(explicitDemoScale);
		}
	} else {
		settingsStore.setClinicMode(resolvedMode);
	}
	if (typeof data.onboarding?.completed === "boolean") {
		useWorkspaceProfileStore.getState().applyPartialFlags({
			onboardingCompleted: data.onboarding.completed,
		});
	}
}

export function buildBootstrapEndpoint(clinicId?: string, deviceFingerprint?: string): string {
	const params = new URLSearchParams();
	if (clinicId && clinicId.trim().length > 0) {
		params.set("clinicId", clinicId.trim());
	}
	if (deviceFingerprint && deviceFingerprint.trim().length > 0) {
		params.set("deviceFingerprint", deviceFingerprint.trim());
	}
	const qs = params.toString();
	return qs.length > 0 ? `/api/bootstrap?${qs}` : "/api/bootstrap";
}

export async function fetchClinicBootstrap(options?: {
	clinicId?: string | undefined;
	deviceFingerprint?: string | undefined;
	fetchFn?: typeof fetch | undefined;
}): Promise<BootstrapResponse> {
	const endpoint = buildBootstrapEndpoint(options?.clinicId, options?.deviceFingerprint);
	const fn = options?.fetchFn ?? apiAuthFetch;
	const res = await fn(endpoint, {
		method: "GET",
		headers: denteClinicalReadHeaders(),
	});
	const rawText = await res.text();
	if (!res.ok) {
		throw new Error(`Bootstrap failed (${res.status}): ${rawText.slice(0, 180)}`);
	}
	const parsedJson: unknown = rawText.trim().length > 0 ? JSON.parse(rawText) : {};
	const validated = bootstrapResponseSchema.safeParse(parsedJson);
	if (!validated.success) {
		throw new Error(`Invalid bootstrap payload: ${validated.error.issues[0]?.message ?? "schema mismatch"}`);
	}
	hydrateStoresFromBootstrap(validated.data);
	return validated.data;
}

export function useClinicBootstrapQuery(options: ClinicBootstrapQueryOptions = {}) {
	const effectiveOrgId = options.orgId ?? resolveActiveClinicQueryOrgId();
	const endpoint = buildBootstrapEndpoint(options.clinicId, options.deviceFingerprint);
	const canFetch = (options.enabled ?? true) && hasClinicBootstrapCredentials();

	const query = useClinicQuery({
		queryKey: clinicQueryKeys.bootstrap(effectiveOrgId),
		endpoint,
		responseSchema: bootstrapResponseSchema,
		enabled: canFetch,
		staleTime: 60_000,
		gcTime: typeof document === "undefined" ? Infinity : 10 * 60_000,
		errorTitle: "Ошибка загрузки профиля клиники",
		...(options.fetchFn ? { fetchFn: options.fetchFn } : {}),
	});

	useEffect(() => attachOrganizationStorageListener(), []);

	const { onHydrated } = options;
	useEffect(() => {
		if (!query.data) {
			return;
		}
		hydrateStoresFromBootstrap(query.data);
		void ensureWorkspaceProfileLoaded();
		onHydrated?.(query.data);
	}, [query.data, onHydrated]);

	return query;
}
