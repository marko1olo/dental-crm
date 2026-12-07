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
	generateUuidV7,
	migrationBundleSummarySchema,
} from "@dental/shared";
import { z } from "zod";
import { unwrapApiEnvelope } from "../../../lib/apiResponseHandler";
import {
	denteClinicalMutationHeaders,
	denteClinicalReadHeaders,
} from "../../../lib/denteRequestHeaders";
import { resolveApiUrl } from "../../../lib/resolveApiUrl";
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

async function parseJsonOrNull(res: Response): Promise<{ ok: boolean; data: unknown; rawText: string }> {
	const rawText = await res.text();
	if (!rawText) {
		return { ok: false, data: null, rawText: "" };
	}
	try {
		return { ok: true, data: JSON.parse(rawText), rawText };
	} catch (err: unknown) {
		console.warn("[MigrationM7] Failed to parse JSON response:", err);
		return { ok: false, data: null, rawText };
	}
}

export async function listMigrationBundlesApi(
	signal?: AbortSignal,
): Promise<MigrationBundleSummary[]> {
	const res = await fetch(resolveApiUrl("/api/migration/bundles?limit=50"), {
		method: "GET",
		headers: denteClinicalReadHeaders(),
		...(signal ? { signal } : {}),
	});
	const parsedBody = await parseJsonOrNull(res);
	if (!res.ok) {
		throw new Error(readMigrationHttpError(parsedBody.rawText, res.status));
	}
	const unwrapped = unwrapApiEnvelope(parsedBody.data);
	const validated = bundleListResponseSchema.safeParse(unwrapped);
	if (!validated.success) {
		throw new Error("Некорректный формат списка пакетов переноса.");
	}
	return validated.data.bundles;
}

export async function getTrojanRevenueAuditApi(
	bundleId: string,
	signal?: AbortSignal,
): Promise<TrojanRevenueAuditReport | null> {
	const res = await fetch(
		resolveApiUrl(`/api/migration/bundles/${encodeURIComponent(bundleId)}/revenue-audit`),
		{
			method: "GET",
			headers: denteClinicalReadHeaders(),
			...(signal ? { signal } : {}),
		},
	);
	if (res.status === 404) {
		return null;
	}
	const parsedBody = await parseJsonOrNull(res);
	if (!res.ok) {
		throw new Error(readMigrationHttpError(parsedBody.rawText, res.status));
	}
	const validated = TrojanRevenueAuditReportSchema.safeParse(unwrapApiEnvelope(parsedBody.data));
	if (!validated.success) {
		throw new Error("Некорректный формат отчёта аудита выручки.");
	}
	return validated.data;
}

export async function generateTrojanRevenueAuditApi(
	bundleId: string,
	signal?: AbortSignal,
): Promise<TrojanRevenueAuditReport> {
	const res = await fetch(
		resolveApiUrl(`/api/migration/bundles/${encodeURIComponent(bundleId)}/revenue-audit`),
		{
			method: "POST",
			headers: denteClinicalMutationHeaders({
				"Content-Type": "application/json",
				"Idempotency-Key": generateUuidV7(),
			}),
			body: JSON.stringify({}),
			...(signal ? { signal } : {}),
		},
	);
	const parsedBody = await parseJsonOrNull(res);
	if (!res.ok) {
		throw new Error(readMigrationHttpError(parsedBody.rawText, res.status));
	}
	const validated = TrojanRevenueAuditReportSchema.safeParse(unwrapApiEnvelope(parsedBody.data));
	if (!validated.success) {
		throw new Error("Некорректный формат сформированного отчёта аудита выручки.");
	}
	return validated.data;
}

