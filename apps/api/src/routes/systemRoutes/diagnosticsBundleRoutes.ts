import fsp from "node:fs/promises";
import path from "node:path";
import { PassThrough } from "node:stream";
import { desc, eq, inArray } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import yazl from "yazl";
import { defineStreamRoute } from "../../core/routeFactories.js";
import {
	aiJobs,
	communicationOutbox,
	egiszOutbox,
	fiscalReceiptQueue,
	mdlpOutboxTable,
	patientDuplicateMergeQueues,
	systemBackgroundJobs,
} from "../../db/schema.js";
import { sanitizePayload, sanitizeString } from "@dental/shared";
import { isPlainRecord } from "../../lib/safeHttpJson.js";
import { createApiLogger, safeLogError } from "../../observability/index.js";
import { fetchRoleMatrixOverrides } from "../../security/permissionsModules/permissionGuards.js";
import { roleHasPermissionWithOverrides } from "../../security/permissionsModules/permissionChecks.js";
import {
	MONITORED_PG_QUEUE_TABLES,
	ServerHealthWatchdog,
	type SystemMetrics,
} from "../../services/system/ServerHealthWatchdog.js";

const logger = createApiLogger("diagnosticsBundleRoutes");

export interface SanitizedDiagnosticsErrorEntry {
	readonly sourceTable: string;
	readonly id: string;
	readonly status: string;
	readonly message: string;
	readonly createdAt: string;
}

const FIO_THREE_WORDS_RE =
	/(^|[^А-ЯЁа-яёA-Za-z0-9_])[А-ЯЁ][а-яё]{1,24}\s+[А-ЯЁ][а-яё]{1,24}(?:\s+[А-ЯЁ][а-яё]{2,28})?(?=$|[^А-ЯЁа-яёA-Za-z0-9_])/g;
const FIO_INITIALS_RE =
	/(^|[^А-ЯЁа-яёA-Za-z0-9_])[А-ЯЁ][а-яё]{1,24}\s+[А-ЯЁ]\.\s*(?:[А-ЯЁ]\.)?(?=$|[^А-ЯЁа-яёA-Za-z0-9_])/g;
