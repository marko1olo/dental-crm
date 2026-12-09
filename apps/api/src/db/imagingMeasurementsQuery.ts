import { randomUUID } from "node:crypto";
import { and, eq, ne } from "drizzle-orm";
import {
	normalizeVisionBox,
	type NormalizedVisionBox,
	type VisionAttentionZone,
} from "../ai/vision/visionTypes.js";
import { toPlainRecord, toPlainRecordOrNull } from "../lib/safeHttpJson.js";
import { type TenantDb } from "./client.js";
import * as schema from "./schema.js";
import { withTenantReadCtx, withTenantWriteCtx } from "./rls.js";

function mapImagingAnnotationRow(
	r: typeof schema.imagingAnnotations.$inferSelect,
): ImagingMeasurementRecord {
	return {
		id: r.id,
		organizationId: r.organizationId,
		studyId: r.studyId,
		patientId: r.patientId,
		toothCode: r.toothCode,
		toothNumber: r.toothCode,
		annotationType: r.annotationType,
		coordinates: toPlainRecord(r.coordinates),
		measurements: toPlainRecordOrNull(r.measurements),
		notes: r.notes,
		createdAt: r.createdAt.toISOString(),
		updatedAt: r.updatedAt.toISOString(),
	};
}

export interface ImagingMeasurementRecord {
	id: string;
	organizationId: string;
	studyId: string;
	patientId: string;
	toothCode: string | null;
	toothNumber: string | null;
	annotationType: string;
	coordinates: Record<string, unknown>;
	measurements: Record<string, unknown> | null;
	notes: string | null;
	createdAt: string;
	updatedAt: string;
}

export async function getImagingAnnotationsForStudy(
	organizationId: string,
	studyId: string,
	txOverride?: TenantDb | undefined,
): Promise<ImagingMeasurementRecord[]> {
	const runQuery = async (tx: TenantDb) => {
		const records = await tx
			.select()
			.from(schema.imagingAnnotations)
			.where(
				and(
					eq(schema.imagingAnnotations.organizationId, organizationId),
					eq(schema.imagingAnnotations.studyId, studyId),
				),
			)
			.orderBy(schema.imagingAnnotations.createdAt);

		return records.map(mapImagingAnnotationRow);
	};
	return txOverride
		? runQuery(txOverride)
		: withTenantReadCtx(organizationId, runQuery);
}

export async function saveImagingMeasurementsForStudy(
	organizationId: string,
	studyId: string,
	patientId: string,
	measurements: Array<{
		id?: string | undefined;
		toothCode?: string | null | undefined;
		annotationType?: string | undefined;
		coordinates: Record<string, unknown>;
		measurements?: Record<string, unknown> | null | undefined;
		notes?: string | null | undefined;
	}>,
	targetDb?: TenantDb | undefined,
): Promise<ImagingMeasurementRecord[]> {
	const runSave = async (tx: TenantDb): Promise<ImagingMeasurementRecord[]> => {
		// Preserve AI findings when doctor replaces manual measurements
		await tx
			.delete(schema.imagingAnnotations)
			.where(
				and(
					eq(schema.imagingAnnotations.organizationId, organizationId),
					eq(schema.imagingAnnotations.studyId, studyId),
					ne(schema.imagingAnnotations.annotationType, "ai_finding"),
				),
			);

		if (measurements.length === 0) return [];

		const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
		const now = new Date();
		const inserted = await tx
			.insert(schema.imagingAnnotations)
			.values(
				measurements.map((m) => ({
					id: m.id && UUID_REGEX.test(m.id) ? m.id : randomUUID(),
					organizationId,
					studyId,
					patientId,
					toothCode: m.toothCode ?? null,
					annotationType: m.annotationType ?? "distance",
					coordinates: m.coordinates,
					measurements: m.measurements ?? null,
					notes: m.notes ?? null,
					createdAt: now,
					updatedAt: now,
				})),
			)
			.returning();

		return inserted.map(mapImagingAnnotationRow);
	};

	if (targetDb) {
		return runSave(targetDb);
	}
	return withTenantWriteCtx(organizationId, async (tx) => runSave(tx));
}

