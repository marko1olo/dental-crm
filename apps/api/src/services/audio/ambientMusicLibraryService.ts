import { existsSync } from "node:fs";
import { readFile, realpath, stat } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { FastifyBaseLogger } from "fastify";
import { z } from "zod";
import { BoundedTtlMap } from "../../lib/boundedTtlMap.js";

export const AUDIO_ZONE_ROLES = [
	"off",
	"lounge",
	"reception",
	"cabinet",
	"custom",
] as const;

export type AudioZoneRole = (typeof AUDIO_ZONE_ROLES)[number];

export const AMBIENT_MOOD_CODES = [
	"morning_light",
	"calm_focus",
	"lounge_jazz",
	"ambient_spa",
	"pediatric_soft",
	"custom",
] as const;

export type AmbientMoodCode = (typeof AMBIENT_MOOD_CODES)[number];

export const AMBIENT_LICENSE_KINDS = [
	"google_lyria_commercial_free",
	"cc0",
	"proprietary_cleared",
	"clinic_custom",
] as const;

export type AmbientLicenseKind = (typeof AMBIENT_LICENSE_KINDS)[number];

export const AMBIENT_TRACK_ID_RE = /^[a-zA-Z0-9][a-zA-Z0-9_-]*$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SAFE_AUDIO_REL_PATH_RE = /^[a-zA-Z0-9][a-zA-Z0-9_./-]*\.(?:ogg|opus|m4a|mp3)$/i;

const MIME_BY_EXTENSION: Readonly<Record<string, string>> = {
	".ogg": "audio/ogg",
	".opus": "audio/opus",
	".m4a": "audio/mp4",
	".mp3": "audio/mpeg",
};

export const AMBIENT_MANIFEST_TRACK_SCHEMA = z
	.object({
		id: z.string().trim().min(1).max(120).regex(AMBIENT_TRACK_ID_RE),
		title: z.string().trim().min(1).max(200),
		artistLabel: z.string().trim().min(1).max(120),
		mood: z.enum(AMBIENT_MOOD_CODES),
		bpm: z.number().int().min(30).max(240).nullable(),
		durationSec: z.number().positive().max(3600),
		lufs: z.number().min(-60).max(0),
		licenseKind: z.enum(AMBIENT_LICENSE_KINDS),
		licenseNote: z.string().trim().max(500).optional(),
		sha256: z.string().regex(/^[0-9a-f]{64}$/i),
		opusFile: z.string().trim().min(1).max(240).nullable(),
		m4aFile: z.string().trim().min(1).max(240).nullable(),
		opusBytes: z.number().int().nonnegative().optional(),
		m4aBytes: z.number().int().nonnegative().optional(),
	})
	.strict()
	.refine((track) => track.opusFile !== null || track.m4aFile !== null, {
		message: "Track must provide at least one audio file (opusFile or m4aFile).",
	});

export type AmbientMusicManifestTrack = z.infer<typeof AMBIENT_MANIFEST_TRACK_SCHEMA>;

export const AMBIENT_MANIFEST_SCHEMA = z
	.object({
		schemaVersion: z.literal(1),
		generatedAt: z.string().datetime(),
		targetLufs: z.number().min(-30).max(-6),
		tracks: z.array(AMBIENT_MANIFEST_TRACK_SCHEMA),
	})
	.strict();

export type AmbientMusicManifest = z.infer<typeof AMBIENT_MANIFEST_SCHEMA>;

export type ParsedByteRangeResult =
	| { isPartial: false }
	| { isPartial: true; start: number; end: number; chunkSize: number }
	| { invalid: true };

export interface LoadedAmbientManifest {
	manifest: AmbientMusicManifest;
	rawJson: string;
	etag: string;
}

interface CachedManifestEntry {
	mtimeMs: number;
	size: number;
	manifest: AmbientMusicManifest;
	rawJson: string;
	etag: string;
}

const manifestCache = new BoundedTtlMap<string, CachedManifestEntry>({
	maxEntries: 16,
	ttlMs: 30_000,
});

export function resolveAmbientPacksRoot(): string {
	const moduleDir = path.dirname(fileURLToPath(import.meta.url));
	const candidates = [
		path.resolve(moduleDir, "../../../data/ambient-music-packs"),
		path.resolve(process.cwd(), "apps/api/data/ambient-music-packs"),
		path.resolve(process.cwd(), "data/ambient-music-packs"),
	];

	for (const candidate of candidates) {
		if (existsSync(path.join(candidate, "manifest.json"))) {
			return candidate;
		}
	}

	return candidates[0] ?? path.resolve(process.cwd(), "apps/api/data/ambient-music-packs");
}

