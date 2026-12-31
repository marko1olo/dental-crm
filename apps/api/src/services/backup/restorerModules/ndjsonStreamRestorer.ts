import crypto from "node:crypto";
import fs from "node:fs";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import readline from "node:readline";
import type { Readable } from "node:stream";
import type pg from "pg";
import { safeLogError } from "../../../observability/index.js";
import {
	type DeferredLinkRecord,
	buildSchemaBackupDag,
} from "../schemaBackupRegistry.js";
import { BACKUP_FORMAT_V2 } from "../tenantSnapshotSerializer.js";
import {
	applyDeferredForeignKeysStreaming,
	clearExistingTenantDataReverseOrder,
	parseNdjsonSnapshotFrame,
	queryLivePgForeignKeys,
	queryLivePgMigrationState,
	queryNonDeletableTables,
	restorerLogger,
	syncRestoredSequencesInTx,
	validateArchiveMigrationHead,
	writeDeferredLinkLine,
} from "./pgRestorerSchemaAndDag.js";

export const RESTORE_BATCH_ROWS = 200;

export interface RestoreSnapshotResult {
	readonly restoredTables: number;
	readonly restoredRows: number;
	readonly format: "DENTETB2" | "DENTETB1";
}

export interface StreamingSnapshotSourceHandle {
	readonly inputStream: Readable;
	readonly verifyStreamCompleted?: (() => Promise<void>) | undefined;
	readonly cleanup?: (() => Promise<void>) | undefined;
}

/**
 * Потоково восстанавливает уже расшифрованный поток NDJSON формата `DENTETB2`
 * в открытую или новую транзакцию PostgreSQL 18 (куча V8 < 25 МБ).
 */
