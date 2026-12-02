import {
	dicomWorkstationReadinessRequestSchema,
	dicomViewerWorkbenchManifestRequestSchema,
	dicomLocalFolderDiscoveryRequestSchema,
	localImagingOrganizerRequestSchema,
	dicomFolderSeriesPreviewRequestSchema,
} from "@dental/shared";
import {
	buildDicomWorkstationReadiness,
	buildDicomViewerWorkbenchManifest,
} from "./workstationReadiness.js";
import { discoverLocalDicomFolders } from "./localFolderDiscovery.js";
import {
	organizeLocalImagingSources,
	buildDicomFolderSeriesPreview,
} from "./localImagingOrganizer.js";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import {
	dicomSeriesPreviewRequestSchema,
	dicomSeriesPreviewResponseSchema,
	dicomViewerToolStateBundleRequestSchema,
	dicomViewerToolStateBundleResponseSchema,
	dicomRenderCachePlanRequestSchema,
	dicomRenderCachePlanResponseSchema,
	saveDicomWorkbenchBundleRequestSchema,
	dicomWorkbenchBundleResponseSchema,
	dicomWorkbenchBundleListResponseSchema,
	dicomFirstFramePreviewRequestSchema,
	dicomFirstFramePreviewResponseSchema,
	dicomFolderWorkupPlanRequestSchema,
	dicomFolderWorkupPlanResponseSchema,
} from "@dental/shared";
import {
	parseImagingPayload,
	runAbortableImagingScan,
} from "./imagingHelpers.js";
import { defineStreamRoute, defineTenantMutation, defineTenantQuery } from "../../core/routeFactories.js";
import { extractIdempotencyKey, isValidUuid } from "../../utils/httpIdempotency.js";
import { parseDicomSeriesManifest } from "./dicomSeries.js";
import { buildDicomViewerToolStateBundle } from "./viewerToolState.js";
import { buildDicomRenderCachePlan } from "./renderCachePlan.js";
import { buildDicomFirstFramePreview } from "./dicomPreview.js";
import { buildDicomFolderWorkupPlan } from "./localImagingOrganizer.js";
import {
	saveDicomWorkbenchBundle,
	listDicomWorkbenchBundles,
} from "../../db/imagingQuery.js";

const CBCT_AUTH_OPTIONS = {
	allowClinicTokenWithoutStaff: true,
	allowAdminSecretBypass: true,
} as const;

const CBCT_READ_PERMISSION = {
	anyOf: ["workstation.read" as const, "clinical.read" as const],
};

const CBCT_WRITE_PERMISSION = {
	anyOf: ["workstation.write" as const, "clinical.write" as const],
};

const workbenchBundlesQuerySchema = z
	.object({
		limit: z.union([z.string(), z.number()]).optional(),
	})
	.strict();

