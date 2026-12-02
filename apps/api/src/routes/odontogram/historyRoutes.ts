import { and, desc, eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { defineTenantQuery } from "../../core/routeFactories.js";
import { toothStateHistory } from "../../db/schema.js";
import { evaluateClinicalAccess } from "../../security/medicalSecrecyWarden.js";
import { ensurePatientInOrganization } from "./planHelpers.js";
import { fetchToothHistoryTimeline } from "./toothHistoryTimeline.js";
import { UUID_SHAPE } from "./types.js";

const ODONTOGRAM_HISTORY_AUTH = {
	allowClinicTokenWithoutStaff: true,
	allowAdminSecretBypass: true,
} as const;

function readRouteParam(rawParams: unknown, key: string): string {
	if (typeof rawParams !== "object" || rawParams === null) return "";
	const value = Reflect.get(rawParams, key);
	return typeof value === "string" ? value : "";
}

export type { ToothHistoryTimelineEvent } from "./toothHistoryTimeline.js";
export {
	formatToothStateLabel,
	formatToothStateTransition,
	isToothReferenced,
} from "./toothHistoryTimeline.js";

export function registerHistoryRoutes(app: FastifyInstance) {
	/**
	 * Получение хронологии изменений конкретного зуба (аудит медицинской карты приёма)
	 */
	defineTenantQuery(app, {
		method: "GET",
		path: "/api/patients/:patientId/tooth-states/:toothNumber/history",
		permission: "clinical.read",
		authOptions: ODONTOGRAM_HISTORY_AUTH,
		handler: async ({ principal, organizationId, tx, request, reply }) => {
			const staffRole = principal?.role ?? request.user?.role ?? null;
			const evalAccess = evaluateClinicalAccess(staffRole);
			if (!evalAccess.hasClinicalAccess) {
				reply.code(403);
				return {
					error: "PermissionDenied",
					permission: "clinical.history.read",
					role: staffRole,
					message: `Отказ в доступе к истории зуба (152-ФЗ / 323-ФЗ ст. 13): ${evalAccess.reason}`,
				};
			}

			const patientId = readRouteParam(request.params, "patientId");
			const toothParam = readRouteParam(request.params, "toothNumber");
			const toothNumber = parseInt(toothParam, 10);
			if (!UUID_SHAPE.test(patientId) || Number.isNaN(toothNumber)) {
				reply.code(400);
				return { error: "InvalidParameters" };
			}

			if (!(await ensurePatientInOrganization(patientId, organizationId, tx))) {
				reply.code(404);
				return { error: "PatientNotFound" };
			}

			const rows = await tx
				.select({
					id: toothStateHistory.id,
					visitId: toothStateHistory.visitId,
					toothNumber: toothStateHistory.toothNumber,
					previousState: toothStateHistory.previousState,
					newState: toothStateHistory.newState,
					previousSurfaces: toothStateHistory.previousSurfaces,
					newSurfaces: toothStateHistory.newSurfaces,
					changedByUserId: toothStateHistory.changedByUserId,
					reason: toothStateHistory.reason,
					changedAt: toothStateHistory.changedAt,
				})
				.from(toothStateHistory)
				.where(
					and(
						eq(toothStateHistory.organizationId, organizationId),
						eq(toothStateHistory.patientId, patientId),
						eq(toothStateHistory.toothNumber, toothNumber),
					),
				)
				.orderBy(desc(toothStateHistory.changedAt));

			return {
				success: true,
				toothNumber,
				history: rows.map((r) => ({
					...r,
					changedAt: r.changedAt ? new Date(r.changedAt).toISOString() : null,
				})),
			};
		},
	});

	/**
	 * Получение полного таймлайна эволюции зубной формулы пациента
	 */
	defineTenantQuery(app, {
		method: "GET",
		path: "/api/patients/:patientId/tooth-states/history",
		permission: "clinical.read",
		authOptions: ODONTOGRAM_HISTORY_AUTH,
		handler: async ({ principal, organizationId, tx, request, reply }) => {
			const staffRole = principal?.role ?? request.user?.role ?? null;
			const evalAccess = evaluateClinicalAccess(staffRole);
			if (!evalAccess.hasClinicalAccess) {
				reply.code(403);
				return {
					error: "PermissionDenied",
					permission: "clinical.history.read",
					role: staffRole,
					message: `Отказ в доступе к истории одонтограммы (152-ФЗ / 323-ФЗ ст. 13): ${evalAccess.reason}`,
				};
			}

			const patientId = readRouteParam(request.params, "patientId");
			if (!UUID_SHAPE.test(patientId)) {
				reply.code(400);
				return { error: "InvalidPatientId" };
			}

			if (!(await ensurePatientInOrganization(patientId, organizationId, tx))) {
				reply.code(404);
				return { error: "PatientNotFound" };
			}

			const rows = await tx
				.select({
					id: toothStateHistory.id,
					visitId: toothStateHistory.visitId,
					toothNumber: toothStateHistory.toothNumber,
					previousState: toothStateHistory.previousState,
					newState: toothStateHistory.newState,
					previousSurfaces: toothStateHistory.previousSurfaces,
					newSurfaces: toothStateHistory.newSurfaces,
					changedByUserId: toothStateHistory.changedByUserId,
					reason: toothStateHistory.reason,
					changedAt: toothStateHistory.changedAt,
				})
				.from(toothStateHistory)
				.where(
					and(
						eq(toothStateHistory.organizationId, organizationId),
						eq(toothStateHistory.patientId, patientId),
					),
				)
				.orderBy(desc(toothStateHistory.changedAt))
				.limit(500);

			return {
				success: true,
				patientId,
				history: rows.map((r) => ({
					...r,
					changedAt: r.changedAt ? new Date(r.changedAt).toISOString() : null,
				})),
			};
		},
	});

	/**
	 * Получение полной хронологии зуба (дневники, снимки, планы, периодонтограмма, статусы)
	 */
	defineTenantQuery(app, {
		method: "GET",
		path: "/api/odontogram/tooth-history/:patientId/:toothId",
		permission: "clinical.read",
		authOptions: ODONTOGRAM_HISTORY_AUTH,
		handler: async ({ principal, organizationId, tx, request, reply }) => {
			const staffRole = principal?.role ?? request.user?.role ?? null;
			const evalAccess = evaluateClinicalAccess(staffRole);
			if (!evalAccess.hasClinicalAccess) {
				reply.code(403);
				return {
					error: "PermissionDenied",
					permission: "clinical.history.read",
					role: staffRole,
					message: `Отказ в доступе к истории зуба (152-ФЗ / 323-ФЗ ст. 13): ${evalAccess.reason}`,
				};
			}

			const patientId = readRouteParam(request.params, "patientId");
			const toothId = readRouteParam(request.params, "toothId");
			const toothNum = parseInt(toothId, 10);
			if (!UUID_SHAPE.test(patientId) || Number.isNaN(toothNum)) {
				reply.code(400);
				return { error: "InvalidParameters" };
			}

			if (!(await ensurePatientInOrganization(patientId, organizationId, tx))) {
				reply.code(404);
				return { error: "PatientNotFound" };
			}

			const events = await fetchToothHistoryTimeline(
				organizationId,
				patientId,
				toothNum,
				request.log,
				tx,
			);
			return { success: true, events };
		},
	});
}

export { registerHistoryRoutes as registerToothHistoryRoutes };
