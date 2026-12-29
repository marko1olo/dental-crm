import { and, eq, inArray } from "drizzle-orm";
import type { FastifyReply, FastifyRequest } from "fastify";
import { formatShortEntityCode, rublesToKopecks } from "@dental/shared";
import { requireResolvedOrganizationId } from "../../../security/tenantContext.js";
import { withTenantReadCtx, type TenantDb } from "../../../db/rls.js";
import {
	patients,
	treatmentItems,
	treatmentPlanItemsNew,
	treatmentPlanStages,
	treatmentPlans,
	users,
} from "../../../db/schema.js";
import { formatDoctorSpecialtyLabelForCda } from "../../egisz/helpers.js";
import { getRequestIdentity } from "../../../security/identity.js";
import {
	ensurePatientInOrganization,
	loadCatalogCodesByPriceId,
	loadTreatmentPlansForPatient,
	resolveCatalogServiceCodes,
	serializeTreatmentPlan,
	splitStoredPriceId,
	verifyPlanReadAccess,
} from "../../odontogram/planHelpers.js";
import { UUID_SHAPE } from "../../odontogram/types.js";
import { calculateTreatmentPlanItemSummary } from "./treatmentPlanTotalsCalculator.js";

/**
 * treatmentPlanQueries.ts — Чтение планов лечения, карточки сметы и истории лечения.
 *
 * Декомпозирован из patientTreatmentPlanHandlers.ts по Мандатам 8b и 8zi.
 * Обеспечивает:
 * - Мандат 8x & 8ap: семантический serviceCode и чистый клинический контекст.
 * - Полное обогащение данными врачей и статусами из книги лечения.
 */

function readStringRouteParam(params: unknown, key: string): string {
	if (typeof params !== "object" || params === null) return "";
	const raw = Reflect.get(params, key);
	return typeof raw === "string" ? raw : "";
}

export async function handleGetTreatmentPlanById(
	request: FastifyRequest,
	reply: FastifyReply,
	preResolvedOrgId?: string,
	tx?: TenantDb,
	planIdParam?: string,
) {
	const organizationId =
		preResolvedOrgId ??
		(await requireResolvedOrganizationId(
			request,
			reply,
			"treatment plan read",
		));
	if (!organizationId) return;

	const identity = getRequestIdentity(request);
	const staffRole = identity.role ?? request.user?.role ?? null;
	const isNonMedicalOwner =
		staffRole?.trim().toLowerCase() === "owner" &&
		identity.isMedicalWorker === false;
	if (!preResolvedOrgId || isNonMedicalOwner) {
		const access = verifyPlanReadAccess(staffRole, {
			clinicalRole: identity.clinicalRole ?? null,
			canSignMedicalRecords: identity.canSignMedicalRecords ?? false,
			specialties: identity.specialties ?? null,
			isMedicalWorker: identity.isMedicalWorker,
		});
		if (!access.allowed) {
			return reply.code(403).send({
				error: "PermissionDenied",
				permission: "clinical.treatment_plan.read",
				role: staffRole,
				message: `Отказ в доступе к плану лечения: ${access.reason}`,
			});
		}
	}

	const id = (planIdParam ?? readStringRouteParam(request.params, "id")).trim();
	if (!UUID_SHAPE.test(id)) {
		return reply.code(400).send({ error: "InvalidTreatmentPlanId" });
	}

	const run = async (executor: TenantDb) => {
		const [plan] = await executor
			.select()
			.from(treatmentPlans)
			.where(
				and(
					eq(treatmentPlans.id, id),
					eq(treatmentPlans.organizationId, organizationId),
				),
			)
			.limit(1);

		if (!plan) {
			return null;
		}

		const [patientRow] = await executor
			.select()
			.from(patients)
			.where(
				and(
					eq(patients.id, plan.patientId),
					eq(patients.organizationId, organizationId),
				),
			)
			.limit(1);

		const items = await executor
			.select()
			.from(treatmentPlanItemsNew)
			.where(
				and(
					eq(treatmentPlanItemsNew.planId, plan.id),
					eq(treatmentPlanItemsNew.organizationId, organizationId),
				),
			)
			.orderBy(treatmentPlanItemsNew.createdAt);

		const doctorIds = [
			...new Set(
				items
					.map((item) => item.doctorId)
					.filter((dId): dId is string => Boolean(dId)),
			),
		];
		const doctorsById = new Map<
			string,
			{ fullName: string; specialty: string | null }
		>();
		if (doctorIds.length > 0) {
			const docRows = await executor
				.select({
					id: users.id,
					fullName: users.fullName,
					role: users.role,
					specialties: users.specialties,
				})
				.from(users)
				.where(
					and(
						eq(users.organizationId, organizationId),
						inArray(users.id, doctorIds),
					),
				);
			for (const doc of docRows) {
				const formattedSpec = formatDoctorSpecialtyLabelForCda(doc.specialties);
				doctorsById.set(doc.id, {
					fullName: doc.fullName,
					specialty: formattedSpec
						? formattedSpec.charAt(0).toUpperCase() + formattedSpec.slice(1)
						: null,
				});
			}
		}

		const ledgerRows = await executor
			.select({
				id: treatmentItems.id,
				status: treatmentItems.status,
				visitId: treatmentItems.visitId,
			})
			.from(treatmentItems)
			.where(
				and(
					eq(treatmentItems.organizationId, organizationId),
					eq(treatmentItems.patientId, plan.patientId),
				),
			);

		const ledgerMap = new Map<string, { status: string; visitId: string | null }>();
		for (const lr of ledgerRows) {
			ledgerMap.set(lr.id.toLowerCase(), { status: lr.status, visitId: lr.visitId });
		}

		const stagesRows = await executor
			.select()
			.from(treatmentPlanStages)
			.where(
				and(
					eq(treatmentPlanStages.planId, plan.id),
					eq(treatmentPlanStages.organizationId, organizationId),
				),
			)
			.orderBy(treatmentPlanStages.stageOrder);

		const catalogCodesByPriceId = await loadCatalogCodesByPriceId(
			executor,
			organizationId,
			items,
		);

		return {
			plan,
			patientRow,
			items,
			doctorIds,
			doctorsById,
			ledgerMap,
			stagesRows,
			catalogCodesByPriceId,
		};
	};

	const queryResult = tx ? await run(tx) : await withTenantReadCtx(organizationId, run);

	if (!queryResult) {
		return reply.code(404).send({ error: "TreatmentPlanNotFound" });
	}

	const {
		plan,
		patientRow,
		items,
		doctorIds,
		doctorsById,
		ledgerMap,
		stagesRows,
		catalogCodesByPriceId,
	} = queryResult;

	const serialized = serializeTreatmentPlan(
		plan,
		items,
		doctorsById,
		ledgerMap,
		stagesRows,
		undefined,
		catalogCodesByPriceId,
	);

	const primaryDoctorId = doctorIds[0] ?? "";
	const primaryDoctor = primaryDoctorId ? doctorsById.get(primaryDoctorId) : undefined;

	const validationPayload = {
		planId: plan.id,
		planNumber: formatShortEntityCode(plan.id, 8),
		planTitle: plan.name,
		patientId: plan.patientId,
		patientChartNumber: patientRow
			? patientRow.administrativeProfile?.insurancePolicyNumber ||
				`К-${formatShortEntityCode(patientRow.id, 8)}`
			: undefined,
		doctorId: primaryDoctorId,
		doctorFullName: primaryDoctor?.fullName?.trim() ?? "",
		createdAtIso: plan.createdAt.toISOString(),
		validUntilIso: plan.priceFrozenUntil ? plan.priceFrozenUntil.toISOString() : undefined,
		items: items.map((item) => {
			const summary = calculateTreatmentPlanItemSummary(item);
			const { priceId: rawPriceId } = splitStoredPriceId(item.priceId);
			const catalogEntry = resolveCatalogServiceCodes(rawPriceId, catalogCodesByPriceId);
			const resolvedServiceCode = catalogEntry?.serviceCode ?? summary.serviceCode;
			const resolvedCode804n = catalogEntry?.code804n ?? resolvedServiceCode;
			const unitPriceKop = item.priceKopecks != null
				? Number(item.priceKopecks)
				: rublesToKopecks(summary.unitPriceRub);
			const discountKop = item.discountKopecks != null
				? Number(item.discountKopecks)
				: rublesToKopecks(summary.planDiscountRub);
			const lineTotalKop = Math.max(0, unitPriceKop * summary.quantity - discountKop);

			return {
				itemId: summary.itemId,
				toothNumber: summary.toothNumber,
				serviceCode: resolvedServiceCode,
				code804n: resolvedCode804n, // Сохранено для обратной совместимости внешних клиентов
				serviceTitle: summary.serviceTitle,
				category: "therapy",
				planUnitPriceRub: summary.unitPriceRub,
				planDiscountRub: summary.planDiscountRub,
				planDiscountPercent: summary.planDiscountPercent,
				unitPriceKopecks: unitPriceKop,
				discountKopecks: discountKop,
				lineTotalKopecks: lineTotalKop,
				quantity: summary.quantity,
				planLineTotalRub: summary.planLineTotalRub,
				serviceId: summary.serviceCode,
				phase: summary.phase,
			};
		}),
	};

	return reply.send({
		success: true,
		plan: serialized,
		validationPayload,
	});
}

