import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { z } from "zod";
import {
	SETTINGS_BY_KEY,
	settingScopeTypeSchema,
	type SettingScopeType,
} from "@dental/shared/settings";
import { showToast } from "../../../components/GlobalToast";
import { applyLowSpecOverrideToDom } from "../../../hooks/useHardwareSettings";
import { isPlainRecord } from "../../../lib/apiResponseHandler";
import { applyThemeToRoot, resolveTheme, type ThemeMode } from "../../../lib/themeClasses";
import {
	clinicQueryKeys,
	resolveActiveClinicQueryOrgId,
	useClinicMutation,
	useClinicQuery,
} from "../../../lib/query/index.js";
import {
	readDenteClinicToken,
	readDenteStaffToken,
	safeLocalStorageGetItem,
	safeLocalStorageSetItem,
} from "../../../lib/safeLocalStorage";
import { isDemoRuntimeContext } from "../../../lib/denteRequestHeaders";
import { clientLogger } from "../../../services/logging/clientLogger";
import {
	extractSettingsFieldErrors,
	readSettingsErrorMessage,
	saveSettingsBatchRawRequest,
	type SettingsBatchRequestPayload,
} from "../../../services/settingsApi";
import { saveServerUiPreferencesApi } from "../../../services/uiPreferencesApi";
import { networkBranchesResponseSchema } from "../../network-hq/networkHqSchemas.js";
import { useThemeStore } from "../../../store/themeStore";
import { loadUiPreferences, saveUiPreferences } from "../../../utils/preferencesUtils";
import type { SettingsBranchOption, SettingsWorkstationOption } from "./types.js";

const effectiveSettingEntrySchema = z.object({
	key: z.string(),
	value: z.unknown(),
	effectiveScope: z.enum(["org", "branch", "workstation", "user", "default"]),
	effectiveScopeId: z.string().nullable(),
	valueVersion: z.number().int().nonnegative(),
	updatedAt: z.string().nullable(),
});

export type EffectiveSettingEntryDto = z.infer<typeof effectiveSettingEntrySchema>;

const resolvedResponseSchema = z.object({
	ok: z.boolean().optional(),
	organizationId: z.string().optional(),
	resolved: z.record(z.string(), effectiveSettingEntrySchema),
});

const batchSaveResponseSchema = z.object({
	ok: z.boolean().optional(),
	batchId: z.string(),
	updatedCount: z.number().int().nonnegative(),
	updatedKeys: z.array(z.string()),
});

const auditEntrySchema = z.object({
	id: z.string(),
	batchId: z.string(),
	scopeType: settingScopeTypeSchema,
	scopeId: z.string(),
	settingKey: z.string(),
	isSecret: z.boolean(),
	oldValueJson: z.unknown().nullable(),
	newValueJson: z.unknown().nullable(),
	changeSource: z.string(),
	actorUserId: z.string().nullable(),
	actorDisplayName: z.string().nullable(),
	reason: z.string().nullable(),
	revertedAt: z.string().nullable(),
	revertedByUserId: z.string().nullable(),
	revertBatchId: z.string().nullable(),
	createdAt: z.string(),
});

export type SettingsAuditLogEntryDto = z.infer<typeof auditEntrySchema>;

const auditListResponseSchema = z.object({
	ok: z.boolean().optional(),
	entries: z.array(auditEntrySchema),
});

const rollbackResponseSchema = z.object({
	ok: z.boolean().optional(),
	revertedCount: z.number().int().nonnegative(),
	revertBatchId: z.string(),
	revertedKeys: z.array(z.string()),
});

const branchItemSchema = z.object({
	id: z.string(),
	name: z.string(),
	address: z.string().nullable().optional(),
});

const branchesWrappedSchema = z.object({
	data: z.array(branchItemSchema),
});

function extractBranchesArray(raw: unknown): SettingsBranchOption[] {
	if (Array.isArray(raw)) {
		const valid: SettingsBranchOption[] = [];
		for (const item of raw) {
			const parsed = branchItemSchema.safeParse(item);
			if (parsed.success) valid.push(parsed.data);
		}
		return valid;
	}
	const wrapped = branchesWrappedSchema.safeParse(raw);
	if (wrapped.success) {
		return wrapped.data.data;
	}
	return [];
}

