/**
 * idempotencyPlugin.ts — Fastify Universal Idempotency & Tenant Shield Guard Plugin.
 *
 * Enforces exactly-once execution for ALL mutating HTTP requests (POST, PUT, PATCH, DELETE):
 *   - For `defineTenantMutation` routes (`routeFactoryKind === "tenant_mutation"`), exposes
 *     plugin policy via `fastify._denteIdempotencyConfig` so `executeIdempotentMutationTx`
 *     performs idempotency locking, payload hash checking, business mutation, and completion
 *     persistence inside a single PostgreSQL transaction.
 *   - For legacy `app.post`/`defineStreamRoute` mutations without `tenant_mutation`, guards via
 *     `preHandler` / `onSend` / `onError` against `BoundedTtlMap` and `idempotency_keys`.
 */

import { createHash } from "node:crypto";
import { computePayloadHash } from "@dental/shared";
import type {
	FastifyInstance,
	FastifyPluginAsync,
	FastifyReply,
	FastifyRequest,
} from "fastify";
import fp from "fastify-plugin";
import { isAutomatedRun } from "../env/requiredEnv.js";
import {
	extractIdempotencyKey,
	extractPgErrorCode,
	extractTenantId,
	isValidUuid,
} from "./idempotencyModules/idempotencyHeaderParser.js";
import {
	type GenericIdempotencyRecord,
	handleCachedRecord,
	sendConflict,
} from "./idempotencyModules/idempotencyReplayResponder.js";
import {
	buildIdempotencyMemKey,
	cleanupOnUncaughtError,
	clearInMemoryIdempotencyCache,
	deleteInMemoryIdempotencyRecord,
	getInMemoryIdempotencyRecord,
	IDEMPOTENCY_DB_TTL_MS,
	IDEMPOTENCY_PURGE_INTERVAL_MS,
	IDEMPOTENCY_PURGE_MAX_BATCH_SIZE,
	isLockStale,
	persistResponseOrEvictOnFailure,
	purgeExpiredIdempotencyKeysBatch,
	queryDatabaseIdempotencyRecord,
	reclaimStaleLock,
	recordInFlightToDatabase,
	setInMemoryIdempotencyRecord,
	STALE_LOCK_THRESHOLD_MS,
} from "./idempotencyModules/idempotencyStorageEngine.js";
import type { IdempotencyContext } from "./idempotencyModules/idempotencyTypes.js";

export interface RegisteredIdempotencyConfig {
	readonly headerName: string | undefined;
	readonly allowedMethods: ReadonlySet<string>;
	readonly retryAfterSeconds: number;
	readonly exemptPaths: ReadonlyArray<string | RegExp>;
}

declare module "fastify" {
	interface FastifyRequest {
		_idempotencyContext?: IdempotencyContext | undefined;
	}
	interface FastifyInstance {
		_denteIdempotencyConfig?: RegisteredIdempotencyConfig | undefined;
	}
}

export interface IdempotencyPluginOptions {
	/** Header name to check for idempotency key. Defaults to 'x-idempotency-key'. */
	headerName?: string | undefined;
	/** Mutating HTTP methods to guard. Defaults to ['POST', 'PUT', 'PATCH', 'DELETE']. */
	methods?: string[] | undefined;
	/** Value for Retry-After header in seconds for in-flight requests. Defaults to 1. */
	retryAfterSeconds?: number | undefined;
	/** Global disable switch. */
	disabled?: boolean | undefined;
	/** Paths or patterns exempt from Idempotency-Key requirement. */
	exemptPaths?: Array<string | RegExp> | undefined;
	/** Deprecated: previously used path enforcement list. */
	enforceForPaths?: Array<string | RegExp> | undefined;
}

/**
 * Standard exempt paths for authentication, healthchecks, and external third-party webhooks.
 */