export async function registerCbctRoutes(app: FastifyInstance) {
	defineStreamRoute(app, {
		method: "POST",
		path: "/api/imaging/dicom/series-preview",
		permission: CBCT_READ_PERMISSION,
		authOptions: CBCT_AUTH_OPTIONS,
		handler: async ({ organizationId, request, reply }) => {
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

			const parsed = parseImagingPayload(
				dicomSeriesPreviewRequestSchema,
				request.body,
				"Предпросмотр DICOM-серии не построен: передайте непустой список метаданных серии.",
			);
			if (!parsed.ok) return reply.code(400).send(parsed.response);
			return parseDicomSeriesManifest(organizationId, parsed.data);
		},
	});

	defineStreamRoute(app, {
		method: "POST",
		path: "/api/imaging/dicom/viewer-tool-state",
		permission: CBCT_READ_PERMISSION,
		authOptions: CBCT_AUTH_OPTIONS,
		handler: async ({ request, reply }) => {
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

			const parsed = parseImagingPayload(
				dicomViewerToolStateBundleRequestSchema,
				request.body,
				"Пакет инструментов просмотра не построен: передайте выбранную серию, состояние и разметку.",
			);
			if (!parsed.ok) return reply.code(400).send(parsed.response);
			return buildDicomViewerToolStateBundle(parsed.data);
		},
	});

	defineStreamRoute(app, {
		method: "POST",
		path: "/api/imaging/dicom/render-cache-plan",
		permission: CBCT_READ_PERMISSION,
		authOptions: CBCT_AUTH_OPTIONS,
		handler: async ({ request, reply }) => {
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

			const parsed = parseImagingPayload(
				dicomRenderCachePlanRequestSchema,
				request.body,
				"План кэша просмотра не построен: передайте серию и план мощности устройства.",
			);
			if (!parsed.ok) return reply.code(400).send(parsed.response);
			return buildDicomRenderCachePlan(parsed.data);
		},
	});

	defineStreamRoute(app, {
		method: "POST",
		path: "/api/imaging/dicom/workstation-readiness",
		permission: CBCT_READ_PERMISSION,
		authOptions: CBCT_AUTH_OPTIONS,
		handler: async ({ request, reply }) => {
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

			const parsed = parseImagingPayload(
				dicomWorkstationReadinessRequestSchema,
				request.body,
				"Проверка готовности рабочего места не выполнена: передайте серию и сведения об устройстве.",
			);
			if (!parsed.ok) return reply.code(400).send(parsed.response);
			return buildDicomWorkstationReadiness(parsed.data);
		},
	});

	defineStreamRoute(app, {
		method: "POST",
		path: "/api/imaging/dicom/viewer-workbench-manifest",
		permission: CBCT_READ_PERMISSION,
		authOptions: CBCT_AUTH_OPTIONS,
		handler: async ({ request, reply }) => {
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

			const parsed = parseImagingPayload(
				dicomViewerWorkbenchManifestRequestSchema,
				request.body,
				"Рабочий пакет просмотра не построен: передайте серию, устройство и состояние просмотра.",
			);
			if (!parsed.ok) return reply.code(400).send(parsed.response);
			return buildDicomViewerWorkbenchManifest(parsed.data);
		},
	});

	defineTenantMutation(app, {
		method: "POST",
		path: "/api/imaging/dicom/workbench-bundles",
		permission: CBCT_WRITE_PERMISSION,
		authOptions: CBCT_AUTH_OPTIONS,
		idempotency: "optional_header",
		handler: async ({ tx, organizationId, request, reply }) => {
			const parsed = parseImagingPayload(
				saveDicomWorkbenchBundleRequestSchema,
				request.body,
				"Набор просмотра не сохранен: передайте сформированный рабочий пакет просмотра.",
			);
			if (!parsed.ok) {
				reply.code(400);
				return parsed.response;
			}
			const bundle = await saveDicomWorkbenchBundle(organizationId, parsed.data, tx);
			reply.code(201);
			return dicomWorkbenchBundleResponseSchema.parse({
				bundle,
				warnings: bundle.warnings,
			});
		},
	});

	defineTenantQuery(app, {
		method: "GET",
		path: "/api/imaging/dicom/workbench-bundles",
		permission: CBCT_READ_PERMISSION,
		authOptions: CBCT_AUTH_OPTIONS,
		querySchema: workbenchBundlesQuerySchema,
		handler: async ({ tx, organizationId, query }) => {
			const requestedLimit = Number(query.limit ?? 8);
			const bundles = await listDicomWorkbenchBundles(
				organizationId,
				Number.isFinite(requestedLimit) ? requestedLimit : 8,
				tx,
			);
			return dicomWorkbenchBundleListResponseSchema.parse({
				bundles,
				total: bundles.length,
				generatedAt: new Date().toISOString(),
				warnings: [],
				nextAction: bundles.length
					? "Восстановите последний набор КЛКТ/КТ-срезов, затем перед диагностикой заново подключите локальные снимки или архив снимков."
					: "Создайте набор КЛКТ/КТ-срезов из папки снимков или серии архива снимков.",
			});
		},
	});

	defineStreamRoute(app, {
		method: "POST",
		path: "/api/imaging/dicom/local-folder-discovery",
		permission: CBCT_READ_PERMISSION,
		authOptions: CBCT_AUTH_OPTIONS,
		handler: async ({ organizationId, request, reply }) => {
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

			const parsed = parseImagingPayload(
				dicomLocalFolderDiscoveryRequestSchema,
				request.body,
				"Поиск папок снимков не запущен: проверьте корни поиска и лимиты обхода.",
			);
			if (!parsed.ok) return reply.code(400).send(parsed.response);
			return runAbortableImagingScan(request, reply, (options) =>
				discoverLocalDicomFolders(parsed.data, options, organizationId),
			);
		},
	});

	defineStreamRoute(app, {
		method: "POST",
		path: "/api/imaging/local-organizer/scan-preview",
		permission: CBCT_READ_PERMISSION,
		authOptions: CBCT_AUTH_OPTIONS,
		handler: async ({ organizationId, request, reply }) => {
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

			const parsed = parseImagingPayload(
				localImagingOrganizerRequestSchema,
				request.body,
				"Разбор локальных снимков не запущен: проверьте корни поиска и лимиты обхода.",
			);
			if (!parsed.ok) return reply.code(400).send(parsed.response);
			return runAbortableImagingScan(request, reply, (options) =>
				organizeLocalImagingSources(parsed.data, options, organizationId),
			);
		},
	});

	defineStreamRoute(app, {
		method: "POST",
		path: "/api/imaging/dicom/folder-series-preview",
		permission: CBCT_READ_PERMISSION,
		authOptions: CBCT_AUTH_OPTIONS,
		handler: async ({ organizationId, request, reply }) => {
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

			const parsed = parseImagingPayload(
				dicomFolderSeriesPreviewRequestSchema,
				request.body,
				"Предпросмотр папки DICOM не построен: выберите папку снимков и безопасные лимиты чтения.",
			);
			if (!parsed.ok) return reply.code(400).send(parsed.response);
			return runAbortableImagingScan(request, reply, (options) =>
				buildDicomFolderSeriesPreview(parsed.data, options, organizationId),
			);
		},
	});

	defineStreamRoute(app, {
		method: "POST",
		path: "/api/imaging/dicom/first-frame-preview",
		permission: CBCT_READ_PERMISSION,
		authOptions: CBCT_AUTH_OPTIONS,
		handler: async ({ organizationId, request, reply }) => {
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

			const parsed = parseImagingPayload(
				dicomFirstFramePreviewRequestSchema,
				request.body,
				"Первый кадр DICOM не построен: выберите папку снимков и безопасные лимиты чтения.",
			);
			if (!parsed.ok) return reply.code(400).send(parsed.response);
			return runAbortableImagingScan(request, reply, (options) =>
				buildDicomFirstFramePreview(parsed.data, options, organizationId),
			);
		},
	});

	defineStreamRoute(app, {
		method: "POST",
		path: "/api/imaging/dicom/folder-workup-plan",
		permission: CBCT_READ_PERMISSION,
		authOptions: CBCT_AUTH_OPTIONS,
		handler: async ({ organizationId, request, reply }) => {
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

			const parsed = parseImagingPayload(
				dicomFolderWorkupPlanRequestSchema,
				request.body,
				"План работы с папкой DICOM не построен: выберите папку снимков и передайте сведения об устройстве.",
			);
			if (!parsed.ok) return reply.code(400).send(parsed.response);
			return runAbortableImagingScan(request, reply, (options) =>
				buildDicomFolderWorkupPlan(parsed.data, options, organizationId),
			);
		},
	});
}
