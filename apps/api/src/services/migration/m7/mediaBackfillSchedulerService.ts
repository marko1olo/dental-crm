import { and, asc, eq, inArray } from "drizzle-orm";
import type {
	MediaBackfillStatus,
	MigrationMediaBackfillCreateInput,
} from "@dental/shared";
import { withTenantReadCtx, withTenantWriteCtx, type TenantDb } from "../../../db/rls.js";
import {
	clinics,
	migrationBundleSources,
	migrationMediaBackfillJobs,
	migrationStagingRecords,
	type MigrationMediaBackfillJobRow,
} from "../../../db/schema/index.js";
import { createApiLogger, safeLogError } from "../../../observability/logger.js";
import { DEFAULT_CLINIC_TIME_ZONE } from "../../reports/managerReports/timezone.js";
import { M7DomainError } from "./errors.js";

const logger = createApiLogger("mediaBackfillScheduler");

export function getLocalHourInTimezone(date: Date, timeZone: string): number {
	try {
		const formatted = new Intl.DateTimeFormat("en-US", {
			timeZone,
			hour: "2-digit",
			hour12: false,
		}).format(date);
		const parsed = Number.parseInt(formatted, 10);
		return Number.isFinite(parsed) ? parsed % 24 : date.getUTCHours();
	} catch (err) {
		logger.warn(
			{ err: safeLogError(err), timeZone },
			"Invalid clinic timezone in media backfill scheduler; falling back to UTC",
		);
		return date.getUTCHours();
	}
}

export function isWithinNightWindow(params: {
	localHour: number;
	startHour: number;
	endHour: number;
}): boolean {
	if (params.startHour === params.endHour) return true;
	if (params.startHour > params.endHour) {
		return params.localHour >= params.startHour || params.localHour < params.endHour;
	}
	return params.localHour >= params.startHour && params.localHour < params.endHour;
}

function parseStagingDate(record: Record<string, unknown> | null | undefined): Date | null {
	if (!record) return null;
	for (const key of ["appointmentAt", "scheduledAt", "createdAt", "date", "visitDate"]) {
		const val = record[key];
		if (typeof val === "string" && val.trim().length > 0) {
			const parsed = new Date(val);
			if (!Number.isNaN(parsed.getTime())) {
				return parsed;
			}
		}
	}
	return null;
}

