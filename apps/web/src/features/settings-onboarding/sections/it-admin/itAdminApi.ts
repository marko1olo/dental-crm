import {
	clinicConfigBundleV2Schema,
	configAuditSnapshotSchema,
	type ClinicConfigBundleV2,
	type ConfigAuditSnapshot,
} from "@dental/shared";
import { DEFAULT_CLINIC_TIMEZONE, getClinicTodayYmd } from "@dental/shared/time/clinicTime";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { z } from "zod";
import { HttpResponseError, readApiErrorMessage } from "../../../../lib/apiResponseHandler";
import { resolveActiveClinicQueryOrgId } from "../../../../lib/query/clinicQueryKeys";
import {
	settingsDownloadBlob,
	settingsGetJson,
	settingsMutateJson,
	settingsMutateVoid,
	settingsRequestRawResult,
	triggerBrowserBlobDownload,
} from "../../../../services/settingsApi";

export type OpsQueueDomain =
	| "background_jobs"
	| "fiscal"
	| "egisz"
	| "mdlp"
	| "communications";

const configDiffEntrySchema = z.object({
	key: z.string(),
	titleRu: z.string(),
	section: z.string(),
	subsection: z.string(),
	riskLevel: z.enum(["safe", "critical"]),
	currentValue: z.unknown(),
	nextValue: z.unknown(),
});
export type ConfigDiffEntryDto = z.infer<typeof configDiffEntrySchema>;

const configDiffSkippedSchema = z.object({
	key: z.string(),
	titleRu: z.string(),
	reasonRu: z.string(),
});
export type ConfigDiffSkippedDto = z.infer<typeof configDiffSkippedSchema>;

const configExportResponseSchema = z.object({
	ok: z.boolean().optional(),
	bundle: clinicConfigBundleV2Schema,
});

const configDiffResponseSchema = z.object({
	ok: z.boolean().optional(),
	targetScope: z.enum(["org", "branch"]),
	targetClinicId: z.string().nullable(),
	targetBranchName: z.string().nullable(),
	sourceBundle: clinicConfigBundleV2Schema,
	added: z.array(configDiffEntrySchema),
	changed: z.array(configDiffEntrySchema),
	unchanged: z.array(
		z.object({
			key: z.string(),
			titleRu: z.string(),
			section: z.string(),
			value: z.unknown(),
		}),
	),
	skippedProtectedKeys: z.array(configDiffSkippedSchema),
	requiredSecretKeys: z.array(z.string()),
	roleMatrixChanged: z.boolean(),
});
export type ConfigBundleDiffReportDto = z.infer<typeof configDiffResponseSchema>;

const configApplyResponseSchema = z.object({
	ok: z.boolean().optional(),
	batchId: z.string().nullable(),
	targetScope: z.enum(["org", "branch"]),
	targetClinicId: z.string().nullable(),
	appliedCount: z.number().int().nonnegative(),
	appliedKeys: z.array(z.string()),
	roleMatrixUpdated: z.boolean(),
	skippedProtectedKeys: z.array(configDiffSkippedSchema),
	summaryLineRu: z.string().nullable().optional(),
	auditSnapshot: configAuditSnapshotSchema.nullable().optional(),
});
export type ConfigBundleApplyResultDto = z.infer<typeof configApplyResponseSchema>;

const configAuditSnapshotsResponseSchema = z.object({
	ok: z.boolean().optional(),
	snapshots: z.array(configAuditSnapshotSchema),
});

const configAuditSnapshotExportResponseSchema = z.object({
	ok: z.boolean().optional(),
	format: z.enum(["json", "markdown"]),
	fileName: z.string(),
	content: z.string().optional(),
	snapshot: configAuditSnapshotSchema,
});

const secretsRotateResponseSchema = z.object({
	ok: z.boolean().optional(),
	totalCount: z.number().int().nonnegative(),
	rotatedCount: z.number().int().nonnegative(),
});

const opsSummarySchema = z.object({
	domain: z.enum(["background_jobs", "fiscal", "egisz", "mdlp", "communications"]),
	pendingCount: z.number().int().nonnegative(),
	failedOrDlqCount: z.number().int().nonnegative(),
});

const opsQueueItemSchema = z.object({
	domain: z.enum(["background_jobs", "fiscal", "egisz", "mdlp", "communications"]),
	id: z.string(),
	title: z.string(),
	status: z.string(),
	attempts: z.number().int().nonnegative(),
	maxAttempts: z.number().int().nullable(),
	lastError: z.string().nullable(),
	createdAt: z.string(),
	updatedAt: z.string().nullable(),
});
export type OpsQueueItemDto = z.infer<typeof opsQueueItemSchema>;

