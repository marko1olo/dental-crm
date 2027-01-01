/**
 * apps/api/src/routes/migrationRoutes/migrationBundleInteractiveRoutes.ts
 *
 * Interactive Omni-Migrator 2.0 bundle routes:
 * - POST /api/migration/bundles/:bundleId/probe
 * - POST /api/migration/bundles/:bundleId/clarify
 * - PUT  /api/migration/bundles/:bundleId/spec
 * - GET  /api/migration/bundles/:bundleId/events (SSE)
 * - GET  /api/migration/bundles/:bundleId/reconciliation (+ .html)
 * - GET  /api/migration/bundles/:bundleId/quarantine
 * - POST /api/migration/bundles/:bundleId/quarantine/resolve
 */

import {
	bundleClarifyBodySchema,
	bundleProbeBodySchema,
	bundleQuarantineListQuerySchema,
	bundleQuarantineResolveBodySchema,
	bundleSpecUpdateBodySchema,
	migrationBundleIdParamsSchema,
} from "@dental/shared";
import type { FastifyInstance, FastifyReply } from "fastify";
import { z } from "zod";
import {
	defineStreamRoute,
	defineTenantMutation,
	defineTenantQuery,
} from "../../core/routeFactories.js";
import {
	MigrationBundleNotFoundError,
	getMigrationBundleDetail,
} from "../../migration/bundleEngine.js";
import {
	MigrationBundleValidationError,
	clarifyMigrationBundle,
	listBundleQuarantine,
	probeMigrationBundle,
	resolveBundleQuarantine,
	updateBundleExpertSpec,
} from "../../migration/bundleInteractiveService.js";
import {
	getLatestBundleProgress,
	subscribeBundleProgress,
} from "../../migration/bundleProgressBus.js";
import {
	buildBundleReconciliationHtml,
	reconcileBundle,
} from "../../migration/reconcile.js";
import { VENDOR_PROFILES } from "../../migration/vendorProfiles/profiles/allProfiles.js";
import { createResponseCloseAbortScope } from "../../lib/outboundCircuitBreaker.js";
import { safeLogError } from "../../observability/logger.js";

function handleBundleInteractiveError(
	err: unknown,
	reply: FastifyReply,
	validationErrorCode: string,
	logLabel: string,
	bundleId?: string | undefined,
): boolean {
	if (err instanceof MigrationBundleNotFoundError) {
		reply.request.log.warn(
			{ err: safeLogError(err), ...(bundleId ? { bundleId } : {}) },
			logLabel,
		);
		reply.code(404).send({
			error: "MigrationBundleNotFound",
			message: err.message,
		});
		return true;
	}
	if (err instanceof MigrationBundleValidationError) {
		reply.request.log.warn(
			{ err: safeLogError(err), ...(bundleId ? { bundleId } : {}) },
			logLabel,
		);
		reply.code(400).send({
			error: validationErrorCode,
			message: err.message,
		});
		return true;
	}
	return false;
}

const MIGRATION_READ_AUTH_OPTIONS = {
	requireStaffToken: true,
	allowClinicTokenWithoutStaff: false,
} as const;

const MIGRATION_WRITE_AUTH_OPTIONS = {
	requireStaffToken: true,
	allowClinicTokenWithoutStaff: false,
} as const;

const bundleEventsQuerySchema = z
	.object({
		once: z.coerce.boolean().optional(),
	})
	.strict();

function formatBundleSseFrame(event: string, payload: unknown): string {
	return `event: ${event}\ndata: ${JSON.stringify(payload)}\n\n`;
}

function isTerminalBundleStatus(status: string): boolean {
	return (
		status === "completed" ||
		status === "completed_with_quarantine" ||
		status === "ready_for_commit" ||
		status === "failed" ||
		status === "rolled_back"
	);
}

