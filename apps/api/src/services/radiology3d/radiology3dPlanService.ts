import {
	cbctMultiImplantPlanUpsertSchema,
	cbctSinusGbrAssessRequestSchema,
	cbctStlRegistrationUpsertSchema,
	evaluateMultiImplantBiomechanics,
	V3_3D_ADVISORY_DISCLAIMER_RU,
	type CbctMultiImplantPlanUpsertInput,
	type CbctSinusGbrAssessRequestInput,
	type CbctStlRegistrationUpsertInput,
} from "@dental/shared";
import { and, desc, eq } from "drizzle-orm";
import type { TenantDb } from "../../db/client.js";
import {
	cbctMultiImplantPlans,
	cbctSinusGbrAssessments,
	cbctStlRegistrations,
	cbctSurgicalGuideExports,
	imagingStudies,
	patients,
	radiologyAiFindings,
} from "../../db/schema.js";
import { recordAuditEventInDb } from "../../db/auditQuery.js";
import { toSafeKopecksNumber } from "../../core/safeJson.js";
import { Radiology3dDomainError } from "./radiology3dErrors.js";

function serializeMultiImplantPlanRow<
	T extends { estimatedProstheticCostKopecks: bigint | number },
>(row: T) {
	return {
		...row,
		estimatedProstheticCostKopecks: toSafeKopecksNumber(
			row.estimatedProstheticCostKopecks,
		),
	};
}

function serializeSurgicalGuideExportRow<
	T extends { guideFeeKopecks: bigint | number },
>(row: T) {
	return {
		...row,
		guideFeeKopecks: toSafeKopecksNumber(row.guideFeeKopecks),
	};
}

async function assertStudyInTenant(
	tx: TenantDb,
	organizationId: string,
	studyId: string,
) {
	const [study] = await tx
		.select({
			id: imagingStudies.id,
			patientId: imagingStudies.patientId,
		})
		.from(imagingStudies)
		.where(
			and(
				eq(imagingStudies.id, studyId),
				eq(imagingStudies.organizationId, organizationId),
			),
		)
		.limit(1);
	if (!study) {
		throw new Radiology3dDomainError(
			404,
			"ImagingStudyNotFound",
			"КЛКТ-исследование не найдено в текущей клинике.",
		);
	}
	return study;
}

async function resolveOptionalPatientId(
	tx: TenantDb,
	organizationId: string,
	explicitPatientId: string | null | undefined,
	studyPatientId: string | null | undefined,
): Promise<string | null> {
	const candidate = explicitPatientId ?? studyPatientId ?? null;
	if (!candidate) return null;
	const [row] = await tx
		.select({ id: patients.id })
		.from(patients)
		.where(
			and(
				eq(patients.id, candidate),
				eq(patients.organizationId, organizationId),
			),
		)
		.limit(1);
	if (!row) {
		throw new Radiology3dDomainError(
			404,
			"PatientNotFound",
			"Пациент не найден в текущей клинике.",
		);
	}
	return row.id;
}

export async function getDigitalPlanSummary(
	tx: TenantDb,
	organizationId: string,
	studyId: string,
) {
	await assertStudyInTenant(tx, organizationId, studyId);

	const stlRegistrations = await tx
		.select()
		.from(cbctStlRegistrations)
		.where(
			and(
				eq(cbctStlRegistrations.organizationId, organizationId),
				eq(cbctStlRegistrations.imagingStudyId, studyId),
				eq(cbctStlRegistrations.status, "active"),
			),
		)
		.orderBy(desc(cbctStlRegistrations.createdAt))
		.limit(4);

	const [latestMultiImplantPlan] = await tx
		.select()
		.from(cbctMultiImplantPlans)
		.where(
			and(
				eq(cbctMultiImplantPlans.organizationId, organizationId),
				eq(cbctMultiImplantPlans.imagingStudyId, studyId),
			),
		)
		.orderBy(desc(cbctMultiImplantPlans.createdAt))
		.limit(1);

	const sinusGbrAssessments = await tx
		.select()
		.from(cbctSinusGbrAssessments)
		.where(
			and(
				eq(cbctSinusGbrAssessments.organizationId, organizationId),
				eq(cbctSinusGbrAssessments.imagingStudyId, studyId),
			),
		)
		.orderBy(desc(cbctSinusGbrAssessments.createdAt))
		.limit(8);

	const surgicalGuideExports = await tx
		.select()
		.from(cbctSurgicalGuideExports)
		.where(
			and(
				eq(cbctSurgicalGuideExports.organizationId, organizationId),
				eq(cbctSurgicalGuideExports.imagingStudyId, studyId),
			),
		)
		.orderBy(desc(cbctSurgicalGuideExports.createdAt))
		.limit(10);

	const aiFindings = await tx
		.select()
		.from(radiologyAiFindings)
		.where(
			and(
				eq(radiologyAiFindings.organizationId, organizationId),
				eq(radiologyAiFindings.imagingStudyId, studyId),
			),
		)
		.orderBy(desc(radiologyAiFindings.createdAt))
		.limit(10);

	return {
		studyId,
		stlRegistrations,
		multiImplantPlan: latestMultiImplantPlan
			? serializeMultiImplantPlanRow(latestMultiImplantPlan)
			: null,
		sinusGbrAssessments,
		surgicalGuideExports: surgicalGuideExports.map(
			serializeSurgicalGuideExportRow,
		),
		aiFindings,
	};
}