const opsQueuesResponseSchema = z.object({
	organizationId: z.string().optional(),
	summaries: z.array(opsSummarySchema),
	items: z.array(opsQueueItemSchema),
	proactiveAlertsByDomain: z.record(z.string(), z.number()).default({}),
	circuitBreakers: z.array(z.record(z.string(), z.unknown())).default([]),
	governor: z.record(z.string(), z.unknown()).optional(),
});
export type OpsQueuesOverviewDto = z.infer<typeof opsQueuesResponseSchema>;

const opsRetryResponseSchema = z.object({
	ok: z.boolean().optional(),
	domain: z.string(),
	id: z.string(),
	newStatus: z.string(),
});

const workstationProfileSchema = z.object({
	id: z.string(),
	deviceFingerprint: z.string(),
	displayName: z.string(),
	platform: z.string(),
	clinicId: z.string().nullable(),
	chairId: z.string().nullable(),
	nodeRole: z.string(),
	hardwareTier: z.string(),
	lowSpecOverride: z.string(),
	lanIp: z.string().nullable(),
	appVersion: z.string().nullable(),
	isActive: z.boolean(),
	lastSeenAt: z.string(),
});
export type WorkstationProfileDto = z.infer<typeof workstationProfileSchema>;

const workstationsResponseSchema = z.object({
	ok: z.boolean().optional(),
	workstations: z.array(workstationProfileSchema),
});

const restoreDrillRunSchema = z.object({
	id: z.string(),
	status: z.string(),
	archiveFileName: z.string().nullable().optional(),
	verifiedTableCount: z.number().int().nonnegative().nullable().optional(),
	totalTableCount: z.number().int().nonnegative().nullable().optional(),
	authTagVerified: z.boolean().nullable().optional(),
	durationMs: z.number().int().nonnegative().nullable().optional(),
	errorMessage: z.string().nullable().optional(),
	startedAt: z.string().nullable().optional(),
	finishedAt: z.string().nullable().optional(),
});
export type RestoreDrillRunDto = z.infer<typeof restoreDrillRunSchema>;

const restoreDrillRunsResponseSchema = z.object({
	runs: z.array(restoreDrillRunSchema).default([]),
});

const restoreDrillTriggerResponseSchema = z.object({
	ok: z.boolean().optional(),
	deferred: z.boolean().optional(),
	status: z.string().optional(),
	message: z.string().optional(),
});

const outboundWebhookSchema = z.object({
	id: z.string(),
	targetUrl: z.string(),
	eventTypes: z.array(z.string()).default([]),
	isActive: z.boolean().default(true),
	description: z.string().nullable().optional(),
});
export type OutboundWebhookDto = z.infer<typeof outboundWebhookSchema>;

const outboundWebhooksResponseSchema = z.object({
	subscriptions: z.array(outboundWebhookSchema).default([]),
});

export async function fetchConfigBundleExport(
	clinicId?: string | null,
): Promise<ClinicConfigBundleV2> {
	const url = clinicId
		? `/api/settings/v2/config-bundle/export?clinicId=${encodeURIComponent(clinicId)}`
		: "/api/settings/v2/config-bundle/export";
	const parsed = await settingsGetJson(
		url,
		(d) => configExportResponseSchema.safeParse(d),
		undefined,
		"Не удалось экспортировать конфигурацию",
	);
	return parsed.bundle;
}

export async function previewConfigBundleDiff(input: {
	readonly sourceClinicId?: string | undefined;
	readonly sourceBundle?: ClinicConfigBundleV2 | undefined;
	readonly targetClinicId?: string | null | undefined;
}): Promise<ConfigBundleDiffReportDto> {
	return settingsMutateJson(
		"POST",
		"/api/settings/v2/config-bundle/preview-diff",
		input,
		(d) => configDiffResponseSchema.safeParse(d),
		undefined,
		"Не удалось построить сравнение конфигураций",
	);
}

export async function applyConfigBundle(input: {
	readonly targetClinicId?: string | null | undefined;
	readonly selectedKeys: readonly string[];
	readonly bundle: ClinicConfigBundleV2;
	readonly applyRoleMatrix?: boolean | undefined;
	readonly reason?: string | undefined;
}): Promise<ConfigBundleApplyResultDto> {
	return settingsMutateJson(
		"POST",
		"/api/settings/v2/config-bundle/apply",
		input,
		(d) => configApplyResponseSchema.safeParse(d),
		undefined,
		"Не удалось применить конфигурационный пакет",
	);
}

