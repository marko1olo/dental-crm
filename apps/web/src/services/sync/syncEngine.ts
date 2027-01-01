/**
 * DENTE CRM — Client-Side Bidirectional Synchronization Engine
 *
 * Provides:
 * 1. Automatic draining of IndexedDB outbox queue to sync gateway (with TempIdResolver chains)
 * 2. Idempotency Key validation (RFC 9562 UUIDv7 + SHA-256 state payload hash)
 * 3. Exponential backoff with full jitter on network / 5xx transient failures
 * 4. Bidirectional seq-based delta pull (`sinceSeq` + `tombstones`) & clinical cache hydration
 * 5. Lifecycle + WebSocket `lastSeq` catch-up auto-drain
 */

import { generateUuidV7 } from "@dental/shared";
import { z } from "zod";
import { logger } from "../../utils/logger";
import { offlineSyncService } from "../offline/offlineSyncService";
import { resolveActiveOfflineOrgScope } from "../offline/storage/constants";
import { recordConflictAudit } from "./conflictResolver";
import { getDenteAuthHeaders } from "../../lib/denteRequestHeaders";
import { unwrapApiEnvelope } from "../../lib/apiResponseHandler";
import { invalidateApiCache } from "../../lib/apiCacheEngine";
import { denteQueryClient } from "../../lib/queryClient";
import {
	cachePatientCard,
	clearStaleClinicalCacheEntries,
	deleteCachedPatientCard,
	deletePatientClinicalCache,
	savePatientClinicalCache,
} from "../offline/storage/idbClinicalCache";
import { removeCachedEntity } from "../storage";
import type {
	BidirectionalSyncResult,
	SyncEngineEventListener,
	SyncEngineOptions,
	SyncProgressState,
} from "./types";

const LAST_SYNC_TIMESTAMP_KEY = "dente_last_sync_timestamp";
const LAST_SYNC_TIMESTAMP_KEY_PREFIX = "dente_last_sync_timestamp_v1:";
const LAST_SYNC_SEQ_KEY_PREFIX = "dente_last_sync_seq_v1:";
const MAX_PULL_PAGES = 10;
const MAX_FULL_SNAPSHOT_PAGES = 1000;
const PULL_FETCH_TIMEOUT_MS = 30_000;

const syncTombstonePullItemSchema = z.object({
	id: z.string().optional(),
	entityKind: z.string(),
	entityId: z.string(),
	deletedAt: z.union([z.string(), z.date()]).optional(),
	seqId: z.number().nullable().optional(),
});

const syncPullResponseSchema = z.object({
	serverTime: z.string().optional(),
	serverTimeMs: z.number().optional(),
	nextCursor: z.string().nullable().optional(),
	nextSeqId: z.number().optional(),
	latestSeqId: z.number().optional(),
	latestSeq: z.number().optional(),
	requiresFullSnapshot: z.boolean().optional(),
	hasMore: z.boolean().optional(),
	limit: z.number().optional(),
	patients: z.array(z.unknown()).optional(),
	visits: z.array(z.unknown()).optional(),
	visitDiaries: z.array(z.unknown()).optional(),
	payments: z.array(z.unknown()).optional(),
	appointments: z.array(z.unknown()).optional(),
	toothStates: z.array(z.unknown()).optional(),
	vectors: z.array(z.unknown()).optional(),
	tombstones: z.array(syncTombstonePullItemSchema).optional(),
	invoices: z.array(z.unknown()).optional(),
	treatmentPlans: z.array(z.unknown()).optional(),
	treatmentItems: z.array(z.unknown()).optional(),
	clinicalTasks: z.array(z.unknown()).optional(),
	serviceCatalogItems: z.array(z.unknown()).optional(),
	chairs: z.array(z.unknown()).optional(),
	users: z.array(z.unknown()).optional(),
	familyGroups: z.array(z.unknown()).optional(),
	dmsGuaranteeLetters: z.array(z.unknown()).optional(),
});

function isSyncRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function buildSeqStorageKey(organizationId?: string): string {
	return `${LAST_SYNC_SEQ_KEY_PREFIX}${resolveActiveOfflineOrgScope(organizationId)}`;
}

function buildTimestampStorageKey(organizationId?: string): string {
	return `${LAST_SYNC_TIMESTAMP_KEY_PREFIX}${resolveActiveOfflineOrgScope(organizationId)}`;
}

