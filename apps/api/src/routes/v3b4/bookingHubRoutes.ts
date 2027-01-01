import {
	bookingChannelCodeSchema,
	bookingWebhookPayloadSchema,
	resyncSlotsBodySchema,
	upsertBookingChannelSchema,
} from "@dental/shared";
import { and, asc, eq } from "drizzle-orm";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import { Readable } from "node:stream";
import {
	defineStreamRoute,
	defineTenantMutation,
	defineTenantQuery,
	defineWebhookRoute,
} from "../../core/routeFactories.js";
import { bookingChannelConnections, clinics } from "../../db/schema.js";
import { resolvePublicRouteIndex } from "../../security/publicRouteIndex.js";
import { explicitProductionModeActive } from "../../security/bypass.js";
import {
	assertSafeOutboundWebhookUrl,
	WebhookSsrfError,
} from "../../services/openPlatform/ssrfGuard.js";
import {
	getBookingChannelAdapter,
	listBookingChannelAdapters,
} from "../../services/bookingHub/bookingChannelAdapter.js";
import {
	collectDoctorBusySlotsInTx,
	processUnifiedBookingWebhookInTx,
	registerBookingHubTaskHandlers,
} from "../../services/bookingHub/slotLeaseAndBookingService.js";
import {
	resolveOperationalVaultSecret,
	upsertClinicSecret,
} from "../../services/settings/clinicSecretVaultService.js";

const channelParamsSchema = z
	.object({
		channelCode: bookingChannelCodeSchema,
	})
	.strict();

function buildBookingVaultKey(channelCode: string, clinicId: string): string {
	return `booking_channel.${channelCode}.${clinicId}.webhook_secret`;
}