export async function registerMigrationBundleInteractiveRoutes(
	app: FastifyInstance,
): Promise<void> {
	const activeSseCleanups = new Set<() => void>();
	app.addHook("onClose", async () => {
		for (const cleanupFn of [...activeSseCleanups]) {
			cleanupFn();
		}
		activeSseCleanups.clear();
	});
	defineStreamRoute(app, {
		method: "POST",
		path: "/api/migration/bundles/:bundleId/probe",
		permission: "settings.write",
		authOptions: MIGRATION_WRITE_AUTH_OPTIONS,
		paramsSchema: migrationBundleIdParamsSchema,
		bodySchema: bundleProbeBodySchema,
		handler: async ({ organizationId, params, body, request, reply }) => {
			if (!organizationId) {
				return reply.code(401).send({
					error: "AuthRequired",
					message: "Требуется контекст клиники.",
				});
			}
			try {
				const result = await probeMigrationBundle({
					bundleId: params.bundleId,
					organizationId,
					allowLlm: body.allowLlm,
					preferredVendorCode: body.preferredVendorCode,
				});
				return reply.code(200).send(result);
			} catch (error) {
				if (
					handleBundleInteractiveError(
						error,
						reply,
						"BundleProbeError",
						"[migrationBundleInteractiveRoutes] Bundle probe failed",
						params.bundleId,
					)
				) {
					return reply;
				}
				throw error;
			}
		},
	});

	defineTenantMutation(app, {
		method: "POST",
		path: "/api/migration/bundles/:bundleId/clarify",
		permission: "settings.write",
		authOptions: MIGRATION_WRITE_AUTH_OPTIONS,
		paramsSchema: migrationBundleIdParamsSchema,
		bodySchema: bundleClarifyBodySchema,
		onHandlerError: (err, reply) =>
			handleBundleInteractiveError(
				err,
				reply,
				"BundleClarifyError",
				"[migrationBundleInteractiveRoutes] Bundle clarify failed",
			),
		handler: async ({ tx, organizationId, params, body, reply }) => {
			if (!organizationId) {
				return reply.code(401).send({
					error: "AuthRequired",
					message: "Требуется контекст клиники.",
				});
			}
			const result = await clarifyMigrationBundle({
				bundleId: params.bundleId,
				organizationId,
				answer: body.answer,
				tx,
			});
			return reply.code(200).send(result);
		},
	});

	defineTenantMutation(app, {
		method: "PUT",
		path: "/api/migration/bundles/:bundleId/spec",
		permission: "settings.write",
		authOptions: MIGRATION_WRITE_AUTH_OPTIONS,
		paramsSchema: migrationBundleIdParamsSchema,
		bodySchema: bundleSpecUpdateBodySchema,
		onHandlerError: (err, reply) =>
			handleBundleInteractiveError(
				err,
				reply,
				"BundleSpecError",
				"[migrationBundleInteractiveRoutes] Bundle spec update failed",
			),
		handler: async ({ tx, organizationId, params, body, reply }) => {
			if (!organizationId) {
				return reply.code(401).send({
					error: "AuthRequired",
					message: "Требуется контекст клиники.",
				});
			}
			const result = await updateBundleExpertSpec({
				bundleId: params.bundleId,
				organizationId,
				body,
				tx,
			});
			return reply.code(200).send(result);
		},
	});

	defineStreamRoute(app, {
		method: "GET",
		path: "/api/migration/bundles/:bundleId/events",
		permission: "settings.read",
		authOptions: MIGRATION_READ_AUTH_OPTIONS,
		paramsSchema: migrationBundleIdParamsSchema,
		querySchema: bundleEventsQuerySchema,
		handler: async ({ organizationId, params, query, request, reply }) => {
			if (!organizationId) {
				return reply.code(401).send({
					error: "AuthRequired",
					message: "Требуется контекст клиники.",
				});
			}
			const detail = await getMigrationBundleDetail(
				params.bundleId,
				organizationId,
			);
			if (!detail) {
				return reply.code(404).send({
					error: "MigrationBundleNotFound",
					message: "Пакет миграции не найден.",
				});
			}

			reply.hijack();
			const existingHeaders: Record<string, string | string[] | number> = {};
			for (const [k, v] of Object.entries(reply.getHeaders())) {
				if (v !== undefined) existingHeaders[k] = v;
			}
			reply.raw.writeHead(200, {
				...existingHeaders,
				"Content-Type": "text/event-stream; charset=utf-8",
				"Cache-Control": "no-cache, no-transform",
				Connection: "keep-alive",
				"X-Accel-Buffering": "no",
			});

			const latest = getLatestBundleProgress(params.bundleId);
			const totalTables = detail.sources.filter(
				(s) => s.sourceKind === "table",
			).length;
			const completedTables = detail.sources.filter(
				(s) =>
					s.runStatus === "completed" ||
					s.runStatus === "completed_with_quarantine" ||
					s.runStatus === "validated",
			).length;
			const snapshotEvent = latest ?? {
				bundleId: detail.bundle.id,
				type: "snapshot" as const,
				status: detail.bundle.status,
				phaseTitle:
					detail.bundle.status === "running"
						? "Выполняется перенос данных"
						: detail.bundle.status === "completed"
							? "Перенос завершён, сверка сошлась"
							: "Готов к переносу",
				completedTables,
				totalTables,
				processedRows: 0,
				totalRows: detail.sources.reduce(
					(sum, s) => sum + Math.max(0, s.estimatedRows),
					0,
				),
				currentSourceKey: null,
				percent:
					detail.bundle.status === "completed" ||
					detail.bundle.status === "completed_with_quarantine"
						? 100
						: totalTables > 0
							? Math.round((completedTables / totalTables) * 100)
							: 0,
				balanced: null,
				errorMessage: null,
				emittedAtIso: new Date().toISOString(),
			};

			if (!reply.raw.writableEnded) {
				reply.raw.write(formatBundleSseFrame("snapshot", snapshotEvent));
			}

			if (query.once || isTerminalBundleStatus(snapshotEvent.status)) {
				if (!reply.raw.writableEnded) {
					reply.raw.end();
				}
				return reply;
			}

			let closed = false;
			let unsubscribe: (() => void) | null = null;
			let keepAliveTimer: ReturnType<typeof setInterval> | null = null;
			const responseAbortScope = createResponseCloseAbortScope(reply.raw);
			const onResponseAbort = (): void => {
				cleanup();
			};

			const cleanup = (): void => {
				if (closed) return;
				closed = true;
				activeSseCleanups.delete(cleanup);
				responseAbortScope.signal.removeEventListener("abort", onResponseAbort);
				responseAbortScope.cleanup();
				request.raw.removeListener("aborted", cleanup);
				reply.raw.removeListener("finish", cleanup);
				if (unsubscribe) {
					unsubscribe();
					unsubscribe = null;
				}
				if (keepAliveTimer) {
					clearInterval(keepAliveTimer);
					keepAliveTimer = null;
				}
				if (!reply.raw.writableEnded) {
					reply.raw.end();
				}
			};
			if (responseAbortScope.signal.aborted || request.raw.aborted) {
				cleanup();
				return reply;
			}
			activeSseCleanups.add(cleanup);

			unsubscribe = subscribeBundleProgress(params.bundleId, (ev) => {
				if (closed || reply.raw.writableEnded) {
					cleanup();
					return;
				}
				try {
					reply.raw.write(formatBundleSseFrame(ev.type, ev));
				} catch (writeErr: unknown) {
					request.log.debug(
						{ err: safeLogError(writeErr), bundleId: params.bundleId },
						"[migrationBundleInteractiveRoutes] SSE event write failed; closing stream",
					);
					cleanup();
					return;
				}
				if (ev.type === "completed") {
					cleanup();
				}
			});

			const pingTimer = setInterval(() => {
				if (closed || reply.raw.writableEnded) {
					cleanup();
					return;
				}
				try {
					reply.raw.write(": ping\n\n");
				} catch (pingErr: unknown) {
					request.log.debug(
						{ err: safeLogError(pingErr), bundleId: params.bundleId },
						"[migrationBundleInteractiveRoutes] SSE ping write failed; closing stream",
					);
					cleanup();
				}
			}, 15_000);
			pingTimer.unref();
			keepAliveTimer = pingTimer;

			responseAbortScope.signal.addEventListener("abort", onResponseAbort, {
				once: true,
			});
			request.raw.once("aborted", cleanup);
			reply.raw.once("finish", cleanup);
			return reply;
		},
	});

	defineTenantQuery(app, {
		method: "GET",
		path: "/api/migration/bundles/:bundleId/reconciliation",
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
					message: "Пакет миграции не найден.",
				});
			}
			return reconcileBundle({
				bundleId: params.bundleId,
				organizationId,
				tx,
			});
		},
	});

	defineTenantQuery(app, {
		method: "GET",
		path: "/api/migration/bundles/:bundleId/reconciliation.html",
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
					message: "Пакет миграции не найден.",
				});
			}
			const report = await reconcileBundle({
				bundleId: params.bundleId,
				organizationId,
				tx,
			});
			const vendorName =
				VENDOR_PROFILES.find(
					(p) => p.code === detail.bundle.detectedVendorCode,
				)?.title ?? detail.bundle.detectedVendorCode;
			const html = buildBundleReconciliationHtml({
				bundleTitle: detail.bundle.title,
				vendorName,
				generatedAtIso: new Date().toISOString(),
				report,
			});
			return reply
				.code(200)
				.type("text/html; charset=utf-8")
				.send(html);
		},
	});

	defineTenantQuery(app, {
		method: "GET",
		path: "/api/migration/bundles/:bundleId/quarantine",
		permission: "settings.read",
		authOptions: MIGRATION_READ_AUTH_OPTIONS,
		paramsSchema: migrationBundleIdParamsSchema,
		querySchema: bundleQuarantineListQuerySchema,
		onHandlerError: (err, reply) =>
			handleBundleInteractiveError(
				err,
				reply,
				"BundleQuarantineError",
				"[migrationBundleInteractiveRoutes] Bundle quarantine list failed",
			),
		handler: async ({ tx, organizationId, params, query, reply }) => {
			if (!organizationId) {
				return reply.code(401).send({
					error: "AuthRequired",
					message: "Требуется контекст клиники.",
				});
			}
			return await listBundleQuarantine({
				bundleId: params.bundleId,
				organizationId,
				query,
				tx,
			});
		},
	});

	defineStreamRoute(app, {
		method: "POST",
		path: "/api/migration/bundles/:bundleId/quarantine/resolve",
		permission: "settings.write",
		authOptions: MIGRATION_WRITE_AUTH_OPTIONS,
		paramsSchema: migrationBundleIdParamsSchema,
		bodySchema: bundleQuarantineResolveBodySchema,
		handler: async ({
			organizationId,
			principal,
			params,
			body,
			reply,
		}) => {
			if (!organizationId) {
				return reply.code(401).send({
					error: "AuthRequired",
					message: "Требуется контекст клиники.",
				});
			}
			try {
				const result = await resolveBundleQuarantine({
					bundleId: params.bundleId,
					organizationId,
					resolvedByUserId: principal.userId,
					body,
				});
				return reply.code(200).send(result);
			} catch (error) {
				if (
					handleBundleInteractiveError(
						error,
						reply,
						"BundleQuarantineResolveError",
						"[migrationBundleInteractiveRoutes] Bundle quarantine resolve failed",
						params.bundleId,
					)
				) {
					return reply;
				}
				throw error;
			}
		},
	});
}
