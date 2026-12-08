import { createReadStream, existsSync } from "node:fs";
import { realpath, stat } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { definePublicRoute } from "../core/routeFactories.js";
import { createApiLogger, safeLogError } from "../observability/logger.js";

const logger = createApiLogger("publicAssets");

const ASSET_PARAMS_SCHEMA = z
	.object({
		"*": z.string().min(1).max(512),
	})
	.strict();

const ALLOWED_ASSET_EXTENSIONS = new Set([
	".json",
	".dcm",
	".png",
	".jpg",
	".jpeg",
	".stl",
	".bin",
]);

const MIME_BY_EXTENSION: Readonly<Record<string, string>> = {
	".json": "application/json; charset=utf-8",
	".dcm": "application/dicom",
	".png": "image/png",
	".jpg": "image/jpeg",
	".jpeg": "image/jpeg",
	".stl": "model/stl",
	".bin": "application/octet-stream",
};

const CACHE_CONTROL_BY_EXTENSION: Readonly<Record<string, string>> = {
	".json": "public, max-age=300",
	".dcm": "public, max-age=86400",
	".stl": "public, max-age=86400",
	".bin": "public, max-age=86400",
	".png": "public, max-age=3600",
	".jpg": "public, max-age=3600",
	".jpeg": "public, max-age=3600",
};

type AssetCategory = "models" | "radiology";

type ParsedRangeResult =
	| { isPartial: false }
	| { isPartial: true; start: number; end: number; chunkSize: number }
	| { invalid: true };

/**
 * Resolves the `apps/api/data` directory regardless of whether the process
 * started from the repository root or from `apps/api`.
 */
export function resolveApiDataRoot(): string {
	const moduleDir = path.dirname(fileURLToPath(import.meta.url));
	const candidates = [
		path.resolve(moduleDir, "../../data"),
		path.resolve(process.cwd(), "apps/api/data"),
		path.resolve(process.cwd(), "data"),
	];

	for (const candidate of candidates) {
		if (existsSync(path.join(candidate, "models")) || existsSync(path.join(candidate, "radiology"))) {
			return candidate;
		}
	}

	return candidates[0] ?? path.resolve(process.cwd(), "apps/api/data");
}

