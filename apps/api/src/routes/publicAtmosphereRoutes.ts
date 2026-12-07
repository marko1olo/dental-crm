import { createReadStream, existsSync } from "node:fs";
import { readFile, realpath, stat } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { FastifyBaseLogger, FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { definePublicRoute } from "../core/routeFactories.js";

const ATMOSPHERE_PACKS = ["nature", "dental-epic", "abstract"] as const;
const ATMOSPHERE_SLOTS = ["morning", "day", "evening", "night"] as const;

const ATMOSPHERE_FILE_PARAMS_SCHEMA = z
	.object({
		pack: z.enum(ATMOSPHERE_PACKS),
		slot: z.enum(ATMOSPHERE_SLOTS),
		file: z.string().min(1).max(200),
	})
	.strict();

const SAFE_FILE_NAME_RE = /^[a-zA-Z0-9][a-zA-Z0-9_.-]*\.(?:avif|webp)$/i;

const MIME_BY_EXTENSION: Readonly<Record<string, string>> = {
	".avif": "image/avif",
	".webp": "image/webp",
};

/**
 * Resolves `apps/api/data/atmosphere-packs` regardless of whether the process
 * started from the monorepo root or from `apps/api`.
 */
export function resolveAtmospherePacksRoot(): string {
	const moduleDir = path.dirname(fileURLToPath(import.meta.url));
	const candidates = [
		path.resolve(moduleDir, "../../data/atmosphere-packs"),
		path.resolve(process.cwd(), "apps/api/data/atmosphere-packs"),
		path.resolve(process.cwd(), "data/atmosphere-packs"),
	];

	for (const candidate of candidates) {
		if (existsSync(path.join(candidate, "manifest.json"))) {
			return candidate;
		}
	}

	return candidates[0] ?? path.resolve(process.cwd(), "apps/api/data/atmosphere-packs");
}

function validateAtmosphereFileName(
	rawFile: string,
	log: FastifyBaseLogger,
):
	| { ok: true; fileName: string; ext: string }
	| { ok: false; status: 400 | 403; error: string; message: string } {
	let decoded: string;
	try {
		decoded = decodeURIComponent(rawFile);
	} catch (err) {
		log.warn({ err, rawFile }, "Invalid atmosphere path encoding");
		return {
			ok: false,
			status: 400,
			error: "InvalidAtmospherePathEncoding",
			message: "Некорректное URL-кодирование имени файла оформления.",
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
			error: "AtmospherePathTraversalForbidden",
			message: "Переход по каталогам и скрытые файлы запрещены.",
		};
	}

	if (!SAFE_FILE_NAME_RE.test(decoded)) {
		return {
			ok: false,
			status: 403,
			error: "AtmosphereExtensionForbidden",
			message: "Разрешены только безопасные имена файлов .avif и .webp.",
		};
	}

	const ext = path.extname(decoded).toLowerCase();
	return { ok: true, fileName: decoded, ext };
}

async function resolveSafeAtmosphereFile(
	packsRoot: string,
	pack: (typeof ATMOSPHERE_PACKS)[number],
	slot: (typeof ATMOSPHERE_SLOTS)[number],
	rawFile: string,
	log: FastifyBaseLogger,
): Promise<
	| { ok: true; realFilePath: string; size: number; mtimeMs: number; ext: string }
	| { ok: false; status: 400 | 403 | 404; error: string; message: string }
> {
	const validated = validateAtmosphereFileName(rawFile, log);
	if (!validated.ok) {
		return validated;
	}

	let realRoot: string;
	try {
		realRoot = await realpath(packsRoot);
	} catch (err) {
		log.warn({ err, packsRoot }, "Atmosphere packs directory unavailable");
		return {
			ok: false,
			status: 404,
			error: "AtmospherePackNotFound",
			message: "Каталог фонов атмосферы не развёрнут.",
		};
	}

	const candidatePath = path.resolve(packsRoot, pack, slot, validated.fileName);
	const expectedPrefix = realRoot.endsWith(path.sep) ? realRoot : `${realRoot}${path.sep}`;

	let realFilePath: string;
	try {
		realFilePath = await realpath(candidatePath);
	} catch (err) {
		log.debug({ err, pack, slot, fileName: validated.fileName }, "Atmosphere asset not found");
		return {
			ok: false,
			status: 404,
			error: "AtmosphereAssetNotFound",
			message: "Запрошенное изображение фона не найдено.",
		};
	}

	if (!realFilePath.startsWith(expectedPrefix)) {
		return {
			ok: false,
			status: 403,
			error: "AtmosphereSymlinkEscapeForbidden",
			message: "Символическая ссылка выходит за пределы каталога фонов.",
		};
	}

	let fileStat: Awaited<ReturnType<typeof stat>>;
	try {
		fileStat = await stat(realFilePath);
	} catch (err) {
		log.warn({ err, realFilePath }, "Atmosphere asset stat failed");
		return {
			ok: false,
			status: 404,
			error: "AtmosphereAssetNotFound",
			message: "Не удалось прочитать метаданные изображения.",
		};
	}

	if (!fileStat.isFile()) {
		return {
			ok: false,
			status: 403,
			error: "AtmosphereAssetNotAFile",
			message: "Запрошенный путь не является файлом.",
		};
	}

	return {
		ok: true,
		realFilePath,
		size: fileStat.size,
		mtimeMs: fileStat.mtimeMs,
		ext: validated.ext,
	};
}

interface CachedManifest {
	mtimeMs: number;
	rawJson: string;
	etag: string;
}

export interface PublicAtmosphereRouteOptions {
	dataRoot?: string | undefined;
}

/**
 * Public on-demand atmosphere gallery endpoints (`/api/public/atmosphere/*`)
 * serving the full 349+ AVIF library outside `apps/web/public/` so Android APK stays slim.
 */
export async function registerPublicAtmosphereRoutes(
	app: FastifyInstance,
	options: PublicAtmosphereRouteOptions = {},
): Promise<void> {
	const packsRoot = options.dataRoot
		? path.resolve(options.dataRoot)
		: resolveAtmospherePacksRoot();
	let cachedManifest: CachedManifest | null = null;

	definePublicRoute(app, {
		method: "GET",
		path: "/api/public/atmosphere/manifest.json",
		reason: "Public cacheable catalog of VisualAtmosphereEngine v2 background packs",
		handler: async ({ request, reply }) => {
			const manifestPath = path.join(packsRoot, "manifest.json");
			let fileStat: Awaited<ReturnType<typeof stat>> | null = null;
			try {
				fileStat = await stat(manifestPath);
			} catch (err) {
				request.log.debug({ err, manifestPath }, "Atmosphere manifest not deployed yet");
				fileStat = null;
			}

			if (!fileStat || !fileStat.isFile()) {
				reply.header("Cache-Control", "public, max-age=30");
				reply.header("Content-Type", "application/json; charset=utf-8");
				reply.header("X-Content-Type-Options", "nosniff");
				return reply.code(200).send("[]");
			}

			if (!cachedManifest || cachedManifest.mtimeMs !== fileStat.mtimeMs) {
				const rawJson = await readFile(manifestPath, "utf8");
				const etag = `W/"${fileStat.size}-${Math.trunc(fileStat.mtimeMs)}"`;
				cachedManifest = {
					mtimeMs: fileStat.mtimeMs,
					rawJson,
					etag,
				};
			}

			reply.header("ETag", cachedManifest.etag);
			reply.header("Cache-Control", "public, max-age=300, stale-while-revalidate=86400");
			reply.header("Content-Type", "application/json; charset=utf-8");
			reply.header("X-Content-Type-Options", "nosniff");

			if (request.headers["if-none-match"] === cachedManifest.etag) {
				return reply.code(304).send();
			}

			return reply.code(200).send(cachedManifest.rawJson);
		},
	});

	definePublicRoute(app, {
		method: "GET",
		path: "/api/public/atmosphere/:pack/:slot/:file",
		reason: "Public immutable streaming delivery of VisualAtmosphereEngine v2 AVIF/WebP background files",
		paramsSchema: ATMOSPHERE_FILE_PARAMS_SCHEMA,
		handler: async ({ params, request, reply }) => {
			const resolved = await resolveSafeAtmosphereFile(
				packsRoot,
				params.pack,
				params.slot,
				params.file,
				request.log,
			);
			if (!resolved.ok) {
				return reply.code(resolved.status).send({
					error: resolved.error,
					message: resolved.message,
				});
			}

			const contentType = MIME_BY_EXTENSION[resolved.ext] ?? "application/octet-stream";
			const etag = `W/"${resolved.size}-${Math.trunc(resolved.mtimeMs)}"`;

			reply.header("Content-Type", contentType);
			reply.header("Cache-Control", "public, max-age=31536000, immutable");
			reply.header("ETag", etag);
			reply.header("X-Content-Type-Options", "nosniff");

			const req: FastifyRequest = request;
			const res: FastifyReply = reply;
			if (req.headers["if-none-match"] === etag) {
				return res.code(304).send();
			}

			res.code(200);
			res.header("Content-Length", resolved.size);
			return res.send(
				createReadStream(resolved.realFilePath, {
					highWaterMark: 64 * 1024,
				}),
			);
		},
	});
}
