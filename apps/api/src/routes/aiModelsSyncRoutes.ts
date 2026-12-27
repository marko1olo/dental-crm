/**
 * @file apps/api/src/routes/aiModelsSyncRoutes.ts
 * @description Fastify endpoints for live ModelManifestV2 sync, online reconnect triggers,
 * and honest per-model availability reporting (zero API keys leaked).
 */

import { createHash } from "node:crypto";
import { and, eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import {
	modelManifestSyncRequestSchema,
	onDeviceSttDownloadRequestSchema,
} from "@dental/shared";
import { defineStreamRoute } from "../core/routeFactories.js";
import { patients } from "../db/schema.js";
import {
	getLiveModelAvailabilityReport,
	getSanitizedActiveModelManifest,
	notifyNetworkOnlineRecovered,
	syncModelManifestNow,
} from "../ai/modelManifestSyncService.js";
import {
	PhotoTriagePatientNotFoundError,
	runPhotoTriageVision,
	UnsupportedImageMimeError,
} from "../ai/vision/photoTriageVisionService.js";
import {
	downloadOnDeviceSttModel,
	getOnDeviceSttStatus,
	removeOnDeviceSttModel,
} from "../speech/onDeviceStt/modelManager.js";

export async function registerAiModelsSyncRoutes(
	app: FastifyInstance,
): Promise<void> {
	defineStreamRoute(app, {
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

	defineStreamRoute(app, {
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
			const payload = {
				ok: true,
				manifest,
				availability,
			};
			const etag = `W/"${createHash("sha256").update(JSON.stringify(payload)).digest("hex").slice(0, 24)}"`;
			ctx.reply.header("ETag", etag);
			ctx.reply.header("Cache-Control", "private, max-age=60, must-revalidate");
			const ifNoneMatch = ctx.request.headers["if-none-match"];
			if (
				typeof ifNoneMatch === "string" &&
				ifNoneMatch
					.split(",")
					.map((tag) => tag.trim())
					.includes(etag)
			) {
				return ctx.reply.code(304).send();
			}
			return payload;
		},
	});

	defineStreamRoute(app, {
		method: "POST",
		path: "/api/ai/models/sync",
		permission: "agent.write",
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

	defineStreamRoute(app, {
		method: "POST",
		path: "/api/ai/models/network-online",
		permission: "agent.read",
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

	defineStreamRoute(app, {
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

	defineStreamRoute(app, {
		method: "POST",
		path: "/api/speech/on-device/download",
		permission: "agent.write",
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

	defineStreamRoute(app, {
		method: "DELETE",
		path: "/api/speech/on-device/models/:modelId",
		permission: "agent.write",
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
			if (ctx.body.patientId) {
				const requestedPatientId = ctx.body.patientId;
				const [patientRow] = await ctx.runReadTx((tx) =>
					tx
						.select({ id: patients.id })
						.from(patients)
						.where(
							and(
								eq(patients.id, requestedPatientId),
								eq(patients.organizationId, ctx.organizationId),
							),
						)
						.limit(1),
				);
				if (!patientRow) {
					return ctx.reply.code(404).send({
						ok: false,
						error: "PatientNotFound",
						message: "Пациент не найден в вашей клинике.",
					});
				}
			}
			const cleanBase64 = ctx.body.imageBase64.replace(
				/^data:[^;]+;base64,/i,
				"",
			);
			const imageBuffer = Buffer.from(cleanBase64, "base64");
			try {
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
			} catch (err: unknown) {
				if (err instanceof UnsupportedImageMimeError) {
					return ctx.reply.code(400).send({
						ok: false,
						error: err.code,
						message: err.message,
					});
				}
				if (err instanceof PhotoTriagePatientNotFoundError) {
					return ctx.reply.code(404).send({
						ok: false,
						error: err.code,
						message: err.message,
					});
				}
				throw err;
			}
		},
	});
}
