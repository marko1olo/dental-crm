/**
 * apps/api/src/routes/migrationRoutes/migrationExecutionRoutes.ts
 *
 * Core execution routes: Analyze, Run, Rollback.
 */

import {
	migrationRollbackRequestSchema,
	migrationRollbackResponseSchema,
} from "@dental/shared";
import type { FastifyInstance } from "fastify";
import { defineStreamRoute } from "../../core/routeFactories.js";
import { rollbackRun } from "../../migration/engine.js";
import {
	MIGRATION_BODY_LIMIT,
	errorMessageOf,
	parsePayload,
} from "./migrationTypesAndHelpers.js";

const MIGRATION_WRITE_AUTH_OPTIONS = {
	requireStaffToken: true,
	allowClinicTokenWithoutStaff: false,
} as const;

export async function registerMigrationExecutionRoutes(app: FastifyInstance) {
	// 2FP dead HTTP routes POST /api/migration/analyze & POST /api/migration/run removed
	// (engines analyzeSource & runMigration preserved in migration/engine.ts; canonical flow: /api/migration/bundles/*).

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