const branchesResponseValidator = (
	raw: unknown,
): raw is SettingsBranchOption[] | { readonly data: SettingsBranchOption[] } => {
	if (Array.isArray(raw)) {
		return raw.every((item) => branchItemSchema.safeParse(item).success);
	}
	return branchesWrappedSchema.safeParse(raw).success;
};

const workstationItemSchema = z.object({
	id: z.string(),
	displayName: z.string(),
	platform: z.string(),
	clinicId: z.string().nullable(),
	hardwareTier: z.string(),
});

const workstationsResponseSchema = z.object({
	ok: z.boolean().optional(),
	workstations: z.array(workstationItemSchema),
});

export interface DraftSettingChange {
	readonly key: string;
	readonly value: unknown;
	readonly scopeType: SettingScopeType;
	readonly scopeId: string | null;
}

export interface UseSettingsV2Options {
	readonly organizationId?: string | null | undefined;
	readonly userId?: string | null | undefined;
	readonly initialBranchId?: string | null | undefined;
	readonly initialWorkstationId?: string | null | undefined;
	readonly enableAuditFetch?: boolean | undefined;
}

function hasAuthenticatedSession(): boolean {
	return Boolean(
		readDenteStaffToken() || readDenteClinicToken() || isDemoRuntimeContext(),
	);
}

export type UiTableDensity = "compact" | "comfortable";

export function buildScopedAppearanceKey(
	baseKey: string,
	userId?: string | null | undefined,
): string {
	const normalized = typeof userId === "string" ? userId.trim() : "";
	return normalized ? `${baseKey}:${normalized}` : baseKey;
}

function normalizeTableDensity(value: unknown): UiTableDensity {
	return value === "compact" ? "compact" : "comfortable";
}

export function syncImmediateClientEffects(
	key: string,
	value: unknown,
	userId?: string | null | undefined,
): void {
	if (typeof window === "undefined" || typeof document === "undefined") return;
	if (key === "profile.appearance.theme_mode") {
		const mode: ThemeMode =
			value === "light" || value === "dark" ? value : "auto";
		useThemeStore.getState().setThemeMode(mode);
		const prefersDark =
			typeof window.matchMedia === "function" &&
			window.matchMedia("(prefers-color-scheme: dark)").matches;
		const themeState = useThemeStore.getState();
		applyThemeToRoot(
			document.documentElement,
			resolveTheme(mode, prefersDark, {
				isAccessibilityMode: themeState.isAccessibilityMode,
				a11yFontSize: themeState.a11yFontSize,
			}),
		);
	} else if (key === "profile.appearance.table_density") {
		const density = normalizeTableDensity(value);
		document.documentElement.dataset.density = density;
		safeLocalStorageSetItem(
			buildScopedAppearanceKey("dente_ui_density", userId),
			density,
			true,
		);
	} else if (key === "profile.appearance.reduced_motion") {
		const reduced = Boolean(value);
		document.documentElement.dataset.reducedMotion = reduced ? "true" : "false";
		safeLocalStorageSetItem(
			buildScopedAppearanceKey("dente_ui_reduced_motion", userId),
			reduced ? "true" : "false",
			true,
		);
	} else if (key === "hardware.performance.low_spec_mode") {
		if (
			value === "auto" ||
			value === "force_low_spec" ||
			value === "force_full"
		) {
			applyLowSpecOverrideToDom(value);
		}
	}
}

