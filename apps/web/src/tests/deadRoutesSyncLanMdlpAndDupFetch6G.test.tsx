/**
 * apps/web/src/tests/deadRoutesSyncLanMdlpAndDupFetch6G.test.tsx
 *
 * 6G Behavioral Verification for:
 * 1. 6 Sync Admin/Reconcile routes wired 1:1 into ItAdminSyncControlCard / ItAdminQueuesTab (+ RBAC 0px isolation + zero 8zg jargon).
 * 2. LAN Auto-Join PIN rotation (`POST /api/network/mesh/auto-join/rotate`) + `LanQrCodeSvg` UI button.
 * 3. Live batch-only MDLP client facade (`scan`, `status`, `items`, `batch-disposal`) after ROT-061 W2 purge of `MdlpOfflineDrawer` & queue/act routes.
 * 4. Consolidated SSOT fetch facades: `fetchHardwareSensorStatusApi`, `saveToothEndoProtocolApi`, `searchPatientsList` & `createPatientRecord`.
 * 5. RFC 9562 UUIDv7 `Idempotency-Key` on all POST mutations + honest `403` / `500` error propagation.
 */

import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { SettingsStaffRole } from "@dental/shared/settings";
import { AppLogicProvider } from "../contexts/AppLogicContext.js";
import { HttpResponseError } from "../lib/apiResponseHandler.js";
import {
	fetchSyncDeadLetterQueue,
	fetchSyncEntityVectors,
	fetchSyncQueueStats,
	reconcileOfflineSyncBatch,
	recoverStaleSyncTasks,
	replaySyncAdminJob,
} from "../features/settings-onboarding/sections/it-admin/syncAdminApi.js";
import { ItAdminQueuesTab } from "../features/settings-onboarding/sections/it-admin/ItAdminQueuesTab.js";
import { SettingsWorkspaceShell } from "../features/settings-onboarding/shell/SettingsWorkspaceShell.js";
import {
	fetchLanAutoJoinStatusResponse,
	fetchLanMeshStatusResponse,
	rotateLanAutoJoinPinResponse,
} from "../components/network/lanQrModal/lanConnectionHelpers.js";
import { LanQrCodeSvg } from "../components/network/lanQrModal/LanQrCodeSvg.js";
import { canRotateLanAutoJoinPin } from "../components/network/LanQrConnectionModal.js";
import {
	fetchMdlpInStockItems,
	fetchMdlpStatus,
	submitMdlpBarcodeScan,
	submitMdlpBatchDisposalRawApi,
} from "../components/mdlp/mdlpApiClient.js";
import {
	createDefaultDeviceConfig,
	fetchHardwareSensorStatusApi,
	getHardwarePresetById,
	testHardwareConnection,
} from "../services/hardware/hardwarePresets.js";
import {
	autoDetectConnectedSensor,
	testSensorConnection,
} from "../components/radiology/sensorGateway/hardwareDetection.js";
import { saveToothEndoProtocolApi } from "../services/endoApi.js";
import {
	createPatientRecord,
	PatientConflictError,
	searchPatientsList,
} from "../services/patientsApi.js";
import { fetchClinicPatientsForCtBind } from "../components/settings/hardware/imaging/dicomAndCtApi.js";
import { quickCreateSchedulePatient } from "../services/scheduleApi.js";

const ORIGINAL_FETCH = globalThis.fetch;
const UUID_V7_RE =
	/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const NOOP = () => {};

interface CapturedCall {
	readonly url: string;
	readonly method: string;
	readonly headers: Record<string, string>;
	readonly body: string | null;
}

function normalizeHeaders(headers: HeadersInit | undefined): Record<string, string> {
	const out: Record<string, string> = {};
	if (!headers) return out;
	if (headers instanceof Headers) {
		headers.forEach((v, k) => {
			out[k.toLowerCase()] = v;
		});
		return out;
	}
	if (Array.isArray(headers)) {
		for (const [k, v] of headers) {
			out[k.toLowerCase()] = v;
		}
		return out;
	}
	for (const [k, v] of Object.entries(headers)) {
		if (typeof v === "string") {
			out[k.toLowerCase()] = v;
		}
	}
	return out;
}