export async function saveImagingAiAnnotationsForStudy(
	organizationId: string,
	studyId: string,
	patientId: string,
	toothUpdates: Array<{
		code: string;
		state: string;
		visualRegionNote?: string | undefined;
		diagnosisOrFinding?: string | undefined;
		notes?: string | undefined;
		bbox?: NormalizedVisionBox | undefined;
		zoneBox?: NormalizedVisionBox | undefined;
	}>,
	txOverride?: TenantDb | undefined,
): Promise<ImagingMeasurementRecord[]> {
	const runSave = async (tx: TenantDb): Promise<ImagingMeasurementRecord[]> => {
		// Only delete existing AI findings for this study, preserving doctor's manual annotations!
		await tx
			.delete(schema.imagingAnnotations)
			.where(
				and(
					eq(schema.imagingAnnotations.organizationId, organizationId),
					eq(schema.imagingAnnotations.studyId, studyId),
					eq(schema.imagingAnnotations.annotationType, "ai_finding"),
				),
			);

		if (toothUpdates.length === 0) return [];

		const now = new Date();
		const inserted = await tx
			.insert(schema.imagingAnnotations)
			.values(
				toothUpdates.map((u) => {
					const box = normalizeVisionBox(u.bbox ?? u.zoneBox);
					const regionNote = u.visualRegionNote ?? u.diagnosisOrFinding;
					return {
						id: randomUUID(),
						organizationId,
						studyId,
						patientId,
						toothCode: u.code,
						annotationType: "ai_finding",
						coordinates: {
							source: "ai_vision_analysis",
							toothCode: u.code,
							...(box ? { bbox: box, zoneBox: box } : {}),
						},
						measurements: { state: u.state, visualRegionNote: regionNote ?? u.state },
						notes: regionNote
							? `${regionNote}${u.notes ? ` (${u.notes})` : ""}`
							: (u.notes ?? null),
						createdAt: now,
						updatedAt: now,
					};
				}),
			)
			.returning();

		return inserted.map(mapImagingAnnotationRow);
	};

	if (txOverride) {
		return runSave(txOverride);
	}
	return withTenantWriteCtx(organizationId, runSave);
}

export async function saveRadiologyAiFindingsForStudy(
	input: {
		organizationId: string;
		studyId: string;
		patientId?: string | null | undefined;
		summary: string;
		toothUpdates: Array<{
			code: string;
			state: string;
			visualRegionNote?: string | undefined;
			diagnosisOrFinding?: string | undefined;
			notes?: string | undefined;
			bbox?: NormalizedVisionBox | undefined;
			zoneBox?: NormalizedVisionBox | undefined;
		}>;
		attentionZones?: VisionAttentionZone[] | undefined;
		confidenceScore?: string | undefined;
	},
	txOverride?: TenantDb | undefined,
): Promise<void> {
	const runPersist = async (tx: TenantDb): Promise<void> => {
		await tx
			.delete(schema.radiologyAiFindings)
			.where(
				and(
					eq(schema.radiologyAiFindings.organizationId, input.organizationId),
					eq(schema.radiologyAiFindings.imagingStudyId, input.studyId),
				),
			);

		const normalizedUpdates = input.toothUpdates.map((u) => {
			const regionNote = u.visualRegionNote ?? u.diagnosisOrFinding;
			return {
				code: u.code,
				state: u.state,
				...(regionNote !== undefined ? { visualRegionNote: regionNote } : {}),
				...(u.notes !== undefined ? { notes: u.notes } : {}),
				...(u.bbox !== undefined ? { bbox: u.bbox } : {}),
				...(u.zoneBox !== undefined ? { zoneBox: u.zoneBox } : {}),
			};
		});

		await tx.insert(schema.radiologyAiFindings).values({
			organizationId: input.organizationId,
			imagingStudyId: input.studyId,
			patientId: input.patientId ?? null,
			findingsJson: {
				summary: input.summary,
				toothUpdates: normalizedUpdates,
				attentionZones: input.attentionZones ?? [],
			},
			confidenceScore: input.confidenceScore ?? "0.850",
		});
	};

	if (txOverride) {
		await runPersist(txOverride);
		return;
	}
	await withTenantWriteCtx(input.organizationId, runPersist);
}