export class SyncEngine {
	private static instance: SyncEngine | null = null;
	private isRunning = false;
	private options: SyncEngineOptions = {
		gatewayUrl: "/api/sync/gateway",
		batchSize: 25,
		maxRetries: 3,
		baseBackoffMs: 400,
		maxBackoffMs: 8000,
		jitter: true,
		autoSyncOnReconnect: true,
		autoSyncIntervalMs: 60000,
	};
	private listeners = new Set<SyncEngineEventListener>();
	private autoSyncTimer: ReturnType<typeof setInterval> | null = null;
	private boundAutoTrigger: (() => void) | null = null;
	private boundVisibilityHandler: (() => void) | null = null;
	private lastSyncTimestampIso: string | null = null;
	private lastSyncedSeqId: number | null = null;
	private lastSyncError: string | null = null;

	constructor(opts?: SyncEngineOptions) {
		if (opts) {
			this.options = { ...this.options, ...opts };
		}
		this.restoreCursors(this.options.organizationId);
		this.initAutoSync();
	}

	private restoreCursors(organizationId?: string): void {
		if (typeof localStorage === "undefined") return;
		try {
			const storedTs = localStorage.getItem(buildTimestampStorageKey(organizationId));
			if (storedTs) {
				this.lastSyncTimestampIso = storedTs;
			}
			const storedSeq = localStorage.getItem(buildSeqStorageKey(organizationId));
			if (storedSeq) {
				const parsed = Number.parseInt(storedSeq, 10);
				if (Number.isFinite(parsed) && parsed >= 0) {
					this.lastSyncedSeqId = parsed;
				}
			}
		} catch (err: unknown) {
			logger.warn("[SyncEngine] Failed to read stored sync cursors:", err);
		}
	}

	private persistSyncCursors(organizationId: string | undefined, seqId: number | null, serverTimeIso: string | null): void {
		if (seqId !== null && Number.isFinite(seqId) && seqId >= 0) {
			this.lastSyncedSeqId = Math.max(this.lastSyncedSeqId ?? 0, Math.trunc(seqId));
		}
		if (serverTimeIso) {
			this.lastSyncTimestampIso = serverTimeIso;
		}
		if (typeof localStorage === "undefined") return;
		try {
			if (serverTimeIso) {
				localStorage.setItem(buildTimestampStorageKey(organizationId), serverTimeIso);
			}
			if (this.lastSyncedSeqId !== null) {
				localStorage.setItem(buildSeqStorageKey(organizationId), String(this.lastSyncedSeqId));
			}
		} catch (storageErr: unknown) {
			logger.debug("[SyncEngine] localStorage sync cursor save skipped:", storageErr);
		}
	}

	public getLastSyncedSeqId(): number | null {
		return this.lastSyncedSeqId;
	}

	public resetCursors(organizationId?: string): void {
		this.lastSyncTimestampIso = null;
		this.lastSyncedSeqId = null;
		this.lastSyncError = null;
		if (typeof localStorage !== "undefined") {
			try {
				localStorage.removeItem(LAST_SYNC_TIMESTAMP_KEY);
				localStorage.removeItem(buildTimestampStorageKey(organizationId));
				localStorage.removeItem(buildSeqStorageKey(organizationId));
			} catch (err: unknown) {
				logger.debug("[SyncEngine] Failed to reset cursors in localStorage:", err);
			}
		}
	}

	public notifyServerSeq(seqId: number, organizationId?: string): void {
		if (!Number.isFinite(seqId) || seqId <= 0) return;
		const currentSeq = this.lastSyncedSeqId ?? 0;
		if (seqId <= currentSeq) return;
		if (this.isRunning) return;
		if (typeof navigator !== "undefined" && navigator.onLine === false) return;
		void this.syncBidirectional(
			organizationId !== undefined ? { organizationId } : undefined,
		).catch((err: unknown) => {
			logger.warn("[SyncEngine] WS seq catch-up sync failed:", err);
		});
	}

	public static getInstance(opts?: SyncEngineOptions): SyncEngine {
		if (!SyncEngine.instance) {
			SyncEngine.instance = new SyncEngine(opts);
		} else if (opts) {
			SyncEngine.instance.configure(opts);
		}
		return SyncEngine.instance;
	}

	public configure(opts: Partial<SyncEngineOptions>): void {
		this.options = { ...this.options, ...opts };
	}

	public getOptions(): SyncEngineOptions {
		return { ...this.options };
	}

