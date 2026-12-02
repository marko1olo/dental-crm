/**
 * apps/api/src/migration/connectors/odata1cConnector.ts
 *
 * Read-Only 1C:Enterprise OData (`standard.odata`) connector.
 * Features:
 * - Dynamic schema discovery from `/odata/standard.odata/$metadata` XML (EntityType + NavigationProperty).
 * - Mandatory `$filter=DeletionMark eq false` (unless explicitly disabled) + delta timestamp filter.
 * - Automatic normalization of 1C zero GUID `00000000-0000-0000-0000-000000000000 -> null`.
 * - Token Bucket rate limiting + 429/503 exponential backoff + AbortSignal + zero credential logging.
 */

import type {
	SourceColumnDescriptor,
	SourceForeignKeyMeta,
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
} from "../../observability/logger.js";
import {
	fetchWithRateLimitAndRetry,
	TokenBucketRateLimiter,
} from "./cloudApi/rateLimiter.js";
import {
	clampConnectorBatchSize,
	EMPTY_1C_GUID,
	isPlainObject,
	normalizeConnectorCell,
	pickDeltaWatermarkColumn,
} from "./sqlReadOnlyGuard.js";

const logger = createApiLogger("migrationOdata1cConnector");

export interface OData1cConnectorConfig {
	readonly baseUrl: string;
	readonly username?: string | undefined;
	readonly password?: string | undefined;
	readonly bearerToken?: string | undefined;
	readonly includeDeleted?: boolean | undefined;
	readonly rateLimitPerSec?: number | undefined;
	readonly requestTimeoutMs?: number | undefined;
	readonly fetchImpl?: typeof fetch | undefined;
	readonly sleepFn?: ((ms: number, signal?: AbortSignal | undefined) => Promise<void>) | undefined;
}

export function sanitize1cZeroGuid(value: unknown): string | null {
	const cell = normalizeConnectorCell(value);
	if (cell === null) return null;
	if (cell.trim().toLowerCase() === EMPTY_1C_GUID) return null;
	return cell;
}

function normalizeODataBaseUrl(rawUrl: string): string {
	const trimmed = rawUrl.trim().replace(/\/+$/, "");
	if (trimmed.endsWith("/$metadata")) {
		return trimmed.slice(0, -"/$metadata".length);
	}
	if (/\/odata\/standard\.odata$/i.test(trimmed)) {
		return trimmed;
	}
	return `${trimmed}/odata/standard.odata`;
}