export async function upsertStlRegistration(
	tx: TenantDb,
	organizationId: string,
	userId: string | null,
	rawInput: CbctStlRegistrationUpsertInput,
) {
	const input = cbctStlRegistrationUpsertSchema.parse(rawInput);
	const study = await assertStudyInTenant(
		tx,
		organizationId,
		input.imagingStudyId,
	);
	const patientId = await resolveOptionalPatientId(
		tx,
		organizationId,
		input.patientId,
		study.patientId,
	);

	// Supersede prior active registration for the same jaw & study
	await tx
		.update(cbctStlRegistrations)
		.set({ status: "superseded", updatedAt: new Date() })
		.where(
			and(
				eq(cbctStlRegistrations.organizationId, organizationId),
				eq(cbctStlRegistrations.imagingStudyId, input.imagingStudyId),
				eq(cbctStlRegistrations.jaw, input.jaw),
				eq(cbctStlRegistrations.status, "active"),
			),
		);

	const [inserted] = await tx
		.insert(cbctStlRegistrations)
		.values({
			organizationId,
			imagingStudyId: input.imagingStudyId,
			patientId,
			jaw: input.jaw,
			scanFormat: input.scanFormat,
			scanSha256: input.scanSha256.toLowerCase(),
			storageKey: input.storageKey ?? null,
			scrubbedHeader: input.scrubbedHeader,
			rigidMatrix4x4: input.rigidMatrix4x4,
			rmsErrorMm: input.rmsErrorMm.toFixed(3),
			p95ErrorMm: input.p95ErrorMm.toFixed(3),
			correspondenceRatio: input.correspondenceRatio.toFixed(4),
			landmarkCount: input.landmarkCount,
			registrationMode: input.registrationMode,
			status: "active",
			createdByUserId: userId,
		})
		.returning();

	if (!inserted) {
		throw new Radiology3dDomainError(
			500,
			"StlRegistrationInsertFailed",
			"Не удалось сохранить регистрацию STL-модели.",
		);
	}

	await recordAuditEventInDb(
		organizationId,
		{
			entityType: "cbct_stl_registration",
			entityId: inserted.id,
			action: "upsert",
			actorUserId: userId,
			reason: `jaw=${input.jaw};rms=${input.rmsErrorMm.toFixed(2)}mm;scrubbed=${input.scrubbedHeader}`,
		},
		tx,
	);

	return inserted;
}

