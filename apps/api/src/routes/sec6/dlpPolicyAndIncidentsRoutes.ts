import {
	OwnerExportOnly,
	dlpClinicPolicyUpdateSchema,
	dlpIncidentIdParamsSchema,
	dlpIncidentListQuerySchema,
	dlpIncidentPatchSchema,
} from "@dental/shared";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import {
	defineTenantMutation,
	defineTenantQuery,
} from "../../core/routeFactories.js";
import { recordAuditEventInDb } from "../../db/auditQuery.js";
import type { VerifiedPrincipal } from "../../security/unifiedAuthPerimeter.js";
import {
	getEffectiveDlpPolicy,
	listDlpIncidents,
	resolveDlpIncident,
	upsertDlpClinicPolicy,
} from "../../services/sec6/index.js";

function requireOwnerForDlp(
	principal: VerifiedPrincipal,
	_request: FastifyRequest,
	reply: FastifyReply,
): boolean {
	if (principal.authMode === "staff_token" && principal.role === "owner") {
		return true;
	}
	reply.code(403).send({
		error: OwnerExportOnly,
		message: "Настройка защиты от утечки базы и просмотр инцидентов доступны только владельцу клиники.",
	});
	return false;
}

export async function registerDlpPolicyAndIncidentsRoutes(
	app: FastifyInstance,
): Promise<void> {
	defineTenantQuery(app, {
		method: "GET",
		path: "/api/security/dlp/policy",
		permission: { customCheck: requireOwnerForDlp },
		authOptions: {
			requireStaffToken: true,
			allowAdminSecretBypass: false,
		},
		handler: async ({ organizationId, tx, reply }) => {
			const response = await getEffectiveDlpPolicy(organizationId, tx, { bypassCache: true });
			return reply.code(200).send(response);
		},
	});

	defineTenantMutation(app, {
		method: "PUT",
		path: "/api/security/dlp/policy",
		permission: { customCheck: requireOwnerForDlp },
		authOptions: {
			requireStaffToken: true,
			allowAdminSecretBypass: false,
		},
		idempotency: "required_header",
		bodySchema: dlpClinicPolicyUpdateSchema,
		handler: async ({ organizationId, principal, body, tx, reply }) => {
			const updated = await upsertDlpClinicPolicy({
				organizationId,
				actorUserId: principal.userId,
				patch: body,
				tx,
			});
			await recordAuditEventInDb(
				organizationId,
				{
					entityType: "dlp_clinic_policy",
					entityId: organizationId,
					action: "updated",
					reason: `enabled=${String(updated.policy.enabled)};maskPhones=${String(updated.policy.maskPhonesInLists)};bypassSolo=${String(updated.effective.bypassSoloMode)}`,
					actorUserId: principal.userId ?? undefined,
				},
				tx,
			);
			return reply.code(200).send(updated);
		},
	});

	defineTenantQuery(app, {
		method: "GET",
		path: "/api/security/dlp/incidents",
		permission: { customCheck: requireOwnerForDlp },
		authOptions: {
			requireStaffToken: true,
			allowAdminSecretBypass: false,
		},
		querySchema: dlpIncidentListQuerySchema,
		handler: async ({ organizationId, query, tx, reply }) => {
			const incidents = await listDlpIncidents({
				organizationId,
				status: query.status,
				limit: query.limit,
				tx,
			});
			return reply.code(200).send({
				ok: true,
				incidents,
			});
		},
	});

	defineTenantMutation(app, {
		method: "PATCH",
		path: "/api/security/dlp/incidents/:incidentId",
		permission: { customCheck: requireOwnerForDlp },
		authOptions: {
			requireStaffToken: true,
			allowAdminSecretBypass: false,
		},
		idempotency: "required_header",
		paramsSchema: dlpIncidentIdParamsSchema,
		bodySchema: dlpIncidentPatchSchema,
		handler: async ({ organizationId, principal, params, body, tx, reply }) => {
			if (!principal.userId) {
				return reply.code(403).send({
					error: OwnerExportOnly,
					message: "Идентификатор владельца не определён.",
				});
			}
			const updated = await resolveDlpIncident({
				organizationId,
				incidentId: params.incidentId,
				resolvedByUserId: principal.userId,
				patch: body,
				tx,
			});
			if (!updated) {
				return reply.code(404).send({
					error: "NotFound",
					message: "Инцидент DLP не найден.",
				});
			}
			await recordAuditEventInDb(
				organizationId,
				{
					entityType: "dlp_exfiltration_incident",
					entityId: updated.id,
					action: updated.status,
					reason: body.resolutionNote ?? undefined,
					actorUserId: principal.userId,
				},
				tx,
			);
			return reply.code(200).send({
				ok: true,
				incident: updated,
			});
		},
	});
}
