/**
 * packages/shared/src/migration/connectorContracts.ts
 *
 * Canonical Wave M4 contracts for Omni-Migrator 2.0 connectors:
 * - Unified `UniversalSourceConnector` interface for DB, 1C OData, and Cloud APIs.
 * - Electron local auto-discovery, read-only probe, LocalDB .bak restore,
 *   NDJSON extraction, and streaming imaging folder scan contracts.
 * - Strict `exactOptionalPropertyTypes: true` compatibility.
 */

import { z } from "zod";
import type { MigrationConnectorKind } from "./bundleContracts.js";

export const sourceConnectorKindSchema = z.enum([
	"file_bundle",
	"mssql_ro",
	"firebird_ro",
	"postgres_ro",
	"mysql_ro",
	"sqlite_ro",
	"access_ro",
	"odata_1c",
	"cloud_api_dentalpro",
	"cloud_api_stomx",
	"cloud_api_renovatio",
	"cloud_api_sqns",
	"cloud_api_yclients",
	"cloud_api_altegio",
]);
export type SourceConnectorKind = z.infer<typeof sourceConnectorKindSchema>;

export function toBundleConnectorKind(
	kind: SourceConnectorKind,
): MigrationConnectorKind {
	switch (kind) {
		case "mssql_ro":
		case "firebird_ro":
		case "postgres_ro":
		case "mysql_ro":
		case "odata_1c":
			return kind;
		case "cloud_api_dentalpro":
		case "cloud_api_stomx":
		case "cloud_api_renovatio":
		case "cloud_api_sqns":
		case "cloud_api_yclients":
		case "cloud_api_altegio":
			return "cloud_api";
		case "file_bundle":
		case "sqlite_ro":
		case "access_ro":
			return "file_bundle";
	}
}

export const sourceForeignKeyOriginSchema = z.enum([
	"db_constraint",
	"inferred_inclusion",
]);

export const sourceForeignKeyMetaSchema = z
	.object({
		fromTable: z.string().min(1),
		fromColumn: z.string().min(1),
		toTable: z.string().min(1),
		toColumn: z.string().min(1),
		origin: sourceForeignKeyOriginSchema,
		confidence: z.number().min(0).max(1),
	})
	.strict();
export type SourceForeignKeyMeta = z.infer<typeof sourceForeignKeyMetaSchema>;

export const sourceColumnDescriptorSchema = z
	.object({
		name: z.string().min(1),
		declaredType: z.string().optional(),
		nullable: z.boolean().optional(),
		isPrimaryKey: z.boolean().optional(),
	})
	.strict();
export type SourceColumnDescriptor = z.infer<
	typeof sourceColumnDescriptorSchema
>;

export const sourceTableDescriptorSchema = z
	.object({
		sourceKey: z.string().min(1),
		tableName: z.string().min(1),
		columns: z.array(sourceColumnDescriptorSchema),
		estimatedRows: z.number().int().nonnegative(),
		supportsDeltaWatermark: z.boolean(),
		watermarkColumn: z.string().optional(),
		detectedEncoding: z.string().optional(),
	})
	.strict();
export type SourceTableDescriptor = z.infer<typeof sourceTableDescriptorSchema>;

export interface UniversalRowChunk {
	readonly sourceKey: string;
	readonly startRowNumber: number;
	/** Строго плоские строковые значения (или null) для неизменяемого сырого стейджинга */
	readonly rows: Array<Record<string, string | null>>;
}

export interface UniversalConnectorProbeResult {
	readonly ok: boolean;
	readonly vendorHint?: string | undefined;
	readonly serverVersion?: string | undefined;
	readonly tables: SourceTableDescriptor[];
	readonly foreignKeys: SourceForeignKeyMeta[];
	readonly warnings: string[];
}

export interface UniversalConnectorStreamParams {
	readonly sourceKey: string;
	/** Жёсткий потолок <= 250 строк */
	readonly batchSize: number;
	readonly sinceTimestamp?: string | undefined;
	readonly sinceId?: string | undefined;
	readonly signal: AbortSignal;
}

export interface UniversalSourceConnector {
	readonly kind: SourceConnectorKind;
	/** Read-only проверка соединения и метаданных (без мутаций в источнике!) */
	probe(): Promise<UniversalConnectorProbeResult>;
	/** Потоковое чтение одной таблицы батчами <= 250 строк с поддержкой AbortSignal и Delta Watermark */
	streamTable(
		params: UniversalConnectorStreamParams,
	): AsyncGenerator<UniversalRowChunk, void, void>;
	close(): Promise<void>;
}

export const localCrmDiscoveryItemSchema = z
	.object({
		id: z.string().min(1),
		crmVendor: z.string().min(1),
		titleRu: z.string().min(1),
		connectorKind: sourceConnectorKindSchema,
		detectionMethod: z.enum([
			"windows_service",
			"tcp_port",
			"http_odata",
			"filesystem",
			"imaging_folder",
		]),
		host: z.string().optional(),
		port: z.number().int().positive().optional(),
		serviceName: z.string().optional(),
		baseUrl: z.string().optional(),
		installPath: z.string().optional(),
		databaseFiles: z.array(z.string()).default([]),
		imagingFolderPath: z.string().optional(),
		imagingFileCount: z.number().int().nonnegative().optional(),
		confidence: z.number().min(0).max(1),
	})
	.strict();
export type LocalCrmDiscoveryItem = z.infer<typeof localCrmDiscoveryItemSchema>;

export const localCrmDiscoveryResultSchema = z
	.object({
		ok: z.boolean(),
		elapsedMs: z.number().int().nonnegative(),
		timedOut: z.boolean(),
		items: z.array(localCrmDiscoveryItemSchema),
		warnings: z.array(z.string()),
	})
	.strict();
export type LocalCrmDiscoveryResult = z.infer<
	typeof localCrmDiscoveryResultSchema
>;

export const cloudApiPullCursorSchema = z
	.object({
		connectorKind: sourceConnectorKindSchema,
		entity: z.string().min(1),
		nextPage: z.number().int().min(1),
		nextCursor: z.string().nullable(),
		lastId: z.string().nullable(),
		sinceTimestamp: z.string().nullable(),
		fetchedRows: z.number().int().nonnegative(),
		completed: z.boolean(),
		updatedAt: z.string(),
	})
	.strict();
export type CloudApiPullCursor = z.infer<typeof cloudApiPullCursorSchema>;
