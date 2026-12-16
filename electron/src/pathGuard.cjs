/**
 * DENTE Desktop — path & protocol-URL guard (E4a / S9-2)
 *
 * Custom protocol URLs (dental-dicom://, dente-ct://) arrive from the OS: any
 * browser or application can open them. Nothing from such a URL may be trusted:
 * - parameters are restricted to a whitelist (exe/exePath are never accepted);
 * - file paths must normalize inside one of the allowed study roots
 *   (userDataDir / user Downloads — the roots CT studies are scanned from);
 * - UNC and device-namespace paths are rejected outright.
 */

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

/** Parameters a protocol URL may carry; anything else rejects the whole URL. exe/exePath are deliberately absent. */
const PROTOCOL_ALLOWED_PARAM_NAMES = new Set(["viewer", "viewerId", "path", "studyPath"]);

const PROTOCOL_SCHEMES = new Set(["dental-dicom:", "dente-ct:"]);

function isUrlEncodedTraversal(candidate) {
	return /%(?:2e|2f|5c)/i.test(candidate);
}

function isUncOrDevicePath(candidate) {
	return /^\\\\/.test(candidate);
}

function containedWithin(rootResolved, targetResolved) {
	if (rootResolved === targetResolved) return true;
	const rel = path.relative(rootResolved, targetResolved);
	return rel !== ".." && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel);
}

function foldCase(p) {
	return process.platform === "win32" ? p.toLowerCase() : p;
}

function safeRealpath(p) {
	try {
		return fs.realpathSync(p);
	} catch {
		return null;
	}
}

/**
 * Verdict for a candidate study path against allowed roots.
 * Accepts already-URL-decoded values (URLSearchParams output). Returns
 * { allowed: true, resolvedPath } or { allowed: false, reason }.
 */
function isPathAllowed(candidatePath, allowedRoots) {
	if (typeof candidatePath !== "string" || !candidatePath.trim()) {
		return { allowed: false, reason: "empty_path" };
	}
	const trimmed = candidatePath.trim();
	if (isUrlEncodedTraversal(trimmed)) {
		return { allowed: false, reason: "url_encoded_traversal" };
	}
	if (isUncOrDevicePath(trimmed)) {
		return { allowed: false, reason: "unc_or_device_path" };
	}
	const roots = (Array.isArray(allowedRoots) ? allowedRoots : []).filter(
		(root) => typeof root === "string" && root.trim(),
	);
	if (!roots.length) {
		return { allowed: false, reason: "no_allowed_roots" };
	}

	const resolved = path.resolve(trimmed);
	for (const root of roots) {
		const resolvedRoot = path.resolve(root.trim());
		if (!containedWithin(foldCase(resolvedRoot), foldCase(resolved))) continue;
		// Lexical containment is not enough: resolve symlinks so a link inside the
		// root pointing outside is caught. Missing paths are re-checked later by the
		// caller's existsSync, so a failed realpath only skips this extra check.
		const realRoot = safeRealpath(resolvedRoot);
		const realCandidate = safeRealpath(resolved);
		if (realRoot && realCandidate && !containedWithin(foldCase(realRoot), foldCase(realCandidate))) continue;
		return { allowed: true, resolvedPath: resolved };
	}
	return { allowed: false, reason: "outside_allowed_roots" };
}

/**
 * Parses a custom protocol URL against the parameter whitelist.
 * Returns { ok: true, params: { viewerId, studyPath } } or { ok: false, reason }.
 */
function parseProtocolViewerParams(urlStr) {
	if (typeof urlStr !== "string" || !urlStr.trim()) {
		return { ok: false, reason: "invalid_url" };
	}
	let parsed;
	try {
		parsed = new URL(urlStr.trim());
	} catch {
		return { ok: false, reason: "unparseable_url" };
	}
	if (!PROTOCOL_SCHEMES.has(parsed.protocol)) {
		return { ok: false, reason: "unsupported_scheme" };
	}
	const params = {};
	for (const [key, value] of parsed.searchParams) {
		if (!PROTOCOL_ALLOWED_PARAM_NAMES.has(key)) {
			return { ok: false, reason: `disallowed_param:${key}` };
		}
		params[key] = value;
	}
	if (isUrlEncodedTraversal(Object.values(params).join("\n"))) {
		return { ok: false, reason: "url_encoded_traversal" };
	}
	return {
		ok: true,
		params: {
			viewerId: params.viewer || params.viewerId || undefined,
			studyPath: params.path || params.studyPath || undefined,
		},
	};
}

/** Allowed study roots from existing local PACS/data locations: userDataDir and the user Downloads folder. */
function getAllowedStudyRoots(userDataDir) {
	const roots = [];
	if (userDataDir && typeof userDataDir === "string" && userDataDir.trim()) {
		roots.push(path.resolve(userDataDir.trim()));
	}
	roots.push(path.join(os.homedir(), "Downloads"));
	return roots;
}

module.exports = {
	PROTOCOL_ALLOWED_PARAM_NAMES,
	getAllowedStudyRoots,
	isPathAllowed,
	parseProtocolViewerParams,
};