const PHONE_RE = /(?:\+7|8)[\s\-()]*\d{3}[\s\-()]*\d{3}[\s\-()]*\d{2}[\s\-()]*\d{2}/g;
const EMAIL_RE = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
const JWT_OR_BEARER_RE = /\b(?:Bearer\s+)?eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{4,}\b/gi;
const KEY_ASSIGNMENT_RE =
	/\b(password|passwd|secret|token|apikey|api_key|x-api-key|x-goog-api-key|key|encryption_key|clinictoken|stafftoken|authorization)\s*[:=]\s*([^\s,;'"}\]&]+)/gi;
const ICD10_DENTAL_DIAGNOSIS_RE = /(^|[^A-Za-z0-9])K0[0-9](?:\.[0-9]{1,2})?(?=$|[^A-Za-z0-9])/gi;
const SENSITIVE_KEY_NAME_RE =
	/(name|fio|fullName|firstName|lastName|middleName|patient|phone|mobile|email|diagnosis|complaint|icd|mkb|token|secret|password|key|auth|cookie|credential|encrypted)/i;

/**
 * Жёсткий PII/secret scrubber поверх SSOT `sanitizeString`/`sanitizePayload`
 * для diagnostic-бандлов: вырезает все форматы AI-ключей (`AQ.*`, `sk-mod-o-*`,
 * `clop_vk_*`, `dl_sk_*`, `keen_*`, `tvly-*`, `gsk_*`, `AIza*`, `sk-*`, `?key=`,
 * `x-api-key`), JWT, СНИЛС, паспорта, карты, телефоны, email, МКБ-10, ФИО и инициалы
 * строго ДО обрезки длины строки.
 */
export function scrubDiagnosticsText(input: string): string {
	return sanitizeString(input)
		.replace(JWT_OR_BEARER_RE, "[REDACTED_JWT]")
		.replace(KEY_ASSIGNMENT_RE, "$1=[REDACTED_SECRET]")
		.replace(EMAIL_RE, "[REDACTED_EMAIL]")
		.replace(PHONE_RE, "[REDACTED_PHONE]")
		.replace(ICD10_DENTAL_DIAGNOSIS_RE, "$1[REDACTED_DIAGNOSIS]")
		.replace(FIO_INITIALS_RE, "$1[REDACTED_FIO]")
		.replace(FIO_THREE_WORDS_RE, "$1[REDACTED_FIO]");
}

export function scrubDiagnosticsValue(value: unknown, depth = 0): unknown {
	if (depth > 8) return "[TRUNCATED]";
	if (value === null || value === undefined) return value;
	if (typeof value === "string") {
		return scrubDiagnosticsText(value);
	}
	if (
		typeof value === "number" ||
		typeof value === "boolean" ||
		typeof value === "bigint"
	) {
		return typeof value === "bigint" ? value.toString() : value;
	}
	if (value instanceof Date) {
		return value.toISOString();
	}
	if (Array.isArray(value)) {
		return value.map((item) => scrubDiagnosticsValue(item, depth + 1));
	}
	if (isPlainRecord(value)) {
		const sanitized = sanitizePayload(value);
		const out: Record<string, unknown> = {};
		for (const [k, v] of Object.entries(sanitized)) {
			if (SENSITIVE_KEY_NAME_RE.test(k)) {
				out[k] = "[REDACTED]";
			} else {
				out[k] = scrubDiagnosticsValue(v, depth + 1);
			}
		}
		return out;
	}
	return scrubDiagnosticsText(String(value));
}

async function readApiPackageVersion(): Promise<string> {
	const candidates = [
		path.resolve(process.cwd(), "package.json"),
		path.resolve(process.cwd(), "apps/api/package.json"),
	];
	for (const candidate of candidates) {
		try {
			const raw = await fsp.readFile(candidate, "utf8");
			const parsed: unknown = JSON.parse(raw);
			if (isPlainRecord(parsed) && typeof parsed.version === "string") {
				return parsed.version;
			}
		} catch (err) {
			logger.debug(
				{ err: safeLogError(err), candidate },
				"Package version file not read at candidate path",
			);
		}
	}
	return "unknown";
}

function formatScrubbedDbError(raw: string | null | undefined): string {
	if (!raw) return "Unknown queue error";
	const scrubbed = scrubDiagnosticsText(raw);
	return scrubbed.length > 320 ? `${scrubbed.slice(0, 317)}...` : scrubbed;
}

export async function buildDiagnosticsBundleJsonPayloads(params: {
	readonly organizationId: string;
	readonly recentErrors: readonly SanitizedDiagnosticsErrorEntry[];
	readonly appVersion?: string | undefined;
	readonly systemMetricsOverride?: SystemMetrics | undefined;
}): Promise<{
	readonly manifestJson: string;
	readonly healthJson: string;
	readonly queuesJson: string;
	readonly recentErrorsJson: string;
}> {
	const [health, version] = await Promise.all([
		params.systemMetricsOverride
			? Promise.resolve(params.systemMetricsOverride)
			: ServerHealthWatchdog.getSystemMetrics({ checkDbPing: true }),
		params.appVersion ? Promise.resolve(params.appVersion) : readApiPackageVersion(),
	]);

	const scrubbedHealth = scrubDiagnosticsValue(health);
	const scrubbedErrors = params.recentErrors.map((entry) => ({
		sourceTable: entry.sourceTable,
		id: entry.id,
		status: entry.status,
		message: formatScrubbedDbError(entry.message),
		createdAt: entry.createdAt,
	}));

	const manifestPayload = {
		format: "DENTE_DIAGNOSTICS_BUNDLE_V1",
		generatedAt: new Date().toISOString(),
		appVersion: version,
		nodeVersion: process.version,
		platform: process.platform,
		arch: process.arch,
		uptimeSeconds: Math.floor(process.uptime()),
		organizationId: params.organizationId,
		monitoredQueues: [...MONITORED_PG_QUEUE_TABLES],
		piiScrubbed: true,
	};

	const queuesPayload = scrubDiagnosticsValue({
		generatedAt: manifestPayload.generatedAt,
		monitoredTables: [...MONITORED_PG_QUEUE_TABLES],
		summary: health.queues,
		disk: health.disk ?? null,
	});

	return {
		manifestJson: JSON.stringify(manifestPayload, null, 2),
		healthJson: JSON.stringify(scrubbedHealth, null, 2),
		queuesJson: JSON.stringify(queuesPayload, null, 2),
		recentErrorsJson: JSON.stringify(
			{
				generatedAt: manifestPayload.generatedAt,
				count: scrubbedErrors.length,
				entries: scrubbedErrors,
			},
			null,
			2,
		),
	};
}

export function createDiagnosticsZipStream(payloads: {
	readonly manifestJson: string;
	readonly healthJson: string;
	readonly queuesJson: string;
	readonly recentErrorsJson: string;
}): NodeJS.ReadableStream {
	const zipFile = new yazl.ZipFile();
	const outStream = new PassThrough({ highWaterMark: 64 * 1024 });
	zipFile.outputStream.pipe(outStream);

	zipFile.addBuffer(Buffer.from(payloads.manifestJson, "utf8"), "manifest.json");
	zipFile.addBuffer(Buffer.from(payloads.healthJson, "utf8"), "health.json");
	zipFile.addBuffer(Buffer.from(payloads.queuesJson, "utf8"), "queues.json");
	zipFile.addBuffer(
		Buffer.from(payloads.recentErrorsJson, "utf8"),
		"recent-errors.json",
	);
	zipFile.end();
	return outStream;
}

export function registerDiagnosticsBundleRoutes(app: FastifyInstance): void {
	defineStreamRoute(app, {
		method: "POST",
		path: "/api/system/diagnostics-bundle",
		permission: {
			customCheck: async (principal) => {
				if (principal.role === "superadmin") {
					return true;
				}
				const overrides = await fetchRoleMatrixOverrides(
					principal.organizationId,
				);
				return roleHasPermissionWithOverrides(
					principal.role,
					"system.it_admin",
					overrides,
				);
			},
		},
		authOptions: {
			requireStaffToken: true,
		},
		handler: async ({ organizationId, runReadTx, reply }) => {
			// Короткая READ ONLY транзакция только для чтения обезличенных статусов/ошибок очередей;
			// сборка ZIP и стриминг идут строго ПОСЛЕ закрытия PG TX.
			const recentErrors = await runReadTx(async (tx) => {
				const collected: SanitizedDiagnosticsErrorEntry[] = [];

				const bgRows = await tx
					.select({
						id: systemBackgroundJobs.id,
						status: systemBackgroundJobs.status,
						lastError: systemBackgroundJobs.lastError,
						createdAt: systemBackgroundJobs.createdAt,
					})
					.from(systemBackgroundJobs)
					.where(inArray(systemBackgroundJobs.status, ["failed", "dead_letter"]))
					.orderBy(desc(systemBackgroundJobs.createdAt))
					.limit(10);
				for (const r of bgRows) {
					collected.push({
						sourceTable: "system_background_jobs",
						id: r.id,
						status: r.status,
						message: formatScrubbedDbError(r.lastError),
						createdAt: r.createdAt.toISOString(),
					});
				}

				const aiRows = await tx
					.select({
						id: aiJobs.id,
						status: aiJobs.status,
						warnings: aiJobs.warnings,
						createdAt: aiJobs.createdAt,
					})
					.from(aiJobs)
					.where(eq(aiJobs.status, "failed"))
					.orderBy(desc(aiJobs.createdAt))
					.limit(10);
				for (const r of aiRows) {
					collected.push({
						sourceTable: "ai_jobs",
						id: r.id,
						status: r.status,
						message: formatScrubbedDbError(
							Array.isArray(r.warnings) && r.warnings.length > 0
								? r.warnings.join("; ")
								: "AI recognition job failed",
						),
						createdAt: r.createdAt.toISOString(),
					});
				}

				const commRows = await tx
					.select({
						id: communicationOutbox.id,
						status: communicationOutbox.status,
						lastError: communicationOutbox.lastErrorMessage,
						createdAt: communicationOutbox.createdAt,
					})
					.from(communicationOutbox)
					.where(eq(communicationOutbox.status, "failed"))
					.orderBy(desc(communicationOutbox.createdAt))
					.limit(10);
				for (const r of commRows) {
					collected.push({
						sourceTable: "communication_outbox",
						id: r.id,
						status: r.status,
						message: formatScrubbedDbError(r.lastError),
						createdAt: r.createdAt.toISOString(),
					});
				}

				const egiszRows = await tx
					.select({
						id: egiszOutbox.id,
						status: egiszOutbox.status,
						lastError: egiszOutbox.lastErrorMessage,
						createdAt: egiszOutbox.createdAt,
					})
					.from(egiszOutbox)
					.where(inArray(egiszOutbox.status, ["failed", "rejected_by_remd"]))
					.orderBy(desc(egiszOutbox.createdAt))
					.limit(10);
				for (const r of egiszRows) {
					collected.push({
						sourceTable: "egisz_outbox",
						id: r.id,
						status: r.status,
						message: formatScrubbedDbError(r.lastError),
						createdAt: r.createdAt.toISOString(),
					});
				}

				const fiscalRows = await tx
					.select({
						id: fiscalReceiptQueue.id,
						status: fiscalReceiptQueue.status,
						lastError: fiscalReceiptQueue.lastError,
						createdAt: fiscalReceiptQueue.createdAt,
					})
					.from(fiscalReceiptQueue)
					.where(
						inArray(fiscalReceiptQueue.status, [
							"failed",
							"dead_letter",
							"hardware_offline",
						]),
					)
					.orderBy(desc(fiscalReceiptQueue.createdAt))
					.limit(10);
				for (const r of fiscalRows) {
					collected.push({
						sourceTable: "fiscal_receipt_queue",
						id: r.id,
						status: r.status,
						message: formatScrubbedDbError(r.lastError),
						createdAt: r.createdAt.toISOString(),
					});
				}

				const mdlpRows = await tx
					.select({
						id: mdlpOutboxTable.id,
						status: mdlpOutboxTable.status,
						lastError: mdlpOutboxTable.lastError,
						createdAt: mdlpOutboxTable.createdAt,
					})
					.from(mdlpOutboxTable)
					.where(inArray(mdlpOutboxTable.status, ["failed", "dlq"]))
					.orderBy(desc(mdlpOutboxTable.createdAt))
					.limit(10);
				for (const r of mdlpRows) {
					collected.push({
						sourceTable: "mdlp_outbox",
						id: r.id,
						status: r.status,
						message: formatScrubbedDbError(r.lastError),
						createdAt: r.createdAt.toISOString(),
					});
				}

				const mergeRows = await tx
					.select({
						id: patientDuplicateMergeQueues.id,
						status: patientDuplicateMergeQueues.status,
						createdAt: patientDuplicateMergeQueues.createdAt,
					})
					.from(patientDuplicateMergeQueues)
					.where(eq(patientDuplicateMergeQueues.status, "failed"))
					.orderBy(desc(patientDuplicateMergeQueues.createdAt))
					.limit(10);
				for (const r of mergeRows) {
					collected.push({
						sourceTable: "patient_duplicate_merge_queues",
						id: r.id,
						status: r.status,
						message: "Patient duplicate merge job failed",
						createdAt: r.createdAt.toISOString(),
					});
				}

				return collected
					.sort((a, b) => b.createdAt.localeCompare(a.createdAt))
					.slice(0, 50);
			});

			const payloads = await buildDiagnosticsBundleJsonPayloads({
				organizationId,
				recentErrors,
			});

			const stamp = new Date().toISOString().replace(/[:.]/g, "-");
			const zipStream = createDiagnosticsZipStream(payloads);
			reply.header("Content-Type", "application/zip");
			reply.header(
				"Content-Disposition",
				`attachment; filename="dente-diagnostics-${stamp}.zip"`,
			);
			reply.header("Cache-Control", "no-store");
			return reply.send(zipStream);
		},
	});

	defineStreamRoute(app, {
		method: "POST",
		path: "/api/system/support-bundle",
		permission: {
			customCheck: async (principal) => {
				if (principal.role === "superadmin") {
					return true;
				}
				const overrides = await fetchRoleMatrixOverrides(
					principal.organizationId,
				);
				return roleHasPermissionWithOverrides(
					principal.role,
					"system.it_admin",
					overrides,
				);
			},
		},
		authOptions: {
			requireStaffToken: true,
		},
		handler: async ({ organizationId, runReadTx, reply }) => {
			const recentErrors = await runReadTx(async (tx) => {
				const collected: SanitizedDiagnosticsErrorEntry[] = [];
				const bgRows = await tx
					.select({
						id: systemBackgroundJobs.id,
						status: systemBackgroundJobs.status,
						lastError: systemBackgroundJobs.lastError,
						createdAt: systemBackgroundJobs.createdAt,
					})
					.from(systemBackgroundJobs)
					.where(inArray(systemBackgroundJobs.status, ["failed", "dead_letter"]))
					.orderBy(desc(systemBackgroundJobs.createdAt))
					.limit(10);
				for (const r of bgRows) {
					collected.push({
						sourceTable: "system_background_jobs",
						id: r.id,
						status: r.status,
						message: formatScrubbedDbError(r.lastError),
						createdAt: r.createdAt.toISOString(),
					});
				}
				return collected;
			});

			const payloads = await buildDiagnosticsBundleJsonPayloads({
				organizationId,
				recentErrors,
			});
			const stamp = new Date().toISOString().replace(/[:.]/g, "-");
			const zipStream = createDiagnosticsZipStream(payloads);
			reply.header("Content-Type", "application/zip");
			reply.header(
				"Content-Disposition",
				`attachment; filename="dente-support-bundle-${stamp}.zip"`,
			);
			reply.header("Cache-Control", "no-store");
			return reply.send(zipStream);
		},
	});
}
