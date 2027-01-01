import {
	DENTE_OUTBOX_CLIENT_APP_VERSION,
	type SyncMutationEnvelope,
	type SyncPushBatchRequest,
	type SyncPushBatchResponse,
	calibrateClockSkew,
	computePayloadHash,
	createCompositeIdempotencyKey,
	generateUuidV7,
	getCurrentOutboxSchemaVersion,
	isTempOfflineId,
	syncPushBatchResponseSchema,
} from "@dental/shared";
import { isPlainRecord, unwrapApiEnvelope } from "../../../lib/apiResponseHandler";
import { logger } from "../../../utils/logger";
import { nowIsoWithMs, quarantineOfflineMutations, updateOfflineMutationStatus } from "./syncStorageBridge";
import { calculateBackoffDelay } from "./syncMetricsTracker";
import { mapToSyncAction, mapToSyncEntityKind } from "./syncConflictResolver";
import type { OfflineMutation, SyncBatchDrainResult } from "../types";

class NonRetryableSyncHttpError extends Error {
	public readonly status: number;
	public readonly isQuarantinable: boolean;

	constructor(status: number, message: string) {
		super(message);
		this.name = "NonRetryableSyncHttpError";
		this.status = status;
		this.isQuarantinable = status === 400 || status === 409 || status === 422 || status === 404;
	}
}

export interface BatchProcessOptions {
	batch: OfflineMutation[];
	clientId: string;
	gatewayUrl: string;
	headers: Record<string, string>;
	maxRetries: number;
	baseBackoffMs: number;
	maxBackoffMs: number;
	jitter: boolean;
	timeoutMs?: number | undefined;
	fetchImpl?: typeof fetch | undefined;
	signal?: AbortSignal | undefined;
	emit: (type: "progress" | "complete" | "conflict" | "error" | "slow_drain", data: unknown) => void;
}

const DEFAULT_SYNC_FETCH_TIMEOUT_MS = 30_000;

function unrefTimerIfSupported(timer: ReturnType<typeof setTimeout>): void {
	if (typeof timer === "object" && timer !== null && "unref" in timer && typeof timer.unref === "function") {
		timer.unref();
	}
}

function sleepWithAbortAndUnref(delayMs: number, signal?: AbortSignal): Promise<void> {
	if (signal?.aborted) {
		return Promise.reject(signal.reason instanceof Error ? signal.reason : new Error("Sync aborted"));
	}
	return new Promise<void>((resolve, reject) => {
		const onAbort = () => {
			clearTimeout(timer);
			reject(signal?.reason instanceof Error ? signal.reason : new Error("Sync aborted"));
		};
		const timer = setTimeout(() => {
			signal?.removeEventListener("abort", onAbort);
			resolve();
		}, Math.max(0, delayMs));
		unrefTimerIfSupported(timer);
		signal?.addEventListener("abort", onAbort, { once: true });
	});
}

function hasPermanentHttpStatusCode(errText: string): boolean {
	const match = /\bHTTP\s+(\d{3})\b/i.exec(errText);
	if (!match?.[1]) return false;
	const code = Number.parseInt(match[1], 10);
	return code >= 400 && code < 500 && code !== 408 && code !== 429;
}

function omitHeaderCaseInsensitive(
	headers: Readonly<Record<string, string>>,
	headerNameLower: string,
): Record<string, string> {
	const result: Record<string, string> = {};
	for (const [k, v] of Object.entries(headers)) {
		if (k.toLowerCase() === headerNameLower) continue;
		result[k] = v;
	}
	return result;
}

export interface DirectDocument409Classification {
	readonly isIdempotentDuplicate: boolean;
	readonly message: string;
}

