/**
 * apps/web/src/lib/query/__tests__/clinicQueryLayer.test.ts
 *
 * Интеграционные и unit-тесты Data Layer Пакета F1-A:
 * - Иерархия и тенантная изоляция clinicQueryKeys
 * - Реальный QueryClient + QueryObserver + React render с useClinicQuery / useClinicMutation
 * - Инвариант единого UUIDv7 Idempotency-Key на ретраях, в Outbox и при повторе из тоста
 * - Офлайн-политики ("enqueue_outbox" без дев-жаргона vs "online_only_with_retry_toast")
 * - Обработка 409 Conflict (Conflict409Error с serverEntity / serverUpdatedAt) и 403/500 без фолбэков
 * - Нативный IDB persister (сохранение schedule/catalogs/bootstrap, cleanup по orgId, битый/пустой кэш)
 * - apiAuthFetch: приоритет staffToken || clinicToken, zero localStorage в hot-path, reuse Idempotency-Key
 */

import assert from "node:assert/strict";
import { describe, it, afterEach } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { z } from "zod";
import { isUuidV7 } from "@dental/shared";
import {
	clinicQueryKeys,
	isPersistableClinicQueryKey,
	extractOrgIdFromClinicQueryKey,
	createIdbQueryPersister,
	fetchClinicQueryData,
	useClinicQuery,
	useClinicMutation,
	executeClinicMutation,
	Conflict409Error,
	QUERY_CACHE_STORE_NAME,
	type MinimalIdbDatabase,
	type MinimalIdbFactory,
	type MinimalIdbObjectStore,
	type MinimalIdbOpenRequest,
	type MinimalIdbRequest,
	type MinimalIdbTransaction,
} from "../index.js";
import { HttpResponseError } from "../../apiResponseHandler.js";
import {
	clearClinicQueryCache,
	denteQueryClient,
	DenteQueryClientProvider,
} from "../../queryClient.js";
import {
	clearCachedAuthTokens,
	fetchApiJson,
	installApiAuthFetch,
	setCachedAuthTokens,
	syncAuthTokensFromStorage,
} from "../../apiAuthFetch.js";
import {
	clearInMemoryStorageCache,
	safeLocalStorageRemoveItem,
	safeLocalStorageSetItem,
} from "../../safeLocalStorage.js";
import type { ToastAction, ToastType } from "../../../components/GlobalToast.js";
import type { EnqueueMutationInput, OfflineMutation } from "../../../services/offline/types.js";

/**
 * Минимальный честный in-memory IDBFactory для тестирования реальных транзакций idbQueryPersister
 * (open, onupgradeneeded, createObjectStore, transaction, objectStore, put, getAll, delete, clear).
 */
