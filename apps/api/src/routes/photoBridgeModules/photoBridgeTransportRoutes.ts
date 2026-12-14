import crypto from "node:crypto";
import path from "node:path";
import { photoBridgePresignRequestSchema } from "@dental/shared";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { definePublicRoute } from "../../core/routeFactories.js";
import { wsBroker } from "../../services/websocketBroker.js";
import {
	isValidLanProbeOrigin,
	verifyPhotoBridgeLanOrigin,
} from "./photoBridgeCrypto.js";
import { loadPhotoBridgeSession } from "./photoBridgeSessionStore.js";
import { tokenParamSchema } from "./photoBridgeTypes.js";

export function registerPhotoBridgeTransportRoutes(app: FastifyInstance): void {
	/**
	 * Информация о Dual-Mode транспорте Photo Bridge (`600ms` race-check LAN HTTPS <-> Relay/S3)
	 * GET /api/photo-bridge/transport-info
	 */
	definePublicRoute(app, {
		method: "GET",
		path: "/api/photo-bridge/transport-info",
		handler: async ({ request, reply }) => {
			const parsedQuery = z
				.object({
					lan: z.string().optional(),
					sig: z.string().optional(),
					token: z.string().optional(),
				})
				.safeParse(request.query ?? {});
			const rawLan =
				parsedQuery.success && parsedQuery.data.lan ? parsedQuery.data.lan : null;
			const rawSig =
				parsedQuery.success && parsedQuery.data.sig ? parsedQuery.data.sig : null;
			const rawToken =
				parsedQuery.success && parsedQuery.data.token ? parsedQuery.data.token : "";
			const envLan = process.env.DENTE_LAN_PROBE_ORIGIN?.trim() || null;
			const validatedLan =
				rawLan && rawToken && rawSig
					? verifyPhotoBridgeLanOrigin(rawLan, rawToken, rawSig)
						? rawLan
						: null
					: isValidLanProbeOrigin(envLan)
						? envLan
						: null;
			const cloudRelayOrigin =
				process.env.DENTE_CLOUD_RELAY_PUBLIC_ORIGIN?.trim() ||
				process.env.CLOUD_RELAY_URL?.trim() ||
				null;
			return reply.send({
				lanHttpsAvailable: Boolean(validatedLan),
				lanProbeOrigin: validatedLan,
				cloudRelayOrigin,
				s3PresignSupported: Boolean(process.env.DENTE_S3_PRESIGN_ENDPOINT),
				raceCheckTimeoutMs: 600,
				caFingerprintSha256: process.env.DENTE_LOCAL_CA_FINGERPRINT || null,
			});
		},
	});

	/**
	 * Выдача временного URL прямой выгрузки (Presigned S3 / Relay PUT) с контрактом SHA-256 verify & delete
	 * POST /api/photo-bridge/presign-put
	 */
	definePublicRoute(app, {
		method: "POST",
		path: "/api/photo-bridge/presign-put",
		handler: async ({ request, reply }) => {
			const parsed = photoBridgePresignRequestSchema.safeParse(request.body ?? {});
			if (!parsed.success) {
				return reply.code(400).send({
					error: "ValidationError",
					message: "Некорректные параметры запроса presign-put.",
					issues: parsed.error.issues,
				});
			}
			const session = await loadPhotoBridgeSession(parsed.data.sessionToken, request.log);
			if (!session || session.expiresAt <= Date.now()) {
				return reply.code(410).send({
					error: "SessionExpiredOrNotFound",
					message: "Сессия QR-загрузки истекла или не найдена.",
				});
			}
			const objectKey = `photo-bridge/${session.organizationId}/${session.token}/${crypto.randomUUID()}-${path.basename(parsed.data.fileName).replace(/[^a-zA-Z0-9._-]/g, "_")}`;
			const basePresignOrigin =
				process.env.DENTE_S3_PRESIGN_ENDPOINT?.trim() ||
				process.env.DENTE_CLOUD_RELAY_PUBLIC_ORIGIN?.trim() ||
				"";
			const uploadUrl = basePresignOrigin
				? `${basePresignOrigin.replace(/\/+$/, "")}/s3-staging/${encodeURIComponent(objectKey)}?sha256=${parsed.data.sha256Hex}`
				: `/api/photo-bridge/upload/${encodeURIComponent(session.token)}`;

			return reply.code(200).send({
				success: true,
				uploadMethod: basePresignOrigin ? "PUT" : "POST",
				uploadUrl,
				objectKey,
				requiredSha256Hex: parsed.data.sha256Hex.toLowerCase(),
				cleanupAfterPull: Boolean(basePresignOrigin),
				expiresAt: new Date(Date.now() + 5 * 60 * 1000).toISOString(),
			});
		},
	});

	/**
	 * Приём 2D DataMatrix / штрихкода со смартфона в режиме перчаток с сохранением GS (0x1D)
	 * POST /api/photo-bridge/barcode/:token
	 */
	definePublicRoute(app, {
		method: "POST",
		path: "/api/photo-bridge/barcode/:token",
		handler: async ({ request, reply }) => {
			const paramParse = tokenParamSchema.safeParse(request.params);
			if (!paramParse.success) {
				return reply.code(400).send({
					error: "ValidationError",
					message: "Некорректный формат токена QR-сессии.",
				});
			}
			const bodyParsed = z
				.object({
					rawCode: z.string().min(1).max(2048),
					slotId: z.string().max(64).optional(),
				})
				.strict()
				.safeParse(request.body ?? {});
			if (!bodyParsed.success) {
				return reply.code(400).send({
					error: "ValidationError",
					message: "Некорректный код DataMatrix.",
				});
			}
			const session = await loadPhotoBridgeSession(paramParse.data.token, request.log);
			if (!session || session.expiresAt <= Date.now()) {
				return reply.code(410).send({
					error: "SessionExpiredOrNotFound",
					message: "Сессия QR-загрузки истекла или не найдена.",
				});
			}
			// Preserve raw ASCII 0x1D GS bytes verbatim!
			const rawCode = bodyParsed.data.rawCode;
			const hasGsSeparator = rawCode.includes("\x1d");
			wsBroker.broadcastToOrganization(session.organizationId, {
				type: "photo_bridge:barcode_received",
				payload: {
					token: session.token,
					rawCode,
					hasGsSeparator,
					slotId: bodyParsed.data.slotId || "barcode",
					receivedAt: new Date().toISOString(),
				},
			});
			return reply.code(200).send({
				success: true,
				rawCode,
				hasGsSeparator,
			});
		},
	});
}
