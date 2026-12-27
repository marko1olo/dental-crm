/**
 * appRoutingHelpers.ts — Реэкспорты и вспомогательные функции URL-маршрутизации.
 * Заменяет прежние 125 standalone-токенов единым SSOT (`routeResolver.ts`),
 * сохраняя рабочее место смонтированным на любом URL-маршруте.
 */

import { parseTopLevelSurface, resolveClinicRoute } from "../router/routeResolver.js";
import type { StaffRole } from "../store/appStoreModules/types.js";
import type { ClinicMode } from "../store/settings/clinicModeSlice.js";
import { isDemoHostActive } from "../utils/demoModeModules/predicates.js";

export function hasLocationToken(
	customSearch: string,
	customHash: string,
	tokens: readonly string[],
): boolean {
	const search = customSearch.toLowerCase();
	const hash = customHash.toLowerCase();
	const hashToken = extractHashRouteToken(hash);
	const params = new URLSearchParams(search.startsWith("?") ? search.slice(1) : search);
	const stand = params.get("stand")?.toLowerCase() || params.get("standalone")?.toLowerCase() || "";

	return tokens.some((rawToken) => {
		const token = rawToken.toLowerCase();
		if (token.includes("=")) {
			const [k, v] = token.split("=");
			return (k && params.get(k)?.toLowerCase() === v) || hash.includes(token);
		}
		if (hashToken === token || stand === token) return true;
		const flag = params.get(token)?.toLowerCase();
		return flag === "1" || flag === "true" || flag === "studio" || flag === "direct";
	});
}

export type DemoEntryPreset = "implant" | "ortho" | "therapy";
export type DemoEntryScale = "solo" | "clinic";

export interface DemoEntryParams {
	readonly demoRoleKey: string;
	readonly workspaceRole: StaffRole;
	readonly clinicMode: Extract<ClinicMode, "solo_doctor" | "small_clinic">;
	readonly preset: DemoEntryPreset | null;
	readonly scale: DemoEntryScale;
}

export function isDemoUrlActive(
	customSearch?: string,
	customHostname?: string,
	customHash?: string,
): boolean {
	if (
		typeof window === "undefined" &&
		customSearch === undefined &&
		customHostname === undefined &&
		customHash === undefined
	) {
		return false;
	}
	const search = customSearch ?? (typeof window !== "undefined" ? window.location.search : "");
	const hostname =
		customHostname ?? (typeof window !== "undefined" ? window.location.hostname : "");
	const hash = customHash ?? (typeof window !== "undefined" ? window.location.hash : "");

	const params = new URLSearchParams(search.startsWith("?") ? search.slice(1) : search);
	const rawHash = hash.startsWith("#") ? hash.slice(1) : hash;
	const hashQueryIdx = rawHash.indexOf("?");
	const hashPath = (hashQueryIdx >= 0 ? rawHash.slice(0, hashQueryIdx) : rawHash)
		.trim()
		.toLowerCase();
	const hashParams =
		hashQueryIdx >= 0 ? new URLSearchParams(rawHash.slice(hashQueryIdx + 1)) : new URLSearchParams();

	if (
		params.get("demo") === "false" ||
		params.get("showcase") === "false" ||
		hashParams.get("demo") === "false" ||
		hashParams.get("showcase") === "false"
	) {
		return false;
	}

	if (isDemoHostActive(hostname)) return true;

	const isTrueFlag = (val: string | null): boolean => val === "1" || val === "true";
	if (
		isTrueFlag(params.get("demo")) ||
		isTrueFlag(params.get("showcase")) ||
		isTrueFlag(hashParams.get("demo")) ||
		isTrueFlag(hashParams.get("showcase"))
	) {
		return true;
	}
	return hashPath === "demo" || hashPath === "/demo" || hashPath.startsWith("/demo/");
}

function normalizeDemoPreset(raw: string | null): DemoEntryPreset | null {
	const cleaned = (raw ?? "").trim().toLowerCase();
	if (cleaned === "implant" || cleaned === "ortho" || cleaned === "therapy") {
		return cleaned;
	}
	return null;
}

function normalizeDemoScale(raw: string | null): DemoEntryScale | null {
	const cleaned = (raw ?? "").trim().toLowerCase();
	if (cleaned === "solo" || cleaned === "solo_doctor" || cleaned === "1-3") {
		return "solo";
	}
	if (cleaned === "clinic" || cleaned === "clinic_5" || cleaned === "small_clinic") {
		return "clinic";
	}
	return null;
}

function resolveDoctorProfileKeyByPreset(preset: DemoEntryPreset | null): string {
	if (preset === "implant") return "surgeon";
	if (preset === "ortho") return "orthodontist";
	return "therapist";
}

export function getExplicitDemoScaleClinicMode(
	rawSearch?: string,
): Extract<ClinicMode, "solo_doctor" | "small_clinic"> | null {
	const search =
		rawSearch ?? (typeof window !== "undefined" ? window.location.search : "");
	const clean = search.startsWith("?") ? search.slice(1) : search;
	if (!clean.trim()) return null;
	const params = new URLSearchParams(clean);
	const scale = normalizeDemoScale(params.get("scale"));
	if (!scale) return null;
	return scale === "solo" ? "solo_doctor" : "small_clinic";
}