function createInMemoryIdbFactory(
	seedRecords?: Array<unknown>,
): { readonly factory: MinimalIdbFactory; readonly stores: Map<string, Map<string, unknown>> } {
	const stores = new Map<string, Map<string, unknown>>();
	if (seedRecords) {
		const initialStore = new Map<string, unknown>();
		for (let i = 0; i < seedRecords.length; i++) {
			const rec = seedRecords[i];
			const key =
				typeof rec === "object" && rec !== null && "queryHash" in rec
					? String(Reflect.get(rec, "queryHash"))
					: `corrupt-${i}`;
			initialStore.set(key, rec);
		}
		stores.set(QUERY_CACHE_STORE_NAME, initialStore);
	}

	const makeRequest = <T>(exec: () => T): MinimalIdbRequest<T> => {
		let resultValue: T | undefined = undefined;
		let errorValue: { readonly message: string } | null = null;
		const reqObj: MinimalIdbRequest<T> & {
			result: T;
			error: { readonly message: string } | null;
		} = {
			get result(): T {
				return resultValue as T;
			},
			set result(val: T) {
				resultValue = val;
			},
			get error(): { readonly message: string } | null {
				return errorValue;
			},
			set error(val: { readonly message: string } | null) {
				errorValue = val;
			},
			onsuccess: null,
			onerror: null,
		};
		queueMicrotask(() => {
			try {
				resultValue = exec();
				if (reqObj.onsuccess) {
					Reflect.apply(reqObj.onsuccess, reqObj, []);
				}
			} catch (err: unknown) {
				errorValue = { message: err instanceof Error ? err.message : String(err) };
				if (reqObj.onerror) {
					Reflect.apply(reqObj.onerror, reqObj, []);
				}
			}
		});
		return reqObj;
	};

	const factory: MinimalIdbFactory = {
		open: (_name: string, _version?: number): MinimalIdbOpenRequest => {
			const dbObj: MinimalIdbDatabase = {
				objectStoreNames: {
					contains: (name: string) => stores.has(name),
				},
				onversionchange: null,
				onclose: null,
				close: () => {
					// closed
				},
				createObjectStore: (name: string): MinimalIdbObjectStore => {
					if (!stores.has(name)) {
						stores.set(name, new Map());
					}
					const storeMap = stores.get(name) ?? new Map<string, unknown>();
					return {
						createIndex: () => ({}),
						put: (value: unknown) => makeRequest(() => value),
						getAll: () => makeRequest(() => Array.from(storeMap.values())),
						delete: (key: string) => makeRequest(() => storeMap.delete(key)),
						clear: () => makeRequest(() => storeMap.clear()),
					};
				},
				transaction: (storeName: string, _mode: IDBTransactionMode): MinimalIdbTransaction => {
					const txObj: MinimalIdbTransaction = {
						oncomplete: null,
						onerror: null,
						onabort: null,
						error: null,
						objectStore: (name: string): MinimalIdbObjectStore => {
							const storeMap = stores.get(name || storeName) ?? new Map<string, unknown>();
							stores.set(name || storeName, storeMap);
							return {
								put: (value: unknown) =>
									makeRequest(() => {
										const key =
											typeof value === "object" && value !== null && "queryHash" in value
												? String(Reflect.get(value, "queryHash"))
												: String(Date.now());
										storeMap.set(key, value);
										return key;
									}),
								getAll: () => makeRequest(() => Array.from(storeMap.values())),
								delete: (key: string) =>
									makeRequest(() => {
										storeMap.delete(key);
										return undefined;
									}),
								clear: () =>
									makeRequest(() => {
										storeMap.clear();
										return undefined;
									}),
							};
						},
					};
					queueMicrotask(() => {
						queueMicrotask(() => {
							if (txObj.oncomplete) {
								Reflect.apply(txObj.oncomplete, txObj, []);
							}
						});
					});
					return txObj;
				},
			};

			const openReq: MinimalIdbOpenRequest = {
				result: dbObj,
				error: null,
				onupgradeneeded: null,
				onsuccess: null,
				onerror: null,
				onblocked: null,
			};

			queueMicrotask(() => {
				if (!stores.has(QUERY_CACHE_STORE_NAME) && openReq.onupgradeneeded) {
					Reflect.apply(openReq.onupgradeneeded, openReq, []);
				}
				if (openReq.onsuccess) {
					Reflect.apply(openReq.onsuccess, openReq, []);
				}
			});

			return openReq;
		},
	};

	return {
		factory,
		stores,
	};
}

