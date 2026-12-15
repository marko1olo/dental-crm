/**
 * coldMediaRoutes.ts — Fastify routes for Cold Media Offload & Tier-1 Scout Status/Hydration (H-65).
 * Uses strictly typed routeFactories (`defineTenantQuery`, `defineStreamRoute`) and `.strict()` Zod schemas.
 */

import type { FastifyInstance } from "fastify";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import {
	defineStreamRoute,
	defineTenantQuery,
} from "../../../core/routeFactories.js";
import { imagingStudies } from "../../../db/schema.js";
import {
	archiveStudyToColdStorage,
	ColdMediaHashMismatchError,
	ColdMediaTransientError,
	type ColdMediaWorkerDeps,
	hydrateColdStudyOnDemand,
} from "../../../services/imaging/coldMediaOffloadWorker.js";
import {
	generateTier1ScoutPreview,
	getColdStudyStatus,
	listColdBackfillQueueJobsInTx,
} from "../../../services/imaging/mediaVaultService.js";
import { extractIdempotencyKey, isValidUuid } from "../../../utils/httpIdempotency.js";
import { sendImagingStudyNotFound } from "../imagingHelpers.js";

const studyIdParamsSchema = z
	.object({
		id: z.string().uuid("Некорректный идентификатор снимка (ожидается UUID)."),
	})
	.strict();

const coldStatusListQuerySchema = z
	.object({
		state: z
			.enum([
				"pending",
				"in_progress",
				"completed",
				"failed",
				"quarantined",
				"cancelled",
			])
			.optional(),
		limit: z.coerce.number().int().positive().max(100).optional(),
		cursor: z.string().trim().max(160).optional(),
	})
	.strict();

const hydrateStudyBodySchema = z
	.object({
		action: z.enum(["hydrate", "regenerate_scout", "archive"]).optional(),
		archiveAfterDays: z.number().int().nonnegative().max(3650).optional(),
		removeLocalOriginal: z.boolean().optional(),
	})
	.strict();

export interface ColdMediaRoutesOptions {
	readonly workerDeps?: ColdMediaWorkerDeps | undefined;
}

