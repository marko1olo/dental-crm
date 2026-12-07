/**
 * @file apps/api/src/routes/aiModelsSyncRoutes.ts
 * @description Fastify endpoints for live ModelManifestV2 sync, online reconnect triggers,
 * and honest per-model availability reporting (zero API keys leaked).
 */

import type { FastifyInstance } from "fastify";
import { z } from "zod";
import {
	modelManifestSyncRequestSchema,
	onDeviceSttDownloadRequestSchema,
} from "@dental/shared";
import { defineStreamRoute, defineTenantMutation, defineTenantQuery } from "../core/routeFactories.js";
import {
	getLiveModelAvailabilityReport,
	getSanitizedActiveModelManifest,
	notifyNetworkOnlineRecovered,
	syncModelManifestNow,
} from "../ai/modelManifestSyncService.js";
import { runPhotoTriageVision } from "../ai/vision/photoTriageVisionService.js";
import {
	downloadOnDeviceSttModel,
	getOnDeviceSttStatus,
	removeOnDeviceSttModel,
} from "../speech/onDeviceStt/modelManager.js";

export async function registerAiModelsSyncRoutes(
	app: FastifyInstance,
): Promise<void> {
	defineTenantQuery(app, {
		method: "GET",
		path: "/api/ai/models/availability",
		permission: "agent.read",
		handler: async (ctx) => {
			const availability = await getLiveModelAvailabilityReport({
				organizationId: ctx.organizationId,
			});
			return {
				ok: true,
				availability,
			};
		},
	});

	defineTenantQuery(app, {
		method: "GET",
		path: "/api/ai/model-manifest",
		permission: "agent.read",
		handler: async (ctx) => {
			const [manifest, availability] = await Promise.all([
				Promise.resolve(getSanitizedActiveModelManifest()),
				getLiveModelAvailabilityReport({
					organizationId: ctx.organizationId,
				}),
			]);
			return {
				ok: true,
				manifest,
				availability,
			};
		},
	});

	defineTenantMutation(app, {
		method: "POST",
		path: "/api/ai/models/sync",
		permission: "agent.write",
		idempotency: "optional_header",
		bodySchema: modelManifestSyncRequestSchema,
		handler: async (ctx) => {
			const syncResult = await syncModelManifestNow({
				force: ctx.body.force,
				trigger: ctx.body.trigger,
				manifestEndpointUrl: ctx.body.manifestEndpointUrl,
			});
			return {
				ok: syncResult.synced,
				syncResult,
			};
		},
	});

	defineTenantMutation(app, {
		method: "POST",
		path: "/api/ai/models/network-online",
		permission: "agent.read",
		idempotency: "optional_header",
		handler: async () => {
			const syncResult = await notifyNetworkOnlineRecovered({
				trigger: "network_reconnect",
			});
			return {
				ok: syncResult.synced,
				syncResult,
			};
		},
	});

	defineTenantQuery(app, {
		method: "GET",
		path: "/api/speech/on-device/status",
		permission: "agent.read",
		handler: async () => {
			const status = await getOnDeviceSttStatus();
			return {
				ok: true,
				status,
			};
		},
	});

	defineTenantMutation(app, {
		method: "POST",
		path: "/api/speech/on-device/download",
		permission: "agent.write",
		idempotency: "optional_header",
		bodySchema: onDeviceSttDownloadRequestSchema,
		handler: async (ctx) => {
			const model = await downloadOnDeviceSttModel(ctx.body.modelId, {
				forceRedownload: ctx.body.forceRedownload,
			});
			return {
				ok: true,
				model,
			};
		},
	});

	defineTenantMutation(app, {
		method: "DELETE",
		path: "/api/speech/on-device/models/:modelId",
		permission: "agent.write",
		idempotency: "exempt_idempotent_put_or_delete",
		paramsSchema: z
			.object({
				modelId: z.string().min(1).max(120),
			})
			.strict(),
		handler: async (ctx) => {
			const removed = await removeOnDeviceSttModel(ctx.params.modelId);
			return {
				ok: true,
				removed,
			};
		},
	});

	defineStreamRoute(app, {
		method: "POST",
		path: "/api/ai/photo-triage/classify",
		permission: "clinical.write",
		bodySchema: z
			.object({
				attachmentId: z.string().uuid(),
				patientId: z.string().uuid().nullable().optional(),
				token: z.string().min(1).max(120).nullable().optional(),
				currentSlotId: z.string().min(1).max(64).optional(),
				mimeType: z.string().min(3).max(120).default("image/jpeg"),
				imageBase64: z.string().min(8).max(16_000_000),
			})
			.strict(),
		handler: async (ctx) => {
			const cleanBase64 = ctx.body.imageBase64.replace(
				/^data:[^;]+;base64,/i,
				"",
			);
			const imageBuffer = Buffer.from(cleanBase64, "base64");
			const triage = await runPhotoTriageVision({
				organizationId: ctx.organizationId,
				attachmentId: ctx.body.attachmentId,
				patientId: ctx.body.patientId ?? null,
				token: ctx.body.token ?? null,
				currentSlotId: ctx.body.currentSlotId,
				mimeType: ctx.body.mimeType,
				imageBuffer,
			});
			return {
				ok: true,
				triage,
			};
		},
	});
}