describe("F1-A clinicQueryKeys — Иерархия ключей и тенантная изоляция", () => {
	it("строит канонические ключи ['clinic', orgId, domain, ...] и изолирует клиники", () => {
		const bootA = clinicQueryKeys.bootstrap("org-a");
		const bootB = clinicQueryKeys.bootstrap("org-b");
		assert.deepStrictEqual(bootA, ["clinic", "org-a", "bootstrap"]);
		assert.deepStrictEqual(bootB, ["clinic", "org-b", "bootstrap"]);
		assert.notDeepStrictEqual(bootA, bootB);

		assert.deepStrictEqual(
			clinicQueryKeys.schedule.range("org-a", "2026-12-01", "2026-12-03"),
			["clinic", "org-a", "schedule", "range", { fromIso: "2026-12-01", toIso: "2026-12-03", doctorId: "all" }],
		);
		assert.deepStrictEqual(
			clinicQueryKeys.patients.detail("org-a", "pat-1"),
			["clinic", "org-a", "patients", "detail", "pat-1"],
		);
		assert.deepStrictEqual(
			clinicQueryKeys.patients.timeline("org-a", "pat-1"),
			["clinic", "org-a", "patients", "timeline", "pat-1"],
		);
		assert.deepStrictEqual(
			clinicQueryKeys.visit.detail("org-a", "vis-1"),
			["clinic", "org-a", "visit", "vis-1"],
		);
		assert.deepStrictEqual(
			clinicQueryKeys.visit.odontogram("org-a", "pat-1"),
			["clinic", "org-a", "odontogram", "pat-1"],
		);
		assert.deepStrictEqual(
			clinicQueryKeys.billing.patientLedger("org-a", "pat-1"),
			["clinic", "org-a", "billing", "ledger", "pat-1"],
		);
		assert.deepStrictEqual(
			clinicQueryKeys.billing.cashShift("org-a", "branch-1"),
			["clinic", "org-a", "billing", "shift", "branch-1"],
		);
		assert.deepStrictEqual(
			clinicQueryKeys.catalogs.services("org-a"),
			["clinic", "org-a", "catalog", "services"],
		);
		assert.deepStrictEqual(clinicQueryKeys.catalogs.icd10(), ["clinic", "static", "icd10"]);
		assert.deepStrictEqual(
			clinicQueryKeys.catalogs.templates("org-a"),
			["clinic", "org-a", "catalog", "templates"],
		);
	});

	it("разрешает персистенцию только для schedule.range, catalogs.* и bootstrap", () => {
		assert.strictEqual(
			isPersistableClinicQueryKey(clinicQueryKeys.bootstrap("org-1")),
			true,
		);
		assert.strictEqual(
			isPersistableClinicQueryKey(
				clinicQueryKeys.schedule.range("org-1", "2026-12-01", "2026-12-03"),
			),
			true,
		);
		assert.strictEqual(
			isPersistableClinicQueryKey(clinicQueryKeys.catalogs.services("org-1")),
			true,
		);
		assert.strictEqual(
			isPersistableClinicQueryKey(clinicQueryKeys.catalogs.icd10()),
			true,
		);
		assert.strictEqual(
			isPersistableClinicQueryKey(clinicQueryKeys.patients.detail("org-1", "pat-1")),
			false,
		);
		assert.strictEqual(
			isPersistableClinicQueryKey(clinicQueryKeys.billing.patientLedger("org-1", "pat-1")),
			false,
		);
		assert.strictEqual(
			isPersistableClinicQueryKey(clinicQueryKeys.bootstrap("unscoped_pending")),
			false,
		);
		assert.strictEqual(
			extractOrgIdFromClinicQueryKey(clinicQueryKeys.visit.detail("org-42", "v1")),
			"org-42",
		);
	});
});