export const DEFAULT_IDEMPOTENCY_EXEMPT_PATHS: RegExp[] = [
	/^\/api\/auth\/(?:login|refresh|logout|staff\/unlock)$/,
	/^\/api\/portal\/auth\/(?:send-code|verify-code|send-otp|verify-otp|refresh|logout|telegram-webapp)$/,
	/^\/api\/portal\/kiosk\/checkin$/,
	/^\/api\/(?:v1\/public\/budgets|portal\/budget)\/[^/]+\/(?:verify(?:-pin)?|view)$/,
	/^\/api\/public\/consents\/sign$/,
	/^\/api\/public\/signing-packets\/[^/]+\/(?:send-otp|sign)$/,
	/^\/api\/p\/[^/]+$/,
	/^\/(?:api\/)?(?:health|ping)$/,
	/^\/api\/telephony(?:\/.*)?\/webhook$/,
	/^\/api\/(?:v1\/webhooks\/whatsapp|whatsapp\/webhook)$/,
	/^\/api\/public\/[^/]+\/vk\/webhook$/,
	/^\/api\/bots\/webhook\/[^/]+\/[^/]+$/,
	/^\/api\/communications\/receipts\/(?:smsru|smsc)$/,
	/^\/api\/integrations\/diagnocat\/webhook$/,
	/^\/api\/clinical-ai\/webhook$/,
	/^\/api\/integrations\/flexbe\/webhook$/,
	/^\/api\/integrations\/(?:prodoctorov|medflex)(?:\/[^/]+)?\/webhook(?:\/booking)?$/,
	/^\/api\/integrations\/aggregators\/[^/]+(?:\/[^/]+)?\/webhook$/,
	/^\/api\/telegram\/webhook(?:\/(?:token\/[^/]+|[^/]+(?:\/[^/]+)?))?$/,
	/^\/api\/payments\/sberbank\/webhook$/,
	/^\/api\/payments\/sberbank\/pos\/webhook$/,
	/^\/api\/payments\/sberbank\/qr\/webhook$/,
	/^\/api\/payments\/sberpos\/webhook$/,
	/^\/api\/acquiring\/webhooks\/.+$/,
	/^\/api\/sberbank\/webhook$/,
	/^\/api\/sbp\/webhook$/,
	/^\/api\/billing\/sbp\/webhook$/,
	/^\/api\/fiscal\/validate$/,
	/^\/api\/supply\/edo\/upd\/parse$/,
	/^\/api\/ortho\/courses\/[^/]+\/terminate-zozpp\/preview$/,
	/^\/api\/settings\/v2\/test-connection\/[^/]+$/,
	/^\/api\/settings\/v2\/config-bundle\/preview-diff$/,
	/^\/api\/sync\/(?:gateway|push|pull|mesh\/exchange)$/,
	/^\/api\/webhooks\/booking\/[^/]+$/,
	/^\/api\/insurance\/guarantee-letters\/parse-document$/,
	/^\/api\/insurance\/coverage-check$/,
	/^\/api\/currency\/consolidate$/,
	/^\/api\/fleet\/heartbeat$/,
	/^\/api\/fleet\/restore-drill\/run$/,
	/^\/api\/open\/v2\/.*$/,
	/^\/api\/platform\/webhooks\/[^/]+\/test$/,
];

export type { IdempotencyPluginOptions as PluginOptions };
export {
	extractTenantId,
	extractIdempotencyKey,
	extractPgErrorCode,
	clearInMemoryIdempotencyCache,
	purgeExpiredIdempotencyKeysBatch,
	reclaimStaleLock,
	isLockStale,
	STALE_LOCK_THRESHOLD_MS,
};

function isPlainJsonRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isTenantMutationFactoryRoute(request: FastifyRequest): boolean {
	const routeConfig: unknown = request.routeOptions?.config;
	if (typeof routeConfig !== "object" || routeConfig === null) {
		return false;
	}
	return Reflect.get(routeConfig, "routeFactoryKind") === "tenant_mutation";
}

