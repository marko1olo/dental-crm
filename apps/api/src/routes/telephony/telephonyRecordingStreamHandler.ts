import * as crypto from "node:crypto";
import * as fs from "node:fs";
import * as http from "node:http";
import * as https from "node:https";
import * as path from "node:path";
import { isValidUuid } from "@dental/shared";
import { and, eq } from "drizzle-orm";
import type { FastifyPluginAsync, FastifyReply, FastifyRequest } from "fastify";
import { defineStreamRoute } from "../../core/routeFactories.js";
import type { TenantDb } from "../../db/client.js";
import { withTenantReadCtx } from "../../db/rls.js";
import { communicationEvents } from "../../db/schema.js";
import { requireVerifiedPrincipal } from "../../security/unifiedAuthPerimeter.js";
import {
	validateSsrfSafeRecordingUrl,
} from "../../services/telephony/telephonySecurity.js";

export type StreamRecordingRouteGeneric = {
	Params: { eventId?: string; id?: string; organizationId?: string };
	Querystring: {
		eventId?: string;
		id?: string;
	};
};

const STREAM_RECORDING_PERMISSION = {
	anyOf: ["communications.read", "clinical.read"],
} as const;

// Аудиозаписи звонков содержат ПДн пациентов (152-ФЗ) — требуется верифицированная сессия сотрудника (staffToken).
const STREAM_RECORDING_AUTH_OPTIONS = {
	allowClinicTokenWithoutStaff: false,
} as const;

const FORBIDDEN_QUERY_SECRET_PARAMS = new Set([
	"adminsecret",
	"admin_secret",
	"stafftoken",
	"staff_token",
	"clinictoken",
	"clinic_token",
	"token",
	"secret",
	"access_token",
	"api_key",
	"apikey",
]);

function detectForbiddenQuerySecretParam(request: FastifyRequest): string | null {
	if (typeof request.query === "object" && request.query !== null) {
		for (const key of Object.keys(request.query)) {
			if (FORBIDDEN_QUERY_SECRET_PARAMS.has(key.toLowerCase())) {
				return key;
			}
		}
	}
	const qIndex = request.url.indexOf("?");
	if (qIndex !== -1) {
		const search = new URLSearchParams(request.url.slice(qIndex + 1));
		for (const key of search.keys()) {
			if (FORBIDDEN_QUERY_SECRET_PARAMS.has(key.toLowerCase())) {
				return key;
			}
		}
	}
	return null;
}

const MAX_AUDIO_STREAM_BYTES = 100 * 1024 * 1024;

export function maskRecordingUrlForLog(rawUrl: string): string {
	if (!URL.canParse(rawUrl)) return "[INVALID_URL]";
	const parsed = new URL(rawUrl);
	return `${parsed.origin}/[REDACTED]`;
}

export function getAudioCacheDir(): string {
	const normalizedCwd = process.cwd().replace(/\\/g, "/");
	const base = normalizedCwd.includes("apps/api") ? ".data" : "apps/api/.data";
	return path.resolve(process.cwd(), base, "audio-cache");
}

export function getAudioCachePath(orgId: string, eventId: string): string {
	if (
		!isValidUuid(orgId) ||
		orgId !== orgId.trim() ||
		!isValidUuid(eventId) ||
		eventId !== eventId.trim()
	) {
		throw new Error("Invalid audio cache parameters: orgId and eventId must be valid UUIDs to prevent path traversal");
	}
	return path.join(getAudioCacheDir(), orgId, `${eventId}.audio`);
}

function readRecordingParams(request: FastifyRequest): {
	rawOrgId?: string | undefined;
	eventId?: string | undefined;
} {
	const params = typeof request.params === "object" && request.params !== null ? request.params : {};
	const query = typeof request.query === "object" && request.query !== null ? request.query : {};
	const rawOrgId = "organizationId" in params && typeof params.organizationId === "string"
		? params.organizationId
		: undefined;
	const eventId =
		("eventId" in params && typeof params.eventId === "string" ? params.eventId : undefined) ||
		("id" in params && typeof params.id === "string" ? params.id : undefined) ||
		("eventId" in query && typeof query.eventId === "string" ? query.eventId : undefined) ||
		("id" in query && typeof query.id === "string" ? query.id : undefined);
	return { rawOrgId, eventId };
}

function isEnoentError(err: unknown): boolean {
	return typeof err === "object" && err !== null && "code" in err && err.code === "ENOENT";
}