describe("F1-A useClinicQuery & fetchClinicQueryData — Чтение с unwrapApiEnvelope и без тихих заглушек", () => {
	afterEach(() => {
		clearCachedAuthTokens();
		clearInMemoryStorageCache();
		denteQueryClient.clear();
	});

	it("разворачивает { data } конверт, валидирует Zod и ставит staffToken приоритетнее clinicToken", async () => {
		setCachedAuthTokens({ clinicToken: "clinic-t-1", staffToken: "staff-t-99" });
		let capturedHeaders: Headers | null = null;

		const schema = z.object({
			clinicName: z.string(),
			doctorsCount: z.number(),
		});

		const result = await fetchClinicQueryData({
			endpoint: "/api/bootstrap",
			responseSchema: schema,
			fetchFn: async (_input, init) => {
				capturedHeaders = new Headers(init?.headers);
				return new Response(
					JSON.stringify({ data: { clinicName: "Дента Плюс", doctorsCount: 3 } }),
					{ status: 200, headers: { "Content-Type": "application/json" } },
				);
			},
		});

		assert.deepStrictEqual(result, { clinicName: "Дента Плюс", doctorsCount: 3 });
		assert.strictEqual(capturedHeaders?.get("Authorization"), "Bearer staff-t-99");
		assert.strictEqual(capturedHeaders?.get("x-dente-staff-token"), "staff-t-99");
		assert.strictEqual(capturedHeaders?.get("x-dente-clinic-token"), "clinic-t-1");
		assert.strictEqual(capturedHeaders?.get("x-dente-admin-secret"), null);
	});

	it("бросает HttpResponseError при 403/500 и при битом контракте ответа", async () => {
		const schema = z.object({ items: z.array(z.string()) });

		await assert.rejects(
			() =>
				fetchClinicQueryData({
					endpoint: "/api/patients",
					responseSchema: schema,
					fetchFn: async () =>
						new Response(JSON.stringify({ message: "Нет доступа к разделу" }), {
							status: 403,
						}),
				}),
			(err: unknown) =>
				err instanceof HttpResponseError &&
				err.status === 403 &&
				err.message.includes("Нет доступа к разделу"),
		);

		await assert.rejects(
			() =>
				fetchClinicQueryData({
					endpoint: "/api/patients",
					responseSchema: schema,
					fetchFn: async () =>
						new Response(JSON.stringify({ data: { wrongField: true } }), {
							status: 200,
						}),
				}),
			(err: unknown) => err instanceof HttpResponseError && err.status === 200,
		);
	});

	it("хук useClinicQuery и useClinicMutation корректно рендерятся внутри DenteQueryClientProvider", () => {
		const patientSchema = z.object({ id: z.string(), fullName: z.string() });
		denteQueryClient.setQueryData(
			clinicQueryKeys.patients.detail("org-1", "p-1"),
			{ id: "p-1", fullName: "Смирнова Анна" },
		);

		function ProbeComponent() {
			const query = useClinicQuery({
				queryKey: clinicQueryKeys.patients.detail("org-1", "p-1"),
				endpoint: "/api/patients/p-1",
				responseSchema: patientSchema,
				enabled: false,
			});
			const mutation = useClinicMutation({
				endpoint: "/api/patients/p-1",
				method: "PATCH",
				responseSchema: patientSchema,
				invalidates: () => [clinicQueryKeys.patients.detail("org-1", "p-1")],
				offlinePolicy: "enqueue_outbox",
			});
			return React.createElement(
				"div",
				{ "data-pending": String(mutation.isPending) },
				query.data?.fullName ?? "empty",
			);
		}

		const html = renderToStaticMarkup(
			React.createElement(DenteQueryClientProvider, null, React.createElement(ProbeComponent)),
		);
		assert.ok(html.includes("Смирнова Анна"));
		assert.ok(html.includes('data-pending="false"'));
	});
});