export async function registerColdMediaRoutes(
	app: FastifyInstance,
	options: ColdMediaRoutesOptions = {},
): Promise<void> {
	const coldAuthOptions = {
		allowClinicTokenWithoutStaff: true,
		allowAdminSecretBypass: true,
	};
	const coldReadPermission = {
		anyOf: ["clinical.read", "workstation.read"],
	} as const;
	const coldWritePermission = {
		anyOf: ["clinical.write", "workstation.write"],
	} as const;

	defineTenantQuery(app, {
		method: "GET",
		path: "/api/imaging/cold-media/status",
		permission: coldReadPermission,
		authOptions: coldAuthOptions,
		querySchema: coldStatusListQuerySchema,
		handler: async ({ organizationId, tx, query }) => {
			const page = await listColdBackfillQueueJobsInTx(organizationId, tx, {
				state: query.state,
				limit: query.limit,
				cursor: query.cursor,
			});
			return {
				success: true,
				items: page.items,
				nextCursor: page.nextCursor,
			};
		},
	});

	defineStreamRoute(app, {
		method: "GET",
		path: "/api/imaging/studies/:id/cold-status",
		permission: coldReadPermission,
		authOptions: coldAuthOptions,
		paramsSchema: studyIdParamsSchema,
		handler: async ({ organizationId, params, reply }) => {
			const status = await getColdStudyStatus(organizationId, params.id);
			if (!status) {
				return sendImagingStudyNotFound(reply);
			}
			return reply.code(200).send({
				success: true,
				status,
			});
		},
	});

	defineStreamRoute(app, {
		method: "POST",
		path: "/api/imaging/studies/:id/hydrate",
		permission: coldWritePermission,
		authOptions: coldAuthOptions,
		paramsSchema: studyIdParamsSchema,
		bodySchema: hydrateStudyBodySchema,
		handler: async ({
			organizationId,
			params,
			body,
			runReadTx,
			runWriteTx,
			request,
			reply,
		}) => {
			const idempotencyKey = extractIdempotencyKey(request);
			if (idempotencyKey && !isValidUuid(idempotencyKey)) {
				return reply.code(400).send({
					error: "InvalidIdempotencyKey",
					message: "Некорректный заголовок Idempotency-Key (ожидается UUID RFC 9562)",
				});
			}
			if (idempotencyKey) {
				reply.header("Idempotency-Key", idempotencyKey);
			}

			const action = body?.action ?? "hydrate";

			if (action === "regenerate_scout") {
				const study = await runReadTx(async (tx) => {
					const [row] = await tx
						.select()
						.from(imagingStudies)
						.where(
							and(
								eq(imagingStudies.organizationId, organizationId),
								eq(imagingStudies.id, params.id),
							),
						)
						.limit(1);
					return row ?? null;
				});
				if (!study) return sendImagingStudyNotFound(reply);
				if (!study.storagePath) {
					return reply.code(404).send({
						error: "ImagingFileMissing",
						message: "Локальный файл снимка отсутствует для генерации скаут-превью.",
					});
				}

				const scout = await generateTier1ScoutPreview({
					organizationId,
					studyId: study.id,
					sourceLocalPath: study.storagePath,
				});
				await runWriteTx(async (tx) => {
					await tx
						.update(imagingStudies)
						.set({
							previewThumbPath: scout.scoutRelativePath,
							previewGeneratedAt: new Date(),
						})
						.where(
							and(
								eq(imagingStudies.organizationId, organizationId),
								eq(imagingStudies.id, study.id),
							),
						);
				});
				return reply.code(200).send({
					success: true,
					action: "regenerate_scout",
					studyId: study.id,
					scoutRelativePath: scout.scoutRelativePath,
					scoutSizeBytes: scout.scoutSizeBytes,
				});
			}

			if (action === "archive") {
				try {
					const archived = await archiveStudyToColdStorage(
						{
							organizationId,
							studyId: params.id,
							archiveAfterDays: body?.archiveAfterDays,
							removeLocalOriginal: body?.removeLocalOriginal,
						},
						options.workerDeps,
					);
					return reply.code(200).send({
						success: true,
						action: "archive",
						...archived,
					});
				} catch (err: unknown) {
					if (err instanceof ColdMediaTransientError) {
						return reply.code(503).send({
							error: "ColdMediaTransientUnavailable",
							message: err.message,
						});
					}
					request.log.error({ err, studyId: params.id }, "Cold media archive failed");
					return reply.code(400).send({
						error: "ColdMediaArchiveFailed",
						message: err instanceof Error ? err.message : "Не удалось архивировать снимок.",
					});
				}
			}

			try {
				const hydrated = await hydrateColdStudyOnDemand(
					{
						organizationId,
						studyId: params.id,
					},
					options.workerDeps,
				);
				return reply.code(200).send({
					success: true,
					action: "hydrate",
					...hydrated,
				});
			} catch (err: unknown) {
				if (err instanceof ColdMediaHashMismatchError) {
					return reply.code(422).send({
						error: "ColdMediaHashMismatch",
						message: err.message,
					});
				}
				if (err instanceof ColdMediaTransientError) {
					return reply.code(503).send({
						error: "ColdMediaTransientUnavailable",
						message: err.message,
					});
				}
				if (err instanceof Error && err.message === "Исследование не найдено.") {
					return sendImagingStudyNotFound(reply);
				}
				request.log.error({ err, studyId: params.id }, "Cold media hydration failed");
				return reply.code(400).send({
					error: "ColdMediaHydrationFailed",
					message: err instanceof Error ? err.message : "Не удалось загрузить оригинал снимка.",
				});
			}
		},
	});
}
