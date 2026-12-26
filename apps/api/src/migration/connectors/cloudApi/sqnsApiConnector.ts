/**
 * apps/api/src/migration/connectors/cloudApi/sqnsApiConnector.ts
 *
 * Crash-resumable Cloud API Pull connector for SQNS / Клиника Онлайн (`cloud_api_sqns`).
 * Paginates <= 100 rows per request per SQNS Swagger specification.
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

const logger = createApiLogger("migrationSqnsConnector");

const SQNS_MAX_PER_PAGE = 100;

export interface SqnsApiConnectorConfig {
	readonly baseUrl?: string | undefined;
	readonly apiKey: string;
	readonly bearerToken?: string | undefined;
	readonly bundleDir: string;
	readonly rateLimitPerSec?: number | undefined;
	readonly requestTimeoutMs?: number | undefined;
	readonly fetchImpl?: typeof fetch | undefined;
	readonly sleepFn?: ((ms: number, signal?: AbortSignal | undefined) => Promise<void>) | undefined;
}

const SQNS_ENTITIES: ReadonlyArray<{
	readonly key: string;
	readonly endpoint: string;
	readonly columns: readonly string[];
}> = [
	{
		key: "clients",
		// Official SQNS Swagger (https://crm3.sqns.ru/docs/swagger/): singular `/api/v2/client`
		endpoint: "/api/v2/client",
		columns: [
			"id",
			"firstname",
			"lastname",
			"patronymic",
			"birth_date",
			"phone",
			"email",
			"medical_card_number",
			"deposit",
			"debt",
		],
	},
	{
		key: "employees",
		endpoint: "/api/v2/employees",
		columns: ["id", "employee_name", "position", "phone", "email"],
	},
	{
		key: "services",
		endpoint: "/api/v2/services",
		columns: ["id", "code", "title", "cost"],
	},
	{
		key: "appointments",
		endpoint: "/api/v2/appointments",
		columns: [
			"id",
			"client_id",
			"employee_id",
			"datetime",
			"status",
			"comment",
		],
	},
	{
		key: "transactions",
		endpoint: "/api/v2/transactions",
		columns: [
			"id",
			"client_id",
			"invoice_id",
			"amount",
			"payment_method",
			"date",
		],
	},
];

function extractSqnsPage(payload: unknown): {
	items: Record<string, unknown>[];
	hasMore: boolean;
} {
	if (Array.isArray(payload)) {
		return {
			items: payload.filter((r): r is Record<string, unknown> => isPlainObject(r)),
			hasMore: false,
		};
	}
	if (!isPlainObject(payload)) return { items: [], hasMore: false };
	const data: unknown = Reflect.get(payload, "data");
	const dataItems: unknown = isPlainObject(data)
		? Reflect.get(data, "items")
		: undefined;
	const payloadItems: unknown = Reflect.get(payload, "items");
	const itemsRaw: unknown[] = Array.isArray(data)
		? data
		: Array.isArray(dataItems)
			? dataItems
			: Array.isArray(payloadItems)
				? payloadItems
				: [];
	const items = itemsRaw.filter((r): r is Record<string, unknown> => isPlainObject(r));
	const underscoreMetaRaw = Reflect.get(payload, "_meta");
	const metaRaw = Reflect.get(payload, "meta");
	const meta = isPlainObject(underscoreMetaRaw)
		? underscoreMetaRaw
		: isPlainObject(metaRaw)
			? metaRaw
			: null;
	const currentPage = Number(meta ? Reflect.get(meta, "currentPage") ?? Reflect.get(meta, "current_page") ?? 0 : 0);
	const pageCount = Number(meta ? Reflect.get(meta, "pageCount") ?? Reflect.get(meta, "last_page") ?? 0 : 0);
	return {
		items,
		hasMore: pageCount > 0 && currentPage > 0 ? currentPage < pageCount : false,
	};
}

export class SqnsApiConnector implements UniversalSourceConnector {
	readonly kind = "cloud_api_sqns" as const;
	private readonly config: SqnsApiConnectorConfig;
	private readonly baseUrl: string;
	private readonly limiter: TokenBucketRateLimiter;

	constructor(config: SqnsApiConnectorConfig) {
		this.config = config;
		this.baseUrl = (config.baseUrl ?? "https://crm3.sqns.ru")
			.trim()
			.replace(/\/+$/, "");
		const rate = Math.max(0.5, config.rateLimitPerSec ?? 3);
		this.limiter = new TokenBucketRateLimiter({
			capacity: Math.max(1, Math.ceil(rate)),
			refillPerSecond: rate,
			...(config.sleepFn ? { sleepFn: config.sleepFn } : {}),
		});
	}

	private buildHeaders(): Record<string, string> {
		const token = this.config.bearerToken ?? this.config.apiKey;
		return {
			Accept: "application/json",
			Authorization: `Bearer ${token}`,
			"X-API-Key": this.config.apiKey,
		};
	}

	private buildDescriptors(): SourceTableDescriptor[] {
		return SQNS_ENTITIES.map((ent) => ({
			sourceKey: ent.key,
			tableName: ent.key,
			columns: ent.columns.map((name) => ({ name, nullable: true })),
			estimatedRows: 0,
			supportsDeltaWatermark: true,
			watermarkColumn: "updated_at",
			detectedEncoding: "utf-8",
		}));
	}

	async probe(): Promise<UniversalConnectorProbeResult> {
		const testUrl = `${this.baseUrl}/api/v2/client?page=1&perPage=1`;
		const safeUrl = sanitizeUrlCredentials(testUrl);
		try {
			const res = await fetchWithRateLimitAndRetry({
				url: testUrl,
				init: { method: "GET", headers: this.buildHeaders() },
				limiter: this.limiter,
				fetchImpl: this.config.fetchImpl,
				requestTimeoutMs: this.config.requestTimeoutMs ?? 15_000,
				sleepFn: this.config.sleepFn,
			});
			if (!res.ok) {
				return {
					ok: false,
					tables: [],
					foreignKeys: [],
					warnings: [`SQNS API (${safeUrl}) вернул HTTP ${res.status}.`],
				};
			}
			return {
				ok: true,
				vendorHint: "sqns",
				serverVersion: "SQNS REST API v2",
				tables: this.buildDescriptors(),
				foreignKeys: [],
				warnings: [],
			};
		} catch (err: unknown) {
			logger.warn(
				{ url: safeUrl, err: safeLogError(err) },
				"[sqnsApiConnector] Probe failed",
			);
			return {
				ok: false,
				tables: [],
				foreignKeys: [],
				warnings: [
					err instanceof Error ? err.message : "Ошибка подключения к SQNS API",
				],
			};
		}
	}

	async *streamTable(
		params: UniversalConnectorStreamParams,
	): AsyncGenerator<UniversalRowChunk, void, void> {
		const entityDef = SQNS_ENTITIES.find((e) => e.key === params.sourceKey);
		if (!entityDef) {
			throw new Error(`Сущность SQNS "${params.sourceKey}" не поддерживается.`);
		}
		const batchSize = clampConnectorBatchSize(params.batchSize);
		const perPage = Math.min(batchSize, SQNS_MAX_PER_PAGE);

		yield* executeResumableCloudPull({
			connectorKind: this.kind,
			bundleDir: this.config.bundleDir,
			entity: entityDef.key,
			batchSize,
			sinceTimestamp: params.sinceTimestamp,
			sinceId: params.sinceId,
			signal: params.signal,
			fetchPage: async ({ page }) => {
				const qs = new URLSearchParams({
					page: String(page),
					perPage: String(perPage),
				});
				if (params.sinceTimestamp) qs.set("changed_after", params.sinceTimestamp);
				const url = `${this.baseUrl}${entityDef.endpoint}?${qs.toString()}`;
				const res = await fetchWithRateLimitAndRetry({
					url,
					init: { method: "GET", headers: this.buildHeaders() },
					limiter: this.limiter,
					signal: params.signal,
					fetchImpl: this.config.fetchImpl,
					requestTimeoutMs: this.config.requestTimeoutMs ?? 20_000,
					sleepFn: this.config.sleepFn,
				});
				if (!res.ok) {
					throw new Error(
						`SQNS API ошибка чтения ${entityDef.key}: HTTP ${res.status}`,
					);
				}
				const payload: unknown = await res.json();
				const parsed = extractSqnsPage(payload);
				const flatRows = parsed.items.map((r) => toFlatRowRecord(r));
				const lastItem = flatRows[flatRows.length - 1];
				return {
					rows: flatRows,
					hasMore: parsed.hasMore || flatRows.length >= perPage,
					nextPage: page + 1,
					nextCursor: null,
					lastId: lastItem?.id ?? null,
				};
			},
		});
	}

	async close(): Promise<void> {}
}
