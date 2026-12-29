import type { FastifyInstance, FastifyReply } from "fastify";
import { z } from "zod";
import {
	MigrationDualSourceMergeInputSchema,
	MigrationMediaBackfillCreateInputSchema,
	formatShortEntityCode,
} from "@dental/shared";
import {
	defineStreamRoute,
	defineTenantMutation,
	defineTenantQuery,
} from "../../core/routeFactories.js";
import { publicApiErrorMessage } from "../../serverModules/lifecycleHooks.js";
import {
	buildTrojanRevenueAuditPdfBuffer,
	createOrUpdateMediaBackfillJob,
	generateTrojanRevenueAuditReport,
	getMediaBackfillJobForBundle,
	getTrojanRevenueAuditReport,
	M7DomainError,
	runDualSourceMerge,
	updateMediaBackfillJobAction,
} from "../../services/migration/m7/index.js";

const BundleParamsSchema = z.object({
	bundleId: z.string().uuid(),
}).strict();

const BackfillJobParamsSchema = z.object({
	jobId: z.string().uuid(),
}).strict();

const BackfillPatchBodySchema = z.object({
	action: z.enum(["pause", "resume", "tick"]),
	processedHotCount: z.number().int().min(0).max(500).optional(),
	processedColdCount: z.number().int().min(0).max(500).optional(),
	bytesTransferred: z.number().int().min(0).max(5_000_000_000).optional(),
}).strict();

function handleM7MutationError(err: unknown, reply: FastifyReply): boolean {
	if (err instanceof M7DomainError && err.statusCode >= 400 && err.statusCode < 500) {
		reply.code(err.statusCode).send({
			ok: false,
			error: err.code,
			message: err.message,
			...(err.details ? { details: err.details } : {}),
		});
		return true;
	}
	return false;
}

function handleM7Error(err: unknown, reply: FastifyReply) {
	if (err instanceof M7DomainError) {
		const isClientError = err.statusCode >= 400 && err.statusCode < 500;
		return reply.code(err.statusCode).send({
			ok: false,
			error: err.code,
			message: isClientError ? err.message : publicApiErrorMessage(err, err.statusCode),
			...(isClientError && err.details ? { details: err.details } : {}),
		});
	}
	throw err;
}

export async function registerMigrationM7Routes(app: FastifyInstance): Promise<void> {
	defineTenantMutation(app, {
		method: "POST",
		path: "/api/migration/bundles/:bundleId/merge-secondary",
		permission: "settings.write",
		idempotency: "optional_header",
		paramsSchema: BundleParamsSchema,
		bodySchema: MigrationDualSourceMergeInputSchema,
		onHandlerError: handleM7MutationError,
		handler: async ({ tx, organizationId, params, body, principal }) => {
			const summary = await runDualSourceMerge({
				tx,
				organizationId,
				primaryBundleId: params.bundleId,
				input: body,
				actorUserId: principal.userId,
			});
			return { ok: true, data: summary };
		},
	});

	defineTenantMutation(app, {
		method: "POST",
		path: "/api/migration/bundles/:bundleId/revenue-audit",
		permission: "settings.write",
		idempotency: "optional_header",
		paramsSchema: BundleParamsSchema,
		onHandlerError: handleM7MutationError,
		handler: async ({ tx, organizationId, params, principal }) => {
			const report = await generateTrojanRevenueAuditReport({
				tx,
				organizationId,
				bundleId: params.bundleId,
				actorUserId: principal.userId,
			});
			return { ok: true, data: report };
		},
	});

	defineTenantQuery(app, {
		method: "GET",
		path: "/api/migration/bundles/:bundleId/revenue-audit",
		permission: "settings.read",
		paramsSchema: BundleParamsSchema,
		handler: async ({ tx, organizationId, params, reply }) => {
			const report = await getTrojanRevenueAuditReport(organizationId, params.bundleId, tx);
			if (!report) {
				return reply.code(404).send({
					ok: false,
					error: "REVENUE_AUDIT_NOT_FOUND",
					message: "Аудит упущенной выручки для этого пакета ещё не сформирован.",
				});
			}
			return { ok: true, data: report };
		},
	});

	defineStreamRoute(app, {
		method: "GET",
		path: "/api/migration/bundles/:bundleId/revenue-audit.pdf",
		permission: "settings.read",
		paramsSchema: BundleParamsSchema,
		handler: async ({ runReadTx, organizationId, params, reply }) => {
			try {
				const report = await runReadTx((tx) =>
					getTrojanRevenueAuditReport(organizationId, params.bundleId, tx),
				);
				if (!report) {
					return reply.code(404).send({
						ok: false,
						error: "REVENUE_AUDIT_NOT_FOUND",
						message: "Аудит упущенной выручки для этого пакета ещё не сформирован. Сначала выполните расчёт аудита.",
					});
				}
				const pdfBuffer = buildTrojanRevenueAuditPdfBuffer(report);
				return reply
					.header("Content-Type", "application/pdf")
					.header(
						"Content-Disposition",
						`attachment; filename="dente-revenue-audit-${formatShortEntityCode(params.bundleId, 8)}.pdf"`,
					)
					.send(pdfBuffer);
			} catch (err) {
				return handleM7Error(err, reply);
			}
		},
	});

	defineTenantMutation(app, {
		method: "POST",
		path: "/api/migration/bundles/:bundleId/media-backfill",
		permission: "settings.write",
		idempotency: "optional_header",
		paramsSchema: BundleParamsSchema,
		bodySchema: MigrationMediaBackfillCreateInputSchema,
		onHandlerError: handleM7MutationError,
		handler: async ({ tx, organizationId, params, body }) => {
			const job = await createOrUpdateMediaBackfillJob({
				tx,
				organizationId,
				bundleId: params.bundleId,
				input: body,
			});
			return { ok: true, data: job };
		},
	});

	defineTenantQuery(app, {
		method: "GET",
		path: "/api/migration/bundles/:bundleId/media-backfill",
		permission: "settings.read",
		paramsSchema: BundleParamsSchema,
		handler: async ({ tx, organizationId, params, reply }) => {
			const job = await getMediaBackfillJobForBundle(organizationId, params.bundleId, tx);
			if (!job) {
				return reply.code(404).send({
					ok: false,
					error: "MEDIA_BACKFILL_JOB_NOT_FOUND",
					message: "Задача переноса медиаархива не найдена.",
				});
			}
			return { ok: true, data: job };
		},
	});

	defineTenantMutation(app, {
		method: "PATCH",
		path: "/api/migration/media-backfill/:jobId",
		permission: "settings.write",
		idempotency: "optional_header",
		paramsSchema: BackfillJobParamsSchema,
		bodySchema: BackfillPatchBodySchema,
		onHandlerError: handleM7MutationError,
		handler: async ({ tx, organizationId, params, body }) => {
			const job = await updateMediaBackfillJobAction({
				tx,
				organizationId,
				jobId: params.jobId,
				action: body.action,
				processedHotCount: body.processedHotCount,
				processedColdCount: body.processedColdCount,
				bytesTransferred: body.bytesTransferred,
			});
			return { ok: true, data: job };
		},
	});
}