export function classifyDirectDocument409(
	endpoint: string,
	statusText: string,
	rawBody: string,
): DirectDocument409Classification {
	let parsedErrorCode = "";
	let parsedMessage = "";
	let explicitReplay = false;
	const trimmedBody = rawBody.trim();
	if (trimmedBody.length > 0) {
		try {
			const parsedJson: unknown = JSON.parse(trimmedBody);
			const unwrapped = unwrapApiEnvelope(parsedJson);
			const candidates = [parsedJson, unwrapped].filter(isPlainRecord);
			for (const rec of candidates) {
				if (rec.alreadyApplied === true || rec.idempotentReplay === true || rec.idempotencyReplayed === true) {
					explicitReplay = true;
				}
				if (typeof rec.code === "string" && rec.code === "idempotent_replay") {
					explicitReplay = true;
				}
				if (typeof rec.error === "string" && rec.error.trim().length > 0 && !parsedErrorCode) {
					parsedErrorCode = rec.error.trim();
				}
				if (typeof rec.message === "string" && rec.message.trim().length > 0 && !parsedMessage) {
					parsedMessage = rec.message.trim();
				}
			}
		} catch (parseErr: unknown) {
			logger.debug("[OfflineSyncService] Non-JSON 409 response on document replay:", parseErr);
			parsedMessage = trimmedBody;
		}
	}

	const combined = `${parsedErrorCode} ${parsedMessage}`.trim();
	const isAlreadyIssuedDocument =
		/\/issue$/i.test(endpoint) &&
		/документ уже выдан/i.test(combined) &&
		!/clinicnamerequired|верси|налоговой|справк/i.test(combined);

	if (explicitReplay || isAlreadyIssuedDocument) {
		return {
			isIdempotentDuplicate: true,
			message: parsedMessage || "Операция уже была применена ранее",
		};
	}

	const detail =
		parsedErrorCode && parsedMessage && !parsedMessage.includes(parsedErrorCode)
			? `${parsedErrorCode} — ${parsedMessage}`
			: parsedMessage || parsedErrorCode || statusText || "данные документа изменились на сервере";

	return {
		isIdempotentDuplicate: false,
		message: `Конфликт версии документа: ${detail}`,
	};
}

const ALLOWED_DIRECT_DOCUMENT_ENDPOINT_RE =
	/^\/api\/(?:documents(?:\/statutory\/(?:pdn-consent|egisz-refusal)\/[0-9a-fA-F-]+|\/[0-9a-fA-F-]+\/issue)?|patients\/[0-9a-fA-F-]+\/consents)$/;

function isSafeDirectDocumentReplay(mut: OfflineMutation): string | null {
	if (mut.entityType !== "DOCUMENT_DRAFT") return null;
	if (typeof mut.endpoint !== "string") return null;
	const trimmed = mut.endpoint.trim();
	if (!trimmed.startsWith("/api/") || trimmed.includes("..") || trimmed.includes("\\")) {
		return null;
	}
	return ALLOWED_DIRECT_DOCUMENT_ENDPOINT_RE.test(trimmed) ? trimmed : null;
}