	public getProgressState(): SyncProgressState {
		return {
			isSyncing: this.isRunning,
			totalPending: 0,
			processedCount: 0,
			appliedCount: 0,
			duplicateCount: 0,
			mergedCount: 0,
			failedCount: 0,
			lastSyncTimestampIso: this.lastSyncTimestampIso,
			lastSyncedSeqId: this.lastSyncedSeqId,
			lastSyncError: this.lastSyncError,
			activeTier: "cloud_postgresql",
		};
	}

	public subscribe(listener: SyncEngineEventListener): () => void {
		this.listeners.add(listener);
		return () => {
			this.listeners.delete(listener);
		};
	}

	private emit(
		type:
			| "sync_start"
			| "sync_progress"
			| "sync_complete"
			| "sync_error"
			| "conflict_detected"
			| "tier_changed",
		data: unknown,
	): void {
		for (const l of this.listeners) {
			try {
				l({ type, data });
			} catch (err) {
				logger.error("[SyncEngine] Listener error", err);
			}
		}
	}

	private initAutoSync(): void {
		if (typeof window === "undefined") return;

		this.boundAutoTrigger = () => {
			if (typeof navigator !== "undefined" && navigator.onLine === false) return;
			if (this.isRunning) return;
			void this.syncBidirectional().catch((err) => {
				logger.warn("[SyncEngine] Auto-sync trigger failed", err);
			});
		};

		window.addEventListener("online", this.boundAutoTrigger);
		window.addEventListener("focus", this.boundAutoTrigger);
		if (typeof document !== "undefined") {
			this.boundVisibilityHandler = () => {
				if (document.visibilityState === "visible") {
					this.boundAutoTrigger?.();
				}
			};
			document.addEventListener("visibilitychange", this.boundVisibilityHandler);
		}

		if (this.options.autoSyncIntervalMs && this.options.autoSyncIntervalMs > 0) {
			this.autoSyncTimer = setInterval(() => {
				if (typeof document !== "undefined" && document.hidden) return;
				this.boundAutoTrigger?.();
			}, this.options.autoSyncIntervalMs);
			if (this.autoSyncTimer && typeof this.autoSyncTimer === "object" && "unref" in this.autoSyncTimer && typeof this.autoSyncTimer.unref === "function") {
				this.autoSyncTimer.unref();
			}
		}
	}

	public destroy(): void {
		if (this.autoSyncTimer) {
			clearInterval(this.autoSyncTimer);
			this.autoSyncTimer = null;
		}
		if (typeof window !== "undefined" && this.boundAutoTrigger) {
			window.removeEventListener("online", this.boundAutoTrigger);
			window.removeEventListener("focus", this.boundAutoTrigger);
		}
		if (typeof document !== "undefined" && this.boundVisibilityHandler) {
			document.removeEventListener("visibilitychange", this.boundVisibilityHandler);
			this.boundVisibilityHandler = null;
		}
		this.boundAutoTrigger = null;
		this.listeners.clear();
	}

