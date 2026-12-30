/**
 * apps/web/src/components/settings/migrationModules/migrationWizardApi.ts
 *
 * Typed HTTP/Zod/SSE transport and desktop auto-discovery bridge for Omni-Migrator 2.0.
 */

import {
	type BundleClarifyResponse,
	type BundleProbeResponse,
	type BundleProgressEvent,
	type BundleQuarantineListResponse,
	type BundleQuarantineResolveAction,
	type BundleQuarantineResolveResponse,
	type BundleReconciliationResponse,
	type BundleTableMappingOverride,
	type MigrationBundleDetailResponse,
	type MigrationDeltaWatermarkSummary,
	type MigrationOpeningBalancesPolicy,
	type MigrationQuarantineItem,
	type MigrationRunSummary,
	bundleClarifyResponseSchema,
	bundleProbeResponseSchema,
	bundleProgressEventSchema,
	bundleQuarantineListResponseSchema,
	bundleQuarantineResolveResponseSchema,
	bundleReconciliationResponseSchema,
	formatShortEntityCode,
	migrationBundleDetailResponseSchema,
	migrationBundleSummarySchema,
	migrationDeltaWatermarkSummarySchema,
	migrationQuarantineItemSchema,
	migrationRunSummarySchema,
} from "@dental/shared";
import { z } from "zod";
import { createCombinedAbortSignal } from "../../../lib/query/combinedAbortSignal";
import { clientLogger } from "../../../services/logging/clientLogger";
import {
	settingsDownloadText,
	settingsMutateVoid,
	settingsOpenEventStream,
	settingsPostBinaryJson,
	settingsRequestRawResult,
} from "../../../services/settingsApi";
import {
	type DetectedLocalCrmSummary,
	readMigrationHttpError,
	runLocalDiscoveryApi,
} from "./migrationDiscoveryApi";

export {
	runLocalDiscoveryApi,
	type DetectedLocalCrmSummary,
};
export const MIGRATION_PREVIEW_SLICE_BYTES = 65_536;

export interface BundleQuarantineResolutionInput {
	readonly quarantineId: string;
	readonly action: BundleQuarantineResolveAction;
	readonly patchedFields?: Record<string, string> | undefined;
}

const createBundleResponseSchema = z
	.object({
		bundle: migrationBundleSummarySchema,
	})
	.passthrough();

const executeBundleResponseSchema = migrationBundleDetailResponseSchema.extend({
	executedRunIds: z.array(z.string()).optional(),
});

export class MigrationHttpError extends Error {
	readonly status: number;

	constructor(message: string, status: number) {
		super(message);
		this.name = "MigrationHttpError";
		this.status = status;
	}
}

export const migrationWorkerStatusResponseSchema = z
	.object({
		worker: z
			.object({
				running: z.boolean(),
				workerId: z.string(),
				activeRunId: z.string().nullable(),
				processed: z.number().int().nonnegative(),
				failed: z.number().int().nonnegative(),
			})
			.passthrough(),
	})
	.passthrough();

export type MigrationWorkerStatus = z.infer<
	typeof migrationWorkerStatusResponseSchema
>["worker"];

const migrationRunsListResponseSchema = z
	.object({
		runs: z.array(migrationRunSummarySchema),
	})
	.passthrough();

export const migrationRunQuarantineResponseSchema = z
	.object({
		items: z.array(migrationQuarantineItemSchema),
		limit: z.number().int().nonnegative(),
		cursor: z.string().nullable(),
	})
	.passthrough();

export type MigrationRunQuarantineResponse = z.infer<
	typeof migrationRunQuarantineResponseSchema
>;

const migrationWatermarksResponseSchema = z
	.object({
		watermarks: z.array(migrationDeltaWatermarkSummarySchema),
	})
	.passthrough();

