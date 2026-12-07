/**
 * apps/api/src/routes/settingsV2/configBundleRoutes.ts
 *
 * Config-as-Code & Branch Clone API (S6):
 * - GET  /api/settings/v2/config-bundle/export       (READ ONLY)
 * - POST /api/settings/v2/config-bundle/preview-diff (READ ONLY)
 * - POST /api/settings/v2/config-bundle/apply        (READ WRITE + Idempotency-Key)
 *
 * Доступ строго по праву "system.it_admin" (owner / system_admin / head_doctor).
 */

import {
	clinicConfigBundleV2Schema,
	formatConfigAuditSnapshotMarkdown,
} from "@dental/shared";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import {
	defineTenantMutation,
	defineTenantQuery,
} from "../../core/routeFactories.js";
import {
	applyConfigBundleInTx,
	ConfigBundleNotFoundError,
	ConfigBundleValidationError,
	exportClinicConfigBundle,
	getConfigBundleAuditSnapshotByBatchId,
	listConfigBundleAuditSnapshots,
	previewConfigBundleDiff,
} from "../../services/settings/configBundleService.js";
import { SettingsEngineValidationError } from "../../services/settings/clinicSettingsEngine.js";

const exportQuerySchema = z
	.object({
		clinicId: z.string().uuid().optional(),
	})
	.strict();

const previewDiffBodySchema = z
	.object({
		sourceClinicId: z.string().uuid().optional(),
		sourceBundle: clinicConfigBundleV2Schema.optional(),
		targetClinicId: z.string().uuid().nullable().optional(),
	})
	.strict()
	.refine(
		(val) => Boolean(val.sourceClinicId || val.sourceBundle),
		"Укажите исходный филиал (sourceClinicId) или загруженный пакет (sourceBundle).",
	);

const applyBundleBodySchema = z
	.object({
		targetClinicId: z.string().uuid().nullable().optional(),
		selectedKeys: z.array(z.string().trim().min(1).max(160)).max(300),
		bundle: clinicConfigBundleV2Schema,
		applyRoleMatrix: z.boolean().optional(),
		reason: z.string().trim().max(400).optional(),
	})
	.strict()
	.refine(
		(val) => val.selectedKeys.length > 0 || val.applyRoleMatrix === true,
		"Выберите хотя бы один параметр конфигурации для применения.",
	);

const auditSnapshotsQuerySchema = z
	.object({
		limit: z.coerce.number().int().min(1).max(100).optional(),
		targetClinicId: z.string().uuid().optional(),
	})
	.strict();

const auditSnapshotExportParamsSchema = z
	.object({
		batchId: z.string().uuid(),
	})
	.strict();

const auditSnapshotExportQuerySchema = z
	.object({
		format: z.enum(["json", "markdown"]).default("json"),
	})
	.strict();