export function createEmptyManifest(): AmbientMusicManifest {
	return {
		schemaVersion: 1,
		generatedAt: "2026-12-07T00:00:00.000Z",
		targetLufs: -18,
		tracks: [],
	};
}

export function parseByteRange(
	rangeHeader: string | undefined,
	fileSize: number,
): ParsedByteRangeResult {
	if (!rangeHeader) {
		return { isPartial: false };
	}
	const trimmed = rangeHeader.trim();
	if (!trimmed.toLowerCase().startsWith("bytes=")) {
		return { invalid: true };
	}

	const spec = trimmed.slice("bytes=".length).trim();
	if (!spec || spec.includes(",")) {
		return { invalid: true };
	}

	const dashIdx = spec.indexOf("-");
	if (dashIdx === -1) {
		return { invalid: true };
	}

	const startPart = spec.slice(0, dashIdx).trim();
	const endPart = spec.slice(dashIdx + 1).trim();

	if (fileSize <= 0) {
		return { invalid: true };
	}

	if (startPart === "") {
		if (!/^\d+$/.test(endPart)) {
			return { invalid: true };
		}
		const suffixLength = Number.parseInt(endPart, 10);
		if (!Number.isFinite(suffixLength) || suffixLength <= 0) {
			return { invalid: true };
		}
		const start = Math.max(0, fileSize - suffixLength);
		const end = fileSize - 1;
		return { isPartial: true, start, end, chunkSize: end - start + 1 };
	}

	if (!/^\d+$/.test(startPart)) {
		return { invalid: true };
	}
	const start = Number.parseInt(startPart, 10);
	if (!Number.isFinite(start) || start < 0 || start >= fileSize) {
		return { invalid: true };
	}

	if (endPart === "") {
		const end = fileSize - 1;
		return { isPartial: true, start, end, chunkSize: end - start + 1 };
	}

	if (!/^\d+$/.test(endPart)) {
		return { invalid: true };
	}
	const parsedEnd = Number.parseInt(endPart, 10);
	if (!Number.isFinite(parsedEnd) || parsedEnd < start) {
		return { invalid: true };
	}

	const end = Math.min(parsedEnd, fileSize - 1);
	return { isPartial: true, start, end, chunkSize: end - start + 1 };
}

export function validateAmbientTrackId(
	rawTrackId: string,
	log: FastifyBaseLogger,
):
	| { ok: true; trackId: string }
	| { ok: false; status: 400 | 403; error: string; message: string } {
	let decoded: string;
	try {
		decoded = decodeURIComponent(rawTrackId);
	} catch (err) {
		log.warn({ err, rawTrackId }, "Invalid ambient track ID URL encoding");
		return {
			ok: false,
			status: 400,
			error: "InvalidAmbientTrackEncoding",
			message: "Некорректное URL-кодирование идентификатора трека.",
		};
	}

	if (
		!decoded ||
		decoded.includes("\0") ||
		decoded.includes("/") ||
		decoded.includes("\\") ||
		decoded.includes("..") ||
		decoded.startsWith(".")
	) {
		return {
			ok: false,
			status: 403,
			error: "AmbientTrackPathTraversalForbidden",
			message: "Недопустимые символы в идентификаторе трека.",
		};
	}

	if (!AMBIENT_TRACK_ID_RE.test(decoded)) {
		return {
			ok: false,
			status: 400,
			error: "InvalidAmbientTrackId",
			message: "Идентификатор трека содержит недопустимые символы.",
		};
	}

	return { ok: true, trackId: decoded };
}

function validateRelativeAudioPath(
	rawRelPath: string,
): { ok: true; segments: string[]; ext: string } | { ok: false } {
	if (
		!rawRelPath ||
		rawRelPath.includes("\0") ||
		rawRelPath.includes("\\") ||
		rawRelPath.startsWith("/") ||
		rawRelPath.includes("..")
	) {
		return { ok: false };
	}

	if (!SAFE_AUDIO_REL_PATH_RE.test(rawRelPath)) {
		return { ok: false };
	}

	const segments = rawRelPath.split("/").filter((s) => s.length > 0);
	if (segments.length === 0) {
		return { ok: false };
	}
	for (const seg of segments) {
		if (seg === "." || seg === ".." || seg.startsWith(".")) {
			return { ok: false };
		}
	}

	const fileName = segments[segments.length - 1] ?? "";
	const ext = path.extname(fileName).toLowerCase();
	if (!(ext in MIME_BY_EXTENSION)) {
		return { ok: false };
	}
	return { ok: true, segments, ext };
}

