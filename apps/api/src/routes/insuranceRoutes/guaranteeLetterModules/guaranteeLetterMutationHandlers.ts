import {
	dmsGuaranteeLetterCreateSchema,
	dmsGuaranteeLetterUpdateSchema,
	rublesToKopecks,
} from "@dental/shared";
import { resolveClinicTimeZone } from "@dental/shared/time/clinicTime";
import { and, asc, eq } from "drizzle-orm";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { defineTenantMutation } from "../../../core/routeFactories.js";
import type { TenantDb } from "../../../db/client.js";
import { withTenantWriteCtx } from "../../../db/rls.js";
import { dmsGuaranteeLetters, insuranceContracts, patients } from "../../../db/schema.js";
import { FINANCE_CASHBOX_WRITE_PERMISSION } from "../../../security/financeWriteGuard.js";
import { requireVerifiedPrincipal } from "../../../security/unifiedAuthPerimeter.js";
import { clinicTimeZone } from "../../../services/reports/managerReports/timezone.js";
import {
	formatGuaranteeLetterResponse,
	isValidUuid,
	resolveDbKopecks,
} from "./guaranteeLetterFormatters.js";

const LETTER_STAFF_AUTH_OPTIONS = {
	requireStaffToken: true,
} as const;

const letterIdParamsSchema = z.object({
	letterId: z.string(),
});

async function executeCreateGuaranteeLetter(
	tx: TenantDb,
	orgId: string,
	rawBody: unknown,
	reply: FastifyReply,
): Promise<unknown> {
	const parsed = dmsGuaranteeLetterCreateSchema.safeParse(rawBody);
	if (!parsed.success) {
		const msg = parsed.error.issues[0]?.message ?? "Проверьте правильность заполнения гарантийного письма.";
		reply.code(400).send({
			error: "ValidationError",
			message: msg,
			details: parsed.error.issues,
		});
		return;
	}

	const data = parsed.data;
	const effectiveMaxKopNum =
		data.maxCoverageKopecks && data.maxCoverageKopecks > 0
			? data.maxCoverageKopecks
			: data.limitKopecks && data.limitKopecks > 0
				? data.limitKopecks
				: rublesToKopecks(data.maxCoverageRub ?? 0);

	if (effectiveMaxKopNum <= 0) {
		reply.code(400).send({
			error: "InvalidLimit",
			message: "Лимит покрытия по гарантийному письму должен быть больше 0 ₽.",
		});
		return;
	}

	const effectiveMaxKop = effectiveMaxKopNum;

	const effectiveUsedKopNum =
		data.usedAmountKopecks !== undefined && data.usedAmountKopecks !== null
			? data.usedAmountKopecks
			: data.usedKopecks !== undefined && data.usedKopecks !== null
				? data.usedKopecks
				: rublesToKopecks(data.usedAmountRub ?? 0);
	const effectiveUsedKop = effectiveUsedKopNum;

	const effectiveFranchiseFixedKopNum =
		data.franchiseFixedKopecks !== undefined && data.franchiseFixedKopecks !== null
			? data.franchiseFixedKopecks
			: rublesToKopecks(data.franchiseFixedRub ?? 0);
	const effectiveFranchiseFixedKop = effectiveFranchiseFixedKopNum;

	const effectiveValidUntil = data.validUntil || data.validTo || "";
	if (data.validFrom > effectiveValidUntil) {
		reply.code(400).send({
			error: "InvalidDateRange",
			message: "Дата начала действия гарантийного письма не может быть позже даты окончания.",
		});
		return;
	}

	const validLetterId = isValidUuid(data.id) ? data.id : undefined;

	// Mandate 8z/8bd: BOLA/IDOR protection - verify patient belongs to current clinic organization
	const [patientRecord] = await tx
		.select({ id: patients.id })
		.from(patients)
		.where(
			and(
				eq(patients.id, data.patientId),
				eq(patients.organizationId, orgId),
			),
		)
		.limit(1);

	if (!patientRecord) {
		reply.code(404).send({
			error: "PatientNotFound",
			message: "Пациент не найден в вашей клинике.",
		});
		return;
	}

	if (data.contractId) {
		const [contractRecord] = await tx
			.select({ id: insuranceContracts.id })
			.from(insuranceContracts)
			.where(
				and(
					eq(insuranceContracts.id, data.contractId),
					eq(insuranceContracts.organizationId, orgId),
				),
			)
			.limit(1);

		if (!contractRecord) {
			reply.code(404).send({
				error: "ContractNotFound",
				message: "Договор ДМС не найден в вашей клинике.",
			});
			return;
		}
	}

	const [inserted] = await tx
		.insert(dmsGuaranteeLetters)
		.values({
			...(validLetterId ? { id: validLetterId } : {}),
			organizationId: orgId,
			contractId: data.contractId ?? null,
			patientId: data.patientId,
			patientFullName: data.patientFullName.trim(),
			patientBirthDate: data.patientBirthDate ?? null,
			policyNumber: data.policyNumber.trim(),
			insurerKey: data.insurerKey || "custom",
			insurerName: data.insurerName.trim(),
			letterNumber: data.letterNumber.trim(),
			issueDate: data.issueDate,
			validFrom: data.validFrom,
			validUntil: effectiveValidUntil,
			maxCoverageKopecks: BigInt(Math.round(Number(effectiveMaxKop))),
			usedAmountKopecks: BigInt(Math.round(Number(effectiveUsedKop))),
			franchisePct: data.franchisePct ?? 0,
			franchiseType: data.franchiseType ?? "percent",
			franchiseFixedKopecks: BigInt(Math.round(Number(effectiveFranchiseFixedKop))),
			programExclusions: data.programExclusions ?? [],
			approvedServiceCodes: data.approvedServiceCodes ?? [],
			approvedTeethFdi: data.approvedTeethFdi ?? [],
			approvedDiagnosisCodes: data.approvedDiagnosisCodes ?? [],
			curatorFullName: data.curatorFullName ?? null,
			curatorPhone: data.curatorPhone ?? null,
			notes: data.notes ?? "",
			status: data.status ?? "active",
		})
		.returning();

	if (!inserted) {
		reply.code(500).send({
			error: "LetterNotSaved",
			message: "Не удалось сохранить гарантийное письмо ДМС в базе данных.",
		});
		return;
	}

	const clinicTz = resolveClinicTimeZone(await clinicTimeZone(orgId, tx));
	const formatted = formatGuaranteeLetterResponse(inserted, clinicTz);
	reply.code(201).send(formatted);
	return formatted;
}