export function registerConfigBundleRoutes(app: FastifyInstance): void {
	defineTenantQuery(app, {
		method: "GET",
		path: "/api/settings/v2/config-bundle/export",
		permission: "system.it_admin",
		authOptions: {
			requireStaffToken: true,
			allowAdminSecretBypass: true,
		},
		querySchema: exportQuerySchema,
		validationErrorCode: "ConfigBundleValidationError",
		validationErrorMessage: "Некорректные параметры экспорта конфигурации.",
		handler: async ({ tx, organizationId, query, reply }) => {
			try {
				const bundle = await exportClinicConfigBundle({
					organizationId,
					clinicId: query.clinicId,
					tx,
				});
				return { ok: true, bundle };
			} catch (err) {
				if (err instanceof ConfigBundleNotFoundError) {
					reply.code(404);
					return { error: "BranchNotFound", message: err.message };
				}
				throw err;
			}
		},
	});

	defineTenantQuery(app, {
		method: "POST",
		path: "/api/settings/v2/config-bundle/preview-diff",
		permission: "system.it_admin",
		authOptions: {
			requireStaffToken: true,
			allowAdminSecretBypass: true,
		},
		bodySchema: previewDiffBodySchema,
		validationErrorCode: "ConfigBundleValidationError",
		validationErrorMessage: "Некорректные параметры сравнения конфигурации.",
		handler: async ({ tx, organizationId, body, reply }) => {
			try {
				const diff = await previewConfigBundleDiff({
					organizationId,
					sourceClinicId: body.sourceClinicId,
					sourceBundle: body.sourceBundle,
					targetClinicId: body.targetClinicId,
					tx,
				});
				return { ok: true, ...diff };
			} catch (err) {
				if (err instanceof ConfigBundleNotFoundError) {
					reply.code(404);
					return { error: "BranchNotFound", message: err.message };
				}
				if (err instanceof ConfigBundleValidationError) {
					reply.code(400);
					return { error: "ConfigBundleValidationError", message: err.message };
				}
				throw err;
			}
		},
	});

	defineTenantMutation(app, {
		method: "POST",
		path: "/api/settings/v2/config-bundle/apply",
		permission: "system.it_admin",
		authOptions: {
			requireStaffToken: true,
			allowAdminSecretBypass: true,
		},
		idempotency: "required_header",
		bodySchema: applyBundleBodySchema,
		validationErrorCode: "ConfigBundleValidationError",
		validationErrorMessage: "Некорректные параметры применения конфигурации.",
		handler: async ({ tx, principal, organizationId, body, reply }) => {
			try {
				const result = await applyConfigBundleInTx({
					organizationId,
					targetClinicId: body.targetClinicId,
					selectedKeys: body.selectedKeys,
					bundle: body.bundle,
					applyRoleMatrix: body.applyRoleMatrix,
					reason: body.reason,
					actorUserId: principal.userId,
					actorDisplayName: principal.fullName,
					tx,
				});
				return { ok: true, ...result };
			} catch (err) {
				if (err instanceof ConfigBundleNotFoundError) {
					reply.code(404);
					return { error: "BranchNotFound", message: err.message };
				}
				if (
					err instanceof ConfigBundleValidationError ||
					err instanceof SettingsEngineValidationError
				) {
					reply.code(400);
					return { error: "ConfigBundleValidationError", message: err.message };
				}
				throw err;
			}
		},
	});

	defineTenantQuery(app, {
		method: "GET",
		path: "/api/settings/v2/config-bundle/audit-snapshots",
		permission: { anyOf: ["system.it_admin", "settings.read"] },
		authOptions: {
			requireStaffToken: true,
			allowAdminSecretBypass: true,
		},
		querySchema: auditSnapshotsQuerySchema,
		validationErrorCode: "ConfigBundleValidationError",
		validationErrorMessage: "Некорректные параметры запроса снимков конфигурации.",
		handler: async ({ tx, organizationId, query }) => {
			const snapshots = await listConfigBundleAuditSnapshots({
				organizationId,
				limit: query.limit,
				targetClinicId: query.targetClinicId,
				tx,
			});
			return { ok: true, snapshots };
		},
	});

	defineTenantQuery(app, {
		method: "GET",
		path: "/api/settings/v2/config-bundle/audit-snapshots/:batchId/export",
		permission: { anyOf: ["system.it_admin", "settings.read"] },
		authOptions: {
			requireStaffToken: true,
			allowAdminSecretBypass: true,
		},
		paramsSchema: auditSnapshotExportParamsSchema,
		querySchema: auditSnapshotExportQuerySchema,
		validationErrorCode: "ConfigBundleValidationError",
		validationErrorMessage: "Некорректные параметры экспорта отчёта изменений.",
		handler: async ({ tx, organizationId, params, query, reply }) => {
			const snapshot = await getConfigBundleAuditSnapshotByBatchId({
				organizationId,
				batchId: params.batchId,
				tx,
			});
			if (!snapshot) {
				reply.code(404);
				return {
					error: "SnapshotNotFound",
					message: "Снимок применения конфигурации не найден.",
				};
			}
			const dateStamp = snapshot.appliedAt.slice(0, 10);
			if (query.format === "markdown") {
				return {
					ok: true,
					format: "markdown" as const,
					fileName: `dente-config-diff-${dateStamp}.md`,
					content: formatConfigAuditSnapshotMarkdown(snapshot),
					snapshot,
				};
			}
			return {
				ok: true,
				format: "json" as const,
				fileName: `dente-config-diff-${dateStamp}.json`,
				snapshot,
			};
		},
	});
}
