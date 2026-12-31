import type { ImagingStudy } from "@dental/shared";
import { and, eq } from "drizzle-orm";
import { db, type TenantDb } from "../client.js";
import * as schema from "../schema.js";
import { mapImagingStudy, mapXrayScanToImagingStudy } from "./imagingMappers.js";

const MIRRORABLE_XRAY_KINDS = new Set(["periapical", "bitewing", "opg", "other"]);
const MAX_PATIENT_MERGE_HOPS = 5;

function inferXrayMimeType(storagePath: string | null | undefined): string {
	if (!storagePath) return "image/jpeg";
	const lower = storagePath.trim().toLowerCase();
	if (lower.endsWith(".dcm") || lower.endsWith(".dicom") || lower.endsWith(".ima")) {
		return "application/dicom";
	}
	if (lower.endsWith(".png")) return "image/png";
	if (lower.endsWith(".webp")) return "image/webp";
	if (lower.endsWith(".gif")) return "image/gif";
	if (lower.endsWith(".tif") || lower.endsWith(".tiff")) return "image/tiff";
	return "image/jpeg";
}

/**
 * Resolves a patient inside the caller's tenant TX, following `mergedIntoPatientId`
 * chains (with cycle & hop guards) so bound imaging studies never attach to merged duplicates.
 */
export async function resolveCanonicalPatientInTx(
	tx: TenantDb,
	organizationId: string,
	patientId: string,
): Promise<{ readonly id: string; readonly fullName: string } | null> {
	const visited = new Set<string>();
	let currentId = patientId;
	let lastValid: { readonly id: string; readonly fullName: string } | null = null;

	for (let hop = 0; hop <= MAX_PATIENT_MERGE_HOPS; hop += 1) {
		if (visited.has(currentId)) break;
		visited.add(currentId);

		const [row] = await tx
			.select({
				id: schema.patients.id,
				fullName: schema.patients.fullName,
				mergedIntoPatientId: schema.patients.mergedIntoPatientId,
			})
			.from(schema.patients)
			.where(
				and(
					eq(schema.patients.organizationId, organizationId),
					eq(schema.patients.id, currentId),
				),
			)
			.limit(1);

		if (!row) {
			return lastValid;
		}
		lastValid = { id: row.id, fullName: row.fullName };
		if (!row.mergedIntoPatientId || row.mergedIntoPatientId === row.id) {
			return lastValid;
		}
		currentId = row.mergedIntoPatientId;
	}

	return lastValid;
}

/**
 * Keeps `xray_scans` synchronized with `imaging_studies` for 2D/OPG studies inside caller TX.
 */
export async function mirrorBoundStudyToXrayScansInTx(
	tx: TenantDb,
	organizationId: string,
	study: ImagingStudy,
	patientId: string,
	mimeType?: string | undefined,
): Promise<void> {
	const [existingXray] = await tx
		.select({ id: schema.xrayScans.id })
		.from(schema.xrayScans)
		.where(
			and(
				eq(schema.xrayScans.organizationId, organizationId),
				eq(schema.xrayScans.id, study.id),
			),
		)
		.limit(1);

	if (existingXray) {
		await tx
			.update(schema.xrayScans)
			.set({ patientId, updatedAt: new Date() })
			.where(
				and(
					eq(schema.xrayScans.organizationId, organizationId),
					eq(schema.xrayScans.id, study.id),
				),
			);
		return;
	}

	if (!MIRRORABLE_XRAY_KINDS.has(study.kind)) {
		return;
	}

	await tx
		.insert(schema.xrayScans)
		.values({
			id: study.id,
			organizationId,
			patientId,
			storagePath: study.storagePath ?? null,
			fileUrl: `/api/imaging/studies/${study.id}/file`,
			originalFilename: study.title,
			mimeType: mimeType ?? inferXrayMimeType(study.storagePath),
			kind: study.kind,
			toothCode: study.toothCode ?? null,
			notes: study.title,
			status: "done",
			capturedAt: study.capturedAt ? new Date(study.capturedAt) : new Date(),
		})
		.onConflictDoNothing();
}

export async function bindPatientToStudyInDb(
	organizationId: string,
	studyId: string,
	patientId: string,
	targetDb: TenantDb = db,
): Promise<ImagingStudy | null> {
	const patient = await resolveCanonicalPatientInTx(targetDb, organizationId, patientId);

	if (!patient) {
		throw new Error("Пациент не найден в базе организации");
	}

	const [updated] = await targetDb
		.update(schema.imagingStudies)
		.set({
			patientId: patient.id,
			status: "available",
			bindingStatus: "manual_bound",
			bindingConfidence: 100,
			aiSummary: `Вручную привязано врачом к пациенту: ${patient.fullName}`,
		})
		.where(
			and(
				eq(schema.imagingStudies.organizationId, organizationId),
				eq(schema.imagingStudies.id, studyId),
			),
		)
		.returning();

	return updated ? mapImagingStudy(updated, patient.fullName) : null;
}

export async function unbindPatientFromStudyInDb(
	organizationId: string,
	studyId: string,
	targetDb: TenantDb = db,
): Promise<ImagingStudy | null> {
	const [updated] = await targetDb
		.update(schema.imagingStudies)
		.set({
			patientId: null,
			bindingStatus: "unassigned",
			bindingConfidence: 0,
			aiSummary: "Исследование отвязано от пациента врачом",
		})
		.where(
			and(
				eq(schema.imagingStudies.organizationId, organizationId),
				eq(schema.imagingStudies.id, studyId),
			),
		)
		.returning();

	return updated ? mapImagingStudy(updated, null) : null;
}

export async function getImagingStudyById(
	organizationId: string,
	id: string,
	targetDb: TenantDb = db,
): Promise<ImagingStudy | null> {
	const [record] = await targetDb
		.select()
		.from(schema.imagingStudies)
		.where(
			and(
				eq(schema.imagingStudies.organizationId, organizationId),
				eq(schema.imagingStudies.id, id),
			),
		)
		.limit(1);
	if (record) return mapImagingStudy(record);

	const [xray] = await targetDb
		.select()
		.from(schema.xrayScans)
		.where(
			and(
				eq(schema.xrayScans.organizationId, organizationId),
				eq(schema.xrayScans.id, id),
			),
		)
		.limit(1);
	return xray ? mapXrayScanToImagingStudy(xray) : null;
}
