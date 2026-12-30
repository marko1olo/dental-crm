/**
 * aggregatorsRoutes.ts — Fastify-маршруты шины агрегаторов и карт РФ + СНГ (W50 / H-24).
 *
 * Все маршруты регистрируются строго через `routeFactories.ts` (`definePublicRoute`,
 * `defineWebhookRoute`, `defineTenantQuery`, `defineStreamRoute`) с полным TX-split
 * и нулевой утечкой ПДн в публичных фидах.
 */

import { Readable } from "node:stream";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import {
	definePublicRoute,
	defineStreamRoute,
	defineTenantQuery,
	defineWebhookRoute,
} from "../../../core/routeFactories.js";
import { type TenantDb, withTenantReadCtx, withTenantWriteCtx } from "../../../db/rls.js";
import { extractIdempotencyKey } from "../../../plugins/idempotencyModules/idempotencyHeaderParser.js";
import { organizationExistsInTenantCtx } from "../../../security/publicTokenResolver.js";
import { requireVerifiedPrincipal } from "../../../security/unifiedAuthPerimeter.js";
import { isValidUuid } from "../../../utils/httpIdempotency.js";
import {
	computeAggregatorRoiReportInTx,
	indexAggregatorPublicRoutes,
	listAggregatorConfigsInTx,
	loadAggregatorConfigInTx,
	recordAggregatorAuthStatusInTx,
	resolveAggregatorOrgByClinicExternalId,
	resolveAggregatorOrgBySlug,
	saveAggregatorSettingsInTx,
	validateAggregatorSettingsUrls,
} from "./aggregatorConfigService.js";
import { getAggregatorAdapter } from "./aggregatorRegistry.js";
import {
	calculatePublicSlotsForAggregatorInTx,
	handleAggregatorWebhookInTx,
	recordSlotClickedWithTxSplit,
	syncAppointmentStatusWithTxSplit,
} from "./aggregatorSlotCoordinator.js";
import {
	AggregatorGatewayError,
	isPlainRecord,
} from "./aggregatorTransport.js";
import {
	aggregatorChannelSchema,
	aggregatorHealthProbeBodySchema,
	aggregatorRoiQuerySchema,
	aggregatorSettingsUpdateSchema,
	aggregatorSlotsQuerySchema,
	aggregatorStatusSyncBodySchema,
	aggregatorWebhookBodySchema,
	type AggregatorServiceDeps,
	slotClickedBodySchema,
} from "./aggregatorTypes.js";
import {
	generateYandexMedicineYmlFeed,
	invalidateYandexMedicineYmlCache,
} from "./yandexMedicineYmlFeed.js";

const AGGREGATORS_AUTH_OPTIONS = {
	allowClinicTokenWithoutStaff: true,
} as const;

const orgSlugParamsSchema = z
	.object({
		orgSlug: z.string().trim().min(1).max(160),
	})
	.strict();

const ymlFeedQuerySchema = z
	.object({
		refresh: z.enum(["0", "1", "true", "false"]).optional(),
	})
	.strict();

const channelParamsSchema = z
	.object({
		channel: aggregatorChannelSchema,
	})
	.strict();

const scopedWebhookParamsSchema = z
	.object({
		channel: aggregatorChannelSchema,
		clinicExternalId: z.string().trim().min(1).max(160),
	})
	.strict();

const MAX_AGGREGATOR_WEBHOOK_BYTES = 1024 * 1024;
const rawAggregatorWebhookBuffers = new WeakMap<FastifyRequest, Buffer>();

function extractRawBodyBuffer(request: FastifyRequest): Buffer {
	const captured = rawAggregatorWebhookBuffers.get(request);
	if (captured) return captured;
	if (Buffer.isBuffer(request.body)) return request.body;
	if (typeof request.body === "string") {
		return Buffer.from(request.body, "utf8");
	}
	return Buffer.from(JSON.stringify(request.body ?? {}), "utf8");
}

function buildTxRunner(organizationId: string) {
	return {
		runReadTx: <T>(fn: (tx: TenantDb) => Promise<T>) =>
			withTenantReadCtx(organizationId, fn),
		runWriteTx: <T>(fn: (tx: TenantDb) => Promise<T>) =>
			withTenantWriteCtx(organizationId, fn),
	};
}

