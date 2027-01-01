/**
 * routes/integrations/prodoctorov/prodoctorovRouteHandlers.ts
 * Layer 3: Fastify маршруты и обработчики интеграций ПроДокторов и МедФлекс.
 * Включает полную изоляцию по clinicExternalId, проверку HMAC, слоты и CRUD настроек.
 */

import { Readable } from "node:stream";
import { parseStrictFiniteNumber } from "@dental/shared";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import {
	defineStreamRoute,
	defineTenantMutation,
	defineTenantQuery,
	defineWebhookRoute,
} from "../../../core/routeFactories.js";
import { createApiLogger, safeLogError } from "../../../observability/logger.js";
import { getRequestIdentity } from "../../../security/identity.js";
import { auditMedicalAccessFromRequest } from "../../../security/medicalAuditTrail.js";
import { evaluateClinicalAccess } from "../../../security/medicalSecrecyWarden.js";
import { requireVerifiedPrincipal } from "../../../security/unifiedAuthPerimeter.js";
import { extractIdempotencyKey, isValidUuid } from "../../../utils/httpIdempotency.js";
import {
	setProdoctorovRawBody,
	verifyClinicMedflexSignature,
	verifyProdoctorovWebhookAuth,
} from "./hmacSignatureAuth.js";
import {
	findIntegrationByClinicExternalId,
	findMedflexSettings,
	generateSecureWebhookSecret,
	getMedflexDoctorMappings,
	getMedflexWebhookLogs,
	getOrCreateMedflexSettings,
	saveMedflexDoctorMappings,
	toPublicMedflexSettingsDto,
	updateMedflexSettings,
} from "./medflexIntegrationService.js";
import { processProdoctorovBookingWebhook } from "./prodoctorovBookingService.js";
import {
	calculateAvailableSlots,
	generatePricelistXml,
	ProdoctorovClinicNameRequiredError,
	syncProdoctorovExportStatus,
} from "./prodoctorovSlotsSync.js";
import {
	medflexDoctorMappingsBodySchema,
	medflexSettingsUpdateSchema,
	type ProdoctorovSyncStatusUpdate,
	slotsQuerySchema,
	webhookPayloadSchema,
} from "./types.js";

const routeLogger = createApiLogger("prodoctorovRouteHandlers");

const MAX_PRODOCTOROV_WEBHOOK_BYTES = 1024 * 1024;

const PRODOCTOROV_AUTH_OPTIONS = {
	requireStaffToken: true,
	allowClinicTokenWithoutStaff: false,
} as const;

const clinicExternalIdParamsSchema = z.object({
	clinicExternalId: z.string(),
});

function readStringProp(obj: unknown, key: string): string | undefined {
	if (typeof obj !== "object" || obj === null) return undefined;
	const rec: Record<string, unknown> = Object.fromEntries(Object.entries(obj));
	const val = rec[key];
	return typeof val === "string" ? val : undefined;
}

type TenantTxRunnerByOrg = <T>(
	organizationId: string,
	fn: (tx: Parameters<typeof generatePricelistXml>[0]) => Promise<T>,
) => Promise<T>;

async function recordProdoctorovSyncBestEffort(
	runTenantWriteTx: TenantTxRunnerByOrg,
	organizationId: string,
	update: ProdoctorovSyncStatusUpdate,
): Promise<void> {
	try {
		await runTenantWriteTx(organizationId, (tx) =>
			syncProdoctorovExportStatus(tx, organizationId, update),
		);
	} catch (err: unknown) {
		routeLogger.warn(
			{ err: safeLogError(err), organizationId },
			"[ProdoctorovRouteHandlers] Failed to persist export sync status outside READ ONLY tx",
		);
	}
}

async function sendPricelistXml(
	runTenantReadTx: TenantTxRunnerByOrg,
	runTenantWriteTx: TenantTxRunnerByOrg,
	organizationId: string,
	reply: FastifyReply,
): Promise<void> {
	let xml: string;
	try {
		xml = await runTenantReadTx(organizationId, (tx) =>
			generatePricelistXml(tx, organizationId),
		);
	} catch (err: unknown) {
		if (err instanceof ProdoctorovClinicNameRequiredError) {
			reply.status(err.statusCode).send({
				error: err.code,
				message: err.message,
			});
			return;
		}
		throw err;
	}
	await recordProdoctorovSyncBestEffort(runTenantWriteTx, organizationId, {
		priceListSyncStatus: "synced",
	});
	reply
		.header("Content-Type", "application/xml; charset=utf-8")
		.header("X-ProDoctorov-Feed", "dental-804n")
		.header("Cache-Control", "public, max-age=300")
		.send(xml);
}