export async function downloadTrojanRevenueAuditPdfApi(
	bundleId: string,
): Promise<{ filename: string; byteLength: number }> {
	const res = await fetch(
		resolveApiUrl(`/api/migration/bundles/${encodeURIComponent(bundleId)}/revenue-audit.pdf`),
		{
			method: "GET",
			headers: denteClinicalReadHeaders(),
		},
	);
	if (!res.ok) {
		const rawText = await res.text();
		throw new Error(readMigrationHttpError(rawText, res.status));
	}
	const blob = await res.blob();
	const filename = `dente-revenue-audit-${bundleId.slice(0, 8)}.pdf`;

	if (typeof window !== "undefined" && typeof URL.createObjectURL === "function") {
		const objectUrl = URL.createObjectURL(blob);
		try {
			const link = document.createElement("a");
			link.href = objectUrl;
			link.download = filename;
			document.body.appendChild(link);
			link.click();
			document.body.removeChild(link);
		} finally {
			URL.revokeObjectURL(objectUrl);
		}
	}

	return { filename, byteLength: blob.size };
}

export async function mergeSecondaryBundleApi(
	primaryBundleId: string,
	input: MigrationDualSourceMergeInput,
): Promise<MigrationSourceMergeSummary> {
	const safeInput = MigrationDualSourceMergeInputSchema.parse(input);
	const res = await fetch(
		resolveApiUrl(
			`/api/migration/bundles/${encodeURIComponent(primaryBundleId)}/merge-secondary`,
		),
		{
			method: "POST",
			headers: denteClinicalMutationHeaders({
				"Content-Type": "application/json",
				"Idempotency-Key": generateUuidV7(),
			}),
			body: JSON.stringify(safeInput),
		},
	);
	const parsedBody = await parseJsonOrNull(res);
	if (!res.ok) {
		throw new Error(readMigrationHttpError(parsedBody.rawText, res.status));
	}
	const validated = MigrationSourceMergeSummarySchema.safeParse(
		unwrapApiEnvelope(parsedBody.data),
	);
	if (!validated.success) {
		throw new Error("Некорректный формат сводки объединения баз.");
	}
	return validated.data;
}

export async function getMediaBackfillJobApi(
	bundleId: string,
	signal?: AbortSignal,
): Promise<MediaBackfillJob | null> {
	const res = await fetch(
		resolveApiUrl(`/api/migration/bundles/${encodeURIComponent(bundleId)}/media-backfill`),
		{
			method: "GET",
			headers: denteClinicalReadHeaders(),
			...(signal ? { signal } : {}),
		},
	);
	if (res.status === 404) {
		return null;
	}
	const parsedBody = await parseJsonOrNull(res);
	if (!res.ok) {
		throw new Error(readMigrationHttpError(parsedBody.rawText, res.status));
	}
	const validated = MediaBackfillJobSchema.safeParse(unwrapApiEnvelope(parsedBody.data));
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
	const res = await fetch(
		resolveApiUrl(`/api/migration/bundles/${encodeURIComponent(bundleId)}/media-backfill`),
		{
			method: "POST",
			headers: denteClinicalMutationHeaders({
				"Content-Type": "application/json",
				"Idempotency-Key": generateUuidV7(),
			}),
			body: JSON.stringify(safeInput),
		},
	);
	const parsedBody = await parseJsonOrNull(res);
	if (!res.ok) {
		throw new Error(readMigrationHttpError(parsedBody.rawText, res.status));
	}
	const validated = MediaBackfillJobSchema.safeParse(unwrapApiEnvelope(parsedBody.data));
	if (!validated.success) {
		throw new Error("Некорректный формат задачи переноса медиаархива.");
	}
	return validated.data;
}

export async function updateMediaBackfillActionApi(
	jobId: string,
	action: "pause" | "resume",
): Promise<MediaBackfillJob> {
	const res = await fetch(
		resolveApiUrl(`/api/migration/media-backfill/${encodeURIComponent(jobId)}`),
		{
			method: "PATCH",
			headers: denteClinicalMutationHeaders({
				"Content-Type": "application/json",
				"Idempotency-Key": generateUuidV7(),
			}),
			body: JSON.stringify({ action }),
		},
	);
	const parsedBody = await parseJsonOrNull(res);
	if (!res.ok) {
		throw new Error(readMigrationHttpError(parsedBody.rawText, res.status));
	}
	const validated = MediaBackfillJobSchema.safeParse(unwrapApiEnvelope(parsedBody.data));
	if (!validated.success) {
		throw new Error("Некорректный ответ при изменении состояния переноса снимков.");
	}
	return validated.data;
}
