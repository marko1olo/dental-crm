/**
 * Batch518 — Audit35-RO §1.2 Regression & Boundary Suite (6G)
 *
 * Covers:
 * 1. DLQ visibility: quarantined mutations appear in OfflineSyncGuardModal ("Карантин"),
 *    0 quarantined mutations render calm UI with 0px alarm noise, OfflineMutationQueueViewer
 *    displays "В карантине" badge + human Russian error (no DLQ/HTTP 422/UUID leaks), and
 *    resetOfflineMutationForRetry clears retryCount while keeping idempotencyKey unless rotated.
 * 2. syncBatchProcessor:
 *    - 409 ClinicNameRequired / version conflict is quarantined (NOT silently marked "synced").
 *    - 409 explicit idempotent replay or already-issued /issue endpoint is counted as duplicate/synced.
 *    - Caller-supplied Idempotency-Key (any casing) never overrides batchIdempotencyKey.
 *    - AbortSignal aborts poison-pill 1-by-1 isolation and preserves remaining items as pending.
 * 3. idbMaintenance & cacheQuotaGuard: unavailable or missing quota returns honest isUnknown=true,
 *    freeFormatted="Недоступно" (no fake 50 GB / 50 MB).
 * 4. ConflictResolutionSheet:
 *    - formatConflictDateTime respects clinicTimezone (Asia/Vladivostok vs Europe/Moscow).
 *    - accept_server never resurrects fields deleted on server from localVersion.
 *    - merge_both for generic records uses server base, merges free-text notes & arrays, honors explicit
 *      field choices, and never silently overwrites conflicting scalar server fields.
 * 5. Mobile bridges:
 *    - pushNotificationsBridge on native Android without PushNotifications plugin returns success:false.
 *    - cameraScannerBridge stops on explicit user cancellation without falling back to browser camera.
 *    - biometricsBridge hashes PINs with salt (s256$...) and rejects wrong PIN / wrong length safely.
 *    - secureTokenStorageCore returns source:"legacy-plaintext-unmigrated" when secureStore is absent.
 *    - offlineStorageBridge rejects traversal / null-byte draft keys on write/read/remove.
 */

import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
	enqueueOfflineMutation,
	getOfflineMutationById,
	getOfflineQueueMetrics,
	getStorageEstimate,
	listQuarantinedOfflineMutations,
	quarantineOfflineMutations,
	resetOfflineDbConnection,
	resetOfflineMutationForRetry,
} from "../services/offline";
import { inMemoryMutationsMap } from "../services/offline/storage/idbMemory";
import {
	classifyDirectDocument409,
	processBatchWithRetry,
} from "../services/offline/sync/syncBatchProcessor";
import type { OfflineMutation } from "../services/offline/types";
import { getStorageEstimate as getClinicalCacheStorageEstimate } from "../services/storage/clinicalCache/cacheQuotaGuard";
import {
	extractHumanReadableMutationSummary,
	formatMutationReasonRu,
	formatStatusBadge,
	OfflineMutationQueueViewer,
} from "../components/sync/OfflineMutationQueueViewer";
import { OfflineSyncGuardModal } from "../components/sync/OfflineSyncGuardModal";
import {
	ConflictResolutionSheet,
	formatConflictDateTime,
	mergeGenericConflictRecords,
	resolveConflictEntity,
} from "../components/sync/ConflictResolutionSheet";
import { initMobilePushNotifications } from "../native/mobile/pushNotificationsBridge";
import { captureMobileCameraPhoto } from "../native/mobile/cameraScannerBridge";
import { hashStaffPin, verifyStaffPinCode } from "../native/mobile/biometricsBridge";
import { readSecureToken, type SecureTokenStore } from "../native/mobile/secureTokenStorageCore";
import {
	loadMobileOfflineDraft,
	saveMobileOfflineDraft,
} from "../native/mobile/offlineStorageBridge";
import { clearInMemoryStorageCache, flushPendingStorageWrites } from "../lib/safeLocalStorage";

