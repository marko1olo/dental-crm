/**
 * DENTE Dental CRM — Application Session & Auth State Hook (Layer 3)
 * Mandate 8b (Layer 3 Hooks), Mandate 8e (Doctor Autonomy).
 */

import { useCallback, useEffect, useState } from "react";
import type { AppSessionAuthState } from "./appStateTypes";
import type { StaffUser } from "../components/auth/staffPinPad/staffPinPadTypes";
import type { StaffRole } from "../store/appStoreModules/types";
import { isDemoUrlActive } from "./appRoutingHelpers";
import { clearOfflineClinicCaches, getCachedActiveStaffUser } from "../lib/offlineStorage";
import { clearApiCache, setApiCacheScope } from "../lib/apiCache/index";
import { clearClinicQueryCache } from "../lib/queryClient";
import { clearCatalogEtagCache } from "../lib/query/index";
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
import { logger } from "../utils/logger";
import { onClinicEvent } from "../lib/clinicEventBus";
import { navigateClinicHash } from "../router/hashRouteBus";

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

function parsePairingAuthPayload(rawText: string): PairingAuthResponse | null {
	if (!rawText.trim()) {
		return null;
	}
	const parsed: unknown = JSON.parse(rawText);
	if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
		return null;
	}
	const inner = Reflect.get(parsed, "data");
	const source =
		typeof inner === "object" && inner !== null && !Array.isArray(inner)
			? inner
			: parsed;
	const joinRaw = Reflect.get(source, "join");
	const join =
		typeof joinRaw === "object" && joinRaw !== null && !Array.isArray(joinRaw)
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
	const roleRaw = Reflect.get(source, "role");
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
		...(typeof roleRaw === "string" ? { role: roleRaw as StaffRole } : {}),
		...(join ? { join } : {}),
	};
}

export function useAppSessionAuth(setSelectedWorkspaceRole?: (r: StaffRole) => void): AppSessionAuthState {
	const isDemo = isDemoUrlActive();
	const [clinicAuthed, setClinicAuthed] = useState<boolean>(() => isDemo || Boolean(readDenteClinicToken()));
	const [staffAuthed, setStaffAuthed] = useState<boolean>(() => isDemo || Boolean(readDenteStaffToken()));
	const [activeStaffUser, setActiveStaffUser] = useState<StaffUser | null>(() => {
		if (isDemo || !readDenteStaffToken()) return null;
		const cached = getCachedActiveStaffUser();
		if (
			cached &&
			typeof cached === "object" &&
			"role" in cached &&
			typeof cached.role === "string"
		) {
			return cached as StaffUser;
		}
		return null;
	});
	const [showStaffPinPad, setShowStaffPinPad] = useState<boolean>(false);
	const [isSessionLocked, setIsSessionLocked] = useState<boolean>(
		() => typeof window !== "undefined" && safeLocalStorageGetItem("dente_session_locked") === "true",
	);
	const [isPrivacyShieldActive, setIsPrivacyShieldActive] = useState<boolean>(
		() => typeof window !== "undefined" && safeLocalStorageGetItem(DENTE_PRIVACY_SHIELD_LOCKED_KEY) === "true",
	);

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
		const s = window.location.search || "";
		if (!s) return;
		const params = new URLSearchParams(s);

		const clinicServer = params.get("clinic_server");
		if (clinicServer && /^https?:\/\//i.test(clinicServer)) {
			const normalized = clinicServer.replace(/\/+$/, "");
			safeLocalStorageSetItem("dente_lan_server_url", normalized, true);
			safeLocalStorageSetItem("dente_active_api_base_url", `${normalized}/api`, true);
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
						deviceName: "Mobile / Tablet at chair",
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
							window.history.replaceState({}, document.title, window.location.pathname + window.location.hash);
						}
					})
					.catch((err: unknown) => {
						logger.warn("Failed to verify pairing token:", err);
					});
			}
		} else if (s.includes("pair_pin=")) {
			const pin = (params.get("pair_pin") || "").trim();
			const clinicId = (params.get("clinic_id") || "").trim() || undefined;
			const masterIp = (params.get("master_ip") || "").trim();
			const apiPort = (params.get("api_port") || "4100").trim();
			if (/^\d{6}$/.test(pin)) {
				const targetOrigin =
					masterIp && /^(\d{1,3}\.){3}\d{1,3}$/.test(masterIp)
						? `http://${masterIp}:${apiPort}`
						: "";
				if (targetOrigin) {
					safeLocalStorageSetItem("dente_lan_server_url", targetOrigin, true);
					safeLocalStorageSetItem("dente_active_api_base_url", `${targetOrigin}/api`, true);
				}
				const endpoint = targetOrigin
					? `${targetOrigin}/api/network/mesh/auto-join/verify`
					: "/api/network/mesh/auto-join/verify";
				const idemKey = typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
					? crypto.randomUUID()
					: undefined;
				fetch(endpoint, {
					method: "POST",
					headers: {
						"Content-Type": "application/json",
						...(idemKey ? { "Idempotency-Key": idemKey } : {}),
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
							window.history.replaceState({}, document.title, window.location.pathname + window.location.hash);
						}
					})
					.catch((err: unknown) => {
						logger.warn("Failed to verify auto-join PIN:", err);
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

	const handleLockSession = useCallback(() => {
		safeLocalStorageSetItem("dente_session_locked", "true");
		setIsSessionLocked(true);
	}, []);

	const handleClinicLogout = useCallback(() => {
		clearOfflineClinicCaches();
		setApiCacheScope(null);
		clearApiCache();
		clearCatalogEtagCache();
		void clearClinicQueryCache();
		safeLocalStorageRemoveItem(DENTE_CLINIC_TOKEN_KEY);
		safeLocalStorageRemoveItem(DENTE_STAFF_TOKEN_KEY);
		safeLocalStorageRemoveItem(DENTE_PRIVACY_SHIELD_LOCKED_KEY);
		safeLocalStorageRemoveItem("dente_session_locked");
		setClinicAuthed(false);
		setStaffAuthed(false);
		setActiveStaffUser(null);
		setIsPrivacyShieldActive(false);
		setIsSessionLocked(false);
		if (typeof window !== "undefined") {
			window.dispatchEvent(new Event("dente:auth-updated"));
		}
		navigateClinicHash("#/auth/login");
	}, []);

	const handleFullStaffLock = useCallback(() => {
		setApiCacheScope(null);
		clearApiCache();
		clearCatalogEtagCache();
		void clearClinicQueryCache();
		safeLocalStorageSetItem("dente_session_locked", "true");
		safeLocalStorageRemoveItem(DENTE_STAFF_TOKEN_KEY);
		setStaffAuthed(false);
		setActiveStaffUser(null);
		setIsSessionLocked(true);
		setShowStaffPinPad(true);
	}, []);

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
