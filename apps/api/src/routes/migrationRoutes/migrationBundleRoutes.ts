/**
 * apps/api/src/routes/migrationRoutes/migrationBundleRoutes.ts
 *
 * Core multi-table bundle routes + delegation to migrationBundleInteractiveRoutes.ts.
 */

import {
	createMigrationBundleBodySchema,
	executeBundleBodySchema,
	migrationBundleIdParamsSchema,
	registerBundleSourcesBodySchema,
	rollbackBundleBodySchema,
} from "@dental/shared";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { Readable } from "node:stream";
import { z } from "zod";
import {
	defineStreamRoute,
	defineTenantMutation,
	defineTenantQuery,
} from "../../core/routeFactories.js";
import {
	createMigrationBundle,
	executeMigrationBundle,
	getMigrationBundleDetail,
	ingestUploadedFilesIntoBundle,
	listMigrationBundles,
	registerBundleSources,
	rollbackMigrationBundle,
} from "../../migration/bundleEngine.js";
import { listDeltaWatermarks } from "../../migration/deltaWatermarkStore.js";
import {
	deleteUpload,
	MAX_UPLOAD_BYTES,
	storeUploadStream,
	UploadTooLargeError,
} from "../../migration/uploadStore.js";
import { safeLogError } from "../../observability/logger.js";
import { decodeHeaderText } from "../migrationRunRoutes/types.js";
import { registerMigrationBundleInteractiveRoutes } from "./migrationBundleInteractiveRoutes.js";
import {
	MIGRATION_BODY_LIMIT,
	errorMessageOf,
} from "./migrationTypesAndHelpers.js";

const MIGRATION_READ_AUTH_OPTIONS = {
	allowClinicTokenWithoutStaff: true,
} as const;

const MIGRATION_WRITE_AUTH_OPTIONS = {
	requireStaffToken: true,
	allowClinicTokenWithoutStaff: false,
} as const;

const listBundlesQuerySchema = z
	.object({
		limit: z.coerce.number().int().min(1).max(100).optional(),
	})
	.strict();

const listWatermarksQuerySchema = z
	.object({
		sourceSystem: z.string().trim().min(1).max(120).optional(),
	})
	.strict();

function rawHeaderFirst(value: string | string[] | undefined): string {
	if (typeof value === "string") return value;
	if (Array.isArray(value) && value.length > 0) return value[0] ?? "";
	return "";
}

function readNodeStream(body: unknown): Readable | null {
	if (body instanceof Readable) return body;
	if (Buffer.isBuffer(body)) return Readable.from(body);
	if (typeof body === "string") return Readable.from(Buffer.from(body, "utf8"));
	return null;
}

