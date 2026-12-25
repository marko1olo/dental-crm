import crypto from "node:crypto";
import {
	kopecksToNumericString,
	type CreateOrUpdateDsdDesignInput,
	type ExportDsdToLabAndPlanInput,
} from "@dental/shared";
import { and, desc, eq } from "drizzle-orm";
import type { TenantDb } from "../../db/rls.js";
import {
	dsdAestheticDesigns,
	labOrders,
	patients,
	treatmentPlanItemsNew,
	treatmentPlans,
} from "../../db/schema.js";
import { AestheticPerioServiceError } from "./perioTimelineAndRecallService.js";

async function assertDsdPatient(
	tx: TenantDb,
	organizationId: string,
	patientId: string,
) {
	const [row] = await tx
		.select({ id: patients.id, fullName: patients.fullName })
		.from(patients)
		.where(and(eq(patients.id, patientId), eq(patients.organizationId, organizationId)))
		.limit(1);
	if (!row) {
		throw new AestheticPerioServiceError(
			404,
			"PatientNotFound",
			"Пациент не найден в данной клинике.",
		);
	}
	return row;
}

export async function listPatientDsdDesigns(
	tx: TenantDb,
	organizationId: string,
	patientId: string,
) {
	await assertDsdPatient(tx, organizationId, patientId);
	return tx
		.select()
		.from(dsdAestheticDesigns)
		.where(
			and(
				eq(dsdAestheticDesigns.organizationId, organizationId),
				eq(dsdAestheticDesigns.patientId, patientId),
			),
		)
		.orderBy(desc(dsdAestheticDesigns.updatedAt))
		.limit(40);
}

export async function upsertDsdDesign(
	tx: TenantDb,
	organizationId: string,
	userId: string | null,
	input: CreateOrUpdateDsdDesignInput,
) {
	await assertDsdPatient(tx, organizationId, input.patientId);

	const payload = {
		visitId: input.visitId ?? null,
		sourcePhotoProtocolId: input.sourcePhotoProtocolId ?? null,
		sourcePhotoSlot: input.sourcePhotoSlot,
		title: input.title,
		calibrationScaleMmPerPx: input.calibrationScaleMmPerPx.toFixed(6),
		interpupillaryAxisDeg: input.interpupillaryAxisDeg.toFixed(3),
		incisalEdgeCurveJson: input.incisalEdgeCurveJson,
		toothProportionTemplate: input.toothProportionTemplate,
		targetVitaShade: input.targetVitaShade,
		enamelTranslucency: input.enamelTranslucency,
		innerLipShadowOpacity: input.innerLipShadowOpacity.toFixed(3),
		previewRenderStorageKey: input.previewRenderStorageKey ?? null,
		comparisonMode: input.comparisonMode,
		estimatedTotalKopecks: BigInt(input.estimatedTotalKopecks),
		showcasePublished: input.showcasePublished,
		updatedAt: new Date(),
	};

	if (input.id) {
		const [updated] = await tx
			.update(dsdAestheticDesigns)
			.set(payload)
			.where(
				and(
					eq(dsdAestheticDesigns.id, input.id),
					eq(dsdAestheticDesigns.organizationId, organizationId),
					eq(dsdAestheticDesigns.patientId, input.patientId),
				),
			)
			.returning();
		if (!updated) {
			throw new AestheticPerioServiceError(
				404,
				"DsdDesignNotFound",
				"Проект улыбки не найден в карте этого пациента.",
			);
		}
		return updated;
	}

	const [created] = await tx
		.insert(dsdAestheticDesigns)
		.values({
			organizationId,
			patientId: input.patientId,
			createdBy: userId,
			...payload,
		})
		.returning();
	if (!created) {
		throw new AestheticPerioServiceError(
			500,
			"DsdSaveFailed",
			"Не удалось сохранить цифровой проект улыбки.",
		);
	}
	return created;
}

export async function exportDsdDesignToLabAndPlan(
	tx: TenantDb,
	organizationId: string,
	userId: string | null,
	patientId: string,
	input: ExportDsdToLabAndPlanInput,
) {
	await assertDsdPatient(tx, organizationId, patientId);

	const [design] = await tx
		.select()
		.from(dsdAestheticDesigns)
		.where(
			and(
				eq(dsdAestheticDesigns.id, input.designId),
				eq(dsdAestheticDesigns.organizationId, organizationId),
				eq(dsdAestheticDesigns.patientId, patientId),
			),
		)
		.limit(1);

	if (!design) {
		throw new AestheticPerioServiceError(
			404,
			"DsdDesignNotFound",
			"Проект улыбки не найден.",
		);
	}

	const totalPriceKopecks = BigInt(input.unitCount) * BigInt(input.unitPriceKopecks);
	const totalPriceNumeric = kopecksToNumericString(totalPriceKopecks);
	const unitPriceNumeric = kopecksToNumericString(BigInt(input.unitPriceKopecks));
	const secureToken = crypto.randomBytes(16).toString("hex");
	const orderNumber = `DSD-${crypto.randomBytes(4).toString("hex").toUpperCase()}`;

	const [labOrder] = await tx
		.insert(labOrders)
		.values({
			organizationId,
			patientId,
			doctorId: userId,
			laboratoryName: input.laboratoryName,
			orderNumber,
			secureToken,
			toothFdi: input.teethRange,
			material: input.material,
			colorVita: design.targetVitaShade,
			status: "draft",
			stage: "modeling",
			clinicalNotes: `Эстетический дизайн улыбки (${design.toothProportionTemplate}, ${design.enamelTranslucency}), калибровка ${design.calibrationScaleMmPerPx} мм/пикс`,
			priceKopecks: totalPriceKopecks,
		})
		.returning();

	const [plan] = await tx
		.insert(treatmentPlans)
		.values({
			organizationId,
			patientId,
			doctorId: userId,
			title: `Эстетическая реабилитация: ${design.title}`,
			name: `Эстетическая реабилитация (${input.teethRange})`,
			status: "Draft",
			totalPrice: totalPriceNumeric,
			totalPriceKopecks,
		})
		.returning();

	if (plan) {
		await tx.insert(treatmentPlanItemsNew).values({
			organizationId,
			planId: plan.id,
			priceId: `dsd:${design.toothProportionTemplate}:${design.targetVitaShade}`,
			name: `${input.material} (оттенок ${design.targetVitaShade}, ${input.teethRange})`,
			quantity: input.unitCount,
			price: unitPriceNumeric,
			priceKopecks: BigInt(input.unitPriceKopecks),
			doctorId: userId,
		});
	}

	const [updatedDesign] = await tx
		.update(dsdAestheticDesigns)
		.set({
			exportedLabOrderId: labOrder?.id ?? null,
			exportedTreatmentPlanId: plan?.id ?? null,
			estimatedTotalKopecks: totalPriceKopecks,
			updatedAt: new Date(),
		})
		.where(
			and(
				eq(dsdAestheticDesigns.id, design.id),
				eq(dsdAestheticDesigns.organizationId, organizationId),
			),
		)
		.returning();

	return {
		design: updatedDesign ?? design,
		labOrder: labOrder ?? null,
		treatmentPlan: plan ?? null,
	};
}