export async function registerAggregatorsRouteEndpoints(
	app: FastifyInstance,
	deps: AggregatorServiceDeps = {},
): Promise<void> {
	// 1. Публичный кэшируемый YML-фид для Яндекс Медицины и Поиска (Zero-PHI)
	definePublicRoute(app, {
		method: "GET",
		path: "/api/public/feeds/:orgSlug/yandex-medicine.yml",
		reason: "Публичный Zero-PHI YML-фид врачей и услуг для Яндекс Медицины",
		paramsSchema: orgSlugParamsSchema,
		querySchema: ymlFeedQuerySchema,
		handler: async ({ params, query, request, reply }) => {
			const organizationId = await resolveAggregatorOrgBySlug(params.orgSlug);
			if (!organizationId) {
				return reply.status(404).send({
					error: "OrganizationNotFound",
					message: `Клиника '${params.orgSlug}' не найдена.`,
				});
			}

			const bypassCache = query.refresh === "1" || query.refresh === "true";
			const proto =
				typeof request.headers["x-forwarded-proto"] === "string"
					? request.headers["x-forwarded-proto"]
					: "https";
			const host =
				typeof request.headers.host === "string" && request.headers.host.trim().length > 0
					? request.headers.host.trim()
					: undefined;
			const basePublicUrl = host ? `${proto}://${host}` : undefined;

			let feed: Awaited<ReturnType<typeof generateYandexMedicineYmlFeed>>;
			try {
				feed = await withTenantReadCtx(organizationId, (tx) =>
					generateYandexMedicineYmlFeed(tx, {
						organizationId,
						orgSlug: params.orgSlug,
						basePublicUrl,
						bypassCache,
					}),
				);
			} catch (err: unknown) {
				if (err instanceof AggregatorGatewayError) {
					return reply.status(err.statusCode).send({
						error: err.code,
						message: err.message,
					});
				}
				throw err;
			}

			return reply
				.header("Content-Type", "application/xml; charset=utf-8")
				.header("Cache-Control", "public, max-age=300")
				.header("X-Dente-Feed-Cache", feed.cacheHit ? "HIT" : "MISS")
				.status(200)
				.send(feed.xml);
		},
	});

	// 2. Выдача свободных слотов агрегаторам в IANA таймзоне клиники (Zero-PHI)
	definePublicRoute(app, {
		method: "GET",
		path: "/api/integrations/aggregators/:channel/slots",
		reason: "Публичная выдача свободных слотов без ПДн для агрегаторов и карт",
		paramsSchema: channelParamsSchema,
		querySchema: aggregatorSlotsQuerySchema,
		handler: async ({ params, query, request, reply }) => {
			let organizationId: string | null = null;
			if (query.clinicExternalId) {
				organizationId = await resolveAggregatorOrgByClinicExternalId(
					params.channel,
					query.clinicExternalId,
				);
				if (!organizationId) {
					return reply.status(404).send({
						error: "ClinicIntegrationNotFound",
						message: `Интеграция '${query.clinicExternalId}' для канала ${params.channel} не найдена.`,
					});
				}
			} else if (query.organizationId) {
				organizationId = await organizationExistsInTenantCtx(query.organizationId);
				if (!organizationId) {
					return reply.status(404).send({
						error: "OrganizationNotFound",
						message: "Организация не найдена.",
					});
				}
			} else {
				const principal = await requireVerifiedPrincipal(
					request,
					reply,
					"settings.read",
					AGGREGATORS_AUTH_OPTIONS,
				);
				if (!principal) return reply;
				organizationId = principal.organizationId;
			}

			const { slotsResult, channelConfig } = await withTenantReadCtx(
				organizationId,
				async (tx) => {
					const slots = await calculatePublicSlotsForAggregatorInTx(tx, {
						organizationId,
						channel: params.channel,
						query,
					});
					const cfg = await loadAggregatorConfigInTx(tx, organizationId, params.channel, false);
					return { slotsResult: slots, channelConfig: cfg };
				},
			);

			const adapter = getAggregatorAdapter(params.channel);
			return reply.status(200).send(adapter.formatPublicSlots(slotsResult, channelConfig));
		},
	});

	// 3. Входящие вебхуки бронирования/отмены/неявки/кликов от всех 6 агрегаторов
	await app.register(async (webhookScope) => {
		webhookScope.addHook("preParsing", async (request, _reply, payload) => {
			const declaredLen = Number(request.headers["content-length"] ?? 0);
			if (Number.isFinite(declaredLen) && declaredLen > MAX_AGGREGATOR_WEBHOOK_BYTES) {
				const err: Error & { statusCode?: number; code?: string } = new Error(
					"Размер тела webhook агрегатора превышает 1 МБ.",
				);
				err.statusCode = 413;
				err.code = "PayloadTooLarge";
				throw err;
			}
			const chunks: Buffer[] = [];
			let totalBytes = 0;
			for await (const chunk of payload) {
				const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
				totalBytes += buf.byteLength;
				if (totalBytes > MAX_AGGREGATOR_WEBHOOK_BYTES) {
					const err: Error & { statusCode?: number; code?: string } = new Error(
						"Размер тела webhook агрегатора превышает 1 МБ.",
					);
					err.statusCode = 413;
					err.code = "PayloadTooLarge";
					throw err;
				}
				chunks.push(buf);
			}
			const rawBuf = Buffer.concat(chunks, totalBytes);
			rawAggregatorWebhookBuffers.set(request, rawBuf);
			return Readable.from(rawBuf);
		});

		const processIncomingWebhook = async (input: {
			readonly channel: z.infer<typeof aggregatorChannelSchema>;
			readonly pathClinicExternalId?: string | undefined;
			readonly body: z.infer<typeof aggregatorWebhookBodySchema>;
			readonly request: FastifyRequest;
			readonly reply: Parameters<Parameters<typeof defineWebhookRoute>[1]["handler"]>[0]["reply"];
			readonly runTenantReadTx: Parameters<Parameters<typeof defineWebhookRoute>[1]["handler"]>[0]["runTenantReadTx"];
			readonly runTenantWriteTx: Parameters<Parameters<typeof defineWebhookRoute>[1]["handler"]>[0]["runTenantWriteTx"];
		}) => {
			const clinicExternalId =
				input.pathClinicExternalId ??
				input.body.clinicExternalId ??
				input.body.clinic_external_id ??
				input.body.externalClinicId;
			const queryRec = isPlainRecord(input.request.query) ? input.request.query : {};
			const queryOrgId =
				typeof queryRec.organizationId === "string"
					? queryRec.organizationId
					: undefined;
			const bodyOrgId = input.body.organizationId ?? input.body.organization_id;

			let organizationId: string | null = null;
			if (clinicExternalId) {
				organizationId = await resolveAggregatorOrgByClinicExternalId(
					input.channel,
					clinicExternalId,
				);
			} else if (bodyOrgId ?? queryOrgId) {
				organizationId = await organizationExistsInTenantCtx(bodyOrgId ?? queryOrgId);
			}

			if (!organizationId) {
				return input.reply.status(404).send({
					error: "ClinicIntegrationNotFound",
					message: "Не нашли клинику для этого вебхука агрегатора.",
				});
			}

			const config = await input.runTenantReadTx(organizationId, (tx) =>
				loadAggregatorConfigInTx(tx, organizationId, input.channel, true),
			);

			const adapter = getAggregatorAdapter(input.channel);
			const rawBodyBuffer = extractRawBodyBuffer(input.request);
			const authValid = adapter.verifyWebhookAuth({
				rawBodyBuffer,
				headers: input.request.headers,
				config,
			});
			if (!authValid) {
				return input.reply.status(401).send({
					error: "InvalidWebhookSignature",
					message: `Недействительная подпись или токен вебхука ${adapter.displayName}.`,
				});
			}

			const normalizedEvent = adapter.parseWebhookPayload(input.body, config);
			const result = await input.runTenantWriteTx(organizationId, (tx) =>
				handleAggregatorWebhookInTx(tx, input.request, {
					organizationId,
					event: normalizedEvent,
					config,
				}),
			);

			return input.reply.status(result.statusCode).send(result.body);
		};

		defineWebhookRoute(webhookScope, {
			method: "POST",
			path: "/api/integrations/aggregators/:channel/webhook",
			paramsSchema: channelParamsSchema,
			bodySchema: aggregatorWebhookBodySchema,
			handler: async ({ params, body, request, reply, runTenantReadTx, runTenantWriteTx }) =>
				processIncomingWebhook({
					channel: params.channel,
					body,
					request,
					reply,
					runTenantReadTx,
					runTenantWriteTx,
				}),
		});

		defineWebhookRoute(webhookScope, {
			method: "POST",
			path: "/api/integrations/aggregators/:channel/:clinicExternalId/webhook",
			paramsSchema: scopedWebhookParamsSchema,
			bodySchema: aggregatorWebhookBodySchema,
			handler: async ({ params, body, request, reply, runTenantReadTx, runTenantWriteTx }) =>
				processIncomingWebhook({
					channel: params.channel,
					pathClinicExternalId: params.clinicExternalId,
					body,
					request,
					reply,
					runTenantReadTx,
					runTenantWriteTx,
				}),
		});
	});

	// 4. Настройки каналов агрегаторов (без утечки секретов)
	defineTenantQuery(app, {
		method: "GET",
		path: "/api/integrations/aggregators/settings",
		permission: "settings.read",
		authOptions: AGGREGATORS_AUTH_OPTIONS,
		handler: async ({ tx, organizationId }) => {
			const channels = await listAggregatorConfigsInTx(tx, organizationId);
			return { success: true, channels };
		},
	});

	defineStreamRoute(app, {
		method: "PUT",
		path: "/api/integrations/aggregators/settings",
		permission: "settings.write",
		authOptions: AGGREGATORS_AUTH_OPTIONS,
		bodySchema: aggregatorSettingsUpdateSchema,
		handler: async ({ principal, organizationId, body, request, reply }) => {
			const idempotencyKey = extractIdempotencyKey(request);
			if (!idempotencyKey || !isValidUuid(idempotencyKey)) {
				return reply.status(400).send({
					error: "IdempotencyKeyRequired",
					message: "Заголовок Idempotency-Key (UUIDv7) обязателен для сохранения настроек.",
				});
			}
			reply.header("Idempotency-Key", idempotencyKey);

			try {
				await validateAggregatorSettingsUrls(body, deps.transport);
			} catch (err: unknown) {
				if (err instanceof AggregatorGatewayError) {
					return reply.status(err.statusCode).send({
						error: err.code,
						message: err.message,
					});
				}
				throw err;
			}

			const saved = await withTenantWriteCtx(organizationId, (tx) =>
				saveAggregatorSettingsInTx(tx, {
					organizationId,
					actorUserId: principal.userId,
					body,
				}),
			);

			await indexAggregatorPublicRoutes(organizationId, saved.publicIndexTokens);
			invalidateYandexMedicineYmlCache(organizationId);

			return reply.status(200).send({
				success: true,
				settings: saved.config,
			});
		},
	});

	// 5. Обязательная фиксация нажатия `slot_clicked` (Яндекс Карты с апреля 2025 г.)
	defineStreamRoute(app, {
		method: "POST",
		path: "/api/integrations/aggregators/events/slot-clicked",
		permission: { anyOf: ["schedule.write", "settings.write"] },
		authOptions: AGGREGATORS_AUTH_OPTIONS,
		bodySchema: slotClickedBodySchema,
		handler: async ({ organizationId, body, request, reply }) => {
			const idempotencyKey = extractIdempotencyKey(request);
			if (!idempotencyKey || !isValidUuid(idempotencyKey)) {
				return reply.status(400).send({
					error: "IdempotencyKeyRequired",
					message: "Заголовок Idempotency-Key (UUIDv7) обязателен.",
				});
			}
			reply.header("Idempotency-Key", idempotencyKey);

			try {
				const result = await recordSlotClickedWithTxSplit(
					buildTxRunner(organizationId),
					{ organizationId, body },
					deps,
				);
				return reply.status(result.duplicate ? 200 : 201).send(result);
			} catch (err: unknown) {
				if (err instanceof AggregatorGatewayError) {
					return reply.status(err.statusCode).send({
						error: err.code,
						message: err.message,
					});
				}
				throw err;
			}
		},
	});

	// 6. Обратная синхронизация статуса визита (`confirmed | visited | canceled | no_show`, TX-split)
	defineStreamRoute(app, {
		method: "POST",
		path: "/api/integrations/aggregators/:channel/status-sync",
		permission: { anyOf: ["schedule.write", "settings.write"] },
		authOptions: AGGREGATORS_AUTH_OPTIONS,
		paramsSchema: channelParamsSchema,
		bodySchema: aggregatorStatusSyncBodySchema,
		handler: async ({ organizationId, params, body, request, reply }) => {
			const idempotencyKey = extractIdempotencyKey(request);
			if (!idempotencyKey || !isValidUuid(idempotencyKey)) {
				return reply.status(400).send({
					error: "IdempotencyKeyRequired",
					message: "Заголовок Idempotency-Key (UUIDv7) обязателен для синхронизации статуса.",
				});
			}
			reply.header("Idempotency-Key", idempotencyKey);

			try {
				const outcome = await syncAppointmentStatusWithTxSplit(
					buildTxRunner(organizationId),
					{
						organizationId,
						channel: params.channel,
						body,
					},
					deps,
				);
				return reply.status(outcome.statusCode).send(outcome);
			} catch (err: unknown) {
				if (err instanceof AggregatorGatewayError) {
					return reply.status(err.statusCode).send({
						error: err.code,
						message: err.message,
					});
				}
				throw err;
			}
		},
	});

	// 7. Проверка связи с площадкой (SSRF-защищённый healthProbe)
	defineStreamRoute(app, {
		method: "POST",
		path: "/api/integrations/aggregators/:channel/health-probe",
		permission: "settings.write",
		authOptions: AGGREGATORS_AUTH_OPTIONS,
		paramsSchema: channelParamsSchema,
		bodySchema: aggregatorHealthProbeBodySchema,
		handler: async ({ organizationId, params, body, request, reply }) => {
			const idempotencyKey = extractIdempotencyKey(request);
			if (!idempotencyKey || !isValidUuid(idempotencyKey)) {
				return reply.status(400).send({
					error: "IdempotencyKeyRequired",
					message: "Заголовок Idempotency-Key (UUIDv7) обязателен.",
				});
			}
			reply.header("Idempotency-Key", idempotencyKey);

			const config = await withTenantReadCtx(organizationId, (tx) =>
				loadAggregatorConfigInTx(tx, organizationId, params.channel, true),
			);

			const adapter = getAggregatorAdapter(params.channel);
			try {
				const probe = await adapter.healthProbe(config, body.healthProbeUrl, {
					...deps.transport,
					allowTestLoopback: deps.transport?.allowTestLoopback === true,
				});
				if (probe.connectionStatus) {
					await withTenantWriteCtx(organizationId, (tx) =>
						recordAggregatorAuthStatusInTx(tx, {
							organizationId,
							channel: params.channel,
							authStatus: probe.connectionStatus ?? (probe.ok ? "connected" : "network_error"),
						}),
					);
				}
				return reply.status(200).send(probe);
			} catch (err: unknown) {
				if (err instanceof AggregatorGatewayError) {
					return reply.status(err.statusCode).send({
						ok: false,
						latencyMs: 0,
						errorCode: err.code,
						humanMessageRu: err.message,
					});
				}
				return reply.status(502).send({
					ok: false,
					latencyMs: 0,
					errorCode: "AGGREGATOR_PROBE_FAILED",
					humanMessageRu: "Не удалось проверить подключение к агрегатору.",
				});
			}
		},
	});

	// 8. ROI и сквозная аналитика по каналам агрегаторов (Мандат 8n: только роли с analytics.pnl)
	defineTenantQuery(app, {
		method: "GET",
		path: "/api/integrations/aggregators/roi",
		permission: "analytics.pnl",
		authOptions: { requireStaffToken: true },
		querySchema: aggregatorRoiQuerySchema,
		handler: async ({ tx, organizationId, query }) => {
			const report = await computeAggregatorRoiReportInTx(
				tx,
				organizationId,
				query.channel,
			);
			return { success: true, ...report };
		},
	});
}
