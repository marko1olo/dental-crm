import {
	addCorporateContractMemberSchema,
	createCorporateContractSchema,
	dmsCoverageCheckRequestSchema,
	generateCorporateMonthlyActSchema,
	parseDmsGuaranteeDocumentSchema,
	settleCorporateCopaySchema,
} from "@dental/shared";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import {
	defineStreamRoute,
	defineTenantMutation,
	defineTenantQuery,
} from "../../core/routeFactories.js";
import {
	addCorporateContractMemberInTx,
	CorporateContractDomainError,
	createCorporateContractInTx,
	generateCorporateMonthlyActInTx,
	listCorporateContractsInTx,
	settleCorporateCopayInTx,
} from "../../services/corporate/corporateContractsService.js";
import { checkDmsCoverageInTx } from "../../services/insurance/dmsCoverageCheckService.js";
import {
	parseDmsGuaranteeDocumentContent,
	persistParsedDmsGuaranteeInTx,
} from "../../services/insurance/dmsGuaranteeParserService.js";

const contractIdParamsSchema = z
	.object({
		id: z.string().uuid(),
	})
	.strict();

export async function registerDmsAndCorporateRoutes(
	app: FastifyInstance,
): Promise<void> {
	const clinicalAuthOptions = {
		allowClinicTokenWithoutStaff: true,
		allowAdminSecretBypass: true,
	} as const;

	// Разбор документа гарантийного письма ДМС строго ВНЕ PG-транзакции + короткая TX записи
	defineStreamRoute(app, {
		method: "POST",
		path: "/api/insurance/guarantee-letters/parse-document",
		permission: "finance.write",
		authOptions: {
			requireStaffToken: true,
			allowAdminSecretBypass: true,
		},
		bodySchema: parseDmsGuaranteeDocumentSchema,
		handler: async ({ organizationId, body, runWriteTx, reply }) => {
			if (!organizationId) {
				reply.code(401);
				return { error: "AuthRequired", message: "Требуется авторизация." };
			}

			// Шаг 1: Чистый разбор текста/XML/PDF строго БЕЗ открытой PG TX
			const parsed = parseDmsGuaranteeDocumentContent(body);

			// Шаг 2: Короткая транзакция записи в dms_guarantee_letters + dms_coverage_rules
			const saved = await runWriteTx(async (tx) =>
				persistParsedDmsGuaranteeInTx(tx, {
					organizationId,
					patientId: body.patientId,
					insuranceContractId: body.insuranceContractId,
					parsed,
				}),
			);

			if (!saved) {
				reply.code(404);
				return {
					error: "PatientNotFound",
					message: "Пациент для привязки гарантийного письма не найден.",
				};
			}

			reply.code(201);
			return {
				letter: saved.letter,
				rules: saved.rules,
				parsedSummary: {
					letterNumber: parsed.letterNumber,
					policyNumber: parsed.policyNumber,
					insurerName: parsed.insurerName,
					maxCoverageKopecks: parsed.maxCoverageKopecks,
					coPayBps: parsed.coPayBps,
				},
			};
		},
	});

	// READ ONLY проверка покрытия ДМС (< 15 мс, без блокировки клинических CTA 8e)
	defineTenantQuery(app, {
		method: "POST",
		path: "/api/insurance/coverage-check",
		permission: "finance.read",
		authOptions: clinicalAuthOptions,
		bodySchema: dmsCoverageCheckRequestSchema,
		handler: async ({ tx, organizationId, body }) =>
			checkDmsCoverageInTx(tx, organizationId, body),
	});

	defineTenantQuery(app, {
		method: "GET",
		path: "/api/corporate-contracts",
		permission: "finance.read",
		authOptions: clinicalAuthOptions,
		handler: async ({ tx, organizationId }) => {
			const contracts = await listCorporateContractsInTx(tx, organizationId);
			return { contracts };
		},
	});

	defineTenantMutation(app, {
		method: "POST",
		path: "/api/corporate-contracts",
		permission: "finance.write",
		authOptions: {
			requireStaffToken: true,
			allowAdminSecretBypass: true,
		},
		idempotency: "optional_header",
		bodySchema: createCorporateContractSchema,
		handler: async ({ tx, organizationId, body, reply }) => {
			try {
				const result = await createCorporateContractInTx(
					tx,
					organizationId,
					body,
				);
				reply.code(201);
				return result;
			} catch (error) {
				if (error instanceof CorporateContractDomainError) {
					reply.code(error.statusCode);
					return { error: error.errorCode, message: error.message };
				}
				throw error;
			}
		},
	});

	defineTenantMutation(app, {
		method: "POST",
		path: "/api/corporate-contracts/:id/members",
		permission: "finance.write",
		authOptions: {
			requireStaffToken: true,
			allowAdminSecretBypass: true,
		},
		idempotency: "optional_header",
		paramsSchema: contractIdParamsSchema,
		bodySchema: addCorporateContractMemberSchema,
		handler: async ({ tx, organizationId, params, body, reply }) => {
			try {
				const member = await addCorporateContractMemberInTx(
					tx,
					organizationId,
					params.id,
					body,
				);
				reply.code(201);
				return { member };
			} catch (error) {
				if (error instanceof CorporateContractDomainError) {
					reply.code(error.statusCode);
					return { error: error.errorCode, message: error.message };
				}
				throw error;
			}
		},
	});

	defineTenantMutation(app, {
		method: "POST",
		path: "/api/corporate-contracts/:id/settle-copay",
		permission: "finance.write",
		authOptions: {
			requireStaffToken: true,
			allowAdminSecretBypass: true,
		},
		idempotency: "optional_header",
		paramsSchema: contractIdParamsSchema,
		bodySchema: settleCorporateCopaySchema,
		handler: async ({ tx, principal, organizationId, params, body, reply }) => {
			try {
				return await settleCorporateCopayInTx(tx, {
					organizationId,
					contractId: params.id,
					operatorUserId: principal.userId,
					input: body,
				});
			} catch (error) {
				if (error instanceof CorporateContractDomainError) {
					reply.code(error.statusCode);
					return { error: error.errorCode, message: error.message };
				}
				throw error;
			}
		},
	});

	defineTenantMutation(app, {
		method: "POST",
		path: "/api/corporate-contracts/:id/monthly-act",
		permission: "finance.read",
		authOptions: {
			requireStaffToken: true,
			allowAdminSecretBypass: true,
		},
		idempotency: "optional_header",
		paramsSchema: contractIdParamsSchema,
		bodySchema: generateCorporateMonthlyActSchema,
		handler: async ({ tx, organizationId, params, body, reply }) => {
			try {
				return await generateCorporateMonthlyActInTx(
					tx,
					organizationId,
					params.id,
					body,
				);
			} catch (error) {
				if (error instanceof CorporateContractDomainError) {
					reply.code(error.statusCode);
					return { error: error.errorCode, message: error.message };
				}
				throw error;
			}
		},
	});
}
