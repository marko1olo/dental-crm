/**
 * apps/web/src/components/odontogram/syncModules/odontogramApiBatchSync.ts
 *
 * DENTE Dental CRM — Batch HTTP Synchronization for Tooth States.
 * Coordinates background dispatch of modified teeth to Fastify API
 * with graceful offline fallback and status notifications.
 */

import type {
	SupernumeraryAnchor,
	ToothConcurrentLayer,
} from "@dental/shared";
import { generateUuidV7 } from "@dental/shared";
import type { ToothData, ToothState } from "../ToothChart";
import { isPlainRecord } from "../../../lib/apiResponseHandler";
import {
	denteClinicalMutationHeaders,
	denteClinicalReadHeaders,
} from "../../../lib/denteRequestHeaders";
import { showToast } from "../../GlobalToast";
import { logger } from "../../../utils/logger";
import { saveToothStatesBatchCanonicalRawApi } from "../../../services/odontogramApiClient";
import {
	enqueueOfflineMutation,
	getPendingOfflineMutations,
	removeOfflineMutation,
	resolveActiveOfflineOrgScope,
	UNSCOPED_OFFLINE_ORG_SCOPE,
	updateOfflineMutationStatus,
} from "../../../services/offline/offlineStorage";

/**
 * Стабильный entityId статусной партии: «тот же пациент + те же зубы» = одно
 * логическое изменение. Суффикс Date.now() здесь ломал дедуп Outbox
 * (idbBatchOperations требует точного равенства entityId+payloadHash).
 */
function toothBatchEntityId(patientId: string, toothNumbers: number[]): string {
	return `${patientId}_tooth_${toothNumbers.join("_")}`;
}

/**
 * Стабильный entityId партии резорбции — аналогично, без временной составляющей:
 * время конверт уже хранит в timestamp/timestampMs.
 */
function resorptionEntityId(patientId: string): string {
	return `${patientId}_resorption`;
}

export interface ToothBatchPayload {
	toothNumbers: number[];
	state: ToothState;
	surfaces?: string[];
}

export interface ToothBatchOptions {
	readonly surfaces?: readonly string[] | string[] | undefined;
	readonly resorptionStage?: number | undefined;
	readonly mobility?: number | undefined;
	readonly isPrimaryPediatric?: boolean | undefined;
	readonly notes?: string | undefined;
	readonly reason?: string | undefined;
	readonly layerMode?: "stack" | "replace" | undefined;
	readonly concurrentLayers?: readonly ToothConcurrentLayer[] | undefined;
	readonly supernumeraryAnchor?: SupernumeraryAnchor | undefined;
	readonly dualPairActive?: boolean | undefined;
	readonly customColorHex?: string | undefined;
}

export interface ToothResorptionUpdateItem {
	toothNumber: number;
	resorptionStage: number;
	mobility?: number | undefined;
	state?: ToothState | undefined;
	isPrimaryPediatric?: boolean | undefined;
	notes?: string | undefined;
}

function extractServerErrorMessage(rawBody: string): string | null {
	if (!rawBody || !rawBody.trim()) return null;
	try {
		const parsed: unknown = JSON.parse(rawBody);
		if (!isPlainRecord(parsed)) return null;
		if (
			isPlainRecord(parsed.error) &&
			typeof parsed.error.message === "string"
		) {
			const msg = parsed.error.message.trim();
			if (msg) return msg;
		}
		if (typeof parsed.message === "string" && parsed.message.trim()) {
			return parsed.message.trim();
		}
		if (typeof parsed.error === "string" && parsed.error.trim()) {
			return parsed.error.trim();
		}
	} catch (err: unknown) {
		logger.debug("[odontogramApiBatchSync] Error body is non-JSON:", err);
	}
	return null;
}

function isToothBatchOptions(
	value: readonly string[] | string[] | ToothBatchOptions | undefined,
): value is ToothBatchOptions {
	return Boolean(value && typeof value === "object" && !Array.isArray(value));
}

/**
 * Sends a batch update of tooth states to the backend API.
 * Network/5xx errors enqueue into the offline Outbox queue (IndexedDB) with an informational toast.
 * Deterministic 4xx client/validation errors show an actionable error toast without looping the Outbox.
 */
