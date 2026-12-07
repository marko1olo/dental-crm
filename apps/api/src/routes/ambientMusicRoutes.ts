import { createReadStream } from "node:fs";
import path from "node:path";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import {
	definePublicRoute,
	defineStreamRoute,
	defineTenantQuery,
} from "../core/routeFactories.js";
import {
	listAmbientLibraryForOrg,
	loadAmbientMusicManifest,
	parseByteRange,
	resolveAmbientPacksRoot,
	resolveAmbientTrackForStream,
} from "../services/audio/ambientMusicLibraryService.js";

const STREAM_PARAMS_SCHEMA = z
	.object({
		trackId: z.string().min(1).max(200),
	})
	.strict();

const STREAM_QUERY_SCHEMA = z
	.object({
		format: z.enum(["opus", "m4a"]).optional(),
	})
	.strict();

export interface AmbientMusicRouteOptions {
	dataRoot?: string | undefined;
}

/**
 * Ambient clinic music endpoints (`MA-1`):
 * - `GET /api/public/ambient-music/manifest.json` (`definePublicRoute` with ETag/304)
 * - `GET /api/ambient-music/library` (`defineTenantQuery` READ ONLY)
 * - `GET /api/ambient-music/stream/:trackId` (`defineStreamRoute` HTTP 206 Byte-Range streaming)
 */
export async function registerAmbientMusicRoutes(
	app: FastifyInstance,
	options: AmbientMusicRouteOptions = {},
): Promise<void> {
	const packsRoot = options.dataRoot
		? path.resolve(options.dataRoot)
		: resolveAmbientPacksRoot();

	definePublicRoute(app, {
		method: "GET",
		path: "/api/public/ambient-music/manifest.json",
		reason: "Public cacheable catalog of built-in royalty-free clinic ambient music tracks",
		handler: async ({ request, reply }) => {
			try {
				const loaded = await loadAmbientMusicManifest(packsRoot, request.log);
				reply.header("ETag", loaded.etag);
				reply.header("Cache-Control", "public, max-age=300, stale-while-revalidate=86400");
				reply.header("Content-Type", "application/json; charset=utf-8");
				reply.header("X-Content-Type-Options", "nosniff");

				if (request.headers["if-none-match"] === loaded.etag) {
					return reply.code(304).send();
				}
				return reply.code(200).send(loaded.rawJson);
			} catch (err) {
				request.log.warn({ err, packsRoot }, "Failed to load ambient music manifest");
				return reply.code(500).send({
					error: "AmbientManifestUnavailable",
					message: "Каталог фоновой музыки временно недоступен.",
				});
			}
		},
	});

	defineTenantQuery(app, {
		method: "GET",
		path: "/api/ambient-music/library",
		permission: {
			anyOf: ["workstation.read", "settings.read", "schedule.read", "system.it_admin"],
		},
		authOptions: {
			allowClinicTokenWithoutStaff: true,
			allowAdminSecretBypass: true,
		},
		handler: async ({ organizationId, request }) => {
			const library = await listAmbientLibraryForOrg(packsRoot, organizationId, request.log);
			return {
				ok: true,
				organizationId,
				...library,
			};
		},
	});

	defineStreamRoute(app, {
		method: "GET",
		path: "/api/ambient-music/stream/:trackId",
		permission: {
			anyOf: ["workstation.read", "settings.read", "schedule.read", "system.it_admin"],
		},
		authOptions: {
			allowClinicTokenWithoutStaff: true,
			allowAdminSecretBypass: true,
		},
		paramsSchema: STREAM_PARAMS_SCHEMA,
		querySchema: STREAM_QUERY_SCHEMA,
		handler: async ({ organizationId, params, query, request, reply }) => {
			const resolved = await resolveAmbientTrackForStream({
				packsRoot,
				organizationId,
				rawTrackId: params.trackId,
				preferredFormat: query.format,
				log: request.log,
			});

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
					message: "Запрошенный диапазон байт выходит за пределы аудиофайла.",
				});
			}

			reply.header("Accept-Ranges", "bytes");
			reply.header("Content-Type", resolved.contentType);
			reply.header("Cache-Control", "private, max-age=86400");
			reply.header("ETag", resolved.etag);
			reply.header("X-Content-Type-Options", "nosniff");

			if (!rangeResult.isPartial && request.headers["if-none-match"] === resolved.etag) {
				return reply.code(304).send();
			}

			if (rangeResult.isPartial) {
				reply.code(206);
				reply.header(
					"Content-Range",
					`bytes ${rangeResult.start}-${rangeResult.end}/${resolved.size}`,
				);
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
		},
	});
}