export const dicomMetadataSchema = z
	.object({
		patientName: z.string().nullable(),
		patientId: z.string().nullable(),
		patientBirthDate: z.string().nullable(),
		patientSex: z.enum(["male", "female"]).nullable(),
		studyInstanceUid: z.string().nullable(),
		seriesInstanceUid: z.string().nullable(),
		sopInstanceUid: z.string().nullable(),
		studyDate: z.string().nullable(),
		studyTime: z.string().nullable(),
		modality: z.string().nullable(),
		manufacturer: z.string().nullable(),
		institutionName: z.string().nullable(),
		studyDescription: z.string().nullable(),
		seriesDescription: z.string().nullable(),
		bodyPartExamined: z.string().nullable(),
		sliceThickness: z.string().nullable(),
		pixelSpacing: z.string().nullable(),
		characterSet: z.string().nullable(),
		transferSyntaxUid: z.string().nullable(),
		warnings: z.array(z.string()),
	})
	.passthrough();

export const dicomInspectResponseSchema = z
	.object({
		filePath: z.string(),
		metadata: dicomMetadataSchema,
	})
	.passthrough();

export type DicomInspectResponse = z.infer<typeof dicomInspectResponseSchema>;

export async function fetchMigrationJsonValidated<T>(input: {
	url: string;
	method: "GET" | "POST" | "PUT";
	body?: unknown;
	parse: (data: unknown) => { success: true; data: T } | { success: false };
	signal?: AbortSignal | undefined;
}): Promise<T> {
	const { signal, cleanup } = createCombinedAbortSignal(input.signal, 120_000);
	let res: Awaited<ReturnType<typeof settingsRequestRawResult>>;
	try {
		res = await settingsRequestRawResult(input.method, input.url, input.body, {
			useResolveApiUrl: true,
			credentials: "include",
			signal,
		});
	} finally {
		cleanup();
	}
	if (!res.ok) {
		throw new MigrationHttpError(
			readMigrationHttpError(res.text, res.status),
			res.status,
		);
	}
	const validated = input.parse(res.data);
	if (!validated.success) {
		throw new Error("Получен некорректный формат ответа от сервера переноса.");
	}
	return validated.data;
}

export async function getMigrationWorkerStatusApi(
	signal?: AbortSignal,
): Promise<MigrationWorkerStatus> {
	const res = await fetchMigrationJsonValidated({
		url: "/api/migration/worker/status",
		method: "GET",
		parse: (d) => migrationWorkerStatusResponseSchema.safeParse(d),
		signal,
	});
	return res.worker;
}

export async function listMigrationRunsApi(
	signal?: AbortSignal,
): Promise<MigrationRunSummary[]> {
	const res = await fetchMigrationJsonValidated({
		url: "/api/migration/runs",
		method: "GET",
		parse: (d) => migrationRunsListResponseSchema.safeParse(d),
		signal,
	});
	return res.runs;
}

export function getMigrationRunQuarantineApi(
	runId: string,
	opts?: {
		limit?: number | undefined;
		cursor?: string | undefined;
		signal?: AbortSignal | undefined;
	},
): Promise<MigrationRunQuarantineResponse> {
	const qs = new URLSearchParams();
	if (opts?.limit !== undefined) qs.set("limit", String(opts.limit));
	if (opts?.cursor) qs.set("cursor", opts.cursor);
	const suffix = qs.toString() ? `?${qs.toString()}` : "";
	return fetchMigrationJsonValidated({
		url: `/api/migration/runs/${encodeURIComponent(runId)}/quarantine${suffix}`,
		method: "GET",
		parse: (d) => migrationRunQuarantineResponseSchema.safeParse(d),
		signal: opts?.signal,
	});
}

export function getMigrationBundleDetailApi(
	bundleId: string,
	signal?: AbortSignal,
): Promise<MigrationBundleDetailResponse> {
	return fetchMigrationJsonValidated({
		url: `/api/migration/bundles/${encodeURIComponent(bundleId)}`,
		method: "GET",
		parse: (d) => migrationBundleDetailResponseSchema.safeParse(d),
		signal,
	});
}

