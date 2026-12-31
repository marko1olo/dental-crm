import type { FastifyInstance } from "fastify";
import { defineTenantMutation } from "../../core/routeFactories.js";
import {
	consumeDiaryLockErrorContext,
	handleDiaryLockPost,
} from "./signing/diaryLockHandler.js";
import { handleDiarySigningError } from "./signing/handleSigningError.js";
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
				if (!isDoctorOrClinicalSigner(role, {
					clinicalRole: principal.clinicalRole ?? null,
					canSignMedicalRecords: principal.canSignMedicalRecords ?? false,
					isMedicalWorker: principal.isMedicalWorker,
				})) {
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
			requireStaffToken: true,
			missingOrgPayload: {
				error: "OrgRequired",
				message: DIARY_CLINIC_UNKNOWN_SIGN_MESSAGE,
			},
		},
		idempotency: "required_header",
		onHandlerError: async (err, reply) => {
			const ctx = consumeDiaryLockErrorContext(reply);
			if (!ctx) return false;
			return await handleDiarySigningError(err, ctx.diaryId, ctx.orgId, reply);
		},
		handler: async (ctx) => handleDiaryLockPost(ctx),
	});
}
