import { randomUUID } from "node:crypto";
import { and, asc, eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import {
	resolveValidIanaTimeZone,
	rublesToKopecks,
	shiftCalendarDay,
	todayDateKeyInTimeZone,
} from "@dental/shared";
import { defineTenantMutation } from "../../../core/routeFactories.js";
import { dmsGuaranteeLetters, insuranceContracts, patients } from "../../../db/schema.js";
import { FINANCE_CASHBOX_WRITE_PERMISSION } from "../../../security/financeWriteGuard.js";
import { clinicTimeZone } from "../../../services/reports/managerReports/timezone.js";
import {
	INSURANCE_COMPANY_NAME_REQUIRED,
	INSURANCE_CONTRACT_NOT_FOUND,
	INSURER_NAMES,
} from "../constants.js";
import {
	formatGuaranteeLetterResponse,
	formatInsuranceContractResponse,
	isValidUuid,
} from "../guaranteeLetterModules/guaranteeLetterFormatters.js";
import {
	insuranceCreateBodySchema,
	insuranceUpdateBodySchema,
	quickAttachBodySchema,
} from "../types.js";

const POLICY_STAFF_AUTH_OPTIONS = {
	requireStaffToken: true,
} as const;

const contractIdParamsSchema = z.object({
	contractId: z.string(),
});

function readRawCompanyName(body: unknown): unknown {
	if (typeof body !== "object" || body === null || !("companyName" in body)) {
		return undefined;
	}
	return body.companyName;
}

export async function registerPolicyMutationRoutes(app: FastifyInstance) {
	// POST create a new insurance contract
	defineTenantMutation(app, {
		method: "POST",
		path: "/api/insurance/contracts",
		permission: FINANCE_CASHBOX_WRITE_PERMISSION,
		authOptions: POLICY_STAFF_AUTH_OPTIONS,
		idempotency: "optional_header",
		execute: async ({ tx, organizationId: orgId, request, reply }) => {
			if (request.body == null || typeof request.body !== "object" || Array.isArray(request.body)) {
				reply.code(400).send({
					error: "CompanyNameRequired",
					message: INSURANCE_COMPANY_NAME_REQUIRED,
				});
				return;
			}

			const parsedCreate = insuranceCreateBodySchema.safeParse(request.body);
			if (!parsedCreate.success) {
				const rawCompanyName = readRawCompanyName(request.body);
				if (typeof rawCompanyName !== "string" || !rawCompanyName.trim()) {
					reply.code(400).send({
						error: "CompanyNameRequired",
						message: INSURANCE_COMPANY_NAME_REQUIRED,
					});
					return;
				}
				const msg = parsedCreate.error.issues[0]?.message ?? "Проверьте параметры договора ДМС.";
				reply.code(400).send({
					error: "ValidationError",
					message: msg,
					details: parsedCreate.error.issues,
				});
				return;
			}

			const {
				companyName,
				policyNumberMask,
				coverageTherapyPct = 0,
				coverageSurgeryPct = 0,
				coverageOrthoPct = 0,
				coverageHygienePct = 0,
				annualLimitRub,
				annualLimitKopecks,
				patientFranchisePct = 0,
				requiresGuaranteeLetter = true,
			} = parsedCreate.data;

			if (!companyName?.trim()) {
				reply.code(400).send({
					error: "CompanyNameRequired",
					message: INSURANCE_COMPANY_NAME_REQUIRED,
				});
				return;
			}

			// Clamp all coverage values to [0, 100]
			const clamp = (v: number) => Math.min(100, Math.max(0, v));

			const resolvedAnnualLimitKop =
				annualLimitKopecks !== undefined
					? annualLimitKopecks !== null
						? Math.round(Number(annualLimitKopecks))
						: 0
					: annualLimitRub !== undefined
						? rublesToKopecks(annualLimitRub)
						: 0;

			const [created] = await tx
				.insert(insuranceContracts)
				.values({
					organizationId: orgId,
					companyName: companyName.trim(),
					policyNumberMask: policyNumberMask?.trim() ?? null,
					coverageTherapyPct: clamp(coverageTherapyPct),
					coverageSurgeryPct: clamp(coverageSurgeryPct),
					coverageOrthoPct: clamp(coverageOrthoPct),
					coverageHygienePct: clamp(coverageHygienePct),
					annualLimitKopecks: BigInt(Math.round(Number(resolvedAnnualLimitKop))),
					patientFranchisePct: clamp(patientFranchisePct),
					requiresGuaranteeLetter,
					isActive: true,
				})
				.returning();

			if (!created) {
				reply.code(500).send({
					error: "ContractNotSaved",
					message:
						"Договор ДМС не сохранён: сервер не подтвердил запись. Введённое осталось на экране — не закрывайте окно, повторите сохранение, а если снова не выйдет, сообщите администратору клиники.",
				});
				return;
			}

			reply.code(201);
			return formatInsuranceContractResponse(created);
		},
	});

	// PUT update an existing insurance contract
	defineTenantMutation(app, {
		method: "PUT",
		path: "/api/insurance/contracts/:contractId",
		permission: FINANCE_CASHBOX_WRITE_PERMISSION,
		authOptions: POLICY_STAFF_AUTH_OPTIONS,
		idempotency: "optional_header",
		paramsSchema: contractIdParamsSchema,
		execute: async ({ tx, organizationId: orgId, params, request, reply }) => {
			const { contractId } = params;
			if (!isValidUuid(contractId)) {
				reply.code(400).send({
					error: "ValidationError",
					message: "Параметр contractId должен быть валидным UUID.",
				});
				return;
			}

			if (request.body == null || typeof request.body !== "object" || Array.isArray(request.body)) {
				reply.code(400).send({
					error: "CompanyNameRequired",
					message: INSURANCE_COMPANY_NAME_REQUIRED,
				});
				return;
			}

			const parsedUpdate = insuranceUpdateBodySchema.safeParse(request.body);
			if (!parsedUpdate.success) {
				if (parsedUpdate.error.issues.some((issue) => issue.path[0] === "companyName")) {
					reply.code(400).send({
						error: "CompanyNameRequired",
						message: INSURANCE_COMPANY_NAME_REQUIRED,
					});
					return;
				}
				const msg = parsedUpdate.error.issues[0]?.message ?? "Проверьте параметры обновления договора ДМС.";
				reply.code(400).send({
					error: "ValidationError",
					message: msg,
					details: parsedUpdate.error.issues,
				});
				return;
			}
			const {
				companyName,
				policyNumberMask,
				coverageTherapyPct,
				coverageSurgeryPct,
				coverageOrthoPct,
				coverageHygienePct,
				annualLimitRub,
				annualLimitKopecks,
				patientFranchisePct,
				requiresGuaranteeLetter,
				isActive,
			} = parsedUpdate.data;

			if (companyName !== undefined && !companyName.trim()) {
				reply.code(400).send({
					error: "CompanyNameRequired",
					message: INSURANCE_COMPANY_NAME_REQUIRED,
				});
				return;
			}

			const clamp = (v: number) => Math.min(100, Math.max(0, v));

			const [existing] = await tx
				.select({ id: insuranceContracts.id })
				.from(insuranceContracts)
				.where(
					and(
						eq(insuranceContracts.id, contractId),
						eq(insuranceContracts.organizationId, orgId),
					),
				)
				.orderBy(asc(insuranceContracts.id))
				.for("update")
				.limit(1);

			if (!existing) {
				reply.code(404).send({ error: "ContractNotFound", message: INSURANCE_CONTRACT_NOT_FOUND });
				return;
			}

			const [updated] = await tx
				.update(insuranceContracts)
				.set({
					...(companyName !== undefined && { companyName: companyName.trim() }),
					...(policyNumberMask !== undefined && {
						policyNumberMask: policyNumberMask.trim() || null,
					}),
					...(coverageTherapyPct !== undefined && {
						coverageTherapyPct: clamp(coverageTherapyPct),
					}),
					...(coverageSurgeryPct !== undefined && {
						coverageSurgeryPct: clamp(coverageSurgeryPct),
					}),
					...(coverageOrthoPct !== undefined && {
						coverageOrthoPct: clamp(coverageOrthoPct),
					}),
					...(coverageHygienePct !== undefined && {
						coverageHygienePct: clamp(coverageHygienePct),
					}),
					...(annualLimitKopecks !== undefined
						? {
								annualLimitKopecks: annualLimitKopecks !== null ? BigInt(Math.round(Number(annualLimitKopecks))) : 0n,
							}
						: annualLimitRub !== undefined
							? {
									annualLimitKopecks: annualLimitRub !== null ? BigInt(rublesToKopecks(annualLimitRub)) : 0n,
								}
							: {}),
					...(patientFranchisePct !== undefined && {
						patientFranchisePct: clamp(patientFranchisePct),
					}),
					...(requiresGuaranteeLetter !== undefined && {
						requiresGuaranteeLetter,
					}),
					...(isActive !== undefined && { isActive }),
				})
				.where(
					and(
						eq(insuranceContracts.id, contractId),
						eq(insuranceContracts.organizationId, orgId),
					),
				)
				.returning();

			if (!updated) {
				reply.code(500).send({
					error: "ContractNotSaved",
					message:
						"Изменения договора ДМС не сохранены: сервер не подтвердил запись. Введённое осталось на экране — не закрывайте окно, повторите сохранение, а если снова не выйдет, сообщите администратору клиники.",
				});
				return;
			}

			return formatInsuranceContractResponse(updated);
		},
	});

	// DELETE (soft-delete / deactivate) an insurance contract
	defineTenantMutation(app, {
		method: "DELETE",
		path: "/api/insurance/contracts/:contractId",
		permission: FINANCE_CASHBOX_WRITE_PERMISSION,
		authOptions: POLICY_STAFF_AUTH_OPTIONS,
		idempotency: "optional_header",
		paramsSchema: contractIdParamsSchema,
		execute: async ({ tx, organizationId: orgId, params, reply }) => {
			const { contractId } = params;
			if (!isValidUuid(contractId)) {
				reply.code(400).send({
					error: "ValidationError",
					message: "Параметр contractId должен быть валидным UUID.",
				});
				return;
			}

			const [existing] = await tx
				.select({ id: insuranceContracts.id })
				.from(insuranceContracts)
				.where(
					and(
						eq(insuranceContracts.id, contractId),
						eq(insuranceContracts.organizationId, orgId),
					),
				)
				.orderBy(asc(insuranceContracts.id))
				.for("update")
				.limit(1);

			if (!existing) {
				reply.code(404).send({ error: "ContractNotFound", message: INSURANCE_CONTRACT_NOT_FOUND });
				return;
			}

			const [deactivated] = await tx
				.update(insuranceContracts)
				.set({ isActive: false })
				.where(
					and(
						eq(insuranceContracts.id, contractId),
						eq(insuranceContracts.organizationId, orgId),
					),
				)
				.returning({ id: insuranceContracts.id });

			if (!deactivated) {
				reply.code(404).send({ error: "ContractNotFound", message: INSURANCE_CONTRACT_NOT_FOUND });
				return;
			}

			return { success: true };
		},
	});

	/**
	 * Экспресс-прикрепление номера полиса ДМС и страховой компании (СОГАЗ, Ингосстрах, РЕСО, АльфаСтрахование)
	 * без лишних обязательных полей.
	 */
	defineTenantMutation(app, {
		method: "POST",
		path: "/api/insurance/quick-attach",
		permission: FINANCE_CASHBOX_WRITE_PERMISSION,
		authOptions: POLICY_STAFF_AUTH_OPTIONS,
		idempotency: "optional_header",
		execute: async ({ tx, organizationId: orgId, request, reply }) => {
			const parsed = quickAttachBodySchema.safeParse(request.body);
			if (!parsed.success) {
				reply.code(400).send({
					error: "ValidationError",
					message: "Укажите пациента, страховую компанию и номер полиса ДМС.",
					details: parsed.error.issues,
				});
				return;
			}
			const body = parsed.data;
			if (!body.policyNumber.trim()) {
				reply.code(400).send({
					error: "ValidationError",
					message: "Укажите пациента, страховую компанию и номер полиса ДМС.",
				});
				return;
			}

			const insurerName = INSURER_NAMES[body.insurerKey] || "";

			const maxCoverageKop =
				body.maxCoverageKopecks ??
				body.limitKopecks ??
				(body.maxCoverageRub && body.maxCoverageRub > 0 ? rublesToKopecks(body.maxCoverageRub) : 0);
			const letterCode = randomUUID().slice(0, 8).toUpperCase();
			const letterNumber = body.isEmergency
				? `ЭКСТРЕННО-${letterCode}`
				: `ДМС-${letterCode}`;

			const clinicTz = resolveValidIanaTimeZone(await clinicTimeZone(orgId, tx));
			const todayIso = todayDateKeyInTimeZone(clinicTz);
			const oneYearLaterIso = shiftCalendarDay(todayIso, 365);

			// Mandate 8z: BOLA/IDOR protection - verify patient belongs to current clinic organization
			const [patient] = await tx
				.select({
					id: patients.id,
					fullName: patients.fullName,
					birthDate: patients.birthDate,
				})
				.from(patients)
				.where(
					and(
						eq(patients.id, body.patientId),
						eq(patients.organizationId, orgId),
					),
				)
				.limit(1);

			if (!patient) {
				reply.code(404).send({
					error: "PatientNotFound",
					message: "Пациент не найден в текущей клинике",
				});
				return;
			}

			const [inserted] = await tx
				.insert(dmsGuaranteeLetters)
				.values({
					organizationId: orgId,
					patientId: body.patientId,
					patientFullName: body.patientFullName?.trim() || patient.fullName,
					patientBirthDate: body.patientBirthDate || patient.birthDate || null,
					policyNumber: body.policyNumber.trim(),
					insurerKey: body.insurerKey,
					insurerName,
					letterNumber,
					issueDate: todayIso,
					validFrom: todayIso,
					validUntil: oneYearLaterIso,
					maxCoverageKopecks: BigInt(Math.round(Number(maxCoverageKop))),
					usedAmountKopecks: 0n,
					franchisePct: 0,
					franchiseType: "percent",
					franchiseFixedKopecks: 0n,
					programExclusions: [],
					approvedServiceCodes: [],
					approvedTeethFdi: [],
					approvedDiagnosisCodes: [],
					curatorFullName: null,
					curatorPhone: null,
					notes: body.isEmergency
						? "Экстренный приём (острая боль). Требуется досылка гарантийного письма ДМС."
						: maxCoverageKop <= 0
							? "Экспресс-прикрепление полиса ДМС. Укажите лимит покрытия вручную перед активацией."
							: "Экспресс-прикрепление полиса ДМС",
					status: body.isEmergency
						? "pending_letter"
						: maxCoverageKop > 0
							? "active"
							: "draft",
				})
				.returning();

			if (!inserted) {
				reply.code(500).send({
					error: "LetterNotSaved",
					message: "Не удалось прикрепить полис ДМС в базе данных.",
				});
				return;
			}

			reply.code(201);
			return {
				success: true,
				letter: formatGuaranteeLetterResponse(inserted, todayIso),
				...(body.isEmergency ? { warning: "Требуется досылка гарантийного письма ДМС" } : {}),
			};
		},
	});
}
