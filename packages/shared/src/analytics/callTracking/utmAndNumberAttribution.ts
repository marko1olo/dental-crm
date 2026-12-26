/**
 * packages/shared/src/analytics/callTracking/utmAndNumberAttribution.ts
 *
 * UTM Parameters Resolution, Query Parsing & Patient Attribution Presets.
 */

import type { UtmParameters } from "./types.js";

// ─── 1. UTM PARSER UTILITY ───────────────────────────────────────────────────

/**
 * Parses UTM parameters from full URL or query string safely.
 */
export function parseUtmFromUrl(urlOrQuery: string): UtmParameters {
	if (!urlOrQuery || typeof urlOrQuery !== "string") {
		return {
			utm_source: "",
			utm_medium: "",
			utm_campaign: "",
			utm_content: "",
			utm_term: "",
			referrer: "",
			landingPage: "",
		};
	}

	let queryPart = urlOrQuery.trim();
	let landingPage = "";

	if (queryPart.startsWith("http://") || queryPart.startsWith("https://")) {
		if (typeof URL.canParse === "function" && !URL.canParse(queryPart)) {
			return {
				utm_source: "",
				utm_medium: "",
				utm_campaign: "",
				utm_content: "",
				utm_term: "",
				referrer: "",
				landingPage: "",
			};
		}
		const parsedUrl = new URL(queryPart);
		queryPart = parsedUrl.search;
		landingPage = parsedUrl.pathname;
	} else if (queryPart.includes("?")) {
		const parts = queryPart.split("?");
		landingPage = parts[0] ?? "";
		queryPart = `?${parts[1] ?? ""}`;
	} else if (!queryPart.startsWith("?")) {
		queryPart = `?${queryPart}`;
	}

	const params = new URLSearchParams(queryPart);

	return {
		utm_source: params.get("utm_source")?.trim() || "",
		utm_medium: params.get("utm_medium")?.trim() || "",
		utm_campaign: params.get("utm_campaign")?.trim() || "",
		utm_content: params.get("utm_content")?.trim() || "",
		utm_term: params.get("utm_term")?.trim() || "",
		referrer: params.get("ref")?.trim() || params.get("referrer")?.trim() || "",
		landingPage,
	};
}