export async function listMigrationWatermarksApi(
	sourceSystem?: string,
	signal?: AbortSignal,
): Promise<MigrationDeltaWatermarkSummary[]> {
	const qs = new URLSearchParams();
	if (sourceSystem?.trim()) qs.set("sourceSystem", sourceSystem.trim());
	const suffix = qs.toString() ? `?${qs.toString()}` : "";
	const res = await fetchMigrationJsonValidated({
		url: `/api/migration/watermarks${suffix}`,
		method: "GET",
		parse: (d) => migrationWatermarksResponseSchema.safeParse(d),
		signal,
	});
	return res.watermarks;
}

export function inspectMigrationDicomApi(
	filePath: string,
	signal?: AbortSignal,
): Promise<DicomInspectResponse> {
	return fetchMigrationJsonValidated({
		url: "/api/migration/dicom/inspect",
		method: "POST",
		body: { filePath },
		parse: (d) => dicomInspectResponseSchema.safeParse(d),
		signal,
	});
}

export type { MigrationQuarantineItem, MigrationRunSummary };

export async function uploadAndProbeBundleApi(input: {
	files: File[];
	allowSmartAssist: boolean;
	preferredVendorCode?: string | null | undefined;
	syncMode?: "initial" | "delta_cutover" | undefined;
	parentBundleId?: string | null | undefined;
	onProgressLabel: (label: string) => void;
}): Promise<{
	detail: MigrationBundleDetailResponse;
	probed: BundleProbeResponse;
}> {
	const primaryName = input.files[0]?.name ?? "База клиники";
	const created = await fetchMigrationJsonValidated({
		url: "/api/migration/bundles",
		method: "POST",
		body: {
			title:
				input.files.length > 1
					? `${primaryName} и ещё ${input.files.length - 1}`
					: primaryName,
			connectorKind: "file_bundle",
			detectedVendorCode: input.preferredVendorCode ?? null,
			syncMode: input.syncMode ?? "initial",
			parentBundleId: input.parentBundleId ?? null,
		},
		parse: (d) => createBundleResponseSchema.safeParse(d),
	});
	const bundleId = created.bundle.id;
	let latestDetail: MigrationBundleDetailResponse = {
		bundle: created.bundle,
		sources: [],
		watermarks: [],
	};

	for (let idx = 0; idx < input.files.length; idx += 1) {
		const file = input.files[idx];
		if (!file) continue;
		input.onProgressLabel(
			`Передаём файл ${idx + 1} из ${input.files.length}: ${file.name}`,
		);
		const { signal: uploadSignal, cleanup: cleanupUploadSignal } =
			createCombinedAbortSignal(undefined, 120_000);
		let validatedUpload: z.SafeParseReturnType<
			unknown,
			MigrationBundleDetailResponse
		>;
		try {
			validatedUpload = await settingsPostBinaryJson(
				`/api/migration/bundles/${encodeURIComponent(bundleId)}/upload`,
				file,
				(d) => ({
					success: true as const,
					data: migrationBundleDetailResponseSchema.safeParse(d),
				}),
				{
					useResolveApiUrl: true,
					credentials: "include",
					headers: {
						"Content-Type": "application/octet-stream",
						"x-migration-file-name": encodeURIComponent(file.name),
					},
					signal: uploadSignal,
				},
				"Не удалось загрузить файл миграции",
			);
		} finally {
			cleanupUploadSignal();
		}
		if (validatedUpload.success) {
			latestDetail = validatedUpload.data;
		}
	}

	input.onProgressLabel("Определяем поля и сверяем таблицы...");
	const probed = await probeMigrationBundle({
		bundleId,
		allowSmartAssist: input.allowSmartAssist,
		preferredVendorCode: input.preferredVendorCode,
	});

	return {
		detail: { ...latestDetail, bundle: probed.bundle },
		probed,
	};
}

