import { PERMISSION_DEFINITIONS } from "@dental/shared";
import { useCallback, useEffect, useMemo, useState } from "react";
import { isPlainRecord } from "../../../lib/apiResponseHandler";
import { hasAuthenticatedSession } from "../../../lib/denteRequestHeaders";
import { clientLogger } from "../../../services/logging/clientLogger";
import {
	fetchResolvedSettingsMapApi,
	readSettingsErrorMessage,
	saveSettingsBatchItemsApi,
	settingsGetUnknown,
	settingsRequestRawResult,
} from "../../../services/settingsApi";
import { showToast } from "../../GlobalToast";
import {
	CLINICAL_ROLES,
	ROLE_DISPLAY_NAMES,
	buildAllTwelveRolesDefaultMatrix,
	buildPresetOverrides,
	getDefaultRolePermissions,
	isStandardGranularRole,
} from "./roleMatrixConstants";
import type {
	MatrixRoleId,
	RbacPresetId,
	RoleCategory,
	RoleMatrixState,
	RolePermissionsMap,
	UserOverrideMode,
	UserPermissionOverridesMap,
} from "./roleMatrixTypes";

function isPlainObject(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseRoleMatrixPayload(raw: unknown): Record<string, RolePermissionsMap> {
	const root = isPlainObject(raw) && "data" in raw ? raw.data : raw;
	if (!isPlainObject(root) || !isPlainObject(root.matrix)) return {};
	const parsed: Record<string, RolePermissionsMap> = {};
	for (const [roleKey, permsRaw] of Object.entries(root.matrix)) {
		if (!isPlainObject(permsRaw)) continue;
		const map: RolePermissionsMap = {};
		for (const [permKey, level] of Object.entries(permsRaw)) {
			if (
				level === "none" ||
				level === "read" ||
				level === "own" ||
				level === "full"
			) {
				map[permKey] = level;
			}
		}
		parsed[roleKey] = map;
	}
	return parsed;
}

function parseUserOverridesPayload(raw: unknown): UserPermissionOverridesMap {
	if (!isPlainObject(raw)) return {};
	const parsed: UserPermissionOverridesMap = {};
	for (const [staffId, mapRaw] of Object.entries(raw)) {
		if (!isPlainObject(mapRaw)) continue;
		const clean: Record<string, "allow" | "deny"> = {};
		for (const [permKey, mode] of Object.entries(mapRaw)) {
			if (mode === "allow" || mode === "deny") {
				clean[permKey] = mode;
			}
		}
		if (Object.keys(clean).length > 0) {
			parsed[staffId] = clean;
		}
	}
	return parsed;
}

function extractResolvedValue(raw: unknown, key: string): unknown {
	const root = isPlainObject(raw) && "data" in raw ? raw.data : raw;
	if (!isPlainObject(root) || !isPlainObject(root.resolved)) return undefined;
	const entry = root.resolved[key];
	if (!isPlainObject(entry)) return undefined;
	return entry.value;
}

async function syncRoleMatrixAndOverrides(
	matrixByRole: Record<string, RolePermissionsMap>,
	userOverrides: UserPermissionOverridesMap,
): Promise<{ ok: boolean; partialSaved: boolean }> {
	if (typeof fetch === "undefined") return { ok: true, partialSaved: false };
	try {
		const standardMatrix: Record<string, RolePermissionsMap> = {};
		const extendedMatrix: Record<string, RolePermissionsMap> = {};

		for (const [roleKey, perms] of Object.entries(matrixByRole)) {
			if (isStandardGranularRole(roleKey)) {
				standardMatrix[roleKey] = perms;
			} else {
				extendedMatrix[roleKey] = perms;
			}
		}

		const roleMatrixRes = await settingsRequestRawResult("PUT", "/api/settings/role-matrix", {
			matrix: standardMatrix,
		});

		if (!roleMatrixRes.ok) {
			let serverMsg = `Ошибка сохранения матрицы ролей (${roleMatrixRes.status})`;
			if (
				isPlainRecord(roleMatrixRes.data) &&
				typeof roleMatrixRes.data.message === "string" &&
				roleMatrixRes.data.message.trim()
			) {
				serverMsg = roleMatrixRes.data.message;
			}
			showToast(serverMsg, "error");
			return { ok: false, partialSaved: false };
		}

		try {
			await saveSettingsBatchItemsApi(
				[
					{
						scopeType: "org",
						key: "team.rbac.extended_role_overrides",
						value: extendedMatrix,
					},
					{
						scopeType: "org",
						key: "team.rbac.user_permission_overrides",
						value: userOverrides,
					},
				],
				"rbac_12_roles_and_user_overrides",
			);
		} catch (batchErr) {
			clientLogger.warn("[useRoleMatrixState] Extended RBAC batch save failed", batchErr);
			showToast(
				readSettingsErrorMessage(
					batchErr,
					"Базовые роли сохранены, но расширенные права и исключения не обновились. Нажмите «Сохранить» ещё раз.",
				),
				"warning",
			);
			return { ok: false, partialSaved: true };
		}

		return { ok: true, partialSaved: false };
	} catch (err) {
		clientLogger.warn("[useRoleMatrixState] Sync failed", err);
		showToast("Ошибка соединения при сохранении прав доступа", "error");
		return { ok: false, partialSaved: false };
	}
}

export function useRoleMatrixState(initialRole: MatrixRoleId = "doctor"): RoleMatrixState {
	const [selectedRole, setSelectedRoleState] = useState<MatrixRoleId>(initialRole);
	const [activeCategory, setActiveCategory] = useState<RoleCategory>("all");
	const [showAdvancedRoles, setShowAdvancedRoles] = useState(true);
	const [selectedModuleFilter, setSelectedModuleFilter] = useState("all");
	const [onlySuperRights, setOnlySuperRights] = useState(false);
	const [activePresetId, setActivePresetId] = useState<RbacPresetId | null>(null);
	const [isSaving, setIsSaving] = useState(false);
	const [hasUnsavedChanges, setHasUnsavedChanges] = useState(false);
	const [customOverrides, setCustomOverrides] = useState<Record<string, RolePermissionsMap>>(
		() => buildAllTwelveRolesDefaultMatrix(),
	);
	const [userOverrides, setUserOverrides] = useState<UserPermissionOverridesMap>({});

	useEffect(() => {
		if (!hasAuthenticatedSession() || typeof fetch === "undefined") return;
		const controller = new AbortController();

		const load = async () => {
			try {
				const [matrixResult, v2Result] = await Promise.allSettled([
					settingsGetUnknown("/api/settings/role-matrix", {
						signal: controller.signal,
					}),
					fetchResolvedSettingsMapApi(
						[
							"team.rbac.extended_role_overrides",
							"team.rbac.user_permission_overrides",
						],
						undefined,
						undefined,
						{ signal: controller.signal },
					),
				]);

				const merged: Record<string, RolePermissionsMap> = {
					...buildAllTwelveRolesDefaultMatrix(),
				};

				if (matrixResult.status === "fulfilled") {
					const parsed = parseRoleMatrixPayload(matrixResult.value);
					for (const [k, v] of Object.entries(parsed)) {
						merged[k] = { ...(merged[k] ?? {}), ...v };
					}
				} else {
					const err = matrixResult.reason;
					if (!(err instanceof DOMException && err.name === "AbortError")) {
						clientLogger.warn("[useRoleMatrixState] Failed to load role matrix", err);
					}
				}

				if (v2Result.status === "fulfilled") {
					const resolvedMap = v2Result.value;
					const extEntry = Reflect.get(resolvedMap, "team.rbac.extended_role_overrides");
					const extRaw = isPlainRecord(extEntry) ? extEntry.value : undefined;
					if (isPlainObject(extRaw)) {
						for (const [roleKey, permsRaw] of Object.entries(extRaw)) {
							if (!isPlainObject(permsRaw)) continue;
							const nextMap: RolePermissionsMap = { ...(merged[roleKey] ?? {}) };
							for (const [permKey, lvl] of Object.entries(permsRaw)) {
								if (lvl === "none" || lvl === "read" || lvl === "own" || lvl === "full") {
									nextMap[permKey] = lvl;
								}
							}
							merged[roleKey] = nextMap;
						}
					}
					const userEntry = Reflect.get(resolvedMap, "team.rbac.user_permission_overrides");
					const userRaw = isPlainRecord(userEntry) ? userEntry.value : undefined;
					setUserOverrides(parseUserOverridesPayload(userRaw));
				} else {
					const err = v2Result.reason;
					if (!(err instanceof DOMException && err.name === "AbortError")) {
						clientLogger.warn("[useRoleMatrixState] Failed to load v2 overrides", err);
					}
				}

				setCustomOverrides(merged);
			} catch (err) {
				if (err instanceof DOMException && err.name === "AbortError") return;
				clientLogger.warn("[useRoleMatrixState] Failed to load RBAC matrix", err);
			}
		};

		void load();
		return () => controller.abort();
	}, []);

	const currentPermissions = useMemo<RolePermissionsMap>(
		() => ({
			...getDefaultRolePermissions(selectedRole),
			...(customOverrides[selectedRole] ?? {}),
		}),
		[selectedRole, customOverrides],
	);

	const setSelectedRole = useCallback((role: MatrixRoleId) => {
		setSelectedRoleState(role);
		if (CLINICAL_ROLES.includes(role)) {
			setActiveCategory((prev) => (prev === "all" ? "all" : "clinical"));
		} else {
			setActiveCategory((prev) => (prev === "all" ? "all" : "administrative"));
		}
	}, []);

	const togglePermission = useCallback(
		(permKey: string) => {
			setActivePresetId(null);
			setCustomOverrides((prev) => {
				const roleMap: RolePermissionsMap = {
					...getDefaultRolePermissions(selectedRole),
					...(prev[selectedRole] ?? {}),
				};
				const curr = roleMap[permKey] ?? "none";
				roleMap[permKey] = curr === "none" ? "full" : "none";
				return { ...prev, [selectedRole]: roleMap };
			});
			setHasUnsavedChanges(true);
		},
		[selectedRole],
	);

	const cyclePermissionLevel = useCallback(
		(permKey: string) => {
			setActivePresetId(null);
			setCustomOverrides((prev) => {
				const roleMap: RolePermissionsMap = {
					...getDefaultRolePermissions(selectedRole),
					...(prev[selectedRole] ?? {}),
				};
				const curr = roleMap[permKey] ?? "none";
				roleMap[permKey] = curr === "none" ? "read" : curr === "read" ? "full" : "none";
				return { ...prev, [selectedRole]: roleMap };
			});
			setHasUnsavedChanges(true);
		},
		[selectedRole],
	);

	const setUserPermissionOverride = useCallback(
		(staffId: string, permKey: string, mode: UserOverrideMode) => {
			setUserOverrides((prev) => {
				const existing = { ...(prev[staffId] ?? {}) };
				if (mode === "inherit") {
					delete existing[permKey];
				} else {
					existing[permKey] = mode;
				}
				const next = { ...prev };
				if (Object.keys(existing).length === 0) {
					delete next[staffId];
				} else {
					next[staffId] = existing;
				}
				return next;
			});
			setHasUnsavedChanges(true);
		},
		[],
	);

	const clearUserOverrides = useCallback((staffId: string) => {
		setUserOverrides((prev) => {
			const next = { ...prev };
			delete next[staffId];
			return next;
		});
		setHasUnsavedChanges(true);
	}, []);

	const applyPreset = useCallback((presetId: RbacPresetId) => {
		setCustomOverrides(buildPresetOverrides(presetId));
		setActivePresetId(presetId);
		setHasUnsavedChanges(true);
	}, []);

	const applyDoctorAutonomyPreset = useCallback(() => {
		applyPreset("doctor_autonomy");
		setSelectedRoleState("doctor");
	}, [applyPreset]);

	const savePermissions = useCallback(async () => {
		setIsSaving(true);
		const result = await syncRoleMatrixAndOverrides(customOverrides, userOverrides);
		setIsSaving(false);
		if (result.ok) {
			setHasUnsavedChanges(false);
			showToast(
				`Права роли «${ROLE_DISPLAY_NAMES[selectedRole] || selectedRole}» сохранены`,
				"success",
			);
		} else {
			setHasUnsavedChanges(true);
		}
	}, [customOverrides, userOverrides, selectedRole]);

	const resetToStandard = useCallback(async () => {
		setIsSaving(true);
		const prevOverrides = customOverrides;
		const prevPresetId = activePresetId;
		const nextMatrix = {
			...customOverrides,
			[selectedRole]: getDefaultRolePermissions(selectedRole),
		};
		setCustomOverrides(nextMatrix);
		setActivePresetId(null);
		const result = await syncRoleMatrixAndOverrides(nextMatrix, userOverrides);
		setIsSaving(false);
		if (result.ok) {
			setHasUnsavedChanges(false);
			showToast("Права роли сброшены к клиническому стандарту", "info");
		} else if (!result.partialSaved) {
			setCustomOverrides(prevOverrides);
			setActivePresetId(prevPresetId);
		} else {
			setHasUnsavedChanges(true);
		}
	}, [customOverrides, activePresetId, userOverrides, selectedRole]);

	const { grantedCount, blockedCount } = useMemo(() => {
		const granted = PERMISSION_DEFINITIONS.filter((p) =>
			["full", "read", "own"].includes(currentPermissions[p.key] || ""),
		).length;
		return {
			grantedCount: granted,
			blockedCount: PERMISSION_DEFINITIONS.length - granted,
		};
	}, [currentPermissions]);

	return {
		selectedRole,
		setSelectedRole,
		activeCategory,
		setActiveCategory,
		showAdvancedRoles,
		setShowAdvancedRoles,
		selectedModuleFilter,
		setSelectedModuleFilter,
		onlySuperRights,
		setOnlySuperRights,
		activePresetId,
		currentPermissions,
		userOverrides,
		setUserPermissionOverride,
		clearUserOverrides,
		togglePermission,
		cyclePermissionLevel,
		savePermissions,
		resetToStandard,
		applyDoctorAutonomyPreset,
		applyPreset,
		isSaving,
		hasUnsavedChanges,
		grantedCount,
		blockedCount,
	};
}