export async function registerMigrationBundleRoutes(
	app: FastifyInstance,
): Promise<void> {
	for (const contentType of [
		"application/octet-stream",
		"application/x-ndjson",
		"application/ndjson",
	]) {
		if (!app.hasContentTypeParser(contentType)) {
			app.addContentTypeParser(contentType, (_request, payload, done) => {
				done(null, payload);
			});
		}
	}

	defineTenantQuery(app, {
		method: "GET",
		path: "/api/migration/bundles",
		permission: "settings.read",
		authOptions: MIGRATION_READ_AUTH_OPTIONS,
		querySchema: listBundlesQuerySchema,
		handler: async ({ tx, organizationId, query }) => {
			if (!organizationId) {
				throw new Error("Требуется контекст клиники.");
			}
			const bundles = await listMigrationBundles(
				organizationId,
				query.limit ?? 50,
				tx,
			);
			return { bundles };
		},
	});

	defineTenantMutation(app, {
		method: "POST",
		path: "/api/migration/bundles",
		permission: "settings.write",
		authOptions: MIGRATION_WRITE_AUTH_OPTIONS,
		bodySchema: createMigrationBundleBodySchema,
		handler: async ({ tx, organizationId, principal, body, reply }) => {
			if (!organizationId) {
				return reply.code(401).send({
					error: "AuthRequired",
					message: "Требуется контекст клиники.",
				});
			}
			const bundle = await createMigrationBundle({
				organizationId,
				startedByUserId: principal.userId,
				...body,
				tx,
			});
			return reply.code(201).send({ bundle });
		},
	});

	defineTenantQuery(app, {
		method: "GET",
		path: "/api/migration/bundles/:bundleId",
		permission: "settings.read",
		authOptions: MIGRATION_READ_AUTH_OPTIONS,
		paramsSchema: migrationBundleIdParamsSchema,
		handler: async ({ tx, organizationId, params, reply }) => {
			if (!organizationId) {
				return reply.code(401).send({
					error: "AuthRequired",
					message: "Требуется контекст клиники.",
				});
			}
			const detail = await getMigrationBundleDetail(
				params.bundleId,
				organizationId,
				tx,
			);
			if (!detail) {
				return reply.code(404).send({
					error: "MigrationBundleNotFound",
					message: "Пакет переноса не найден в этой организации.",
				});
			}
			return detail;
		},
	});

	defineStreamRoute(app, {
		method: "POST",
		path: "/api/migration/bundles/:bundleId/sources",
		permission: "settings.write",
		authOptions: MIGRATION_WRITE_AUTH_OPTIONS,
		paramsSchema: migrationBundleIdParamsSchema,
		bodySchema: registerBundleSourcesBodySchema,
		handler: async ({ organizationId, principal, params, body, reply }) => {
			if (!organizationId) {
				return reply.code(401).send({
					error: "AuthRequired",
					message: "Требуется контекст клиники.",
				});
			}
			try {
				const detail = await registerBundleSources({
					bundleId: params.bundleId,
					organizationId,
					startedByUserId: principal.userId,
					sources: body.sources,
					createRuns: body.createRuns,
				});
				return reply.code(200).send(detail);
			} catch (error) {
				const msg = errorMessageOf(error);
				const statusCode = msg.includes("не найден") ? 404 : 400;
				return reply.code(statusCode).send({
					error:
						statusCode === 404 ? "MigrationBundleNotFound" : "BundleSourceError",
					message: msg,
				});
			}
		},
	});

	const handleStreamIngest = async (ctx: {
		organizationId: string | null | undefined;
		principal: { userId: string | null } | null | undefined;
		params: { bundleId: string };
		request: FastifyRequest;
		reply: FastifyReply;
	}) => {
		const { organizationId, principal, params, request, reply } = ctx;
		if (!organizationId) {
			return reply.code(401).send({
				error: "AuthRequired",
				message: "Требуется контекст клиники.",
			});
		}

		const existing = await getMigrationBundleDetail(
			params.bundleId,
			organizationId,
		);
		if (!existing) {
			return reply.code(404).send({
				error: "MigrationBundleNotFound",
				message: "Пакет переноса не найден в этой организации.",
			});
		}

		const rawHeader = rawHeaderFirst(
			request.headers["x-migration-file-name"] ??
				request.headers["x-migration-filename"] ??
				request.headers["x-file-name"] ??
				request.headers["x-migration-source-key"],
		);
		const rawFileName =
			decodeHeaderText(rawHeader, request.log) || "bundle_source.ndjson";
		const stream = readNodeStream(request.body);
		if (!stream) {
			return reply.code(400).send({
				error: "InvalidUploadStream",
				message: "Передайте бинарное тело файла или поток для загрузки в пакет.",
			});
		}

		let storedPath: string | null = null;
		try {
			const stored = await storeUploadStream(
				stream,
				rawFileName,
				MAX_UPLOAD_BYTES,
			);
			storedPath = stored.filePath;

			const detail = await ingestUploadedFilesIntoBundle({
				bundleId: params.bundleId,
				organizationId,
				startedByUserId: principal?.userId ?? null,
				uploads: [stored],
			});
			return reply.code(201).send(detail);
		} catch (error) {
			if (storedPath) {
				await deleteUpload(storedPath).catch((cleanupErr: unknown) => {
					request.log.warn(
						{ err: safeLogError(cleanupErr), storedPath },
						"[migrationBundleRoutes] Failed to cleanup upload after ingest error",
					);
				});
			}
			if (error instanceof UploadTooLargeError) {
				return reply.code(413).send({
					error: "UploadTooLarge",
					message: error.message,
				});
			}
			request.log.warn(
				{ err: safeLogError(error), bundleId: params.bundleId },
				"[migrationBundleRoutes] Bundle upload ingest failed",
			);
			return reply.code(400).send({
				error: "BundleIngestError",
				message: errorMessageOf(error),
			});
		}
	};

	defineStreamRoute(app, {
		method: "POST",
		path: "/api/migration/bundles/:bundleId/upload",
		permission: "settings.write",
		authOptions: MIGRATION_WRITE_AUTH_OPTIONS,
		paramsSchema: migrationBundleIdParamsSchema,
		bodyLimit: MIGRATION_BODY_LIMIT,
		handler: handleStreamIngest,
	});

	defineStreamRoute(app, {
		method: "POST",
		path: "/api/migration/bundles/:bundleId/ingest-stream",
		permission: "settings.write",
		authOptions: MIGRATION_WRITE_AUTH_OPTIONS,
		paramsSchema: migrationBundleIdParamsSchema,
		bodyLimit: MIGRATION_BODY_LIMIT,
		handler: handleStreamIngest,
	});

	defineStreamRoute(app, {
		method: "POST",
		path: "/api/migration/bundles/:bundleId/execute",
		permission: "settings.write",
		authOptions: MIGRATION_WRITE_AUTH_OPTIONS,
		paramsSchema: migrationBundleIdParamsSchema,
		bodySchema: executeBundleBodySchema,
		handler: async ({ organizationId, params, body, request, reply }) => {
			if (!organizationId) {
				return reply.code(401).send({
					error: "AuthRequired",
					message: "Требуется контекст клиники.",
				});
			}
			try {
				const result = await executeMigrationBundle({
					bundleId: params.bundleId,
					organizationId,
					...body,
				});
				return reply.code(200).send({
					...result.detail,
					executedRunIds: result.executedRunIds,
				});
			} catch (error) {
				const msg = errorMessageOf(error);
				const statusCode = msg.includes("не найден") ? 404 : 409;
				request.log.warn(
					{ err: safeLogError(error), bundleId: params.bundleId },
					"[migrationBundleRoutes] Bundle execution error",
				);
				return reply.code(statusCode).send({
					error:
						statusCode === 404
							? "MigrationBundleNotFound"
							: "BundleExecutionError",
					message: msg,
				});
			}
		},
	});

	defineStreamRoute(app, {
		method: "POST",
		path: "/api/migration/bundles/:bundleId/rollback",
		permission: "settings.write",
		authOptions: MIGRATION_WRITE_AUTH_OPTIONS,
		paramsSchema: migrationBundleIdParamsSchema,
		bodySchema: rollbackBundleBodySchema,
		handler: async ({ organizationId, principal, params, reply }) => {
			if (!organizationId) {
				return reply.code(401).send({
					error: "AuthRequired",
					message: "Требуется контекст клиники.",
				});
			}
			try {
				const result = await rollbackMigrationBundle({
					bundleId: params.bundleId,
					organizationId,
					actorUserId: principal.userId,
				});
				return reply.code(200).send(result);
			} catch (error) {
				const msg = errorMessageOf(error);
				const statusCode = msg.includes("не найден") ? 404 : 409;
				return reply.code(statusCode).send({
					error:
						statusCode === 404
							? "MigrationBundleNotFound"
							: "BundleRollbackError",
					message: msg,
				});
			}
		},
	});

	defineTenantQuery(app, {
		method: "GET",
		path: "/api/migration/watermarks",
		permission: "settings.read",
		authOptions: MIGRATION_READ_AUTH_OPTIONS,
		querySchema: listWatermarksQuerySchema,
		handler: async ({ tx, organizationId, query, reply }) => {
			if (!organizationId) {
				return reply.code(401).send({
					error: "AuthRequired",
					message: "Требуется контекст клиники.",
				});
			}
			const watermarks = await listDeltaWatermarks(
				organizationId,
				query.sourceSystem,
				tx,
			);
			return { watermarks };
		},
	});

	await registerMigrationBundleInteractiveRoutes(app);
}
