import {
	computePerioHealingDelta,
	resolveValidIanaTimeZone,
	wallClockToUtcInTimeZone,
	type PerioHealingPoint,
	type PerioHealingTimelineResponse,
	type ScheduleSptRecallBody,
} from "@dental/shared";
import { DEFAULT_CLINIC_TIMEZONE, getClinicWallClockParts } from "@dental/shared/time/clinicTime";
import { and, asc, desc, eq } from "drizzle-orm";
import type { TenantDb } from "../../db/rls.js";
import {
	autopilotSequences,
	patients,
	periodontogramSnapshots,
} from "../../db/schema.js";
import { clinicTimeZone } from "../reports/managerReports/timezone.js";

export class AestheticPerioServiceError extends Error {
	readonly statusCode: number;
	readonly code: string;

	constructor(statusCode: number, code: string, message: string) {
		super(message);
		this.name = "AestheticPerioServiceError";
		this.statusCode = statusCode;
		this.code = code;
	}
}

async function assertPatientInTenant(
	tx: TenantDb,
	organizationId: string,
	patientId: string,
): Promise<void> {
	const [row] = await tx
		.select({ id: patients.id })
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
}

function parseNumericColumn(val: unknown, fallback = 0): number {
	if (typeof val === "number" && Number.isFinite(val)) return val;
	if (typeof val === "string") {
		const parsed = Number.parseFloat(val);
		if (Number.isFinite(parsed)) return parsed;
	}
	return fallback;
}

export async function getPatientPerioHealingTimeline(
	tx: TenantDb,
	organizationId: string,
	patientId: string,
): Promise<PerioHealingTimelineResponse> {
	await assertPatientInTenant(tx, organizationId, patientId);

	const rows = await tx
		.select({
			id: periodontogramSnapshots.id,
			recordedAt: periodontogramSnapshots.recordedAt,
			status: periodontogramSnapshots.status,
			captureMode: periodontogramSnapshots.captureMode,
			bopPercent: periodontogramSnapshots.bopPercent,
			plaqueIndexPercent: periodontogramSnapshots.plaqueIndexPercent,
			piScore: periodontogramSnapshots.piScore,
			pocketGte5Count: periodontogramSnapshots.pocketGte5Count,
			recessionGte3Count: periodontogramSnapshots.recessionGte3Count,
			mobilityCount: periodontogramSnapshots.mobilityCount,
			recallRecommendedAt: periodontogramSnapshots.recallRecommendedAt,
			showcasePublished: periodontogramSnapshots.showcasePublished,
			indices: periodontogramSnapshots.indices,
		})
		.from(periodontogramSnapshots)
		.where(
			and(
				eq(periodontogramSnapshots.organizationId, organizationId),
				eq(periodontogramSnapshots.patientId, patientId),
			),
		)
		.orderBy(asc(periodontogramSnapshots.recordedAt))
		.limit(50);

	const points: PerioHealingPoint[] = rows.map((row) => {
		const idx = row.indices;
		const bopFromIndices =
			idx && typeof idx.bop_pct === "number" ? idx.bop_pct : 0;
		const piFromIndices =
			idx && typeof idx.pi_pct === "number" ? idx.pi_pct : 0;
		const deepCountFromIndices =
			idx && typeof idx.deep_pockets_count === "number"
				? idx.deep_pockets_count
				: 0;
		const meanPocketFromIndices =
			idx && typeof idx.cal_mean_mm === "number" ? idx.cal_mean_mm : 0;
		const maxPocketFromIndices =
			idx && typeof idx.max_pd_mm === "number" ? idx.max_pd_mm : 0;

		const bopVal = parseNumericColumn(row.bopPercent, bopFromIndices);
		const plaqueVal = parseNumericColumn(row.plaqueIndexPercent, piFromIndices);
		const piVal =
			row.piScore !== null && row.piScore !== undefined
				? parseNumericColumn(row.piScore, plaqueVal)
				: plaqueVal;

		const captureMode =
			row.captureMode === "voice_stream" || row.captureMode === "mixed"
				? row.captureMode
				: "manual";
		const status = row.status === "closed" ? "closed" : "draft";

		return {
			snapshotId: row.id,
			recordedAt: row.recordedAt.toISOString(),
			status,
			captureMode,
			bopPercent: bopVal > 0 ? bopVal : bopFromIndices,
			plaqueIndexPercent: plaqueVal > 0 ? plaqueVal : piFromIndices,
			piScore: piVal,
			meanPocketDepthMm: meanPocketFromIndices,
			maxPocketDepthMm: maxPocketFromIndices,
			pocketGte5Count:
				row.pocketGte5Count > 0 ? row.pocketGte5Count : deepCountFromIndices,
			recessionGte3Count: row.recessionGte3Count,
			mobilityCount: row.mobilityCount,
			recallRecommendedAt: row.recallRecommendedAt
				? row.recallRecommendedAt.toISOString()
				: null,
			showcasePublished: row.showcasePublished,
		};
	});

	return {
		patientId,
		points,
		deltaSummary: computePerioHealingDelta(points, 3),
	};
}