async function replayDirectDocumentBatch(params: BatchProcessOptions): Promise<SyncBatchDrainResult> {
	const { batch, headers, timeoutMs = DEFAULT_SYNC_FETCH_TIMEOUT_MS, fetchImpl, signal, emit } = params;
	const result: SyncBatchDrainResult = {
		processedCount: batch.length,
		appliedCount: 0,
		duplicateCount: 0,
		mergedCount: 0,
		rejectedCount: 0,
		quarantinedCount: 0,
		failedCount: 0,
		conflicts: [],
		errors: [],
		resolvedTempIds: {},
	};
	for (const mut of batch) {
		const endpoint = isSafeDirectDocumentReplay(mut);
		if (!endpoint) {
			const msg = "DOCUMENT_DRAFT mutation lacks an allowed replay endpoint";
			await updateOfflineMutationStatus(mut.mutationId, "quarantined", msg);
			result.rejectedCount += 1;
			result.quarantinedCount = (result.quarantinedCount ?? 0) + 1;
			result.errors.push({ mutationId: mut.mutationId, error: msg });
			continue;
		}
		if (signal?.aborted) {
			await updateOfflineMutationStatus(mut.mutationId, "pending");
			result.failedCount += 1;
			result.errors.push({ mutationId: mut.mutationId, error: "Sync aborted" });
			continue;
		}
		if (!fetchImpl) {
			const msg = "Fetch implementation is not available in environment";
			await updateOfflineMutationStatus(mut.mutationId, "failed", msg);
			result.failedCount += 1;
			result.errors.push({ mutationId: mut.mutationId, error: msg });
			continue;
		}
		const payload: Record<string, unknown> = isPlainRecord(mut.payload) ? mut.payload : { value: mut.payload };
		const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
		let abortTimer: ReturnType<typeof setTimeout> | null = null;
		let onParentAbort: (() => void) | null = null;
		try {
			if (controller && signal) {
				onParentAbort = () => controller.abort(signal.reason);
				signal.addEventListener("abort", onParentAbort, { once: true });
			}
			if (controller && timeoutMs > 0) {
				abortTimer = setTimeout(() => controller.abort(), timeoutMs);
				unrefTimerIfSupported(abortTimer);
			}
			const rawIdemKey = mut.idempotencyKey?.trim() || "";
			const isCompositeKey =
				rawIdemKey.includes("#") ||
				(typeof mut.payloadHash === "string" && rawIdemKey === `${mut.mutationId}#${mut.payloadHash}`);
			const idemKey = !rawIdemKey || isCompositeKey ? mut.mutationId : rawIdemKey;
			const sanitizedHeaders = omitHeaderCaseInsensitive(headers, "idempotency-key");
			const res = await fetchImpl(endpoint, {
				method: "POST",
				headers: {
					"Content-Type": "application/json",
					...sanitizedHeaders,
					"Idempotency-Key": idemKey,
				},
				body: JSON.stringify(payload),
				...(controller ? { signal: controller.signal } : {}),
			});
			if (res.ok) {
				await updateOfflineMutationStatus(mut.mutationId, "synced");
				result.appliedCount += 1;
				continue;
			}
			if (res.status === 409) {
				let rawBody = "";
				try {
					rawBody = await res.text();
				} catch (readErr: unknown) {
					logger.warn("[OfflineSyncService] Failed to read 409 document replay body", readErr);
				}
				const classification = classifyDirectDocument409(endpoint, res.statusText, rawBody);
				if (classification.isIdempotentDuplicate) {
					await updateOfflineMutationStatus(mut.mutationId, "synced");
					result.duplicateCount += 1;
					continue;
				}
				await updateOfflineMutationStatus(mut.mutationId, "quarantined", classification.message);
				result.rejectedCount += 1;
				result.quarantinedCount = (result.quarantinedCount ?? 0) + 1;
				result.errors.push({ mutationId: mut.mutationId, error: classification.message });
				emit("conflict", {
					mutationId: mut.mutationId,
					entityKind: mapToSyncEntityKind(mut.entityType),
					entityId: mut.entityId,
					error: classification.message,
				});
				continue;
			}
			const errText = `HTTP ${res.status}: ${res.statusText}`;
			if (res.status === 401 || res.status === 403) {
				result.authRequired = true;
				await updateOfflineMutationStatus(mut.mutationId, "pending", errText);
				result.failedCount += 1;
				result.errors.push({ mutationId: mut.mutationId, error: errText });
				emit("error", { status: res.status, authRequired: true, error: errText });
				for (const remaining of batch.slice(batch.indexOf(mut) + 1)) {
					await updateOfflineMutationStatus(remaining.mutationId, "pending");
				}
				break;
			}
			if (res.status >= 400 && res.status < 500 && res.status !== 408 && res.status !== 429) {
				await updateOfflineMutationStatus(mut.mutationId, "quarantined", errText);
				result.rejectedCount += 1;
				result.quarantinedCount = (result.quarantinedCount ?? 0) + 1;
				result.errors.push({ mutationId: mut.mutationId, error: errText });
				continue;
			}
			await updateOfflineMutationStatus(mut.mutationId, "failed", errText);
			result.failedCount += 1;
			result.errors.push({ mutationId: mut.mutationId, error: errText });
		} catch (err) {
			const msg = err instanceof Error ? err.message : String(err);
			await updateOfflineMutationStatus(mut.mutationId, "failed", msg);
			result.failedCount += 1;
			result.errors.push({ mutationId: mut.mutationId, error: msg });
		} finally {
			if (controller && signal && onParentAbort) signal.removeEventListener("abort", onParentAbort);
			if (abortTimer) clearTimeout(abortTimer);
		}
	}
	return result;
}