function probeMigrationBundle(input: {
	bundleId: string;
	allowSmartAssist: boolean;
	preferredVendorCode?: string | null | undefined;
}): Promise<BundleProbeResponse> {
	return fetchMigrationJsonValidated({
		url: `/api/migration/bundles/${input.bundleId}/probe`,
		method: "POST",
		body: {
			allowLlm: input.allowSmartAssist,
			...(input.preferredVendorCode
				? { preferredVendorCode: input.preferredVendorCode }
				: {}),
		},
		parse: (d) => bundleProbeResponseSchema.safeParse(d),
	});
}

function fetchBundleReconciliation(
	bundleId: string,
): Promise<BundleReconciliationResponse> {
	return fetchMigrationJsonValidated({
		url: `/api/migration/bundles/${bundleId}/reconciliation`,
		method: "GET",
		parse: (d) => bundleReconciliationResponseSchema.safeParse(d),
	});
}

export function clarifyAnswerApi(input: {
	bundleId: string;
	questionId: string;
	selectedOptionId: string;
	customTargetField?: string | undefined;
}): Promise<BundleClarifyResponse> {
	return fetchMigrationJsonValidated({
		url: `/api/migration/bundles/${input.bundleId}/clarify`,
		method: "POST",
		body: {
			answer: {
				questionId: input.questionId,
				selectedOptionId: input.selectedOptionId,
				...(input.customTargetField
					? { customTargetField: input.customTargetField }
					: {}),
				answeredAtIso: new Date().toISOString(),
			},
		},
		parse: (d) => bundleClarifyResponseSchema.safeParse(d),
	});
}

export async function saveExpertSpecApi(input: {
	bundleId: string;
	allowSmartAssist: boolean;
	tableOverrides: BundleTableMappingOverride[];
	openingBalancesPolicy: MigrationOpeningBalancesPolicy;
	vendorCode?: string | null | undefined;
	notes?: string | null | undefined;
}): Promise<BundleProbeResponse> {
	await fetchMigrationJsonValidated({
		url: `/api/migration/bundles/${input.bundleId}/spec`,
		method: "PUT",
		body: {
			allowLlm: input.allowSmartAssist,
			openingBalancesPolicy: input.openingBalancesPolicy,
			tableOverrides: input.tableOverrides,
			...(input.vendorCode !== undefined ? { vendorCode: input.vendorCode } : {}),
			...(input.notes !== undefined ? { notes: input.notes } : {}),
		},
		parse: (d) => {
			if (typeof d !== "object" || d === null || !("detail" in d)) {
				return { success: false as const };
			}
			return migrationBundleDetailResponseSchema.safeParse(d.detail);
		},
	});

	return probeMigrationBundle({
		bundleId: input.bundleId,
		allowSmartAssist: input.allowSmartAssist,
		preferredVendorCode: input.vendorCode,
	});
}

export function loadQuarantineApi(
	bundleId: string,
	cursor?: string,
): Promise<BundleQuarantineListResponse> {
	const qs = new URLSearchParams({ limit: "50", onlyOpen: "true" });
	if (cursor) qs.set("cursor", cursor);
	return fetchMigrationJsonValidated({
		url: `/api/migration/bundles/${bundleId}/quarantine?${qs.toString()}`,
		method: "GET",
		parse: (d) => bundleQuarantineListResponseSchema.safeParse(d),
	});
}

