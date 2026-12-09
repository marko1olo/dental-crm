/**
 * apps/api/src/migration/connectors/cloudApi/dentalproApiConnector.ts
 *
 * Crash-resumable Cloud API Pull connector for DentalPRO (`cloud_api_dentalpro`).
 * Covers clients/balances, schedule (filtering service/blocked slots flag),
 * dentitionVariantList, SimplePlan/FinPlan, and warehouse left.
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

const logger = createApiLogger("migrationDentalProConnector");

export interface DentalProApiConnectorConfig {
	readonly baseUrl: string;
	readonly apiToken: string;
	readonly bundleDir: string;
	readonly rateLimitPerSec?: number | undefined;
	readonly requestTimeoutMs?: number | undefined;
	readonly fetchImpl?: typeof fetch | undefined;
	readonly sleepFn?: ((ms: number, signal?: AbortSignal | undefined) => Promise<void>) | undefined;
}

const DENTALPRO_ENTITIES: ReadonlyArray<{
	readonly key: string;
	readonly endpoint: string;
	readonly columns: readonly string[];
}> = [
	{
		key: "clients",
		endpoint: "/api/mobile/client/search",
		columns: [
			"id",
			"fullname",
			"phone",
			"birthday",
			"personalBalance",
			"debtTotal",
			"availableBonus",
			"discountPercentage",
			"cardNumbers",
		],
	},
	{
		key: "schedule",
		endpoint: "/api/mobile/schedule",
		columns: [
			"id",
			"type",
			"patient_id",
			"doctor_id",
			"date_start",
			"date_end",
			"status",
			"comment",
			"isServiceBlock",
		],
	},
	{
		key: "dentition_variants",
		endpoint: "/api/mobile/appointments/dentitionVariantList",
		columns: ["id", "patient_id", "tooth_id", "surfaces", "state", "mkb10"],
	},
	{
		key: "simple_plans",
		endpoint: "/medblock/simpleplan/list",
		columns: [
			"id",
			"patient_id",
			"doctor_id",
			"title",
			"cost",
			"manuallyCost",
			"effectiveCost",
			"status",
		],
	},
	{
		key: "fin_plans",
		endpoint: "/medblock/finplan/list",
		columns: [
			"id",
			"simpleplan_id",
			"patient_id",
			"total",
			"paid",
			"status",
		],
	},
	{
		key: "warehouse_left",
		endpoint: "/api/mobile/owner/warehouse/left",
		columns: ["id", "name", "sku", "unit", "quantity", "price"],
	},
];

function extractDentalProItems(payload: unknown): {
	items: Record<string, unknown>[];
	hasMore: boolean;
	nextCursor: string | null;
} {
	if (Array.isArray(payload)) {
		return {
			items: payload.filter((r): r is Record<string, unknown> => isPlainObject(r)),
			hasMore: false,
			nextCursor: null,
		};
	}
	if (!isPlainObject(payload)) {
		return { items: [], hasMore: false, nextCursor: null };
	}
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
	const metaRaw = Reflect.get(payload, "meta");
	const meta = isPlainObject(metaRaw)
		? metaRaw
		: isPlainObject(data)
			? data
			: payload;
	const hasMoreRaw = Reflect.get(meta, "hasMore") ?? Reflect.get(meta, "has_more");
	const nextCursorRaw =
		Reflect.get(meta, "nextCursor") ?? Reflect.get(meta, "next_cursor");
	const nextCursor = typeof nextCursorRaw === "string" ? nextCursorRaw : null;
	return {
		items,
		hasMore: Boolean(hasMoreRaw) || nextCursor !== null,
		nextCursor,
	};
}

function normalizeDentalProRow(
	entityKey: string,
	raw: Record<string, unknown>,
): Record<string, string | null> {
	const flat = toFlatRowRecord(raw);
	if (entityKey === "schedule") {
		const rowType = String(Reflect.get(raw, "type") ?? "").toLowerCase();
		flat.isServiceBlock =
			rowType === "service" || rowType === "blocked" ? "true" : "false";
	}
	if (entityKey === "simple_plans" || entityKey === "fin_plans") {
		const manual = flat.manuallyCost;
		const base = flat.cost;
		flat.effectiveCost = manual && manual !== "" ? manual : (base ?? null);
	}
	return flat;
}

export class DentalProApiConnector implements UniversalSourceConnector {
	readonly kind = "cloud_api_dentalpro" as const;
	private readonly config: DentalProApiConnectorConfig;
	private readonly baseUrl: string;
	private readonly limiter: TokenBucketRateLimiter;

	constructor(config: DentalProApiConnectorConfig) {
		this.config = config;
		this.baseUrl = config.baseUrl.trim().replace(/\/+$/, "");
		const rate = Math.max(0.5, config.rateLimitPerSec ?? 2);
		this.limiter = new TokenBucketRateLimiter({
			capacity: Math.max(1, Math.ceil(rate)),
			refillPerSecond: rate,
			...(config.sleepFn ? { sleepFn: config.sleepFn } : {}),
		});
	}

	private buildHeaders(): Record<string, string> {
		return {
			Accept: "application/json",
			Authorization: `Bearer ${this.config.apiToken}`,
		};
	}

	private buildDescriptors(): SourceTableDescriptor[] {
		return DENTALPRO_ENTITIES.map((ent) => ({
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
		const testUrl = `${this.baseUrl}/api/mobile/client/search?page=1&limit=1`;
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
					warnings: [`DentalPRO API (${safeUrl}) вернул HTTP ${res.status}.`],
				};
			}
			return {
				ok: true,
				vendorHint: "dentalpro",
				serverVersion: "DentalPRO Cloud API",
				tables: this.buildDescriptors(),
				foreignKeys: [],
				warnings: [],
			};
		} catch (err: unknown) {
			logger.warn(
				{ url: safeUrl, err: safeLogError(err) },
				"[dentalproApiConnector] Probe failed",
			);
			return {
				ok: false,
				tables: [],
				foreignKeys: [],
				warnings: [
					err instanceof Error ? err.message : "Ошибка подключения к DentalPRO API",
				],
			};
		}
	}

	async *streamTable(
		params: UniversalConnectorStreamParams,
	): AsyncGenerator<UniversalRowChunk, void, void> {
		const entityDef = DENTALPRO_ENTITIES.find((e) => e.key === params.sourceKey);
		if (!entityDef) {
			throw new Error(`Сущность DentalPRO "${params.sourceKey}" не поддерживается.`);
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
			fetchPage: async ({ page, cursor }) => {
				const qs = new URLSearchParams({
					page: String(page),
					limit: String(pageSize),
				});
				if (cursor) qs.set("cursor", cursor);
				if (params.sinceTimestamp) qs.set("updated_since", params.sinceTimestamp);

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
						`DentalPRO API ошибка чтения ${entityDef.key}: HTTP ${res.status}`,
					);
				}
				const payload: unknown = await res.json();
				const parsed = extractDentalProItems(payload);
				const flatRows = parsed.items.map((item) =>
					normalizeDentalProRow(entityDef.key, item),
				);
				const lastItem = flatRows[flatRows.length - 1];
				const lastId = lastItem?.id ?? null;
				const hasMore =
					parsed.hasMore ||
					(parsed.nextCursor === null && flatRows.length >= pageSize);
				return {
					rows: flatRows,
					hasMore,
					nextPage: page + 1,
					nextCursor: parsed.nextCursor,
					lastId,
				};
			},
		});
	}

	async close(): Promise<void> {}
}
