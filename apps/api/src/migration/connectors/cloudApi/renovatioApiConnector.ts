/**
 * apps/api/src/migration/connectors/cloudApi/renovatioApiConnector.ts
 *
 * Crash-resumable Cloud API Pull connector for МИС Renovatio (`cloud_api_renovatio`).
 * Enforces strictly HTTP POST (`/api/public/{method}`) and handles Renovatio's
 * `200 OK { error: 1, data: ... }` error envelope explicitly.
 */

import type {
	SourceTableDescriptor,
	UniversalConnectorProbeResult,
	UniversalConnectorStreamParams,
	UniversalRowChunk,
	UniversalSourceConnector,
} from "@dental/shared";
import {
	createApiLogger,
	safeLogError,
	sanitizeUrlCredentials,
} from "../../../observability/logger.js";
import {
	clampConnectorBatchSize,
	isPlainObject,
	toFlatRowRecord,
} from "../sqlReadOnlyGuard.js";
import { executeResumableCloudPull } from "./ndjsonPullCache.js";
import {
	fetchWithRateLimitAndRetry,
	TokenBucketRateLimiter,
} from "./rateLimiter.js";

const logger = createApiLogger("migrationRenovatioConnector");

export class RenovatioApiError extends Error {
	readonly code = "RENOVATIO_API_ERROR";
	readonly apiErrorCode: number;

	constructor(message: string, apiErrorCode = 1) {
		super(message);
		this.name = "RenovatioApiError";
		this.apiErrorCode = apiErrorCode;
	}
}

export interface RenovatioApiConnectorConfig {
	readonly baseUrl?: string | undefined;
	readonly apiKey: string;
	readonly bundleDir: string;
	readonly rateLimitPerSec?: number | undefined;
	readonly requestTimeoutMs?: number | undefined;
	readonly fetchImpl?: typeof fetch | undefined;
	readonly sleepFn?: ((ms: number, signal?: AbortSignal | undefined) => Promise<void>) | undefined;
}

const RENOVATIO_ENTITIES: ReadonlyArray<{
	readonly key: string;
	readonly method: string;
	readonly columns: readonly string[];
}> = [
	{
		key: "patients",
		method: "getPatients",
		columns: [
			"patient_id",
			"last_name",
			"first_name",
			"third_name",
			"birth_date",
			"mobile",
			"email",
			"snils",
			"inn",
			"has_account",
			"deposit",
			"debt",
		],
	},
	{
		key: "doctors",
		method: "getUsers",
		columns: ["id", "name", "profession", "phone", "email", "is_deleted"],
	},
	{
		key: "services",
		method: "getServices",
		columns: ["service_id", "code", "title", "price"],
	},
	{
		key: "appointments",
		method: "getAppointments",
		columns: [
			"appointment_id",
			"patient_id",
			"doctor_id",
			"time_start",
			"time_end",
			"status",
			"comment",
		],
	},
	{
		key: "invoices",
		method: "getInvoices",
		columns: [
			"invoice_id",
			"patient_id",
			"amount",
			"paid",
			"date_created",
			"status",
		],
	},
];

function parseRenovatioEnvelope(payload: unknown): {
	rows: Record<string, unknown>[];
	hasMore: boolean;
} {
	if (!isPlainObject(payload)) {
		throw new RenovatioApiError("Некорректный JSON-конверт ответа Renovatio.");
	}
	const errFlag = Reflect.get(payload, "error");
	if (typeof errFlag === "number" && errFlag !== 0) {
		const dataObj = Reflect.get(payload, "data");
		const dataMsg = isPlainObject(dataObj)
			? Reflect.get(dataObj, "desc") ?? Reflect.get(dataObj, "message")
			: undefined;
		const topMsg = Reflect.get(payload, "message");
		const message =
			typeof dataMsg === "string" && dataMsg
				? dataMsg
				: typeof topMsg === "string" && topMsg
					? topMsg
					: `Renovatio API error=${errFlag}`;
		throw new RenovatioApiError(message, errFlag);
	}
	if (errFlag === true) {
		throw new RenovatioApiError("Renovatio API вернул error=true", 1);
	}

	const data: unknown = Reflect.get(payload, "data");
	const dataItems: unknown = isPlainObject(data)
		? Reflect.get(data, "items")
		: undefined;
	const itemsRaw: unknown[] = Array.isArray(data)
		? data
		: Array.isArray(dataItems)
			? dataItems
			: [];
	const rows = itemsRaw.filter((r): r is Record<string, unknown> => isPlainObject(r));
	const hasMoreRaw =
		Reflect.get(payload, "has_more") ??
		(isPlainObject(data) ? Reflect.get(data, "has_more") : undefined);

	return { rows, hasMore: Boolean(hasMoreRaw) };
}

