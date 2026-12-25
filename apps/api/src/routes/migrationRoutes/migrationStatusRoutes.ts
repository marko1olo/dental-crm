/**
 * apps/api/src/routes/migrationRoutes/migrationStatusRoutes.ts
 *
 * Status, listing, quarantine, and reconciliation report routes for Migration.
 */

import { kopecksToRubles } from "@dental/shared";
import { and, desc, eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { defineTenantQuery } from "../../core/routeFactories.js";
import {
	migrationReconciliations,
	migrationRuns,
} from "../../db/schema.js";
import { listQuarantine, listRuns } from "../../migration/engine.js";
import { reconciliationReportCsv } from "../../migration/reconcile.js";
import { failIfInvalidRunId } from "../migrationRunRoutes/types.js";

const MIGRATION_AUTH_OPTIONS = {
	allowClinicTokenWithoutStaff: true,
} as const;

const runIdParamsSchema = z.object({ runId: z.string() }).strict();

const quarantineQuerySchema = z
	.object({
		limit: z.coerce.number().int().min(1).max(500).optional(),
		cursor: z.string().trim().max(140).optional(),
	})
	.strict();

export async function registerMigrationStatusRoutes(app: FastifyInstance) {
	/** Список прогонов организации. */
	defineTenantQuery(app, {
		method: "GET",
		path: "/api/migration/runs",
		permission: "settings.read",
		authOptions: MIGRATION_AUTH_OPTIONS,
		handler: async ({ tx, organizationId, reply }) => {
			if (!organizationId) {
				return reply.code(401).send({
					error: "AuthRequired",
					message: "Требуется контекст клиники.",
				});
			}
			return { runs: await listRuns(organizationId, 50, tx) };
		},
	});

	/** Один прогон с последней сверкой. */
	defineTenantQuery(app, {
		method: "GET",
		path: "/api/migration/runs/:runId",
		permission: "settings.read",
		authOptions: MIGRATION_AUTH_OPTIONS,
		paramsSchema: runIdParamsSchema,
		handler: async ({ tx, organizationId, params, reply }) => {
			if (!organizationId) {
				return reply.code(401).send({
					error: "AuthRequired",
					message: "Требуется контекст клиники.",
				});
			}
			const invalidId = failIfInvalidRunId(reply, params.runId);
			if (invalidId) return invalidId;

			const [run] = await tx
				.select()
				.from(migrationRuns)
				.where(
					and(
						eq(migrationRuns.id, params.runId),
						eq(migrationRuns.organizationId, organizationId),
					),
				);

			const [reconciliation] = run
				? await tx
						.select()
						.from(migrationReconciliations)
						.where(
							and(
								eq(migrationReconciliations.runId, run.id),
								eq(migrationReconciliations.organizationId, organizationId),
							),
						)
						.orderBy(desc(migrationReconciliations.generatedAt))
						.limit(1)
				: [undefined];

			if (!run) {
				return reply.code(404).send({
					error: "MigrationRunNotFound",
					message: "Прогон переноса не найден.",
				});
			}

			return {
				run: {
					runId: run.id,
					bundleId: run.bundleId,
					syncMode: run.syncMode,
					sourceName: run.sourceName,
					sourceKind: run.sourceKind,
					vendorProfile: run.vendorProfile,
					status: run.status,
					dryRun: run.dryRun,
					detectedEncoding: run.detectedEncoding,
					encodingConfidence: run.encodingConfidence,
					sourceRows: run.sourceRows,
					stagedRows: run.stagedRows,
					loadedRows: run.loadedRows,
					updatedRows: run.updatedRows,
					duplicateRows: run.duplicateRows,
					quarantinedRows: run.quarantinedRows,
					skippedRows: run.skippedRows,
					sourceMoneyTotalKopecks:
						run.sourceMoneyTotalKopecks !== null
							? run.sourceMoneyTotalKopecks.toString()
							: null,
					llmCalls: run.llmCalls,
					llmRejectedSuggestions: run.llmRejectedSuggestions,
					startedAt: run.startedAt?.toISOString() ?? null,
					finishedAt: run.finishedAt?.toISOString() ?? null,
					errorMessage: run.errorMessage,
				},
				mapping: run.mappingJson,
				reconciliation: reconciliation
					? {
							runId: run.id,
							generatedAt: reconciliation.generatedAt.toISOString(),
							balanced: reconciliation.balanced,
							checks: reconciliation.checksJson,
							entityBreakdown: reconciliation.entityBreakdownJson,
							sourceMoneyTotalRub:
								reconciliation.sourceMoneyTotalKopecks != null
									? kopecksToRubles(reconciliation.sourceMoneyTotalKopecks)
									: null,
							loadedMoneyTotalRub:
								reconciliation.loadedMoneyTotalKopecks != null
									? kopecksToRubles(reconciliation.loadedMoneyTotalKopecks)
									: null,
							quarantinedMoneyTotalRub:
								reconciliation.quarantinedMoneyTotalKopecks != null
									? kopecksToRubles(reconciliation.quarantinedMoneyTotalKopecks)
									: null,
						}
					: null,
			};
		},
	});

	/** Карантин прогона с постраничной выборкой. */
	defineTenantQuery(app, {
		method: "GET",
		path: "/api/migration/runs/:runId/quarantine",
		permission: "settings.read",
		authOptions: MIGRATION_AUTH_OPTIONS,
		paramsSchema: runIdParamsSchema,
		querySchema: quarantineQuerySchema,
		handler: async ({ tx, organizationId, params, query, reply }) => {
			if (!organizationId) {
				return reply.code(401).send({
					error: "AuthRequired",
					message: "Требуется контекст клиники.",
				});
			}
			const invalidId = failIfInvalidRunId(reply, params.runId);
			if (invalidId) return invalidId;

			const [run] = await tx
				.select({ id: migrationRuns.id })
				.from(migrationRuns)
				.where(
					and(
						eq(migrationRuns.id, params.runId),
						eq(migrationRuns.organizationId, organizationId),
					),
				)
				.limit(1);

			if (!run) {
				return reply.code(404).send({
					error: "MigrationRunNotFound",
					message: "Прогон переноса не найден.",
				});
			}

			const limit = query.limit ?? 200;
			const cursor = query.cursor;
			const items = await listQuarantine(
				organizationId,
				params.runId,
				limit,
				cursor,
				tx,
			);
			return { items, limit, cursor: cursor ?? null };
		},
	});

	/**
	 * Отчёт сверки в CSV — то, что передаётся клинике как доказательство переноса.
	 * Кодировка UTF-8 с BOM.
	 */
	defineTenantQuery(app, {
		method: "GET",
		path: "/api/migration/runs/:runId/reconciliation.csv",
		permission: "settings.read",
		authOptions: MIGRATION_AUTH_OPTIONS,
		paramsSchema: runIdParamsSchema,
		handler: async ({ tx, organizationId, params, reply }) => {
			if (!organizationId) {
				return reply.code(401).send({
					error: "AuthRequired",
					message: "Требуется контекст клиники.",
				});
			}
			const invalidId = failIfInvalidRunId(reply, params.runId);
			if (invalidId) return invalidId;

			const [run] = await tx
				.select({ id: migrationRuns.id })
				.from(migrationRuns)
				.where(
					and(
						eq(migrationRuns.id, params.runId),
						eq(migrationRuns.organizationId, organizationId),
					),
				);
			const [reconciliation] = run
				? await tx
						.select()
						.from(migrationReconciliations)
						.where(
							and(
								eq(migrationReconciliations.runId, run.id),
								eq(migrationReconciliations.organizationId, organizationId),
							),
						)
						.orderBy(desc(migrationReconciliations.generatedAt))
						.limit(1)
				: [undefined];

			if (!run) {
				return reply.code(404).send({
					error: "MigrationRunNotFound",
					message: "Прогон переноса не найден.",
				});
			}

			if (!reconciliation) {
				return reply.code(404).send({
					error: "ReconciliationNotFound",
					message: "Сверка для этого прогона ещё не выполнялась.",
				});
			}

			const csv = reconciliationReportCsv({
				runId: run.id,
				generatedAt: reconciliation.generatedAt.toISOString(),
				balanced: reconciliation.balanced,
				checks: reconciliation.checksJson,
				entityBreakdown: reconciliation.entityBreakdownJson,
				sourceMoneyTotalRub:
					reconciliation.sourceMoneyTotalKopecks != null
						? kopecksToRubles(reconciliation.sourceMoneyTotalKopecks)
						: null,
				loadedMoneyTotalRub:
					reconciliation.loadedMoneyTotalKopecks != null
						? kopecksToRubles(reconciliation.loadedMoneyTotalKopecks)
						: null,
				quarantinedMoneyTotalRub:
					reconciliation.quarantinedMoneyTotalKopecks != null
						? kopecksToRubles(reconciliation.quarantinedMoneyTotalKopecks)
						: null,
			});

			reply.header("Content-Type", "text/csv; charset=utf-8");
			reply.header(
				"Content-Disposition",
				`attachment; filename="reconciliation-${run.id.slice(0, 8)}.csv"`,
			);
			return reply.send(`\uFEFF${csv}`);
		},
	});
}
