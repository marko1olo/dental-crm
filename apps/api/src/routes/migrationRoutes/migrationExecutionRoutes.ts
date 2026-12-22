/**
 * apps/api/src/routes/migrationRoutes/migrationExecutionRoutes.ts
 *
 * Core execution routes: Analyze, Run, Rollback.
 */

import {
	migrationAnalyzeRequestSchema,
	migrationAnalyzeResponseSchema,
	migrationRollbackRequestSchema,
	migrationRollbackResponseSchema,
	migrationRunRequestSchema,
	migrationRunResponseSchema,
} from "@dental/shared";
import type { FastifyInstance } from "fastify";
import { defineStreamRoute } from "../../core/routeFactories.js";
import {
	analyzeSource,
	rollbackRun,
	runMigration,
} from "../../migration/engine.js";
import {
	MIGRATION_BODY_LIMIT,
	engineInputFrom,
	errorMessageOf,
	parsePayload,
} from "./migrationTypesAndHelpers.js";

const MIGRATION_READ_AUTH_OPTIONS = {
	allowClinicTokenWithoutStaff: true,
} as const;

const MIGRATION_WRITE_AUTH_OPTIONS = {
	requireStaffToken: true,
	allowClinicTokenWithoutStaff: false,
} as const;

export async function registerMigrationExecutionRoutes(app: FastifyInstance) {
	/**
	 * Анализ источника. Ничего не записывает — даже в стейджинг.
	 * Первый шаг мастера: оператор видит кодировку, карту соответствия и оценку строк.
	 */
	defineStreamRoute(app, {
		method: "POST",
		path: "/api/migration/analyze",
		permission: "settings.read",
		authOptions: MIGRATION_READ_AUTH_OPTIONS,
		bodyLimit: MIGRATION_BODY_LIMIT,
		handler: async ({ organizationId, request, reply }) => {
			if (!organizationId) {
				return reply.code(401).send({
					error: "AuthRequired",
					message: "Требуется контекст клиники.",
				});
			}

			const parsed = parsePayload(
				migrationAnalyzeRequestSchema,
				request.body,
				"разбор источника",
			);
			if (!parsed.ok) {
				return reply
					.code(400)
					.send({ error: "MigrationValidationError", message: parsed.message });
			}

			try {
				const result = await analyzeSource(
					engineInputFrom(organizationId, null, parsed.data, true),
				);
				return migrationAnalyzeResponseSchema.parse(result);
			} catch (error) {
				return reply.code(422).send({
					error: "MigrationSourceRejected",
					message: errorMessageOf(error),
				});
			}
		},
	});

	/**
	 * Прогон переноса. По умолчанию сухой (dryRun: true).
	 * Запись в боевые таблицы требует явного dryRun: false.
	 */
	defineStreamRoute(app, {
		method: "POST",
		path: "/api/migration/run",
		permission: "settings.write",
		authOptions: MIGRATION_WRITE_AUTH_OPTIONS,
		bodyLimit: MIGRATION_BODY_LIMIT,
		handler: async ({ organizationId, principal, request, reply }) => {
			if (!organizationId) {
				return reply.code(401).send({
					error: "AuthRequired",
					message: "Требуется контекст клиники.",
				});
			}

			const parsed = parsePayload(
				migrationRunRequestSchema,
				request.body,
				"запуск переноса",
			);
			if (!parsed.ok) {
				return reply
					.code(400)
					.send({ error: "MigrationValidationError", message: parsed.message });
			}

			try {
				const result = await runMigration(
					engineInputFrom(
						organizationId,
						principal?.userId ?? null,
						parsed.data,
						parsed.data.dryRun,
					),
				);
				return migrationRunResponseSchema.parse(result);
			} catch (error) {
				return reply
					.code(422)
					.send({ error: "MigrationFailed", message: errorMessageOf(error) });
			}
		},
	});

	/**
	 * Откат прогона. Удаляет только созданное этим прогоном; обновлённые записи сохраняются.
	 */
	defineStreamRoute(app, {
		method: "POST",
		path: "/api/migration/rollback",
		permission: "settings.write",
		authOptions: MIGRATION_WRITE_AUTH_OPTIONS,
		bodyLimit: MIGRATION_BODY_LIMIT,
		handler: async ({ organizationId, principal, request, reply }) => {
			if (!organizationId) {
				return reply.code(401).send({
					error: "AuthRequired",
					message: "Требуется контекст клиники.",
				});
			}

			const parsed = parsePayload(
				migrationRollbackRequestSchema,
				request.body,
				"откат переноса",
			);
			if (!parsed.ok) {
				return reply
					.code(400)
					.send({ error: "MigrationValidationError", message: parsed.message });
			}

			try {
				const result = await rollbackRun({
					organizationId,
					runId: parsed.data.runId,
					actorUserId: principal?.userId ?? null,
				});

				return migrationRollbackResponseSchema.parse({
					runId: parsed.data.runId,
					status: result.status,
					deletedByEntity: result.outcomes.map((outcome) => ({
						entityKind: outcome.entityKind,
						deleted: outcome.deleted,
						retained: outcome.retained,
						retainedReason: outcome.retainedReason,
					})),
					message: result.message,
				});
			} catch (error) {
				return reply.code(422).send({
					error: "MigrationRollbackFailed",
					message: errorMessageOf(error),
				});
			}
		},
	});
}