export function resolveTargetScopeForSetting(
	key: string,
	requestedScope: SettingScopeType,
	context: {
		readonly orgId: string;
		readonly branchId: string | null;
		readonly workstationId: string | null;
		readonly userId: string | null;
	},
): { readonly scopeType: SettingScopeType; readonly scopeId: string | null } {
	const def = SETTINGS_BY_KEY.get(key);
	if (!def) {
		return { scopeType: "org", scopeId: context.orgId };
	}

	const scopeIdFor = (scope: SettingScopeType): string | null => {
		if (scope === "org") return context.orgId;
		if (scope === "branch") return context.branchId;
		if (scope === "workstation") return context.workstationId;
		return context.userId;
	};

	if (def.allowedScopes.includes(requestedScope)) {
		const id = scopeIdFor(requestedScope);
		if (id) return { scopeType: requestedScope, scopeId: id };
	}

	const preferredOrder: readonly SettingScopeType[] = [
		"user",
		"workstation",
		"branch",
		"org",
	];
	for (const candidate of preferredOrder) {
		if (!def.allowedScopes.includes(candidate)) continue;
		const id = scopeIdFor(candidate);
		if (id) return { scopeType: candidate, scopeId: id };
	}

	const fallbackScope = def.allowedScopes[0] ?? "org";
	return { scopeType: fallbackScope, scopeId: scopeIdFor(fallbackScope) };
}

