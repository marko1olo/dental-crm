import { randomUUID } from "node:crypto";
import {
	calculateDmsGuaranteeSplit,
	kopecksToRubles,
	resolveValidIanaTimeZone,
	rublesToKopecks,
	shiftCalendarDay,
	todayDateKeyInTimeZone,
	type DmsGuaranteeLetter,
} from "@dental/shared";
import { and, asc, eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import {
	defineTenantMutation,
	defineTenantQuery,
} from "../../core/routeFactories.js";
import { dmsGuaranteeLetters, insuranceContracts, patients } from "../../db/schema.js";
import { clinicTimeZone } from "../../services/reports/managerReports/timezone.js";
import { INSURER_NAMES } from "./constants.js";
import { resolveDbKopecks } from "./guaranteeLetterModules/guaranteeLetterFormatters.js";
import {
	preAuthRequestBodySchema,
	splitInvoiceBodySchema,
	transitionStatusBodySchema,
} from "./types.js";

const INSURANCE_READ_AUTH = {
	allowClinicTokenWithoutStaff: false,
	requireStaffToken: true,
} as const;

const INSURANCE_WRITE_AUTH = {
	allowClinicTokenWithoutStaff: false,
	requireStaffToken: true,
} as const;

function toStringArray(value: unknown): string[] {
	return Array.isArray(value)
		? value.filter((item): item is string => typeof item === "string")
		: [];
}

function parseFranchiseType(value: unknown): "percent" | "fixed_rub" {
	return value === "fixed_rub" ? "fixed_rub" : "percent";
}

function parseGuaranteeLetterStatus(value: unknown): DmsGuaranteeLetter["status"] {
	if (
		value === "active" ||
		value === "pending_approval" ||
		value === "pending_letter" ||
		value === "draft" ||
		value === "approved" ||
		value === "paid" ||
		value === "billed" ||
		value === "exhausted" ||
		value === "expired" ||
		value === "cancelled"
	) {
		return value;
	}
	return "active";
}

const ALLOWED_LETTER_TRANSITIONS: Readonly<
	Record<DmsGuaranteeLetter["status"], ReadonlyArray<DmsGuaranteeLetter["status"]>>
> = {
	draft: ["pending_letter", "pending_approval", "active", "cancelled"],
	pending_letter: ["draft", "pending_approval", "active", "expired", "cancelled"],
	pending_approval: ["draft", "approved", "active", "expired", "cancelled"],
	approved: ["active", "exhausted", "billed", "expired", "cancelled"],
	active: ["pending_approval", "exhausted", "billed", "paid", "expired", "cancelled"],
	exhausted: ["billed", "paid", "expired", "cancelled"],
	billed: ["paid", "expired", "cancelled"],
	expired: ["billed", "paid", "cancelled"],
	paid: [],
	cancelled: [],
};

function canTransitionLetterStatus(
	from: DmsGuaranteeLetter["status"],
	to: DmsGuaranteeLetter["status"],
): boolean {
	if (from === to) return true;
	return ALLOWED_LETTER_TRANSITIONS[from].includes(to);
}

export async function registerClaimApprovalRoutes(app: FastifyInstance) {
	// POST /api/insurance/split-invoice: calculate exact split between DMS share and patient co-pay
	defineTenantQuery(app, {
		method: "POST",
		path: "/api/insurance/split-invoice",
		permission: { anyOf: ["patients.read", "finance.read", "clinical.read"] },
		authOptions: INSURANCE_READ_AUTH,
		handler: async ({ tx, organizationId: orgId, request, reply }) => {
			const parsed = splitInvoiceBodySchema.safeParse(request.body);
			if (!parsed.success) {
				const msg = parsed.error.issues[0]?.message ?? "Проверьте перечень услуг для разделения счёта.";
				return reply.code(400).send({
					error: "ValidationError",
					message: msg,
					details: parsed.error.issues,
				});
			}

			const { letterId, contractId, visitDate, items } = parsed.data;

			const clinicTz = resolveValidIanaTimeZone(await clinicTimeZone(orgId, tx));
			let letter: DmsGuaranteeLetter | null = null;
			if (letterId) {
				const [foundLetter] = await tx
					.select()
					.from(dmsGuaranteeLetters)
					.where(
						and(
							eq(dmsGuaranteeLetters.id, letterId),
							eq(dmsGuaranteeLetters.organizationId, orgId),
						),
					)
					.limit(1);

				if (foundLetter) {
					const maxCoverageKop = resolveDbKopecks(foundLetter.maxCoverageKopecks, null);
					const usedAmountKop = resolveDbKopecks(foundLetter.usedAmountKopecks, null);
					const franchiseFixedKop = resolveDbKopecks(foundLetter.franchiseFixedKopecks, null);
					const approvedServiceCodes = toStringArray(foundLetter.approvedServiceCodes);
					const approvedDiagnosisCodes = toStringArray(foundLetter.approvedDiagnosisCodes);
					letter = {
						id: foundLetter.id,
						organizationId: foundLetter.organizationId,
						contractId: foundLetter.contractId,
						patientId: foundLetter.patientId,
						patientFullName: foundLetter.patientFullName,
						patientBirthDate: foundLetter.patientBirthDate,
						policyNumber: foundLetter.policyNumber,
						insurerKey: foundLetter.insurerKey,
						insurerName: foundLetter.insurerName,
						letterNumber: foundLetter.letterNumber,
						issueDate: foundLetter.issueDate,
						validFrom: foundLetter.validFrom,
						validUntil: foundLetter.validUntil,
						maxCoverageRub: kopecksToRubles(maxCoverageKop),
						usedAmountRub: kopecksToRubles(usedAmountKop),
						franchisePct: Number(foundLetter.franchisePct),
						franchiseType: parseFranchiseType(foundLetter.franchiseType),
						franchiseFixedRub: kopecksToRubles(franchiseFixedKop),
						programExclusions: toStringArray(foundLetter.programExclusions),
						approvedServiceCodes,
						approvedServiceCodes804n: approvedServiceCodes,
						approvedTeethFdi: toStringArray(foundLetter.approvedTeethFdi),
						approvedDiagnosisCodes,
						approvedDiagnosisMkb10: approvedDiagnosisCodes,
						curatorFullName: foundLetter.curatorFullName,
						curatorPhone: foundLetter.curatorPhone,
						notes: foundLetter.notes,
						status: parseGuaranteeLetterStatus(foundLetter.status),
						createdAt: foundLetter.createdAt.toISOString(),
						updatedAt: foundLetter.updatedAt.toISOString(),
					};
				}
			}

			let contract: {
				coverageTherapyPct: number;
				coverageSurgeryPct: number;
				coverageOrthoPct: number;
				coverageHygienePct: number;
				annualLimitRub: number | null;
			} | null = null;

			if (contractId) {
				const [found] = await tx
					.select()
					.from(insuranceContracts)
					.where(
						and(
							eq(insuranceContracts.id, contractId),
							eq(insuranceContracts.organizationId, orgId),
						),
					)
					.limit(1);

				if (found && found.isActive) {
					const annualLimitKop = found.annualLimitKopecks != null ? Number(found.annualLimitKopecks) : null;
					contract = {
						coverageTherapyPct: Number(found.coverageTherapyPct),
						coverageSurgeryPct: Number(found.coverageSurgeryPct),
						coverageOrthoPct: Number(found.coverageOrthoPct),
						coverageHygienePct: Number(found.coverageHygienePct),
						annualLimitRub: annualLimitKop != null ? kopecksToRubles(annualLimitKop) : null,
					};
				}
			}

			const splitResult = calculateDmsGuaranteeSplit(letter, items, {
				visitDate: visitDate || todayDateKeyInTimeZone(clinicTz),
				contract,
				isEmergency: parsed.data.isEmergency,
				hasAcutePain: parsed.data.hasAcutePain,
			});

			return reply.code(200).send(splitResult);
		},
	});

	// POST /api/insurance/claims/transition-status: atomically transition guarantee letter state in PostgreSQL
	defineTenantMutation(app, {
		method: "POST",
		path: "/api/insurance/claims/transition-status",
		permission: { anyOf: ["finance.write", "clinical.write"] },
		authOptions: INSURANCE_WRITE_AUTH,
		idempotency: "optional_header",
		handler: async ({ tx, organizationId: orgId, request, reply }) => {
			const parsed = transitionStatusBodySchema.safeParse(request.body);
			if (!parsed.success) {
				const msg = parsed.error.issues[0]?.message ?? "Проверьте параметры перехода статуса гарантийного письма.";
				return reply.code(400).send({
					error: "ValidationError",
					message: msg,
					details: parsed.error.issues,
				});
			}

			const { letterId, status, notes, resolutionReason } = parsed.data;

			const [letter] = await tx
				.select()
				.from(dmsGuaranteeLetters)
				.where(
					and(
						eq(dmsGuaranteeLetters.id, letterId),
						eq(dmsGuaranteeLetters.organizationId, orgId),
					),
				)
				.orderBy(asc(dmsGuaranteeLetters.id))
				.for("update")
				.limit(1);

			if (!letter) {
				return reply.code(404).send({
					error: "LetterNotFound",
					message: "Гарантийное письмо не найдено в вашей клинике.",
				});
			}

			const currentStatus = parseGuaranteeLetterStatus(letter.status);
			if (!canTransitionLetterStatus(currentStatus, status)) {
				return reply.code(409).send({
					error: "InvalidStatusTransition",
					message: `Нельзя перевести гарантийное письмо из статуса "${currentStatus}" в "${status}".`,
				});
			}

			let updatedNotes = letter.notes || "";
			if (resolutionReason) {
				const clinicTz = resolveValidIanaTimeZone(await clinicTimeZone(orgId, tx));
				const timestamp = new Intl.DateTimeFormat("ru-RU", {
					timeZone: clinicTz,
					dateStyle: "short",
					timeStyle: "medium",
				}).format(new Date());
				updatedNotes = updatedNotes
					? `${updatedNotes}\n[${timestamp}] Смена статуса на "${status}": ${resolutionReason}`
					: `[${timestamp}] Смена статуса на "${status}": ${resolutionReason}`;
			}
			if (notes) {
				updatedNotes = updatedNotes ? `${updatedNotes}\n${notes}` : notes;
			}

			const [updated] = await tx
				.update(dmsGuaranteeLetters)
				.set({
					status,
					notes: updatedNotes,
					updatedAt: new Date(),
				})
				.where(
					and(
						eq(dmsGuaranteeLetters.id, letterId),
						eq(dmsGuaranteeLetters.organizationId, orgId),
					),
				)
				.returning();

			if (!updated) {
				return reply.code(404).send({
					error: "guarantee_letter_not_found",
					message: "Гарантийное письмо не найдено или не принадлежит организации",
				});
			}

			return reply.code(200).send({
				success: true,
				letterId: updated.id,
				status: updated.status,
				notes: updated.notes,
				updatedAt: updated.updatedAt.toISOString(),
			});
		},
	});

	// POST /api/insurance/pre-auth/request: record or dispatch pre-authorization request to insurance curator
	defineTenantMutation(app, {
		method: "POST",
		path: "/api/insurance/pre-auth/request",
		permission: { anyOf: ["finance.write", "clinical.write"] },
		authOptions: INSURANCE_WRITE_AUTH,
		idempotency: "optional_header",
		handler: async ({ tx, organizationId: orgId, request, reply }) => {
			const parsed = preAuthRequestBodySchema.safeParse(request.body);
			if (!parsed.success) {
				const msg = parsed.error.issues[0]?.message ?? "Проверьте данные запроса на предварительное согласование.";
				return reply.code(400).send({
					error: "ValidationError",
					message: msg,
					details: parsed.error.issues,
				});
			}

			const d = parsed.data;

			if (d.letterId) {
				const targetLetterId = d.letterId;
				const [existing] = await tx
					.select()
					.from(dmsGuaranteeLetters)
					.where(
						and(
							eq(dmsGuaranteeLetters.id, targetLetterId),
							eq(dmsGuaranteeLetters.organizationId, orgId),
						),
					)
					.orderBy(asc(dmsGuaranteeLetters.id))
					.for("update")
					.limit(1);

				if (!existing) {
					return reply.code(404).send({
						error: "LetterNotFound",
						message: "Гарантийное письмо для согласования не найдено.",
					});
				}
				const existingStatus = parseGuaranteeLetterStatus(existing.status);
				if (!canTransitionLetterStatus(existingStatus, "pending_approval")) {
					return reply.code(409).send({
						error: "InvalidStatusTransition",
						message: `Нельзя отправить на согласование письмо в статусе "${existingStatus}".`,
					});
				}

				const updatePayload: Partial<typeof dmsGuaranteeLetters.$inferInsert> = {
					status: "pending_approval",
					updatedAt: new Date(),
				};
				if (d.curatorFullName) updatePayload.curatorFullName = d.curatorFullName.trim();
				if (d.curatorPhone) updatePayload.curatorPhone = d.curatorPhone.trim();
				if (d.serviceCodes && d.serviceCodes.length > 0) updatePayload.approvedServiceCodes = d.serviceCodes;
				if (d.teethFdi && d.teethFdi.length > 0) updatePayload.approvedTeethFdi = d.teethFdi;
				if (d.diagnosisCodes && d.diagnosisCodes.length > 0) updatePayload.approvedDiagnosisCodes = d.diagnosisCodes;
				if (d.notes) {
					const existingNotes = existing.notes ? `${existing.notes}\n` : "";
					updatePayload.notes = `${existingNotes}[Запрос согласования] ${d.notes}`;
				}

				const [updated] = await tx
					.update(dmsGuaranteeLetters)
					.set(updatePayload)
					.where(
						and(
							eq(dmsGuaranteeLetters.id, targetLetterId),
							eq(dmsGuaranteeLetters.organizationId, orgId),
						),
					)
					.returning();

				if (!updated) {
					return reply.code(404).send({
						error: "guarantee_letter_not_found",
						message: "Гарантийное письмо не найдено или не принадлежит организации",
					});
				}

				return reply.code(200).send({
					success: true,
					letterId: updated.id,
					status: updated.status,
					curatorFullName: updated.curatorFullName,
					curatorPhone: updated.curatorPhone,
					message: "Запрос на предварительное согласование отправлен куратору страховой компании.",
				});
			}

			const clinicTz = resolveValidIanaTimeZone(await clinicTimeZone(orgId, tx));
			const todayIso = todayDateKeyInTimeZone(clinicTz);
			const nextMonthIso = shiftCalendarDay(todayIso, 30);

			// Mandate 8z/8bd: BOLA/IDOR protection - verify patient belongs to current clinic organization
			const [patientRecord] = await tx
				.select({
					id: patients.id,
					fullName: patients.fullName,
					birthDate: patients.birthDate,
				})
				.from(patients)
				.where(
					and(
						eq(patients.id, d.patientId),
						eq(patients.organizationId, orgId),
					),
				)
				.limit(1);

			if (!patientRecord) {
				return reply.code(404).send({
					error: "PatientNotFound",
					message: "Пациент не найден в вашей клинике.",
				});
			}

			let contractCompanyName = "";
			if (d.contractId) {
				const [contractRecord] = await tx
					.select({
						id: insuranceContracts.id,
						companyName: insuranceContracts.companyName,
					})
					.from(insuranceContracts)
					.where(
						and(
							eq(insuranceContracts.id, d.contractId),
							eq(insuranceContracts.organizationId, orgId),
						),
					)
					.limit(1);

				if (!contractRecord) {
					return reply.code(404).send({
						error: "ContractNotFound",
						message: "Договор ДМС не найден в вашей клинике.",
					});
				}
				contractCompanyName = contractRecord.companyName;
			}

			const estimatedCostKop =
				d.estimatedCostKopecks ??
				(d.estimatedCostRub !== undefined ? rublesToKopecks(d.estimatedCostRub) : 0);
			const resolvedInsurerName =
				d.insurerName?.trim() ||
				(d.insurerKey ? INSURER_NAMES[d.insurerKey] || "" : "") ||
				contractCompanyName;

			const [created] = await tx
				.insert(dmsGuaranteeLetters)
				.values({
					organizationId: orgId,
					contractId: d.contractId ?? null,
					patientId: d.patientId,
					patientFullName: d.patientFullName?.trim() || patientRecord.fullName,
					patientBirthDate: d.patientBirthDate ?? patientRecord.birthDate ?? null,
					policyNumber: d.policyNumber?.trim() || "",
					insurerKey: d.insurerKey || "custom",
					insurerName: resolvedInsurerName,
					letterNumber: `REQ-${randomUUID().slice(0, 8).toUpperCase()}`,
					issueDate: todayIso,
					validFrom: todayIso,
					validUntil: nextMonthIso,
					maxCoverageKopecks: BigInt(Math.round(Number(estimatedCostKop))),
					usedAmountKopecks: 0n,
					franchisePct: 0,
					franchiseType: "percent",
					franchiseFixedKopecks: 0n,
					programExclusions: [],
					approvedServiceCodes: d.serviceCodes ?? [],
					approvedTeethFdi: d.teethFdi ?? [],
					approvedDiagnosisCodes: d.diagnosisCodes ?? [],
					curatorFullName: d.curatorFullName?.trim() ?? null,
					curatorPhone: d.curatorPhone?.trim() ?? null,
					notes: d.notes ? `[Предварительное согласование] ${d.notes}` : "Запрос на предварительное согласование",
					status: "pending_approval",
				})
				.returning();

			if (!created) {
				return reply.code(500).send({
					error: "guarantee_letter_creation_failed",
					message: "Не удалось создать гарантийное письмо",
				});
			}

			return reply.code(201).send({
				success: true,
				letterId: created.id,
				status: created.status,
				estimatedCostKopecks: estimatedCostKop,
				curatorFullName: created.curatorFullName,
				curatorPhone: created.curatorPhone,
				message: "Создан запрос на предварительное согласование со статусом ожидания ответа куратора.",
			});
		},
	});
}
