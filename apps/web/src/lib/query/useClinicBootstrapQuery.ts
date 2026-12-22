import { useEffect } from "react";
import { bootstrapResponseSchema, type BootstrapResponse } from "@dental/shared";
import { apiAuthFetch } from "../apiAuthFetch";
import { resolveClinicMode } from "../clinicCapabilities";
import { denteClinicalReadHeaders, isDemoRuntimeContext } from "../denteRequestHeaders";
import { readDenteClinicToken, readDenteStaffToken, safeLocalStorageSetItem } from "../safeLocalStorage";
import { resetLocalOnboardingMirrorOnServerCompletion } from "../../utils/AuthOnboardingHelpers";
import { useWorkspaceProfileStore } from "../../hooks/useWorkspaceProfile";
import { useSettingsStore } from "../../store/settingsStore";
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

export function hydrateStoresFromBootstrap(data: BootstrapResponse): void {
	if (data.organization?.id) {
		safeLocalStorageSetItem("dente_organization_id", data.organization.id);
	}
	const resolvedMode = resolveClinicMode(
		data.organization?.clinicMode ??
			(data.capabilities?.isSoloDoctor ? "solo_doctor" : null),
	);
	useSettingsStore.getState().setClinicMode(resolvedMode);
	if (typeof data.onboarding?.completed === "boolean") {
		useWorkspaceProfileStore.getState().applyPartialFlags({
			onboardingCompleted: data.onboarding.completed,
		});
		if (data.onboarding.completed) {
			// F33/ON-4: сервер — единственный источник «завершён». Локальные
			// ключи (org-scoped dismissal + UiPreferences) — кэш-зеркало, которое
			// сбрасывается, чтобы завершение с другого устройства применилось и здесь.
			resetLocalOnboardingMirrorOnServerCompletion(data.organization?.id ?? null);
			const settings = useSettingsStore.getState();
			settings.setOnboardingDismissed(true);
			settings.setOnboardingDismissedAt(new Date().toISOString());
			settings.setOnboardingDraftMode(false);
		}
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

	const { onHydrated } = options;
	useEffect(() => {
		if (!query.data) {
			return;
		}
		hydrateStoresFromBootstrap(query.data);
		onHydrated?.(query.data);
	}, [query.data, onHydrated]);

	return query;
}