function mockFetchSequence(
	handler: (call: CapturedCall) => Response | Promise<Response>,
): CapturedCall[] {
	const calls: CapturedCall[] = [];
	globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
		const url =
			typeof input === "string"
				? input
				: input instanceof URL
					? input.toString()
					: input.url;
		const method = (init?.method ?? "GET").toUpperCase();
		const headers = normalizeHeaders(init?.headers);
		const body = typeof init?.body === "string" ? init.body : null;
		const call: CapturedCall = { url, method, headers, body };
		calls.push(call);
		return handler(call);
	}) as typeof fetch;
	return calls;
}

function jsonResponse(payload: unknown, status = 200): Response {
	return new Response(JSON.stringify(payload), {
		status,
		headers: { "Content-Type": "application/json" },
	});
}

function renderSettingsShellHtml(role: SettingsStaffRole): string {
	const qc = new QueryClient({
		defaultOptions: { queries: { retry: false } },
	});
	return renderToStaticMarkup(
		React.createElement(
			QueryClientProvider,
			{ client: qc },
			React.createElement(
				AppLogicProvider,
				{ value: { currentView: "settings" } },
				React.createElement(SettingsWorkspaceShell, {
					activeStaffUser: { id: `staff-${role}`, role, fullName: "Тест Сотрудник" },
					settingsProps: {},
					logic: { setSettingsTab: NOOP },
					flags: {
						hasMarketingModule: true,
						hasAnalyticsModule: true,
						hasClinicalRules: true,
						hasInsuranceCoPay: true,
						hasBpmWorkflows: true,
					},
					organizationId: "11111111-1111-7111-8111-111111111111",
				}),
			),
		),
	);
}

afterEach(() => {
	globalThis.fetch = ORIGINAL_FETCH;
});

