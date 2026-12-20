import { clientLogger } from "../logger.js";
import type {
	CbctStudioRouteParams,
	CephStudioRouteParams,
} from "./runtimeRouterTypes.js";

/**
 * Authoritatively parses whether the current window/URL is directed to the standalone
 * CBCT Radiology Studio Cockpit (/cbct-studio or ?view=cbct-studio).
 */
export function parseCbctStudioRoute(
	targetUrl?: string | Location | { pathname?: string; search?: string; hash?: string },
): CbctStudioRouteParams {
	if (typeof window === "undefined" && !targetUrl) {
		return { isCbctStudio: false };
	}

	let pathname = "";
	let search = "";
	let hash = "";

	if (typeof targetUrl === "string") {
		try {
			const parsed = new URL(targetUrl, "http://localhost");
			pathname = parsed.pathname;
			search = parsed.search;
			hash = parsed.hash;
		} catch (err: unknown) {
			clientLogger.debug("[runtimeRouteMatcher] Fallback to raw targetUrl:", err);
			pathname = targetUrl;
		}
	} else if (targetUrl) {
		pathname = targetUrl.pathname || "";
		search = targetUrl.search || "";
		hash = targetUrl.hash || "";
	} else if (typeof window !== "undefined") {
		pathname = window.location.pathname || "";
		search = window.location.search || "";
		hash = window.location.hash || "";
	}

	const searchParams = new URLSearchParams(search);
	const hashClean = hash.replace(/^#\/?/, "");
	const hashParams = new URLSearchParams(hashClean.includes("?") ? hashClean.slice(hashClean.indexOf("?")) : "");

	const isPathMatch =
		pathname === "/cbct-studio" ||
		pathname.startsWith("/cbct-studio/") ||
		pathname === "/cbct" ||
		pathname.startsWith("/cbct/");

	const isSearchMatch =
		searchParams.get("view") === "cbct-studio" ||
		searchParams.get("view") === "cbct" ||
		searchParams.get("cbct") === "studio" ||
		searchParams.get("cbct") === "standalone" ||
		searchParams.get("cbct") === "demo" ||
		searchParams.get("cbct") === "1";

	const isHashMatch =
		hashClean === "cbct-studio" ||
		hashClean.startsWith("cbct-studio?") ||
		hashClean.startsWith("cbct-studio/") ||
		hashParams.get("view") === "cbct-studio";

	const isCbctStudio = isPathMatch || isSearchMatch || isHashMatch;

	const studyId =
		searchParams.get("studyId") ||
		searchParams.get("study_id") ||
		hashParams.get("studyId") ||
		undefined;

	const patientId =
		searchParams.get("patientId") ||
		searchParams.get("patient_id") ||
		hashParams.get("patientId") ||
		undefined;

	const patientName =
		searchParams.get("patientName") ||
		searchParams.get("patient_name") ||
		hashParams.get("patientName") ||
		undefined;

	const mode =
		searchParams.get("mode") ||
		hashParams.get("mode") ||
		undefined;

	const isDemo =
		searchParams.get("demo") === "true" ||
		searchParams.get("cbct") === "demo" ||
		searchParams.get("cbct") === "1" ||
		hashClean.includes("demo") ||
		undefined;

	return {
		isCbctStudio,
		studyId,
		patientId,
		patientName,
		mode,
		isDemo,
	};
}

/**
 * Authoritatively parses whether the current window/URL is directed to the standalone
 * Cephalometric TRG Studio (/radiology/ceph-studio, /ceph-studio or ?view=ceph-studio).
 */
export function parseCephStudioRoute(targetUrl?: string | Location): CephStudioRouteParams {
	if (typeof window === "undefined" && !targetUrl) {
		return { isCephStudio: false };
	}

	let pathname = "";
	let search = "";
	let hash = "";

	if (typeof targetUrl === "string") {
		try {
			const parsed = new URL(targetUrl, "http://localhost");
			pathname = parsed.pathname;
			search = parsed.search;
			hash = parsed.hash;
		} catch (err: unknown) {
			clientLogger.debug("[runtimeRouteMatcher] Fallback to raw targetUrl:", err);
			pathname = targetUrl;
		}
	} else if (targetUrl) {
		pathname = targetUrl.pathname || "";
		search = targetUrl.search || "";
		hash = targetUrl.hash || "";
	} else if (typeof window !== "undefined") {
		pathname = window.location.pathname || "";
		search = window.location.search || "";
		hash = window.location.hash || "";
	}

	const searchParams = new URLSearchParams(search);
	const hashClean = hash.replace(/^#\/?/, "");
	const hashParams = new URLSearchParams(hashClean.includes("?") ? hashClean.slice(hashClean.indexOf("?")) : "");

	const isPathMatch =
		pathname === "/ceph-studio" ||
		pathname.startsWith("/ceph-studio/") ||
		pathname === "/radiology/ceph-studio" ||
		pathname.startsWith("/radiology/ceph-studio/") ||
		pathname === "/ceph" ||
		pathname.startsWith("/ceph/");

	const isSearchMatch =
		searchParams.get("view") === "ceph-studio" ||
		searchParams.get("view") === "ceph" ||
		searchParams.get("ceph") === "studio" ||
		searchParams.get("ceph") === "standalone";

	const isHashMatch =
		hashClean === "ceph" ||
		hashClean.startsWith("ceph?") ||
		hashClean.startsWith("ceph/") ||
		hashClean === "ceph-studio" ||
		hashClean.startsWith("ceph-studio?") ||
		hashClean.startsWith("ceph-studio/") ||
		hashClean === "radiology/ceph-studio" ||
		hashParams.get("view") === "ceph-studio" ||
		hashParams.get("view") === "ceph";

	const isCephStudio = isPathMatch || isSearchMatch || isHashMatch;

	const patientId =
		searchParams.get("patientId") ||
		searchParams.get("patient_id") ||
		hashParams.get("patientId") ||
		undefined;

	const patientName =
		searchParams.get("patientName") ||
		searchParams.get("patient_name") ||
		hashParams.get("patientName") ||
		undefined;

	const imageUrl =
		searchParams.get("imageUrl") ||
		searchParams.get("image_url") ||
		hashParams.get("imageUrl") ||
		undefined;

	const mode =
		searchParams.get("mode") ||
		hashParams.get("mode") ||
		undefined;

	const isDemo =
		searchParams.get("demo") === "true" ||
		searchParams.get("ceph") === "demo" ||
		hashClean.includes("demo") ||
		undefined;

	const demoMode =
		searchParams.get("patientDemo") === "true" ||
		hashParams.get("patientDemo") === "true" ||
		undefined;

	return {
		isCephStudio,
		patientId,
		patientName,
		imageUrl,
		mode,
		isDemo,
		demoMode,
	};
}