describe("F1-A useClinicMutation & executeClinicMutation — Идемпотентность, Офлайн Outbox, 409 и Инвалидация", () => {
	it("использует один и тот же UUIDv7 Idempotency-Key на всех ретраях (502 -> 503 -> 200) и точечно инвалидирует кэш", async () => {
		const qc = new QueryClient();
		const targetKey = clinicQueryKeys.schedule.range("org-1", "2026-12-01", "2026-12-03");
		const unrelatedKey = clinicQueryKeys.catalogs.services("org-1");
		const otherOrgKey = clinicQueryKeys.schedule.range("org-2", "2026-12-01", "2026-12-03");

		qc.setQueryData(targetKey, [{ id: "appt-1" }]);
		qc.setQueryData(unrelatedKey, [{ id: "srv-1" }]);
		qc.setQueryData(otherOrgKey, [{ id: "appt-other" }]);

		const seenKeys: string[] = [];
		let callCount = 0;

		const outcome = await executeClinicMutation({
			queryClient: qc,
			input: { patientId: "pat-7", startsAt: "2026-12-01T10:00:00Z" },
			options: {
				endpoint: "/api/appointments",
				method: "POST",
				responseSchema: z.object({ id: z.string(), status: z.string() }),
				invalidates: () => [targetKey],
				offlinePolicy: "enqueue_outbox",
				retryDelaysMs: [0, 0],
				maxTransientRetries: 2,
				isOnlineFn: () => true,
				showToastFn: () => {},
				fetchFn: async (_input, init) => {
					callCount += 1;
					const hdrs = new Headers(init?.headers);
					const idem = hdrs.get("Idempotency-Key") ?? "";
					const xIdem = hdrs.get("X-Idempotency-Key") ?? "";
					assert.strictEqual(idem, xIdem);
					assert.ok(isUuidV7(idem), `Expected UUIDv7, got: ${idem}`);
					seenKeys.push(idem);

					if (callCount === 1) return new Response("Bad Gateway", { status: 502 });
					if (callCount === 2) return new Response("Unavailable", { status: 503 });
					return new Response(
						JSON.stringify({ data: { id: "appt-new", status: "scheduled" } }),
						{ status: 201 },
					);
				},
			},
		});

		assert.strictEqual(callCount, 3);
		assert.strictEqual(seenKeys.length, 3);
		assert.strictEqual(seenKeys[0], seenKeys[1]);
		assert.strictEqual(seenKeys[1], seenKeys[2]);
		assert.strictEqual(outcome.status, "synced");
		if (outcome.status === "synced") {
			assert.strictEqual(outcome.data.id, "appt-new");
			assert.strictEqual(outcome.idempotencyKey, seenKeys[0]);
		}

		assert.strictEqual(qc.getQueryState(targetKey)?.isInvalidated, true);
		assert.strictEqual(qc.getQueryState(unrelatedKey)?.isInvalidated, false);
		assert.strictEqual(qc.getQueryState(otherOrgKey)?.isInvalidated, false);
	});

	it("при navigator.onLine === false и enqueue_outbox кладёт мутацию в Единый Outbox с понятным русским описанием без дев-жаргона", async () => {
		const qc = new QueryClient();
		const queuedEntries: Array<EnqueueMutationInput<unknown>> = [];
		const toasts: Array<{ text: string; type: ToastType; action?: ToastAction | undefined }> = [];
		let fetchCalled = false;

		const outcome = await executeClinicMutation({
			queryClient: qc,
			input: { tooth: 36, status: "caries" },
			options: {
				endpoint: "/api/odontogram/batch",
				method: "POST",
				responseSchema: z.object({ ok: z.boolean() }),
				invalidates: () => [clinicQueryKeys.visit.odontogram("org-1", "pat-1")],
				offlinePolicy: "enqueue_outbox",
				entitySummaryForDoctor: () => ({
					title: "Обновление зубной формулы (зуб 36)",
					patientName: "Иванова М.П.",
				}),
				outboxMeta: () => ({
					entityType: "odontogram",
					entityId: "pat-1",
					organizationId: "org-1",
					action: "update",
				}),
				isOnlineFn: () => false,
				fetchFn: async () => {
					fetchCalled = true;
					return new Response("{}", { status: 200 });
				},
				enqueueOutboxFn: async (entry) => {
					queuedEntries.push(entry);
					return {
						mutationId: entry.mutationId ?? "mut-1",
						idempotencyKey: entry.idempotencyKey ?? "idem-1",
						entityType: entry.entityType,
						entityId: entry.entityId,
						action: entry.action ?? "update",
						endpoint: entry.endpoint,
						payload: entry.payload,
						timestamp: new Date().toISOString(),
						timestampMs: Date.now(),
						organizationId: entry.organizationId,
						status: "pending",
						retryCount: 0,
					} satisfies OfflineMutation<unknown>;
				},
				showToastFn: (text, type = "info", _dur, action) => {
					toasts.push({ text, type, action });
				},
			},
		});

		assert.strictEqual(fetchCalled, false);
		assert.strictEqual(outcome.status, "queued_offline");
		assert.strictEqual(queuedEntries.length, 1);
		const queued = queuedEntries[0];
		assert.ok(queued);
		assert.ok(isUuidV7(queued.idempotencyKey ?? ""));
		assert.strictEqual(queued.mutationId, queued.idempotencyKey);
		assert.strictEqual(queued.organizationId, "org-1");

		assert.strictEqual(toasts.length, 1);
		const toastText = toasts[0]?.text ?? "";
		assert.ok(toastText.includes("Обновление зубной формулы (зуб 36)"));
		assert.ok(toastText.includes("Иванова М.П."));
		for (const forbidden of ["CRDT", "Lamport", "IndexedDB", "UUID", "Outbox"]) {
			assert.strictEqual(
				toastText.toLowerCase().includes(forbidden.toLowerCase()),
				false,
				`Forbidden dev jargon in toast: ${forbidden}`,
			);
		}
	});

	it("при 409 Conflict бросает Conflict409Error с serverEntity/serverUpdatedAt и при 500 повторяет из тоста с тем же ключом", async () => {
		const qc = new QueryClient();
		const toasts: Array<{ text: string; type: ToastType; action?: ToastAction | undefined }> = [];
		let conflictCaught: Conflict409Error | null = null;

		await assert.rejects(
			() =>
				executeClinicMutation({
					queryClient: qc,
					input: { diaryText: "Моя запись" },
					options: {
						endpoint: "/api/visits/v-1/diary",
						method: "PUT",
						responseSchema: z.object({ saved: z.boolean() }),
						invalidates: () => [],
						offlinePolicy: "enqueue_outbox",
						isOnlineFn: () => true,
						onConflict409: (err) => {
							conflictCaught = err;
						},
						showToastFn: (text, type = "info", _dur, action) => {
							toasts.push({ text, type, action });
						},
						fetchFn: async () =>
							new Response(
								JSON.stringify({
									message: "Дневник уже обновлён коллегой",
									serverEntity: { diaryText: "Запись коллеги" },
									serverUpdatedAt: "2026-12-01T14:22:00Z",
								}),
								{ status: 409 },
							),
					},
				}),
			(err: unknown) =>
				err instanceof Conflict409Error &&
				err.status === 409 &&
				err.serverUpdatedAt === "2026-12-01T14:22:00Z",
		);

		assert.ok(conflictCaught !== null);
		const caught: Conflict409Error = conflictCaught;
		assert.deepStrictEqual(caught.serverEntity, {
			diaryText: "Запись коллеги",
		});
		assert.strictEqual(toasts[0]?.type, "warning");

		// Проверка: при 500 + ручном нажатии "Повторить" в тосте уходит ТОТ ЖЕ Idempotency-Key
		const retryToasts: Array<{ action?: ToastAction | undefined }> = [];
		const keysSentOnRetry: string[] = [];
		let attemptNo = 0;

		const runMutation = (fixedKey: string): Promise<unknown> =>
			executeClinicMutation({
				queryClient: qc,
				input: { amountKopecks: 150000 },
				idempotencyKey: fixedKey,
				onRetryWithSameKey: () => {
					void runMutation(fixedKey);
				},
				options: {
					endpoint: "/api/cashbox/pay",
					method: "POST",
					responseSchema: z.object({ receiptId: z.string() }),
					invalidates: () => [],
					offlinePolicy: "online_only_with_retry_toast",
					maxTransientRetries: 0,
					isOnlineFn: () => true,
					showToastFn: (_text, _type, _dur, action) => {
						retryToasts.push({ action });
					},
					fetchFn: async (_input, init) => {
						attemptNo += 1;
						keysSentOnRetry.push(new Headers(init?.headers).get("Idempotency-Key") ?? "");
						if (attemptNo === 1) {
							return new Response(JSON.stringify({ message: "Сбой кассы" }), { status: 500 });
						}
						return new Response(JSON.stringify({ data: { receiptId: "rcpt-1" } }), {
							status: 200,
						});
					},
				},
			});

		await assert.rejects(
			() => runMutation("0194f3a1-1234-7abc-8def-0123456789ab"),
			(err: unknown) => err instanceof HttpResponseError && err.status === 500,
		);
		const retryAction = retryToasts[0]?.action;
		assert.ok(retryAction);
		assert.strictEqual(retryAction.label, "Повторить");
		retryAction.onAction();
		await new Promise((r) => setTimeout(r, 15));

			assert.deepStrictEqual(keysSentOnRetry, [
			"0194f3a1-1234-7abc-8def-0123456789ab",
			"0194f3a1-1234-7abc-8def-0123456789ab",
		]);
	});

	it("при navigator.onLine === false и online_only_with_retry_toast НЕ пишет в Outbox, а бросает ошибку и даёт тост Повторить", async () => {
		const qc = new QueryClient();
		let outboxCalled = false;
		const toasts: Array<{ text: string; type: ToastType; action?: ToastAction | undefined }> = [];

		await assert.rejects(
			() =>
				executeClinicMutation({
					queryClient: qc,
					input: { shiftId: "sh-1" },
					options: {
						endpoint: "/api/cashbox/shift/close",
						method: "POST",
						responseSchema: z.object({ closed: z.boolean() }),
						invalidates: () => [],
						offlinePolicy: "online_only_with_retry_toast",
						isOnlineFn: () => false,
						enqueueOutboxFn: async (entry) => {
							outboxCalled = true;
							return {
								mutationId: entry.mutationId ?? "x",
								entityType: entry.entityType,
								entityId: entry.entityId,
								action: "create",
								payload: entry.payload,
								timestamp: new Date().toISOString(),
								timestampMs: Date.now(),
								status: "pending",
								retryCount: 0,
							};
						},
						showToastFn: (text, type = "info", _dur, action) => {
							toasts.push({ text, type, action });
						},
					},
				}),
			(err: unknown) => err instanceof HttpResponseError && err.status === 0,
		);

		assert.strictEqual(outboxCalled, false);
		assert.strictEqual(toasts[0]?.type, "error");
		assert.ok(toasts[0]?.text.includes("Нет подключения к сети"));
	});
});

