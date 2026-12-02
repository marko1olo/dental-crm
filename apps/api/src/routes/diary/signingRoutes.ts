import type { FastifyInstance } from "fastify";
import { defineStreamRoute } from "../../core/routeFactories.js";
import { handleDiaryLockPost } from "./signing/diaryLockHandler.js";
import {
	DIARY_CLINIC_UNKNOWN_SIGN_MESSAGE,
	DIARY_SIGNING_ROLE_MESSAGE,
	isDoctorOrClinicalSigner,
} from "./types.js";

const lockDiaryRouteSchema: Record<string, unknown> = {
	description:
		"Lock diary mutation with mandatory RFC 9562 Idempotency-Key and organizationId tenant isolation",
	headers: {
		type: "object",
		properties: {
			"idempotency-key": { type: "string" },
			"x-idempotency-key": { type: "string" },
			organizationid: { type: "string" },
			"x-organization-id": { type: "string" },
		},
	},
};

export { registerSigningRoutes as registerDiarySigningRoutes };
export async function registerSigningRoutes(app: FastifyInstance): Promise<void> {
	defineStreamRoute(app, {
		method: "POST",
		path: "/api/diaries/:id/lock",
		permission: {
			customCheck: (principal, _request, reply) => {
				const role = principal.role ?? "assistant";
				if (!isDoctorOrClinicalSigner(role)) {
					reply.code(403).send({
						error: "OnlyDoctorsCanLock",
						message: DIARY_SIGNING_ROLE_MESSAGE,
					});
					return false;
				}
				return true;
			},
		},
		authOptions: {
			allowClinicTokenWithoutStaff: true,
			allowAdminSecretBypass: true,
			missingOrgPayload: {
				error: "OrgRequired",
				message: DIARY_CLINIC_UNKNOWN_SIGN_MESSAGE,
			},
		},
		schema: lockDiaryRouteSchema,
		handler: async (ctx) => handleDiaryLockPost(ctx),
	});
}
