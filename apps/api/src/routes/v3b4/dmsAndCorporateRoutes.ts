import {
	addCorporateContractMemberSchema,
	computePayloadHash,
	createCorporateContractSchema,
	dmsCoverageCheckRequestSchema,
	generateCorporateMonthlyActSchema,
	parseDmsGuaranteeDocumentSchema,
	settleCorporateCopaySchema,
} from "@dental/shared";
import { and, asc, eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import {
	defineStreamRoute,
	defineTenantMutation,
	defineTenantQuery,
} from "../../core/routeFactories.js";
import { safeJsonStringify } from "../../core/safeJson.js";
import { idempotencyKeys } from "../../db/schema/idempotency.js";
import {
	extractIdempotencyKey,
	isValidUuid,
} from "../../plugins/idempotencyModules/idempotencyHeaderParser.js";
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
	DmsGuaranteeParserError,
	parseDmsGuaranteeDocumentContent,
	persistParsedDmsGuaranteeInTx,
} from "../../services/insurance/dmsGuaranteeParserService.js";
import { clinicTimeZone } from "../../services/reports/managerReports/timezone.js";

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
	} as const;

	// Разбор документа гарантийного письма ДМС строго ВНЕ PG-транзакции + короткая TX записи
	defineStreamRoute(app, {
		method: "POST",
		path: "/api/insurance/guarantee-letters/parse-document",
		permission: "finance.write",
		authOptions: {
			requireStaffToken: true,
		},
		bodySchema: parseDmsGuaranteeDocumentSchema,
		handler: async ({ organizationId, body, runReadTx, runWriteTx, request, reply }) => {
			if (!organizationId) {
				reply.code(401);
				return { error: "AuthRequired", message: "Требуется авторизация." };
			}

			const idempotencyKey = extractIdempotencyKey(request);
			if (idempotencyKey) {
				if (!isValidUuid(idempotencyKey)) {
					reply.code(400);
					return {
						error: "ValidationError",
						message: "Заголовок Idempotency-Key должен быть корректным UUID/UUIDv7.",
					};
				}
				reply.header("Idempotency-Key", idempotencyKey);
			}
			const payloadHash = idempotencyKey
				? computePayloadHash(body)
				: null;

			const tz = await runReadTx((tx) => clinicTimeZone(organizationId, tx));

			// Шаг 1: Чистый разбор текста/XML/PDF строго БЕЗ открытой PG TX
			const parsed = parseDmsGuaranteeDocumentContent(body, tz);

			// Шаг 2: Короткая транзакция записи в dms_guarantee_letters + dms_coverage_rules
			try {
				const outcome = await runWriteTx(async (tx) => {
					if (idempotencyKey && payloadHash) {
						const idempotencyKeyRecord = await tx
							.insert(idempotencyKeys)
							.values({
								clinicId: organizationId,
								key: idempotencyKey,
								status: "in_flight",
								payloadHash,
							})
							.onConflictDoNothing({
								target: [idempotencyKeys.clinicId, idempotencyKeys.key],
							})
							.returning({ key: idempotencyKeys.key });

						if (idempotencyKeyRecord.length === 0) {
							const [existingKey] = await tx
								.select()
								.from(idempotencyKeys)
								.where(
									and(
										eq(idempotencyKeys.clinicId, organizationId),
										eq(idempotencyKeys.key, idempotencyKey),
									),
								)
								.orderBy(asc(idempotencyKeys.id))
								.for("update")
								.limit(1);

							if (existingKey && existingKey.status === "completed" && existingKey.responseBody) {
								if (existingKey.payloadHash && existingKey.payloadHash !== payloadHash) {
									return { kind: "conflict" as const };
								}
								return {
									kind: "replay" as const,
									statusCode: existingKey.responseCode,
									body: existingKey.responseBody,
								};
							}
							if (existingKey && existingKey.status === "in_flight") {
								return { kind: "in_flight" as const };
							}
							if (existingKey && existingKey.status === "failed") {
								await tx
									.update(idempotencyKeys)
									.set({
										status: "in_flight",
										payloadHash,
										responseBody: null,
										lockedAt: new Date(),
									})
									.where(
										and(
											eq(idempotencyKeys.clinicId, organizationId),
											eq(idempotencyKeys.key, idempotencyKey),
										),
									);
							}
							if (!existingKey) {
								await tx.insert(idempotencyKeys).values({
									clinicId: organizationId,
									key: idempotencyKey,
									status: "in_flight",
									payloadHash,
								});
							}
						}
					}

					const saved = await persistParsedDmsGuaranteeInTx(tx, {
						organizationId,
						patientId: body.patientId,
						insuranceContractId: body.insuranceContractId,
						parsed,
					});

					if (!saved) {
						if (idempotencyKey) {
							await tx
								.delete(idempotencyKeys)
								.where(
									and(
										eq(idempotencyKeys.clinicId, organizationId),
										eq(idempotencyKeys.key, idempotencyKey),
									),
								);
						}
						return { kind: "not_found" as const };
					}

					const responsePayload = {
						letter: saved.letter,
						rules: saved.rules,
						parsedSummary: {
							letterNumber: parsed.letterNumber,
							policyNumber: parsed.policyNumber,
							insurerName: parsed.insurerName,
							maxCoverageKopecks: parsed.maxCoverageKopecks,
							needsManualLimit: parsed.needsManualLimit,
							coPayBps: parsed.coPayBps,
							warnings: parsed.warnings,
						},
					};
					const serializablePayload: Record<string, unknown> = JSON.parse(
						safeJsonStringify(responsePayload),
					);

					if (idempotencyKey && payloadHash) {
						await tx
							.update(idempotencyKeys)
							.set({
								status: "completed",
								payloadHash,
								responseCode: 201,
								responseBody: serializablePayload,
							})
							.where(
								and(
									eq(idempotencyKeys.clinicId, organizationId),
									eq(idempotencyKeys.key, idempotencyKey),
								),
							);
					}

					return { kind: "created" as const, body: serializablePayload };
				});

				if (outcome.kind === "conflict") {
					reply.code(409);
					return {
						error: "IdempotencyPayloadMismatch",
						message: "Ключ Idempotency-Key уже использован с другими данными документа.",
					};
				}
				if (outcome.kind === "in_flight") {
					reply.header("Retry-After", "1");
					reply.code(409);
					return {
						error: "IdempotencyInFlight",
						message: "Запрос с таким ключом Idempotency-Key ещё выполняется. Повторите попытку через секунду.",
					};
				}
				if (outcome.kind === "replay") {
					reply.header("idempotency-replayed", "true");
					reply.code(outcome.statusCode);
					return outcome.body;
				}
				if (outcome.kind === "not_found") {
					reply.code(404);
					return {
						error: "PatientNotFound",
						message: "Пациент для привязки гарантийного письма не найден.",
					};
				}

				reply.code(201);
				return outcome.body;
			} catch (error) {
				if (error instanceof DmsGuaranteeParserError) {
					reply.code(error.statusCode);
					return { error: error.code, message: error.message };
				}
				throw error;
			}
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
		permission: "finance.write",
		authOptions: {
			requireStaffToken: true,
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