export async function executeBundleApi(input: {
	bundleId: string;
	dryRun: boolean;
	clarificationAnswers: Record<string, string>;
}): Promise<{
	detail: MigrationBundleDetailResponse;
	reconciliation: BundleReconciliationResponse;
}> {
	const execResult = await fetchMigrationJsonValidated({
		url: `/api/migration/bundles/${input.bundleId}/execute`,
		method: "POST",
		body: {
			dryRun: input.dryRun,
			clarificationAnswers: input.clarificationAnswers,
		},
		parse: (d) => executeBundleResponseSchema.safeParse(d),
	});
	const recReport = await fetchBundleReconciliation(input.bundleId);
	return {
		detail: {
			bundle: execResult.bundle,
			sources: execResult.sources,
			watermarks: execResult.watermarks,
		},
		reconciliation: recReport,
	};
}

export async function resolveQuarantineApi(input: {
	bundleId: string;
	items: readonly BundleQuarantineResolutionInput[];
}): Promise<{
	resolution: BundleQuarantineResolveResponse;
	reconciliation: BundleReconciliationResponse;
}> {
	const resolution = await fetchMigrationJsonValidated({
		url: `/api/migration/bundles/${input.bundleId}/quarantine/resolve`,
		method: "POST",
		body: { items: input.items },
		parse: (d) => bundleQuarantineResolveResponseSchema.safeParse(d),
	});
	const reconciliation = await fetchBundleReconciliation(input.bundleId);
	return { resolution, reconciliation };
}

export async function rollbackBundleApi(bundleId: string): Promise<void> {
	await settingsMutateVoid(
		"POST",
		`/api/migration/bundles/${encodeURIComponent(bundleId)}/rollback`,
		{ confirm: true },
		{ useResolveApiUrl: true, credentials: "include" },
		"Не удалось выполнить откат переноса",
	);
}

export async function openPrintableActApi(bundleId: string): Promise<void> {
	const html = await settingsDownloadText(
		`/api/migration/bundles/${encodeURIComponent(bundleId)}/reconciliation.html`,
		{ useResolveApiUrl: true, credentials: "include", accept: "text/html" },
		"Не удалось сформировать печатный акт сверки",
	);
	const blob = new Blob([html], { type: "text/html;charset=utf-8" });
	const url = URL.createObjectURL(blob);
	const opened = window.open(url, "_blank", "noopener,noreferrer");
	if (!opened) {
		const link = document.createElement("a");
		link.href = url;
		link.download = `akt-sverki-${formatShortEntityCode(bundleId, 8)}.html`;
		link.click();
	}
	window.setTimeout(() => {
		URL.revokeObjectURL(url);
	}, 30_000);
}

export async function subscribeBundleEventsSse(
	bundleId: string,
	signal: AbortSignal,
	onEvent: (event: BundleProgressEvent) => void,
): Promise<void> {
	try {
		const res = await settingsOpenEventStream(
			`/api/migration/bundles/${encodeURIComponent(bundleId)}/events`,
			{ useResolveApiUrl: true, credentials: "include", signal },
		);
		if (!res || !res.body) return;
		const reader = res.body.getReader();
		const decoder = new TextDecoder();
		let buffer = "";

		while (!signal.aborted) {
			const { value, done } = await reader.read();
			if (done) break;
			buffer += decoder.decode(value, { stream: true });
			let idx = buffer.indexOf("\n\n");
			while (idx >= 0) {
				const frame = buffer.slice(0, idx);
				buffer = buffer.slice(idx + 2);
				let dataText = "";
				for (const line of frame.split("\n")) {
					if (line.startsWith("data:")) {
						dataText += line.slice(5).trim();
					}
				}
				if (dataText) {
					try {
						const raw: unknown = JSON.parse(dataText);
						const parsedEv = bundleProgressEventSchema.safeParse(raw);
						if (parsedEv.success) {
							onEvent(parsedEv.data);
						}
					} catch (parseErr: unknown) {
						clientLogger.warn("[MigrationWizard] Bad SSE frame:", parseErr);
					}
				}
				idx = buffer.indexOf("\n\n");
			}
		}
	} catch (err: unknown) {
		if (!signal.aborted) {
			clientLogger.warn("[MigrationWizard] SSE stream closed:", err);
		}
	}
}