describe("F1-A idbQueryPersister & queryClient — Персистенция schedule/catalogs/bootstrap и изоляция при смене клиники", () => {
	it("сохраняет в IDB только разрешённые ключи, переживает битый/просроченный кэш и чистит по orgId", async () => {
		const now = 1_700_000_000_000;
		const corruptAndExpiredSeed = [
			"corrupted-string-entry",
			{ queryHash: "expired-hash", queryKey: clinicQueryKeys.bootstrap("org-1"), orgId: "org-1", data: { stale: true }, dataUpdatedAt: now - 99_999_999, expiresAt: now - 1000 },
		];
		const { factory } = createInMemoryIdbFactory(corruptAndExpiredSeed);

		const persister = createIdbQueryPersister({
			idbFactory: factory,
			debounceMs: 0,
			nowFn: () => now,
		});

		const sourceClient = new QueryClient();
		sourceClient.setQueryData(clinicQueryKeys.bootstrap("org-1"), { clinic: "A" });
		sourceClient.setQueryData(
			clinicQueryKeys.schedule.range("org-1", "2026-12-01", "2026-12-03"),
			[{ id: "slot-1" }],
		);
		sourceClient.setQueryData(clinicQueryKeys.catalogs.services("org-1"), [{ code: "A16" }]);
		sourceClient.setQueryData(clinicQueryKeys.bootstrap("org-2"), { clinic: "B" });
		// Неперсистируемый ключ (ПДн пациента) не должен попасть в IDB
		sourceClient.setQueryData(clinicQueryKeys.patients.detail("org-1", "p-1"), {
			fullName: "Секретный Пациент",
		});

		const savedCount = await persister.persistClient(sourceClient);
		assert.strictEqual(savedCount, 4);

		// Восстанавливаем в свежий QueryClient
		const restoredClient = new QueryClient();
		const restoredCount = await persister.restoreClient(restoredClient);
		assert.strictEqual(restoredCount, 4);
		assert.deepStrictEqual(
			restoredClient.getQueryData(clinicQueryKeys.bootstrap("org-1")),
			{ clinic: "A" },
		);
		assert.deepStrictEqual(
			restoredClient.getQueryData(
				clinicQueryKeys.schedule.range("org-1", "2026-12-01", "2026-12-03"),
			),
			[{ id: "slot-1" }],
		);
		assert.strictEqual(
			restoredClient.getQueryData(clinicQueryKeys.patients.detail("org-1", "p-1")),
			undefined,
		);

		// Смена / выход из клиники org-1: удаляет только org-1, оставляя org-2
		await clearClinicQueryCache("org-1", restoredClient, persister);
		assert.strictEqual(restoredClient.getQueryData(clinicQueryKeys.bootstrap("org-1")), undefined);
		assert.deepStrictEqual(
			restoredClient.getQueryData(clinicQueryKeys.bootstrap("org-2")),
			{ clinic: "B" },
		);

		const thirdClient = new QueryClient();
		await persister.restoreClient(thirdClient);
		assert.strictEqual(thirdClient.getQueryData(clinicQueryKeys.bootstrap("org-1")), undefined);
		assert.deepStrictEqual(
			thirdClient.getQueryData(clinicQueryKeys.bootstrap("org-2")),
			{ clinic: "B" },
		);

		persister.close();
	});

	it("безопасно работает при недоступном IDB-хранилище (пустой кэш / SSR fallback)", async () => {
		const persister = createIdbQueryPersister({ idbFactory: null, debounceMs: 0 });
		const qc = new QueryClient();
		const restoredEmpty = await persister.restoreClient(qc);
		assert.strictEqual(restoredEmpty, 0);

		qc.setQueryData(clinicQueryKeys.catalogs.icd10(), [{ code: "K02.1" }]);
		const persisted = await persister.persistClient(qc);
		assert.strictEqual(persisted, 1);

		const qc2 = new QueryClient();
		const restoredMem = await persister.restoreClient(qc2);
		assert.strictEqual(restoredMem, 1);
		assert.deepStrictEqual(qc2.getQueryData(clinicQueryKeys.catalogs.icd10()), [
			{ code: "K02.1" },
		]);
		persister.close();
	});
});