describe("1. Sync Admin & Reconcile (6 wired routes + ItAdminSyncControlCard UI + RBAC)", () => {
	it("hits all 6 sync endpoints with UUIDv7 Idempotency-Key on POSTs and unwraps envelopes", async () => {
		const calls = mockFetchSequence((call) => {
			if (call.url.includes("/api/sync/admin/queue/stats")) {
				return jsonResponse({
					data: {
						memoryBuffer: { pendingCount: 2, processingCount: 1, deadLetterCount: 0 },
						persistentJobs: { pending: 3, processing: 0, completed: 10, failed: 1, deadLetter: 2, total: 16 },
						recentIdempotencyRecordsCount: 14,
						activeEntityVectorsCount: 42,
					},
				});
			}
			if (call.url.includes("/api/sync/admin/dlq")) {
				return jsonResponse({
					data: {
						deadLetterJobs: [{ id: "job-dlq-1", attempts: 5, lastError: "Конфликт версии" }],
						rejectedIdempotencyRecords: [],
						totalDeadLetterCount: 1,
					},
				});
			}
			if (call.url.includes("/api/sync/admin/vectors")) {
				return jsonResponse({
					data: {
						vectors: [{ id: "vec-1", entityKind: "patient", entityId: "pat-1", currentVersion: 4 }],
						count: 1,
					},
				});
			}
			if (call.url.includes("/api/sync/admin/replay")) {
				return jsonResponse({ data: { success: true, message: "Повторено" } });
			}
			if (call.url.includes("/api/sync/admin/recover-stale")) {
				return jsonResponse({ data: { recovered: 2, deadLettered: 0 } });
			}
			if (call.url.includes("/api/sync/reconcile")) {
				return jsonResponse({ data: { appliedCount: 1, mergedCount: 0, conflictCount: 0 } });
			}
			return jsonResponse({ error: "unexpected" }, 404);
		});

		const stats = await fetchSyncQueueStats();
		assert.equal(stats.persistentJobs.pending, 3);
		assert.equal(stats.activeEntityVectorsCount, 42);

		const dlq = await fetchSyncDeadLetterQueue(15);
		assert.equal(dlq.deadLetterJobs.length, 1);
		assert.equal(dlq.deadLetterJobs[0]?.id, "job-dlq-1");

		const vectors = await fetchSyncEntityVectors({ limit: 10, entityKind: "patient" });
		assert.equal(vectors.count, 1);
		assert.equal(vectors.vectors[0]?.currentVersion, 4);

		const replay = await replaySyncAdminJob("job-dlq-1");
		assert.equal(replay.success, true);

		const recover = await recoverStaleSyncTasks(60_000);
		assert.equal(recover.recovered, 2);

		const reconcile = await reconcileOfflineSyncBatch([
			{
				mutationId: "mut-1",
				idempotencyKey: "01950000-0000-7000-8000-000000000001",
				entityKind: "patient",
				entityId: "pat-1",
				action: "update",
				payload: { notes: "updated" },
			},
		]);
		assert.equal(reconcile.appliedCount, 1);

		assert.equal(calls.length, 6);
		assert.match(calls[1]?.url ?? "", /\/api\/sync\/admin\/dlq\?limit=15$/);
		assert.match(calls[2]?.url ?? "", /\/api\/sync\/admin\/vectors\?limit=10&entityKind=patient$/);

		for (const postCall of calls.slice(3)) {
			assert.equal(postCall.method, "POST");
			assert.match(
				postCall.headers["idempotency-key"] ?? "",
				UUID_V7_RE,
				`POST ${postCall.url} must include RFC 9562 UUIDv7 Idempotency-Key`,
			);
		}
	});

	it("propagates 403 Forbidden and 500 Server Error strictly without silent catches", async () => {
		mockFetchSequence((call) => {
			if (call.url.includes("/api/sync/admin/queue/stats")) {
				return jsonResponse({ message: "Недостаточно прав" }, 403);
			}
			return jsonResponse({ message: "Внутренняя ошибка сервера" }, 500);
		});

		await assert.rejects(
			() => fetchSyncQueueStats(),
			(err: unknown) => err instanceof HttpResponseError && err.status === 403,
		);
		await assert.rejects(
			() => replaySyncAdminJob("job-99"),
			(err: unknown) => err instanceof HttpResponseError && err.status === 500,
		);
	});

	it("renders ItAdminSyncControlCard in ItAdminQueuesTab without 8zg dev-jargon and enforces RBAC 0px isolation", () => {
		const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
		const tabHtml = renderToStaticMarkup(
			React.createElement(
				QueryClientProvider,
				{ client: qc },
				React.createElement(ItAdminQueuesTab),
			),
		);

		assert.ok(tabHtml.includes("it-admin-sync-control-card"), "ItAdminSyncControlCard must mount in ItAdminQueuesTab");
		assert.ok(tabHtml.includes("Очередь синхронизации"));
		assert.ok(tabHtml.includes("Неотправленные записи"));
		assert.ok(tabHtml.includes("Повторить зависшие"));
		assert.ok(tabHtml.includes("Сверить состояние"));
		assert.ok(tabHtml.includes("btn-sync-recover-stale"));
		assert.ok(tabHtml.includes("btn-sync-reconcile"));
		assert.ok(tabHtml.includes("btn-toggle-sync-vectors"));

		const visibleTabText = tabHtml.replace(/<[^>]+>/g, " ");
		for (const forbidden of ["DLQ", "UUID", "API", "vectors", "1 клик"]) {
			assert.equal(
				visibleTabText.includes(forbidden),
				false,
				`Visible UI must not contain dev jargon "${forbidden}"`,
			);
		}

		// RBAC: non-privileged roles get 0px of it_admin section in SettingsWorkspaceShell
		for (const nonAdminRole of ["doctor", "assistant", "registrar", "admin"] as const) {
			const html = renderSettingsShellHtml(nonAdminRole);
			assert.equal(
				html.includes("settings-toggle-it-admin"),
				false,
				`Role ${nonAdminRole} must receive 0px of IT-Admin navigation`,
			);
			assert.equal(
				html.includes("it-admin-console-section"),
				false,
				`Role ${nonAdminRole} must not render it-admin-console-section`,
			);
		}
		for (const adminRole of ["owner", "system_admin"] as const) {
			const html = renderSettingsShellHtml(adminRole);
			assert.ok(
				html.includes("settings-toggle-it-admin"),
				`Role ${adminRole} must see IT-Admin navigation`,
			);
		}
	});
});