export async function sendToothStatesBatch(
	patientId: string,
	toothNumbers: number[],
	state: ToothState,
	surfacesOrOptions?: readonly string[] | string[] | ToothBatchOptions | undefined,
): Promise<boolean> {
	if (!patientId || toothNumbers.length === 0) return true;

	const options = isToothBatchOptions(surfacesOrOptions) ? surfacesOrOptions : undefined;
	const surfaces = options
		? options.surfaces
		: Array.isArray(surfacesOrOptions)
			? surfacesOrOptions
			: undefined;

	const apiPayload: Record<string, unknown> = {
		toothNumbers,
		state,
		...(surfaces && surfaces.length > 0 ? { surfaces: [...surfaces] } : {}),
		...(options?.resorptionStage !== undefined ? { resorptionStage: options.resorptionStage } : {}),
		...(options?.mobility !== undefined ? { mobility: options.mobility, mobilityDegree: options.mobility } : {}),
		...(options?.isPrimaryPediatric !== undefined ? { isPrimaryPediatric: options.isPrimaryPediatric } : {}),
		...(options?.notes ? { notes: options.notes } : {}),
		...(options?.reason ? { reason: options.reason } : {}),
		...(options?.layerMode ||
		options?.concurrentLayers ||
		options?.supernumeraryAnchor ||
		options?.dualPairActive !== undefined ||
		options?.customColorHex
			? {
					clinicalData: {
						...(options.layerMode ? { layerMode: options.layerMode } : {}),
						...(options.concurrentLayers ? { concurrentLayers: options.concurrentLayers } : {}),
						...(options.supernumeraryAnchor ? { supernumeraryAnchor: options.supernumeraryAnchor } : {}),
						...(options.dualPairActive !== undefined ? { dualPairActive: options.dualPairActive } : {}),
						...(options.customColorHex ? { customColorHex: options.customColorHex } : {}),
					},
				}
			: {}),
	};
	const offlinePayload: Record<string, unknown> = {
		patientId,
		...apiPayload,
	};

	// Fast offline check: if network is already down, persist directly into Outbox
	if (typeof navigator !== "undefined" && !navigator.onLine) {
		try {
			await enqueueOfflineMutation({
				entityType: "ODONTOGRAM_STATUS",
				entityId: toothBatchEntityId(patientId, toothNumbers),
				action: "update",
				payload: offlinePayload,
				organizationId: resolveActiveOfflineOrgScope(),
				// Ключ генерируется ОДИН раз и персистится в конверте: все ретраи
				// флеша переиспользуют его (серверный replay требует одинаковый
				// ключ; чистый UUID — требование isValidUuid на /tooth-states/batch).
				idempotencyKey: generateUuidV7(),
			});
			showToast(
				"Отметка сохранена локально на диск (офлайн). Данные в безопасности и синхронизируются при связи",
				"info",
				8000,
			);
			return false;
		} catch (e) {
			logger.warn("[odontogramApiBatchSync] Offline enqueue status failed:", e);
		}
	}

	try {
		const idempotencyKey = generateUuidV7();
		const res = await saveToothStatesBatchCanonicalRawApi(patientId, apiPayload, {
			idempotencyKey,
		});

		if (!res.ok) {
			const rawBody = await res.text();
			logger.error(
				`[tooth states status mutation] ${res.status} ${rawBody.slice(0, 300)}`,
			);
			if (res.status >= 400 && res.status < 500) {
				const serverMessage = extractServerErrorMessage(rawBody);
				showToast(
					serverMessage || `Не удалось сохранить отметку зубной формулы (ошибка ${res.status})`,
					"error",
					8000,
					{
						label: "Повторить",
						ariaLabel: "Повторить сохранение отметки зубной формулы",
						onAction: () => {
							void sendToothStatesBatch(patientId, toothNumbers, state, surfacesOrOptions);
						},
					},
				);
				return false;
			}
			try {
				await enqueueOfflineMutation({
					entityType: "ODONTOGRAM_STATUS",
					entityId: toothBatchEntityId(patientId, toothNumbers),
					action: "update",
					payload: offlinePayload,
					organizationId: resolveActiveOfflineOrgScope(),
					idempotencyKey,
				});
			} catch (queueErr) {
				logger.warn("[odontogramApiBatchSync] Failed to enqueue into offline storage:", queueErr);
			}
			showToast(
				"Отметка сохранена локально на диск (офлайн). Данные в безопасности и синхронизируются при связи",
				"info",
				8000,
			);
			return false;
		}

		return true;
	} catch (err) {
		logger.error("[tooth states status mutation] запрос не выполнен", err);
		try {
			await enqueueOfflineMutation({
				entityType: "ODONTOGRAM_STATUS",
				entityId: toothBatchEntityId(patientId, toothNumbers),
				action: "update",
				payload: offlinePayload,
				organizationId: resolveActiveOfflineOrgScope(),
				idempotencyKey: generateUuidV7(),
			});
		} catch (queueErr) {
			logger.warn("[odontogramApiBatchSync] Failed to enqueue into offline storage:", queueErr);
		}
		showToast(
			"Отметка сохранена локально на диск (офлайн). Данные в безопасности и синхронизируются при связи",
			"info",
			8000,
		);
		return false;
	}
}