async function executeUpdateGuaranteeLetter(
	tx: TenantDb,
	orgId: string,
	letterId: string,
	rawBody: unknown,
	reply: FastifyReply,
): Promise<unknown> {
	if (!isValidUuid(letterId)) {
		reply.code(400).send({
			error: "ValidationError",
			message: "Параметр letterId должен быть валидным UUID.",
		});
		return;
	}

	const parsed = dmsGuaranteeLetterUpdateSchema.safeParse(rawBody);
	if (!parsed.success) {
		const msg = parsed.error.issues[0]?.message ?? "Проверьте правильность обновления гарантийного письма.";
		reply.code(400).send({
			error: "ValidationError",
			message: msg,
			details: parsed.error.issues,
		});
		return;
	}

	const d = parsed.data;

	const [existing] = await tx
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

	if (!existing) {
		reply.code(404).send({ error: "LetterNotFound", message: "Гарантийное письмо ДМС не найдено в вашей клинике." });
		return;
	}

	const updateData: Partial<typeof dmsGuaranteeLetters.$inferInsert> = {
		updatedAt: new Date(),
	};

	if (d.contractId !== undefined) {
		if (d.contractId) {
			const [contractRecord] = await tx
				.select({ id: insuranceContracts.id })
				.from(insuranceContracts)
				.where(
					and(
						eq(insuranceContracts.id, d.contractId),
						eq(insuranceContracts.organizationId, orgId),
					),
				)
				.limit(1);

			if (!contractRecord) {
				reply.code(404).send({
					error: "ContractNotFound",
					message: "Договор ДМС не найден в вашей клинике.",
				});
				return;
			}
			updateData.contractId = d.contractId;
		} else {
			updateData.contractId = null;
		}
	}
	if (d.patientId !== undefined) {
		const [patientRecord] = await tx
			.select({ id: patients.id })
			.from(patients)
			.where(
				and(
					eq(patients.id, d.patientId),
					eq(patients.organizationId, orgId),
				),
			)
			.limit(1);

		if (!patientRecord) {
			reply.code(404).send({
				error: "PatientNotFound",
				message: "Пациент не найден в вашей клинике.",
			});
			return;
		}
		updateData.patientId = d.patientId;
	}
	if (d.patientFullName !== undefined) updateData.patientFullName = d.patientFullName.trim();
	if (d.patientBirthDate !== undefined) updateData.patientBirthDate = d.patientBirthDate ?? null;
	if (d.policyNumber !== undefined) updateData.policyNumber = d.policyNumber.trim();
	if (d.insurerKey !== undefined) updateData.insurerKey = d.insurerKey;
	if (d.insurerName !== undefined) updateData.insurerName = d.insurerName.trim();
	if (d.letterNumber !== undefined) updateData.letterNumber = d.letterNumber.trim();
	if (d.issueDate !== undefined) updateData.issueDate = d.issueDate;
	if (d.validFrom !== undefined) updateData.validFrom = d.validFrom;
	if (d.validUntil !== undefined) updateData.validUntil = d.validUntil;
	else if (d.validTo !== undefined) updateData.validUntil = d.validTo;
	if (d.maxCoverageRub !== undefined) {
		updateData.maxCoverageKopecks = BigInt(rublesToKopecks(d.maxCoverageRub));
	} else if (d.limitKopecks !== undefined) {
		updateData.maxCoverageKopecks = BigInt(Math.round(Number(d.limitKopecks)));
	} else if (d.maxCoverageKopecks !== undefined) {
		updateData.maxCoverageKopecks = BigInt(Math.round(Number(d.maxCoverageKopecks)));
	}
	if (d.usedAmountRub !== undefined) {
		updateData.usedAmountKopecks = BigInt(rublesToKopecks(d.usedAmountRub));
	} else if (d.usedKopecks !== undefined) {
		updateData.usedAmountKopecks = BigInt(Math.round(Number(d.usedKopecks)));
	} else if (d.usedAmountKopecks !== undefined) {
		updateData.usedAmountKopecks = BigInt(Math.round(Number(d.usedAmountKopecks)));
	}
	if (d.franchisePct !== undefined) updateData.franchisePct = d.franchisePct;
	if (d.franchiseType !== undefined) updateData.franchiseType = d.franchiseType;
	if (d.franchiseFixedRub !== undefined) {
		updateData.franchiseFixedKopecks = BigInt(rublesToKopecks(d.franchiseFixedRub));
	} else if (d.franchiseFixedKopecks !== undefined) {
		updateData.franchiseFixedKopecks = BigInt(Math.round(Number(d.franchiseFixedKopecks)));
	}
	if (d.programExclusions !== undefined) updateData.programExclusions = d.programExclusions;
	if (d.approvedServiceCodes !== undefined) updateData.approvedServiceCodes = d.approvedServiceCodes;
	if (d.approvedTeethFdi !== undefined) updateData.approvedTeethFdi = d.approvedTeethFdi;
	if (d.approvedDiagnosisCodes !== undefined) updateData.approvedDiagnosisCodes = d.approvedDiagnosisCodes;
	if (d.curatorFullName !== undefined) updateData.curatorFullName = d.curatorFullName ?? null;
	if (d.curatorPhone !== undefined) updateData.curatorPhone = d.curatorPhone ?? null;
	if (d.notes !== undefined) updateData.notes = d.notes;
	if (d.status !== undefined) updateData.status = d.status;

	const finalMaxKop =
		updateData.maxCoverageKopecks !== undefined
			? Number(updateData.maxCoverageKopecks)
			: resolveDbKopecks(existing.maxCoverageKopecks, null);
	const finalUsedKop =
		updateData.usedAmountKopecks !== undefined
			? Number(updateData.usedAmountKopecks)
			: resolveDbKopecks(existing.usedAmountKopecks, null);
	if (finalMaxKop > 0 && finalUsedKop >= finalMaxKop && updateData.status === undefined) {
		updateData.status = "exhausted";
	}

	const [updated] = await tx
		.update(dmsGuaranteeLetters)
		.set(updateData)
		.where(
			and(
				eq(dmsGuaranteeLetters.id, letterId),
				eq(dmsGuaranteeLetters.organizationId, orgId),
			),
		)
		.returning();

	if (!updated) {
		reply.code(404).send({
			error: "guarantee_letter_not_found",
			message: "Гарантийное письмо не найдено или не принадлежит организации",
		});
		return;
	}

	const clinicTz = resolveClinicTimeZone(await clinicTimeZone(orgId, tx));
	const formatted = formatGuaranteeLetterResponse(updated, clinicTz);
	reply.code(200).send(formatted);
	return formatted;
}

