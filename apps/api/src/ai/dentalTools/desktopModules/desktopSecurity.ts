/**
 * @file desktopSecurity.ts
 * @description Валидаторы путей, расширений и команд рабочего места (Red Team Guard).
 */

import fs from "node:fs";
import path from "node:path";
import { aiLogger } from "../../aiLogger.js";
import type { DentalToolContext } from "../types.js";
import {
	DANGEROUS_COMMAND_PATTERNS,
	EDITABLE_SCRIPT_EXTENSIONS,
	FORBIDDEN_BASENAMES,
	FORBIDDEN_DIRECTORY_SEGMENTS,
	FORBIDDEN_EXECUTABLE_EXTENSIONS,
	FORBIDDEN_SYSTEM_SUBPATHS,
} from "./securityConstants.js";

export function checkIsLocalWorkstation(context: DentalToolContext): boolean {
	const serverAllowsDesktop =
		process.env.IS_DESKTOP_EXE === "true" ||
		process.env.WORKSTATION_MODE === "true";
	if (!serverAllowsDesktop) {
		return false;
	}
	if (context.runtimeMode !== "desktop_native" || context.allowLocalExecution === false) {
		return false;
	}
	return true;
}

export const DESKTOP_DENIED_RESPONSE = {
	success: false,
	code: "DESKTOP_DENIED",
	error:
		"Отказ: эта операция (управление ПК, локальными файлами, датчиками и процессами) доступна только в настольном приложении DENTE Desktop (Windows / macOS / Linux). В браузере и на Android доступно управление CRM и клиническими протоколами.",
	availableInWeb: false,
	availableInAndroid: false,
};

function splitPathSegments(filePath: string): string[] {
	return filePath
		.replace(/\\/g, "/")
		.toLowerCase()
		.split("/")
		.filter((seg) => seg.length > 0 && seg !== ".");
}

function hasSubpathSequence(segments: readonly string[], seq: readonly string[]): boolean {
	if (seq.length === 0 || segments.length < seq.length) return false;
	for (let i = 0; i <= segments.length - seq.length; i += 1) {
		let matched = true;
		for (let j = 0; j < seq.length; j += 1) {
			if (segments[i + j] !== seq[j]) {
				matched = false;
				break;
			}
		}
		if (matched) return true;
	}
	return false;
}

function isForbiddenEnvBasename(base: string): boolean {
	if (base === ".env") return true;
	return base.startsWith(".env.") && base !== ".env.example";
}

function areSegmentsSafe(segments: readonly string[]): boolean {
	if (segments.length === 0) return true;
	for (const seg of segments) {
		if (FORBIDDEN_DIRECTORY_SEGMENTS.has(seg)) return false;
	}
	for (const subpath of FORBIDDEN_SYSTEM_SUBPATHS) {
		if (hasSubpathSequence(segments, subpath)) return false;
	}
	const base = segments[segments.length - 1] ?? "";
	if (FORBIDDEN_BASENAMES.has(base) || isForbiddenEnvBasename(base)) {
		return false;
	}
	return true;
}

function resolveRealPathSyncSafe(filePath: string): string | null {
	let current = path.resolve(filePath);
	const trailing: string[] = [];
	for (let depth = 0; depth < 32; depth += 1) {
		if (fs.existsSync(current)) {
			try {
				const realBase = fs.realpathSync(current);
				return trailing.length > 0 ? path.join(realBase, ...trailing.reverse()) : realBase;
			} catch (err: unknown) {
				aiLogger.warn("DesktopSecurity", "realpathSync failed during path safety check", err, { filePath });
				return null;
			}
		}
		const parent = path.dirname(current);
		if (parent === current) return null;
		trailing.push(path.basename(current));
		current = parent;
	}
	return null;
}

export async function resolveRealPathWithAncestors(filePath: string): Promise<string> {
	let current = path.resolve(filePath);
	const trailing: string[] = [];
	for (let depth = 0; depth < 32; depth += 1) {
		try {
			const realBase = await fs.promises.realpath(current);
			return trailing.length > 0 ? path.join(realBase, ...trailing.reverse()) : realBase;
		} catch (err: unknown) {
			const code = typeof err === "object" && err !== null && "code" in err ? String(err.code) : "";
			if (code !== "ENOENT" && code !== "ENOTDIR") {
				return path.resolve(filePath);
			}
		}
		const parent = path.dirname(current);
		if (parent === current) break;
		trailing.push(path.basename(current));
		current = parent;
	}
	return path.resolve(filePath);
}

export function isPathSafe(filePath: string): boolean {
	if (!filePath || filePath.includes("\0")) return false;
	const normSegments = splitPathSegments(path.normalize(filePath));
	const resolvedSegments = splitPathSegments(path.resolve(filePath));
	if (!areSegmentsSafe(normSegments) || !areSegmentsSafe(resolvedSegments)) {
		return false;
	}
	const realPath = resolveRealPathSyncSafe(filePath);
	if (realPath) {
		if (!areSegmentsSafe(splitPathSegments(realPath))) {
			return false;
		}
	}
	return true;
}

export async function isPathSafeAsync(
	filePath: string,
	allowedRoot?: string,
): Promise<boolean> {
	if (!filePath || filePath.includes("\0")) return false;
	if (!areSegmentsSafe(splitPathSegments(path.normalize(filePath)))) return false;
	if (!areSegmentsSafe(splitPathSegments(path.resolve(filePath)))) return false;
	const realTarget = await resolveRealPathWithAncestors(filePath);
	if (!areSegmentsSafe(splitPathSegments(realTarget))) return false;
	if (allowedRoot) {
		const realRoot = await resolveRealPathWithAncestors(allowedRoot);
		const rel = path.relative(realRoot, realTarget);
		if (rel.startsWith("..") || path.isAbsolute(rel)) {
			return false;
		}
	}
	return true;
}

export function isExtensionSafe(filePath: string): boolean {
	const ext = path.extname(filePath).toLowerCase();
	return !FORBIDDEN_EXECUTABLE_EXTENSIONS.includes(ext);
}

export function isEditableExtensionAllowed(filePath: string, fileExists: boolean): boolean {
	const ext = path.extname(filePath).toLowerCase();
	if (!FORBIDDEN_EXECUTABLE_EXTENSIONS.includes(ext)) return true;
	return fileExists && EDITABLE_SCRIPT_EXTENSIONS.has(ext);
}

export function isCommandSafe(cmd: string): boolean {
	for (const pattern of DANGEROUS_COMMAND_PATTERNS) {
		if (pattern.test(cmd)) {
			return false;
		}
	}
	return true;
}

export function getTenantDropzonePath(
	organizationId: string,
	patientId?: string,
	customBaseDropzone?: string,
): string {
	let baseDropzone =
		process.env.DENTAL_DROPZONE_PATH ||
		path.join(process.env.SYSTEMDRIVE || "C:", "DentalClinic", "XRayDropzone");

	if (typeof customBaseDropzone === "string" && customBaseDropzone.trim().length > 0) {
		const normalizedCustom = path.resolve(customBaseDropzone.trim());
		if (isPathSafe(normalizedCustom)) {
			baseDropzone = normalizedCustom;
		}
	}

	const orgSafe = organizationId.replace(/[^a-zA-Z0-9_-]/g, "_");
	if (!patientId) {
		return path.join(baseDropzone, orgSafe);
	}
	const patientSafe = patientId.replace(/[^a-zA-Z0-9_-]/g, "_");
	return path.join(baseDropzone, orgSafe, patientSafe);
}