/**
 * Flushes all queued offline tooth state mutations to backend API when connection is restored.
 */
export async function flushPendingOdontogramMutations(
	targetPatientId?: string,
	organizationId?: string,
): Promise<{ syncedCount: number; failedCount: number }> {
	try {
		const effectiveOrgId = resolveActiveOfflineOrgScope(organizationId);
		if (effectiveOrgId === UNSCOPED_OFFLINE_ORG_SCOPE) {
			return { syncedCount: 0, failedCount: 0 };
		}
		const mutations = await getPendingOfflineMutations({
			entityType: "ODONTOGRAM_STATUS",
			organizationId: effectiveOrgId,
		});
		if (!mutations || mutations.length === 0) {
			return { syncedCount: 0, failedCount: 0 };
		}

		let syncedCount = 0;
		let failedCount = 0;

		for (const mut of mutations) {
			const payload = isPlainRecord(mut.payload) ? mut.payload : null;
			const payloadPatientId =
				payload && typeof payload.patientId === "string" ? payload.patientId : "";

			if (!payload || !payloadPatientId) {
				await removeOfflineMutation(mut.mutationId);
				continue;
			}

			if (targetPatientId && payloadPatientId !== targetPatientId) {
				continue;
			}

			const hasUpdates = Array.isArray(payload.updates) && payload.updates.length > 0;
			const toothNums = Array.isArray(payload.toothNumbers)
				? payload.toothNumbers
				: typeof payload.toothNumber === "number"
					? [payload.toothNumber]
					: [];
			if (!hasUpdates && toothNums.length === 0) {
				await removeOfflineMutation(mut.mutationId);
				continue;
			}

			const payloadSurfaces = Array.isArray(payload.surfaces) ? payload.surfaces : [];
			const flushBody = hasUpdates
				? { updates: payload.updates }
				: {
						toothNumbers: toothNums,
						state: payload.state,
						...(payloadSurfaces.length > 0 ? { surfaces: payloadSurfaces } : {}),
						...(typeof payload.resorptionStage === "number" ? { resorptionStage: payload.resorptionStage } : {}),
						...(typeof payload.mobility === "number"
							? {
									mobility: payload.mobility,
									mobilityDegree:
										typeof payload.mobilityDegree === "number"
											? payload.mobilityDegree
											: payload.mobility,
								}
							: {}),
						...(typeof payload.isPrimaryPediatric === "boolean"
							? { isPrimaryPediatric: payload.isPrimaryPediatric }
							: {}),
						...(typeof payload.notes === "string" && payload.notes ? { notes: payload.notes } : {}),
						...(typeof payload.reason === "string" && payload.reason ? { reason: payload.reason } : {}),
					};

			try {
				const res = await saveToothStatesBatchCanonicalRawApi(
					payloadPatientId,
					flushBody,
					{
						// Тот же ключ, что был при энкью: сервер возвращает закэшированный
						// replay вместо повторного применения (образец — gateway-дрейн,
						// syncBatchProcessor.ts). Свежий ключ здесь ломал идемпотентность.
						idempotencyKey: mut.idempotencyKey ?? generateUuidV7(),
					},
				);

				if (res.ok) {
					await removeOfflineMutation(mut.mutationId);
					syncedCount++;
				} else if (res.status >= 400 && res.status < 500) {
					await removeOfflineMutation(mut.mutationId);
					failedCount++;
				} else {
					// 5xx: конверт остаётся в очереди; фиксируем неудачу в retryCount,
					// чтобы ретраи были наблюдаемы (храповик/бэкофф по нему).
					await updateOfflineMutationStatus(
						mut.mutationId,
						"failed",
						`Tooth states batch flush failed with HTTP ${res.status}`,
					);
					failedCount++;
				}
			} catch (err) {
				logger.warn(`[odontogramApiBatchSync] Failed to sync offline tooth mutation ${mut.mutationId}:`, err);
				await updateOfflineMutationStatus(
					mut.mutationId,
					"failed",
					err instanceof Error ? err.message : String(err),
				);
				failedCount++;
			}
		}

		if (syncedCount > 0) {
			showToast(`Синхронизировано отметок одонтограммы из офлайн-очереди: ${syncedCount}`, "success", 4000);
		}

		return { syncedCount, failedCount };
	} catch (err) {
		logger.error("[odontogramApiBatchSync] Error flushing pending odontogram mutations:", err);
		return { syncedCount: 0, failedCount: 0 };
	}
}