export function parse1cODataMetadataXml(xmlText: string): {
	tables: SourceTableDescriptor[];
	foreignKeys: SourceForeignKeyMeta[];
} {
	const tables: SourceTableDescriptor[] = [];
	const foreignKeys: SourceForeignKeyMeta[] = [];

	const entityRegex =
		/<EntityType\s+Name="([^"]+)"[^>]*>([\s\S]*?)<\/EntityType>/gi;
	let match = entityRegex.exec(xmlText);
	while (match !== null) {
		const entityName = match[1] ?? "";
		const body = match[2] ?? "";
		if (!entityName) {
			match = entityRegex.exec(xmlText);
			continue;
		}

		const keyProps = new Set<string>();
		const keyBlockMatch = body.match(/<Key>([\s\S]*?)<\/Key>/i);
		if (keyBlockMatch?.[1]) {
			const propRefRegex = /<PropertyRef\s+Name="([^"]+)"/gi;
			let pkMatch = propRefRegex.exec(keyBlockMatch[1]);
			while (pkMatch !== null) {
				if (pkMatch[1]) keyProps.add(pkMatch[1]);
				pkMatch = propRefRegex.exec(keyBlockMatch[1]);
			}
		}

		const columns: SourceColumnDescriptor[] = [];
		const propRegex =
			/<Property\s+Name="([^"]+)"(?:\s+Type="([^"]+)")?(?:\s+Nullable="([^"]+)")?/gi;
		let propMatch = propRegex.exec(body);
		while (propMatch !== null) {
			const colName = propMatch[1];
			if (colName) {
				const declaredType = propMatch[2];
				const nullableAttr = propMatch[3];
				columns.push({
					name: colName,
					...(declaredType ? { declaredType } : {}),
					nullable: nullableAttr ? nullableAttr.toLowerCase() !== "false" : true,
					isPrimaryKey: keyProps.has(colName),
				});
			}
			propMatch = propRegex.exec(body);
		}

		const navRegex =
			/<NavigationProperty\s+Name="([^"]+)"[^>]*ToRole="([^"]+)"/gi;
		let navMatch = navRegex.exec(body);
		while (navMatch !== null) {
			const navName = navMatch[1];
			const toRole = navMatch[2];
			if (navName && toRole && toRole !== entityName) {
				foreignKeys.push({
					fromTable: entityName,
					fromColumn: `${navName}_Key`,
					toTable: toRole,
					toColumn: "Ref_Key",
					origin: "db_constraint",
					confidence: 1,
				});
			}
			navMatch = navRegex.exec(body);
		}

		const watermarkColumn = pickDeltaWatermarkColumn(columns);
		tables.push({
			sourceKey: entityName,
			tableName: entityName,
			columns,
			estimatedRows: 0,
			supportsDeltaWatermark: Boolean(watermarkColumn),
			...(watermarkColumn ? { watermarkColumn } : {}),
			detectedEncoding: "utf-8",
		});

		match = entityRegex.exec(xmlText);
	}

	return { tables, foreignKeys };
}

export class OData1cReadOnlyConnector implements UniversalSourceConnector {
	readonly kind = "odata_1c" as const;
	private readonly config: OData1cConnectorConfig;
	private readonly odataBase: string;
	private readonly limiter: TokenBucketRateLimiter;
	private cachedTables: SourceTableDescriptor[] | null = null;

	constructor(config: OData1cConnectorConfig) {
		this.config = config;
		this.odataBase = normalizeODataBaseUrl(config.baseUrl);
		const rate = Math.max(0.5, config.rateLimitPerSec ?? 3);
		this.limiter = new TokenBucketRateLimiter({
			capacity: Math.max(1, Math.ceil(rate)),
			refillPerSecond: rate,
			...(config.sleepFn ? { sleepFn: config.sleepFn } : {}),
		});
	}

	private buildAuthHeaders(): Record<string, string> {
		const headers: Record<string, string> = {
			Accept: "application/json",
		};
		if (this.config.bearerToken) {
			headers.Authorization = `Bearer ${this.config.bearerToken}`;
		} else if (this.config.username !== undefined) {
			const rawCreds = `${this.config.username}:${this.config.password ?? ""}`;
			headers.Authorization = `Basic ${Buffer.from(rawCreds, "utf8").toString("base64")}`;
		}
		return headers;
	}

	async probe(): Promise<UniversalConnectorProbeResult> {
		const metadataUrl = `${this.odataBase}/$metadata`;
		const safeUrl = sanitizeUrlCredentials(metadataUrl);
		try {
			const response = await fetchWithRateLimitAndRetry({
				url: metadataUrl,
				init: {
					method: "GET",
					headers: {
						...this.buildAuthHeaders(),
						Accept: "application/xml, text/xml",
					},
				},
				limiter: this.limiter,
				fetchImpl: this.config.fetchImpl,
				requestTimeoutMs: this.config.requestTimeoutMs ?? 15_000,
				sleepFn: this.config.sleepFn,
			});

			if (!response.ok) {
				return {
					ok: false,
					tables: [],
					foreignKeys: [],
					warnings: [
						`1С OData (${safeUrl}) вернул HTTP ${response.status}.`,
					],
				};
			}

			const xmlText = await response.text();
			const parsed = parse1cODataMetadataXml(xmlText);
			this.cachedTables = parsed.tables;

			return {
				ok: true,
				vendorHint: "onec",
				serverVersion: "1C:Enterprise 8.3 OData",
				tables: parsed.tables,
				foreignKeys: parsed.foreignKeys,
				warnings: [],
			};
		} catch (err: unknown) {
			logger.warn(
				{ url: safeUrl, err: safeLogError(err) },
				"[odata1cConnector] Probe failed",
			);
			return {
				ok: false,
				tables: [],
				foreignKeys: [],
				warnings: [
					err instanceof Error ? err.message : "Ошибка подключения к 1С OData",
				],
			};
		}
	}

