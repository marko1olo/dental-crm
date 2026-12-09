import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { defineStreamRoute, defineTenantMutation } from "../../core/routeFactories.js";
import { mapRunPhase, stageRunPhase } from "../../migration/phases.js";
import {
	countStagingByStatus,
	enqueueRun,
	findRun,
} from "../../migration/runStore.js";
import { migrationWorkerStatus } from "../../migration/worker.js";
import {
	executeRequestSchema,
	fail,
	failFromPhaseError,
	failIfInvalidRunId,
	failSchemaRefusal,
	mapRequestSchema,
} from "./types.js";

const MIGRATION_AUTH_OPTIONS = {
	allowClinicTokenWithoutStaff: true,
	allowAdminSecretBypass: true,
} as const;

const runIdParamsSchema = z.object({ runId: z.string() }).strict();

/**
 * Обработчики основных фаз прогона миграции:
 * сопоставление (map), стейджинг (stage), постановка на выполнение (execute).
 */
export function registerMigrationRunCoreRoutes(app: FastifyInstance): void {
	/** Сопоставление колонок: правила плюс языковая модель. Быстрая фаза. */
	defineStreamRoute(app, {
		method: "POST",
		path: "/api/migration/:runId/map",
		permission: "settings.write",
		authOptions: MIGRATION_AUTH_OPTIONS,
		paramsSchema: runIdParamsSchema,
		handler: async ({ organizationId, params, request, reply }) => {
			if (!organizationId) {
				return fail(reply, 401, "AuthRequired", "Требуется контекст клиники.");
			}
			const invalidId = failIfInvalidRunId(reply, params.runId);
			if (invalidId) return invalidId;

			const parsed = mapRequestSchema.safeParse(request.body ?? {});
			if (!parsed.success) {
				return failSchemaRefusal(
					reply,
					parsed.error.issues,
					"Запрос сопоставления не прошёл проверку.",
					"сопоставление колонок",
				);
			}

			try {
				const result = await mapRunPhase({
					runId: params.runId,
					organizationId,
					allowLlm: parsed.data.allowLlm,
					sourceSystem: "legacy",
					...(parsed.data.entityKind === undefined
						? {}
						: { requestedEntityKind: parsed.data.entityKind }),
					...(parsed.data.vendorProfile === undefined
						? {}
						: { requestedVendorProfile: parsed.data.vendorProfile }),
					mappingOverrides: parsed.data.mappingOverrides,
				});

				reply.code(200);
				return {
					runId: params.runId,
					mapping: result.mapping,
					profile: result.analyze.profile,
					projectedReady: result.analyze.projectedReady,
					projectedQuarantine: result.analyze.projectedQuarantine,
					qualityFindings: result.analyze.qualityFindings,
					llm: {
						calls: result.llmCalls,
						rejectedSuggestions: result.llmRejected,
					},
					nextStep: "POST /api/migration/:runId/execute",
				};
			} catch (error) {
				return failFromPhaseError(reply, error, request.log);
			}
		},
	});

	/**
	 * Укладка в стейджинг отдельным вызовом.
	 */
	defineStreamRoute(app, {
		method: "POST",
		path: "/api/migration/:runId/stage",
		permission: "settings.write",
		authOptions: MIGRATION_AUTH_OPTIONS,
		paramsSchema: runIdParamsSchema,
		handler: async ({ organizationId, params, request, reply }) => {
			if (!organizationId) {
				return fail(reply, 401, "AuthRequired", "Требуется контекст клиники.");
			}
			const invalidId = failIfInvalidRunId(reply, params.runId);
			if (invalidId) return invalidId;

			try {
				const result = await stageRunPhase({
					runId: params.runId,
					organizationId,
					allowLlm: false,
					sourceSystem: "legacy",
					mappingOverrides: [],
				});
				const counts = await countStagingByStatus(params.runId, organizationId);
				reply.code(200);
				return {
					runId: params.runId,
					sourceRows: result.sourceRows,
					staging: counts,
					nextStep: "POST /api/migration/:runId/execute",
				};
			} catch (error) {
				return failFromPhaseError(reply, error, request.log);
			}
		},
	});

	/**
	 * Постановка выполнения в очередь.
	 */
	defineTenantMutation(app, {
		method: "POST",
		path: "/api/migration/:runId/execute",
		permission: "settings.write",
		authOptions: MIGRATION_AUTH_OPTIONS,
		idempotency: "optional_header",
		paramsSchema: runIdParamsSchema,
		handler: async ({ tx, organizationId, params, request, reply }) => {
			if (!organizationId) {
				return fail(reply, 401, "AuthRequired", "Требуется контекст клиники.");
			}
			const invalidId = failIfInvalidRunId(reply, params.runId);
			if (invalidId) return invalidId;

			const parsed = executeRequestSchema.safeParse(request.body ?? {});
			if (!parsed.success) {
				return failSchemaRefusal(
					reply,
					parsed.error.issues,
					"Запрос выполнения не прошёл проверку.",
					"выполнение прогона",
				);
			}

			const run = await findRun(params.runId, organizationId, tx);
			if (!run) {
				return fail(
					reply,
					404,
					"RunNotFound",
					"Прогон переноса не найден в этой организации.",
				);
			}
			if (!run.mappingJson) {
				return fail(
					reply,
					409,
					"MappingMissing",
					"Карта соответствия не построена. Сначала вызовите фазу сопоставления.",
					{ nextStep: "POST /api/migration/:runId/map" },
				);
			}
			if (run.status === "loading") {
				return fail(
					reply,
					409,
					"RunAlreadyRunning",
					"Прогон уже выполняется.",
					{
						phase: run.phase,
						workerId: run.workerId,
					},
				);
			}
			if (run.status === "queued") {
				return fail(
					reply,
					409,
					"RunAlreadyQueued",
					"Прогон уже стоит в очереди на выполнение.",
				);
			}

			const queued = await enqueueRun(
				params.runId,
				organizationId,
				parsed.data.dryRun,
				tx,
			);
			if (!queued) {
				return fail(
					reply,
					409,
					"RunNotQueueable",
					`Прогон в состоянии «${run.status}» нельзя поставить в очередь. Завершённый перенос повторно не выполняется — создайте новый.`,
					{ status: run.status },
				);
			}

			const queuedRun = await findRun(params.runId, organizationId, tx);
			reply.code(202);
			return {
				accepted: true,
				runId: params.runId,
				status: queuedRun?.status ?? "queued",
				dryRun: parsed.data.dryRun,
				message: parsed.data.dryRun
					? "Сухой прогон принят: боевые таблицы не изменятся."
					: "Выполнение принято. Загрузка идёт в фоне.",
				poll: `GET /api/migration/${params.runId}`,
				worker: migrationWorkerStatus(),
			};
		},
	});
}