export function useSettingsV2(options: UseSettingsV2Options = {}) {
	const queryClient = useQueryClient();
	const orgId = resolveActiveClinicQueryOrgId(options.organizationId);
	const canFetch = hasAuthenticatedSession();

	const [requestedScopeType, setRequestedScopeType] = useState<SettingScopeType>("org");
	const [selectedBranchId, setSelectedBranchId] = useState<string | null>(
		options.initialBranchId ?? null,
	);
	const [selectedWorkstationId, setSelectedWorkstationId] = useState<string | null>(
		options.initialWorkstationId ?? null,
	);
	const [draftChanges, setDraftChanges] = useState<Record<string, DraftSettingChange>>({});
	const [fieldErrors, setFieldErrors] = useState<Readonly<Record<string, string>>>({});
	const [saveError, setSaveError] = useState<string | null>(null);
	const [lastSavedAt, setLastSavedAt] = useState<string | null>(null);
	const uiPrefsAbortRef = useRef<AbortController | null>(null);
	const uiPrefsSaveSeqRef = useRef(0);

	useEffect(() => {
		return () => {
			uiPrefsAbortRef.current?.abort();
		};
	}, []);

	const resolvedEndpoint = useMemo(() => {
		const params = new URLSearchParams();
		if (selectedBranchId) params.set("branchId", selectedBranchId);
		if (selectedWorkstationId) params.set("workstationId", selectedWorkstationId);
		const qs = params.toString();
		return qs ? `/api/settings/v2/resolved?${qs}` : "/api/settings/v2/resolved";
	}, [selectedBranchId, selectedWorkstationId]);

	const resolvedQuery = useClinicQuery({
		queryKey: clinicQueryKeys.settings.resolved(orgId, {
			branchId: selectedBranchId,
			workstationId: selectedWorkstationId,
		}),
		endpoint: resolvedEndpoint,
		responseSchema: resolvedResponseSchema,
		enabled: canFetch,
		staleTime: 30_000,
		errorTitle: "Не удалось загрузить параметры клиники",
	});

	const branchesQuery = useClinicQuery({
		queryKey: clinicQueryKeys.network.branches(orgId),
		endpoint: "/api/branches",
		responseSchema: networkBranchesResponseSchema,
		enabled: canFetch,
		staleTime: 60_000,
		errorTitle: "Не удалось загрузить список филиалов",
	});

	const workstationsQuery = useClinicQuery({
		queryKey: clinicQueryKeys.settings.workstations(orgId),
		endpoint: "/api/settings/v2/workstations",
		responseSchema: workstationsResponseSchema,
		enabled: canFetch,
		staleTime: 60_000,
		errorTitle: "Не удалось загрузить рабочие места",
	});

	const auditQuery = useClinicQuery({
		queryKey: clinicQueryKeys.settings.audit(orgId),
		endpoint: "/api/settings/v2/audit?limit=40",
		responseSchema: auditListResponseSchema,
		enabled: canFetch && Boolean(options.enableAuditFetch),
		staleTime: 15_000,
		errorTitle: "Не удалось загрузить историю изменений настроек",
	});

	const batchSaveMutation = useClinicMutation<
		SettingsBatchRequestPayload,
		z.infer<typeof batchSaveResponseSchema>
	>({
		requestFn: ({ input, headers, idempotencyKey, signal }) =>
			saveSettingsBatchRawRequest(input, { headers, idempotencyKey, signal }),
		method: "PUT",
		responseSchema: batchSaveResponseSchema,
		offlinePolicy: "online_only_with_retry_toast",
		errorTitle: "Не удалось сохранить настройки",
		invalidates: () => [clinicQueryKeys.settings.all(orgId)],
		onSuccess: (result) => {
			setLastSavedAt(new Date().toISOString());
			for (const key of result.updatedKeys) {
				const draft = draftChanges[key];
				if (draft) syncImmediateClientEffects(key, draft.value, options.userId);
			}
		},
	});

	const rollbackMutation = useClinicMutation({
		endpoint: (input: { readonly batchId: string; readonly reason?: string }) =>
			`/api/settings/v2/audit/${encodeURIComponent(input.batchId)}/rollback`,
		method: "POST",
		buildBody: (input) => ({
			...(input.reason ? { reason: input.reason } : {}),
		}),
		responseSchema: rollbackResponseSchema,
		offlinePolicy: "online_only_with_retry_toast",
		errorTitle: "Не удалось откатить изменения настроек",
		invalidates: () => [clinicQueryKeys.settings.all(orgId)],
		onSuccess: (result) => {
			showToast(
				`Откачено параметров: ${result.revertedCount}`,
				"success",
			);
		},
	});

	const effectiveMap = useMemo<Record<string, EffectiveSettingEntryDto>>(() => {
		const base = resolvedQuery.data?.resolved ?? {};
		if (Object.keys(draftChanges).length === 0) return base;
		const merged: Record<string, EffectiveSettingEntryDto> = { ...base };
		for (const [key, draft] of Object.entries(draftChanges)) {
			const prev = merged[key];
			merged[key] = {
				key,
				value: draft.value,
				effectiveScope: draft.scopeType,
				effectiveScopeId: draft.scopeId,
				valueVersion: (prev?.valueVersion ?? 0) + 1,
				updatedAt: prev?.updatedAt ?? null,
			};
		}
		return merged;
	}, [resolvedQuery.data?.resolved, draftChanges]);

	const getEffectiveEntry = useCallback(
		(key: string): EffectiveSettingEntryDto => {
			const hit = effectiveMap[key];
			if (hit) return hit;
			const def = SETTINGS_BY_KEY.get(key);
			return {
				key,
				value: def?.defaultValue ?? null,
				effectiveScope: "default",
				effectiveScopeId: null,
				valueVersion: 0,
				updatedAt: null,
			};
		},
		[effectiveMap],
	);

	useEffect(() => {
		if (typeof document === "undefined") return;
		const storedDensity = safeLocalStorageGetItem(
			buildScopedAppearanceKey("dente_ui_density", options.userId),
		);
		if (storedDensity === "compact" || storedDensity === "comfortable") {
			document.documentElement.dataset.density = storedDensity;
		}
		const storedMotion = safeLocalStorageGetItem(
			buildScopedAppearanceKey("dente_ui_reduced_motion", options.userId),
		);
		if (storedMotion === "true" || storedMotion === "false") {
			document.documentElement.dataset.reducedMotion = storedMotion;
		}
	}, [options.userId]);

	useEffect(() => {
		const serverMap = resolvedQuery.data?.resolved;
		if (!serverMap) return;
		const densityEntry = serverMap["profile.appearance.table_density"];
		if (densityEntry && !("profile.appearance.table_density" in draftChanges)) {
			syncImmediateClientEffects(
				"profile.appearance.table_density",
				densityEntry.value,
				options.userId,
			);
		}
		const motionEntry = serverMap["profile.appearance.reduced_motion"];
		if (motionEntry && !("profile.appearance.reduced_motion" in draftChanges)) {
			syncImmediateClientEffects(
				"profile.appearance.reduced_motion",
				motionEntry.value,
				options.userId,
			);
		}
	}, [resolvedQuery.data?.resolved, draftChanges, options.userId]);

	const effectiveOrgId = resolvedQuery.data?.organizationId ?? orgId;
	const branches: readonly SettingsBranchOption[] = useMemo(
		() => extractBranchesArray(branchesQuery.data),
		[branchesQuery.data],
	);
	const workstations: readonly SettingsWorkstationOption[] =
		workstationsQuery.data?.workstations ?? [];

	const saveItemsImmediately = useCallback(
		async (
			items: readonly {
				readonly scopeType: SettingScopeType;
				readonly scopeId?: string | null | undefined;
				readonly key: string;
				readonly value: unknown;
			}[],
			reason?: string,
		) => {
			if (!canFetch) {
				for (const item of items) {
					syncImmediateClientEffects(item.key, item.value, options.userId);
				}
				return;
			}
			await batchSaveMutation.mutateAsync({
				items: items.map((item) => ({
					scopeType: item.scopeType,
					...(item.scopeId ? { scopeId: item.scopeId } : {}),
					key: item.key,
					value: item.value,
				})),
				changeSource: "ui",
				...(reason ? { reason } : {}),
			});
			for (const item of items) {
				syncImmediateClientEffects(item.key, item.value, options.userId);
			}
			const hasAppearanceUpdate = items.some((item) =>
				item.key.startsWith("profile.appearance."),
			);
			const hasRealAuthToken = Boolean(
				readDenteStaffToken() || readDenteClinicToken(),
			);
			if (hasAppearanceUpdate && hasRealAuthToken) {
				const localPrefs = loadUiPreferences();
				const persistedLocal = saveUiPreferences(localPrefs) ?? localPrefs;
				uiPrefsAbortRef.current?.abort();
				const controller = new AbortController();
				uiPrefsAbortRef.current = controller;
				const seq = ++uiPrefsSaveSeqRef.current;
				void saveServerUiPreferencesApi(persistedLocal, {
					signal: controller.signal,
				}).catch((err: unknown) => {
					if (
						controller.signal.aborted ||
						seq !== uiPrefsSaveSeqRef.current ||
						(err instanceof DOMException && err.name === "AbortError")
					) {
						return;
					}
					clientLogger.warn(
						"[useSettingsV2] Failed to sync appearance preferences to /api/settings/preferences",
						err,
						{ module: "useSettingsV2" },
					);
				});
			}
		},
		[batchSaveMutation, canFetch, options.userId],
	);

	const updateSetting = useCallback(
		(key: string, value: unknown) => {
			const def = SETTINGS_BY_KEY.get(key);
			const target = resolveTargetScopeForSetting(key, requestedScopeType, {
				orgId: effectiveOrgId,
				branchId: selectedBranchId ?? branches[0]?.id ?? null,
				workstationId: selectedWorkstationId ?? workstations[0]?.id ?? null,
				userId: options.userId ?? null,
			});

			syncImmediateClientEffects(key, value, options.userId);

			if (def?.saveMode === "instant_optimistic") {
				setDraftChanges((prev) => {
					if (!(key in prev)) return prev;
					const next = { ...prev };
					delete next[key];
					return next;
				});
				if (canFetch) {
					void saveItemsImmediately([
						{
							scopeType: target.scopeType,
							scopeId: target.scopeId,
							key,
							value,
						},
					]).catch((err: unknown) => {
						clientLogger.warn("[useSettingsV2] Instant setting save failed", err, {
							module: "useSettingsV2",
							key,
						});
						const extracted = extractSettingsFieldErrors(err);
						if (Object.keys(extracted).length > 0) {
							setFieldErrors((prev) => ({ ...prev, ...extracted }));
						}
						void queryClient.invalidateQueries({
							queryKey: clinicQueryKeys.settings.all(orgId),
						});
					});
				}
				return;
			}

			setSaveError(null);
			setFieldErrors((prev) => {
				if (!(key in prev)) return prev;
				const next = { ...prev };
				delete next[key];
				return next;
			});

			setDraftChanges((prev) => ({
				...prev,
				[key]: {
					key,
					value,
					scopeType: target.scopeType,
					scopeId: target.scopeId,
				},
			}));
		},
		[
			branches,
			canFetch,
			effectiveOrgId,
			options.userId,
			orgId,
			queryClient,
			requestedScopeType,
			saveItemsImmediately,
			selectedBranchId,
			selectedWorkstationId,
			workstations,
		],
	);

	const resetSettingToInherited = useCallback(
		async (key: string) => {
			const def = SETTINGS_BY_KEY.get(key);
			const fallbackVal = def?.defaultValue ?? null;
			setDraftChanges((prev) => {
				if (!(key in prev)) return prev;
				const next = { ...prev };
				delete next[key];
				return next;
			});
			const target = resolveTargetScopeForSetting(key, requestedScopeType, {
				orgId: effectiveOrgId,
				branchId: selectedBranchId ?? branches[0]?.id ?? null,
				workstationId: selectedWorkstationId ?? workstations[0]?.id ?? null,
				userId: options.userId ?? null,
			});
			syncImmediateClientEffects(key, fallbackVal, options.userId);
			if (canFetch) {
				await saveItemsImmediately(
					[
						{
							scopeType: target.scopeType,
							scopeId: target.scopeId,
							key,
							value: fallbackVal,
						},
					],
					"Сброс к общему значению",
				);
			}
			showToast("Параметр возвращён к значению по умолчанию", "info");
		},
		[
			branches,
			canFetch,
			effectiveOrgId,
			options.userId,
			requestedScopeType,
			saveItemsImmediately,
			selectedBranchId,
			selectedWorkstationId,
			workstations,
		],
	);

	const saveDraftChanges = useCallback(async () => {
		const entries = Object.values(draftChanges);
		if (entries.length === 0) return;
		setSaveError(null);
		setFieldErrors({});
		try {
			await saveItemsImmediately(entries);
			setDraftChanges({});
			showToast(`Сохранено настроек: ${entries.length}`, "success");
		} catch (err: unknown) {
			const extracted = extractSettingsFieldErrors(err);
			if (Object.keys(extracted).length > 0) {
				setFieldErrors(extracted);
			}
			const msg = readSettingsErrorMessage(
				err,
				"Не удалось сохранить изменённые настройки. Черновик сохранён.",
			);
			setSaveError(msg);
			clientLogger.warn("[useSettingsV2] Batch save failed; draft preserved", err, {
				module: "useSettingsV2",
				keys: entries.map((item) => item.key),
			});
		}
	}, [draftChanges, saveItemsImmediately]);

	const discardDraftChanges = useCallback(() => {
		setDraftChanges({});
		setFieldErrors({});
		setSaveError(null);
	}, []);

	const dirtyCount = Object.keys(draftChanges).length;
	const hasMultipleBranches = branches.length > 1;
	const serverResolvedRaw = isPlainRecord(resolvedQuery.data?.resolved)
		? resolvedQuery.data.resolved
		: {};

	return {
		orgId: effectiveOrgId,
		branches,
		workstations,
		hasMultipleBranches,
		scopeType: requestedScopeType,
		setScopeType: setRequestedScopeType,
		selectedBranchId,
		setSelectedBranchId,
		selectedWorkstationId,
		setSelectedWorkstationId,
		resolved: effectiveMap,
		serverResolved: serverResolvedRaw,
		getEffectiveEntry,
		updateSetting,
		resetSettingToInherited,
		draftChanges,
		dirtyCount,
		fieldErrors,
		saveError,
		saveDraftChanges,
		discardDraftChanges,
		isSaving: batchSaveMutation.isPending,
		lastSavedAt,
		isLoading: resolvedQuery.isLoading,
		loadError: resolvedQuery.error?.message ?? null,
		auditEntries: auditQuery.data?.entries ?? [],
		isAuditLoading: auditQuery.isLoading,
		rollbackBatch: (batchId: string, reason?: string) =>
			rollbackMutation.mutateAsync({ batchId, ...(reason ? { reason } : {}) }),
		isRollingBack: rollbackMutation.isPending,
	};
}
