import {
	OwnerExportOnly,
	createExportApprovalRequestSchema,
	dlpExportScopeSchema,
} from "@dental/shared";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import {
	defineStreamRoute,
	defineTenantMutation,
} from "../../core/routeFactories.js";
import type { VerifiedPrincipal } from "../../security/unifiedAuthPerimeter.js";
import {
	issueExportApprovalToken,
	issueTelegramExportOtpChallenge,
} from "../../services/sec6/index.js";

const exportApprovalChallengeBodySchema = z
	.object({
		exportScope: dlpExportScopeSchema,
	})
	.strict();

function requireOwnerPrincipal(
	principal: VerifiedPrincipal,
	_request: FastifyRequest,
	reply: FastifyReply,
): boolean {
	if (principal.authMode === "staff_token" && principal.role === "owner" && principal.userId) {
		return true;
	}
	reply.code(403).send({
		error: OwnerExportOnly,
		message: "Подтверждение массового экспорта доступно только владельцу клиники.",
	});
	return false;
}

export async function registerDlpExportApprovalRoutes(app: FastifyInstance): Promise<void> {
	defineStreamRoute(app, {
		method: "POST",
		path: "/api/security/dlp/export-approvals/challenge",
		permission: { customCheck: requireOwnerPrincipal },
		authOptions: {
			requireStaffToken: true,
			allowAdminSecretBypass: false,
		},
		bodySchema: exportApprovalChallengeBodySchema,
		handler: async ({ organizationId, principal, body, reply }) => {
			if (!organizationId || !principal?.userId) {
				return reply.code(403).send({
					error: OwnerExportOnly,
					message: "Контекст владельца не определён.",
				});
			}
			const result = await issueTelegramExportOtpChallenge({
				organizationId,
				ownerUserId: principal.userId,
				exportScope: body.exportScope,
			});
			if (!result.ok) {
				const statusCode = result.error === "DlpOtpRateLimited" ? 429 : 400;
				return reply.code(statusCode).send({
					error: result.error,
					message: result.message,
				});
			}
			return reply.code(200).send({
				ok: true,
				expiresInSeconds: result.expiresInSeconds,
			});
		},
	});

	defineTenantMutation(app, {
		method: "POST",
		path: "/api/security/dlp/export-approvals",
		permission: { customCheck: requireOwnerPrincipal },
		authOptions: {
			requireStaffToken: true,
			allowAdminSecretBypass: false,
		},
		idempotency: "required_header",
		bodySchema: createExportApprovalRequestSchema,
		handler: async ({ organizationId, principal, body, tx, reply }) => {
			if (!principal.userId) {
				return reply.code(403).send({
					error: OwnerExportOnly,
					message: "Идентификатор владельца не определён.",
				});
			}
			const issued = await issueExportApprovalToken({
				organizationId,
				ownerUserId: principal.userId,
				requestBody: body,
				tx,
			});
			if (!issued.ok) {
				return reply.code(issued.statusCode).send({
					error: issued.error,
					message: issued.message,
				});
			}
			return reply.code(201).send(issued.response);
		},
	});
}
