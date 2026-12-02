/**
 * Fastify routes for Smart Imports and Database Migrations.
 *
 * Decomposed into modular import services with SSE progress streaming and zero-downtime re-exports.
 */
import { randomUUID } from "node:crypto";
import type { FastifyInstance } from "fastify";
import {
  clinicPublicLookupRequestSchema,
  migrationAutopilotRequestSchema,
  migrationLocalSourceDiscoveryRequestSchema,
  migrationLocalSourceProbeRequestSchema,
  migrationLocalSourceWorkupRequestSchema,
  smartImportCommitResponseSchema,
  smartImportRequestSchema,
} from "@dental/shared";
import { defineStreamRoute } from "../core/routeFactories.js";
import { extractIdempotencyKey, isValidUuid } from "../utils/httpIdempotency.js";
import { commitImagingImport } from "./imaging.js";
import { commitPatientImport } from "./imports.js";

import { discoverLocalMigrationSources } from "../services/imports/smartImportsDiscovery.js";
import { buildMigrationLocalSourceWorkup } from "../services/imports/smartImportsWorkup.js";
import { buildMigrationLocalSourceProbe } from "../services/imports/smartImportsProbe.js";
import { buildMigrationAutopilot } from "../services/imports/smartImportsAutopilot.js";
import { buildClinicPublicLookup } from "../services/imports/smartImportsClinicLookup.js";
import { buildSmartImportPreview } from "../services/imports/smartImportsPipeline.js";
import {
  buildSmartImportReportCsv,
  buildSmartImportSafeHandoffReportCsv,
  buildMigrationAutopilotReportCsv,
  safeSmartImportReportFilename,
  parseSmartImportPayload
} from "../services/imports/smartImportsReports.js";
import { importProgressManager } from "../services/imports/smartImportsProgressStream.js";

function resolveImportTaskId(headers: Record<string, unknown>, prefix: string): string {
	const raw = headers["x-import-task-id"];
	const val = Array.isArray(raw) ? raw[0] : raw;
	if (typeof val === "string" && val.trim().length > 0 && val.trim().length <= 128) {
		return val.trim();
	}
	return `${prefix}:${randomUUID()}`;
}

const SMART_IMPORTS_READ_PERMISSIONS = {
	anyOf: ["patients.read", "settings.read", "patients.write", "settings.write"],
} as const;

const SMART_IMPORTS_WRITE_PERMISSIONS = {
	anyOf: ["patients.write", "settings.write"],
} as const;

const SMART_IMPORTS_AUTH_OPTIONS = {
	allowClinicTokenWithoutStaff: true,
	allowAdminSecretBypass: true,
} as const;

