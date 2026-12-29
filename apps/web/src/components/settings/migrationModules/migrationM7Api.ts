/**
 * apps/web/src/components/settings/migrationModules/migrationM7Api.ts
 *
 * Typed HTTP/Zod transport for Omni-Migrator 2.0 M7 capabilities:
 * - Trojan Revenue Audit (JSON report + PDF binary download)
 * - Dual-Source Merge & Shared Phone Quarantine handoff
 * - Night Media Backfill scheduling, telemetry & Pause/Resume
 */

import {
	type MediaBackfillMode,
	MediaBackfillStatusSchema,
	type MigrationBundleSummary,
	type MigrationDualSourceMergeInput,
	MigrationDualSourceMergeInputSchema,
	type MigrationMediaBackfillCreateInput,
	MigrationMediaBackfillCreateInputSchema,
	type MigrationSourceMergeSummary,
	MigrationSourceMergeSummarySchema,
	type TrojanRevenueAuditReport,
	TrojanRevenueAuditReportSchema,
	formatShortEntityCode,
	migrationBundleSummarySchema,
} from "@dental/shared";
import { z } from "zod";
import {
	settingsDownloadBlob,
	settingsGetJson,
	settingsMutateJson,
	settingsRequestRawResult,
	triggerBrowserBlobDownload,
} from "../../../services/settingsApi";
import { readMigrationHttpError } from "./migrationDiscoveryApi";

export const MediaBackfillJobSchema = z
	.object({
		id: z.string().uuid(),
		organizationId: z.string().uuid(),
		bundleId: z.string().uuid(),
		mode: z.enum(["hot_14d_only", "night_window", "continuous_throttled"]),
		status: MediaBackfillStatusSchema,
		hotWindowDays: z.number().int().nonnegative(),
		nightWindowStartHour: z.number().int().min(0).max(23),
		nightWindowEndHour: z.number().int().min(0).max(23),
		maxThroughputKbps: z.number().int().nonnegative(),
		hotTotalFiles: z.number().int().nonnegative(),
		hotCopiedFiles: z.number().int().nonnegative(),
		coldTotalFiles: z.number().int().nonnegative(),
		coldCopiedFiles: z.number().int().nonnegative(),
		totalBytesCopied: z.coerce.number().int().nonnegative(),
		lastCursor: z.string().nullable().optional(),
		lastError: z.string().nullable().optional(),
		startedAt: z.string().nullable().optional(),
		completedAt: z.string().nullable().optional(),
		createdAt: z.string().optional(),
		updatedAt: z.string().optional(),
	})
	.passthrough();

export type MediaBackfillJob = z.infer<typeof MediaBackfillJobSchema>;
export type { MediaBackfillMode, TrojanRevenueAuditReport, MigrationSourceMergeSummary };

const bundleListResponseSchema = z
	.object({
		bundles: z.array(migrationBundleSummarySchema),
	})
	.passthrough();

export async function listMigrationBundlesApi(
	signal?: AbortSignal,
): Promise<MigrationBundleSummary[]> {
	const data = await settingsGetJson(
		"/api/migration/bundles?limit=50",
		(raw) => bundleListResponseSchema.safeParse(raw),
		{ useResolveApiUrl: true, ...(signal ? { signal } : {}) },
		"Некорректный формат списка пакетов переноса",
	);
	return data.bundles;
}

export async function getTrojanRevenueAuditApi(
	bundleId: string,
	signal?: AbortSignal,
): Promise<TrojanRevenueAuditReport | null> {
	const res = await settingsRequestRawResult(
		"GET",
		`/api/migration/bundles/${encodeURIComponent(bundleId)}/revenue-audit`,
		undefined,
		{ useResolveApiUrl: true, ...(signal ? { signal } : {}) },
	);
	if (res.status === 404) {
		return null;
	}
	if (!res.ok) {
		throw new Error(readMigrationHttpError(res.text, res.status));
	}
	const validated = TrojanRevenueAuditReportSchema.safeParse(res.data);
	if (!validated.success) {
		throw new Error("Некорректный формат отчёта аудита выручки.");
	}
	return validated.data;
}

export async function generateTrojanRevenueAuditApi(
	bundleId: string,
	signal?: AbortSignal,
): Promise<TrojanRevenueAuditReport> {
	return settingsMutateJson(
		"POST",
		`/api/migration/bundles/${encodeURIComponent(bundleId)}/revenue-audit`,
		{},
		(raw) => TrojanRevenueAuditReportSchema.safeParse(raw),
		{ useResolveApiUrl: true, ...(signal ? { signal } : {}) },
		"Некорректный формат сформированного отчёта аудита выручки",
	);
}

export async function downloadTrojanRevenueAuditPdfApi(
	bundleId: string,
): Promise<{ filename: string; byteLength: number }> {
	const { blob, byteLength } = await settingsDownloadBlob(
		"GET",
		`/api/migration/bundles/${encodeURIComponent(bundleId)}/revenue-audit.pdf`,
		{ useResolveApiUrl: true },
		"Не удалось скачать отчёт аудита выручки",
	);
	const filename = `dente-revenue-audit-${formatShortEntityCode(bundleId, 8)}.pdf`;
	await triggerBrowserBlobDownload(blob, filename);
	return { filename, byteLength };
}

export async function mergeSecondaryBundleApi(
	primaryBundleId: string,
	input: MigrationDualSourceMergeInput,
): Promise<MigrationSourceMergeSummary> {
	const safeInput = MigrationDualSourceMergeInputSchema.parse(input);
	return settingsMutateJson(
		"POST",
		`/api/migration/bundles/${encodeURIComponent(primaryBundleId)}/merge-secondary`,
		safeInput,
		(raw) => MigrationSourceMergeSummarySchema.safeParse(raw),
		{ useResolveApiUrl: true },
		"Некорректный формат сводки объединения баз",
	);
}

export async function getMediaBackfillJobApi(
	bundleId: string,
	signal?: AbortSignal,
): Promise<MediaBackfillJob | null> {
	const res = await settingsRequestRawResult(
		"GET",
		`/api/migration/bundles/${encodeURIComponent(bundleId)}/media-backfill`,
		undefined,
		{ useResolveApiUrl: true, ...(signal ? { signal } : {}) },
	);
	if (res.status === 404) {
		return null;
	}
	if (!res.ok) {
		throw new Error(readMigrationHttpError(res.text, res.status));
	}
	const validated = MediaBackfillJobSchema.safeParse(res.data);
	if (!validated.success) {
		throw new Error("Некорректный формат состояния переноса медиаархива.");
	}
	return validated.data;
}

export async function startMediaBackfillJobApi(
	bundleId: string,
	input: Partial<MigrationMediaBackfillCreateInput>,
): Promise<MediaBackfillJob> {
	const safeInput = MigrationMediaBackfillCreateInputSchema.parse(input);
	return settingsMutateJson(
		"POST",
		`/api/migration/bundles/${encodeURIComponent(bundleId)}/media-backfill`,
		safeInput,
		(raw) => MediaBackfillJobSchema.safeParse(raw),
		{ useResolveApiUrl: true },
		"Некорректный формат задачи переноса медиаархива",
	);
}

export async function updateMediaBackfillActionApi(
	jobId: string,
	action: "pause" | "resume",
): Promise<MediaBackfillJob> {
	return settingsMutateJson(
		"PATCH",
		`/api/migration/media-backfill/${encodeURIComponent(jobId)}`,
		{ action },
		(raw) => MediaBackfillJobSchema.safeParse(raw),
		{ useResolveApiUrl: true },
		"Некорректный ответ при изменении состояния переноса снимков",
	);
}
