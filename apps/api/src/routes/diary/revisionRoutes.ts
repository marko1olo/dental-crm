import type { FastifyInstance } from "fastify";
import { defineTenantMutation, defineTenantQuery } from "../../core/routeFactories.js";
import { handleDiaryRevisionsGet } from "./revisions/diaryRevisionsGetHandler.js";
import { handleDiaryRevisePost } from "./revisions/diaryReviseHandler.js";
import {
	DIARY_CLINIC_UNKNOWN_REVISE_MESSAGE,
	DIARY_CLINIC_UNKNOWN_REVISIONS_MESSAGE,
	isDoctorOrClinicalSigner,
} from "./types.js";

export function registerDiaryRevisionRoutes(app: FastifyInstance): void {
	defineTenantQuery(app, {
		method: "GET",
		path: "/api/diaries/:id/revisions",
		permission: "clinical.read",
		authOptions: {
			requireStaffToken: true,
			missingOrgPayload: {
				error: "OrgRequired",
				message: DIARY_CLINIC_UNKNOWN_REVISIONS_MESSAGE,
			},
		},
		handler: async (ctx) => handleDiaryRevisionsGet(ctx),
	});
	defineTenantMutation(app, {
		method: "POST",
		path: "/api/diaries/:id/revise",
		permission: {
			customCheck: (principal, _request, reply) => {
				const role = principal.role ?? "assistant";
				if (!isDoctorOrClinicalSigner(role, {
					clinicalRole: principal.clinicalRole ?? null,
					canSignMedicalRecords: principal.canSignMedicalRecords ?? false,
					isMedicalWorker: principal.isMedicalWorker,
				})) {
					reply.code(403).send({
						error: "DoctorOrClinicalSignerRequired",
						message:
							"Исправить уже подписанный дневник приёма может лечащий врач или администратор клиники. Обратитесь к лечащему врачу или администратору клиники — он внесёт правку с пометкой «Исправленному верить», а прежний текст надёжно сохранится в истории версий.",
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
				message: DIARY_CLINIC_UNKNOWN_REVISE_MESSAGE,
			},
		},
		idempotency: "required_header",
		handler: async (ctx) => handleDiaryRevisePost(ctx),
	});
}