export async function restoreNdjsonSnapshotStreamToPg(params: {
	readonly inputStream?: Readable | undefined;
	readonly openInputStream?: (() => StreamingSnapshotSourceHandle) | undefined;
	readonly expectedOrganizationId: string;
	readonly pgClient: pg.Client;
	readonly tempDir?: string | undefined;
	readonly verifyStreamCompleted?: (() => Promise<void>) | undefined;
}): Promise<{ restoredTables: number; restoredRows: number }> {
	const { expectedOrganizationId, pgClient } = params;
	const tempDir = params.tempDir ?? os.tmpdir();
	await fsp.mkdir(tempDir, { recursive: true });
	const deferredLinksPath = path.join(
		tempDir,
		`dente_deferred_links_${Date.now()}_${crypto.randomBytes(4).toString("hex")}.ndjson`,
	);
	const deferredOut = fs.createWriteStream(deferredLinksPath, { encoding: "utf8" });

	let restoredTables = 0;
	let restoredRows = 0;
	let totalFrameRows = 0;
	let headerSeen = false;
	let footerFrame: {
		totalTables: number;
		populatedTables?: number;
		totalRows: number;
	} | null = null;
	let txStarted = false;
	let openedHandle: StreamingSnapshotSourceHandle | null = null;

	const liveFks = await queryLivePgForeignKeys(pgClient);
	const nonDeletableTables = await queryNonDeletableTables(pgClient);
	const migrationState = await queryLivePgMigrationState(pgClient);
	const dag = buildSchemaBackupDag(liveFks);

	try {
		openedHandle = params.openInputStream
			? params.openInputStream()
			: params.inputStream
				? {
						inputStream: params.inputStream,
						verifyStreamCompleted: params.verifyStreamCompleted,
					}
				: null;
		if (!openedHandle) {
			throw new Error(
				"restoreNdjsonSnapshotStreamToPg: inputStream or openInputStream is required",
			);
		}

		const activeInput = openedHandle.inputStream;
		const verifyCompleted = openedHandle.verifyStreamCompleted;

		let streamError: Error | null = null;
		const onStreamError = (err: unknown) => {
			if (!streamError) {
				streamError = err instanceof Error ? err : new Error(String(err));
			}
			rl.close();
		};
		if (activeInput.errored) {
			throw activeInput.errored;
		}
		activeInput.on("error", onStreamError);

		const rl = readline.createInterface({
			input: activeInput,
			crlfDelay: Number.POSITIVE_INFINITY,
		});
		rl.on("error", onStreamError);

		const tableHashes = new Map<string, crypto.Hash>();
		const tableCounts = new Map<string, number>();
		const seenTableEnds = new Set<string>();

		try {
			for await (const line of rl) {
				if (streamError) throw streamError;
				if (!line.trim()) continue;
				const frame = parseNdjsonSnapshotFrame(line);

				if (frame.kind === "header") {
					if (frame.format !== BACKUP_FORMAT_V2) {
						throw new Error(`Unsupported NDJSON snapshot format: ${frame.format}`);
					}
					if (frame.organizationId !== expectedOrganizationId) {
						throw new Error(
							`Tenant mismatch in archive: header=${frame.organizationId}, expected=${expectedOrganizationId}`,
						);
					}
					// Валидируем migrationHead СТРОГО ДО BEGIN и DELETE существующих данных тенанта.
					validateArchiveMigrationHead(frame.migrationHead, migrationState);
					headerSeen = true;

					await pgClient.query("BEGIN");
					txStarted = true;
					// Keep app.dente_dr_restore='on' for the entire restore transaction (clear + Pass 1 + Pass 2 + sequences)
					// so sync_change_log triggers do not flood during Disaster Recovery.
					await pgClient.query(
						"SELECT set_config('statement_timeout', '0', true), set_config('lock_timeout', '30000', true), set_config('app.current_tenant', $1, true), set_config('app.superuser_bypass', 'off', true), set_config('app.dente_dr_restore', 'on', true), set_config('plan_cache_mode', 'force_custom_plan', true)",
						[expectedOrganizationId],
					);

					await clearExistingTenantDataReverseOrder(
						pgClient,
						dag,
						expectedOrganizationId,
						nonDeletableTables,
						{ preserveDrRestoreFlag: true },
					);
				} else if (frame.kind === "table_begin") {
					if (!headerSeen) {
						throw new Error("Corrupted snapshot: table_begin appeared before header");
					}
					if (footerFrame) {
						throw new Error("Corrupted snapshot: table_begin appeared after footer");
					}
					if (!dag.bySqlName.has(frame.table)) {
						throw new Error(
							`Incompatible backup archive: unknown table "${frame.table}" is not present in schema DAG`,
						);
					}
					if (seenTableEnds.has(frame.table)) {
						throw new Error(
							`Corrupted snapshot: duplicate table_begin for table "${frame.table}"`,
						);
					}
					tableHashes.set(frame.table, crypto.createHash("sha256"));
					tableCounts.set(frame.table, 0);
				} else if (frame.kind === "rows") {
					if (!headerSeen) {
						throw new Error("Corrupted snapshot: rows appeared before header");
					}
					if (footerFrame) {
						throw new Error("Corrupted snapshot: rows appeared after footer");
					}
					const meta = dag.bySqlName.get(frame.table);
					if (!meta) {
						throw new Error(
							`Incompatible backup archive: unknown table "${frame.table}" is not present in schema DAG`,
						);
					}
					const hash = tableHashes.get(frame.table);
					if (hash) {
						hash.update(`${line}\n`, "utf8");
					}
					if (frame.rows.length === 0) continue;

					const pendingDeferred: DeferredLinkRecord[] = [];
					for (let i = 0; i < frame.rows.length; i += RESTORE_BATCH_ROWS) {
						const slice = frame.rows.slice(i, i + RESTORE_BATCH_ROWS);
						const sanitizedSlice = meta.extractDeferredLinks(slice, (linkRecord) => {
							pendingDeferred.push(linkRecord);
						});
						const inserted = await meta.insertBatchMultiRow(
							pgClient,
							sanitizedSlice,
							expectedOrganizationId,
						);
						restoredRows += inserted;
						tableCounts.set(
							frame.table,
							(tableCounts.get(frame.table) ?? 0) + slice.length,
						);
					}

					for (const link of pendingDeferred) {
						await writeDeferredLinkLine(deferredOut, link);
					}
				} else if (frame.kind === "table_end") {
					if (!dag.bySqlName.has(frame.table)) {
						throw new Error(
							`Incompatible backup archive: unknown table "${frame.table}" is not present in schema DAG`,
						);
					}
					const expectedCount = tableCounts.get(frame.table) ?? 0;
					if (expectedCount !== frame.rowCount) {
						throw new Error(
							`Row count mismatch for table "${frame.table}": expected ${frame.rowCount}, got ${expectedCount}`,
						);
					}
					if (frame.sha256) {
						const actualSha = tableHashes.get(frame.table)?.digest("hex");
						if (actualSha !== frame.sha256) {
							throw new Error(
								`SHA-256 checksum mismatch for table "${frame.table}"`,
							);
						}
					}
					seenTableEnds.add(frame.table);
					totalFrameRows += frame.rowCount;
					if (frame.rowCount > 0) restoredTables += 1;
				} else if (frame.kind === "footer") {
					if (!headerSeen) {
						throw new Error("Corrupted snapshot: footer appeared before header");
					}
					if (footerFrame) {
						throw new Error("Corrupted snapshot: duplicate footer frame");
					}
					footerFrame = {
						totalTables: frame.totalTables,
						...(frame.populatedTables !== undefined
							? { populatedTables: frame.populatedTables }
							: {}),
						totalRows: frame.totalRows,
					};
				}
			}
		} finally {
			activeInput.off("error", onStreamError);
			rl.close();
		}

		if (streamError) {
			throw streamError;
		}

		// КРИТИЧНО (Anti-Cryptographic-Doom): ждём полного завершения пайплайна
		// (включая decipher._flush и проверку 16B GCM AuthTag в хвосте файла)
		// СТРОГО ДО COMMIT!
		if (verifyCompleted) {
			await verifyCompleted();
		}

		if (!headerSeen || !footerFrame || !txStarted) {
			throw new Error(
				"Incomplete backup stream: missing DENTETB2 header or footer before COMMIT",
			);
		}

		if (footerFrame.totalTables !== seenTableEnds.size) {
			throw new Error(
				`Corrupted backup stream: footer totalTables mismatch (expected ${footerFrame.totalTables}, got ${seenTableEnds.size})`,
			);
		}
		if (
			footerFrame.populatedTables !== undefined &&
			footerFrame.populatedTables !== restoredTables
		) {
			throw new Error(
				`Corrupted backup stream: footer populatedTables mismatch (expected ${footerFrame.populatedTables}, got ${restoredTables})`,
			);
		}
		if (footerFrame.totalRows !== totalFrameRows) {
			throw new Error(
				`Corrupted backup stream: footer totalRows mismatch (expected ${footerFrame.totalRows}, got ${totalFrameRows})`,
			);
		}

		await new Promise<void>((resolve, reject) => {
			deferredOut.end((err?: Error | null) => (err ? reject(err) : resolve()));
		});

		await applyDeferredForeignKeysStreaming(
			pgClient,
			deferredLinksPath,
			dag,
			expectedOrganizationId,
		);

		await syncRestoredSequencesInTx(pgClient, dag);

		await pgClient.query("SELECT set_config('app.dente_dr_restore', 'off', true)");
		await pgClient.query("COMMIT");
		txStarted = false;
		return { restoredTables, restoredRows };
	} catch (err) {
		if (txStarted) {
			try {
				await pgClient.query("ROLLBACK");
			} catch (rbErr) {
				restorerLogger.warn(
					{ err: safeLogError(rbErr), expectedOrganizationId },
					"Ошибка отката транзакции восстановления DENTETB2",
				);
			}
		}
		throw err;
	} finally {
		if (openedHandle?.cleanup) {
			await openedHandle.cleanup().catch((cleanupErr) => {
				restorerLogger.debug(
					{ err: safeLogError(cleanupErr), expectedOrganizationId },
					"Ошибка очистки потока при восстановлении DENTETB2",
				);
			});
		}
		deferredOut.destroy();
		try {
			await fsp.unlink(deferredLinksPath);
		} catch (unlinkErr) {
			restorerLogger.debug(
				{ err: safeLogError(unlinkErr), deferredLinksPath },
				"Временный файл deferred_links уже удалён",
			);
		}
	}
}
