/**
 * DENTE Dental CRM — Application Session & Auth State Hook (Layer 3)
 * Mandate 8b (Layer 3 Hooks), Mandate 8e (Doctor Autonomy).
 */

import { staffRoleSchema } from "@dental/shared";
import { generateUuidV7 } from "@dental/shared/sync/hashing";
import { useCallback, useEffect, useState } from "react";
import type { AppSessionAuthState } from "./appStateTypes";
import type { StaffUser } from "../components/auth/staffPinPad/staffPinPadTypes";
import type { StaffRole } from "../store/appStoreModules/types";
import { isDemoUrlActive, parseDemoEntryParams } from "./appRoutingHelpers";
import { isDemoShowcaseMode } from "../utils/demoModeModules/predicates";
import { switchDemoRole } from "../utils/demo/demoInteractiveSimulation";
import { syncAuthTokensFromStorage } from "../lib/apiAuthFetch";
import { isAppView } from "../utils/routeUtils";
import { usePatientStore } from "../store/patientStore";
import { useSettingsStore } from "../store/settingsStore";
import { getCachedActiveStaffUser } from "../services/offline/offlineStorage";
import { clearApiCache, setApiCacheScope } from "../lib/apiCache/index";
import { clearClinicalTemplatesCache } from "../services/storage/statutoryCatalogCache";
import { clearClinicQueryCache } from "../lib/queryClient";
import { clearCatalogEtagCache } from "../lib/query/index";
import { handleExternalBranchIdChange } from "../lib/branchSwitchBarrier";
import { executeStaffLogoutBarrier } from "../lib/chairsideSessionBarrier";
import { useAppStore } from "../store/appStore";
import { useClinicShellStore } from "../store/useClinicShellStore";
import {
	broadcastAuthLogout,
	onCrossTabAuthLogout,
	onCrossTabBranchSwitched,
	onCrossTabStaffSwitched,
} from "../services/storage/crossTabSync";
import type { CrossTabBranchSwitchedPayload } from "../services/storage/storageTypes";
import {
	DENTE_CLINIC_TOKEN_KEY,
	DENTE_PRIVACY_SHIELD_LOCKED_KEY,
	DENTE_STAFF_TOKEN_KEY,
	readDenteClinicToken,
	readDenteStaffToken,
	safeLocalStorageGetItem,
	safeLocalStorageRemoveItem,
	safeLocalStorageSetItem,
} from "../lib/safeLocalStorage";
import { clientLogger } from "../services/logging/clientLogger";
import { onClinicEvent } from "../lib/clinicEventBus";
import { navigateClinicHash } from "../router/hashRouteBus";
import { saveAuthReturnTo } from "../router/routeResolver";

function redirectToAuthLogin(organizationId: string | null): void {
	const currentHash = typeof window !== "undefined" ? window.location.hash : "";
	saveAuthReturnTo(currentHash, organizationId);
	navigateClinicHash("#/auth/login");
}

