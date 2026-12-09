/**
 * apps/api/src/migration/connectors/cloudApi/yclientsAltegioConnector.ts
 *
 * Crash-resumable Cloud API Pull connector for YCLIENTS (`cloud_api_yclients`)
 * and Altegio (`cloud_api_altegio`).
 * Enforces Token Bucket <= 4 req/sec (platform cap 5 req/sec), exponential backoff on 429,
 * `Authorization: Bearer <partnerToken>, User <userToken>`, and zero token leaks.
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

const logger = createApiLogger("migrationYclientsAltegioConnector");

const MAX_YCLIENTS_RATE_PER_SEC = 4;

export interface YclientsAltegioConnectorConfig {
	readonly platform: "yclients" | "altegio";
	readonly companyId: string;
	readonly partnerToken: string;
	readonly userToken?: string | undefined;
	readonly baseUrl?: string | undefined;
	readonly bundleDir: string;
	readonly rateLimitPerSec?: number | undefined;
	readonly requestTimeoutMs?: number | undefined;
	readonly fetchImpl?: typeof fetch | undefined;
	readonly sleepFn?: ((ms: number, signal?: AbortSignal | undefined) => Promise<void>) | undefined;
}

const YCLIENTS_ENTITIES: ReadonlyArray<{
	readonly key: string;
	readonly pathTemplate: string;
	readonly columns: readonly string[];
}> = [
	{
		key: "clients",
		pathTemplate: "/clients/{companyId}",
		columns: [
			"id",
			"name",
			"surname",
			"patronymic",
			"phone",
			"email",
			"birth_date",
			"sex_id",
			"discount",
			"balance",
			"spent",
			"comment",
		],
	},
	{
		key: "staff",
		pathTemplate: "/staff/{companyId}",
		columns: ["id", "name", "specialization", "position", "fired"],
	},
	{
		key: "services",
		pathTemplate: "/services/{companyId}",
		columns: ["id", "title", "price_min", "price_max", "duration"],
	},
	{
		key: "records",
		pathTemplate: "/records/{companyId}",
		columns: [
			"id",
			"client_id",
			"staff_id",
			"datetime",
			"seance_length",
			"attendance",
			"comment",
		],
	},
	{
		key: "goods",
		pathTemplate: "/goods/{companyId}",
		columns: ["good_id", "title", "article", "cost", "actual_amount"],
	},
	{
		key: "transactions",
		pathTemplate: "/transactions/{companyId}",
		columns: [
			"id",
			"client_id",
			"record_id",
			"amount",
			"account_title",
			"date",
			"comment",
			"real_money",
		],
	},
];

function extractYclientsData(payload: unknown): {
	items: Record<string, unknown>[];
	totalCount: number | null;
} {
	if (!isPlainObject(payload)) return { items: [], totalCount: null };
	const success = Reflect.get(payload, "success");
	if (success === false) {
		const meta: unknown = Reflect.get(payload, "meta");
		const rawMessage: unknown = isPlainObject(meta)
			? Reflect.get(meta, "message")
			: undefined;
		const msg =
			typeof rawMessage === "string"
				? rawMessage
				: "YCLIENTS/Altegio API вернул success=false";
		throw new Error(msg);
	}
	const data = Reflect.get(payload, "data");
	const items = Array.isArray(data)
		? data.filter((r): r is Record<string, unknown> => isPlainObject(r))
		: [];
	const meta = Reflect.get(payload, "meta");
	const totalRaw = isPlainObject(meta) ? Reflect.get(meta, "total_count") : null;
	const totalCount =
		typeof totalRaw === "number" && Number.isFinite(totalRaw) ? totalRaw : null;
	return { items, totalCount };
}

export class YclientsAltegioConnector implements UniversalSourceConnector {
	readonly kind: "cloud_api_yclients" | "cloud_api_altegio";
	private readonly config: YclientsAltegioConnectorConfig;
	private readonly baseUrl: string;
	private readonly limiter: TokenBucketRateLimiter;

	constructor(config: YclientsAltegioConnectorConfig) {
		this.config = config;
		this.kind =
			config.platform === "altegio"
				? "cloud_api_altegio"
				: "cloud_api_yclients";
		const defaultBase =
			config.platform === "altegio"
				? "https://api.alteg.io/api/v1"
				: "https://api.yclients.com/api/v1";
		this.baseUrl = (config.baseUrl ?? defaultBase).trim().replace(/\/+$/, "");

		// Never exceed 4 req/sec even if caller requests higher
		const requestedRate = config.rateLimitPerSec ?? MAX_YCLIENTS_RATE_PER_SEC;
		const effectiveRate = Math.max(
			0.5,
			Math.min(requestedRate, MAX_YCLIENTS_RATE_PER_SEC),
		);
		this.limiter = new TokenBucketRateLimiter({
			capacity: Math.max(1, Math.min(4, Math.ceil(effectiveRate))),
			refillPerSecond: effectiveRate,
			...(config.sleepFn ? { sleepFn: config.sleepFn } : {}),
		});
	}

	private buildHeaders(): Record<string, string> {
		const authHeader = this.config.userToken
			? `Bearer ${this.config.partnerToken}, User ${this.config.userToken}`
			: `Bearer ${this.config.partnerToken}`;
		return {
			Accept: "application/vnd.yclients.v2+json",
			Authorization: authHeader,
		};
	}

	private resolveEndpoint(pathTemplate: string): string {
		return pathTemplate.replace(
			"{companyId}",
			encodeURIComponent(this.config.companyId),
		);
	}

	private buildDescriptors(): SourceTableDescriptor[] {
		return YCLIENTS_ENTITIES.map((ent) => ({
			sourceKey: ent.key,
			tableName: ent.key,
			columns: ent.columns.map((name) => ({ name, nullable: true })),
			estimatedRows: 0,
			supportsDeltaWatermark: true,
			watermarkColumn: "last_change_date",
			detectedEncoding: "utf-8",
		}));
	}

	async probe(): Promise<UniversalConnectorProbeResult> {
		const testUrl = `${this.baseUrl}${this.resolveEndpoint("/staff/{companyId}")}`;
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
					warnings: [
						`${this.config.platform === "altegio" ? "Altegio" : "YCLIENTS"} API (${safeUrl}) вернул HTTP ${res.status}.`,
					],
				};
			}
			return {
				ok: true,
				vendorHint: this.config.platform,
				serverVersion:
					this.config.platform === "altegio"
						? "Altegio REST API v1"
						: "YCLIENTS REST API v1",
				tables: this.buildDescriptors(),
				foreignKeys: [],
				warnings: [],
			};
		} catch (err: unknown) {
			logger.warn(
				{ url: safeUrl, err: safeLogError(err) },
				"[yclientsAltegioConnector] Probe failed",
			);
			return {
				ok: false,
				tables: [],
				foreignKeys: [],
				warnings: [
					err instanceof Error
						? err.message
						: "Ошибка подключения к YCLIENTS/Altegio API",
				],
			};
		}
	}

	async *streamTable(
		params: UniversalConnectorStreamParams,
	): AsyncGenerator<UniversalRowChunk, void, void> {
		const entityDef = YCLIENTS_ENTITIES.find((e) => e.key === params.sourceKey);
		if (!entityDef) {
			throw new Error(
				`Сущность YCLIENTS/Altegio "${params.sourceKey}" не поддерживается.`,
			);
		}
		const batchSize = clampConnectorBatchSize(params.batchSize);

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
					count: String(batchSize),
				});
				if (params.sinceTimestamp) {
					qs.set("changed_after", params.sinceTimestamp);
				}
				const url = `${this.baseUrl}${this.resolveEndpoint(entityDef.pathTemplate)}?${qs.toString()}`;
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
						`${this.config.platform} API ошибка чтения ${entityDef.key}: HTTP ${res.status}`,
					);
				}
				const payload: unknown = await res.json();
				const parsed = extractYclientsData(payload);
				const flatRows = parsed.items.map((raw) => {
					const flat = toFlatRowRecord(raw);
					const clientObj = Reflect.get(raw, "client");
					if (!flat.client_id && isPlainObject(clientObj)) {
						const cid = Reflect.get(clientObj, "id");
						if (cid !== null && cid !== undefined) flat.client_id = String(cid);
					}
					const staffObj = Reflect.get(raw, "staff");
					if (!flat.staff_id && isPlainObject(staffObj)) {
						const sid = Reflect.get(staffObj, "id");
						if (sid !== null && sid !== undefined) flat.staff_id = String(sid);
					}
					return flat;
				});
				const lastItem = flatRows[flatRows.length - 1];
				const hasMore =
					parsed.totalCount !== null
						? page * batchSize < parsed.totalCount
						: flatRows.length >= batchSize;
				return {
					rows: flatRows,
					hasMore,
					nextPage: page + 1,
					nextCursor: null,
					lastId: lastItem?.id ?? lastItem?.good_id ?? null,
				};
			},
		});
	}

	async close(): Promise<void> {}
}