	async *streamTable(
		params: UniversalConnectorStreamParams,
	): AsyncGenerator<UniversalRowChunk, void, void> {
		if (params.signal.aborted) return;

		if (!this.cachedTables) {
			const probeRes = await this.probe();
			if (!probeRes.ok) {
				throw new Error(
					probeRes.warnings[0] ?? "Не удалось прочитать $metadata 1С OData.",
				);
			}
		}

		const descriptor = this.cachedTables?.find(
			(t) =>
				t.sourceKey === params.sourceKey || t.tableName === params.sourceKey,
		);
		const tableName = descriptor?.tableName ?? params.sourceKey;
		const hasDeletionMark = descriptor
			? descriptor.columns.some((c) => c.name === "DeletionMark")
			: true;
		const watermarkCol = descriptor?.watermarkColumn;
		const batchSize = clampConnectorBatchSize(params.batchSize);

		let skip = 0;
		let startRowNumber = 1;

		for (;;) {
			if (params.signal.aborted) break;

			const filters: string[] = [];
			if (this.config.includeDeleted !== true && hasDeletionMark) {
				filters.push("DeletionMark eq false");
			}
			if (params.sinceTimestamp && watermarkCol) {
				const cleanTs = params.sinceTimestamp.replace(/'/g, "");
				filters.push(`${watermarkCol} ge datetime'${cleanTs}'`);
			}

			const searchParams = new URLSearchParams({
				$format: "json",
				$top: String(batchSize),
				$skip: String(skip),
			});
			if (filters.length > 0) {
				searchParams.set("$filter", filters.join(" and "));
			}

			const queryStr = searchParams.toString().replace(/\+/g, "%20");
			const pageUrl = `${this.odataBase}/${encodeURIComponent(tableName)}?${queryStr}`;
			const response = await fetchWithRateLimitAndRetry({
				url: pageUrl,
				init: {
					method: "GET",
					headers: this.buildAuthHeaders(),
				},
				limiter: this.limiter,
				signal: params.signal,
				fetchImpl: this.config.fetchImpl,
				requestTimeoutMs: this.config.requestTimeoutMs ?? 20_000,
				sleepFn: this.config.sleepFn,
			});

			if (!response.ok) {
				throw new Error(
					`1С OData ошибка чтения ${tableName}: HTTP ${response.status}`,
				);
			}

			const payload: unknown = await response.json();
			const rawRows =
				isPlainObject(payload) && Array.isArray(Reflect.get(payload, "value"))
					? (Reflect.get(payload, "value") as unknown[])
					: [];

			if (rawRows.length === 0) break;

			const normalizedRows: Array<Record<string, string | null>> = [];
			for (const rawRow of rawRows) {
				if (!isPlainObject(rawRow)) continue;
				const flat: Record<string, string | null> = {};
				for (const [k, v] of Object.entries(rawRow)) {
					if (k.startsWith("odata.")) continue;
					flat[k] = sanitize1cZeroGuid(v);
				}
				normalizedRows.push(flat);
			}

			if (normalizedRows.length > 0) {
				yield {
					sourceKey: tableName,
					startRowNumber,
					rows: normalizedRows,
				};
				startRowNumber += normalizedRows.length;
			}

			if (rawRows.length < batchSize) break;
			skip += rawRows.length;
		}
	}

	async close(): Promise<void> {
		this.cachedTables = null;
	}
}