export async function createOrUpdateMediaBackfillJob(params: {
	tx?: TenantDb | undefined;
	organizationId: string;
	bundleId: string;
	input: MigrationMediaBackfillCreateInput;
	now?: Date | undefined;
}): Promise<MigrationMediaBackfillJobRow> {
	const now = params.now ?? new Date();
	const hotCutoffMs = now.getTime() - params.input.hotWindowDays * 24 * 60 * 60 * 1000;

	const run = async (tx: TenantDb): Promise<MigrationMediaBackfillJobRow> => {
		const [clinic] = await tx
			.select({ timezone: clinics.timezone })
			.from(clinics)
			.where(eq(clinics.organizationId, params.organizationId))
			.limit(1);

		const clinicTimezone = clinic?.timezone ?? DEFAULT_CLINIC_TIME_ZONE;

		const sources = await tx
			.select({ runId: migrationBundleSources.runId })
			.from(migrationBundleSources)
			.where(
				and(
					eq(migrationBundleSources.organizationId, params.organizationId),
					eq(migrationBundleSources.bundleId, params.bundleId),
				),
			);

		const runIds = sources
			.map((s) => s.runId)
			.filter((id): id is string => typeof id === "string" && id.length > 0);

		const mediaRows =
			runIds.length > 0
				? await tx
						.select({
							id: migrationStagingRecords.id,
							entityKind: migrationStagingRecords.entityKind,
							normalizedJson: migrationStagingRecords.normalizedJson,
							rawJson: migrationStagingRecords.rawJson,
						})
						.from(migrationStagingRecords)
						.where(
							and(
								eq(migrationStagingRecords.organizationId, params.organizationId),
								inArray(migrationStagingRecords.runId, runIds),
							),
						)
				: [];

		let hotTotalFiles = 0;
		let coldTotalFiles = 0;
		for (const row of mediaRows) {
			const payload = row.normalizedJson ?? row.rawJson;
			const hasMediaRef =
				row.entityKind === "document" ||
				typeof payload?.filePath === "string" ||
				typeof payload?.dicomPath === "string" ||
				typeof payload?.imageUrl === "string";
			if (!hasMediaRef) continue;
			const dt = parseStagingDate(payload);
			if (dt && dt.getTime() >= hotCutoffMs) {
				hotTotalFiles += 1;
			} else {
				coldTotalFiles += 1;
			}
		}

		const [existingJob] = await tx
			.select()
			.from(migrationMediaBackfillJobs)
			.where(
				and(
					eq(migrationMediaBackfillJobs.organizationId, params.organizationId),
					eq(migrationMediaBackfillJobs.bundleId, params.bundleId),
				),
			)
			.orderBy(asc(migrationMediaBackfillJobs.id))
			.for("update")
			.limit(1);

		const existingHotCopied = Math.min(hotTotalFiles, existingJob?.hotCopiedFiles ?? 0);
		const existingColdCopied = Math.min(coldTotalFiles, existingJob?.coldCopiedFiles ?? 0);

		const localHour = getLocalHourInTimezone(now, clinicTimezone);
		const inNight = isWithinNightWindow({
			localHour,
			startHour: params.input.nightWindowStartHour,
			endHour: params.input.nightWindowEndHour,
		});

		let initialStatus: MediaBackfillStatus = "queued";
		if (
			(hotTotalFiles === 0 && coldTotalFiles === 0) ||
			(existingHotCopied >= hotTotalFiles &&
				(params.input.mode === "hot_14d_only" || existingColdCopied >= coldTotalFiles))
		) {
			initialStatus = "completed";
		} else if (existingHotCopied < hotTotalFiles) {
			initialStatus = "running_hot";
		} else if (params.input.mode === "night_window" && !inNight) {
			initialStatus = "paused_business_hours";
		} else {
			initialStatus = "running_cold";
		}

		const [saved] = await tx
			.insert(migrationMediaBackfillJobs)
			.values({
				organizationId: params.organizationId,
				bundleId: params.bundleId,
				mode: params.input.mode,
				status: initialStatus,
				hotWindowDays: params.input.hotWindowDays,
				nightWindowStartHour: params.input.nightWindowStartHour,
				nightWindowEndHour: params.input.nightWindowEndHour,
				maxThroughputKbps: params.input.maxThroughputKbps,
				hotTotalFiles,
				hotCopiedFiles: existingHotCopied,
				coldTotalFiles,
				coldCopiedFiles: existingColdCopied,
				totalBytesCopied: existingJob?.totalBytesCopied ?? 0n,
				startedAt: existingJob?.startedAt ?? now,
				completedAt: initialStatus === "completed" ? existingJob?.completedAt ?? now : null,
				createdAt: now,
				updatedAt: now,
			})
			.onConflictDoUpdate({
				target: [migrationMediaBackfillJobs.organizationId, migrationMediaBackfillJobs.bundleId],
				set: {
					mode: params.input.mode,
					status: initialStatus,
					hotWindowDays: params.input.hotWindowDays,
					nightWindowStartHour: params.input.nightWindowStartHour,
					nightWindowEndHour: params.input.nightWindowEndHour,
					maxThroughputKbps: params.input.maxThroughputKbps,
					hotTotalFiles,
					hotCopiedFiles: existingHotCopied,
					coldTotalFiles,
					coldCopiedFiles: existingColdCopied,
					completedAt: initialStatus === "completed" ? existingJob?.completedAt ?? now : null,
					updatedAt: now,
				},
			})
			.returning();

		if (!saved) {
			throw new M7DomainError(500, "MEDIA_BACKFILL_CREATE_FAILED", "Не удалось создать задачу переноса медиаархива.");
		}
		return saved;
	};

	if (params.tx) {
		return run(params.tx);
	}
	return withTenantWriteCtx(params.organizationId, run);
}