export async function registerSmartImportRoutes(app: FastifyInstance) {
	defineStreamRoute(app, {
		method: "GET",
		path: "/api/imports/smart/progress/stream",
		permission: { anyOf: ["patients.read", "settings.read"] },
		authOptions: SMART_IMPORTS_AUTH_OPTIONS,
		handler: async ({ organizationId: orgId, request, reply }) => {
			importProgressManager.handleSseStream(request, reply, orgId);
		},
	});

	defineStreamRoute(app, {
		method: "POST",
		path: "/api/imports/smart/preview",
		permission: SMART_IMPORTS_READ_PERMISSIONS,
		authOptions: SMART_IMPORTS_AUTH_OPTIONS,
		handler: async ({ organizationId: orgId, request, reply }) => {
			let taskId: string | null = null;
			try {
				const parsed = parseSmartImportPayload(
					smartImportRequestSchema,
					request.body,
					"Умный импорт не проверен: передайте непустой текст, таблицу или описание источника до 120000 символов.",
				);
				if (!parsed.ok) return reply.code(400).send(parsed.response);
				const input = parsed.data;
				taskId = resolveImportTaskId(request.headers, "preview");
				importProgressManager.updateProgress({
					taskId,
					organizationId: orgId,
					phase: "parsing",
					percent: 25,
					processed: 0,
					total: 1,
					message: `Разбор источника «${input.sourceName}»…`,
				});
				const preview = await buildSmartImportPreview(orgId, input);
				const totalRows = preview.patientPreview.totalRows + preview.imagingPreview.totalRows;
				importProgressManager.updateProgress({
					taskId,
					organizationId: orgId,
					phase: "done",
					percent: 100,
					processed: totalRows,
					total: totalRows,
					message: `Предпросмотр «${input.sourceName}» готов (${totalRows} строк).`,
				});
				return preview;
			} catch (error) {
				if (taskId) {
					importProgressManager.updateProgress({
						taskId,
						organizationId: orgId,
						phase: "error",
						percent: 100,
						processed: 0,
						total: 1,
						message: "Ошибка предпросмотра импорта",
						error: error instanceof Error ? error.message : "Internal Server Error",
					});
				}
				request.log.error(error);
				return reply.code(500).send({ error: "Internal Server Error" });
			}
		},
	});

	defineStreamRoute(app, {
		method: "POST",
		path: "/api/imports/smart/local-source-discovery",
		permission: SMART_IMPORTS_READ_PERMISSIONS,
		authOptions: SMART_IMPORTS_AUTH_OPTIONS,
		handler: async ({ organizationId: orgId, request, reply }) => {
			let taskId: string | null = null;
			try {
				const parsed = parseSmartImportPayload(
					migrationLocalSourceDiscoveryRequestSchema,
					request.body ?? {},
					"Поиск старых источников не запущен: проверьте корни поиска и лимиты обхода.",
				);
				if (!parsed.ok) return reply.code(400).send(parsed.response);
				const input = parsed.data;
				taskId = resolveImportTaskId(request.headers, "discovery");
				importProgressManager.updateProgress({
					taskId,
					organizationId: orgId,
					phase: "discovery",
					percent: 15,
					processed: 0,
					total: 1,
					message: "Поиск локальных баз и архивов МИС…",
				});
				const discovery = await discoverLocalMigrationSources(input, orgId);
				importProgressManager.updateProgress({
					taskId,
					organizationId: orgId,
					phase: "done",
					percent: 100,
					processed: discovery.candidates.length,
					total: Math.max(1, discovery.candidates.length),
					message: `Найдено источников: ${discovery.candidates.length}.`,
				});
				return discovery;
			} catch (error) {
				if (taskId) {
					importProgressManager.updateProgress({
						taskId,
						organizationId: orgId,
						phase: "error",
						percent: 100,
						processed: 0,
						total: 1,
						message: "Ошибка поиска локальных источников",
						error: error instanceof Error ? error.message : "Internal Server Error",
					});
				}
				request.log.error(error);
				return reply.code(500).send({ error: "Internal Server Error" });
			}
		},
	});

	defineStreamRoute(app, {
		method: "POST",
		path: "/api/imports/smart/local-source-workup",
		permission: SMART_IMPORTS_READ_PERMISSIONS,
		authOptions: SMART_IMPORTS_AUTH_OPTIONS,
		handler: async ({ organizationId: orgId, request, reply }) => {
			try {
				const parsed = parseSmartImportPayload(
					migrationLocalSourceWorkupRequestSchema,
					request.body,
					"План источника не построен: выберите источник из последнего поиска или безопасный код browser-local.",
				);
				if (!parsed.ok) return reply.code(400).send(parsed.response);
				return await buildMigrationLocalSourceWorkup(parsed.data, orgId);
			} catch (error) {
				request.log.error(error);
				return reply.code(500).send({ error: "Internal Server Error" });
			}
		},
	});

	defineStreamRoute(app, {
		method: "POST",
		path: "/api/imports/smart/local-source-probe",
		permission: SMART_IMPORTS_READ_PERMISSIONS,
		authOptions: SMART_IMPORTS_AUTH_OPTIONS,
		handler: async ({ organizationId: orgId, request, reply }) => {
			try {
				const parsed = parseSmartImportPayload(
					migrationLocalSourceProbeRequestSchema,
					request.body,
					"Проверка источника не выполнена: выберите источник из последнего поиска или безопасный код browser-local.",
				);
				if (!parsed.ok) return reply.code(400).send(parsed.response);
				return await buildMigrationLocalSourceProbe(parsed.data, orgId);
			} catch (error) {
				request.log.error(error);
				return reply.code(500).send({ error: "Internal Server Error" });
			}
		},
	});

	defineStreamRoute(app, {
		method: "POST",
		path: "/api/imports/smart/migration-autopilot",
		permission: SMART_IMPORTS_READ_PERMISSIONS,
		authOptions: SMART_IMPORTS_AUTH_OPTIONS,
		handler: async ({ organizationId: orgId, request, reply }) => {
			let taskId: string | null = null;
			try {
				const parsed = parseSmartImportPayload(
					migrationAutopilotRequestSchema,
					request.body ?? {},
					"Автоплан миграции не построен: проверьте входные данные источников, клиники и лимиты поиска.",
				);
				if (!parsed.ok) return reply.code(400).send(parsed.response);
				const input = parsed.data;
				taskId = resolveImportTaskId(request.headers, "autopilot");
				importProgressManager.updateProgress({
					taskId,
					organizationId: orgId,
					phase: "validation",
					percent: 30,
					processed: 0,
					total: 1,
					message: "Сборка автопилотного плана переноса…",
				});
				const plan = await buildMigrationAutopilot(orgId, input);
				importProgressManager.updateProgress({
					taskId,
					organizationId: orgId,
					phase: "done",
					percent: 100,
					processed: 1,
					total: 1,
					message: "Автопилотный план переноса сформирован.",
				});
				return plan;
			} catch (error) {
				if (taskId) {
					importProgressManager.updateProgress({
						taskId,
						organizationId: orgId,
						phase: "error",
						percent: 100,
						processed: 0,
						total: 1,
						message: "Ошибка сборки автопилота переноса",
						error: error instanceof Error ? error.message : "Internal Server Error",
					});
				}
				request.log.error(error);
				return reply.code(500).send({ error: "Internal Server Error" });
			}
		},
	});

	defineStreamRoute(app, {
		method: "POST",
		path: "/api/imports/smart/migration-autopilot/report.csv",
		permission: SMART_IMPORTS_READ_PERMISSIONS,
		authOptions: SMART_IMPORTS_AUTH_OPTIONS,
		handler: async ({ organizationId: orgId, request, reply }) => {
			try {
				const parsed = parseSmartImportPayload(
					migrationAutopilotRequestSchema,
					request.body ?? {},
					"Отчет миграции не создан: проверьте входные данные источников, клиники и лимиты поиска.",
				);
				if (!parsed.ok) return reply.code(400).send(parsed.response);
				const plan = await buildMigrationAutopilot(orgId, parsed.data);
				const csv = buildMigrationAutopilotReportCsv(plan);
				return reply
					.type("text/csv; charset=utf-8")
					.header(
						"Content-Disposition",
						'attachment; filename="migration_autopilot_handoff.csv"',
					)
					.send(`\uFEFF${csv}`);
			} catch (error) {
				request.log.error(error);
				return reply.code(500).send({ error: "Internal Server Error" });
			}
		},
	});

	defineStreamRoute(app, {
		method: "POST",
		path: "/api/imports/smart/clinic-public-lookup",
		permission: SMART_IMPORTS_READ_PERMISSIONS,
		authOptions: SMART_IMPORTS_AUTH_OPTIONS,
		handler: async ({ request, reply }) => {
			try {
				const parsed = parseSmartImportPayload(
					clinicPublicLookupRequestSchema,
					request.body,
					"Поиск реквизитов не выполнен: передайте ИНН, ОГРН, КПП, название, адрес или лицензию клиники.",
				);
				if (!parsed.ok) return reply.code(400).send(parsed.response);
				return await buildClinicPublicLookup(parsed.data);
			} catch (error) {
				request.log.error(error);
				return reply.code(500).send({ error: "Internal Server Error" });
			}
		},
	});

	defineStreamRoute(app, {
		method: "POST",
		path: "/api/imports/smart/report.csv",
		permission: SMART_IMPORTS_READ_PERMISSIONS,
		authOptions: SMART_IMPORTS_AUTH_OPTIONS,
		handler: async ({ organizationId: orgId, request, reply }) => {
			try {
				const parsed = parseSmartImportPayload(
					smartImportRequestSchema,
					request.body,
					"Отчет умного импорта не создан: передайте непустой текст, таблицу или описание источника.",
				);
				if (!parsed.ok) return reply.code(400).send(parsed.response);
				const input = parsed.data;
				const preview = await buildSmartImportPreview(orgId, input);
				const csv = buildSmartImportReportCsv(preview);
				return reply
					.type("text/csv; charset=utf-8")
					.header(
						"Content-Disposition",
						`attachment; filename="${safeSmartImportReportFilename(input.sourceName)}"`,
					)
					.send(`\uFEFF${csv}`);
			} catch (error) {
				request.log.error(error);
				return reply.code(500).send({ error: "Internal Server Error" });
			}
		},
	});

	defineStreamRoute(app, {
		method: "POST",
		path: "/api/imports/smart/report.safe.csv",
		permission: SMART_IMPORTS_READ_PERMISSIONS,
		authOptions: SMART_IMPORTS_AUTH_OPTIONS,
		handler: async ({ organizationId: orgId, request, reply }) => {
			try {
				const parsed = parseSmartImportPayload(
					smartImportRequestSchema,
					request.body,
					"Безопасный отчет умного импорта не создан: передайте непустой текст, таблицу или описание источника.",
				);
				if (!parsed.ok) return reply.code(400).send(parsed.response);
				const preview = await buildSmartImportPreview(orgId, parsed.data);
				const csv = buildSmartImportSafeHandoffReportCsv(preview);
				return reply
					.type("text/csv; charset=utf-8")
					.header(
						"Content-Disposition",
						'attachment; filename="smart_import_safe_handoff.csv"',
					)
					.send(`\uFEFF${csv}`);
			} catch (error) {
				request.log.error(error);
				return reply.code(500).send({ error: "Internal Server Error" });
			}
		},
	});

	defineStreamRoute(app, {
		method: "POST",
		path: "/api/imports/smart/commit",
		permission: SMART_IMPORTS_WRITE_PERMISSIONS,
		authOptions: SMART_IMPORTS_AUTH_OPTIONS,
		schema: {
			headers: {
				type: "object",
				description: "Умный импорт: проверка organizationId и заголовок Idempotency-Key",
			},
		},
		handler: async ({ organizationId: orgId, runWriteTx, request, reply }) => {
			try {
				const idempotencyKey = extractIdempotencyKey(request);
				if (idempotencyKey && !isValidUuid(idempotencyKey)) {
					return reply.code(400).send({
						error: "ValidationError",
						message: "Заголовок Idempotency-Key должен содержать валидный UUID/UUIDv7.",
					});
				}
				if (idempotencyKey) {
					reply.header("Idempotency-Key", idempotencyKey);
				}

				const parsed = parseSmartImportPayload(
					smartImportRequestSchema,
					request.body,
					"Умный импорт не записан: повторно передайте ту же непустую выгрузку перед записью.",
				);
				if (!parsed.ok) return reply.code(400).send(parsed.response);
				const input = parsed.data;
				const preview = await buildSmartImportPreview(orgId, input);
				const totalRows = Math.max(
					1,
					preview.patientPreview.totalRows + preview.imagingPreview.totalRows,
				);
				const commitTaskId = resolveImportTaskId(request.headers, "commit");
				importProgressManager.updateProgress({
					taskId: commitTaskId,
					organizationId: orgId,
					phase: "committing",
					percent: 50,
					processed: 0,
					total: totalRows,
					message: `Сохранение пациентов и снимков «${input.sourceName}» в PostgreSQL…`,
				});

				const { patientCommit, imagingCommit } = await runWriteTx(async () => {
					const pCommit =
						preview.patientPreview.totalRows > 0
							? await commitPatientImport(orgId, {
									sourceName: `${input.sourceName}:patients`,
									sourceKind: "mis_export",
									rawText: preview.patientRawText,
								})
							: null;
					const iCommit =
						preview.imagingPreview.totalRows > 0
							? await commitImagingImport(orgId, {
									sourceName: `${input.sourceName}:imaging`,
									sourceKind: "folder_watch",
									rawText: preview.imagingRawText,
								})
							: null;

					return { patientCommit: pCommit, imagingCommit: iCommit };
				});

				const committedCount =
					(patientCommit?.importedCount ?? 0) + (imagingCommit?.importedCount ?? 0);
				importProgressManager.updateProgress({
					taskId: commitTaskId,
					organizationId: orgId,
					phase: "done",
					percent: 100,
					processed: committedCount,
					total: totalRows,
					message: `Импорт завершён: перенесено записей ${committedCount}.`,
				});

				return smartImportCommitResponseSchema.parse({
					preview,
					patientCommit,
					imagingCommit,
				});
			} catch (error) {
				request.log.error(error);
				return reply.code(500).send({ error: "Internal Server Error" });
			}
		},
	});
}


export { buildSmartImportPreview };
