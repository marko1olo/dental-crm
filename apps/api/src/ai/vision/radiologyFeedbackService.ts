import { createHash } from "node:crypto";
import { and, asc, eq, gte, sql } from "drizzle-orm";
import type {
	RadiologyAiFeedbackCreateRequest,
	RadiologyFeedbackCalibrationResponse,
} from "@dental/shared";
import { imagingStudies } from "../../db/schema/imaging.js";
import { radiologyAiFeedback } from "../../db/schema/v2v5ClinicalAiBrain.js";
import type { TenantDb } from "../../db/rls.js";

const DEFAULT_THRESHOLD = 0.55;
const MIN_CALIBRATED_THRESHOLD = 0.35;
const MAX_CALIBRATED_THRESHOLD = 0.85;

export interface RadiologyFeedbackStatsRow {
	total_count: number;
	false_positive_count: number;
	confirmed_count: number;
}

function readNumericStat(row: unknown, key: string, fallback: number): number {
	if (row === null || typeof row !== "object") return fallback;
	const value = Reflect.get(row, key);
	if (typeof value === "number" && Number.isFinite(value)) return value;
	const parsed = Number(value ?? fallback);
	return Number.isFinite(parsed) ? parsed : fallback;
}

export async function recordRadiologyAiFeedback(
	tx: TenantDb,
	organizationId: string,
	doctorId: string,
	input: RadiologyAiFeedbackCreateRequest,
): Promise<RadiologyFeedbackCalibrationResponse> {
	const [study] = await tx
		.select({
			id: imagingStudies.id,
			modality: imagingStudies.modality,
			sourceName: imagingStudies.sourceName,
		})
		.from(imagingStudies)
		.where(
			and(
				eq(imagingStudies.organizationId, organizationId),
				eq(imagingStudies.id, input.studyId),
			),
		)
		.limit(1);

	if (!study) {
		throw new Error("STUDY_NOT_FOUND");
	}

	const effectiveDeviceModel =
		input.deviceModel?.trim() || study.sourceName?.trim() || "unknown_device";
	const effectiveModality = input.modality ?? "radiograph_2d";

	const [inserted] = await tx
		.insert(radiologyAiFeedback)
		.values({
			organizationId,
			imagingStudyId: input.studyId,
			findingId: input.findingId ?? null,
			doctorId,
			deviceModel: effectiveDeviceModel,
			modality: effectiveModality,
			fdiTooth: input.fdiTooth ?? null,
			originalClass: input.originalClass.trim(),
			originalConfidence: input.originalConfidence.toFixed(3),
			clinicianVerdict: input.clinicianVerdict,
			correctedClass: input.correctedClass ?? null,
			correctedBboxJson: input.correctedBbox ?? null,
			clinicalNote: input.clinicalNote ?? null,
		})
		.returning({ id: radiologyAiFeedback.id });

	if (!inserted) {
		throw new Error("FAILED_TO_INSERT_FEEDBACK");
	}

	const statsResult = await tx.execute(sql`
		SELECT
			COUNT(*)::int AS total_count,
			COUNT(*) FILTER (WHERE clinician_verdict = 'rejected_false_positive')::int AS false_positive_count,
			COUNT(*) FILTER (WHERE clinician_verdict = 'confirmed')::int AS confirmed_count
		FROM radiology_ai_feedback
		WHERE organization_id = ${organizationId}::uuid
			AND device_model = ${effectiveDeviceModel}
			AND original_class = ${input.originalClass.trim()}
	`);

	const row: unknown = statsResult.rows?.[0];
	const totalSamples = Math.max(1, readNumericStat(row, "total_count", 1));
	const fpCount = readNumericStat(row, "false_positive_count", 0);
	const confirmedCount = readNumericStat(row, "confirmed_count", 0);

	const fpRate = Number((fpCount / totalSamples).toFixed(3));
	// Calibration rule: raise threshold when false positives dominate, gently lower when confirmations dominate.
	let calibrated = DEFAULT_THRESHOLD + fpRate * 0.25 - (confirmedCount / totalSamples) * 0.08;
	calibrated = Math.min(
		MAX_CALIBRATED_THRESHOLD,
		Math.max(MIN_CALIBRATED_THRESHOLD, Number(calibrated.toFixed(3))),
	);

	return {
		feedbackId: inserted.id,
		studyId: input.studyId,
		deviceModel: effectiveDeviceModel,
		originalClass: input.originalClass.trim(),
		recommendedConfidenceThreshold: calibrated,
		totalFeedbackSamples: totalSamples,
		falsePositiveRate: fpRate,
	};
}

export async function getCalibratedConfidenceThreshold(
	tx: TenantDb,
	organizationId: string,
	deviceModel: string,
	originalClass: string,
): Promise<number> {
	const since = new Date(Date.now() - 90 * 24 * 60 * 60 * 1000);
	const rows = await tx
		.select({
			clinicianVerdict: radiologyAiFeedback.clinicianVerdict,
		})
		.from(radiologyAiFeedback)
		.where(
			and(
				eq(radiologyAiFeedback.organizationId, organizationId),
				eq(radiologyAiFeedback.deviceModel, deviceModel),
				eq(radiologyAiFeedback.originalClass, originalClass),
				gte(radiologyAiFeedback.createdAt, since),
			),
		)
		.orderBy(asc(radiologyAiFeedback.createdAt))
		.limit(200);

	if (rows.length === 0) {
		return DEFAULT_THRESHOLD;
	}

	let fp = 0;
	let confirmed = 0;
	for (const r of rows) {
		if (r.clinicianVerdict === "rejected_false_positive") fp += 1;
		if (r.clinicianVerdict === "confirmed") confirmed += 1;
	}
	const fpRate = fp / rows.length;
	const confRate = confirmed / rows.length;
	const calibrated = DEFAULT_THRESHOLD + fpRate * 0.25 - confRate * 0.08;
	return Math.min(
		MAX_CALIBRATED_THRESHOLD,
		Math.max(MIN_CALIBRATED_THRESHOLD, Number(calibrated.toFixed(3))),
	);
}

export function hashFeedbackDeviceSignature(deviceModel: string): string {
	return createHash("sha256").update(deviceModel).digest("hex").slice(0, 16);
}
