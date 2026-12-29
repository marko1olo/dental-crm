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

const BLOCKED_EXECUTABLE_NAMES = new Set(["autorun.inf", "desktop.ini", "thumbs.db"]);
const BLOCKED_EXECUTABLE_EXTS = new Set([
	".exe",
	".dll",
	".sys",
	".drv",
	".bat",
	".cmd",
	".ps1",
	".psm1",
	".vbs",
	".vbe",
	".js",
	".jse",
	".wsf",
	".wsh",
	".msi",
	".msp",
	".scr",
	".com",
	".cpl",
	".hta",
	".lnk",
]);

function isUrlEncodedTraversal(candidate) {
	let decoded = String(candidate);
	for (let i = 0; i < 3; i += 1) {
		if (/%(?:2e|2f|5c|00)/i.test(decoded)) {
			return true;
		}
		try {
			const next = decodeURIComponent(decoded);
			if (next === decoded) break;
			decoded = next;
		} catch {
			return true;
		}
	}
	return decoded.includes("\0");
}

function isUncOrDevicePath(candidate) {
	return /^(?:\\\\|\/\/)/.test(candidate);
}

function isBlockedExecutableName(fileName) {
	// Strip Windows NTFS trailing spaces/dots so "evil.exe " or "shortcut.lnk." cannot bypass extension filter
	const base = path.basename(String(fileName || "")).trim().replace(/[. ]+$/, "").toLowerCase();
	if (!base) return false;
	if (BLOCKED_EXECUTABLE_NAMES.has(base)) return true;
	return BLOCKED_EXECUTABLE_EXTS.has(path.extname(base));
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

function safeLstat(p) {
	try {
		return fs.lstatSync(p);
	} catch {
		return null;
	}
}

/**
 * Resolves the realpath of the nearest existing ancestor and re-appends missing trailing
 * segments so that non-existent leaves under a symlinked directory cannot bypass containment.
 * Fails closed (returns null) if any encountered existing path segment is a dangling symlink.
 */
function resolveRealWithTrailing(targetPath) {
	let current = path.resolve(targetPath);
	const trailing = [];
	for (let depth = 0; depth < 64; depth += 1) {
		const real = safeRealpath(current);
		if (real) {
			return trailing.length > 0 ? path.join(real, ...trailing.reverse()) : real;
		}
		const st = safeLstat(current);
		if (st && st.isSymbolicLink()) {
			return null;
		}
		const parent = path.dirname(current);
		if (!parent || parent === current) break;
		trailing.push(path.basename(current));
		current = parent;
	}
	return null;
}

/**
 * Validates that a relative entry name (e.g., from a ZIP archive or fs.watch callback)
 * cannot escape `rootDir` via Zip-Slip (`..`), null bytes, absolute paths, or drive prefixes.
 */
function validateEntryInsideRoot(rootDir, entryName) {
	if (typeof entryName !== "string" || !entryName.trim()) {
		return { allowed: false, reason: "empty_entry" };
	}
	if (entryName.includes("\0")) {
		return { allowed: false, reason: "null_byte" };
	}
	if (isUncOrDevicePath(entryName)) {
		return { allowed: false, reason: "unc_or_device_path" };
	}
	const normalizedSlashes = entryName.replace(/\\/g, "/");
	if (normalizedSlashes.startsWith("/") || /^[a-zA-Z]:/.test(normalizedSlashes) || normalizedSlashes.split("/").includes("..")) {
		return { allowed: false, reason: "zip_slip_traversal" };
	}
	if (isUrlEncodedTraversal(entryName)) {
		return { allowed: false, reason: "url_encoded_traversal" };
	}
	const resolvedRoot = path.resolve(rootDir);
	const resolvedTarget = path.resolve(resolvedRoot, entryName);
	if (!containedWithin(foldCase(resolvedRoot), foldCase(resolvedTarget))) {
		return { allowed: false, reason: "outside_root" };
	}
	return { allowed: true, resolvedPath: resolvedTarget };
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
	if (trimmed.includes("\0")) {
		return { allowed: false, reason: "null_byte" };
	}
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
	const realCandidate = resolveRealWithTrailing(resolved);
	if (!realCandidate) {
		return { allowed: false, reason: "symlink_or_unresolvable" };
	}
	for (const root of roots) {
		const resolvedRoot = path.resolve(root.trim());
		if (!containedWithin(foldCase(resolvedRoot), foldCase(resolved))) continue;
		const realRoot = resolveRealWithTrailing(resolvedRoot);
		if (!realRoot || !containedWithin(foldCase(realRoot), foldCase(realCandidate))) {
			continue;
		}
		return { allowed: true, resolvedPath: resolved };
	}
	return { allowed: false, reason: "outside_allowed_roots" };
}

/**
 * Rejects pointing Watch Folder / hot-folder scanners directly at protected DB or secret storage dirs.
 */
function isProtectedDesktopDataPath(candidatePath, protectedDirs = []) {
	if (typeof candidatePath !== "string" || !candidatePath.trim()) return false;
	const resolved = path.resolve(candidatePath.trim());
	const realCandidate = resolveRealWithTrailing(resolved) || resolved;
	const candidateFolded = foldCase(realCandidate);
	const segments = candidateFolded.split(/[\\/]+/).filter(Boolean);
	const lastSeg = segments[segments.length - 1] || "";
	if (segments.includes("pgdata") || /^pgdata(?:\.|$)/i.test(lastSeg) || segments.includes("vault.secrets.bin")) {
		return true;
	}
	for (const dir of protectedDirs) {
		if (typeof dir !== "string" || !dir.trim()) continue;
		const resolvedDir = path.resolve(dir.trim());
		const realDir = resolveRealWithTrailing(resolvedDir) || resolvedDir;
		if (containedWithin(foldCase(realDir), candidateFolded)) {
			return true;
		}
	}
	return false;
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
	BLOCKED_EXECUTABLE_NAMES,
	BLOCKED_EXECUTABLE_EXTS,
	PROTOCOL_ALLOWED_PARAM_NAMES,
	getAllowedStudyRoots,
	isBlockedExecutableName,
	isPathAllowed,
	isProtectedDesktopDataPath,
	parseProtocolViewerParams,
	validateEntryInsideRoot,
};