export async function fetchConfigBundleAuditSnapshots(options: {
	readonly limit?: number | undefined;
	readonly targetClinicId?: string | undefined;
} = {}): Promise<readonly ConfigAuditSnapshot[]> {
	const params = new URLSearchParams();
	if (options.limit !== undefined) {
		params.set("limit", String(options.limit));
	}
	if (options.targetClinicId) {
		params.set("targetClinicId", options.targetClinicId);
	}
	const qs = params.toString();
	const url = qs
		? `/api/settings/v2/config-bundle/audit-snapshots?${qs}`
		: "/api/settings/v2/config-bundle/audit-snapshots";
	const parsed = await settingsGetJson(
		url,
		(d) => configAuditSnapshotsResponseSchema.safeParse(d),
		undefined,
		"Не удалось загрузить историю клонирования конфигурации",
	);
	return parsed.snapshots;
}

export async function exportConfigBundleAuditSnapshot(
	batchId: string,
	format: "json" | "markdown" = "markdown",
): Promise<{ readonly fileName: string; readonly snapshot: ConfigAuditSnapshot }> {
	const url = `/api/settings/v2/config-bundle/audit-snapshots/${encodeURIComponent(batchId)}/export?format=${encodeURIComponent(format)}`;
	const parsed = await settingsGetJson(
		url,
		(d) => configAuditSnapshotExportResponseSchema.safeParse(d),
		undefined,
		"Не удалось выгрузить отчёт изменений",
	);

	const textContent =
		parsed.format === "markdown"
			? (parsed.content ?? "")
			: JSON.stringify(parsed.snapshot, null, 2);
	const mimeType =
		parsed.format === "markdown"
			? "text/markdown;charset=utf-8"
			: "application/json;charset=utf-8";

	await triggerBrowserBlobDownload(
		new Blob([textContent], { type: mimeType }),
		parsed.fileName,
	);

	return {
		fileName: parsed.fileName,
		snapshot: parsed.snapshot,
	};
}

export function useConfigBundleAuditSnapshotsQuery(
	limit = 20,
	options?: { readonly enabled?: boolean | undefined },
) {
	const orgId = resolveActiveClinicQueryOrgId();
	return useQuery({
		queryKey: ["clinic", orgId, "it-admin", "config-audit-snapshots", limit],
		queryFn: () => fetchConfigBundleAuditSnapshots({ limit }),
		staleTime: 15_000,
		retry: false,
		...(options?.enabled !== undefined ? { enabled: options.enabled } : {}),
	});
}

export async function rotateVaultSecrets(): Promise<{
	readonly totalCount: number;
	readonly rotatedCount: number;
}> {
	const parsed = await settingsMutateJson(
		"POST",
		"/api/settings/v2/secrets/rotate",
		{},
		(d) => secretsRotateResponseSchema.safeParse(d),
		undefined,
		"Не удалось выполнить ротацию ключей сейфа",
	);
	return {
		totalCount: parsed.totalCount,
		rotatedCount: parsed.rotatedCount,
	};
}

export async function fetchOpsQueues(
	domain: "all" | OpsQueueDomain = "all",
	limit = 50,
): Promise<OpsQueuesOverviewDto> {
	return settingsGetJson(
		`/api/system/ops/queues?domain=${encodeURIComponent(domain)}&limit=${limit}`,
		(d) => opsQueuesResponseSchema.safeParse(d),
		undefined,
		"Не удалось загрузить состояние очередей",
	);
}

export async function retryOpsQueueItem(
	domain: OpsQueueDomain,
	id: string,
	resetCircuitBreaker = true,
): Promise<{ readonly domain: string; readonly id: string; readonly newStatus: string }> {
	const parsed = await settingsMutateJson(
		"POST",
		`/api/system/ops/queues/${encodeURIComponent(domain)}/${encodeURIComponent(id)}/retry`,
		{ resetCircuitBreaker },
		(d) => opsRetryResponseSchema.safeParse(d),
		undefined,
		"Не удалось перезапустить задачу очереди",
	);
	return {
		domain: parsed.domain,
		id: parsed.id,
		newStatus: parsed.newStatus,
	};
}