function pipeCachedAudioStream(
	reply: FastifyReply,
	stream: fs.ReadStream,
): Promise<void> {
	return new Promise<void>((resolve) => {
		let settled = false;
		const cleanupListeners = () => {
			reply.raw.removeListener("close", onReplyClose);
			reply.raw.removeListener("finish", finish);
			stream.removeListener("end", finish);
			stream.removeListener("error", onStreamError);
			stream.removeListener("close", finish);
		};
		const finish = () => {
			if (settled) return;
			settled = true;
			cleanupListeners();
			resolve();
		};
		const onReplyClose = () => {
			const completed =
				reply.raw.writableEnded === true && reply.raw.writableFinished !== false;
			if (!completed && !stream.destroyed) {
				stream.destroy();
			}
			finish();
		};
		const onStreamError = () => {
			if (!reply.raw.writableEnded) reply.raw.end();
			finish();
		};
		reply.raw.once("close", onReplyClose);
		reply.raw.once("finish", finish);
		stream.once("end", finish);
		stream.once("error", onStreamError);
		stream.once("close", finish);
		stream.pipe(reply.raw);
	});
}

async function executeStreamRecording(params: {
	orgId: string;
	runReadTx: <T>(fn: (tx: TenantDb) => Promise<T>) => Promise<T>;
	request: FastifyRequest;
	reply: FastifyReply;
}) {
	const { orgId, runReadTx, request, reply } = params;
	const forbiddenQueryKey = detectForbiddenQuerySecretParam(request);
	if (forbiddenQueryKey) {
		request.log.warn(
			{ path: request.url.split("?")[0], forbiddenParam: forbiddenQueryKey },
			"[TelephonyStream] Rejected secret/token passed in URL query string",
		);
		return reply.status(400).send({
			error: "QuerySecretForbidden",
			message: "Передача токенов и секретов в адресной строке запрещена. Используйте заголовки авторизации.",
		});
	}

	const { rawOrgId, eventId } = readRecordingParams(request);
	if (rawOrgId && rawOrgId !== orgId) {
		return reply.status(403).send({
			error: "OrganizationMismatch",
			message: "Несовпадение идентификатора организации при доступе к аудиозаписи",
		});
	}

	if (!eventId || !isValidUuid(eventId)) {
		return reply.status(400).send({ error: "InvalidEventId", message: "Invalid event ID format" });
	}

	const eventRow = await runReadTx(async (tx) => {
		const rows = await tx
			.select({ id: communicationEvents.id, recordingUrl: communicationEvents.recordingUrl, audioFormat: communicationEvents.audioFormat })
			.from(communicationEvents)
			.where(and(eq(communicationEvents.id, eventId), eq(communicationEvents.organizationId, orgId)))
			.limit(1);
		return rows[0] || null;
	});

	if (!eventRow?.recordingUrl) {
		return reply.status(404).send({ error: "NotFound", message: "Audio recording not found or inaccessible" });
	}

	const cacheFilePath = getAudioCachePath(orgId, eventId);
	let cacheStat: fs.Stats | null = null;
	try {
		cacheStat = await fs.promises.stat(cacheFilePath);
	} catch (err: unknown) {
		if (!isEnoentError(err)) {
			request.log.debug({ err, eventId, cacheFilePath }, "[TelephonyStream] Unexpected error accessing audio cache file");
		}
		cacheStat = null;
	}

	const contentType = eventRow.audioFormat || "audio/mpeg";

	// 1. Потоковая отдача из локального дискового кэша с поддержкой HTTP Range (206 Partial Content)
	if (cacheStat && cacheStat.size > 0) {
		const totalSize = cacheStat.size;
		const etag = `W/"${eventId}-${totalSize}-${Math.floor(cacheStat.mtimeMs)}"`;

		if (request.headers["if-none-match"] === etag) {
			reply.raw.writeHead(304, {
				ETag: etag,
				"Cache-Control": "private, max-age=86400, stale-while-revalidate=3600",
				"X-Audio-Cache": "HIT",
			});
			reply.raw.end();
			return;
		}

		const rangeHeader = request.headers.range;
		if (rangeHeader) {
			const rangeMatch = rangeHeader.match(/bytes=(\d*)-(\d*)/);
			if (rangeMatch) {
				const rawStart = rangeMatch[1];
				const rawEnd = rangeMatch[2];
				let start = 0;
				let end = totalSize - 1;
				if (!rawStart && !rawEnd) {
					start = -1;
				} else if (!rawStart && rawEnd) {
					const suffixLen = Number.parseInt(rawEnd, 10);
					start = Number.isFinite(suffixLen) && suffixLen > 0
						? Math.max(0, totalSize - suffixLen)
						: -1;
					end = totalSize - 1;
				} else {
					start = rawStart ? Number.parseInt(rawStart, 10) : 0;
					end = rawEnd ? Number.parseInt(rawEnd, 10) : totalSize - 1;
				}

				if (start < 0 || Number.isNaN(start) || Number.isNaN(end) || start > end || start >= totalSize) {
					reply.raw.writeHead(416, {
						"Content-Range": `bytes */${totalSize}`,
						"Accept-Ranges": "bytes",
						"Cache-Control": "private, max-age=86400",
						"X-Audio-Cache": "HIT",
					});
					reply.raw.end();
					return;
				}

				end = Math.min(end, totalSize - 1);
				const chunkSize = end - start + 1;

				reply.raw.writeHead(206, {
					"Content-Range": `bytes ${start}-${end}/${totalSize}`,
					"Accept-Ranges": "bytes",
					"Content-Length": String(chunkSize),
					"Content-Type": contentType,
					"Cache-Control": "private, max-age=86400, stale-while-revalidate=3600",
					ETag: etag,
					"X-Content-Type-Options": "nosniff",
					"X-Audio-Cache": "HIT",
				});

				return pipeCachedAudioStream(
					reply,
					fs.createReadStream(cacheFilePath, { start, end }),
				);
			}
		}

		reply.raw.writeHead(200, {
			"Content-Length": String(totalSize),
			"Content-Type": contentType,
			"Accept-Ranges": "bytes",
			"Cache-Control": "private, max-age=86400, stale-while-revalidate=3600",
			ETag: etag,
			"X-Content-Type-Options": "nosniff",
			"X-Audio-Cache": "HIT",
		});

		return pipeCachedAudioStream(reply, fs.createReadStream(cacheFilePath));
	}

	// 2. Проксирование и прогрев кэша из удалённой АТС с защитой SSRF
	const ssrf = await validateSsrfSafeRecordingUrl(eventRow.recordingUrl);
	if (!ssrf.valid || !ssrf.parsedUrl) {
		request.log.error(
			{ eventId, url: maskRecordingUrlForLog(eventRow.recordingUrl), reason: ssrf.error },
			"[TelephonyStream] SSRF check rejected",
		);
		return reply.status(403).send({ error: "ForbiddenRecordingUrl", message: "Audio URL failed security verification" });
	}

	const targetUrl = ssrf.parsedUrl;
	return new Promise<void>((resolve) => {
		let settled = false;
		let activeCacheStream: fs.WriteStream | null = null;
		let activeTempFilePath = "";
		let abortedByClient = false;
		let proxyReq: http.ClientRequest | null = null;

		const cleanupTempFile = async (tempPath: string) => {
			if (!tempPath) return;
			try {
				await fs.promises.unlink(tempPath);
			} catch (unlinkErr: unknown) {
				if (!isEnoentError(unlinkErr)) {
					request.log.debug({ err: unlinkErr, tempPath }, "[TelephonyStream] Failed to unlink temp cache file");
				}
			}
		};

		const onReplyClose = () => {
			const completed =
				reply.raw.writableEnded === true && reply.raw.writableFinished !== false;
			if (!completed) {
				abortedByClient = true;
				if (proxyReq && !proxyReq.destroyed) proxyReq.destroy();
				if (activeCacheStream && !activeCacheStream.destroyed) {
					activeCacheStream.destroy();
					activeCacheStream = null;
				}
				if (activeTempFilePath) {
					void cleanupTempFile(activeTempFilePath);
				}
				done();
			}
		};

		const done = () => {
			if (!settled) {
				settled = true;
				reply.raw.removeListener("close", onReplyClose);
				resolve();
			}
		};

		reply.raw.once("close", onReplyClose);

		const client = targetUrl.protocol === "https:" ? https : http;
		const reqHeaders: Record<string, string> = {
			"User-Agent": "DenteDentalCRM-AudioProxy/1.0",
		};
		if (request.headers.range) {
			reqHeaders.range = request.headers.range;
		}
		if (request.headers["if-none-match"]) {
			reqHeaders["If-None-Match"] = request.headers["if-none-match"];
		}

		const activeReq = client.get(targetUrl.href, { timeout: 10000, headers: reqHeaders }, async (proxyRes) => {
			const statusCode = proxyRes.statusCode || 500;
			if (statusCode === 304) {
				proxyRes.resume();
				reply.raw.writeHead(304, {
					"Cache-Control": "private, max-age=86400, stale-while-revalidate=3600",
					"X-Audio-Cache": "MISS",
				});
				reply.raw.end();
				return done();
			}
			if (statusCode < 200 || statusCode >= 300) {
				proxyRes.resume();
				if (!reply.raw.headersSent) {
					reply.status(502).send({ error: "BadGateway", message: `PBX audio server returned status ${statusCode}` });
				}
				return done();
			}

			const declaredLenRaw = proxyRes.headers["content-length"];
			const declaredLen = typeof declaredLenRaw === "string" ? Number.parseInt(declaredLenRaw, 10) : Number.NaN;
			if (Number.isFinite(declaredLen) && declaredLen > MAX_AUDIO_STREAM_BYTES) {
				proxyRes.destroy();
				activeReq.destroy();
				if (!reply.raw.headersSent) {
					reply.status(413).send({ error: "RecordingTooLarge", message: "Аудиозапись превышает допустимый размер (100 МБ)." });
				}
				return done();
			}

			const upstreamContentType = proxyRes.headers["content-type"] || contentType;
			const responseHeaders: Record<string, string> = {
				"Content-Type": upstreamContentType,
				"Accept-Ranges": "bytes",
				"Cache-Control": "private, max-age=86400, stale-while-revalidate=3600",
				"X-Content-Type-Options": "nosniff",
				"X-Audio-Cache": "MISS",
			};
			if (proxyRes.headers["content-length"]) {
				responseHeaders["Content-Length"] = proxyRes.headers["content-length"];
			}
			if (proxyRes.headers["content-range"]) {
				responseHeaders["Content-Range"] = proxyRes.headers["content-range"];
			}
			if (proxyRes.headers.etag) {
				responseHeaders.ETag = proxyRes.headers.etag;
			}

			// Прогрев кэша на диске при получении полного аудиопотока (200 OK)
			let cacheWriteStream: fs.WriteStream | null = null;
			let tempFilePath = "";
			if (statusCode === 200 && !abortedByClient) {
				try {
					const orgCacheDir = path.dirname(cacheFilePath);
					await fs.promises.mkdir(orgCacheDir, { recursive: true });
					tempFilePath = `${cacheFilePath}.tmp-${crypto.randomUUID()}`;
					cacheWriteStream = fs.createWriteStream(tempFilePath);
					activeCacheStream = cacheWriteStream;
					activeTempFilePath = tempFilePath;
					cacheWriteStream.on("error", (writeErr) => {
						request.log.warn({ err: writeErr, eventId }, "[TelephonyStream] Audio cache write error");
						cacheWriteStream?.destroy();
						cacheWriteStream = null;
						activeCacheStream = null;
						void cleanupTempFile(tempFilePath);
					});
				} catch (err) {
					request.log.warn({ err, eventId }, "[TelephonyStream] Failed to initialize audio cache write stream");
					cacheWriteStream = null;
				}
			}

			if (abortedByClient) {
				proxyRes.destroy();
				if (cacheWriteStream) {
					cacheWriteStream.destroy();
					void cleanupTempFile(tempFilePath);
				}
				return done();
			}

			reply.raw.writeHead(statusCode === 206 ? 206 : 200, responseHeaders);

			let streamedBytes = 0;
			let streamTerminated = false;

			const abortStream = async (reason: string, err?: unknown) => {
				if (streamTerminated) return;
				streamTerminated = true;
				if (err) {
					request.log.warn({ err, eventId }, reason);
				} else {
					request.log.warn({ eventId, streamedBytes }, reason);
				}
				if (!proxyRes.destroyed) proxyRes.destroy();
				if (!activeReq.destroyed) activeReq.destroy();
				if (cacheWriteStream) {
					cacheWriteStream.destroy();
					cacheWriteStream = null;
					activeCacheStream = null;
				}
				if (tempFilePath) {
					await cleanupTempFile(tempFilePath);
				}
				if (!reply.raw.headersSent) {
					reply.status(500).send({ error: "StreamError", message: "Failed to stream audio" });
				} else if (!reply.raw.writableEnded) {
					reply.raw.end();
				}
				done();
			};

			const onDrain = () => {
				if (!streamTerminated && !proxyRes.destroyed) {
					proxyRes.resume();
				}
			};
			reply.raw.on("drain", onDrain);

			proxyRes.on("data", (chunk: Buffer) => {
				if (streamTerminated) return;
				streamedBytes += chunk.length;
				if (streamedBytes > MAX_AUDIO_STREAM_BYTES) {
					void abortStream("[TelephonyStream] Audio stream exceeded maxBytes limit (100 MB)");
					return;
				}
				if (!reply.raw.writableEnded && !reply.raw.destroyed) {
					const canContinue = reply.raw.write(chunk);
					if (!canContinue) {
						proxyRes.pause();
					}
				}
				if (cacheWriteStream && !cacheWriteStream.destroyed) {
					cacheWriteStream.write(chunk);
				}
			});

			proxyRes.on("end", () => {
				reply.raw.off("drain", onDrain);
				if (streamTerminated) return;
				streamTerminated = true;
				if (!reply.raw.writableEnded) reply.raw.end();
				if (cacheWriteStream && tempFilePath) {
					const finalStream = cacheWriteStream;
					const finalTempPath = tempFilePath;
					cacheWriteStream = null;
					activeCacheStream = null;
					finalStream.end(async () => {
						try {
							await fs.promises.rename(finalTempPath, cacheFilePath);
						} catch (renameErr) {
							request.log.warn({ err: renameErr, finalTempPath, cacheFilePath }, "[TelephonyStream] Failed to commit audio cache file");
							await cleanupTempFile(finalTempPath);
						}
					});
				}
				done();
			});

			proxyRes.on("error", (proxyErr) => {
				reply.raw.off("drain", onDrain);
				void abortStream("[TelephonyStream] Stream error from PBX audio proxy", proxyErr);
			});
		});
		proxyReq = activeReq;

		activeReq.on("timeout", () => {
			activeReq.destroy();
			if (!reply.raw.headersSent) {
				reply.status(504).send({ error: "GatewayTimeout", message: "Timeout connecting to PBX audio server" });
			} else if (!reply.raw.writableEnded) {
				reply.raw.end();
			}
			done();
		});

		activeReq.on("error", (reqErr) => {
			if (abortedByClient) return done();
			request.log.warn(
				{ err: reqErr, eventId, targetUrl: maskRecordingUrlForLog(targetUrl.href) },
				"[TelephonyStream] Connection error to PBX audio storage",
			);
			if (!reply.raw.headersSent) {
				reply.status(502).send({ error: "BadGateway", message: "Unable to connect to PBX audio storage" });
			} else if (!reply.raw.writableEnded) {
				reply.raw.end();
			}
			done();
		});
	});
}

