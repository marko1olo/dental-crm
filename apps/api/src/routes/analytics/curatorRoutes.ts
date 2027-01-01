import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { defineTenantMutation, defineTenantQuery } from "../../core/routeFactories.js";
import { withTenantReadCtx } from "../../db/rls.js";
import type { VerifiedPrincipal } from "../../security/unifiedAuthPerimeter.js";
import { getRequestIdentity } from "../../security/identity.js";
import {
	fetchRoleMatrixOverrides,
	permissionRefusalMessage,
	roleHasPermissionWithOverrides,
} from "../../security/permissionsModules/index.js";
import { fetchCuratorAnalyticsPayload } from "./curatorQuery.js";
import { persistCuratorStageInDb } from "./curatorStageHandler.js";
import { updateCuratorStagePayloadSchema } from "./curatorTypes.js";

const CURATOR_READ_AUTH_OPTIONS = {
	requireStaffToken: true,
} as const;

const CURATOR_WRITE_AUTH_OPTIONS = {
	requireStaffToken: true,
} as const;

const CURATOR_PIPELINE_DENIED_ROLES: ReadonlySet<string> = new Set([
	"admin",
	"administrator",
	"registrar",
	"call_center_operator",
	"call_center",
	"network_callcenter",
	"marketer",
	"marketing",
	"assistant",
	"senior_nurse",
	"nurse",
	"dental_technician",
	"lab_technician",
	"system_admin",
]);

function curatorPipelinePermission(mode: "read" | "write") {
	return {
		customCheck: async (
			principal: VerifiedPrincipal,
			request: FastifyRequest,
			reply: FastifyReply,
		): Promise<boolean> => {
			const normalizedRole = (principal.role ?? "").trim().toLowerCase();
			const identity = getRequestIdentity(request);
			const overrides = await withTenantReadCtx(principal.organizationId, (tx) =>
				fetchRoleMatrixOverrides(principal.organizationId, tx),
			);
			const context = {
				clinicalRole: principal.clinicalRole ?? identity.clinicalRole,
				canSignMedicalRecords:
					principal.canSignMedicalRecords ?? identity.canSignMedicalRecords,
				specialties: identity.specialties,
				isMedicalWorker: principal.isMedicalWorker ?? identity.isMedicalWorker,
			};

			if (CURATOR_PIPELINE_DENIED_ROLES.has(normalizedRole)) {
				reply.code(403).send({
					error: "PermissionDenied",
					permission: mode === "read" ? "analytics.read" : "schedule.write",
					role: principal.role,
					message: "Воронка куратора недоступна для вашей роли.",
				});
				return false;
			}

			const hasAnalyticsPnl = roleHasPermissionWithOverrides(
				principal.role,
				"analytics.pnl",
				overrides,
				context,
			);
			const hasAnalyticsRead = roleHasPermissionWithOverrides(
				principal.role,
				"analytics.read",
				overrides,
				context,
			);
			const hasClinicalRead = roleHasPermissionWithOverrides(
				principal.role,
				"clinical.read",
				overrides,
				context,
			);
			const hasClinicalWrite = roleHasPermissionWithOverrides(
				principal.role,
				"clinical.write",
				overrides,
				context,
			);
			const hasScheduleWrite = roleHasPermissionWithOverrides(
				principal.role,
				"schedule.write",
				overrides,
				context,
			);
			const hasPatientsWrite = roleHasPermissionWithOverrides(
				principal.role,
				"patients.write",
				overrides,
				context,
			);

			const allowed =
				mode === "read"
					? hasAnalyticsPnl ||
						hasClinicalWrite ||
						(hasClinicalRead &&
							(hasAnalyticsRead || (hasScheduleWrite && hasPatientsWrite)))
					: hasClinicalWrite ||
						(hasClinicalRead && hasScheduleWrite && hasPatientsWrite);

			if (!allowed) {
				reply.code(403).send({
					error: "PermissionDenied",
					permission: mode === "read" ? "analytics.read" : "schedule.write",
					role: principal.role,
					message: permissionRefusalMessage(
						principal.role,
						mode === "read" ? "analytics.read" : "schedule.write",
					),
				});
				return false;
			}
			return true;
		},
	} as const;
}

