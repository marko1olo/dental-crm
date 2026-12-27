import { createRequire } from "node:module";
import path from "node:path";
import { createApiLogger, safeLogError } from "../observability/logger.js";

const require = createRequire(import.meta.url);
const logger = createApiLogger("appVersion");

const UNKNOWN_VERSION = "0.0.0-unknown";

let cachedAppVersion: string | null = null;

function extractVersionString(candidate: unknown): string | null {
	if (!candidate || typeof candidate !== "object" || Array.isArray(candidate)) {
		return null;
	}
	if (!("version" in candidate) || typeof candidate.version !== "string") {
		return null;
	}
	const trimmed = candidate.version.trim();
	return trimmed.length > 0 ? trimmed : null;
}

/**
 * Reads `@dental/api` version once from `package.json` via Node's JSON loader
 * (works in `tsx`, compiled `dist/`, and staged Electron `resources/api/`).
 * Fails safely with logged warning instead of returning a hardcoded fake version.
 */
export function getApiAppVersion(
	options: { readonly forceReload?: boolean | undefined } = {},
): string {
	if (!options.forceReload && cachedAppVersion !== null) {
		return cachedAppVersion;
	}

	const candidates = [
		"../../package.json",
		path.resolve(process.cwd(), "package.json"),
		path.resolve(process.cwd(), "apps", "api", "package.json"),
	];

	for (const candidate of candidates) {
		try {
			const loaded: unknown = require(candidate);
			const version = extractVersionString(loaded);
			if (version) {
				cachedAppVersion = version;
				return version;
			}
		} catch (err: unknown) {
			logger.debug(
				{ err: safeLogError(err), candidate },
				"Could not read API package.json version from candidate path",
			);
		}
	}

	logger.warn("Unable to resolve @dental/api version from package.json candidates");
	cachedAppVersion = UNKNOWN_VERSION;
	return cachedAppVersion;
}

export function resetApiAppVersionCacheForTests(): void {
	cachedAppVersion = null;
}