/**
 * Разбирает URL-параметры Zero-Gate входа с сайта (`?role=&scale=&preset=`)
 * в профиль роли и масштаб клиники (`solo_doctor` vs `small_clinic`).
 */
export function parseDemoEntryParams(rawSearch: string): DemoEntryParams | null {
	const search = rawSearch.startsWith("?") ? rawSearch.slice(1) : rawSearch;
	if (!search.trim()) return null;
	const params = new URLSearchParams(search);
	const rawRole = (params.get("role") ?? "").trim().toLowerCase();
	const explicitScale = normalizeDemoScale(params.get("scale"));
	const preset = normalizeDemoPreset(params.get("preset"));

	if (!rawRole && !explicitScale && !preset) {
		return null;
	}

	if (rawRole === "solo_doctor") {
		const scale: DemoEntryScale = explicitScale ?? "solo";
		return {
			demoRoleKey: resolveDoctorProfileKeyByPreset(preset),
			workspaceRole: "doctor",
			clinicMode: scale === "solo" ? "solo_doctor" : "small_clinic",
			preset,
			scale,
		};
	}

	if (rawRole === "owner" || rawRole === "head_doctor") {
		const scale: DemoEntryScale = explicitScale ?? "clinic";
		return {
			demoRoleKey: "owner",
			workspaceRole: "owner",
			clinicMode: scale === "solo" ? "solo_doctor" : "small_clinic",
			preset,
			scale,
		};
	}

	if (rawRole === "admin" || rawRole === "administrator" || rawRole === "registrar") {
		const scale: DemoEntryScale = explicitScale ?? "clinic";
		return {
			demoRoleKey: "admin",
			workspaceRole: "administrator",
			clinicMode: scale === "solo" ? "solo_doctor" : "small_clinic",
			preset,
			scale,
		};
	}

	if (rawRole === "curator") {
		const scale: DemoEntryScale = explicitScale ?? "clinic";
		return {
			demoRoleKey: "owner",
			workspaceRole: "curator",
			clinicMode: scale === "solo" ? "solo_doctor" : "small_clinic",
			preset,
			scale,
		};
	}

	if (rawRole === "assistant") {
		const scale: DemoEntryScale = explicitScale ?? "clinic";
		return {
			demoRoleKey: resolveDoctorProfileKeyByPreset(preset),
			workspaceRole: "assistant",
			clinicMode: scale === "solo" ? "solo_doctor" : "small_clinic",
			preset,
			scale,
		};
	}

	if (
		rawRole === "therapist" ||
		rawRole === "orthopedist" ||
		rawRole === "orthodontist" ||
		rawRole === "surgeon"
	) {
		const scale: DemoEntryScale = explicitScale ?? "clinic";
		return {
			demoRoleKey: rawRole,
			workspaceRole: "doctor",
			clinicMode: scale === "solo" ? "solo_doctor" : "small_clinic",
			preset,
			scale,
		};
	}

	if (rawRole === "doctor" || (!rawRole && (explicitScale || preset))) {
		const scale: DemoEntryScale = explicitScale ?? "solo";
		return {
			demoRoleKey: resolveDoctorProfileKeyByPreset(preset),
			workspaceRole: "doctor",
			clinicMode: scale === "solo" ? "solo_doctor" : "small_clinic",
			preset,
			scale,
		};
	}

	return null;
}

export function isCbctDirectActive(customSearch?: string, customHash?: string): boolean {
	const surface = parseTopLevelSurface({ search: customSearch, hash: customHash });
	return surface.surface === "aux_display" && surface.kind === "cbct_direct";
}

export function isCbctTunerActive(customSearch?: string, customHash?: string): boolean {
	const surface = parseTopLevelSurface({ search: customSearch, hash: customHash });
	return surface.surface === "aux_display" && surface.kind === "cbct_tuner";
}

export function extractHashRouteToken(rawHash: string): string {
	const cleaned = rawHash.startsWith("#") ? rawHash.slice(1) : rawHash;
	const qIndex = cleaned.indexOf("?");
	const aIndex = cleaned.indexOf("&");
	const splitAt = qIndex >= 0 ? qIndex : aIndex;
	const beforeQuery = splitAt >= 0 ? cleaned.slice(0, splitAt) : cleaned;
	const slashIndex = beforeQuery.indexOf("/");
	const token = slashIndex >= 0 ? beforeQuery.slice(0, slashIndex) : beforeQuery;
	return token.replace(/^\/+/, "").toLowerCase();
}

export function isStandalonePatientCardActive(customSearch?: string, customHash?: string): boolean {
	if (typeof window === "undefined" && customSearch === undefined && customHash === undefined) {
		return false;
	}
	const s = customSearch ?? (typeof window !== "undefined" ? window.location.search : "");
	const h = customHash ?? (typeof window !== "undefined" ? window.location.hash : "");
	return resolveClinicRoute(s, h).studio?.kind === "patient_card";
}