function parseByteRange(rangeHeader: string | undefined, fileSize: number): ParsedRangeResult {
	if (!rangeHeader) {
		return { isPartial: false };
	}
	const trimmed = rangeHeader.trim();
	if (!trimmed.startsWith("bytes=")) {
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
		if (!/^\d+$/.test(endPart)) return { invalid: true };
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

function validateRelativeAssetPath(rawWildcard: string):
	| { ok: true; segments: string[]; ext: string }
	| { ok: false; status: 400 | 403; error: string; message: string } {
	let decoded: string;
	try {
		decoded = decodeURIComponent(rawWildcard);
	} catch (err: unknown) {
		logger.debug({ err: safeLogError(err), rawWildcard }, "[publicAssets] Invalid URL encoding");
		return {
			ok: false,
			status: 400,
			error: "InvalidAssetPathEncoding",
			message: "Некорректное URL-кодирование пути к ресурсу.",
		};
	}

	if (
		!decoded ||
		decoded.includes("\0") ||
		decoded.includes("\\") ||
		decoded.startsWith("/") ||
		rawWildcard.includes("..")
	) {
		return {
			ok: false,
			status: 403,
			error: "AssetPathForbidden",
			message: "Запрещённый путь к статическому ресурсу.",
		};
	}

	const segments = decoded.split("/").filter((s) => s.length > 0);
	if (segments.length === 0) {
		return {
			ok: false,
			status: 400,
			error: "InvalidAssetPath",
			message: "Не указано имя файла ресурса.",
		};
	}

	for (const segment of segments) {
		if (segment === "." || segment === ".." || segment.startsWith(".") || segment.includes("..")) {
			return {
				ok: false,
				status: 403,
				error: "AssetPathTraversalForbidden",
				message: "Переход по каталогам и скрытые файлы запрещены.",
			};
		}
	}

	const fileName = segments[segments.length - 1] ?? "";
	const ext = path.extname(fileName).toLowerCase();
	if (ext === ".onnx") {
		return {
			ok: false,
			status: 403,
			error: "ModelWeightsLicenseBlocked",
			message: "Публичная раздача ONNX-моделей закрыта до перехода на Apache-2.0.",
		};
	}
	if (!ext || !ALLOWED_ASSET_EXTENSIONS.has(ext)) {
		return {
			ok: false,
			status: 403,
			error: "AssetExtensionForbidden",
			message: "Запрошенный тип файла не разрешён к публичной отдаче.",
		};
	}

	return { ok: true, segments, ext };
}

async function resolveSafeAssetFile(
	dataRoot: string,
	category: AssetCategory,
	rawWildcard: string,
): Promise<
	| { ok: true; realFilePath: string; size: number; mtimeMs: number; ext: string }
	| { ok: false; status: 400 | 403 | 404; error: string; message: string }
> {
	const validated = validateRelativeAssetPath(rawWildcard);
	if (!validated.ok) {
		return validated;
	}

	const categoryRoot = path.resolve(dataRoot, category);
	const candidatePath = path.resolve(categoryRoot, ...validated.segments);
	const categoryPrefix = categoryRoot.endsWith(path.sep) ? categoryRoot : `${categoryRoot}${path.sep}`;
	if (!candidatePath.startsWith(categoryPrefix)) {
		return {
			ok: false,
			status: 403,
			error: "AssetPathTraversalForbidden",
			message: "Путь выходит за пределы каталога ресурсов.",
		};
	}

	let realCategoryRoot: string;
	try {
		realCategoryRoot = await realpath(categoryRoot);
	} catch (err: unknown) {
		logger.debug({ err: safeLogError(err), categoryRoot }, "[publicAssets] Asset directory not found");
		return {
			ok: false,
			status: 404,
			error: "AssetDirectoryNotFound",
			message: "Каталог статических ресурсов не найден.",
		};
	}

	let realFilePath: string;
	try {
		realFilePath = await realpath(candidatePath);
	} catch (err: unknown) {
		logger.debug({ err: safeLogError(err), candidatePath }, "[publicAssets] Asset realpath failed");
		return {
			ok: false,
			status: 404,
			error: "AssetNotFound",
			message: "Запрошенный ресурс не найден.",
		};
	}

	const realRootPrefix = realCategoryRoot.endsWith(path.sep)
		? realCategoryRoot
		: `${realCategoryRoot}${path.sep}`;
	if (!realFilePath.startsWith(realRootPrefix)) {
		return {
			ok: false,
			status: 403,
			error: "AssetSymlinkEscapeForbidden",
			message: "Символическая ссылка выходит за пределы каталога ресурсов.",
		};
	}

	let fileStat: Awaited<ReturnType<typeof stat>>;
	try {
		fileStat = await stat(realFilePath);
	} catch (err: unknown) {
		logger.debug({ err: safeLogError(err), realFilePath }, "[publicAssets] Asset stat failed");
		return {
			ok: false,
			status: 404,
			error: "AssetNotFound",
			message: "Не удалось прочитать метаданные ресурса.",
		};
	}

	if (!fileStat.isFile()) {
		return {
			ok: false,
			status: 403,
			error: "AssetNotAFile",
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

async function handlePublicAssetStream(
	dataRoot: string,
	category: AssetCategory,
	rawWildcard: string,
	request: FastifyRequest,
	reply: FastifyReply,
): Promise<FastifyReply> {
	const resolved = await resolveSafeAssetFile(dataRoot, category, rawWildcard);
	if (!resolved.ok) {
		return reply.code(resolved.status).send({
			error: resolved.error,
			message: resolved.message,
		});
	}

	const rangeResult = parseByteRange(request.headers.range, resolved.size);
	if ("invalid" in rangeResult) {
		reply.header("Content-Range", `bytes */${resolved.size}`);
		return reply.code(416).send({
			error: "RangeNotSatisfiable",
			message: "Запрошенный диапазон байт выходит за пределы файла.",
		});
	}

	const contentType = MIME_BY_EXTENSION[resolved.ext] ?? "application/octet-stream";
	const cacheControl = CACHE_CONTROL_BY_EXTENSION[resolved.ext] ?? "public, max-age=3600";
	const etag = `W/"${resolved.size}-${Math.trunc(resolved.mtimeMs)}"`;

	reply.header("Accept-Ranges", "bytes");
	reply.header("Content-Type", contentType);
	reply.header("Cache-Control", cacheControl);
	reply.header("ETag", etag);
	reply.header("X-Content-Type-Options", "nosniff");

	if (rangeResult.isPartial) {
		reply.code(206);
		reply.header("Content-Range", `bytes ${rangeResult.start}-${rangeResult.end}/${resolved.size}`);
		reply.header("Content-Length", rangeResult.chunkSize);
		return reply.send(
			createReadStream(resolved.realFilePath, {
				start: rangeResult.start,
				end: rangeResult.end,
				highWaterMark: 64 * 1024,
			}),
		);
	}

	reply.code(200);
	reply.header("Content-Length", resolved.size);
	return reply.send(
		createReadStream(resolved.realFilePath, {
			highWaterMark: 64 * 1024,
		}),
	);
}

export interface PublicAssetsRouteOptions {
	dataRoot?: string | undefined;
}

/**
 * Streaming public static asset endpoints for heavy ONNX models and demo radiology DICOM/images
 * moved out of `apps/web/public/` into `apps/api/data/` during Wave F6 APK diet.
 */
export async function registerPublicAssetsRoutes(
	app: FastifyInstance,
	options: PublicAssetsRouteOptions = {},
): Promise<void> {
	const dataRoot = options.dataRoot ? path.resolve(options.dataRoot) : resolveApiDataRoot();

	definePublicRoute(app, {
		method: "GET",
		path: "/api/models/*",
		reason: "Public streaming delivery of local ONNX OPG models and STL scan meshes moved out of APK bundle",
		paramsSchema: ASSET_PARAMS_SCHEMA,
		handler: async ({ params, request, reply }) =>
			handlePublicAssetStream(dataRoot, "models", params["*"], request, reply),
	});

	definePublicRoute(app, {
		method: "GET",
		path: "/api/radiology/*",
		reason: "Public streaming delivery of local demo CBCT/RVG radiology DICOM and reference frames",
		paramsSchema: ASSET_PARAMS_SCHEMA,
		handler: async ({ params, request, reply }) =>
			handlePublicAssetStream(dataRoot, "radiology", params["*"], request, reply),
	});
}
