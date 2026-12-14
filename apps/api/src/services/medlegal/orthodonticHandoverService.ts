import { createHash } from "node:crypto";
import {
	calculateOrthoHandoverFinancials,
	type CreateOrthodonticHandoverActBody,
} from "@dental/shared";
import { and, asc, desc, eq } from "drizzle-orm";
import { recordAuditEventInDb } from "../../db/auditQuery.js";
import type { TenantDb } from "../../db/rls.js";
import {
	generatedDocuments,
	orthoTreatmentCourses,
	orthodonticHandoverActs,
} from "../../db/schema.js";
import { MedLegalDomainError } from "./signingEngine/types.js";

export async function createOrthodonticHandoverActInTx(
	tx: TenantDb,
	params: {
		organizationId: string;
		actorUserId?: string | null | undefined;
		body: CreateOrthodonticHandoverActBody;
	},
) {
	const [course] = await tx
		.select()
		.from(orthoTreatmentCourses)
		.where(
			and(
				eq(orthoTreatmentCourses.organizationId, params.organizationId),
				eq(orthoTreatmentCourses.id, params.body.courseId),
			),
		)
		.orderBy(asc(orthoTreatmentCourses.id))
		.for("update")
		.limit(1);

	if (!course) {
		throw new MedLegalDomainError(
			404,
			"OrthoCourseNotFound",
			"Ортодонтический курс не найден.",
		);
	}

	const financials = calculateOrthoHandoverFinancials({
		totalCoursePriceKopecks:
			params.body.totalCoursePriceKopecks ??
			Number(course.totalCoursePriceKopecks),
		totalPaidKopecks:
			params.body.totalPaidKopecks ?? Number(course.totalPaidKopecks),
		incurredActualCostKopecks: params.body.incurredActualCostKopecks,
		doctorEarnedKopecks: params.body.doctorEarnedKopecks,
		doctorAlreadyPaidKopecks:
			params.body.doctorAlreadyPaidKopecks ||
			Number(course.orthodontistAdvancePaidKopecks),
		newDoctorPoolKopecks: params.body.newDoctorPoolKopecks,
	});

	const now = new Date();
	const actPayload = {
		courseId: course.id,
		patientId: course.patientId,
		handoverType: params.body.handoverType,
		reason: params.body.reason,
		previousDoctorId: course.doctorUserId ?? null,
		newDoctorId: params.body.newDoctorId ?? null,
		targetClinicName: params.body.targetClinicName ?? null,
		clinicalSnapshot: params.body.clinicalSnapshot,
		financials,
		issuedAt: now.toISOString(),
	};
	const actSha256 = createHash("sha256")
		.update(JSON.stringify(actPayload), "utf8")
		.digest("hex");

	const [doc] = await tx
		.insert(generatedDocuments)
		.values({
			organizationId: params.organizationId,
			patientId: course.patientId,
			kind: "completed_works_act",
			status: "issued",
			title:
				params.body.handoverType === "doctor_transfer"
					? "Акт передачи ортодонтического лечения"
					: "Акт сверки и расторжения ортодонтического курса (ст. 32 ЗоЗПП)",
			totalAmountKopecks: BigInt(financials.incurredActualCostKopecks),
			issuedAt: now,
			issuedByUserId: params.actorUserId ?? null,
			issuedSnapshotSha256: actSha256,
			payloadJson: JSON.stringify(actPayload),
		})
		.returning({ id: generatedDocuments.id });

	const [act] = await tx
		.insert(orthodonticHandoverActs)
		.values({
			organizationId: params.organizationId,
			patientId: course.patientId,
			courseId: course.id,
			handoverType: params.body.handoverType,
			reason: params.body.reason,
			previousDoctorId: course.doctorUserId ?? null,
			newDoctorId: params.body.newDoctorId ?? null,
			targetClinicName: params.body.targetClinicName ?? null,
			clinicalSnapshotJson: params.body.clinicalSnapshot,
			totalCoursePriceKopecks: BigInt(financials.totalCoursePriceKopecks),
			totalPaidKopecks: BigInt(financials.totalPaidKopecks),
			incurredActualCostKopecks: BigInt(financials.incurredActualCostKopecks),
			doctorEarnedKopecks: BigInt(financials.doctorEarnedKopecks),
			doctorAlreadyPaidKopecks: BigInt(financials.doctorAlreadyPaidKopecks),
			refundDueToPatientKopecks: BigInt(financials.refundDueToPatientKopecks),
			patientAdditionalDueKopecks: BigInt(financials.patientAdditionalDueKopecks),
			doctorClawbackOrHoldKopecks: BigInt(financials.doctorClawbackOrHoldKopecks),
			unearnedAdvanceBalanceKopecks: BigInt(financials.unearnedAdvanceBalanceKopecks),
			newDoctorPoolKopecks: BigInt(financials.newDoctorPoolKopecks),
			documentId: doc?.id ?? null,
			actSha256,
			createdByUserId: params.actorUserId ?? null,
		})
		.returning();

	if (!act) {
		throw new MedLegalDomainError(
			500,
			"OrthoHandoverInsertFailed",
			"Не удалось сохранить акт передачи ортодонтического курса.",
		);
	}

	if (
		params.body.handoverType === "doctor_transfer" &&
		params.body.newDoctorId
	) {
		await tx
			.update(orthoTreatmentCourses)
			.set({
				doctorUserId: params.body.newDoctorId,
				updatedAt: now,
			})
			.where(
				and(
					eq(orthoTreatmentCourses.organizationId, params.organizationId),
					eq(orthoTreatmentCourses.id, course.id),
				),
			);
	} else if (
		params.body.handoverType === "patient_termination_art32_zozpp" ||
		params.body.handoverType === "clinic_transfer_art32_zozpp"
	) {
		await tx
			.update(orthoTreatmentCourses)
			.set({
				status: "terminated_zozpp",
				terminatedAt: now,
				terminationReason: params.body.reason,
				terminationActJson: {
					actVersion: 1,
					terminatedAt: now.toISOString(),
					courseId: course.id,
					patientId: course.patientId,
					courseType: course.courseType,
					paymentModel: course.paymentModel,
					totalCoursePriceKopecks: financials.totalCoursePriceKopecks,
					totalPaidKopecks: financials.totalPaidKopecks,
					diagnosticsCostKopecks: Number(course.diagnosticsCostKopecks),
					manufacturedHardwareCostKopecks: Number(
						course.manufacturedHardwareCostKopecks,
					),
					completedActivationsCount:
						params.body.clinicalSnapshot.activatedMilestonesCount,
					activationUnitPriceKopecks: Number(course.activationUnitPriceKopecks),
					completedActivationsCostKopecks: financials.incurredActualCostKopecks,
					retentionDeliveredKopecks: Number(course.retentionDeliveredKopecks),
					actualIncurredKopecks: financials.incurredActualCostKopecks,
					refundDueToPatientKopecks: financials.refundDueToPatientKopecks,
					patientAdditionalDueKopecks: financials.patientAdditionalDueKopecks,
					unearnedPayrollClawbackKopecks:
						financials.doctorClawbackOrHoldKopecks,
					excludedFutureUnmanufacturedKopecks: financials.newDoctorPoolKopecks,
					reason: params.body.reason,
					legalBasisNote:
						"Передача / расторжение ортодонтического курса по ст. 32 ЗоЗПП: удержаны исключительно фактически понесённые расходы.",
				},
				updatedAt: now,
			})
			.where(
				and(
					eq(orthoTreatmentCourses.organizationId, params.organizationId),
					eq(orthoTreatmentCourses.id, course.id),
				),
			);
	}

	await recordAuditEventInDb(
		params.organizationId,
		{
			entityType: "ortho_treatment_course",
			entityId: course.id,
			action: `ortho.handover_act.${params.body.handoverType}`,
			reason: `refund:${financials.refundDueToPatientKopecks};incurred:${financials.incurredActualCostKopecks}`,
			actorUserId: params.actorUserId ?? null,
		},
		tx,
	);

	return { act, financials };
}

export async function listOrthodonticHandoverActsInTx(
	tx: TenantDb,
	organizationId: string,
	patientId?: string | undefined,
) {
	return tx
		.select()
		.from(orthodonticHandoverActs)
		.where(
			patientId
				? and(
						eq(orthodonticHandoverActs.organizationId, organizationId),
						eq(orthodonticHandoverActs.patientId, patientId),
					)
				: eq(orthodonticHandoverActs.organizationId, organizationId),
		)
		.orderBy(desc(orthodonticHandoverActs.createdAt))
		.limit(100);
}