export async function loadAmbientMusicManifest(
	packsRoot: string,
	log: FastifyBaseLogger,
): Promise<LoadedAmbientManifest> {
	const manifestPath = path.join(packsRoot, "manifest.json");
	let fileStat: Awaited<ReturnType<typeof stat>> | null = null;
	try {
		fileStat = await stat(manifestPath);
	} catch (err) {
		log.debug({ err, manifestPath }, "Ambient music manifest not deployed yet");
		fileStat = null;
	}

	if (!fileStat || !fileStat.isFile()) {
		const empty = createEmptyManifest();
		const rawJson = JSON.stringify(empty);
		return {
			manifest: empty,
			rawJson,
			etag: 'W/"empty-ambient-manifest"',
		};
	}

	const cached = manifestCache.get(manifestPath);
	if (cached && cached.mtimeMs === fileStat.mtimeMs && cached.size === fileStat.size) {
		return {
			manifest: cached.manifest,
			rawJson: cached.rawJson,
			etag: cached.etag,
		};
	}

	const rawText = await readFile(manifestPath, "utf8");
	const parsedJson: unknown = JSON.parse(rawText);
	const validation = AMBIENT_MANIFEST_SCHEMA.safeParse(parsedJson);
	if (!validation.success) {
		log.warn(
			{ manifestPath, issues: validation.error.issues },
			"Ambient music manifest failed schema validation",
		);
		throw new Error("Ambient music manifest failed schema validation");
	}

	const etag = `W/"${fileStat.size}-${Math.trunc(fileStat.mtimeMs)}"`;
	const normalizedJson = JSON.stringify(validation.data);
	manifestCache.set(manifestPath, {
		mtimeMs: fileStat.mtimeMs,
		size: fileStat.size,
		manifest: validation.data,
		rawJson: normalizedJson,
		etag,
	});

	return {
		manifest: validation.data,
		rawJson: normalizedJson,
		etag,
	};
}

async function resolveSafeFileUnderRoot(
	rootDir: string,
	relativeAudioPath: string,
	log: FastifyBaseLogger,
): Promise<
	| { ok: true; realFilePath: string; size: number; mtimeMs: number; contentType: string; etag: string }
	| { ok: false; status: 403 | 404; error: string; message: string }
> {
	const pathValidation = validateRelativeAudioPath(relativeAudioPath);
	if (!pathValidation.ok) {
		return {
			ok: false,
			status: 403,
			error: "AmbientAudioPathForbidden",
			message: "Недопустимый путь аудиофайла в манифесте.",
		};
	}

	let realRoot: string;
	try {
		realRoot = await realpath(rootDir);
	} catch (err) {
		log.warn({ err, rootDir }, "Ambient audio root directory unavailable");
		return {
			ok: false,
			status: 404,
			error: "AmbientAudioRootNotFound",
			message: "Каталог фоновой музыки не развёрнут.",
		};
	}

	const candidatePath = path.resolve(realRoot, ...pathValidation.segments);
	const expectedPrefix = realRoot.endsWith(path.sep) ? realRoot : `${realRoot}${path.sep}`;
	if (!candidatePath.startsWith(expectedPrefix)) {
		return {
			ok: false,
			status: 403,
			error: "AmbientAudioPathTraversalForbidden",
			message: "Путь аудиофайла выходит за пределы каталога.",
		};
	}

	let realFilePath: string;
	try {
		realFilePath = await realpath(candidatePath);
	} catch (err) {
		log.debug({ err, candidatePath }, "Ambient audio track file not found on disk");
		return {
			ok: false,
			status: 404,
			error: "AmbientAudioFileNotFound",
			message: "Аудиофайл трека не найден на диске.",
		};
	}

	if (!realFilePath.startsWith(expectedPrefix)) {
		return {
			ok: false,
			status: 403,
			error: "AmbientAudioSymlinkEscapeForbidden",
			message: "Символическая ссылка аудиофайла выходит за пределы каталога.",
		};
	}

	let fileStat: Awaited<ReturnType<typeof stat>>;
	try {
		fileStat = await stat(realFilePath);
	} catch (err) {
		log.warn({ err, realFilePath }, "Ambient audio stat failed");
		return {
			ok: false,
			status: 404,
			error: "AmbientAudioFileNotFound",
			message: "Не удалось прочитать метаданные аудиофайла.",
		};
	}

	if (!fileStat.isFile()) {
		return {
			ok: false,
			status: 403,
			error: "AmbientAudioNotAFile",
			message: "Запрошенный аудиоресурс не является файлом.",
		};
	}

	const contentType = MIME_BY_EXTENSION[pathValidation.ext] ?? "application/octet-stream";
	const etag = `W/"${fileStat.size}-${Math.trunc(fileStat.mtimeMs)}"`;
	return {
		ok: true,
		realFilePath,
		size: fileStat.size,
		mtimeMs: fileStat.mtimeMs,
		contentType,
		etag,
	};
}