export async function fetchOutboundWebhooks(): Promise<readonly OutboundWebhookDto[]> {
	const parsed = await settingsGetJson(
		"/api/platform/webhooks",
		(d) => outboundWebhooksResponseSchema.safeParse(d),
		undefined,
		"Не удалось загрузить подписки вебхуков",
	);
	return parsed.subscriptions;
}

export async function testOutboundWebhook(webhookId: string): Promise<void> {
	await settingsMutateVoid(
		"POST",
		`/api/platform/webhooks/${encodeURIComponent(webhookId)}/test`,
		{},
		undefined,
		"Не удалось отправить тестовый вебхук",
	);
}

export async function fetchWorkstationProfilesList(): Promise<readonly WorkstationProfileDto[]> {
	const parsed = await settingsGetJson(
		"/api/settings/v2/workstations",
		(d) => workstationsResponseSchema.safeParse(d),
		undefined,
		"Не удалось загрузить рабочие места",
	);
	return parsed.workstations;
}

export async function fetchRestoreDrillRunsList(): Promise<readonly RestoreDrillRunDto[]> {
	const parsed = await settingsGetJson(
		"/api/fleet/restore-drill/runs?limit=10",
		(d) => restoreDrillRunsResponseSchema.safeParse(d),
		undefined,
		"Не удалось загрузить журнал проверок восстановления",
	);
	return parsed.runs;
}

export async function triggerRestoreDrillNow(): Promise<{
	readonly deferred: boolean;
	readonly status: string;
	readonly message: string;
}> {
	const res = await settingsRequestRawResult(
		"POST",
		"/api/fleet/restore-drill/run",
		{},
	);
	if (!res.ok && res.status !== 409) {
		const msg = await readApiErrorMessage(
			new Response(res.text, { status: res.status }),
			"Не удалось запустить проверку восстановления",
		);
		throw new HttpResponseError(msg, res.status);
	}
	const parsed = restoreDrillTriggerResponseSchema.safeParse(res.data);
	if (!parsed.success) {
		throw new Error("Некорректный ответ запуска проверки восстановления");
	}
	return {
		deferred: Boolean(parsed.data.deferred),
		status: parsed.data.status ?? "completed",
		message: parsed.data.message ?? "Проверка восстановления выполнена",
	};
}

export async function downloadSanitizedDiagnosticsBundle(): Promise<void> {
	const { blob } = await settingsDownloadBlob(
		"POST",
		"/api/system/diagnostics-bundle",
		{ accept: "application/zip" },
		"Не удалось сформировать пакет диагностики",
	);
	await triggerBrowserBlobDownload(
		blob,
		`dente-diagnostics-${getClinicTodayYmd(DEFAULT_CLINIC_TIMEZONE)}.zip`,
	);
}

export function useOpsQueuesQuery(domain: "all" | OpsQueueDomain) {
	const orgId = resolveActiveClinicQueryOrgId();
	return useQuery({
		queryKey: ["clinic", orgId, "it-admin", "ops-queues", domain],
		queryFn: () => fetchOpsQueues(domain, 50),
		staleTime: 15_000,
		retry: false,
	});
}

export function useOutboundWebhooksQuery() {
	const orgId = resolveActiveClinicQueryOrgId();
	return useQuery({
		queryKey: ["clinic", orgId, "it-admin", "webhooks"],
		queryFn: fetchOutboundWebhooks,
		staleTime: 30_000,
		retry: false,
	});
}

export function useItWorkstationsQuery() {
	const orgId = resolveActiveClinicQueryOrgId();
	return useQuery({
		queryKey: ["clinic", orgId, "it-admin", "workstations"],
		queryFn: fetchWorkstationProfilesList,
		staleTime: 30_000,
		retry: false,
	});
}

export function useRestoreDrillRunsQuery() {
	const orgId = resolveActiveClinicQueryOrgId();
	return useQuery({
		queryKey: ["clinic", orgId, "it-admin", "restore-drill"],
		queryFn: fetchRestoreDrillRunsList,
		staleTime: 30_000,
		retry: false,
	});
}

export function useRetryOpsQueueMutation() {
	const queryClient = useQueryClient();
	const orgId = resolveActiveClinicQueryOrgId();
	return useMutation({
		mutationFn: (args: { readonly domain: OpsQueueDomain; readonly id: string }) =>
			retryOpsQueueItem(args.domain, args.id, true),
		onSuccess: () => {
			void queryClient.invalidateQueries({
				queryKey: ["clinic", orgId, "it-admin", "ops-queues"],
			});
		},
	});
}
