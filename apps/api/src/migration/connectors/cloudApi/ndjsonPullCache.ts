/**
 * apps/api/src/migration/connectors/cloudApi/ndjsonPullCache.ts
 *
 * Crash-resumable persistent NDJSON + cursor.json cache on disk (`bundleDir/<entity>.ndjson`).
 * Zero readFileSync/JSON.parse on large datasets: appends batches and streams back via readline.
 */

import { randomUUID } from "node:crypto";
import { createReadStream } from "node:fs";
import { appendFile, mkdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { createInterface } from "node:readline";
import {
	type CloudApiPullCursor,
	cloudApiPullCursorSchema,
	type SourceConnectorKind,
	type UniversalRowChunk,
} from "@dental/shared";
import { createApiLogger, safeLogError } from "../../../observability/logger.js";
import {
	clampConnectorBatchSize,
	isPlainObject,
	toFlatRowRecord,
} from "../sqlReadOnlyGuard.js";

const logger = createApiLogger("migrationNdjsonPullCache");

export function safeCacheEntityName(entity: string): string {
	return (
		entity
			.trim()
			.replace(/[^a-zA-Z0-9._-]+/g, "_")
			.slice(0, 120) || "entity"
	);
}

export function resolveNdjsonPaths(
	bundleDir: string,
	entity: string,
): { ndjsonPath: string; cursorPath: string } {
	const safeName = safeCacheEntityName(entity);
	return {
		ndjsonPath: path.join(bundleDir, `${safeName}.ndjson`),
		cursorPath: path.join(bundleDir, `${safeName}.cursor.json`),
	};
}

export async function readPullCursor(
	bundleDir: string,
	entity: string,
): Promise<CloudApiPullCursor | null> {
	const { cursorPath } = resolveNdjsonPaths(bundleDir, entity);
	try {
		const raw = await readFile(cursorPath, "utf8");
		const parsedJson: unknown = JSON.parse(raw);
		const validated = cloudApiPullCursorSchema.safeParse(parsedJson);
		if (!validated.success) {
			logger.warn(
				{ cursorPath, issues: validated.error.issues.length },
				"[ndjsonPullCache] Invalid cursor.json schema; ignoring",
			);
			return null;
		}
		return validated.data;
	} catch (err: unknown) {
		const code = isPlainObject(err) ? Reflect.get(err, "code") : undefined;
		if (code !== "ENOENT") {
			logger.warn(
				{ err: safeLogError(err), cursorPath },
				"[ndjsonPullCache] Failed to read cursor.json",
			);
		}
		return null;
	}
}

export async function writePullCursorAtomic(
	bundleDir: string,
	cursor: CloudApiPullCursor,
): Promise<void> {
	await mkdir(bundleDir, { recursive: true });
	const { cursorPath } = resolveNdjsonPaths(bundleDir, cursor.entity);
	const tmpPath = `${cursorPath}.tmp.${randomUUID()}`;
	await writeFile(tmpPath, `${JSON.stringify(cursor, null, 2)}\n`, "utf8");
	try {
		await rename(tmpPath, cursorPath);
	} catch (err: unknown) {
		await rm(tmpPath, { force: true }).catch((rmErr: unknown) => {
			logger.debug(
				{ err: safeLogError(rmErr), tmpPath },
				"[ndjsonPullCache] Failed to cleanup temp cursor file",
			);
		});
		throw err;
	}
}

export async function appendNdjsonRows(
	bundleDir: string,
	entity: string,
	rows: readonly Record<string, string | null>[],
): Promise<void> {
	if (rows.length === 0) return;
	await mkdir(bundleDir, { recursive: true });
	const { ndjsonPath } = resolveNdjsonPaths(bundleDir, entity);
	const payload = `${rows.map((r) => JSON.stringify(r)).join("\n")}\n`;
	await appendFile(ndjsonPath, payload, "utf8");
}

export async function* streamCachedNdjsonBatches(params: {
	readonly bundleDir: string;
	readonly entity: string;
	readonly batchSize: number;
	readonly signal: AbortSignal;
}): AsyncGenerator<UniversalRowChunk, void, void> {
	if (params.signal.aborted) return;
	const { ndjsonPath } = resolveNdjsonPaths(params.bundleDir, params.entity);
	try {
		const info = await stat(ndjsonPath);
		if (!info.isFile() || info.size === 0) return;
	} catch (err: unknown) {
		const code = isPlainObject(err) ? Reflect.get(err, "code") : undefined;
		if (code === "ENOENT") return;
		throw err;
	}

	const batchSize = clampConnectorBatchSize(params.batchSize);
	const input = createReadStream(ndjsonPath, { encoding: "utf8" });
	const rl = createInterface({ input, crlfDelay: Infinity });

	let startRowNumber = 1;
	let batch: Array<Record<string, string | null>> = [];

	try {
		for await (const line of rl) {
			if (params.signal.aborted) break;
			const trimmed = line.trim();
			if (!trimmed) continue;
			const parsed: unknown = JSON.parse(trimmed);
			batch.push(toFlatRowRecord(parsed));
			if (batch.length >= batchSize) {
				yield {
					sourceKey: params.entity,
					startRowNumber,
					rows: batch,
				};
				startRowNumber += batch.length;
				batch = [];
			}
		}
		if (batch.length > 0 && !params.signal.aborted) {
			yield {
				sourceKey: params.entity,
				startRowNumber,
				rows: batch,
			};
		}
	} finally {
		rl.close();
		input.destroy();
	}
}

export interface ResumablePageResult {
	readonly rows: readonly Record<string, string | null>[];
	readonly hasMore: boolean;
	readonly nextPage?: number | undefined;
	readonly nextCursor?: string | null | undefined;
	readonly lastId?: string | null | undefined;
}

/**
 * Shared crash-resumable Cloud API pull orchestrator:
 * 1) Reads existing `cursor.json` for `(bundleDir, entity)`.
 * 2) If `completed === false`, resumes fetching pages from `nextPage`/`nextCursor`
 *    and appends each page to `<entity>.ndjson` followed by atomic `cursor.json` commit.
 * 3) Streams all cached rows out in chunks <= 250 without holding the dataset in RAM.
 */
export async function* executeResumableCloudPull(params: {
	readonly connectorKind: SourceConnectorKind;
	readonly bundleDir: string;
	readonly entity: string;
	readonly batchSize: number;
	readonly sinceTimestamp?: string | undefined;
	readonly sinceId?: string | undefined;
	readonly signal: AbortSignal;
	readonly fetchPage: (state: {
		page: number;
		cursor: string | null;
		lastId: string | null;
	}) => Promise<ResumablePageResult>;
}): AsyncGenerator<UniversalRowChunk, void, void> {
	if (params.signal.aborted) return;

	const existing = await readPullCursor(params.bundleDir, params.entity);
	const sameDeltaParams =
		existing !== null &&
		existing.connectorKind === params.connectorKind &&
		existing.sinceTimestamp === (params.sinceTimestamp ?? null);

	let cursorState: CloudApiPullCursor =
		sameDeltaParams && existing
			? existing
			: {
					connectorKind: params.connectorKind,
					entity: params.entity,
					nextPage: 1,
					nextCursor: null,
					lastId: params.sinceId ?? null,
					sinceTimestamp: params.sinceTimestamp ?? null,
					fetchedRows: 0,
					completed: false,
					updatedAt: new Date().toISOString(),
				};

	if (!sameDeltaParams) {
		const { ndjsonPath } = resolveNdjsonPaths(params.bundleDir, params.entity);
		await rm(ndjsonPath, { force: true }).catch((rmErr: unknown) => {
			logger.debug(
				{ err: safeLogError(rmErr), ndjsonPath },
				"[ndjsonPullCache] Failed to reset stale NDJSON cache",
			);
		});
	}

	while (!cursorState.completed) {
		if (params.signal.aborted) return;

		const pageResult = await params.fetchPage({
			page: cursorState.nextPage,
			cursor: cursorState.nextCursor,
			lastId: cursorState.lastId,
		});

		if (pageResult.rows.length > 0) {
			await appendNdjsonRows(params.bundleDir, params.entity, pageResult.rows);
		}

		const nextPage = pageResult.nextPage ?? cursorState.nextPage + 1;
		const nextCursor =
			pageResult.nextCursor !== undefined
				? pageResult.nextCursor
				: cursorState.nextCursor;
		const lastId =
			pageResult.lastId !== undefined
				? pageResult.lastId
				: cursorState.lastId;

		cursorState = {
			...cursorState,
			nextPage,
			nextCursor,
			lastId,
			fetchedRows: cursorState.fetchedRows + pageResult.rows.length,
			completed: !pageResult.hasMore,
			updatedAt: new Date().toISOString(),
		};

		await writePullCursorAtomic(params.bundleDir, cursorState);
	}

	yield* streamCachedNdjsonBatches({
		bundleDir: params.bundleDir,
		entity: params.entity,
		batchSize: params.batchSize,
		signal: params.signal,
	});
}