export async function registerBookingHubRoutes(
	app: FastifyInstance,
): Promise<void> {
	registerBookingHubTaskHandlers();

	defineTenantQuery(app, {
		method: "GET",
		path: "/api/integrations/booking-channels",
		permission: "settings.read",
		authOptions: {
			requireStaffToken: true,
			allowClinicTokenWithoutStaff: false,
		},
		handler: async ({ tx, organizationId }) => {
			const connections = await tx
				.select()
				.from(bookingChannelConnections)
				.where(eq(bookingChannelConnections.organizationId, organizationId))
				.orderBy(asc(bookingChannelConnections.channelCode));

			return {
				channels: listBookingChannelAdapters().map((adapter) => ({
					channelCode: adapter.channelCode,
					displayName: adapter.displayName,
					connections: connections
						.filter((c) => c.channelCode === adapter.channelCode)
						.map((c) => ({
							id: c.id,
							organizationId: c.organizationId,
							clinicId: c.clinicId,
							channelCode: c.channelCode,
							externalClinicId: c.externalClinicId,
							secretVaultKey: c.secretVaultKey,
							commissionModel: c.commissionModel,
							commissionValue: c.commissionValue,
							slotHorizonDays: c.slotHorizonDays,
							isEnabled: c.isEnabled,
							lastSyncAt: c.lastSyncAt ? c.lastSyncAt.toISOString() : null,
							lastError: c.lastError,
						})),
				})),
			};
		},
	});

	defineTenantMutation(app, {
		method: "PUT",
		path: "/api/integrations/booking-channels/:channelCode",
		permission: "settings.write",
		authOptions: {
			requireStaffToken: true,
		},
		idempotency: "optional_header",
		paramsSchema: channelParamsSchema,
		bodySchema: upsertBookingChannelSchema,
		handler: async ({ tx, principal, organizationId, params, body, reply }) => {
			if (body.commissionModel === "percent_first_visit" && body.commissionValue > 10_000) {
				reply.code(400);
				return {
					error: "ValidationError",
					message: "Комиссия в процентах не может превышать 100% (10 000 базисных пунктов).",
				};
			}

			const [ownedClinic] = await tx
				.select({ id: clinics.id })
				.from(clinics)
				.where(
					and(
						eq(clinics.organizationId, organizationId),
						eq(clinics.id, body.clinicId),
					),
				)
				.limit(1);
			if (!ownedClinic) {
				reply.code(404);
				return {
					error: "ClinicNotFound",
					message: "Выбранный филиал не найден в вашей клинике.",
				};
			}

			const channelCode = params.channelCode;
			let secretVaultKey: string | null = null;
			if (body.webhookSecret) {
				secretVaultKey = buildBookingVaultKey(channelCode, body.clinicId);
				await upsertClinicSecret({
					organizationId,
					scopeType: "branch",
					scopeId: body.clinicId,
					secretKey: secretVaultKey,
					providerGroup: "network",
					plaintextValue: body.webhookSecret,
					actorUserId: principal.userId,
					changeSource: "api",
					reason: `Секрет вебхука канала ${channelCode}`,
					tx,
				});
			}

			const now = new Date();
			const [existing] = await tx
				.select()
				.from(bookingChannelConnections)
				.where(
					and(
						eq(bookingChannelConnections.organizationId, organizationId),
						eq(bookingChannelConnections.clinicId, body.clinicId),
						eq(bookingChannelConnections.channelCode, channelCode),
					),
				)
				.limit(1);

			if (existing) {
				const [updated] = await tx
					.update(bookingChannelConnections)
					.set({
						externalClinicId: body.externalClinicId,
						...(secretVaultKey ? { secretVaultKey } : {}),
						commissionModel: body.commissionModel,
						commissionValue: body.commissionValue,
						slotHorizonDays: body.slotHorizonDays,
						isEnabled: body.isEnabled,
						updatedAt: now,
					})
					.where(eq(bookingChannelConnections.id, existing.id))
					.returning();
				return { connection: updated };
			}

			const [created] = await tx
				.insert(bookingChannelConnections)
				.values({
					organizationId,
					clinicId: body.clinicId,
					channelCode,
					externalClinicId: body.externalClinicId,
					secretVaultKey,
					commissionModel: body.commissionModel,
					commissionValue: body.commissionValue,
					slotHorizonDays: body.slotHorizonDays,
					isEnabled: body.isEnabled,
					createdAt: now,
					updatedAt: now,
				})
				.returning();
			return { connection: created };
		},
	});

	defineStreamRoute(app, {
		method: "POST",
		path: "/api/integrations/booking-channels/:channelCode/resync-slots",
		permission: "settings.write",
		authOptions: {
			requireStaffToken: true,
		},
		paramsSchema: channelParamsSchema,
		bodySchema: resyncSlotsBodySchema,
		handler: async ({
			organizationId,
			params,
			body,
			runReadTx,
			runWriteTx,
			reply,
		}) => {
			if (!organizationId) {
				reply.code(401);
				return { error: "AuthRequired", message: "Требуется авторизация." };
			}

			const snapshot = await runReadTx(async (tx) => {
				const conditions = [
					eq(bookingChannelConnections.organizationId, organizationId),
					eq(bookingChannelConnections.channelCode, params.channelCode),
				];
				if (body.clinicId) {
					conditions.push(eq(bookingChannelConnections.clinicId, body.clinicId));
				}
				const connections = await tx
					.select()
					.from(bookingChannelConnections)
					.where(and(...conditions));

				const horizonDays =
					body.horizonDays ?? connections[0]?.slotHorizonDays ?? 30;
				const busySlots = await collectDoctorBusySlotsInTx(
					tx,
					organizationId,
					horizonDays,
				);

				const secrets: Record<string, string | null> = {};
				for (const conn of connections) {
					if (!conn.secretVaultKey) {
						secrets[conn.id] = null;
						continue;
					}
					const secretObj = await resolveOperationalVaultSecret(
						organizationId,
						conn.secretVaultKey,
						{ branchId: conn.clinicId, tx },
					);
					secrets[conn.id] = secretObj?.plaintext ?? null;
				}
				return { connections, horizonDays, busySlots, secrets };
			});

			if (snapshot.connections.length === 0) {
				reply.code(404);
				return {
					error: "BookingChannelNotConfigured",
					message: `Канал ${params.channelCode} не настроен для клиники.`,
				};
			}

			const adapter = getBookingChannelAdapter(params.channelCode);
			const pushOutcomes: Array<{
				connectionId: string;
				ok: boolean;
				errorMessage: string | null;
			}> = [];

			// Внешний HTTP-вызов строго ВНЕ PG-транзакции (SSRF guard + CircuitBreaker + AbortSignal.timeout)
			let safeOutboundUrl: string | null = null;
			if (body.outboundWebhookUrl) {
				try {
					const validated = await assertSafeOutboundWebhookUrl(
						body.outboundWebhookUrl,
						{ requireHttps: explicitProductionModeActive() },
					);
					safeOutboundUrl = validated.url.toString();
				} catch (err: unknown) {
					if (err instanceof WebhookSsrfError) {
						reply.code(400);
						return {
							error: err.code,
							message: err.message,
						};
					}
					throw err;
				}
			}

			for (const conn of snapshot.connections) {
				if (!safeOutboundUrl) {
					pushOutcomes.push({
						connectionId: conn.id,
						ok: true,
						errorMessage: null,
					});
					continue;
				}
				const pushRes = await adapter.pushSlotsSnapshot({
					externalClinicId: conn.externalClinicId,
					webhookUrl: safeOutboundUrl,
					secret: snapshot.secrets[conn.id] ?? null,
					horizonDays: snapshot.horizonDays,
					slots: snapshot.busySlots,
				});
				pushOutcomes.push({
					connectionId: conn.id,
					ok: pushRes.ok,
					errorMessage: pushRes.errorMessage,
				});
			}

			await runWriteTx(async (tx) => {
				const now = new Date();
				for (const item of pushOutcomes) {
					await tx
						.update(bookingChannelConnections)
						.set({
							lastSyncAt: item.ok ? now : undefined,
							lastError: item.ok ? null : item.errorMessage,
							updatedAt: now,
						})
						.where(
							and(
								eq(bookingChannelConnections.id, item.connectionId),
								eq(bookingChannelConnections.organizationId, organizationId),
							),
						);
				}
			});

			return {
				channelCode: params.channelCode,
				horizonDays: snapshot.horizonDays,
				slotsExportedCount: snapshot.busySlots.length,
				outcomes: pushOutcomes,
			};
		},
	});

	// Сырое тело вебхука канала записи: подпись HMAC обязана считаться по байтам,
	// присланным провайдером, а не по ре-сериализованному JSON (канон aggregators/bridges).
	const rawBookingWebhookBuffers = new WeakMap<FastifyRequest, Buffer>();

	function extractRawBookingWebhookBody(request: FastifyRequest): string {
		const captured = rawBookingWebhookBuffers.get(request);
		if (captured) return captured.toString("utf8");
		if (typeof request.body === "string") return request.body;
		return JSON.stringify(request.body ?? {});
	}

	await app.register(async (bookingWebhookScope) => {
		bookingWebhookScope.addHook("preParsing", async (request, _reply, payload) => {
			const MAX_BOOKING_WEBHOOK_BYTES = 1024 * 1024;
			const chunks: Buffer[] = [];
			let totalBytes = 0;
			for await (const chunk of payload) {
				const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
				totalBytes += buf.length;
				if (totalBytes > MAX_BOOKING_WEBHOOK_BYTES) {
					const err = new Error("Размер тела вебхука превышает допустимый лимит 1 МБ.") as Error & { statusCode?: number };
					err.statusCode = 413;
					throw err;
				}
				chunks.push(buf);
			}
			const rawBuf = Buffer.concat(chunks);
			rawBookingWebhookBuffers.set(request, rawBuf);
			// Тело должно остаться доступным обычному JSON-парсеру Fastify.
			return Readable.from(rawBuf);
		});

		defineWebhookRoute(bookingWebhookScope, {
			method: "POST",
			path: "/api/webhooks/booking/:channelCode",
		paramsSchema: channelParamsSchema,
		bodySchema: bookingWebhookPayloadSchema,
		handler: async ({
			params,
			body,
			request,
			reply,
			runTenantReadTx,
			runTenantWriteTx,
		}) => {
			const priMatch = await resolvePublicRouteIndex(
				"booking_channel_clinic",
				`${params.channelCode}:${body.externalClinicId}`,
			);
			if (
				priMatch.status !== "found" ||
				!priMatch.organizationId ||
				!priMatch.resourceId
			) {
				reply.code(404);
				return {
					error: "BookingChannelNotFound",
					message: "Подключение внешнего канала записи не найдено или отключено.",
				};
			}

			const organizationId = priMatch.organizationId;
			const clinicId = priMatch.resourceId;

			const connectionInfo = await runTenantReadTx(organizationId, async (tx) => {
				const [conn] = await tx
					.select()
					.from(bookingChannelConnections)
					.where(
						and(
							eq(bookingChannelConnections.organizationId, organizationId),
							eq(bookingChannelConnections.clinicId, clinicId),
							eq(bookingChannelConnections.channelCode, params.channelCode),
						),
					)
					.limit(1);

				if (!conn || !conn.isEnabled) {
					return null;
				}

				let secretPlaintext: string | null = null;
				if (conn.secretVaultKey) {
					const secret = await resolveOperationalVaultSecret(
						organizationId,
						conn.secretVaultKey,
						{ branchId: conn.clinicId, tx },
					);
					secretPlaintext = secret?.plaintext ?? null;
				}
				return { conn, secretPlaintext };
			});

			if (!connectionInfo) {
				reply.code(404);
				return {
					error: "BookingChannelDisabled",
					message: "Канал записи отключён.",
				};
			}

			const adapter = getBookingChannelAdapter(params.channelCode);
			if (!connectionInfo.secretPlaintext) {
				// Fail-closed: вебхук броней без настроенного секрета не принимается.
				request.log.warn(
					{ channelCode: params.channelCode, clinicId },
					"Booking channel webhook secret not configured",
				);
				reply.code(503);
				return {
					error: "BookingWebhookSecretNotConfigured",
					message: "Вебхук канала записи не настроен: задайте секрет вебхука в настройках подключения.",
				};
			}
			{
				const rawBodyText = extractRawBookingWebhookBody(request);
				const verified = adapter.verifyWebhookSignature(
					rawBodyText,
					request.headers,
					connectionInfo.secretPlaintext,
				);
				if (!verified) {
					reply.code(401);
					return {
						error: "InvalidWebhookSignature",
						message: "Подпись HMAC вебхука агрегатора не прошла проверку.",
					};
				}
			}

			const outcome = await runTenantWriteTx(organizationId, async (tx) =>
				processUnifiedBookingWebhookInTx(tx, {
					organizationId,
					channelCode: params.channelCode,
					connection: {
						id: connectionInfo.conn.id,
						commissionModel: connectionInfo.conn.commissionModel,
						commissionValue: connectionInfo.conn.commissionValue,
					},
					payload: body,
				}),
			);

			if (outcome.kind === "conflict") {
				reply.code(409);
				return {
					error: "SlotAlreadyTaken",
					message: "Выбранное время уже занято. Доступны ближайшие альтернативные слоты.",
					nearestAlternativeSlots: outcome.nearestAlternativeSlots,
				};
			}

			if (outcome.kind === "not_found") {
				reply.code(404);
				return {
					error: "ExternalBookingNotFound",
					message: outcome.message,
				};
			}

			if (outcome.kind === "created") {
				reply.code(201);
				return {
					status: "created",
					appointmentId: outcome.appointmentId,
					externalBookingLinkId: outcome.externalBookingLinkId,
					patientId: outcome.patientId,
					needsProfileCompletion: outcome.needsProfileCompletion,
					attributedCommissionKopecks: outcome.attributedCommissionKopecks,
				};
			}

			reply.code(200);
			return {
				status: outcome.kind,
				appointmentId: outcome.appointmentId,
				externalBookingLinkId: outcome.externalBookingLinkId,
			};
		},
		});
	});
}