export async function schedulePatientSptRecall(
	tx: TenantDb,
	organizationId: string,
	patientId: string,
	body: ScheduleSptRecallBody,
) {
	await assertPatientInTenant(tx, organizationId, patientId);

	const [targetSnapshot] = body.snapshotId
		? await tx
				.select({ id: periodontogramSnapshots.id })
				.from(periodontogramSnapshots)
				.where(
					and(
						eq(periodontogramSnapshots.id, body.snapshotId),
						eq(periodontogramSnapshots.organizationId, organizationId),
						eq(periodontogramSnapshots.patientId, patientId),
					),
				)
				.limit(1)
		: await tx
				.select({ id: periodontogramSnapshots.id })
				.from(periodontogramSnapshots)
				.where(
					and(
						eq(periodontogramSnapshots.organizationId, organizationId),
						eq(periodontogramSnapshots.patientId, patientId),
					),
				)
				.orderBy(desc(periodontogramSnapshots.recordedAt))
				.limit(1);

	const intervalMonths = body.intervalMonths ?? 3;
	const now = new Date();
	const resolvedTz = resolveValidIanaTimeZone(
		await clinicTimeZone(organizationId, tx),
		DEFAULT_CLINIC_TIMEZONE,
	);
	const wallNow = getClinicWallClockParts(now, resolvedTz);
	const shiftedAnchor = new Date(
		Date.UTC(wallNow.year, wallNow.month - 1 + intervalMonths, wallNow.day),
	);
	const shiftedYmd = `${String(shiftedAnchor.getUTCFullYear()).padStart(4, "0")}-${String(shiftedAnchor.getUTCMonth() + 1).padStart(2, "0")}-${String(shiftedAnchor.getUTCDate()).padStart(2, "0")}`;
	const recommendedAt =
		wallClockToUtcInTimeZone(shiftedYmd, wallNow.hour, wallNow.minute, resolvedTz) ??
		new Date(now.getTime() + intervalMonths * 30 * 86_400_000);

	const entityId = targetSnapshot?.id ?? patientId;

	const [sequence] = await tx
		.insert(autopilotSequences)
		.values({
			organizationId,
			patientId,
			sequenceKind: "hygiene_recall",
			entityType: targetSnapshot ? "periodontogram_snapshot" : "patient",
			entityId,
			status: "active",
			currentStep: 0,
			nextStepAt: recommendedAt,
			metadataJson: {
				sptRecallIntervalMonths: intervalMonths,
				scope: "service",
				preferredChannel: body.preferredChannel ?? "portal",
				note: body.note ?? "Поддерживающая пародонтальная терапия и контроль заживления",
			},
		})
		.returning({
			id: autopilotSequences.id,
			nextStepAt: autopilotSequences.nextStepAt,
			status: autopilotSequences.status,
		});

	if (!sequence) {
		throw new AestheticPerioServiceError(
			500,
			"RecallCreateFailed",
			"Не удалось запланировать контрольный визит.",
		);
	}

	if (targetSnapshot) {
		await tx
			.update(periodontogramSnapshots)
			.set({
				recallRecommendedAt: recommendedAt,
				recallSequenceId: sequence.id,
				updatedAt: new Date(),
			})
			.where(
				and(
					eq(periodontogramSnapshots.id, targetSnapshot.id),
					eq(periodontogramSnapshots.organizationId, organizationId),
				),
			);
	}

	return {
		sequenceId: sequence.id,
		patientId,
		snapshotId: targetSnapshot?.id ?? null,
		intervalMonths,
		recommendedAt: recommendedAt.toISOString(),
		status: sequence.status,
	};
}
