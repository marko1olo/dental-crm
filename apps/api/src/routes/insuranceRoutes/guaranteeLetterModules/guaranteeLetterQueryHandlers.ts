import { and, eq, ilike, or, type SQL } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { resolveClinicTimeZone } from "@dental/shared/time/clinicTime";
import { defineTenantQuery } from "../../../core/routeFactories.js";
import { dmsGuaranteeLetters } from "../../../db/schema.js";
import { clinicTimeZone } from "../../../services/reports/managerReports/timezone.js";
import { guaranteeLetterQuerySchema } from "../types.js";
import { formatGuaranteeLetterResponse } from "./guaranteeLetterFormatters.js";

const guaranteeLetterParamsSchema = z
	.object({
		letterId: z.string().uuid("Параметр letterId должен быть валидным UUID."),
	})
	.strict();

export function registerGuaranteeLetterQueryRoutes(app: FastifyInstance) {
	defineTenantQuery(app, {
		path: "/api/insurance/guarantee-letters",
		permission: "finance.read",
		authOptions: {
			allowClinicTokenWithoutStaff: false,
		},
		query: async ({ tx, principal, request, reply }) => {
			const orgId = principal.organizationId;
			const parsedQuery = guaranteeLetterQuerySchema.safeParse(request.query);
			if (!parsedQuery.success) {
				return reply.code(400).send({
					error: "ValidationError",
					message: "Параметр patientId должен быть валидным UUID.",
					details: parsedQuery.error.issues,
				});
			}
			const { patientId, status, search } = parsedQuery.data;
			const conditions: SQL[] = [eq(dmsGuaranteeLetters.organizationId, orgId)];

			if (patientId) {
				conditions.push(eq(dmsGuaranteeLetters.patientId, patientId));
			}
			if (status) {
				conditions.push(eq(dmsGuaranteeLetters.status, status));
			}
			if (search && search.trim()) {
				const term = `%${search.trim().toLowerCase()}%`;
				const searchCondition = or(
					ilike(dmsGuaranteeLetters.letterNumber, term),
					ilike(dmsGuaranteeLetters.patientFullName, term),
					ilike(dmsGuaranteeLetters.insurerName, term),
					ilike(dmsGuaranteeLetters.policyNumber, term),
				);
				if (searchCondition) {
					conditions.push(searchCondition);
				}
			}

			const clinicTz = resolveClinicTimeZone(await clinicTimeZone(orgId, tx));
			const letters = await tx
				.select()
				.from(dmsGuaranteeLetters)
				.where(and(...conditions))
				.orderBy(dmsGuaranteeLetters.createdAt);

			return letters.map((l) => formatGuaranteeLetterResponse(l, clinicTz));
		},
	});

	defineTenantQuery(app, {
		path: "/api/insurance/guarantee-letters/:letterId",
		permission: "finance.read",
		authOptions: {
			allowClinicTokenWithoutStaff: false,
		},
		paramsSchema: guaranteeLetterParamsSchema,
		validationErrorCode: "ValidationError",
		validationErrorMessage: "Параметр letterId должен быть валидным UUID.",
		query: async ({ tx, principal, params, reply }) => {
			const orgId = principal.organizationId;
			const { letterId } = params;

			const clinicTz = resolveClinicTimeZone(await clinicTimeZone(orgId, tx));
			const [letter] = await tx
				.select()
				.from(dmsGuaranteeLetters)
				.where(
					and(
						eq(dmsGuaranteeLetters.id, letterId),
						eq(dmsGuaranteeLetters.organizationId, orgId),
					),
				)
				.limit(1);

			if (!letter) {
				return reply.code(404).send({
					error: "LetterNotFound",
					message: "Гарантийное письмо ДМС не найдено в вашей клинике.",
				});
			}

			return formatGuaranteeLetterResponse(letter, clinicTz);
		},
	});
}