	/**
	 * Main Bidirectional Sync Execution:
	 * 1. Pushes pending mutations from outbox to server gateway
	 * 2. Processes server conflict resolution responses & records audit trail
	 * 3. Clears synced mutations from local IndexedDB
	 */
	public async syncBidirectional(
		customOptions?: Partial<SyncEngineOptions>,
	): Promise<BidirectionalSyncResult> {
		if (this.isRunning) {
			logger.warn("[SyncEngine] Sync is already active, skipping concurrent request");
			return {
				pushedBatch: {
					processedCount: 0,
					appliedCount: 0,
					duplicateCount: 0,
					mergedCount: 0,
					rejectedCount: 0,
					failedCount: 0,
					conflicts: [],
					errors: [],
				},
				pulledChanges: {
					receivedCount: 0,
					appliedLocallyCount: 0,
					conflicts: [],
				},
				syncedAtIso: new Date().toISOString(),
			};
		}

		const mergedOpts = { ...this.options, ...(customOptions || {}) };
		this.isRunning = true;
		this.lastSyncError = null;
		this.emit("sync_start", { options: mergedOpts });

		const result: BidirectionalSyncResult = {
			pushedBatch: {
				processedCount: 0,
				appliedCount: 0,
				duplicateCount: 0,
				mergedCount: 0,
				rejectedCount: 0,
				failedCount: 0,
				conflicts: [],
				errors: [],
			},
			pulledChanges: {
				receivedCount: 0,
				appliedLocallyCount: 0,
				conflicts: [],
			},
			syncedAtIso: new Date().toISOString(),
		};

		try {
			// 1. Drain pending outbox mutations
			const drainResult = await offlineSyncService.drainOutbox({
				gatewayUrl: mergedOpts.gatewayUrl,
				batchSize: mergedOpts.batchSize,
				maxRetries: mergedOpts.maxRetries,
				baseBackoffMs: mergedOpts.baseBackoffMs,
				maxBackoffMs: mergedOpts.maxBackoffMs,
				jitter: mergedOpts.jitter,
				organizationId: mergedOpts.organizationId,
				headers: mergedOpts.headers,
				fetchImpl: mergedOpts.fetchImpl,
			});

			result.pushedBatch = {
				processedCount: drainResult.processedCount,
				appliedCount: drainResult.appliedCount,
				duplicateCount: drainResult.duplicateCount,
				mergedCount: drainResult.mergedCount,
				rejectedCount: drainResult.rejectedCount,
				...(drainResult.quarantinedCount !== undefined
					? { quarantinedCount: drainResult.quarantinedCount }
					: {}),
				failedCount: drainResult.failedCount,
				conflicts: drainResult.conflicts,
				errors: drainResult.errors,
				...(drainResult.resolvedTempIds !== undefined
					? { resolvedTempIds: drainResult.resolvedTempIds }
					: {}),
			};
			if (drainResult.serverTime) {
				result.serverTime = drainResult.serverTime;
			}

			if (drainResult.authRequired) {
				const errMsg = "Сессия истекла — войдите повторно, чтобы продолжить синхронизацию";
				this.lastSyncError = errMsg;
				this.emit("sync_error", { error: errMsg, authRequired: true });
				return result;
			}

			// 2. Audit all detected conflicts
			if (drainResult.conflicts && drainResult.conflicts.length > 0) {
				for (const c of drainResult.conflicts) {
					recordConflictAudit({
						entityKind: "patient",
						entityId: "sync-batch",
						mutationId: generateUuidV7(),
						...(mergedOpts.organizationId !== undefined
							? { organizationId: mergedOpts.organizationId }
							: {}),
						conflicts: [c],
					});
				}
				this.emit("conflict_detected", { conflicts: drainResult.conflicts });
			}

			// 3. Real Delta Pull Execution: fetch server mutations since last seqId/timestamp + apply tombstones
			const fetcher = mergedOpts.fetchImpl || (typeof fetch !== "undefined" ? fetch : undefined);
			if (fetcher) {
				try {
					let totalReceived = 0;
					let totalHydrated = 0;
					let totalTombstonesApplied = 0;
					let nextCursor: string | null = null;
					let pageCount = 0;
					let isFullSnapshotMode = false;
					let latestPulledSeqId = this.lastSyncedSeqId ?? 0;
					let latestPulledServerTime: string | null = null;
					let pullFailed = false;
					let pullErrorMessage: string | null = null;
					const seenPatientIds = new Set<string>();
					const seenClinicalCacheKeys = new Set<string>();

					while (pageCount < (isFullSnapshotMode ? MAX_FULL_SNAPSHOT_PAGES : MAX_PULL_PAGES)) {
						pageCount++;
						const queryParams = new URLSearchParams();
						if (nextCursor) {
							queryParams.set("cursor", nextCursor);
						} else if (!isFullSnapshotMode && this.lastSyncedSeqId !== null && this.lastSyncedSeqId > 0) {
							queryParams.set("sinceSeq", String(this.lastSyncedSeqId));
						} else if (!isFullSnapshotMode && this.lastSyncTimestampIso) {
							queryParams.set("since", this.lastSyncTimestampIso);
						}
						const querySuffix = queryParams.toString();
						const pullUrl = querySuffix ? `/api/sync/pull?${querySuffix}` : "/api/sync/pull";

						const pullController = typeof AbortController !== "undefined" ? new AbortController() : null;
						const pullTimeout = pullController
							? setTimeout(() => pullController.abort(), PULL_FETCH_TIMEOUT_MS)
							: null;
						if (pullTimeout && typeof pullTimeout === "object" && "unref" in pullTimeout && typeof pullTimeout.unref === "function") {
							pullTimeout.unref();
						}
						let pullRes: Response;
						try {
							pullRes = await fetcher(pullUrl, {
								method: "GET",
								headers: getDenteAuthHeaders({
									"Content-Type": "application/json",
									...(mergedOpts.headers || {}),
								}),
								...(pullController ? { signal: pullController.signal } : {}),
							});
						} finally {
							if (pullTimeout) clearTimeout(pullTimeout);
						}

						if (!pullRes.ok) {
							pullFailed = true;
							pullErrorMessage = `Ошибка синхронизации (HTTP ${pullRes.status})`;
							logger.warn(`[SyncEngine] Delta pull returned HTTP ${pullRes.status}`);
							break;
						}

						const rawJson: unknown = await pullRes.json();
						const unwrapped = unwrapApiEnvelope(rawJson);
						const parsedPull = syncPullResponseSchema.safeParse(unwrapped);
						if (!parsedPull.success) {
							pullFailed = true;
							pullErrorMessage = "Некорректный формат ответа сервера синхронизации";
							logger.warn("[SyncEngine] Delta pull payload failed schema check", parsedPull.error);
							break;
						}

						const pullData = parsedPull.data;
						if (pullData.requiresFullSnapshot === true) {
							if (isFullSnapshotMode) {
								pullFailed = true;
								pullErrorMessage = "Сервер повторно запросил полный снимок данных";
								break;
							}
							logger.info("[SyncEngine] Server requested full snapshot; restarting pull from scratch");
							isFullSnapshotMode = true;
							nextCursor = null;
							pageCount = 0;
							totalReceived = 0;
							totalHydrated = 0;
							totalTombstonesApplied = 0;
							latestPulledSeqId = 0;
							latestPulledServerTime = null;
							seenPatientIds.clear();
							seenClinicalCacheKeys.clear();
							continue;
						}

						const patientsList = pullData.patients ?? [];
						const visitsList = pullData.visits ?? [];
						const diariesList = pullData.visitDiaries ?? [];
						const paymentsList = pullData.payments ?? [];
						const appointmentsList = pullData.appointments ?? [];
						const toothStatesList = pullData.toothStates ?? [];
						const invoicesList = pullData.invoices ?? [];
						const treatmentPlansList = pullData.treatmentPlans ?? [];
						const treatmentItemsList = pullData.treatmentItems ?? [];
						const clinicalTasksList = pullData.clinicalTasks ?? [];
						const tombstonesList = pullData.tombstones ?? [];

						const hydrateItems = async (
							entityKind: string,
							items: unknown[],
							onItem?: (rec: Record<string, unknown>, entityId: string) => Promise<void>,
						) => {
							for (let idx = 0; idx < items.length; idx++) {
								const rec = items[idx];
								if (!isSyncRecord(rec)) continue;
								const entityId = typeof rec.id === "string" ? rec.id : `${entityKind}-${idx}`;
								const orgId = typeof rec.organizationId === "string" ? rec.organizationId : undefined;
								if (onItem) {
									await onItem(rec, entityId);
									if (entityKind === "patient") seenPatientIds.add(entityId);
								} else {
									const cacheKey = `${entityKind}_${entityId}`;
									await savePatientClinicalCache(cacheKey, entityKind, entityId, rec, orgId);
									seenClinicalCacheKeys.add(cacheKey);
								}
								totalHydrated++;
							}
						};

						await Promise.all([
							hydrateItems("patient", patientsList, async (rec, patientId) => {
								const fullName =
									typeof rec.fullName === "string"
										? rec.fullName
										: [rec.lastName, rec.firstName, rec.middleName].filter(Boolean).join(" ").trim();
								await cachePatientCard({
									patientId,
									organizationId: typeof rec.organizationId === "string" ? rec.organizationId : undefined,
									personalInfo: {
										fullName,
										phone: typeof rec.phone === "string" ? rec.phone : "",
										birthDate: typeof rec.birthDate === "string" ? rec.birthDate : undefined,
									},
								});
							}),
							hydrateItems("visit", visitsList),
							hydrateItems("visit_diary", diariesList),
							hydrateItems("payment", paymentsList),
							hydrateItems("appointment", appointmentsList),
							hydrateItems("tooth_state", toothStatesList),
							hydrateItems("invoice", invoicesList),
							hydrateItems("treatment_plan", treatmentPlansList),
							hydrateItems("treatment_item", treatmentItemsList),
							hydrateItems("clinical_task", clinicalTasksList),
						]);

						// Apply tombstones so deleted server entities disappear from local offline cache
						for (const tomb of tombstonesList) {
							const kind = tomb.entityKind.trim().toLowerCase();
							const targetId = tomb.entityId.trim();
							if (!targetId) continue;

							if (kind === "patient" || kind === "patient_administrative_profile") {
								await deleteCachedPatientCard(targetId);
							}
							await deletePatientClinicalCache(`${kind}_${targetId}`);
							await removeCachedEntity(kind, targetId);
							if (kind === "odontogram_state") {
								await deletePatientClinicalCache(`tooth_state_${targetId}`);
								await removeCachedEntity("tooth_state", targetId);
							} else if (kind === "patient_invoice") {
								await deletePatientClinicalCache(`invoice_${targetId}`);
								await removeCachedEntity("invoice", targetId);
							}
							invalidateApiCache(targetId);
							totalTombstonesApplied++;
						}

						totalReceived +=
							patientsList.length +
							visitsList.length +
							diariesList.length +
							paymentsList.length +
							appointmentsList.length +
							toothStatesList.length +
							invoicesList.length +
							treatmentPlansList.length +
							treatmentItemsList.length +
							clinicalTasksList.length;

						const pageSeqCandidate =
							pullData.latestSeqId ?? pullData.latestSeq ?? pullData.nextSeqId;
						if (typeof pageSeqCandidate === "number" && Number.isFinite(pageSeqCandidate)) {
							latestPulledSeqId = Math.max(latestPulledSeqId, Math.trunc(pageSeqCandidate));
						}
						if (pullData.serverTime) {
							latestPulledServerTime = pullData.serverTime;
						}

						if (pullData.hasMore && pullData.nextCursor) {
							nextCursor = pullData.nextCursor;
							if (pageCount >= (isFullSnapshotMode ? MAX_FULL_SNAPSHOT_PAGES : MAX_PULL_PAGES) && isFullSnapshotMode) {
								pullFailed = true;
								pullErrorMessage = "Превышен лимит страниц полного снимка синхронизации";
								break;
							}
						} else {
							break;
						}
					}

					if (isFullSnapshotMode && !pullFailed) {
						await clearStaleClinicalCacheEntries({
							keepPatientIds: seenPatientIds,
							keepClinicalCacheKeys: seenClinicalCacheKeys,
							organizationId: mergedOpts.organizationId,
						});
						this.lastSyncedSeqId = null;
					}

					if (totalReceived > 0 || totalTombstonesApplied > 0 || (isFullSnapshotMode && !pullFailed)) {
						try {
							await denteQueryClient.invalidateQueries();
						} catch (invErr) {
							logger.warn("[SyncEngine] QueryClient invalidation warning:", invErr);
						}
					}

					result.pulledChanges = {
						receivedCount: totalReceived,
						appliedLocallyCount: totalHydrated,
						tombstonesAppliedCount: totalTombstonesApplied,
						...(latestPulledSeqId > 0 ? { latestSeqId: latestPulledSeqId } : {}),
						...(isFullSnapshotMode ? { requiresFullSnapshot: true } : {}),
						conflicts: [],
					};

					if (pullFailed) {
						const errMsg = pullErrorMessage ?? "Ошибка получения обновлений синхронизации";
						this.lastSyncError = errMsg;
						this.emit("sync_error", { error: errMsg });
						return result;
					}

					if (latestPulledServerTime) {
						result.serverTime = latestPulledServerTime;
					}
					this.persistSyncCursors(
						mergedOpts.organizationId,
						latestPulledSeqId > 0 ? latestPulledSeqId : null,
						latestPulledServerTime,
					);
				} catch (pullErr) {
					const errMsg = pullErr instanceof Error ? pullErr.message : String(pullErr);
					this.lastSyncError = errMsg;
					logger.warn("[SyncEngine] Delta pull non-fatal error:", pullErr);
					this.emit("sync_error", { error: errMsg });
					return result;
				}
			}

			this.lastSyncTimestampIso = result.serverTime || result.syncedAtIso;
			this.emit("sync_complete", result);
			return result;
		} catch (err) {
			const errorMsg = err instanceof Error ? err.message : String(err);
			this.lastSyncError = errorMsg;
			logger.error("[SyncEngine] Synchronization failed", err);
			this.emit("sync_error", { error: errorMsg });
			return result;
		} finally {
			this.isRunning = false;
		}
	}
}

export const syncEngine = SyncEngine.getInstance();