describe("2. LAN Auto-Join Rotate (POST /api/network/mesh/auto-join/rotate + LanQrCodeSvg)", () => {
	it("rotates 6-digit PIN with UUIDv7 Idempotency-Key and handles 403/500 honestly", async () => {
		const calls = mockFetchSequence((call) => {
			if (call.url === "/api/network/mesh/auto-join/rotate") {
				return jsonResponse({
					data: {
						pin: "654321",
						expiresInSeconds: 180,
						pairingToken: "tok-rotated",
					},
				});
			}
			if (call.url === "/api/network/mesh/auto-join/status") {
				return jsonResponse({ data: { activePin: "112233", timeRemainingSeconds: 95 } });
			}
			if (call.url === "/api/network/lan-mesh/status") {
				return jsonResponse({ data: { nodeRole: "master", clinicId: "c-1" } });
			}
			return jsonResponse({ message: "Forbidden" }, 403);
		});

		const rotated = await rotateLanAutoJoinPinResponse();
		assert.equal(rotated.ok, true);
		const rotatedRaw = await rotated.text();
		assert.ok(rotatedRaw.includes('"pin":"654321"'));
		assert.equal(calls[0]?.method, "POST");
		assert.match(calls[0]?.headers["idempotency-key"] ?? "", UUID_V7_RE);

		const statusRes = await fetchLanAutoJoinStatusResponse();
		assert.equal(statusRes.ok, true);
		const meshRes = await fetchLanMeshStatusResponse();
		assert.equal(meshRes.ok, true);

		mockFetchSequence(() => jsonResponse({ message: "Нет прав" }, 403));
		const denied = await rotateLanAutoJoinPinResponse();
		assert.equal(denied.ok, false);
		assert.equal(denied.status, 403);
	});

	it("renders Secondary button 'Обновить код подключения' in LanQrCodeSvg only for authorized roles (8n RBAC 0px)", () => {
		assert.equal(canRotateLanAutoJoinPin("doctor", "solo_doctor"), true);
		assert.equal(canRotateLanAutoJoinPin("doctor", "multi_chair"), false);
		assert.equal(canRotateLanAutoJoinPin("assistant", "multi_chair"), false);
		assert.equal(canRotateLanAutoJoinPin("registrar", "network_clinic"), false);
		assert.equal(canRotateLanAutoJoinPin("owner", "multi_chair"), true);
		assert.equal(canRotateLanAutoJoinPin("administrator", "multi_chair"), true);
		assert.equal(canRotateLanAutoJoinPin("system_admin", "network_clinic"), true);
		assert.equal(canRotateLanAutoJoinPin("head_doctor", "multi_chair"), true);

		const html = renderToStaticMarkup(
			React.createElement(LanQrCodeSvg, {
				qrSvg: "<svg></svg>",
				role: "doctor",
				pairingPin: "481920",
				autoJoinPin: "481920",
				requiresAuth: false,
				loading: false,
				isRotatingPin: false,
				onRotateAutoJoinPin: NOOP,
			}),
		);
		assert.ok(html.includes('data-testid="lan-auto-join-rotate-btn"'));
		assert.ok(html.includes("Обновить код подключения"));
		assert.ok(html.includes("Уже подключённые компьютеры продолжат работать"));
		assert.ok(html.includes("481920"));

		const nonAdminHtml = renderToStaticMarkup(
			React.createElement(LanQrCodeSvg, {
				qrSvg: "<svg></svg>",
				role: "doctor",
				pairingPin: "481920",
				autoJoinPin: "481920",
				requiresAuth: false,
				loading: false,
				isRotatingPin: false,
				onRotateAutoJoinPin: undefined,
			}),
		);
		assert.equal(nonAdminHtml.includes('data-testid="lan-auto-join-rotate-btn"'), false);

		const rotatingHtml = renderToStaticMarkup(
			React.createElement(LanQrCodeSvg, {
				qrSvg: "<svg></svg>",
				role: "doctor",
				pairingPin: "481920",
				autoJoinPin: "481920",
				requiresAuth: false,
				loading: false,
				isRotatingPin: true,
				onRotateAutoJoinPin: NOOP,
			}),
		);
		assert.ok(rotatingHtml.includes("Обновление…"));
	});
});