const CURATOR_PIPELINE_READ_PERMISSION = curatorPipelinePermission("read");
const CURATOR_PIPELINE_WRITE_PERMISSION = curatorPipelinePermission("write");

class CuratorRouteHttpError extends Error {
	readonly statusCode: number;
	readonly payload: Record<string, unknown>;

	constructor(statusCode: number, payload: Record<string, unknown>) {
		super(
			typeof payload.message === "string"
				? payload.message
				: String(payload.error ?? "CuratorRouteError"),
		);
		this.name = "CuratorRouteHttpError";
		this.statusCode = statusCode;
		this.payload = payload;
	}
}

async function handleCuratorMutationError(
	err: unknown,
	reply: FastifyReply,
): Promise<boolean> {
	if (err instanceof CuratorRouteHttpError) {
		await reply.code(err.statusCode).send(err.payload);
		return true;
	}
	return false;
}

/**
 * ФИЧА #27 — ВЫДЕЛЕННАЯ РОЛЬ «КУРАТОР ПАЦИЕНТОВ» И АНАЛИТИКА ВОРОНКИ
 */
export async function registerCuratorRoutes(app: FastifyInstance) {
	defineTenantQuery(app, {
		path: "/api/analytics/curators",
		permission: CURATOR_PIPELINE_READ_PERMISSION,
		authOptions: {
			...CURATOR_READ_AUTH_OPTIONS,
		},
		handler: async ({ tx, organizationId: orgId, request, reply }) => {
			try {
				const data = await fetchCuratorAnalyticsPayload(orgId, undefined, tx);
				return { success: true, data };
			} catch (e) {
				request.log.error({ err: e }, "Не удалось загрузить аналитику кураторов");
				return reply.code(503).send({
					success: false,
					error: "CuratorAnalyticsUnavailable",
					message: "Не удалось загрузить аналитику кураторов. Повторите позже.",
				});
			}
		},
	});

	defineTenantMutation(app, {
		method: "PATCH",
		path: "/api/analytics/curators/stage",
		permission: CURATOR_PIPELINE_WRITE_PERMISSION,
		authOptions: CURATOR_WRITE_AUTH_OPTIONS,
		idempotency: "required_header",
		onHandlerError: handleCuratorMutationError,
		handler: async ({ tx, organizationId: orgId, request }) => {
			const parseResult = updateCuratorStagePayloadSchema.safeParse(request.body);
			if (!parseResult.success) {
				throw new CuratorRouteHttpError(400, {
					success: false,
					error: "ValidationError",
					message:
						parseResult.error.issues.map((i) => i.message).join(", ") ||
						"Требуются patientId и валидный stage воронки",
				});
			}
			const body = parseResult.data;

			const actorUserId = getRequestIdentity(request).userId ?? null;
			const result = await persistCuratorStageInDb(orgId, body, tx, actorUserId);
			if (!result.success) {
				if (result.error === "CuratorInactive") {
					throw new CuratorRouteHttpError(409, {
						success: false,
						error: "CuratorInactive",
						message: "Нельзя назначить неактивного сотрудника куратором.",
					});
				}
				const message =
					result.error === "CuratorNotFound"
						? "Указанный куратор не найден в организации"
						: result.error === "TreatmentPlanNotFound"
							? "План лечения не найден у пациента"
							: "Пациент не найден в организации";
				throw new CuratorRouteHttpError(404, {
					success: false,
					error: result.error || "NotFound",
					message,
				});
			}
			return { success: true, message: "Этап воронки куратора обновлен" };
		},
	});
}
