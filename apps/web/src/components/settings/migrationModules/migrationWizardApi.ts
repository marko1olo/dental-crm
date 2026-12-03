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
	type MigrationOpeningBalancesPolicy,
	bundleClarifyResponseSchema,
	bundleProbeResponseSchema,
	bundleProgressEventSchema,
	bundleQuarantineListResponseSchema,
	bundleQuarantineResolveResponseSchema,
	bundleReconciliationResponseSchema,
	generateUuidV7,
	migrationBundleDetailResponseSchema,
	migrationBundleSummarySchema,
} from "@dental/shared";
import { z } from "zod";
import { unwrapApiEnvelope } from "../../../lib/apiResponseHandler";
import {
	denteClinicalMutationHeaders,
	denteClinicalReadHeaders,
} from "../../../lib/denteRequestHeaders";
import { resolveApiUrl } from "../../../lib/resolveApiUrl";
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

export async function fetchMigrationJsonValidated<T>(input: {
	url: string;
	method: "GET" | "POST" | "PUT";
	body?: unknown;
	parse: (data: unknown) => { success: true; data: T } | { success: false };
	signal?: AbortSignal | undefined;
}): Promise<T> {
	const headers =
		input.method === "GET"
			? denteClinicalReadHeaders({ Accept: "application/json" })
			: denteClinicalMutationHeaders({
					"Content-Type": "application/json",
					Accept: "application/json",
					"Idempotency-Key": generateUuidV7(),
				});

	const res = await fetch(resolveApiUrl(input.url), {
		method: input.method,
		credentials: "include",
		headers,
		...(input.body !== undefined ? { body: JSON.stringify(input.body) } : {}),
		signal: input.signal ?? AbortSignal.timeout(120_000),
	});

	const rawText = await res.text();
	if (!res.ok) {
		throw new Error(readMigrationHttpError(rawText, res.status));
	}

	const parsedJson: unknown = rawText.trim() ? JSON.parse(rawText) : {};
	const payload = unwrapApiEnvelope(parsedJson);
	const validated = input.parse(payload);
	if (!validated.success) {
		throw new Error("Получен некорректный формат ответа от сервера миграции.");
	}
	return validated.data;
}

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
		const uploadRes = await fetch(
			resolveApiUrl(`/api/migration/bundles/${bundleId}/upload`),
			{
				method: "POST",
				credentials: "include",
				headers: denteClinicalMutationHeaders({
					"Content-Type": "application/octet-stream",
					"x-migration-file-name": encodeURIComponent(file.name),
					"Idempotency-Key": generateUuidV7(),
				}),
				body: file,
				signal: AbortSignal.timeout(120_000),
			},
		);
		const uploadTxt = await uploadRes.text();
		if (!uploadRes.ok) {
			throw new Error(readMigrationHttpError(uploadTxt, uploadRes.status));
		}
		const parsedUpload: unknown = JSON.parse(uploadTxt);
		const validatedUpload = migrationBundleDetailResponseSchema.safeParse(
			unwrapApiEnvelope(parsedUpload),
		);
		if (validatedUpload.success) {
			latestDetail = validatedUpload.data;
		}
	}

	input.onProgressLabel("Определяем поля и сверяем таблицы...");
	const probed = await fetchMigrationJsonValidated({
		url: `/api/migration/bundles/${bundleId}/probe`,
		method: "POST",
		body: {
			allowLlm: input.allowSmartAssist,
			...(input.preferredVendorCode
				? { preferredVendorCode: input.preferredVendorCode }
				: {}),
		},
		parse: (d) => bundleProbeResponseSchema.safeParse(d),
	});

	return {
		detail: { ...latestDetail, bundle: probed.bundle },
		probed,
	};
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

	return fetchMigrationJsonValidated({
		url: `/api/migration/bundles/${input.bundleId}/probe`,
		method: "POST",
		body: {
			allowLlm: input.allowSmartAssist,
			...(input.vendorCode ? { preferredVendorCode: input.vendorCode } : {}),
		},
		parse: (d) => bundleProbeResponseSchema.safeParse(d),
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
	const recReport = await fetchMigrationJsonValidated({
		url: `/api/migration/bundles/${input.bundleId}/reconciliation`,
		method: "GET",
		parse: (d) => bundleReconciliationResponseSchema.safeParse(d),
	});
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
	const reconciliation = await fetchMigrationJsonValidated({
		url: `/api/migration/bundles/${input.bundleId}/reconciliation`,
		method: "GET",
		parse: (d) => bundleReconciliationResponseSchema.safeParse(d),
	});
	return { resolution, reconciliation };
}

export async function rollbackBundleApi(bundleId: string): Promise<void> {
	const res = await fetch(resolveApiUrl(`/api/migration/bundles/${bundleId}/rollback`), {
		method: "POST",
		credentials: "include",
		headers: denteClinicalMutationHeaders({
			"Content-Type": "application/json",
			Accept: "application/json",
			"Idempotency-Key": generateUuidV7(),
		}),
		body: JSON.stringify({ confirm: true }),
	});
	const rawTxt = await res.text();
	if (!res.ok) {
		throw new Error(readMigrationHttpError(rawTxt, res.status));
	}
}

export async function openPrintableActApi(bundleId: string): Promise<void> {
	const res = await fetch(
		resolveApiUrl(`/api/migration/bundles/${bundleId}/reconciliation.html`),
		{
			method: "GET",
			credentials: "include",
			headers: denteClinicalReadHeaders({ Accept: "text/html" }),
		},
	);
	const html = await res.text();
	if (!res.ok) {
		throw new Error(readMigrationHttpError(html, res.status));
	}
	const blob = new Blob([html], { type: "text/html;charset=utf-8" });
	const url = URL.createObjectURL(blob);
	const opened = window.open(url, "_blank", "noopener,noreferrer");
	if (!opened) {
		const link = document.createElement("a");
		link.href = url;
		link.download = `akt-sverki-${bundleId.slice(0, 8)}.html`;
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
		const res = await fetch(resolveApiUrl(`/api/migration/bundles/${bundleId}/events`), {
			method: "GET",
			credentials: "include",
			headers: denteClinicalReadHeaders({ Accept: "text/event-stream" }),
			signal,
		});
		if (!res.ok || !res.body) return;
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
						console.warn("[MigrationWizard] Bad SSE frame:", parseErr);
					}
				}
				idx = buffer.indexOf("\n\n");
			}
		}
	} catch (err: unknown) {
		if (!signal.aborted) {
			console.warn("[MigrationWizard] SSE stream closed:", err);
		}
	}
}