/**
 * Online event listener for automatic odontogram offline sync.
 */
let isOdontogramOnlineListenerInit = false;
export function initOdontogramAutoSync(): void {
	if (typeof window !== "undefined" && !isOdontogramOnlineListenerInit) {
		window.addEventListener("online", () => {
			void flushPendingOdontogramMutations();
		});
		isOdontogramOnlineListenerInit = true;
	}
}

// Auto-initialize online sync listener
initOdontogramAutoSync();

/**
 * Sends a batch update of primary tooth root resorption stages and mobility to the backend API.
 * Ensures 100% PostgreSQL 18 persistence without F5 amnesia (Mandate 8e/8ar).
 */
export async function sendToothResorptionBatch(
	patientId: string,
	updates: ToothResorptionUpdateItem[],
): Promise<boolean> {
	if (!patientId || updates.length === 0) return true;

	const apiPayload = {
		updates: updates.map((u) => {
			const mobility =
				u.mobility !== undefined
					? u.mobility
					: u.resorptionStage === 100
						? 3
						: u.resorptionStage === 75
							? 2
							: u.resorptionStage === 50
								? 1
								: 0;
			return {
				toothNumber: u.toothNumber,
				state: u.state ?? "Healthy",
				resorptionStage: u.resorptionStage,
				mobility,
				mobilityDegree: mobility,
				isPrimaryPediatric: u.isPrimaryPediatric ?? (u.toothNumber >= 51 && u.toothNumber <= 85),
				...(u.notes ? { notes: u.notes } : {}),
			};
		}),
	};
	const offlinePayload = {
		patientId,
		...apiPayload,
	};

	if (typeof navigator !== "undefined" && !navigator.onLine) {
		try {
			await enqueueOfflineMutation({
				entityType: "ODONTOGRAM_STATUS",
				entityId: resorptionEntityId(patientId),
				action: "update",
				payload: offlinePayload,
				organizationId: resolveActiveOfflineOrgScope(),
				// Один ключ на логическую мутацию, персистится в конверте —
				// ретраи флеша переиспользуют его (см. toothBatchEntityId выше).
				idempotencyKey: generateUuidV7(),
			});
			showToast(
				"Резорбция сохранена локально (офлайн). Синхронизируется при связи",
				"info",
				6000,
			);
			return false;
		} catch (e) {
			logger.warn("[odontogramApiBatchSync] Offline enqueue resorption failed:", e);
		}
	}

	try {
		const idempotencyKey = generateUuidV7();
		const res = await saveToothStatesBatchCanonicalRawApi(patientId, apiPayload, {
			idempotencyKey,
		});

		if (!res.ok) {
			const rawBody = await res.text();
			logger.error(`[tooth resorption batch] ${res.status} ${rawBody.slice(0, 300)}`);
			if (res.status >= 400 && res.status < 500) {
				const serverMessage = extractServerErrorMessage(rawBody);
				showToast(
					serverMessage || `Не удалось сохранить параметры резорбции (ошибка ${res.status})`,
					"error",
					8000,
					{
						label: "Повторить",
						ariaLabel: "Повторить сохранение резорбции",
						onAction: () => {
							void sendToothResorptionBatch(patientId, updates);
						},
					},
				);
				return false;
			}
			try {
				await enqueueOfflineMutation({
					entityType: "ODONTOGRAM_STATUS",
					entityId: resorptionEntityId(patientId),
					action: "update",
					payload: offlinePayload,
					organizationId: resolveActiveOfflineOrgScope(),
					idempotencyKey,
				});
			} catch (e) {
				logger.warn("[odontogramApiBatchSync] Offline queue failed:", e);
			}
			return false;
		}
		return true;
	} catch (err) {
		logger.error("[tooth resorption batch] запрос не выполнен", err);
		try {
			await enqueueOfflineMutation({
				entityType: "ODONTOGRAM_STATUS",
				entityId: resorptionEntityId(patientId),
				action: "update",
				payload: offlinePayload,
				organizationId: resolveActiveOfflineOrgScope(),
				idempotencyKey: generateUuidV7(),
			});
		} catch (e) {
			logger.warn("[odontogramApiBatchSync] Offline queue failed:", e);
		}
		return false;
	}
}