async function executeDeleteGuaranteeLetter(
	tx: TenantDb,
	orgId: string,
	letterId: string,
	reply: FastifyReply,
): Promise<unknown> {
	if (!isValidUuid(letterId)) {
		reply.code(400).send({
			error: "ValidationError",
			message: "Параметр letterId должен быть валидным UUID.",
		});
		return;
	}

	const [existing] = await tx
		.select({ id: dmsGuaranteeLetters.id })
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

	if (!existing) {
		reply.code(404).send({ error: "LetterNotFound", message: "Гарантийное письмо ДМС не найдено в вашей клинике." });
		return;
	}

	await tx
		.update(dmsGuaranteeLetters)
		.set({ status: "cancelled", updatedAt: new Date() })
		.where(
			and(
				eq(dmsGuaranteeLetters.id, letterId),
				eq(dmsGuaranteeLetters.organizationId, orgId),
			),
		);

	const payload = {
		success: true,
		letterId,
		message: "Гарантийное письмо отозвано / аннулировано.",
	};
	reply.code(200).send(payload);
	return payload;
}

export async function handleCreateGuaranteeLetter(
	request: FastifyRequest,
	reply: FastifyReply,
) {
	const principal = await requireVerifiedPrincipal(
		request,
		reply,
		FINANCE_CASHBOX_WRITE_PERMISSION,
		LETTER_STAFF_AUTH_OPTIONS,
	);
	if (!principal) return reply;
	await withTenantWriteCtx(principal.organizationId, (tx) =>
		executeCreateGuaranteeLetter(tx, principal.organizationId, request.body, reply),
	);
	return reply;
}

