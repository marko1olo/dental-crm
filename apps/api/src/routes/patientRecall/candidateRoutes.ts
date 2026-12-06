import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { defineTenantQuery } from "../../core/routeFactories.js";
import type { TenantDb } from "../../db/client.js";
import type { VerifiedPrincipal } from "../../security/unifiedAuthPerimeter.js";
import {
	findRecallCandidates,
	type RecallOptions,
} from "../../services/patients/recallCandidates.js";
import {
	applyDlpPhoneMaskingToListItems,
	resolveListPhoneMasking,
} from "../../services/sec6/index.js";
import { badRequest, listQuerySchema, type RecallReport } from "./types.js";

export function registerCandidateRoutes(app: FastifyInstance) {
	const routeSpec = {
		method: "GET" as const,
		permission: "patients.read" as const,
		authOptions: {
			allowClinicTokenWithoutStaff: true,
			allowAdminSecretBypass: true,
		},
		handler: async ({
			organizationId,
			principal,
			tx,
			request,
			reply,
		}: {
			organizationId: string;
			principal: VerifiedPrincipal;
			tx: TenantDb;
			request: FastifyRequest;
			reply: FastifyReply;
		}) => {
			const parsed = listQuerySchema.safeParse(request.query);
			if (!parsed.success) {
				return badRequest(
					reply,
					"Проверьте параметры: срок в месяцах, полосу (band) и предел списка.",
				);
			}

			const options: RecallOptions = {
				...(parsed.data.minMonths !== undefined
					? { minMonths: parsed.data.minMonths }
					: {}),
				...(parsed.data.minDays !== undefined
					? { minDays: parsed.data.minDays }
					: {}),
				...(parsed.data.limit !== undefined
					? { limit: parsed.data.limit }
					: {}),
				...(parsed.data.includeNeverArrived !== undefined
					? { includeNeverArrived: parsed.data.includeNeverArrived }
					: {}),
				...(parsed.data.band !== undefined ? { band: parsed.data.band } : {}),
				...(parsed.data.filterBand !== undefined
					? { filterBand: parsed.data.filterBand }
					: {}),
			};

			const report: RecallReport = await findRecallCandidates(
				organizationId,
				options,
				tx,
			);
			const maskPhones = await resolveListPhoneMasking(organizationId, principal, tx);
			return {
				...report,
				candidates: applyDlpPhoneMaskingToListItems(report.candidates, maskPhones),
			};
		},
	};

	defineTenantQuery(app, {
		...routeSpec,
		path: "/api/patients/recall-candidates",
	});
	defineTenantQuery(app, {
		...routeSpec,
		path: "/api/recalls/candidates",
	});
}