/**
 * Регистрация всех маршрутов ПроДокторов и МедФлекс в экземпляре Fastify.
 */
export async function registerProdoctorovRouteEndpoints(
	app: FastifyInstance,
): Promise<void> {
	// 1. Прейскурант 804н в формате XML/YML
	for (const path of [
		"/api/integrations/prodoctorov/pricelist.xml",
		"/api/integrations/medflex/pricelist.xml",
	]) {
		defineWebhookRoute(app, {
			method: "GET",
			path,
			handler: async ({ runTenantReadTx, runTenantWriteTx, request, reply }) => {
				const clinicExternalId = readStringProp(request.query, "clinicExternalId");
				if (clinicExternalId) {
					const integration = await findIntegrationByClinicExternalId(undefined, clinicExternalId);
					if (!integration || !integration.isActive) {
						reply.status(404).send({
							error: "ClinicIntegrationNotFound",
							message: `Интеграция для клиники с внешним кодом '${clinicExternalId}' не найдена или неактивна`,
						});
						return;
					}
					await sendPricelistXml(
						runTenantReadTx,
						runTenantWriteTx,
						integration.organizationId,
						reply,
					);
					return;
				}

				const principal = await requireVerifiedPrincipal(
					request,
					reply,
					"settings.read",
					PRODOCTOROV_AUTH_OPTIONS,
				);
				if (!principal) return;
				const { organizationId } = principal;

				await sendPricelistXml(runTenantReadTx, runTenantWriteTx, organizationId, reply);
			},
		});
	}

	for (const path of [
		"/api/integrations/prodoctorov/:clinicExternalId/pricelist.xml",
		"/api/integrations/medflex/:clinicExternalId/pricelist.xml",
	]) {
		defineWebhookRoute(app, {
			method: "GET",
			path,
			paramsSchema: clinicExternalIdParamsSchema,
			handler: async ({ params, runTenantReadTx, runTenantWriteTx, reply }) => {
				const { clinicExternalId } = params;
				if (!clinicExternalId) {
					reply.status(400).send({
						error: "MissingClinicExternalId",
						message: "Не указан clinicExternalId клиники",
					});
					return;
				}

				const integration = await findIntegrationByClinicExternalId(undefined, clinicExternalId);
				if (!integration || !integration.isActive) {
					reply.status(404).send({
						error: "ClinicIntegrationNotFound",
						message: `Интеграция для клиники с внешним кодом '${clinicExternalId}' не найдена или неактивна`,
					});
					return;
				}

				await sendPricelistXml(
					runTenantReadTx,
					runTenantWriteTx,
					integration.organizationId,
					reply,
				);
			},
		});
	}

	// 2. Свободные слоты расписания
	for (const path of [
		"/api/integrations/prodoctorov/slots",
		"/api/integrations/medflex/slots",
	]) {
		defineWebhookRoute(app, {
			method: "GET",
			path,
			handler: async ({ runTenantReadTx, runTenantWriteTx, request, reply }) => {
				const queryParsed = slotsQuerySchema.safeParse(request.query);
				if (!queryParsed.success) {
					reply.status(400).send({
						error: "InvalidQueryParams",
						message: "Некорректные параметры запроса слотов расписания",
						issues: queryParsed.error.issues,
					});
					return;
				}

				const clinicExternalId = readStringProp(request.query, "clinicExternalId");
				if (clinicExternalId) {
					const integration = await findIntegrationByClinicExternalId(undefined, clinicExternalId);
					if (!integration || !integration.isActive) {
						reply.status(404).send({
							error: "ClinicIntegrationNotFound",
							message: `Интеграция для клиники с внешним кодом '${clinicExternalId}' не найдена или неактивна`,
						});
						return;
					}
					const slots = await runTenantReadTx(integration.organizationId, (tx) =>
						calculateAvailableSlots(tx, integration.organizationId, queryParsed.data),
					);
					await recordProdoctorovSyncBestEffort(
						runTenantWriteTx,
						integration.organizationId,
						{ availableSlotsCount: slots.totalAvailableSlots },
					);
					return slots;
				}

				const principal = await requireVerifiedPrincipal(
					request,
					reply,
					"settings.read",
					PRODOCTOROV_AUTH_OPTIONS,
				);
				if (!principal) return;
				const { organizationId } = principal;

				const slots = await runTenantReadTx(organizationId, (tx) =>
					calculateAvailableSlots(tx, organizationId, queryParsed.data),
				);
				await recordProdoctorovSyncBestEffort(runTenantWriteTx, organizationId, {
					availableSlotsCount: slots.totalAvailableSlots,
				});
				return slots;
			},
		});
	}

	for (const path of [
		"/api/integrations/prodoctorov/:clinicExternalId/slots",
		"/api/integrations/medflex/:clinicExternalId/slots",
	]) {
		defineWebhookRoute(app, {
			method: "GET",
			path,
			paramsSchema: clinicExternalIdParamsSchema,
			handler: async ({ params, runTenantReadTx, runTenantWriteTx, request, reply }) => {
				const { clinicExternalId } = params;
				if (!clinicExternalId) {
					reply.status(400).send({
						error: "MissingClinicExternalId",
						message: "Не указан clinicExternalId клиники",
					});
					return;
				}

				const queryParsed = slotsQuerySchema.safeParse(request.query);
				if (!queryParsed.success) {
					reply.status(400).send({
						error: "InvalidQueryParams",
						message: "Некорректные параметры запроса слотов расписания",
						issues: queryParsed.error.issues,
					});
					return;
				}

				const integration = await findIntegrationByClinicExternalId(undefined, clinicExternalId);
				if (!integration || !integration.isActive) {
					reply.status(404).send({
						error: "ClinicIntegrationNotFound",
						message: `Интеграция для клиники с внешним кодом '${clinicExternalId}' не найдена или неактивна`,
					});
					return;
				}

				const slots = await runTenantReadTx(integration.organizationId, (tx) =>
					calculateAvailableSlots(tx, integration.organizationId, queryParsed.data),
				);
				await recordProdoctorovSyncBestEffort(
					runTenantWriteTx,
					integration.organizationId,
					{ availableSlotsCount: slots.totalAvailableSlots },
				);
				return slots;
			},
		});
	}

	// 3. Вебхуки бронирования и отмены (Idempotency-Key & organizationId tenant isolation)
	const genericWebhookHandler = async ({
		runTenantWriteTx,
		request,
		reply,
	}: {
		runTenantWriteTx: <T>(organizationId: string, fn: (tx: Parameters<typeof processProdoctorovBookingWebhook>[0]) => Promise<T>) => Promise<T>;
		request: FastifyRequest;
		reply: FastifyReply;
	}) => {
		if (!verifyProdoctorovWebhookAuth(request, reply)) {
			return;
		}

		const parsedPayload = webhookPayloadSchema.safeParse(request.body);
		if (!parsedPayload.success) {
			reply.status(400).send({
				error: "InvalidPayload",
				message: "Некорректный формат данных вебхука",
				issues: parsedPayload.error.issues,
			});
			return;
		}

		const payload = parsedPayload.data;
		const clinicExternalId = payload.clinicExternalId;
		if (clinicExternalId) {
			const integration = await findIntegrationByClinicExternalId(undefined, clinicExternalId);
			if (!integration || !integration.isActive) {
				reply.status(404).send({
					error: "ClinicIntegrationNotFound",
					message: `Интеграция для клиники с внешним кодом '${clinicExternalId}' не найдена или неактивна`,
				});
				return;
			}
			if (!verifyClinicMedflexSignature(request, integration.webhookSecret)) {
				reply.status(401).send({
					error: "InvalidSignature",
					message: "Недействительная цифровая подпись вебхука MedFlex / ПроДокторов для указанной клиники",
				});
				return;
			}
			const result = await runTenantWriteTx(integration.organizationId, (tx) =>
				processProdoctorovBookingWebhook(
					tx,
					request,
					payload,
					integration.organizationId,
					{
						autoConfirmBookings: integration.autoConfirmBookings,
						defaultChairId: integration.defaultChairId,
					},
				),
			);
			reply.status(result.statusCode).send(result.body);
			return;
		}

		const principal = await requireVerifiedPrincipal(
			request,
			reply,
			"settings.write",
			PRODOCTOROV_AUTH_OPTIONS,
		);
		if (!principal) return;
		const { organizationId } = principal;

		const result = await runTenantWriteTx(organizationId, (tx) =>
			processProdoctorovBookingWebhook(tx, request, payload, organizationId),
		);
		reply.status(result.statusCode).send(result.body);
	};

	const scopedWebhookHandler = async ({
		params,
		runTenantWriteTx,
		request,
		reply,
	}: {
		params: { clinicExternalId: string };
		runTenantWriteTx: <T>(organizationId: string, fn: (tx: Parameters<typeof processProdoctorovBookingWebhook>[0]) => Promise<T>) => Promise<T>;
		request: FastifyRequest;
		reply: FastifyReply;
	}) => {
		const { clinicExternalId } = params;
		if (!clinicExternalId) {
			reply.status(400).send({
				error: "MissingClinicExternalId",
				message: "Не указан clinicExternalId клиники",
			});
			return;
		}

		const integration = await findIntegrationByClinicExternalId(undefined, clinicExternalId);
		if (!integration || !integration.isActive) {
			reply.status(404).send({
				error: "ClinicIntegrationNotFound",
				message: `Интеграция для клиники с внешним кодом '${clinicExternalId}' не найдена или неактивна`,
			});
			return;
		}

		// Валидация криптографической HMAC-SHA256 подписи по секрету конкретной клиники
		const isSignatureValid = verifyClinicMedflexSignature(
			request,
			integration.webhookSecret,
		);
		if (!isSignatureValid) {
			reply.status(401).send({
				error: "InvalidSignature",
				message: "Недействительная цифровая подпись вебхука MedFlex / ПроДокторов",
			});
			return;
		}

		const parsedPayload = webhookPayloadSchema.safeParse(request.body);
		if (!parsedPayload.success) {
			reply.status(400).send({
				error: "InvalidPayload",
				message: "Некорректный формат данных вебхука",
				issues: parsedPayload.error.issues,
			});
			return;
		}

		const payload = parsedPayload.data;
		const result = await runTenantWriteTx(integration.organizationId, (tx) =>
			processProdoctorovBookingWebhook(
				tx,
				request,
				payload,
				integration.organizationId,
				{
					autoConfirmBookings: integration.autoConfirmBookings,
					defaultChairId: integration.defaultChairId,
				},
			),
		);
		reply.status(result.statusCode).send(result.body);
	};

	await app.register(async (webhookScope) => {
		webhookScope.addHook("preParsing", async (request, _reply, payload) => {
			const declaredLen = Number(request.headers["content-length"] ?? 0);
			if (Number.isFinite(declaredLen) && declaredLen > MAX_PRODOCTOROV_WEBHOOK_BYTES) {
				const err: Error & { statusCode?: number; code?: string } = new Error(
					"Размер тела webhook ПроДокторов / МедФлекс превышает 1 МБ.",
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
				if (totalBytes > MAX_PRODOCTOROV_WEBHOOK_BYTES) {
					const err: Error & { statusCode?: number; code?: string } = new Error(
						"Размер тела webhook ПроДокторов / МедФлекс превышает 1 МБ.",
					);
					err.statusCode = 413;
					err.code = "PayloadTooLarge";
					throw err;
				}
				chunks.push(buf);
			}
			const rawBuf = Buffer.concat(chunks, totalBytes);
			setProdoctorovRawBody(request, rawBuf);
			return Readable.from(rawBuf);
		});

		for (const path of [
			"/api/integrations/prodoctorov/webhook",
			"/api/integrations/medflex/webhook",
			"/api/integrations/medflex/webhook/booking",
		]) {
			defineWebhookRoute(webhookScope, {
				method: "POST",
				path,
				handler: genericWebhookHandler,
			});
		}

		for (const path of [
			"/api/integrations/prodoctorov/:clinicExternalId/webhook",
			"/api/integrations/medflex/:clinicExternalId/webhook",
			"/api/integrations/medflex/:clinicExternalId/webhook/booking",
		]) {
			defineWebhookRoute(webhookScope, {
				method: "POST",
				path,
				paramsSchema: clinicExternalIdParamsSchema,
				handler: scopedWebhookHandler,
			});
		}
	});

	// 4. CRUD панель настроек МедФлекс (Idempotency-Key & organizationId tenant isolation)
	defineStreamRoute(app, {
		method: "GET",
		path: "/api/integrations/medflex/settings",
		permission: "settings.read",
		authOptions: PRODOCTOROV_AUTH_OPTIONS,
		handler: async ({ organizationId, runReadTx, runWriteTx, reply }) => {
			if (!organizationId) {
				reply.status(401).send({ error: "AuthRequired" });
				return;
			}
			// Steady-state GET stays READ ONLY; write TX runs only once to initialize default settings & secret.
			const settings =
				(await runReadTx((tx) => findMedflexSettings(tx, organizationId))) ??
				(await runWriteTx((tx) => getOrCreateMedflexSettings(tx, organizationId)));
			return { success: true, settings: toPublicMedflexSettingsDto(settings) };
		},
	});

	defineTenantMutation(app, {
		method: "PUT",
		path: "/api/integrations/medflex/settings",
		permission: "settings.write",
		authOptions: PRODOCTOROV_AUTH_OPTIONS,
		idempotency: "optional_header",
		execute: async ({ tx, organizationId, request, reply }) => {
			const idempotencyKey = extractIdempotencyKey(request);
			if (idempotencyKey && !isValidUuid(idempotencyKey)) {
				reply.status(400).send({
					error: "ValidationError",
					message: "Заголовок Idempotency-Key должен содержать валидный UUID/UUIDv7.",
				});
				return;
			}
			if (idempotencyKey) {
				reply.header("Idempotency-Key", idempotencyKey);
			}

			const parsedBody = medflexSettingsUpdateSchema.safeParse(request.body ?? {});
			if (!parsedBody.success) {
				reply.status(400).send({
					error: "ValidationError",
					message: parsedBody.error.issues[0]?.message ?? "Некорректные параметры настроек МедФлекс.",
				});
				return;
			}
			const body = parsedBody.data;
			const normalizedChairId =
				body.defaultChairId === "" ? null : body.defaultChairId;
			const normalizedApiKey =
				typeof body.apiKey === "string" &&
				body.apiKey.trim().length > 0 &&
				!body.apiKey.trim().startsWith("••••")
					? body.apiKey.trim()
					: undefined;
			const normalizedWebhookSecret =
				typeof body.webhookSecret === "string" &&
				body.webhookSecret.trim().length > 0 &&
				!body.webhookSecret.trim().startsWith("••••")
					? body.webhookSecret.trim()
					: undefined;
			const patch: Parameters<typeof updateMedflexSettings>[2] = {
				...(body.clinicExternalId !== undefined ? { clinicExternalId: body.clinicExternalId } : {}),
				...(normalizedApiKey !== undefined ? { apiKey: normalizedApiKey } : {}),
				...(normalizedWebhookSecret !== undefined ? { webhookSecret: normalizedWebhookSecret } : {}),
				...(body.isActive !== undefined ? { isActive: body.isActive } : {}),
				...(body.autoConfirmBookings !== undefined ? { autoConfirmBookings: body.autoConfirmBookings } : {}),
				...(normalizedChairId !== undefined ? { defaultChairId: normalizedChairId } : {}),
			};

			const updated = await updateMedflexSettings(tx, organizationId, patch);
			return { success: true, settings: toPublicMedflexSettingsDto(updated) };
		},
	});

	defineTenantMutation(app, {
		method: "POST",
		path: "/api/integrations/medflex/settings/generate-secret",
		permission: "settings.write",
		authOptions: PRODOCTOROV_AUTH_OPTIONS,
		idempotency: "optional_header",
		execute: async ({ request, reply }) => {
			const idempotencyKey = extractIdempotencyKey(request);
			if (idempotencyKey && !isValidUuid(idempotencyKey)) {
				reply.status(400).send({
					error: "ValidationError",
					message: "Заголовок Idempotency-Key должен содержать валидный UUID/UUIDv7.",
				});
				return;
			}
			if (idempotencyKey) {
				reply.header("Idempotency-Key", idempotencyKey);
			}

			const newSecret = generateSecureWebhookSecret();
			return { success: true, secret: newSecret };
		},
	});

	defineTenantQuery(app, {
		method: "GET",
		path: "/api/integrations/medflex/doctor-mappings",
		permission: "settings.read",
		authOptions: PRODOCTOROV_AUTH_OPTIONS,
		handler: async ({ tx, organizationId }) => {
			const mappings = await getMedflexDoctorMappings(tx, organizationId);
			return { success: true, mappings };
		},
	});

	defineTenantMutation(app, {
		method: "PUT",
		path: "/api/integrations/medflex/doctor-mappings",
		permission: "settings.write",
		authOptions: PRODOCTOROV_AUTH_OPTIONS,
		idempotency: "optional_header",
		execute: async ({ tx, organizationId, request, reply }) => {
			const idempotencyKey = extractIdempotencyKey(request);
			if (idempotencyKey && !isValidUuid(idempotencyKey)) {
				reply.status(400).send({
					error: "ValidationError",
					message: "Заголовок Idempotency-Key должен содержать валидный UUID/UUIDv7.",
				});
				return;
			}
			if (idempotencyKey) {
				reply.header("Idempotency-Key", idempotencyKey);
			}

			const parsedBody = medflexDoctorMappingsBodySchema.safeParse(request.body);
			if (!parsedBody.success) {
				reply.status(400).send({
					error: "InvalidPayload",
					message: parsedBody.error.issues[0]?.message ?? "Ожидается корректный массив mappings",
				});
				return;
			}

			const mappings = parsedBody.data.mappings.map((m) => ({
				staffId: m.staffId,
				externalDoctorId: m.externalDoctorId,
				...(m.isSyncEnabled !== undefined ? { isSyncEnabled: m.isSyncEnabled } : {}),
			}));
			const result = await saveMedflexDoctorMappings(tx, organizationId, mappings);
			return { success: true, ...result };
		},
	});

	defineTenantQuery(app, {
		method: "GET",
		path: "/api/integrations/medflex/webhook-logs",
		permission: "settings.read",
		authOptions: PRODOCTOROV_AUTH_OPTIONS,
		handler: async ({ tx, organizationId, request, reply, afterRead }) => {
			// 152-ФЗ / 323-ФЗ: журнал вебхуков МедФлекс содержит данные пациентов.
			// Чтение — только клинический персонал, с аудитом доступа (канон diagnocat.ts).
			const identity = getRequestIdentity(request);
			const access = evaluateClinicalAccess(identity.role, {
				clinicalRole: identity.clinicalRole ?? null,
				canSignMedicalRecords: identity.canSignMedicalRecords ?? false,
				specialties: identity.specialties ?? null,
				isMedicalWorker: identity.isMedicalWorker,
			});
			if (!access.hasClinicalAccess) {
				return reply.code(403).send({
					error: "PermissionDenied",
					permission: "integrations.medflex.webhook-logs.read",
					role: identity.role,
					message:
						"Доступ к журналу вебхуков МедФлекс ограничен 152-ФЗ: требуются права клинического персонала.",
				});
			}

			const limitRaw = readStringProp(request.query, "limit");
			const parsedLimit = limitRaw ? parseStrictFiniteNumber(limitRaw) : null;
			const limit = parsedLimit !== null ? Math.trunc(parsedLimit) : 20;
			const logs = await getMedflexWebhookLogs(tx, organizationId, limit);
			afterRead(async () => {
				await auditMedicalAccessFromRequest(request, {
					organizationId,
					action: "VIEW_MEDFLEX_WEBHOOK_LOGS",
					metadata: {
						resourceType: "medflex_webhook_logs",
						justification: "Просмотр журнала вебхуков МедФлекс",
					},
				});
			});
			return { success: true, logs };
		},
	});
}