export async function handleListPatientTreatmentPlans(
	request: FastifyRequest,
	reply: FastifyReply,
	preResolvedOrgId?: string,
	tx?: TenantDb,
	patientIdParam?: string,
) {
	const organizationId =
		preResolvedOrgId ??
		(await requireResolvedOrganizationId(
			request,
			reply,
			"treatment plans read",
		));
	if (!organizationId) return;

	const identity = getRequestIdentity(request);
	const staffRole = identity.role ?? request.user?.role ?? null;
	const isNonMedicalOwner =
		staffRole?.trim().toLowerCase() === "owner" &&
		identity.isMedicalWorker === false;
	if (!preResolvedOrgId || isNonMedicalOwner) {
		const access = verifyPlanReadAccess(staffRole, {
			clinicalRole: identity.clinicalRole ?? null,
			canSignMedicalRecords: identity.canSignMedicalRecords ?? false,
			specialties: identity.specialties ?? null,
			isMedicalWorker: identity.isMedicalWorker,
		});
		if (!access.allowed) {
			return reply.code(403).send({
				error: "PermissionDenied",
				permission: "clinical.treatment_plan.read",
				role: staffRole,
				message: `Отказ в доступе к планам лечения: ${access.reason}`,
			});
		}
	}

	const patientId = (patientIdParam ?? readStringRouteParam(request.params, "patientId")).trim();
	if (!UUID_SHAPE.test(patientId)) {
		return reply.code(400).send({ error: "InvalidPatientId" });
	}

	const run = async (executor: TenantDb) => {
		if (!(await ensurePatientInOrganization(patientId, organizationId, executor))) {
			return null;
		}
		return loadTreatmentPlansForPatient(patientId, organizationId, executor);
	};

	const plansResult = tx ? await run(tx) : await withTenantReadCtx(organizationId, run);
	if (!plansResult) {
		return reply.code(404).send({ error: "PatientNotFound" });
	}
	return reply.send({ success: true, plans: plansResult });
}