export async function upsertMultiImplantPlan(
	tx: TenantDb,
	organizationId: string,
	userId: string | null,
	studyId: string,
	rawInput: CbctMultiImplantPlanUpsertInput,
) {
	const input = cbctMultiImplantPlanUpsertSchema.parse(rawInput);
	const study = await assertStudyInTenant(tx, organizationId, studyId);
	const patientId = await resolveOptionalPatientId(
		tx,
		organizationId,
		input.patientId,
		study.patientId,
	);

	if (input.stlRegistrationId) {
		const [reg] = await tx
			.select({ id: cbctStlRegistrations.id })
			.from(cbctStlRegistrations)
			.where(
				and(
					eq(cbctStlRegistrations.id, input.stlRegistrationId),
					eq(cbctStlRegistrations.organizationId, organizationId),
				),
			)
			.limit(1);
		if (!reg) {
			throw new Radiology3dDomainError(
				404,
				"StlRegistrationNotFound",
				"Указанная регистрация STL не найдена в текущей клинике.",
			);
		}
	}

	// Authoritative server-side biomechanical calculation (no blind client trust)
	const biomechanics = evaluateMultiImplantBiomechanics({
		protocolType: input.protocolType,
		jaw: input.jaw,
		cantileverPolicy: input.cantileverPolicy,
		implants: input.implants,
	});

	const [inserted] = await tx
		.insert(cbctMultiImplantPlans)
		.values({
			organizationId,
			imagingStudyId: studyId,
			patientId,
			stlRegistrationId: input.stlRegistrationId ?? null,
			protocolType: input.protocolType,
			jaw: input.jaw,
			apSpreadMm: biomechanics.apSpreadMm.toFixed(2),
			cantileverLeftMm: biomechanics.cantileverLeftMm.toFixed(2),
			cantileverRightMm: biomechanics.cantileverRightMm.toFixed(2),
			maxCantileverRatio: biomechanics.maxCantileverRatio.toFixed(3),
			insertionPathUnitVec: [
				biomechanics.optimalInsertionPathUnit[0],
				biomechanics.optimalInsertionPathUnit[1],
				biomechanics.optimalInsertionPathUnit[2],
			],
			maxDivergenceDeg: biomechanics.maxFixtureDivergenceDeg.toFixed(2),
			passiveFitStatus: biomechanics.passiveFitStatus,
			implantsJson: input.implants,
			biomechanicsAuditJson: {
				supportPolygonAreaMm2: biomechanics.supportPolygonAreaMm2,
				maxAllowedCantileverMm: biomechanics.maxAllowedCantileverMm,
				cantileverOverload: biomechanics.cantileverOverload,
				maxProstheticDivergenceDeg: biomechanics.maxProstheticDivergenceDeg,
				minBodyDistanceMm: biomechanics.minBodyDistanceMm,
				minSleeveClearanceMm: biomechanics.minSleeveClearanceMm,
				implants: biomechanics.implants,
				collisions: biomechanics.collisions,
				warnings: biomechanics.warnings,
			},
			estimatedProstheticCostKopecks: BigInt(input.estimatedProstheticCostKopecks),
			status: input.status,
			createdByUserId: userId,
		})
		.returning();

	if (!inserted) {
		throw new Radiology3dDomainError(
			500,
			"MultiImplantPlanInsertFailed",
			"Не удалось сохранить ортопедо-имплантологический план.",
		);
	}

	await recordAuditEventInDb(
		organizationId,
		{
			entityType: "cbct_multi_implant_plan",
			entityId: inserted.id,
			action: "upsert",
			actorUserId: userId,
			reason: `protocol=${input.protocolType};count=${input.implants.length};ap=${biomechanics.apSpreadMm}`,
		},
		tx,
	);

	return {
		plan: serializeMultiImplantPlanRow(inserted),
		biomechanics,
	};
}

export async function recordSinusGbrAssessment(
	tx: TenantDb,
	organizationId: string,
	userId: string | null,
	rawInput: CbctSinusGbrAssessRequestInput,
) {
	const input = cbctSinusGbrAssessRequestSchema.parse(rawInput);
	const study = await assertStudyInTenant(
		tx,
		organizationId,
		input.imagingStudyId,
	);
	const patientId = await resolveOptionalPatientId(
		tx,
		organizationId,
		input.patientId,
		study.patientId,
	);

	const [inserted] = await tx
		.insert(cbctSinusGbrAssessments)
		.values({
			organizationId,
			imagingStudyId: input.imagingStudyId,
			patientId,
			side: input.side,
			targetToothFdi: input.targetToothFdi ?? null,
			procedureType: input.procedureType,
			residualBoneHeightMm: input.residualBoneHeightMm.toFixed(2),
			plannedLiftHeightMm: input.plannedLiftHeightMm.toFixed(2),
			schneiderianMembraneMm:
				input.schneiderianMembraneMm !== null &&
				input.schneiderianMembraneMm !== undefined
					? input.schneiderianMembraneMm.toFixed(2)
					: null,
			membraneStatus: input.membraneStatus,
			septaDetected: input.septaDetected,
			septaCount: input.septaCount,
			psaArteryDetected: input.psaArteryDetected,
			psaDiameterMm:
				input.psaDiameterMm !== null && input.psaDiameterMm !== undefined
					? input.psaDiameterMm.toFixed(2)
					: null,
			psaHeightFromCrestMm:
				input.psaHeightFromCrestMm !== null &&
				input.psaHeightFromCrestMm !== undefined
					? input.psaHeightFromCrestMm.toFixed(2)
					: null,
			estimatedGraftVolumeCm3: input.estimatedGraftVolumeCm3.toFixed(3),
			recommendedMaterialVolumeCm3:
				input.recommendedMaterialVolumeCm3.toFixed(3),
			assessmentJson: {
				voxelCount: input.voxelCount ?? 0,
				notes: input.notes ?? null,
			},
			advisoryDisclaimer: V3_3D_ADVISORY_DISCLAIMER_RU,
			createdByUserId: userId,
		})
		.returning();

	if (!inserted) {
		throw new Radiology3dDomainError(
			500,
			"SinusGbrInsertFailed",
			"Не удалось сохранить расчёт объёма аугментации пазухи.",
		);
	}

	await recordAuditEventInDb(
		organizationId,
		{
			entityType: "cbct_sinus_gbr_assessment",
			entityId: inserted.id,
			action: "create",
			actorUserId: userId,
			reason: `side=${input.side};vol=${input.estimatedGraftVolumeCm3.toFixed(2)}cm3`,
		},
		tx,
	);

	return inserted;
}