describe("3. Live Batch-Only MDLP Client Facade (ROT-061 W2)", () => {
	it("calls scan, status, items and batch-disposal with UUIDv7 Idempotency-Key and unwraps envelopes", async () => {
		const sampleSgtin = "010460700000001021ABC1234567890";
		const calls = mockFetchSequence((call) => {
			if (call.url === "/api/mdlp/status") {
				return jsonResponse({
					data: {
						status: "online",
						mode: "live",
						isConnected: true,
						message: "Шлюз доступен",
						registeredItemsCount: 12,
						disposedItemsCount: 5,
						pendingQueueCount: 0,
						lastCheckAt: "2026-12-30T10:00:00.000Z",
					},
				});
			}
			if (call.url === "/api/mdlp/scan") {
				return jsonResponse({
					data: {
						status: "in_stock",
						item: { sgtin: sampleSgtin },
						parsed: { gtin: "04607000000010" },
					},
				});
			}
			if (call.url === "/api/mdlp/items?status=in_stock&limit=20") {
				return jsonResponse({
					data: {
						items: [
							{ rawBarcode: sampleSgtin, costRub: "1250.5" },
							{ rawBarcode: "010460700000002721XYZ9876543210", costRub: "not-a-number" },
						],
					},
				});
			}
			if (call.url === "/api/mdlp/batch-disposal") {
				return jsonResponse({ data: { success: true, disposedCount: 1 } });
			}
			return jsonResponse({ message: "unexpected" }, 404);
		});

		const status = await fetchMdlpStatus();
		assert.equal(status.status, "online");
		assert.equal(status.isConnected, true);
		assert.equal(status.registeredItemsCount, 12);

		const scan = await submitMdlpBarcodeScan(sampleSgtin, true);
		assert.equal(scan.success, true);
		assert.equal(scan.status, "in_stock");
		assert.equal(scan.item?.sgtin, sampleSgtin);

		const stock = await fetchMdlpInStockItems(20);
		assert.equal(stock.length, 2);
		assert.equal(stock[0]?.costRub, 1250.5);
		assert.equal(stock[1]?.costRub, null);

		const batchRes = await submitMdlpBatchDisposalRawApi({ items: [{ sgtin: sampleSgtin }] });
		assert.equal(batchRes.ok, true);

		const stableRetryKey = "01950000-0000-7000-8000-000000000099";
		const retryRes = await submitMdlpBatchDisposalRawApi(
			{ items: [{ sgtin: sampleSgtin }] },
			{ idempotencyKey: stableRetryKey },
		);
		assert.equal(retryRes.ok, true);

		assert.equal(calls.length, 5);
		assert.equal(calls[1]?.method, "POST");
		assert.match(calls[1]?.headers["idempotency-key"] ?? "", UUID_V7_RE);
		assert.equal(calls[1]?.headers["x-idempotency-key"], calls[1]?.headers["idempotency-key"]);
		assert.equal(calls[3]?.method, "POST");
		assert.match(calls[3]?.headers["idempotency-key"] ?? "", UUID_V7_RE);
		assert.equal(calls[4]?.headers["idempotency-key"], stableRetryKey);
		assert.equal(calls[4]?.headers["x-idempotency-key"], stableRetryKey);
	});

	it("propagates 403/500/409 honestly without masking failures or throwing unhandled parse errors", async () => {
		mockFetchSequence((call) => {
			if (call.url === "/api/mdlp/status") {
				return jsonResponse({ message: "Нет прав" }, 403);
			}
			if (call.url.startsWith("/api/mdlp/items")) {
				return jsonResponse({ message: "Сбой сервера" }, 500);
			}
			if (call.url === "/api/mdlp/scan") {
				return new Response("not-json", { status: 403 });
			}
			if (call.url === "/api/mdlp/batch-disposal") {
				return jsonResponse({ message: "Уже выведено из оборота" }, 409);
			}
			return jsonResponse({ message: "unexpected" }, 404);
		});

		await assert.rejects(() => fetchMdlpStatus(), /403/);
		await assert.rejects(() => fetchMdlpInStockItems(20), /500/);

		const deniedScan = await submitMdlpBarcodeScan("010460700000001021ABC", true);
		assert.equal(deniedScan.success, false);
		assert.match(deniedScan.error ?? "", /403/);

		const conflictBatch = await submitMdlpBatchDisposalRawApi({ items: [] });
		assert.equal(conflictBatch.ok, false);
		assert.equal(conflictBatch.status, 409);
	});
});

