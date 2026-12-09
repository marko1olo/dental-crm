/**
 * apps/api/src/migration/connectors/cloudApi/stomxApiConnector.ts
 *
 * Crash-resumable Cloud API Pull connector for StomX (`cloud_api_stomx`).
 * Preserves 89 tooth defects + JU/JL/C + rg_klkt + 6 cash accounts (marking internal transfers).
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

const logger = createApiLogger("migrationStomxConnector");

export interface StomxApiConnectorConfig {
	readonly baseUrl?: string | undefined;
	readonly apiToken: string;
	readonly bundleDir: string;
	readonly rateLimitPerSec?: number | undefined;
	readonly requestTimeoutMs?: number | undefined;
	readonly fetchImpl?: typeof fetch | undefined;
	readonly sleepFn?: ((ms: number, signal?: AbortSignal | undefined) => Promise<void>) | undefined;
}

const STOMX_ENTITIES: ReadonlyArray<{
	readonly key: string;
	readonly endpoint: string;
	readonly columns: readonly string[];
}> = [
	{
		key: "clients",
		endpoint: "/api/users/clients",
		columns: [
			"id",
			"fio",
			"last_name",
			"first_name",
			"middle_name",
			"birth_date",
			"phone_number",
			"balance",
			"debt",
			"card_number",
		],
	},
	{
		key: "doctors",
		endpoint: "/api/users/doctors",
		columns: ["id", "fio", "specialty", "is_dismissed"],
	},
	{
		key: "real_appointments",
		endpoint: "/api/real-appointments",
		columns: [
			"id",
			"client_id",
			"doctor_id",
			"start_at",
			"end_at",
			"status",
			"comment",
		],
	},
	{
		key: "teeth",
		endpoint: "/api/outpatient/teeth",
		columns: [
			"id",
			"patient_id",
			"tooth_id",
			"defect_id",
			"is_child",
			"surfaces",
			"icd10",
			"layer",
			"note",
		],
	},
	{
		key: "medplans",
		endpoint: "/api/medplans",
		columns: ["id", "patient_id", "doctor_id", "title", "total", "status"],
	},
	{
		key: "invoices",
		endpoint: "/api/invoices",
		columns: ["id", "patient_id", "amount", "paid", "status", "created_at"],
	},
	{
		key: "cash_operations",
		endpoint: "/api/cash/operation-list",
		columns: [
			"id",
			"patient_id",
			"account_name",
			"operation_type",
			"amount",
			"paid_at",
			"isInternalTransfer",
		],
	},
	{
		key: "installments",
		endpoint: "/api/installments",
		columns: ["id", "patient_id", "medplan_id", "total_amount", "status"],
	},
	{
		key: "stock_balances",
		endpoint: "/api/stock/balances",
		columns: ["id", "name", "sku", "unit", "quantity", "cost"],
	},
];

function extractStomxList(payload: unknown): {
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
	const metaRaw = Reflect.get(payload, "meta");
	const meta = isPlainObject(metaRaw) ? metaRaw : null;
	const currentPage = Number(meta ? Reflect.get(meta, "current_page") ?? 0 : 0);
	const lastPage = Number(meta ? Reflect.get(meta, "last_page") ?? 0 : 0);
	const hasMore =
		lastPage > 0 && currentPage > 0
			? currentPage < lastPage
			: Boolean(Reflect.get(payload, "hasMore"));
	return { items, hasMore };
}

function normalizeStomxRow(
	entityKey: string,
	raw: Record<string, unknown>,
): Record<string, string | null> {
	const flat = toFlatRowRecord(raw);
	if (entityKey === "cash_operations") {
		const opType = String(Reflect.get(raw, "operation_type") ?? Reflect.get(raw, "type") ?? "").toLowerCase();
		const accName = String(Reflect.get(raw, "account_name") ?? "").toLowerCase();
		const isInternal =
			/(transfer|incassation|инкассац|перемещен|внутрен)/.test(opType) ||
			/расходов/.test(accName);
		flat.isInternalTransfer = isInternal ? "true" : "false";
	}
	return flat;
}

export class StomxApiConnector implements UniversalSourceConnector {
	readonly kind = "cloud_api_stomx" as const;
	private readonly config: StomxApiConnectorConfig;
	private readonly baseUrl: string;
	private readonly limiter: TokenBucketRateLimiter;

	constructor(config: StomxApiConnectorConfig) {
		this.config = config;
		this.baseUrl = (config.baseUrl ?? "https://app.stomx.ru")
			.trim()
			.replace(/\/+$/, "");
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
		return STOMX_ENTITIES.map((ent) => ({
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
		const testUrl = `${this.baseUrl}/api/users/clients?page=1&per_page=1`;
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
					warnings: [`StomX API (${safeUrl}) вернул HTTP ${res.status}.`],
				};
			}
			return {
				ok: true,
				vendorHint: "stomx",
				serverVersion: "StomX Cloud API",
				tables: this.buildDescriptors(),
				foreignKeys: [],
				warnings: [],
			};
		} catch (err: unknown) {
			logger.warn(
				{ url: safeUrl, err: safeLogError(err) },
				"[stomxApiConnector] Probe failed",
			);
			return {
				ok: false,
				tables: [],
				foreignKeys: [],
				warnings: [
					err instanceof Error ? err.message : "Ошибка подключения к StomX API",
				],
			};
		}
	}

	async *streamTable(
		params: UniversalConnectorStreamParams,
	): AsyncGenerator<UniversalRowChunk, void, void> {
		const entityDef = STOMX_ENTITIES.find((e) => e.key === params.sourceKey);
		if (!entityDef) {
			throw new Error(`Сущность StomX "${params.sourceKey}" не поддерживается.`);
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
				const qs = new URLSearchParams({
					page: String(page),
					per_page: String(pageSize),
				});
				if (params.sinceTimestamp) qs.set("updated_from", params.sinceTimestamp);
				if (entityDef.key === "medplans") {
					qs.set("expand", "doctor,medplanProcedures,procedures");
				}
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
						`StomX API ошибка чтения ${entityDef.key}: HTTP ${res.status}`,
					);
				}
				const payload: unknown = await res.json();
				const parsed = extractStomxList(payload);
				const flatRows = parsed.items.map((item) =>
					normalizeStomxRow(entityDef.key, item),
				);
				const lastItem = flatRows[flatRows.length - 1];
				const lastId = lastItem?.id ?? null;
				return {
					rows: flatRows,
					hasMore: parsed.hasMore || flatRows.length >= pageSize,
					nextPage: page + 1,
					nextCursor: null,
					lastId,
				};
			},
		});
	}

	async close(): Promise<void> {}
}