describe("F1-A apiAuthFetch — Zero localStorage в hot-path, reuse Idempotency-Key и fetchApiJson", () => {
	it("не дёргает localStorage.getItem в hot-path, ставит staffToken первым и переиспользует Idempotency-Key на ретрае", async () => {
		const win = (globalThis as { window?: Record<string, unknown> }).window ?? {};
		const prevWin = (globalThis as { window?: Record<string, unknown> }).window;
		const prevFetch = win.fetch;
		const prevLocation = win.location;
		const prevLocalStorage = win.localStorage;

		let getItemCallsDuringFetch = 0;
		let countingEnabled = false;
		const storageMap = new Map<string, string>([
			["dente_clinic_token", "clinic-tok-a"],
			["dente_staff_token", "staff-tok-z"],
		]);

		const capturedRequests: Array<{ headers: Headers }> = [];
		let attempt = 0;

		const testWindow: Record<string, unknown> = {
			...win,
			location: { origin: "https://crm.local", protocol: "https:", hostname: "crm.local", search: "" },
			localStorage: {
				getItem: (k: string) => {
					if (countingEnabled) getItemCallsDuringFetch += 1;
					return storageMap.get(k) ?? null;
				},
				setItem: (k: string, v: string) => storageMap.set(k, v),
				removeItem: (k: string) => storageMap.delete(k),
			},
			addEventListener: () => {},
			removeEventListener: () => {},
			fetch: async (_input: RequestInfo | URL, init?: RequestInit) => {
				attempt += 1;
				capturedRequests.push({ headers: new Headers(init?.headers) });
				if (attempt === 1) {
					return new Response("Gateway Timeout", { status: 504 });
				}
				return new Response(JSON.stringify({ data: { ok: true } }), { status: 200 });
			},
		};
		delete testWindow.__denteApiAuthFetchInstalled;
		(globalThis as { window?: Record<string, unknown> }).window = testWindow;

		try {
			clearInMemoryStorageCache();
			safeLocalStorageSetItem("dente_clinic_token", "clinic-tok-a", true);
			safeLocalStorageSetItem("dente_staff_token", "staff-tok-z", true);
			syncAuthTokensFromStorage();
			installApiAuthFetch();

			countingEnabled = true;
			const data = await fetchApiJson(
				"/api/visits",
				z.object({ ok: z.boolean() }),
				{
					method: "POST",
					headers: { "Content-Type": "application/json" },
					body: JSON.stringify({ patientId: "p-1" }),
				},
			);

			assert.deepStrictEqual(data, { ok: true });
			assert.strictEqual(getItemCallsDuringFetch, 0);
			assert.strictEqual(capturedRequests.length, 2);

			const firstHeaders = capturedRequests[0]?.headers;
			const secondHeaders = capturedRequests[1]?.headers;
			assert.strictEqual(firstHeaders?.get("Authorization"), "Bearer staff-tok-z");
			assert.strictEqual(firstHeaders?.get("x-dente-admin-secret"), null);
			assert.strictEqual(
				firstHeaders?.get("Idempotency-Key"),
				secondHeaders?.get("Idempotency-Key"),
			);
			assert.ok(isUuidV7(firstHeaders?.get("Idempotency-Key") ?? ""));
		} finally {
			clearCachedAuthTokens();
			safeLocalStorageRemoveItem("dente_clinic_token");
			safeLocalStorageRemoveItem("dente_staff_token");
			clearInMemoryStorageCache();
			if (prevWin) {
				prevWin.fetch = prevFetch;
				prevWin.location = prevLocation;
				prevWin.localStorage = prevLocalStorage;
				delete prevWin.__denteApiAuthFetchInstalled;
				(globalThis as { window?: Record<string, unknown> }).window = prevWin;
			}
		}
	});
});