export class RenovatioApiConnector implements UniversalSourceConnector {
	readonly kind = "cloud_api_renovatio" as const;
	private readonly config: RenovatioApiConnectorConfig;
	private readonly baseUrl: string;
	private readonly limiter: TokenBucketRateLimiter;

	constructor(config: RenovatioApiConnectorConfig) {
		this.config = config;
		this.baseUrl = (config.baseUrl ?? "https://app.rnova.org")
			.trim()
			.replace(/\/+$/, "");
		const rate = Math.max(0.5, config.rateLimitPerSec ?? 2);
		this.limiter = new TokenBucketRateLimiter({
			capacity: Math.max(1, Math.ceil(rate)),
			refillPerSecond: rate,
			...(config.sleepFn ? { sleepFn: config.sleepFn } : {}),
		});
	}

	private async postMethod(
		methodName: string,
		bodyParams: Record<string, string>,
		signal?: AbortSignal | undefined,
	): Promise<{ rows: Record<string, unknown>[]; hasMore: boolean }> {
		const url = `${this.baseUrl}/api/public/${methodName}`;
		const formBody = new URLSearchParams({
			api_key: this.config.apiKey,
			...bodyParams,
		});
		const res = await fetchWithRateLimitAndRetry({
			url,
			init: {
				method: "POST",
				headers: {
					Accept: "application/json",
					"Content-Type": "application/x-www-form-urlencoded",
				},
				body: formBody.toString(),
			},
			limiter: this.limiter,
			signal,
			fetchImpl: this.config.fetchImpl,
			requestTimeoutMs: this.config.requestTimeoutMs ?? 20_000,
			sleepFn: this.config.sleepFn,
		});

		if (!res.ok) {
			throw new RenovatioApiError(
				`Renovatio HTTP ${res.status} при вызове ${methodName}`,
				res.status,
			);
		}
		const payload: unknown = await res.json();
		return parseRenovatioEnvelope(payload);
	}

	private buildDescriptors(): SourceTableDescriptor[] {
		return RENOVATIO_ENTITIES.map((ent) => ({
			sourceKey: ent.key,
			tableName: ent.key,
			columns: ent.columns.map((name) => ({ name, nullable: true })),
			estimatedRows: 0,
			supportsDeltaWatermark: true,
			watermarkColumn: "date_updated",
			detectedEncoding: "utf-8",
		}));
	}

	async probe(): Promise<UniversalConnectorProbeResult> {
		const safeUrl = sanitizeUrlCredentials(`${this.baseUrl}/api/public/getPatients`);
		try {
			await this.postMethod("getPatients", { page: "1", limit: "1" });
			return {
				ok: true,
				vendorHint: "renovatio",
				serverVersion: "МИС Renovatio Public API",
				tables: this.buildDescriptors(),
				foreignKeys: [],
				warnings: [],
			};
		} catch (err: unknown) {
			logger.warn(
				{ url: safeUrl, err: safeLogError(err) },
				"[renovatioApiConnector] Probe failed",
			);
			return {
				ok: false,
				tables: [],
				foreignKeys: [],
				warnings: [
					err instanceof Error ? err.message : "Ошибка подключения к Renovatio API",
				],
			};
		}
	}

	async *streamTable(
		params: UniversalConnectorStreamParams,
	): AsyncGenerator<UniversalRowChunk, void, void> {
		const entityDef = RENOVATIO_ENTITIES.find((e) => e.key === params.sourceKey);
		if (!entityDef) {
			throw new Error(`Сущность Renovatio "${params.sourceKey}" не поддерживается.`);
		}
		const pageSize = clampConnectorBatchSize(params.batchSize);

		yield* executeResumableCloudPull({
			connectorKind: this.kind,
			bundleDir: this.config.bundleDir,
			entity: entityDef.key,
			batchSize: pageSize,
			sinceTimestamp: params.sinceTimestamp,
			sinceId: params.sinceId,
			signal: params.signal,
			fetchPage: async ({ page }) => {
				const bodyParams: Record<string, string> = {
					page: String(page),
					limit: String(pageSize),
					offset: String((page - 1) * pageSize),
				};
				if (params.sinceTimestamp) {
					bodyParams.date_from = params.sinceTimestamp;
				}
				const result = await this.postMethod(
					entityDef.method,
					bodyParams,
					params.signal,
				);
				const flatRows = result.rows.map((r) => toFlatRowRecord(r));
				const lastRow = flatRows[flatRows.length - 1];
				const lastId = lastRow?.patient_id ?? lastRow?.id ?? null;
				return {
					rows: flatRows,
					hasMore: result.hasMore || flatRows.length >= pageSize,
					nextPage: page + 1,
					nextCursor: null,
					lastId,
				};
			},
		});
	}

	async close(): Promise<void> {}
}