function swapGlobalProp(key: PropertyKey, value: unknown): () => void {
	const prev = Object.getOwnPropertyDescriptor(globalThis, key);
	Object.defineProperty(globalThis, key, {
		value,
		configurable: true,
		writable: true,
	});
	return () => {
		if (prev) Object.defineProperty(globalThis, key, prev);
		else Reflect.deleteProperty(globalThis, key);
	};
}

function makeMemoryTokenStore(initial: Record<string, string> = {}): SecureTokenStore & {
	data: Map<string, string>;
} {
	const data = new Map<string, string>(Object.entries(initial));
	return {
		data,
		get: async (key) => data.get(key) ?? null,
		set: async (key, value) => {
			data.set(key, value);
		},
		remove: async (key) => {
			data.delete(key);
		},
	};
}

describe("Batch518 — Outbox DLQ, 409 safety, honest quota, ConflictResolutionSheet & Mobile bridges (6G)", () => {
	let restoreIdb: (() => void) | null = null;
	let restoreLs: (() => void) | null = null;
	let restoreWin: (() => void) | null = null;
	let restoreNav: (() => void) | null = null;

	beforeEach(() => {
		resetOfflineDbConnection();
		inMemoryMutationsMap.clear();
		restoreIdb = swapGlobalProp("indexedDB", undefined);
		const map = new Map<string, string>();
		const mockLs: Storage = {
			get length() {
				return map.size;
			},
			key: (i: number) => Array.from(map.keys())[i] ?? null,
			getItem: (k: string) => map.get(k) ?? null,
			setItem: (k: string, v: string) => {
				map.set(k, String(v));
			},
			removeItem: (k: string) => {
				map.delete(k);
			},
			clear: () => {
				map.clear();
			},
		};
		restoreLs = swapGlobalProp("localStorage", mockLs);
		restoreWin = swapGlobalProp("window", {
			localStorage: mockLs,
			addEventListener: () => {},
			removeEventListener: () => {},
		});
		clearInMemoryStorageCache();
	});

	afterEach(() => {
		flushPendingStorageWrites();
		clearInMemoryStorageCache();
		inMemoryMutationsMap.clear();
		resetOfflineDbConnection();
		restoreNav?.();
		restoreNav = null;
		restoreWin?.();
		restoreWin = null;
		restoreLs?.();
		restoreLs = null;
		restoreIdb?.();
		restoreIdb = null;
	});

	it("1. DLQ visibility: quarantined badge, calm 0-state, human Russian error, and safe resetOfflineMutationForRetry", async () => {
		const orgId = "01940000-0000-7000-8000-000000000518";
		const mut = await enqueueOfflineMutation({
			mutationId: "01940000-0000-7000-8000-000000000101",
			idempotencyKey: "01940000-0000-7000-8000-000000000901",
			entityType: "DOCUMENT_DRAFT",
			entityId: "01940000-0000-7000-8000-000000000201",
			action: "create",
			endpoint: "/api/documents/statutory/pdn-consent/01940000-0000-7000-8000-000000000201",
			payload: {
				summaryForDoctor: {
					title: "Согласие на обработку данных",
					patientName: "Орлов Виктор Сергеевич",
				},
			},
			organizationId: orgId,
		});

		await quarantineOfflineMutations([
			{
				mutationId: mut.mutationId,
				reason: "HTTP 422: DLQ failed for 01940000-0000-7000-8000-000000000201",
			},
		]);

		const quarantined = await listQuarantinedOfflineMutations({ organizationId: orgId });
		assert.equal(quarantined.length, 1);
		const qItem = quarantined[0];
		assert.ok(qItem);

		const badge = formatStatusBadge(qItem);
		assert.equal(badge.label, "Не удалось отправить автоматически");
		assert.equal(badge.tone, "danger");

		const metrics = await getOfflineQueueMetrics();
		assert.equal(metrics.quarantinedCount, 1);

		const reasonText = formatMutationReasonRu(qItem.lastError);
		assert.equal(reasonText.includes("422"), false);
		assert.equal(reasonText.includes("DLQ"), false);
		assert.equal(reasonText.includes("01940000-0000-7000-8000-000000000201"), false);

		const summary = extractHumanReadableMutationSummary(
			{
				...qItem,
				timestamp: "2026-12-31T22:30:00.000Z",
				timestampMs: Date.parse("2026-12-31T22:30:00.000Z"),
			},
			"Asia/Vladivostok",
		);
		assert.ok(summary.formattedTime.includes("01.01 08:30"), `Expected Vladivostok time, got ${summary.formattedTime}`);

		const queueHtml = renderToStaticMarkup(
			createElement(OfflineMutationQueueViewer, {
				items: [qItem],
				clinicTimezone: "Asia/Vladivostok",
				onRetryMutation: async () => {},
				onDownloadMutationCopy: () => {},
				onDeleteMutation: async () => {},
			}),
		);
		assert.ok(queueHtml.includes("Не удалось отправить автоматически"));
		assert.ok(queueHtml.includes("Повторить отправку"));
		assert.ok(queueHtml.includes("Скачать копию"));
		assert.ok(queueHtml.includes("Орлов Виктор Сергеевич"));
		assert.equal(queueHtml.includes("DLQ"), false);
		assert.equal(queueHtml.includes("HTTP 422"), false);
		assert.equal(queueHtml.includes("mutationId"), false);
		assert.equal(queueHtml.includes("01940000-0000-7000-8000-000000000201"), false);

		// 0 quarantined -> calm UI without quarantine alarm banner
		const calmModalHtml = renderToStaticMarkup(
			createElement(OfflineSyncGuardModal, {
				isOpen: true,
				onClose: () => {},
				quarantinedItems: [],
				clinicTimezone: "Asia/Vladivostok",
			}),
		);
		assert.ok(calmModalHtml.includes("Карантин"));
		assert.equal(calmModalHtml.includes("Отложено записей для проверки"), false);

		// >=1 quarantined -> calm warning banner pointing to Quarantine tab
		const activeModalHtml = renderToStaticMarkup(
			createElement(OfflineSyncGuardModal, {
				isOpen: true,
				onClose: () => {},
				quarantinedItems: [qItem],
				clinicTimezone: "Asia/Vladivostok",
			}),
		);
		assert.ok(activeModalHtml.includes("Отложено записей для проверки: 1"));
		assert.ok(activeModalHtml.includes("Открыть карантин"));

		// Retry preserves payload + idempotencyKey when unchanged, rotates only when explicitly requested
		const resetSameKey = await resetOfflineMutationForRetry(mut.mutationId);
		assert.ok(resetSameKey);
		assert.equal(resetSameKey.status, "pending");
		assert.equal(resetSameKey.retryCount, 0);
		assert.equal(resetSameKey.lastError, undefined);
		assert.equal(resetSameKey.idempotencyKey, "01940000-0000-7000-8000-000000000901");

		const resetRotated = await resetOfflineMutationForRetry(mut.mutationId, {
			rotateIdempotencyKey: true,
		});
		assert.ok(resetRotated);
		assert.notEqual(resetRotated.idempotencyKey, "01940000-0000-7000-8000-000000000901");
		assert.equal(
			(await getOfflineMutationById(mut.mutationId))?.idempotencyKey,
			resetRotated.idempotencyKey,
		);
	});

	it("2. syncBatchProcessor: 409 conflict quarantined (not synced), idempotent 409 duplicate, Idempotency-Key order, and abort in poison-pill loop", async () => {
		const orgId = "01940000-0000-7000-8000-000000000518";
		const docConflict = await enqueueOfflineMutation({
			mutationId: "01940000-0000-7000-8000-000000000301",
			idempotencyKey: "01940000-0000-7000-8000-000000000301",
			entityType: "DOCUMENT_DRAFT",
			entityId: "01940000-0000-7000-8000-000000000310",
			action: "create",
			endpoint: "/api/documents/statutory/pdn-consent/01940000-0000-7000-8000-000000000310",
			payload: { allowMessengerNotifications: true },
			organizationId: orgId,
		});
		const docDup = await enqueueOfflineMutation({
			mutationId: "01940000-0000-7000-8000-000000000302",
			idempotencyKey: "01940000-0000-7000-8000-000000000302",
			entityType: "DOCUMENT_DRAFT",
			entityId: "01940000-0000-7000-8000-000000000320",
			action: "update",
			endpoint: "/api/documents/01940000-0000-7000-8000-000000000320/issue",
			payload: { mode: "paper_signed" },
			organizationId: orgId,
		});

		const classConflict = classifyDirectDocument409(
			docConflict.endpoint ?? "",
			"Conflict",
			JSON.stringify({ error: "ClinicNameRequired", message: "Укажите наименование клиники." }),
		);
		assert.equal(classConflict.isIdempotentDuplicate, false);
		assert.ok(classConflict.message.includes("ClinicNameRequired"));

		const classDup = classifyDirectDocument409(
			docDup.endpoint ?? "",
			"Conflict",
			JSON.stringify({ error: "Документ уже выдан." }),
		);
		assert.equal(classDup.isIdempotentDuplicate, true);

		const seenDocIdemKeys: string[] = [];
		const conflictEvents: unknown[] = [];
		const docRes = await processBatchWithRetry({
			batch: [docConflict, docDup],
			clientId: "test-client",
			gatewayUrl: "/api/sync/gateway",
			headers: { "idempotency-key": "caller-shared-key" },
			maxRetries: 0,
			baseBackoffMs: 1,
			maxBackoffMs: 1,
			jitter: false,
			fetchImpl: async (input, init) => {
				const hdrs = new Headers(init?.headers);
				seenDocIdemKeys.push(hdrs.get("Idempotency-Key") ?? "");
				if (String(input).includes("0310")) {
					return new Response(
						JSON.stringify({ error: "ClinicNameRequired", message: "Укажите наименование клиники." }),
						{ status: 409, statusText: "Conflict" },
					);
				}
				return new Response(JSON.stringify({ error: "Документ уже выдан." }), {
					status: 409,
					statusText: "Conflict",
				});
			},
			emit: (type, data) => {
				if (type === "conflict") conflictEvents.push(data);
			},
		});

		assert.equal(docRes.quarantinedCount, 1);
		assert.equal(docRes.duplicateCount, 1);
		assert.equal(docRes.appliedCount, 0);
		assert.equal(conflictEvents.length, 1);
		assert.equal((await getOfflineMutationById(docConflict.mutationId))?.status, "quarantined");
		assert.equal((await getOfflineMutationById(docDup.mutationId))?.status, "synced");
		assert.deepEqual(seenDocIdemKeys, [docConflict.idempotencyKey, docDup.idempotencyKey]);

		// Gateway batch: caller-supplied Idempotency-Key MUST NOT overwrite batchIdempotencyKey
		const m1: OfflineMutation = {
			mutationId: "01940000-0000-7000-8000-000000000401",
			entityType: "patient",
			entityId: "01940000-0000-7000-8000-000000000411",
			action: "update",
			payload: { fullName: "Тест 1" },
			timestamp: "2026-12-31T10:00:00.000Z",
			timestampMs: Date.now(),
			organizationId: orgId,
			status: "pending",
			retryCount: 0,
		};
		const m2: OfflineMutation = {
			...m1,
			mutationId: "01940000-0000-7000-8000-000000000402",
			entityId: "01940000-0000-7000-8000-000000000412",
		};
		await enqueueOfflineMutation({ ...m1 });
		await enqueueOfflineMutation({ ...m2 });

		const sentBatchKeys: string[] = [];
		const abortController = new AbortController();
		let callIdx = 0;
		const isoRes = await processBatchWithRetry({
			batch: [m1, m2],
			clientId: "test-client",
			gatewayUrl: "/api/sync/gateway",
			headers: { "idempotency-key": "poison-shared-key" },
			maxRetries: 0,
			baseBackoffMs: 1,
			maxBackoffMs: 1,
			jitter: false,
			signal: abortController.signal,
			fetchImpl: async (_input, init) => {
				callIdx += 1;
				sentBatchKeys.push(new Headers(init?.headers).get("Idempotency-Key") ?? "");
				if (callIdx === 1) {
					return new Response("Invalid payload", { status: 400, statusText: "Bad Request" });
				}
				// Abort during first isolated single-item call -> second item must NOT be fetched
				abortController.abort();
				return new Response("Invalid single", { status: 400, statusText: "Bad Request" });
			},
			emit: () => {},
		});

		assert.equal(callIdx, 2, "Second item must be skipped once signal.aborted flips inside poison-pill isolation");
		assert.equal(isoRes.quarantinedCount, 1);
		assert.equal(isoRes.failedCount, 1);
		assert.equal((await getOfflineMutationById(m2.mutationId))?.status, "pending");
		assert.ok(sentBatchKeys.every((key) => key.length > 0 && key !== "poison-shared-key"));
		assert.notEqual(sentBatchKeys[0], sentBatchKeys[1]);
	});

	it("3. Storage quota returns honest isUnknown=true and Недоступно instead of fake 50 GB / 50 MB", async () => {
		restoreNav = swapGlobalProp("navigator", {});
		const est = await getStorageEstimate();
		assert.equal(est.isUnknown, true);
		assert.equal(est.quotaBytes, 0);
		assert.equal(est.usageBytes, 0);
		assert.equal(est.freeFormatted, "Недоступно");
		assert.equal(est.usageFormatted, "Недоступно");
		assert.equal(est.isWarning, false);

		const cacheEst = await getClinicalCacheStorageEstimate();
		assert.equal(cacheEst.isUnknown, true);
		assert.equal(cacheEst.freeFormatted, "Недоступно");

		// Also verify missing quota field from browser estimate() is treated as unknown
		Object.defineProperty(globalThis, "navigator", {
			value: { storage: { estimate: async () => ({ usage: 1024 }) } },
			configurable: true,
			writable: true,
		});
		const partialEst = await getStorageEstimate();
		assert.equal(partialEst.isUnknown, true);
		assert.equal(partialEst.freeFormatted, "Недоступно");
		assert.equal(partialEst.usageBytes, 1024);
	});

	it("4. ConflictResolutionSheet: clinicTimezone formatting, accept_server drops deleted fields, merge_both respects server base & selections", () => {
		const msk = formatConflictDateTime("2026-12-31T22:30:00.000Z", "Europe/Moscow");
		const vvo = formatConflictDateTime("2026-12-31T22:30:00.000Z", "Asia/Vladivostok");
		assert.equal(msk, "01.01.2027 · 01:30");
		assert.equal(vvo, "01.01.2027 · 08:30");

		const localRec = {
			id: "pat-1",
			fullName: "Локальное имя",
			phone: "+7 999 000-00-01",
			oldLocalOnlyField: "должно исчезнуть при accept_server",
			notes: "Локальная заметка",
			tags: ["a", "b"],
		};
		const serverRec = {
			id: "pat-1",
			fullName: "Серверное имя",
			phone: "+7 999 000-00-02",
			notes: "Серверная заметка",
			tags: ["b", "c"],
		};

		const acceptedServer = resolveConflictEntity({
			entityKind: "patient",
			choice: "accept_server",
			localVersion: localRec,
			serverVersion: serverRec,
		});
		assert.equal(Object.prototype.hasOwnProperty.call(acceptedServer, "oldLocalOnlyField"), false);
		assert.equal(acceptedServer.fullName, "Серверное имя");

		const mergedGeneric = mergeGenericConflictRecords(localRec, serverRec, {
			fullName: "local",
		});
		assert.equal(mergedGeneric.fullName, "Локальное имя", "Explicit local choice must win");
		assert.equal(mergedGeneric.phone, "+7 999 000-00-02", "Unchosen scalar conflict must keep server value");
		assert.ok(String(mergedGeneric.notes).includes("Локальная заметка"));
		assert.ok(String(mergedGeneric.notes).includes("Серверная заметка"));
		assert.deepEqual(mergedGeneric.tags, ["b", "c", "a"]);

		const sheetHtml = renderToStaticMarkup(
			createElement(ConflictResolutionSheet, {
				open: true,
				onClose: () => {},
				clinicTimezone: "Asia/Vladivostok",
				conflict: {
					entityKind: "patient",
					entityId: "pat-1",
					localVersion: localRec,
					serverVersion: serverRec,
					localUpdatedAt: "2026-12-31T22:30:00.000Z",
				},
				onResolve: () => {},
			}),
		);
		assert.ok(sheetHtml.includes("01.01.2027 · 08:30"));
		assert.ok(sheetHtml.includes("Выбрать мою"));
		assert.ok(sheetHtml.includes("Выбрать сервер"));
	});

	it("5. Mobile bridges: honest push unavailability, camera cancel guard, salted PIN hash, honest unmigrated token source & safe draft key", async () => {
		// 5a. Native Android without PushNotifications plugin must NOT return fake pwa-web-notification-granted
		restoreWin?.();
		restoreWin = swapGlobalProp("window", {
			Capacitor: {
				isNativePlatform: () => true,
				getPlatform: () => "android",
				Plugins: {},
			},
			Notification: {
				permission: "granted",
				requestPermission: async () => "granted",
			},
		});
		const pushRes = await initMobilePushNotifications();
		assert.equal(pushRes.success, false);
		assert.equal(pushRes.token, undefined);
		assert.ok(pushRes.error?.includes("не подключён"));

		// 5b. Native capturePhoto user cancellation must NOT fall through to browser captureChairsidePhoto
		let browserCameraCalled = false;
		restoreNav = swapGlobalProp("navigator", {
			mediaDevices: {
				getUserMedia: async () => {
					browserCameraCalled = true;
					throw new Error("Should not be called on cancel");
				},
			},
		});
		restoreWin?.();
		restoreWin = swapGlobalProp("window", {
			denteMobileNative: {
				isMobileApp: true,
				platform: "android",
				appVersion: "1.0.0",
				scanBarcode: async () => ({ success: false }),
				authenticateBiometric: async () => ({ success: false, authenticated: false }),
				hapticFeedback: () => {},
				shareFile: async () => ({ success: false }),
				capturePhoto: async () => ({ success: false, cancelled: true, error: "User cancelled" }),
			},
		});
		const camRes = await captureMobileCameraPhoto({ toothCode: "26" });
		assert.equal(camRes.success, false);
		assert.equal(browserCameraCalled, false);
		assert.ok(camRes.error?.includes("отменена"));

		// 5c. Biometrics PIN salted HMAC hash verification
		const hashed = hashStaffPin("4455");
		assert.ok(hashed.startsWith("s256$"));
		assert.equal(hashed.includes("4455"), false);
		assert.equal(verifyStaffPinCode("4455", hashed), true);
		assert.equal(verifyStaffPinCode("4456", hashed), false);
		assert.equal(verifyStaffPinCode("445", hashed), false);
		assert.equal(verifyStaffPinCode("1234", "1234"), true);

		// 5d. secureTokenStorageCore must NOT claim migrated-from-plaintext when secureStore is null
		const legacy = makeMemoryTokenStore({ clinic_jwt: "legacy-token" });
		const readRes = await readSecureToken({ secureStore: null, legacyPlaintextStore: legacy }, "clinic_jwt");
		assert.equal(readRes.value, "legacy-token");
		assert.equal(readRes.source, "legacy-plaintext-unmigrated");
		assert.equal(legacy.data.has("clinic_jwt"), true);

		// 5e. offlineStorageBridge blocks path traversal / null-byte keys
		const badWrite = await saveMobileOfflineDraft("../evil", { a: 1 }, "org-1");
		assert.equal(badWrite.success, false);
		const badNull = await saveMobileOfflineDraft("good\0bad", { a: 1 }, "org-1");
		assert.equal(badNull.success, false);
		const badRead = await loadMobileOfflineDraft("../evil", "org-1");
		assert.equal(badRead.found, false);
	});
});