interface PairingAuthResponse {
	ok?: boolean;
	clinicToken?: string;
	staffToken?: string;
	role?: StaffRole;
	join?: {
		clinicToken?: string;
		meshToken?: string;
		assignedRole?: string;
	};
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Проверяет, что IPv4 принадлежит приватной подсети клиники (RFC1918) или loopback (127.0.0.0/8).
 */
export function isAllowedLanIpv4(ip: string): boolean {
	const trimmed = ip.trim();
	const rawParts = trimmed.split(".");
	if (rawParts.length !== 4) return false;
	const octets: number[] = [];
	for (const part of rawParts) {
		if (!/^(?:0|[1-9]\d{0,2})$/.test(part)) return false;
		const parsed = Number.parseInt(part, 10);
		if (parsed < 0 || parsed > 255) return false;
		octets.push(parsed);
	}
	const [p0 = -1, p1 = -1] = octets;
	if (p0 === 127) return true;
	if (p0 === 10) return true;
	if (p0 === 172 && p1 >= 16 && p1 <= 31) return true;
	return p0 === 192 && p1 === 168;
}

/**
 * Безопасно собирает HTTP origin для авто-присоединения к главному ПК клиники по `?master_ip=...&api_port=...`.
 * Внешние IP, домены и невалидные порты строго отклоняются.
 */
export function resolveSafeLanPairingOrigin(
	masterIpRaw: string,
	apiPortRaw = "4100",
): string | null {
	const masterIp = masterIpRaw.trim();
	const portStr = apiPortRaw.trim() || "4100";
	if (!masterIp || !isAllowedLanIpv4(masterIp)) return null;
	if (!/^\d{1,5}$/.test(portStr)) return null;
	const port = Number.parseInt(portStr, 10);
	if (!Number.isInteger(port) || port < 1 || port > 65535) return null;
	return `http://${masterIp}:${port}`;
}

/**
 * Валидирует `?clinic_server=`:
 * - `https://` разрешён для любого валидного хоста без embedded-учётных данных.
 * - `http://` разрешён только для `localhost` или приватных/loopback IPv4 клиники.
 */
export function resolveSafeClinicServerUrl(rawUrl: string): string | null {
	const trimmed = rawUrl.trim();
	if (!trimmed) return null;
	try {
		const parsed = new URL(trimmed);
		if (parsed.username || parsed.password) return null;
		if (parsed.protocol === "https:") {
			return parsed.origin;
		}
		if (parsed.protocol === "http:") {
			const host = parsed.hostname.toLowerCase();
			if (host === "localhost" || isAllowedLanIpv4(host)) {
				return parsed.origin;
			}
		}
		return null;
	} catch (err: unknown) {
		clientLogger.warn("Rejected invalid clinic_server URL:", err);
		return null;
	}
}

export function parseCachedStaffUser(raw: unknown): StaffUser | null {
	if (!isPlainRecord(raw)) return null;
	const id = typeof raw.id === "string" ? raw.id.trim() : "";
	const roleParsed = staffRoleSchema.safeParse(raw.role);
	if (!id || !roleParsed.success) return null;
	return {
		...raw,
		id,
		role: roleParsed.data,
		...(typeof raw.fullName === "string" ? { fullName: raw.fullName } : {}),
		...(typeof raw.organizationId === "string" ? { organizationId: raw.organizationId } : {}),
		...(typeof raw.email === "string" ? { email: raw.email } : {}),
		...(typeof raw.phone === "string" ? { phone: raw.phone } : {}),
	};
}

function parsePairingAuthPayload(rawText: string): PairingAuthResponse | null {
	if (!rawText.trim()) {
		return null;
	}
	const parsed: unknown = JSON.parse(rawText);
	if (!isPlainRecord(parsed)) {
		return null;
	}
	const inner = Reflect.get(parsed, "data");
	const source = isPlainRecord(inner) ? inner : parsed;
	const joinRaw = Reflect.get(source, "join");
	const join = isPlainRecord(joinRaw)
		? {
				...(typeof Reflect.get(joinRaw, "clinicToken") === "string"
					? { clinicToken: String(Reflect.get(joinRaw, "clinicToken")) }
					: {}),
				...(typeof Reflect.get(joinRaw, "meshToken") === "string"
					? { meshToken: String(Reflect.get(joinRaw, "meshToken")) }
					: {}),
				...(typeof Reflect.get(joinRaw, "assignedRole") === "string"
					? { assignedRole: String(Reflect.get(joinRaw, "assignedRole")) }
					: {}),
			}
		: undefined;
	const roleParsed = staffRoleSchema.safeParse(Reflect.get(source, "role"));
	return {
		...(typeof Reflect.get(source, "ok") === "boolean"
			? { ok: Boolean(Reflect.get(source, "ok")) }
			: {}),
		...(typeof Reflect.get(source, "clinicToken") === "string"
			? { clinicToken: String(Reflect.get(source, "clinicToken")) }
			: {}),
		...(typeof Reflect.get(source, "staffToken") === "string"
			? { staffToken: String(Reflect.get(source, "staffToken")) }
			: {}),
		...(roleParsed.success ? { role: roleParsed.data } : {}),
		...(join ? { join } : {}),
	};
}

function normalizeSessionOrganizationId(raw: string | null | undefined): string | null {
	if (typeof raw !== "string") return null;
	const trimmed = raw.trim();
	if (!trimmed || trimmed === "unscoped_pending") return null;
	return trimmed;
}

export function applyCrossTabBranchSwitchEvent(
	payload: Pick<CrossTabBranchSwitchedPayload, "branchId" | "organizationId" | "prevOrganizationId">,
	localOrganizationId?: string | null,
): void {
	const prevBranchId = useClinicShellStore.getState().activeBranchId;
	const resolvedLocalOrgId =
		normalizeSessionOrganizationId(localOrganizationId) ??
		normalizeSessionOrganizationId(parseCachedStaffUser(getCachedActiveStaffUser())?.organizationId) ??
		normalizeSessionOrganizationId(useAppStore.getState().dashboard?.clinicSettings?.profile?.organizationId);
	const prevOrganizationId =
		resolvedLocalOrgId ?? normalizeSessionOrganizationId(payload.prevOrganizationId);
	const nextOrganizationId =
		normalizeSessionOrganizationId(payload.organizationId) ?? resolvedLocalOrgId;
	// Fail-closed: if payload names nextOrgId while local org is unknown, pass null prevOrganizationId so the barrier wipes PHI.
	const effectivePrevOrgId =
		resolvedLocalOrgId === null && normalizeSessionOrganizationId(payload.organizationId) !== null
			? null
			: prevOrganizationId;
	handleExternalBranchIdChange(prevBranchId, payload.branchId, undefined, {
		prevOrganizationId: effectivePrevOrgId,
		nextOrganizationId,
	});
	useClinicShellStore.getState().setActiveBranchId(payload.branchId);
	useAppStore.getState().setActiveClinicId(payload.branchId);
}

export function useAppSessionAuth(setSelectedWorkspaceRole?: (r: StaffRole) => void): AppSessionAuthState {
	const isDemo = isDemoUrlActive() || isDemoShowcaseMode();
	const [clinicAuthed, setClinicAuthed] = useState<boolean>(() => isDemo || Boolean(readDenteClinicToken()));
	const [staffAuthed, setStaffAuthed] = useState<boolean>(() => isDemo || Boolean(readDenteStaffToken()));
	const [activeStaffUser, setActiveStaffUser] = useState<StaffUser | null>(() => {
		if (isDemo || !readDenteStaffToken()) return null;
		return parseCachedStaffUser(getCachedActiveStaffUser());
	});
	const [showStaffPinPad, setShowStaffPinPad] = useState<boolean>(false);
	const [isSessionLocked, setIsSessionLocked] = useState<boolean>(
		() => typeof window !== "undefined" && safeLocalStorageGetItem("dente_session_locked") === "true",
	);
	const [isPrivacyShieldActive, setIsPrivacyShieldActive] = useState<boolean>(
		() => typeof window !== "undefined" && safeLocalStorageGetItem(DENTE_PRIVACY_SHIELD_LOCKED_KEY) === "true",
	);

	// Синхронизация роли реального сотрудника в оболочке (исключает owner-меню и 403 при логине doctor)
	useEffect(() => {
		if (isDemo || !activeStaffUser?.role) return;
		const parsed = staffRoleSchema.safeParse(activeStaffUser.role);
		if (parsed.success) {
			setSelectedWorkspaceRole?.(parsed.data);
		}
	}, [isDemo, activeStaffUser?.id, activeStaffUser?.role, setSelectedWorkspaceRole]);

	// Zero-Gate вход в демо-режим по ?demo=1 / demo.dentecrm.ru с бесшовным ?role=&scale=&preset=
	useEffect(() => {
		if (!isDemo || typeof window === "undefined") return;
		const entry = parseDemoEntryParams(window.location.search || "");
		const savedRole = safeLocalStorageGetItem("dente_demo_active_role");
		const targetRoleKey = entry?.demoRoleKey ?? savedRole ?? "therapist";
		const hasExplicitRouteHash = Boolean(
			window.location.hash &&
				window.location.hash.replace(/^#\/?/, "").trim().length > 0,
		);
		const res = switchDemoRole(targetRoleKey, {
			allowInLiveMode: true,
			preserveCurrentHash: hasExplicitRouteHash,
		});
		if (res.success && res.profile) {
			syncAuthTokensFromStorage();
			const effectiveRole = entry?.workspaceRole ?? res.profile.role;
			const targetClinicMode = entry?.clinicMode ?? null;
			if (targetClinicMode) {
				useSettingsStore.getState().setClinicMode(targetClinicMode);
			}
			setSelectedWorkspaceRole?.(effectiveRole);
			const appState = useAppStore.getState();
			if (appState?.setSelectedWorkspaceRole) {
				appState.setSelectedWorkspaceRole(effectiveRole);
			}
			if (entry && !hasExplicitRouteHash && appState?.setCurrentView && isAppView(res.profile.targetView)) {
				appState.setCurrentView(res.profile.targetView);
			}
			if (entry && res.profile.targetPatientId) {
				usePatientStore.getState().setSelectedPatientId(res.profile.targetPatientId);
			}
			setClinicAuthed(true);
			setStaffAuthed(true);
			setShowStaffPinPad(false);
		}
	}, [isDemo, setSelectedWorkspaceRole]);

	useEffect(() => {
		return onClinicEvent("ui:privacy-shield-toggled", (detail) => {
			const active =
				detail && typeof detail === "object" && "active" in detail && typeof detail.active === "boolean"
					? detail.active
					: undefined;
			if (active !== undefined) {
				setIsPrivacyShieldActive(active);
				if (active) safeLocalStorageSetItem(DENTE_PRIVACY_SHIELD_LOCKED_KEY, "true");
				else safeLocalStorageRemoveItem(DENTE_PRIVACY_SHIELD_LOCKED_KEY);
			}
		});
	}, []);

	useEffect(() => {
		if (typeof window === "undefined") return;
		// Prefer URL #fragment (new QR codes keep pair/pin off HTTP logs & Referer),
		// falling back to ?search for backwards compatibility with older printed QR codes.
		const rawHash = window.location.hash ? window.location.hash.replace(/^#/, "") : "";
		const rawSearch = window.location.search ? window.location.search.replace(/^\?/, "") : "";
		const hashHasPairing =
			rawHash.includes("pair=") ||
			rawHash.includes("token=") ||
			rawHash.includes("pair_pin=") ||
			rawHash.includes("clinic_server=");
		const s = hashHasPairing ? rawHash : rawSearch;
		if (!s) return;
		const params = new URLSearchParams(s);
		const clearPairingUrl = () => {
			if (hashHasPairing) {
				window.history.replaceState({}, document.title, window.location.pathname + window.location.search);
			} else {
				window.history.replaceState({}, document.title, window.location.pathname + window.location.hash);
			}
		};

		const clinicServer = params.get("clinic_server");
		if (clinicServer) {
			const safeOrigin = resolveSafeClinicServerUrl(clinicServer);
			if (safeOrigin) {
				safeLocalStorageSetItem("dente_lan_server_url", safeOrigin, true);
				safeLocalStorageSetItem("dente_active_api_base_url", `${safeOrigin}/api`, true);
			} else {
				clientLogger.warn("[useAppSessionAuth] Blocked untrusted clinic_server parameter:", { clinicServer });
			}
		}

		if (s.includes("pair=") || s.includes("token=")) {
			const token = params.get("pair") || params.get("token");
			if (token) {
				fetch("/api/network/pair/verify", {
					method: "POST",
					headers: { "Content-Type": "application/json" },
					body: JSON.stringify({
						token,
						pin: params.get("pin") || undefined,
						deviceName: "Планшет / телефон у кресла",
					}),
				})
					.then(async (res) => {
						if (!res.ok) {
							throw new Error(`Pairing verification failed (${res.status})`);
						}
						const text = await res.text();
						return parsePairingAuthPayload(text);
					})
					.then((data) => {
						if (data?.ok && data.clinicToken) {
							setApiCacheScope(null);
							clearApiCache();
							safeLocalStorageSetItem(DENTE_CLINIC_TOKEN_KEY, data.clinicToken);
							setClinicAuthed(true);
							if (data.staffToken) {
								safeLocalStorageSetItem(DENTE_STAFF_TOKEN_KEY, data.staffToken);
								setStaffAuthed(true);
							} else {
								safeLocalStorageRemoveItem(DENTE_STAFF_TOKEN_KEY);
								setStaffAuthed(false);
								setShowStaffPinPad(true);
							}
							if (data.role) setSelectedWorkspaceRole?.(data.role);
							clearPairingUrl();
						}
					})
					.catch((err: unknown) => {
						clientLogger.warn("Failed to verify pairing token:", err);
					});
			}
		} else if (s.includes("pair_pin=")) {
			const pin = (params.get("pair_pin") || "").trim();
			const clinicId = (params.get("clinic_id") || "").trim() || undefined;
			const masterIp = (params.get("master_ip") || "").trim();
			const apiPort = (params.get("api_port") || "4100").trim();
			if (/^\d{6}$/.test(pin)) {
				const targetOrigin = masterIp
					? resolveSafeLanPairingOrigin(masterIp, apiPort)
					: null;
				if (masterIp && !targetOrigin) {
					clientLogger.warn("[useAppSessionAuth] Blocked unsafe master_ip/api_port pairing origin:", {
						masterIp,
						apiPort,
					});
					return;
				}
				if (targetOrigin) {
					safeLocalStorageSetItem("dente_lan_server_url", targetOrigin, true);
					safeLocalStorageSetItem("dente_active_api_base_url", `${targetOrigin}/api`, true);
				}
				const endpoint = targetOrigin
					? `${targetOrigin}/api/network/mesh/auto-join/verify`
					: "/api/network/mesh/auto-join/verify";
				const idemKey = generateUuidV7();
				fetch(endpoint, {
					method: "POST",
					headers: {
						"Content-Type": "application/json",
						"Idempotency-Key": idemKey,
					},
					body: JSON.stringify({
						pin,
						...(clinicId ? { organizationId: clinicId } : {}),
						clientName: "Планшет / Рабочее место клиники",
					}),
				})
					.then(async (res) => {
						if (!res.ok) {
							throw new Error(`Auto-join PIN verification failed (${res.status})`);
						}
						const text = await res.text();
						return parsePairingAuthPayload(text);
					})
					.then((data) => {
						const clinicToken = data?.clinicToken || data?.join?.clinicToken;
						if (data?.ok && clinicToken) {
							setApiCacheScope(null);
							clearApiCache();
							safeLocalStorageSetItem(DENTE_CLINIC_TOKEN_KEY, clinicToken);
							if (data?.join?.meshToken) {
								safeLocalStorageSetItem("dente_mesh_token", data.join.meshToken);
							}
							safeLocalStorageRemoveItem(DENTE_STAFF_TOKEN_KEY);
							setClinicAuthed(true);
							setStaffAuthed(false);
							setShowStaffPinPad(true);
							if (data?.join?.assignedRole === "doctor" || data?.join?.assignedRole === "assistant") {
								setSelectedWorkspaceRole?.(data.join.assignedRole);
							}
							clearPairingUrl();
						}
					})
					.catch((err: unknown) => {
						clientLogger.warn("Failed to verify auto-join PIN:", err);
					});
			}
		}
	}, [setSelectedWorkspaceRole]);

	useEffect(() => {
		if (activeStaffUser?.id) {
			const clinicToken = readDenteClinicToken();
			const scopeKey = `${clinicToken ? "clinic" : "demo"}:${activeStaffUser.id}`;
			setApiCacheScope(scopeKey);
		} else if (!staffAuthed || !clinicAuthed) {
			setApiCacheScope(null);
		}
		if (typeof window !== "undefined") {
			window.dispatchEvent(new Event("dente:auth-updated"));
		}
	}, [activeStaffUser?.id, staffAuthed, clinicAuthed]);

	const applyRemoteClinicLogout = useCallback(() => {
		const prevOrgId =
			useAppStore.getState().dashboard?.clinicSettings?.profile?.organizationId ??
			parseCachedStaffUser(getCachedActiveStaffUser())?.organizationId ??
			null;
		setApiCacheScope(null);
		clearApiCache();
		void clearClinicalTemplatesCache();
		clearCatalogEtagCache();
		void clearClinicQueryCache();
		setClinicAuthed(false);
		setStaffAuthed(false);
		setActiveStaffUser(null);
		setIsPrivacyShieldActive(false);
		setIsSessionLocked(false);
		if (typeof window !== "undefined") {
			window.dispatchEvent(new Event("dente:auth-updated"));
		}
		redirectToAuthLogin(prevOrgId);
	}, []);

	const applyRemoteStaffLock = useCallback(() => {
		setApiCacheScope(null);
		clearApiCache();
		void clearClinicalTemplatesCache();
		clearCatalogEtagCache();
		void clearClinicQueryCache();
		setStaffAuthed(false);
		setActiveStaffUser(null);
		setIsSessionLocked(true);
		setShowStaffPinPad(true);
		if (typeof window !== "undefined") {
			window.dispatchEvent(new Event("dente:auth-updated"));
		}
	}, []);

	useEffect(() => {
		if (isDemo || typeof window === "undefined") return;

		const unsubscribeLogout = onCrossTabAuthLogout((payload) => {
			if (payload.reason === "staff_lock") {
				applyRemoteStaffLock();
			} else {
				applyRemoteClinicLogout();
			}
		});

		const unsubscribeStaffSwitch = onCrossTabStaffSwitched((payload) => {
			setApiCacheScope(null);
			clearApiCache();
			void clearClinicalTemplatesCache();
			clearCatalogEtagCache();
			void clearClinicQueryCache();
			const refreshedUser = parseCachedStaffUser(getCachedActiveStaffUser());
			if (refreshedUser && (!payload.nextUserId || refreshedUser.id === payload.nextUserId)) {
				setActiveStaffUser(refreshedUser);
				const roleParsed = staffRoleSchema.safeParse(refreshedUser.role);
				if (roleParsed.success) {
					setSelectedWorkspaceRole?.(roleParsed.data);
				}
			} else {
				applyRemoteStaffLock();
				return;
			}
			window.dispatchEvent(new Event("dente:auth-updated"));
		});

		const unsubscribeBranchSwitch = onCrossTabBranchSwitched((payload) => {
			applyCrossTabBranchSwitchEvent(payload);
		});

		const handleStorageEvent = (e: StorageEvent) => {
			if (e.key === null) {
				applyRemoteClinicLogout();
				return;
			}
			if (e.key === DENTE_CLINIC_TOKEN_KEY && !e.newValue) {
				applyRemoteClinicLogout();
				return;
			}
			if (e.key === DENTE_STAFF_TOKEN_KEY && !e.newValue) {
				applyRemoteStaffLock();
				return;
			}
			if (e.key === "dente_session_locked") {
				if (e.newValue === "true") {
					setIsSessionLocked(true);
				} else if (!e.newValue) {
					setIsSessionLocked(false);
				}
			}
		};
		window.addEventListener("storage", handleStorageEvent);

		return () => {
			unsubscribeLogout();
			unsubscribeStaffSwitch();
			unsubscribeBranchSwitch();
			window.removeEventListener("storage", handleStorageEvent);
		};
	}, [isDemo, applyRemoteClinicLogout, applyRemoteStaffLock, setSelectedWorkspaceRole]);

	const handleLockSession = useCallback(() => {
		safeLocalStorageSetItem("dente_session_locked", "true");
		setIsSessionLocked(true);
	}, []);

	const handleClinicLogout = useCallback(() => {
		const prevStaffId = activeStaffUser?.id ?? null;
		const organizationId =
			activeStaffUser?.organizationId ??
			useAppStore.getState().dashboard?.clinicSettings?.profile?.organizationId ??
			null;
		broadcastAuthLogout({
			reason: "clinic_logout",
			organizationId,
			updatedAt: new Date().toISOString(),
		});
		setApiCacheScope(null);
		clearApiCache();
		void clearClinicalTemplatesCache();
		clearCatalogEtagCache();
		safeLocalStorageRemoveItem(DENTE_CLINIC_TOKEN_KEY);
		safeLocalStorageRemoveItem(DENTE_STAFF_TOKEN_KEY);
		safeLocalStorageRemoveItem(DENTE_PRIVACY_SHIELD_LOCKED_KEY);
		safeLocalStorageRemoveItem("dente_session_locked");
		setClinicAuthed(false);
		setStaffAuthed(false);
		setActiveStaffUser(null);
		setIsPrivacyShieldActive(false);
		setIsSessionLocked(false);
		void executeStaffLogoutBarrier({ organizationId, prevStaffId }).catch((err: unknown) => {
			clientLogger.warn("[useAppSessionAuth] executeStaffLogoutBarrier failed during clinic logout:", err);
		});
		if (typeof window !== "undefined") {
			window.dispatchEvent(new Event("dente:auth-updated"));
		}
		redirectToAuthLogin(organizationId);
	}, [activeStaffUser?.id, activeStaffUser?.organizationId]);

	const handleFullStaffLock = useCallback(() => {
		const prevStaffId = activeStaffUser?.id ?? null;
		const organizationId =
			activeStaffUser?.organizationId ??
			useAppStore.getState().dashboard?.clinicSettings?.profile?.organizationId ??
			null;
		broadcastAuthLogout({
			reason: "staff_lock",
			organizationId,
			updatedAt: new Date().toISOString(),
		});
		setApiCacheScope(null);
		clearApiCache();
		void clearClinicalTemplatesCache();
		clearCatalogEtagCache();
		safeLocalStorageSetItem("dente_session_locked", "true");
		safeLocalStorageRemoveItem(DENTE_STAFF_TOKEN_KEY);
		setStaffAuthed(false);
		setActiveStaffUser(null);
		setIsSessionLocked(true);
		setShowStaffPinPad(true);
		void executeStaffLogoutBarrier({
			organizationId,
			prevStaffId,
			preserveClinicToken: true,
			skipRouteRedirect: true,
		}).catch((err: unknown) => {
			clientLogger.warn("[useAppSessionAuth] executeStaffLogoutBarrier failed during staff lock:", err);
		});
		if (typeof window !== "undefined") {
			window.dispatchEvent(new Event("dente:auth-updated"));
		}
	}, [activeStaffUser?.id, activeStaffUser?.organizationId]);

	return {
		clinicAuthed, setClinicAuthed,
		staffAuthed, setStaffAuthed,
		activeStaffUser, setActiveStaffUser,
		showStaffPinPad, setShowStaffPinPad,
		isSessionLocked, setIsSessionLocked,
		isPrivacyShieldActive, setIsPrivacyShieldActive,
		handleLockSession, handleClinicLogout, handleFullStaffLock,
	};
}
