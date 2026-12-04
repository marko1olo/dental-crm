import type { FastifyInstance } from "fastify";
import { defineTenantMutation } from "../../core/routeFactories.js";
import { handleDiaryLockPost } from "./signing/diaryLockHandler.js";
import {
	DIARY_CLINIC_UNKNOWN_SIGN_MESSAGE,
	DIARY_SIGNING_ROLE_MESSAGE,
	isDoctorOrClinicalSigner,
} from "./types.js";

export { registerSigningRoutes as registerDiarySigningRoutes };
export async function registerSigningRoutes(app: FastifyInstance): Promise<void> {
	defineTenantMutation(app, {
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
		idempotency: "optional_header",
		handler: async (ctx) => handleDiaryLockPost(ctx),
	});
}