export async function processBatchWithRetry(params: BatchProcessOptions): Promise<SyncBatchDrainResult> {
	const {
		batch,
		clientId,
		gatewayUrl,
		headers,
		maxRetries,
		baseBackoffMs,
		maxBackoffMs,
		jitter,
		timeoutMs = DEFAULT_SYNC_FETCH_TIMEOUT_MS,
		fetchImpl,
		signal,
		emit,
	} = params;

	const directDocItems = batch.filter((m) => m.entityType === "DOCUMENT_DRAFT");
	if (directDocItems.length > 0) {
		for (const mut of batch) await updateOfflineMutationStatus(mut.mutationId, "syncing");
		const gatewayItems = batch.filter((m) => m.entityType !== "DOCUMENT_DRAFT");
		const docResult = await replayDirectDocumentBatch({ ...params, batch: directDocItems });
		if (gatewayItems.length === 0 || docResult.authRequired) {
			if (docResult.authRequired && gatewayItems.length > 0) {
				for (const gwMut of gatewayItems) {
					await updateOfflineMutationStatus(gwMut.mutationId, "pending");
				}
			}
			return docResult;
		}
		const restResult = await processBatchWithRetry({ ...params, batch: gatewayItems });
		return {
			processedCount: docResult.processedCount + restResult.processedCount,
			appliedCount: docResult.appliedCount + restResult.appliedCount,
			duplicateCount: docResult.duplicateCount + restResult.duplicateCount,
			mergedCount: docResult.mergedCount + restResult.mergedCount,
			rejectedCount: docResult.rejectedCount + restResult.rejectedCount,
			quarantinedCount: (docResult.quarantinedCount ?? 0) + (restResult.quarantinedCount ?? 0),
			failedCount: docResult.failedCount + restResult.failedCount,
			conflicts: [...docResult.conflicts, ...restResult.conflicts],
			errors: [...docResult.errors, ...restResult.errors],
			...(restResult.authRequired ? { authRequired: true } : {}),
			...(restResult.serverTime ? { serverTime: restResult.serverTime } : {}),
			resolvedTempIds: {
				...(docResult.resolvedTempIds ?? {}),
				...(restResult.resolvedTempIds ?? {}),
			},
		};
	}
	const result: SyncBatchDrainResult = {
		processedCount: batch.length,
		appliedCount: 0,
		duplicateCount: 0,
		mergedCount: 0,
		rejectedCount: 0,
		quarantinedCount: 0,
		failedCount: 0,
		conflicts: [],
		errors: [],
		resolvedTempIds: {},
	};

	for (const mut of batch) await updateOfflineMutationStatus(mut.mutationId, "syncing");

	const envelopes: SyncMutationEnvelope[] = batch.map((mut) => {
		const payload: Record<string, unknown> = isPlainRecord(mut.payload)
			? mut.payload
			: { value: mut.payload };
		const entityKind = mapToSyncEntityKind(mut.entityType);
		const payloadSchemaVersion =
			mut.payloadSchemaVersion ?? getCurrentOutboxSchemaVersion(entityKind);
		const clientAppVersion = mut.clientAppVersion ?? DENTE_OUTBOX_CLIENT_APP_VERSION;
		const payloadHash = computePayloadHash(payload);
		const wasCompositeKey =
			!mut.idempotencyKey ||
			(typeof mut.payloadHash === "string" &&
				mut.idempotencyKey === `${mut.mutationId}#${mut.payloadHash}`);
		const idempotencyKey = wasCompositeKey
			? createCompositeIdempotencyKey(mut.mutationId, payload)
			: (mut.idempotencyKey ?? createCompositeIdempotencyKey(mut.mutationId, payload));

		return {
			mutationId: mut.mutationId,
			idempotencyKey,
			payloadHash,
			entityKind,
			entityId: mut.entityId,
			action: mapToSyncAction(mut.action),
			payload,
			updatedAt: mut.timestamp || nowIsoWithMs(),
			mutationVector: mut.mutationVector,
			clientId,
			authorUserId: mut.authorUserId,
			payloadSchemaVersion,
			clientAppVersion,
			...(mut.baseEntityVersion !== undefined
				? { baseEntityVersion: mut.baseEntityVersion }
				: {}),
			...(mut.baseSnapshot !== undefined
				? { baseSnapshot: mut.baseSnapshot }
				: {}),
			...(mut.clientTimestampLabel !== undefined
				? { clientTimestampLabel: mut.clientTimestampLabel }
				: {}),
		};
	});

	let lastError: Error | null = null;
	let serverResponse: SyncPushBatchResponse | null = null;
	let slowTimer: ReturnType<typeof setTimeout> | null = setTimeout(() => {
		emit("slow_drain", { elapsedMs: 3000, batchSize: batch.length, message: "Идет сохранение... (3 сек) — продолжайте работу" });
	}, 3000);
	unrefTimerIfSupported(slowTimer);

	const batchIdempotencyKey = generateUuidV7();
	try {
		for (let attempt = 0; attempt <= maxRetries; attempt++) {
			let abortTimer: ReturnType<typeof setTimeout> | null = null;
			let onParentAbort: (() => void) | null = null;
			const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
			try {
				if (signal?.aborted) {
					throw signal.reason instanceof Error ? signal.reason : new Error("Sync aborted");
				}
				if (!fetchImpl) throw new Error("Fetch implementation is not available in environment");
				if (controller && signal) {
					onParentAbort = () => controller.abort(signal.reason);
					signal.addEventListener("abort", onParentAbort, { once: true });
				}
				if (controller && timeoutMs > 0) {
					abortTimer = setTimeout(() => controller.abort(), timeoutMs);
					unrefTimerIfSupported(abortTimer);
				}
				const sanitizedHeaders = omitHeaderCaseInsensitive(headers, "idempotency-key");
				const res = await fetchImpl(gatewayUrl, {
					method: "POST",
					headers: {
						"Content-Type": "application/json",
						"x-dente-sync-client": clientId,
						...sanitizedHeaders,
						"Idempotency-Key": batchIdempotencyKey,
					},
					body: JSON.stringify({ syncBatchId: envelopes[0]?.mutationId, clientId, sentAt: nowIsoWithMs(), mutations: envelopes }),
					...(controller ? { signal: controller.signal } : {}),
				});
				if (!res.ok) {
					let errText = "";
					try {
						errText = await res.text();
					} catch (readErr: unknown) {
						logger.warn("[OfflineSyncService] Failed to read error response text", readErr);
					}
					if (res.status >= 400 && res.status < 500 && res.status !== 429 && res.status !== 408) {
						throw new NonRetryableSyncHttpError(
							res.status,
							`HTTP ${res.status}: ${errText || res.statusText}`,
						);
					}
					throw new Error(`Server error HTTP ${res.status}: ${errText || res.statusText}`);
				}
				const rawJson: unknown = await res.json();
				const unwrapped = unwrapApiEnvelope(rawJson);
				const parsedResponse = syncPushBatchResponseSchema.safeParse(unwrapped);
				if (!parsedResponse.success) {
					throw new Error("Sync gateway returned malformed batch response");
				}
				serverResponse = parsedResponse.data;
				break;
			} catch (err) {
				lastError = err instanceof Error ? err : new Error(String(err));
				logger.warn(`[OfflineSyncService] Batch push attempt ${attempt + 1}/${maxRetries + 1} failed: ${lastError.message}`);
				if (err instanceof NonRetryableSyncHttpError || signal?.aborted) {
					break;
				}
				if (attempt < maxRetries) {
					await sleepWithAbortAndUnref(
						calculateBackoffDelay(attempt, baseBackoffMs, maxBackoffMs, jitter),
						signal,
					);
				}
			} finally {
				if (controller && signal && onParentAbort) {
					signal.removeEventListener("abort", onParentAbort);
				}
				if (abortTimer) {
					clearTimeout(abortTimer);
					abortTimer = null;
				}
			}
		}
	} finally {
		if (slowTimer) { clearTimeout(slowTimer); slowTimer = null; }
	}

	// Poison-pill isolation: if a multi-item batch failed with permanent HTTP 400/404/409/422,
	// isolate mutations 1-by-1 so valid clinical/payment mutations succeed while ONLY the poison pill is quarantined.
	if (
		!serverResponse &&
		batch.length > 1 &&
		lastError instanceof NonRetryableSyncHttpError &&
		lastError.isQuarantinable
	) {
		logger.warn(
			`[OfflineSyncService] Isolating poison-pill batch (${batch.length} items) after ${lastError.message}`,
		);
		const isolatedResult: SyncBatchDrainResult = {
			processedCount: 0,
			appliedCount: 0,
			duplicateCount: 0,
			mergedCount: 0,
			rejectedCount: 0,
			quarantinedCount: 0,
			failedCount: 0,
			conflicts: [],
			errors: [],
			resolvedTempIds: {},
		};
		for (let idx = 0; idx < batch.length; idx++) {
			const singleMut = batch[idx];
			if (!singleMut) continue;
			if (signal?.aborted) {
				for (const rem of batch.slice(idx)) {
					await updateOfflineMutationStatus(rem.mutationId, "pending");
					isolatedResult.failedCount += 1;
					isolatedResult.errors.push({ mutationId: rem.mutationId, error: "Sync aborted" });
				}
				break;
			}
			const singleRes = await processBatchWithRetry({
				batch: [singleMut],
				clientId,
				gatewayUrl,
				headers,
				maxRetries,
				baseBackoffMs,
				maxBackoffMs,
				jitter,
				timeoutMs,
				fetchImpl,
				signal,
				emit,
			});
			isolatedResult.processedCount += singleRes.processedCount;
			isolatedResult.appliedCount += singleRes.appliedCount;
			isolatedResult.duplicateCount += singleRes.duplicateCount;
			isolatedResult.mergedCount += singleRes.mergedCount;
			isolatedResult.rejectedCount += singleRes.rejectedCount;
			isolatedResult.quarantinedCount = (isolatedResult.quarantinedCount ?? 0) + (singleRes.quarantinedCount ?? 0);
			isolatedResult.failedCount += singleRes.failedCount;
			isolatedResult.conflicts.push(...singleRes.conflicts);
			isolatedResult.errors.push(...singleRes.errors);
			if (singleRes.serverTime) isolatedResult.serverTime = singleRes.serverTime;
			if (singleRes.resolvedTempIds) {
				isolatedResult.resolvedTempIds = {
					...(isolatedResult.resolvedTempIds ?? {}),
					...singleRes.resolvedTempIds,
				};
			}
			if (singleRes.authRequired) {
				isolatedResult.authRequired = true;
				for (const rem of batch.slice(idx + 1)) {
					await updateOfflineMutationStatus(rem.mutationId, "pending");
				}
				break;
			}
		}
		return isolatedResult;
	}

	await applyBatchResults({ batch, serverResponse, lastError, result, emit });
	return result;
}

