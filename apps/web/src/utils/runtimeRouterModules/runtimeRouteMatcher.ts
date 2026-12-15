/**
 * DENTE CRM — Runtime Route Matcher (Layer 1)
 *
 * Pure route, hash, URL and role permission matching engine.
 * Free of side-effects.
 */

import type { StaffRole } from "@dental/shared";
import {
	parseCbctStudioRoute,
	parseCephStudioRoute,
} from "./auxStudioRouteParsers.js";

export { parseCbctStudioRoute, parseCephStudioRoute };
import {
	type AppView,
	type FilteredAppViewsOptions,
	appViews,
	getFilteredAppViews,
	getFallbackAppView,
} from "../routeUtils.js";
import type {
	RuntimeRouteMatch,
} from "./runtimeRouterTypes.js";

/**
 * Validates whether the given staff role is permitted to access the requested view.
 */
export function validateRouteRoleAccess(
	route: AppView,
	role?: StaffRole,
	options?: FilteredAppViewsOptions,
): boolean {
	if (!role) return true;
	const allowed = getFilteredAppViews(role, options);
	return allowed.includes(route);
}

/**
 * Resolves alias routes (e.g. #emk -> visit, #sanpin -> scanner, etc.) to canonical AppView.
 */
export function normalizeRouteToken(rawToken: string): AppView {
	const cleaned = rawToken.toLowerCase().trim();
	if (cleaned === "emk" || cleaned === "visits") return "visit";
	if (cleaned === "sanpin" || cleaned === "sterilization") return "scanner";
	if (cleaned === "cmo") return "analytics";
	if (cleaned === "telephony") return "communications";
	if (cleaned === "lab-orders" || cleaned === "lab_orders") return "lab";
	if (cleaned === "invoices") return "finance";
	if (cleaned === "radiology" || cleaned === "ct" || cleaned === "cbct") return "imaging";

	return (appViews as readonly string[]).includes(cleaned)
		? (cleaned as AppView)
		: "shift";
}

/**
 * Matches an input URL or location hash to an authoritative RuntimeRouteMatch.
 */
export function matchRuntimeRoute(rawUrlOrHash?: string, userRole?: StaffRole): RuntimeRouteMatch {
	let raw = rawUrlOrHash;
	if (raw === undefined && typeof window !== "undefined") {
		raw = window.location.hash || window.location.pathname;
	}
	const safeRaw = raw || "#shift";

	const [hashBeforeQuery, queryString] = safeRaw.replace(/^#\/?/, "").split("?");
	const parts = (hashBeforeQuery ?? "").split("/").filter(Boolean);
	const primaryToken = parts[0] || "shift";
	const subPath = parts.slice(1).join("/") || undefined;

	const queryParams: Record<string, string> = {};
	if (queryString) {
		const searchParams = new URLSearchParams(queryString);
		for (const [key, val] of searchParams.entries()) {
			queryParams[key] = val;
		}
	}

	const route = normalizeRouteToken(primaryToken);
	const isAllowed = validateRouteRoleAccess(route, userRole);
	const fallbackRoute = isAllowed ? undefined : (userRole ? getFallbackAppView(userRole) : "shift");

	return {
		route: isAllowed ? route : (fallbackRoute ?? "shift"),
		rawHash: safeRaw,
		subPath,
		queryParams,
		isAllowed,
		userRole,
		fallbackRoute,
	};
}