export async function handleStreamRecording(
	request: FastifyRequest<StreamRecordingRouteGeneric>,
	reply: FastifyReply,
) {
	// Авторизация передается строго через HTTP-заголовки (x-dente-staff-token, Authorization).
	// Передача токенов и секретов в открытом GET query запрещена в целях безопасности ПДн и предотвращения утечки в логах.
	const forbiddenQueryKey = detectForbiddenQuerySecretParam(request);
	if (forbiddenQueryKey) {
		request.log.warn(
			{ path: request.url.split("?")[0], forbiddenParam: forbiddenQueryKey },
			"[TelephonyStream] Rejected secret/token passed in URL query string",
		);
		return reply.status(400).send({
			error: "QuerySecretForbidden",
			message: "Передача токенов и секретов в адресной строке запрещена. Используйте заголовки авторизации.",
		});
	}
	const principal = await requireVerifiedPrincipal(
		request,
		reply,
		STREAM_RECORDING_PERMISSION,
		STREAM_RECORDING_AUTH_OPTIONS,
	);
	if (!principal) return reply;
	const orgId = principal.organizationId;
	return executeStreamRecording({
		orgId,
		runReadTx: (fn) => withTenantReadCtx(orgId, fn),
		request,
		reply,
	});
}

export const telephonyRecordingStreamHandler = handleStreamRecording;

export const telephonyRecordingStreamRoutes: FastifyPluginAsync = async (server) => {
	const paths = [
		"/recordings/:eventId/stream",
		"/recordings/:eventId",
	] as const;

	for (const path of paths) {
		defineStreamRoute(server, {
			method: "GET",
			path,
			permission: STREAM_RECORDING_PERMISSION,
			authOptions: STREAM_RECORDING_AUTH_OPTIONS,
			handler: async ({ organizationId, runReadTx, request, reply }) => {
				if (!organizationId) {
					return reply.status(401).send({
						error: "AuthRequired",
						message: "Требуется авторизация рабочего кабинета клиники.",
					});
				}
				return executeStreamRecording({
					orgId: organizationId,
					runReadTx,
					request,
					reply,
				});
			},
		});
	}
};