async function applyBatchResults(p: { batch: OfflineMutation[]; serverResponse: SyncPushBatchResponse | null; lastError: Error | null; result: SyncBatchDrainResult; emit: (type: "conflict" | "error", data: unknown) => void }) {
	const { batch, serverResponse, lastError, result, emit } = p;
	const resolvedTempIds: Record<string, string> = { ...(result.resolvedTempIds ?? {}) };
	if (serverResponse && Array.isArray(serverResponse.results)) {
		result.serverTime = serverResponse.serverTime;
		if (serverResponse.serverTime) calibrateClockSkew(serverResponse.serverTime);
		if (serverResponse.resolvedTempIds) {
			for (const [tmpId, realId] of Object.entries(serverResponse.resolvedTempIds)) {
				if (isTempOfflineId(tmpId) && typeof realId === "string" && !isTempOfflineId(realId)) {
					resolvedTempIds[tmpId] = realId;
				}
			}
		}
		const map = new Map(serverResponse.results.map((r) => [r.mutationId, r]));

		for (const mut of batch) {
			const mutRes = map.get(mut.mutationId);
			if (!mutRes) {
				await updateOfflineMutationStatus(mut.mutationId, "failed", "No result received");
				result.failedCount++; result.errors.push({ mutationId: mut.mutationId, error: "No result in sync response" });
				continue;
			}

			if (isTempOfflineId(mut.entityId)) {
				const serverIdCandidate =
					mutRes.resolvedEntityId ??
					resolvedTempIds[mut.entityId] ??
					(!isTempOfflineId(mutRes.entityId) ? mutRes.entityId : undefined) ??
					(mutRes.currentServerEntity && typeof mutRes.currentServerEntity.id === "string"
						? mutRes.currentServerEntity.id
						: undefined);
				if (serverIdCandidate && !isTempOfflineId(serverIdCandidate)) {
					resolvedTempIds[mut.entityId] = serverIdCandidate;
				}
			}

			if (mutRes.status === "applied" || mutRes.status === "duplicate") {
				await updateOfflineMutationStatus(mut.mutationId, "synced");
				if (mutRes.status === "applied") result.appliedCount++; else result.duplicateCount++;
			} else if (mutRes.status === "merged" || mutRes.status === "conflict_resolved") {
				await updateOfflineMutationStatus(mut.mutationId, "synced");
				result.mergedCount++;
				if (mutRes.conflictDetails?.length) {
					result.conflicts.push(...mutRes.conflictDetails);
					emit("conflict", { mutationId: mut.mutationId, entityKind: mutRes.entityKind, entityId: mutRes.entityId, conflicts: mutRes.conflictDetails, appliedAt: mutRes.appliedAt });
				}
			} else if (mutRes.status === "quarantined") {
				const errText = mutRes.error || "Mutation quarantined for manual schema resolution";
				await updateOfflineMutationStatus(mut.mutationId, "quarantined", errText);
				result.rejectedCount++;
				result.quarantinedCount = (result.quarantinedCount ?? 0) + 1;
				result.errors.push({ mutationId: mut.mutationId, error: errText });
			} else if (mutRes.status === "rejected") {
				const errText = mutRes.error || "Mutation rejected by server";
				const shouldQuarantine =
					Boolean(mutRes.quarantineReasonCode) ||
					isTempOfflineId(mut.entityId) ||
					hasPermanentHttpStatusCode(errText);
				await updateOfflineMutationStatus(
					mut.mutationId,
					shouldQuarantine ? "quarantined" : "failed",
					errText,
				);
				if (shouldQuarantine) {
					result.quarantinedCount = (result.quarantinedCount ?? 0) + 1;
				}
				result.rejectedCount++;
				result.errors.push({ mutationId: mut.mutationId, error: errText });
			}
		}
		result.resolvedTempIds = resolvedTempIds;
	} else {
		const failReason = lastError?.message || "Failed to reach sync gateway after retries";
		const isAuthFailure =
			lastError instanceof NonRetryableSyncHttpError &&
			(lastError.status === 401 || lastError.status === 403);
		const shouldQuarantineHttp =
			lastError instanceof NonRetryableSyncHttpError && lastError.isQuarantinable;
		if (isAuthFailure) {
			// Session expired / access denied: preserve clinical mutations as pending without burning retryCount
			// or quarantining valid notes; halt drain until the user signs in again.
			result.authRequired = true;
			for (const mut of batch) {
				await updateOfflineMutationStatus(mut.mutationId, "pending");
				result.failedCount++;
				result.errors.push({ mutationId: mut.mutationId, error: failReason });
			}
			emit("error", { status: lastError.status, authRequired: true, error: failReason });
		} else if (shouldQuarantineHttp) {
			await quarantineOfflineMutations(
				batch.map((mut) => ({
					mutationId: mut.mutationId,
					reason: failReason,
				})),
			);
			for (const mut of batch) {
				result.rejectedCount++;
				result.quarantinedCount = (result.quarantinedCount ?? 0) + 1;
				result.errors.push({ mutationId: mut.mutationId, error: failReason });
			}
			emit("error", { status: lastError.status, error: failReason, quarantinedCount: batch.length });
		} else {
			for (const mut of batch) {
				await updateOfflineMutationStatus(mut.mutationId, "failed", failReason);
				result.failedCount++; result.errors.push({ mutationId: mut.mutationId, error: failReason });
			}
		}
	}
}