async function resolveTrackFileInRoot(
	rootDir: string,
	track: AmbientMusicManifestTrack,
	preferredFormat: "opus" | "m4a" | undefined,
	log: FastifyBaseLogger,
): Promise<
	| {
			ok: true;
			track: AmbientMusicManifestTrack;
			realFilePath: string;
			size: number;
			mtimeMs: number;
			contentType: string;
			etag: string;
	  }
	| { ok: false; status: 403 | 404; error: string; message: string }
> {
	const selectedRel =
		preferredFormat === "m4a"
			? (track.m4aFile ?? track.opusFile)
			: (track.opusFile ?? track.m4aFile);
	if (!selectedRel) {
		return {
			ok: false,
			status: 404,
			error: "AmbientTrackFormatUnavailable",
			message: "Для трека отсутствует аудиофайл.",
		};
	}
	const resolved = await resolveSafeFileUnderRoot(rootDir, selectedRel, log);
	if (!resolved.ok) return resolved;
	return {
		ok: true,
		track,
		realFilePath: resolved.realFilePath,
		size: resolved.size,
		mtimeMs: resolved.mtimeMs,
		contentType: resolved.contentType,
		etag: resolved.etag,
	};
}

export async function resolveAmbientTrackForStream(options: {
	packsRoot: string;
	organizationId: string;
	rawTrackId: string;
	preferredFormat?: "opus" | "m4a" | undefined;
	log: FastifyBaseLogger;
}): Promise<
	| {
			ok: true;
			track: AmbientMusicManifestTrack;
			realFilePath: string;
			size: number;
			mtimeMs: number;
			contentType: string;
			etag: string;
	  }
	| { ok: false; status: 400 | 403 | 404; error: string; message: string }
> {
	const { packsRoot, organizationId, rawTrackId, preferredFormat, log } = options;
	const idCheck = validateAmbientTrackId(rawTrackId, log);
	if (!idCheck.ok) {
		return idCheck;
	}

	// 1. Check tenant-isolated custom library if present (`custom/<organizationId>/manifest.json`)
	if (UUID_RE.test(organizationId)) {
		const orgCustomRoot = path.join(packsRoot, "custom", organizationId.toLowerCase());
		const orgManifestPath = path.join(orgCustomRoot, "manifest.json");
		if (existsSync(orgManifestPath)) {
			const orgManifest = await loadAmbientMusicManifest(orgCustomRoot, log);
			const customTrack = orgManifest.manifest.tracks.find((t) => t.id === idCheck.trackId);
			if (customTrack) {
				return resolveTrackFileInRoot(orgCustomRoot, customTrack, preferredFormat, log);
			}
		}
	}

	// 2. Check builtin licensed catalog whitelist (`manifest.json`)
	const builtin = await loadAmbientMusicManifest(packsRoot, log);
	const builtinTrack = builtin.manifest.tracks.find((t) => t.id === idCheck.trackId);
	if (!builtinTrack) {
		return {
			ok: false,
			status: 404,
			error: "AmbientTrackNotFound",
			message: "Запрошенный аудиотрек не найден в каталоге.",
		};
	}

	return resolveTrackFileInRoot(packsRoot, builtinTrack, preferredFormat, log);
}

export async function listAmbientLibraryForOrg(
	packsRoot: string,
	organizationId: string,
	log: FastifyBaseLogger,
): Promise<{
	schemaVersion: 1;
	targetLufs: number;
	tracks: AmbientMusicManifestTrack[];
}> {
	const builtin = await loadAmbientMusicManifest(packsRoot, log);
	const merged = new Map<string, AmbientMusicManifestTrack>();
	for (const track of builtin.manifest.tracks) {
		merged.set(track.id, track);
	}

	if (UUID_RE.test(organizationId)) {
		const orgCustomRoot = path.join(packsRoot, "custom", organizationId.toLowerCase());
		if (existsSync(path.join(orgCustomRoot, "manifest.json"))) {
			const orgManifest = await loadAmbientMusicManifest(orgCustomRoot, log);
			for (const track of orgManifest.manifest.tracks) {
				merged.set(track.id, track);
			}
		}
	}

	return {
		schemaVersion: 1,
		targetLufs: builtin.manifest.targetLufs,
		tracks: Array.from(merged.values()),
	};
}

export function clearAmbientManifestCacheForTests(): void {
	manifestCache.clear();
}