const idempotencyPluginAsync: FastifyPluginAsync<IdempotencyPluginOptions> = async (
	fastify: FastifyInstance,
	options: IdempotencyPluginOptions = {},
) => {
	if (options.disabled) return;

	const headerName = options.headerName?.toLowerCase();
	const allowedMethods = new Set(
		(options.methods ?? ["POST", "PUT", "PATCH", "DELETE"]).map((m) =>
			m.toUpperCase(),
		),
	);
	const retryAfter = options.retryAfterSeconds ?? 1;
	const exemptPaths = [
		...DEFAULT_IDEMPOTENCY_EXEMPT_PATHS,
		...(options.exemptPaths ?? []),
	];

	const registeredConfig: RegisteredIdempotencyConfig = {
		headerName,
		allowedMethods,
		retryAfterSeconds: retryAfter,
		exemptPaths,
	};
	if (!fastify.hasDecorator("_denteIdempotencyConfig")) {
		fastify.decorate("_denteIdempotencyConfig", registeredConfig);
	} else {
		fastify._denteIdempotencyConfig = registeredConfig;
	}

	// Periodic bounded batch purge of expired idempotency_keys in production runtime
	if (!isAutomatedRun() && process.env.DENTAL_STATE_PERSISTENCE !== "off") {
		const purgeTimer = setInterval(() => {
			void purgeExpiredIdempotencyKeysBatch({
				ttlMs: IDEMPOTENCY_DB_TTL_MS,
				batchSize: IDEMPOTENCY_PURGE_MAX_BATCH_SIZE,
			}).catch((purgeErr: unknown) => {
				fastify.log.warn(
					{ err: purgeErr },
					"[IdempotencyPlugin] Periodic TTL purge of expired idempotency_keys failed",
				);
			});
		}, IDEMPOTENCY_PURGE_INTERVAL_MS);
		purgeTimer.unref();

		fastify.addHook("onClose", async () => {
			clearInterval(purgeTimer);
		});
	}

	// 1. PRE-HANDLER HOOK (legacy / non-tenant_mutation routes only)
	fastify.addHook(
		"preHandler",
		async (request: FastifyRequest, reply: FastifyReply) => {
			if (isTenantMutationFactoryRoute(request)) {
				return;
			}

			if (!allowedMethods.has(request.method.toUpperCase())) {
				return;
			}

			const url = request.url.split("?")[0] || request.url;
			const isExempt = exemptPaths.some((p) =>
				typeof p === "string" ? url === p || url.startsWith(p) : p.test(url),
			);

			if (isExempt) {
				return;
			}

			const idempotencyKey = extractIdempotencyKey(request, headerName);
			if (!idempotencyKey || !isValidUuid(idempotencyKey)) {
				reply.code(400);
				return reply.send({
					error: "IdempotencyKeyRequired",
					message:
						"Idempotency-Key header (UUIDv7) is required for mutating requests",
				});
			}

			const bodyObj: unknown = request.body;
			const isStreamPayload =
				typeof bodyObj === "object" &&
				bodyObj !== null &&
				"pipe" in bodyObj &&
				typeof bodyObj.pipe === "function";
			// Buffer-тело хешируем ПО ФАКТИЧЕСКИМ БАЙТАМ. БЫЛО: hash(длина + content-type)
			// — два разных файла одного размера на одном route+tenant+key давали
			// одинаковый payloadHash, и второй запрос получал replay ОТВЕТА ПЕРВОГО
			// (exactly-once молча возвращал чужой результат). Буфер уже в памяти —
			// хеширование байтов не нарушает Zero-Buffer. Для стримов перечитать тело
			// нельзя — hash по длине остаётся осознанным компромиссом.
			const payloadHash = Buffer.isBuffer(bodyObj)
				? `${computePayloadHash({
						contentType: request.headers["content-type"] ?? "",
					})}:bin:${createHash("sha256").update(bodyObj).digest("hex")}`
				: isStreamPayload
					? computePayloadHash({
							__streamUpload: true,
							contentType: request.headers["content-type"] ?? "",
							contentLength: request.headers["content-length"] ?? "",
						})
					: computePayloadHash(bodyObj ?? {});
			const tenantId = extractTenantId(request);
			const useDatabase =
				process.env.DENTAL_STATE_PERSISTENCE !== "off" &&
				tenantId !== null &&
				isValidUuid(tenantId);

			// Step 1: Bounded In-Memory Fast-Path Lock & Deduplication
			const memScope =
				tenantId ?? `unscoped:${request.method.toUpperCase()}:${url}`;
			const memKey = buildIdempotencyMemKey(memScope, idempotencyKey);
			const existingMem = getInMemoryIdempotencyRecord(memKey);

			if (existingMem) {
				if (
					existingMem.action === "in_flight" &&
					Date.now() - existingMem.createdAt > STALE_LOCK_THRESHOLD_MS
				) {
					deleteInMemoryIdempotencyRecord(memKey);
				} else {
					return handleCachedRecord(
						reply,
						idempotencyKey,
						payloadHash,
						existingMem,
						retryAfter,
						() => deleteInMemoryIdempotencyRecord(memKey),
					);
				}
			}

			setInMemoryIdempotencyRecord(memKey, {
				idempotencyKey,
				payloadHash,
				responseStatus: 0,
				responseJson: null,
				action: "in_flight",
				createdAt: Date.now(),
			});

			if (useDatabase && tenantId) {
				let foundDbRecord: GenericIdempotencyRecord | undefined;

				try {
					const dbRes = await queryDatabaseIdempotencyRecord(
						tenantId,
						idempotencyKey,
					);
					foundDbRecord = dbRes.existingIdemKey;
				} catch (dbReadErr) {
					request.log.warn(
						{ error: dbReadErr, idempotencyKey },
						"[IdempotencyPlugin] Failed to read idempotency records from DB, proceeding to transactional in-flight lock",
					);
				}

				if (
					foundDbRecord &&
					foundDbRecord.status === "in_flight" &&
					isLockStale(foundDbRecord.lockedAt)
				) {
					const reclaimed = await reclaimStaleLock(
						tenantId,
						idempotencyKey,
						payloadHash,
					);
					if (reclaimed) {
						request.log.warn(
							{ tenantId, idempotencyKey },
							"[IdempotencyPlugin] Reclaimed zombie in-flight lock older than 60s",
						);
						request._idempotencyContext = {
							idempotencyKey,
							organizationId: tenantId,
							memScope,
							payloadHash,
							useDatabase,
						};
						return;
					}
				}

				if (foundDbRecord) {
					return handleCachedRecord(
						reply,
						idempotencyKey,
						payloadHash,
						foundDbRecord,
						retryAfter,
						() => deleteInMemoryIdempotencyRecord(memKey),
						(replayedStatus, replayedBody) => {
							setInMemoryIdempotencyRecord(memKey, {
								idempotencyKey,
								payloadHash,
								responseStatus: replayedStatus,
								responseJson: isPlainJsonRecord(replayedBody)
									? replayedBody
									: null,
								action: "completed",
								createdAt: Date.now(),
							});
						},
					);
				}

				const inFlightRes = await recordInFlightToDatabase(
					tenantId,
					idempotencyKey,
					payloadHash,
				);
				if (!inFlightRes.success) {
					deleteInMemoryIdempotencyRecord(memKey);
					if (inFlightRes.isConflict) {
						return sendConflict(reply, idempotencyKey, "in_flight", retryAfter);
					}
					request.log.error(
						{ error: inFlightRes.error, idempotencyKey },
						"[IdempotencyPlugin] Failed to write in-flight record to DB",
					);
					const pgCode = extractPgErrorCode(inFlightRes.error);
					if (pgCode === "23503") {
						// ROT-031/N-1: FK-мимо означает, что тенанта нет в БД этого пула (тестовый
						// токен, чужая БД, гость). Плагин не вправе маскировать auth/валидацию
						// роута ответом 400 — деградируем в in-memory дедуп и отдаём решение
						// фабричному периметру/хендлеру (401/403/404 по контракту роута).
						request.log.warn(
							{ tenantId, idempotencyKey },
							"[IdempotencyPlugin] Organization not found for DB lock; degrading to in-memory dedup",
						);
						request._idempotencyContext = {
							idempotencyKey,
							organizationId: tenantId,
							memScope,
							payloadHash,
							useDatabase: false,
						};
						return;
					}
					return reply.code(503).send({
						error: "IdempotencyStoreUnavailable",
						message:
							"Хранилище идемпотентности временно недоступно. Повторите запрос позже.",
					});
				}
			}

			request._idempotencyContext = {
				idempotencyKey,
				organizationId: tenantId,
				memScope,
				payloadHash,
				useDatabase,
			};
		},
	);

	// 2. ON-SEND HOOK (legacy / non-tenant_mutation routes only)
	fastify.addHook(
		"onSend",
		async (
			request: FastifyRequest,
			reply: FastifyReply,
			payload: unknown,
		) => {
			if (isTenantMutationFactoryRoute(request)) {
				return payload;
			}

			const ctx = request._idempotencyContext;
			if (!ctx) {
				return payload;
			}

			let parsedJson: Record<string, unknown> | null = null;
			if (typeof payload === "string" && payload.trim()) {
				try {
					const parsed: unknown = JSON.parse(payload);
					parsedJson = isPlainJsonRecord(parsed) ? parsed : { data: parsed };
				} catch (parseErr: unknown) {
					request.log.debug(
						{ err: parseErr, idempotencyKey: ctx.idempotencyKey },
						"[IdempotencyPlugin] Non-JSON string response stored as text wrapper",
					);
					parsedJson = { text: payload };
				}
			} else if (isPlainJsonRecord(payload)) {
				parsedJson = payload;
			}

			await persistResponseOrEvictOnFailure(
				ctx,
				reply.statusCode,
				parsedJson,
				(details, msg) => request.log.error(details, msg),
			);

			reply.header("X-Idempotency-Key", ctx.idempotencyKey);
			reply.header("Idempotency-Key", ctx.idempotencyKey);
			return payload;
		},
	);

	// 3. ON-ERROR HOOK (legacy / non-tenant_mutation routes only)
	fastify.addHook(
		"onError",
		async (
			request: FastifyRequest,
			_reply: FastifyReply,
			_error: Error,
		) => {
			if (isTenantMutationFactoryRoute(request)) {
				return;
			}

			const ctx = request._idempotencyContext;
			if (!ctx) return;
			await cleanupOnUncaughtError(ctx);
		},
	);
};

export const idempotencyPlugin = fp(idempotencyPluginAsync, {
	name: "dente-idempotency-plugin",
	fastify: "5.x",
});