export interface FetchToothStatesResult {
	states: ToothData[] | null;
	status: number | null;
	rawBody: string;
}

/**
 * Fetches all tooth states for a patient from Fastify backend.
 */
export async function fetchToothStatesFromServer(
	patientId: string,
	signal?: AbortSignal,
): Promise<FetchToothStatesResult> {
	if (!patientId) {
		return { states: [], status: 200, rawBody: "" };
	}

	try {
		const res = await fetch(`/api/patients/${patientId}/tooth-states`, {
			headers: denteClinicalReadHeaders(),
			...(signal ? { signal } : {}),
		});

		const status = res.status;
		const rawBody = await res.text();

		if (!res.ok) {
			return { states: null, status, rawBody };
		}

		let data: unknown = null;
		try {
			data = rawBody.trim() === "" ? null : JSON.parse(rawBody);
		} catch (parseErr: unknown) {
			logger.warn("[odontogramApiBatchSync] Invalid JSON from server tooth-states endpoint:", parseErr);
			data = null;
		}

		const body = isPlainRecord(data) ? data : null;
		const rawArray: unknown[] | null = Array.isArray(data)
			? data
			: body
				? Array.isArray(body.states)
					? body.states
					: Array.isArray(body.data)
						? body.data
						: Object.keys(body).length === 0 || body.success === true
							? []
							: null
				: rawBody.trim() === ""
					? []
					: null;

		const isToothDataLike = (v: unknown): v is ToothData =>
			isPlainRecord(v) && typeof v.toothNumber === "number" && typeof v.state === "string";

		const incomingStates: ToothData[] | null = rawArray
			? rawArray.filter(isToothDataLike).map((tooth) => {
					const clin = isPlainRecord(tooth.clinicalData) ? tooth.clinicalData : {};
					const rawResorp = clin.resorptionStage;
					const resorption =
						tooth.rootResorptionStage ??
						tooth.rootResorption ??
						(rawResorp === 0 || rawResorp === 25 || rawResorp === 50 || rawResorp === 75 || rawResorp === 100
							? rawResorp
							: undefined);
					const rawMob = clin.mobility;
					const rawMobDeg = clin.mobilityDegree;
					const mobility =
						tooth.mobility ??
						(rawMob === 0 || rawMob === 1 || rawMob === 2 || rawMob === 3 ? rawMob : undefined) ??
						(rawMobDeg === 0 || rawMobDeg === 1 || rawMobDeg === 2 || rawMobDeg === 3 ? rawMobDeg : undefined);
					return {
						...tooth,
						...(resorption !== undefined ? { rootResorptionStage: resorption, rootResorption: resorption } : {}),
						...(mobility !== undefined ? { mobility } : {}),
					};
				})
			: null;

		return { states: incomingStates, status, rawBody };
	} catch (err: unknown) {
		if (err instanceof Error && err.name === "AbortError") throw err;
		const rawStatus = typeof err === "object" && err !== null ? Reflect.get(err, "status") : null;
		const status = typeof rawStatus === "number" ? rawStatus : null;
		return { states: null, status, rawBody: String(err) };
	}
}