export async function getMediaBackfillJobForBundle(
	organizationId: string,
	bundleId: string,
	txOverride?: TenantDb,
): Promise<MigrationMediaBackfillJobRow | null> {
	const run = async (tx: TenantDb) => {
		const [job] = await tx
			.select()
			.from(migrationMediaBackfillJobs)
			.where(
				and(
					eq(migrationMediaBackfillJobs.organizationId, organizationId),
					eq(migrationMediaBackfillJobs.bundleId, bundleId),
				),
			)
			.limit(1);
		return job ?? null;
	};
	if (txOverride) {
		return run(txOverride);
	}
	return withTenantReadCtx(organizationId, run);
}

/**
 * Advances media backfill strictly with concurrency=1 and business-hours awareness.
 */
export async function updateMediaBackfillJobAction(params: {
	tx?: TenantDb | undefined;
	organizationId: string;
	jobId: string;
	action: "pause" | "resume" | "tick";
	processedHotCount?: number | undefined;
	processedColdCount?: number | undefined;
	bytesTransferred?: number | undefined;
	now?: Date | undefined;
}): Promise<MigrationMediaBackfillJobRow> {
	const now = params.now ?? new Date();
	const run = async (tx: TenantDb): Promise<MigrationMediaBackfillJobRow> => {
		const [job] = await tx
			.select()
			.from(migrationMediaBackfillJobs)
			.where(
				and(
					eq(migrationMediaBackfillJobs.organizationId, params.organizationId),
					eq(migrationMediaBackfillJobs.id, params.jobId),
				),
			)
			.orderBy(asc(migrationMediaBackfillJobs.id))
			.for("update")
			.limit(1);

		if (!job) {
			throw new M7DomainError(404, "MEDIA_BACKFILL_JOB_NOT_FOUND", "Задача переноса медиаархива не найдена.");
		}

		const [clinic] = await tx
			.select({ timezone: clinics.timezone })
			.from(clinics)
			.where(eq(clinics.organizationId, params.organizationId))
			.limit(1);
		const localHour = getLocalHourInTimezone(now, clinic?.timezone ?? DEFAULT_CLINIC_TIME_ZONE);
		const inNight = isWithinNightWindow({
			localHour,
			startHour: job.nightWindowStartHour,
			endHour: job.nightWindowEndHour,
		});

		const nextHotCopied = Math.min(
			job.hotTotalFiles,
			job.hotCopiedFiles + Math.max(0, params.processedHotCount ?? 0),
		);
		const nextColdCopied = Math.min(
			job.coldTotalFiles,
			job.coldCopiedFiles + Math.max(0, params.processedColdCount ?? 0),
		);
		const nextBytes = job.totalBytesCopied + BigInt(Math.max(0, Math.round(params.bytesTransferred ?? 0)));

		let nextStatus: string = job.status;
		if (params.action === "pause") {
			nextStatus = "paused_manual";
		} else {
			if (nextHotCopied < job.hotTotalFiles) {
				nextStatus = "running_hot";
			} else if (job.mode === "hot_14d_only" || nextColdCopied >= job.coldTotalFiles) {
				nextStatus = "completed";
			} else if (job.mode === "night_window" && !inNight) {
				nextStatus = "paused_business_hours";
			} else {
				nextStatus = "running_cold";
			}
		}

		const [updated] = await tx
			.update(migrationMediaBackfillJobs)
			.set({
				hotCopiedFiles: nextHotCopied,
				coldCopiedFiles: nextColdCopied,
				totalBytesCopied: nextBytes,
				status: nextStatus,
				completedAt: nextStatus === "completed" ? now : null,
				updatedAt: now,
			})
			.where(
				and(
					eq(migrationMediaBackfillJobs.organizationId, params.organizationId),
					eq(migrationMediaBackfillJobs.id, job.id),
				),
			)
			.returning();

		if (!updated) {
			throw new M7DomainError(500, "MEDIA_BACKFILL_UPDATE_FAILED", "Не удалось обновить статус переноса медиаархива.");
		}
		return updated;
	};

	if (params.tx) {
		return run(params.tx);
	}
	return withTenantWriteCtx(params.organizationId, run);
}
