import crypto from "node:crypto";
import {
	kopecksToRubles,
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
import { toSafeKopecksNumber } from "../../lib/moneyBigint.js";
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
		.map((r) => ({
			id: r.id,
			recordedAt: r.createdAt.toISOString(),
			vasPainScore: r.vasPainScore,
			maxOpeningMm: r.maxOpeningMm ? Number.parseFloat(r.maxOpeningMm) : null,
		}));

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

	let splintLabOrderId: string | null = null;
	if (input.createSplintLabOrder && input.splintType) {
		const secureToken = crypto.randomBytes(16).toString("hex");
		const orderNumber = `TMJ-${Date.now().toString().slice(-6)}`;
		const [labOrder] = await tx
			.insert(labOrders)
			.values({
				organizationId,
				patientId: input.patientId,
				doctorId: userId,
				treatmentPlanId: input.attachToProstheticPlanId ?? null,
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

	let prostheticPlanId = input.attachToProstheticPlanId ?? null;
	if (prostheticPlanId && input.splintType) {
		const [plan] = await tx
			.select({ id: treatmentPlans.id, totalPriceKopecks: treatmentPlans.totalPriceKopecks })
			.from(treatmentPlans)
			.where(
				and(
					eq(treatmentPlans.id, prostheticPlanId),
					eq(treatmentPlans.organizationId, organizationId),
					eq(treatmentPlans.patientId, input.patientId),
				),
			)
			.limit(1);
		if (plan) {
			await tx.insert(treatmentPlanItemsNew).values({
				organizationId,
				planId: plan.id,
				priceId: `gnatho:splint:${input.splintType}`,
				name: `Сплинт-терапия: окклюзионная шина (${input.splintType})`,
				quantity: 1,
				price: kopecksToRubles(input.splintFeeKopecks).toFixed(2),
				priceKopecks: BigInt(input.splintFeeKopecks),
				doctorId: userId,
			});
			const nextTotal = plan.totalPriceKopecks + BigInt(input.splintFeeKopecks);
			await tx
				.update(treatmentPlans)
				.set({
					totalPriceKopecks: nextTotal,
					totalPrice: kopecksToRubles(toSafeKopecksNumber(nextTotal)).toFixed(2),
					updatedAt: new Date(),
				})
				.where(eq(treatmentPlans.id, plan.id));
		} else {
			prostheticPlanId = null;
		}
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