describe("4. Consolidated SSOT fetch facades (hardware sensor-status, endoApi, patientsApi)", () => {
	it("routes hardware sensor-status probes through fetchHardwareSensorStatusApi", async () => {
		const calls = mockFetchSequence(() =>
			jsonResponse({
				data: {
					isDetected: true,
					connected: true,
					sensorModelId: "vatech_ezsensor_hd",
					intakeChannel: "hot_folder",
					statusMessage: "Готов к снимкам",
				},
			}),
		);

		const direct = await fetchHardwareSensorStatusApi({
			modelId: "vatech_ezdent",
			hotFolder: "C:\\DentalImages",
			timeoutMs: 1000,
		});
		assert.equal(direct.ok, true);
		assert.equal(direct.data?.connected, true);

		const detected = await autoDetectConnectedSensor();
		assert.equal(detected.isDetected, true);
		assert.equal(detected.sensorModelId, "vatech_ezsensor_hd");

		const tested = await testSensorConnection("vatech_ezsensor_hd");
		assert.equal(tested.isReady, true);

		const preset = getHardwarePresetById("vatech_ezdent");
		assert.ok(preset);
		const connResult = await testHardwareConnection(createDefaultDeviceConfig(preset, 1));
		assert.equal(connResult.success, true);

		assert.equal(calls.length, 4);
		for (const c of calls) {
			assert.equal(c.method, "GET");
			assert.ok(c.url.startsWith("/api/hardware/sensor-status"));
		}

		mockFetchSequence(() => jsonResponse({ message: "Gateway error" }, 500));
		const failed = await fetchHardwareSensorStatusApi({ hotFolder: "C:\\DentalImages" });
		assert.equal(failed.ok, false);
		assert.equal(failed.status, 500);
		assert.equal(failed.data, null);
	});

	it("routes endo protocol save through saveToothEndoProtocolApi with UUIDv7 Idempotency-Key", async () => {
		const calls = mockFetchSequence(() => jsonResponse({ data: { success: true } }));

		await saveToothEndoProtocolApi("pat-10", 16, {
			toothNumber: 16,
			canals: [],
			notes: "Обтурация завершена",
		});

		assert.equal(calls.length, 1);
		assert.equal(calls[0]?.method, "POST");
		assert.ok((calls[0]?.url ?? "").endsWith("/api/patients/pat-10/tooth-states/16/endo"));
		assert.match(calls[0]?.headers["idempotency-key"] ?? "", UUID_V7_RE);

		mockFetchSequence(() => jsonResponse({ message: "Нет прав" }, 403));
		await assert.rejects(
			() => saveToothEndoProtocolApi("pat-10", 16, { toothNumber: 16, canals: [] }),
			(err: unknown) => err instanceof HttpResponseError && err.status === 403,
		);
	});

	it("routes patient search & creation through patientsApi (including dicomAndCtApi & scheduleApi)", async () => {
		const calls = mockFetchSequence((call) => {
			if (call.method === "GET" && call.url.includes("/api/patients")) {
				return jsonResponse({
					data: [
						{ id: "pat-1", fullName: "Иванов Иван", phone: "+79001112233", birthDate: "1990-05-12" },
					],
				});
			}
			if (call.method === "POST" && call.url.endsWith("/api/patients")) {
				return jsonResponse({
					data: { id: "pat-new-1", fullName: "Петров Пётр", phone: "+79005556677" },
				});
			}
			return jsonResponse({ message: "unexpected" }, 404);
		});

		const found = await searchPatientsList("Иванов", 20);
		assert.equal(found.length, 1);
		assert.equal(found[0]?.fullName, "Иванов Иван");
		assert.equal(found[0]?.birthDate, "1990-05-12");

		const ctPatients = await fetchClinicPatientsForCtBind(globalThis.fetch);
		assert.equal(ctPatients.length, 1);
		assert.equal(ctPatients[0]?.id, "pat-1");

		const created = await createPatientRecord({ fullName: "Петров Пётр", phone: "+79005556677" });
		assert.equal(created.id, "pat-new-1");

		const quickCreated = await quickCreateSchedulePatient(
			{ fullName: "Сидоров Сергей", phone: "+79009998877" },
			{ apiUrlPrefix: "http://127.0.0.1:4130" },
		);
		assert.equal(quickCreated.wasConflict, false);
		assert.equal(quickCreated.patient?.id, "pat-new-1");

		const postCalls = calls.filter((c) => c.method === "POST");
		assert.equal(postCalls.length, 2);
		for (const c of postCalls) {
			assert.match(c.headers["idempotency-key"] ?? "", UUID_V7_RE);
		}

		mockFetchSequence(() => jsonResponse({ message: "Дубликат пациента" }, 409));
		await assert.rejects(
			() => createPatientRecord({ fullName: "Дубль" }),
			(err: unknown) => err instanceof PatientConflictError && err.status === 409,
		);
	});
});
