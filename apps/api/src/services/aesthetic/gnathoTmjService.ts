import crypto from "node:crypto";
import {
	kopecksToNumericString,
	type CreateGnathoAssessmentInput,
} from "@dental/shared";
import { and, desc, eq } from "drizzle-orm";
import type { TenantDb } from "../../db/rls.js";
import {
	gnathoTmjAssessments,
	labOrders,
	patients,
	treatmentPlanItemsNew,
	treatmentPlans,
} from "../../db/schema.js";
import { AestheticPerioServiceError } from "./perioTimelineAndRecallService.js";

async function assertGnathoPatient(
	tx: TenantDb,
	organizationId: string,
	patientId: string,
) {
	const [pat] = await tx
		.select({ id: patients.id })
		.from(patients)
		.where(and(eq(patients.id, patientId), eq(patients.organizationId, organizationId)))
		.limit(1);
	if (!pat) {
		throw new AestheticPerioServiceError(
			404,
			"PatientNotFound",
			"Пациент не найден.",
		);
	}
}

export async function listPatientGnathoAssessments(
	tx: TenantDb,
	organizationId: string,
	patientId: string,
) {
	await assertGnathoPatient(tx, organizationId, patientId);
	const rows = await tx
		.select()
		.from(gnathoTmjAssessments)
		.where(
			and(
				eq(gnathoTmjAssessments.organizationId, organizationId),
				eq(gnathoTmjAssessments.patientId, patientId),
			),
		)
		.orderBy(desc(gnathoTmjAssessments.createdAt))
		.limit(30);

	const vasTimeline = [...rows]
		.reverse()
		.map((r) => {
			const parsedOpening = r.maxOpeningMm ? Number.parseFloat(r.maxOpeningMm) : null;
			return {
				id: r.id,
				recordedAt: r.createdAt.toISOString(),
				vasPainScore: r.vasPainScore,
				maxOpeningMm: parsedOpening !== null && Number.isFinite(parsedOpening) ? parsedOpening : null,
			};
		});

	return {
		assessments: rows,
		vasTimeline,
	};
}

export async function createGnathoAssessment(
	tx: TenantDb,
	organizationId: string,
	userId: string | null,
	input: CreateGnathoAssessmentInput,
) {
	await assertGnathoPatient(tx, organizationId, input.patientId);

	let prostheticPlanId: string | null = null;
	let targetPlan: { id: string; totalPriceKopecks: bigint } | null = null;
	if (input.attachToProstheticPlanId) {
		const [plan] = await tx
			.select({ id: treatmentPlans.id, totalPriceKopecks: treatmentPlans.totalPriceKopecks })
			.from(treatmentPlans)
			.where(
				and(
					eq(treatmentPlans.id, input.attachToProstheticPlanId),
					eq(treatmentPlans.organizationId, organizationId),
					eq(treatmentPlans.patientId, input.patientId),
				),
			)
			.limit(1);
		if (!plan) {
			throw new AestheticPerioServiceError(
				404,
				"TreatmentPlanNotFound",
				"План лечения не найден в карте этого пациента.",
			);
		}
		targetPlan = plan;
		prostheticPlanId = plan.id;
	}

	let splintLabOrderId: string | null = null;
	if (input.createSplintLabOrder && input.splintType) {
		const secureToken = crypto.randomBytes(16).toString("hex");
		const orderNumber = `TMJ-${crypto.randomBytes(4).toString("hex").toUpperCase()}`;
		const [labOrder] = await tx
			.insert(labOrders)
			.values({
				organizationId,
				patientId: input.patientId,
				doctorId: userId,
				treatmentPlanId: prostheticPlanId,
				laboratoryName: "Зуботехническая лаборатория (сплинт-терапия)",
				orderNumber,
				secureToken,
				material: `Окклюзионная шина (${input.splintType})`,
				status: "draft",
				stage: "modeling",
				clinicalNotes: input.centricRelationNote ?? "Снятие ЦС для изготовления окклюзионной шины",
				priceKopecks: BigInt(input.splintFeeKopecks),
			})
			.returning({ id: labOrders.id });
		splintLabOrderId = labOrder?.id ?? null;
	}

	if (targetPlan && input.splintType) {
		const splintKop = BigInt(input.splintFeeKopecks);
		await tx.insert(treatmentPlanItemsNew).values({
			organizationId,
			planId: targetPlan.id,
			priceId: `gnatho:splint:${input.splintType}`,
			name: `Сплинт-терапия: окклюзионная шина (${input.splintType})`,
			quantity: 1,
			price: kopecksToNumericString(splintKop),
			priceKopecks: splintKop,
			doctorId: userId,
		});
		const nextTotal = targetPlan.totalPriceKopecks + splintKop;
		await tx
			.update(treatmentPlans)
			.set({
				totalPriceKopecks: nextTotal,
				totalPrice: kopecksToNumericString(nextTotal),
				updatedAt: new Date(),
			})
			.where(
				and(
					eq(treatmentPlans.id, targetPlan.id),
					eq(treatmentPlans.organizationId, organizationId),
				),
			);
	}

	const [created] = await tx
		.insert(gnathoTmjAssessments)
		.values({
			organizationId,
			patientId: input.patientId,
			visitId: input.visitId ?? null,
			recordedByUserId: userId,
			vasPainScore: input.vasPainScore,
			maxOpeningMm:
				input.maxOpeningMm !== undefined && input.maxOpeningMm !== null
					? input.maxOpeningMm.toFixed(2)
					: null,
			openingTrajectory: input.openingTrajectory,
			tmjNoisesJson: input.tmjNoisesJson,
			musclePalpationJson: input.musclePalpationJson,
			occlusiogramContactsJson: input.occlusiogramContactsJson,
			centricRelationNote: input.centricRelationNote ?? null,
			splintType: input.splintType ?? null,
			splintLabOrderId,
			prostheticPlanId,
			splintFeeKopecks: BigInt(input.splintFeeKopecks),
			notes: input.notes ?? null,
		})
		.returning();

	if (!created) {
		throw new AestheticPerioServiceError(
			500,
			"GnathoCreateFailed",
			"Не удалось сохранить гнатологический осмотр.",
		);
	}

	return {
		assessment: created,
		splintLabOrderId,
		prostheticPlanId,
	};
}