export async function handleUpdateGuaranteeLetter(
	request: FastifyRequest<{ Params: { letterId: string } }>,
	reply: FastifyReply,
) {
	const principal = await requireVerifiedPrincipal(
		request,
		reply,
		FINANCE_CASHBOX_WRITE_PERMISSION,
		LETTER_STAFF_AUTH_OPTIONS,
	);
	if (!principal) return reply;
	await withTenantWriteCtx(principal.organizationId, (tx) =>
		executeUpdateGuaranteeLetter(
			tx,
			principal.organizationId,
			request.params.letterId,
			request.body,
			reply,
		),
	);
	return reply;
}

export async function handleDeleteGuaranteeLetter(
	request: FastifyRequest<{ Params: { letterId: string } }>,
	reply: FastifyReply,
) {
	const principal = await requireVerifiedPrincipal(
		request,
		reply,
		FINANCE_CASHBOX_WRITE_PERMISSION,
		LETTER_STAFF_AUTH_OPTIONS,
	);
	if (!principal) return reply;
	await withTenantWriteCtx(principal.organizationId, (tx) =>
		executeDeleteGuaranteeLetter(
			tx,
			principal.organizationId,
			request.params.letterId,
			reply,
		),
	);
	return reply;
}

export function registerGuaranteeLetterMutationRoutes(app: FastifyInstance) {
	defineTenantMutation(app, {
		method: "POST",
		path: "/api/insurance/guarantee-letters",
		permission: FINANCE_CASHBOX_WRITE_PERMISSION,
		authOptions: LETTER_STAFF_AUTH_OPTIONS,
		idempotency: "optional_header",
		execute: async ({ tx, organizationId, request, reply }) =>
			executeCreateGuaranteeLetter(tx, organizationId, request.body, reply),
	});

	defineTenantMutation(app, {
		method: "PUT",
		path: "/api/insurance/guarantee-letters/:letterId",
		permission: FINANCE_CASHBOX_WRITE_PERMISSION,
		authOptions: LETTER_STAFF_AUTH_OPTIONS,
		idempotency: "optional_header",
		paramsSchema: letterIdParamsSchema,
		execute: async ({ tx, organizationId, params, request, reply }) =>
			executeUpdateGuaranteeLetter(tx, organizationId, params.letterId, request.body, reply),
	});

	defineTenantMutation(app, {
		method: "DELETE",
		path: "/api/insurance/guarantee-letters/:letterId",
		permission: FINANCE_CASHBOX_WRITE_PERMISSION,
		authOptions: LETTER_STAFF_AUTH_OPTIONS,
		idempotency: "optional_header",
		paramsSchema: letterIdParamsSchema,
		execute: async ({ tx, organizationId, params, reply }) =>
			executeDeleteGuaranteeLetter(tx, organizationId, params.letterId, reply),
	});
}
