import type { FastifyInstance } from "fastify";
import { definePublicRoute } from "../../core/routeFactories.js";
import {
	buildPersistentStateExport,
	getPersistentStateIntegrityReport,
} from "../../persistentState.js";
import { requireSuperadmin } from "../../security/superadminGuard.js";
import { recordPersistenceExportAudit } from "./systemAuditHandlers.js";

export function timestampForDownloadName(value = new Date()): string {
	return value.toISOString().slice(0, 19).replace(/[-:T]/g, "");
}

export function registerSystemMaintenanceRoutes(app: FastifyInstance): void {
	definePublicRoute(app, {
		method: "GET",
		path: "/api/system/persistence/verify",
		reason: "System-wide superadmin persistence integrity check gated by requireSuperadmin (no tenant required)",
		handler: async ({ request, reply }) => {
			if (
				!(await requireSuperadmin(request, reply, "persistence verify"))
			) {
				return;
			}
			return await getPersistentStateIntegrityReport();
		},
	});

	definePublicRoute(app, {
		method: "GET",
		path: "/api/system/persistence/export",
		reason: "System-wide superadmin persistence state export gated by requireSuperadmin (no tenant required)",
		handler: async ({ request, reply }) => {
			if (
				!(await requireSuperadmin(request, reply, "persistence export"))
			) {
				return;
			}
			await recordPersistenceExportAudit(request);
			const snapshot = await buildPersistentStateExport();
			if (!snapshot.payload) {
				return reply.code(404).send({
					error: "PersistenceExportUnavailable",
					message:
						"Файл состояния не читается. Сначала запустите проверку резервных копий в настройках.",
					integrity: snapshot.integrity,
				});
			}

			return reply
				.type("application/json; charset=utf-8")
				.header(
					"Content-Disposition",
					`attachment; filename="dental-crm-state-${timestampForDownloadName()}.json"`,
				)
				.send(snapshot);
		},
	});
}
