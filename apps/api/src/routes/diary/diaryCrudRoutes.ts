import type { FastifyInstance } from "fastify";
import { defineTenantQuery } from "../../core/routeFactories.js";
import { handleDiaryVisitGet } from "./crud/diaryVisitGetHandler.js";
import { registerDiaryUpsertRoute } from "./crud/diaryUpsertHandler.js";
import { DIARY_CLINIC_UNKNOWN_READ_MESSAGE } from "./types.js";

export async function registerDiaryCrudRoutes(app: FastifyInstance): Promise<void> {
	defineTenantQuery(app, {
		method: "GET",
		path: "/api/diaries/visit/:visitId",
		permission: "clinical.read",
		authOptions: {
			allowClinicTokenWithoutStaff: true,
			allowAdminSecretBypass: true,
			missingOrgPayload: {
				error: "OrgRequired",
				message: DIARY_CLINIC_UNKNOWN_READ_MESSAGE,
			},
		},
		handler: async (ctx) => handleDiaryVisitGet(ctx),
	});
	registerDiaryUpsertRoute(app);
}
