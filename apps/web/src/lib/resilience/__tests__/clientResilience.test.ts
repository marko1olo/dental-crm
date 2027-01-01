/**
 * DENTE CRM — Infallible Client Resilience Test Suite
 *
 * Verifies:
 * 1. Resilient Fetch Wrapper (delays, jitter, 502/503/504 and TypeError retries)
 * 2. Automatic UUIDv7 Idempotency Key injection on mutating methods (POST, PUT, PATCH, DELETE)
 * 3. Circuit Breaker failure threshold (5 failures -> trips to offline-cache -> auto-recovers)
 * 4. Optimistic State Rollback for Schedule Moves, Odontogram Tooth Toggles, and Visit Notes Autosave
 * 5. Clinical Error Boundary mounting, graceful fallback, retry, and draft recovery
 */

import assert from "node:assert/strict";
import { describe, it, beforeEach, afterEach } from "node:test";
import React, { createElement, Component } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { isUuidV7 } from "@dental/shared";
import {
	resilientFetch,
	CircuitBreaker,
	globalCircuitBreaker,
	isTransientNetworkFailure,
	isMutatingMethod,
	ensureIdempotencyHeader,
	calculateBackoffWithJitter,
	IDEMPOTENCY_HEADER,
	CIRCUIT_BREAKER_FAILURE_THRESHOLD,
} from "../apiClientResilience";
import {
	executeOptimisticMutation,
	guardScheduleAppointmentMove,
	guardOdontogramToothToggle,
	guardVisitNotesAutosave,
} from "../optimisticStateGuard";
import { ClinicalErrorBoundary } from "../../../components/common/ClinicalErrorBoundary";
import { useAppStore } from "../../../store/appStore";
import { useVisitStore } from "../../../store/visitStore";
import {
	loadStoredTeethData,
	saveStoredTeethData,
	clearStoredTeethData,
} from "../../../components/odontogram/odontogramStorage";
import {
	loadVisitDraftSync,
	saveVisitDraftDebounced,
	deleteVisitDraft,
} from "../../../services/offline/offlineStorage";
import { clearInMemoryStorageCache } from "../../../lib/safeLocalStorage";

describe("Client Resilience: Resilient Fetch & Circuit Breaker", () => {
	beforeEach(() => {
		globalCircuitBreaker.reset();
	});

	it("1. Identifies mutating HTTP methods correctly", () => {
		assert.equal(isMutatingMethod("POST"), true);
		assert.equal(isMutatingMethod("put"), true);
		assert.equal(isMutatingMethod("PATCH"), true);
		assert.equal(isMutatingMethod("delete"), true);
		assert.equal(isMutatingMethod("GET"), false);
		assert.equal(isMutatingMethod("HEAD"), false);
		assert.equal(isMutatingMethod("OPTIONS"), false);
	});

	it("2. Injects RFC 9562 UUIDv7 X-Idempotency-Key on mutating methods only", () => {
		// Mutating: POST
		const postHeaders = ensureIdempotencyHeader(undefined, "POST");
		const key = postHeaders.get(IDEMPOTENCY_HEADER);
		assert.ok(key, "X-Idempotency-Key must be injected on POST");
		assert.equal(isUuidV7(key), true, `Key ${key} must be valid UUIDv7`);

		// Non-mutating: GET
		const getHeaders = ensureIdempotencyHeader(undefined, "GET");
		assert.equal(getHeaders.get(IDEMPOTENCY_HEADER), null, "X-Idempotency-Key must NOT be injected on GET");

		// Preserves custom idempotency key if provided
		const customHeaders = ensureIdempotencyHeader({ "X-Idempotency-Key": "custom-key-123" }, "POST");
		assert.equal(customHeaders.get(IDEMPOTENCY_HEADER), "custom-key-123");
	});

	it("3. Detects transient network failures (TypeError, 502, 503, 504)", () => {
		assert.equal(isTransientNetworkFailure(new TypeError("Failed to fetch")), true);
		assert.equal(isTransientNetworkFailure(new Error("NetworkError when attempting to fetch resource")), true);
		assert.equal(isTransientNetworkFailure(null, 502), true);
		assert.equal(isTransientNetworkFailure(null, 503), true);
		assert.equal(isTransientNetworkFailure(null, 504), true);

		// Non-transient errors must NOT be marked transient
		assert.equal(isTransientNetworkFailure(null, 400), false);
		assert.equal(isTransientNetworkFailure(null, 401), false);
		assert.equal(isTransientNetworkFailure(null, 403), false);
		assert.equal(isTransientNetworkFailure(null, 404), false);
		assert.equal(isTransientNetworkFailure(null, 409), false);
	});

	it("4. Exponential backoff with jitter calculates delays within safe bounds", () => {
		const delay0 = calculateBackoffWithJitter(0, [200, 600, 1800], false);
		const delay1 = calculateBackoffWithJitter(1, [200, 600, 1800], false);
		const delay2 = calculateBackoffWithJitter(2, [200, 600, 1800], false);

		assert.equal(delay0, 200);
		assert.equal(delay1, 600);
		assert.equal(delay2, 1800);

		// Jittered delay must stay within ±25% bounds
		for (let i = 0; i < 20; i++) {
			const jittered = calculateBackoffWithJitter(0, [200, 600, 1800], true);
			assert.ok(jittered >= 150 && jittered <= 250, `Jittered delay ${jittered} outside bounds`);
		}
	});

	it("5. Retries on transient 503 error and succeeds on subsequent attempt", async () => {
		let attempts = 0;
		const mockFetch = async () => {
			attempts++;
			if (attempts === 1) {
				return new Response("Service Unavailable", { status: 503 });
			}
			return new Response(JSON.stringify({ ok: true }), {
				status: 200,
				headers: { "Content-Type": "application/json" },
			});
		};

		const res = await resilientFetch(
			"/api/test-resilience",
			{ method: "POST" },
			{
				fetchFn: mockFetch as unknown as typeof fetch,
				retryDelays: [10, 20, 30],
				applyJitter: false,
			},
		);

		assert.equal(attempts, 2, "Must succeed on second attempt");
		assert.equal(res.status, 200);
	});

	it("6. Circuit Breaker trips to 'offline-cache' after 5 consecutive failures and recovers on success", () => {
		const cb = new CircuitBreaker();
		assert.equal(cb.getState(), "closed");
		assert.equal(cb.canExecute(), true);

		for (let i = 1; i <= CIRCUIT_BREAKER_FAILURE_THRESHOLD - 1; i++) {
			cb.recordFailure("network error");
			assert.equal(cb.getState(), "closed");
		}

		// 5th failure trips the circuit
		cb.recordFailure("network error");
		assert.equal(cb.getState(), "offline-cache");

		// Next successful probe recovers the circuit
		cb.recordSuccess();
		assert.equal(cb.getState(), "closed");
		assert.equal(cb.getStatus().consecutiveFailures, 0);
	});
});

describe("Client Resilience: Optimistic State Guard & Rollbacks", () => {
	const testPatientId = "patient-resilience-001";
	const testVisitId = "visit-resilience-002";
	const testAppointmentId = "appt-resilience-003";

	beforeEach(() => {
		clearStoredTeethData(testPatientId);
		useVisitStore.setState({
			visitNoteForm: {
				complaint: "Начальная жалоба",
				anamnesis: "",
				objectiveStatus: "",
				diagnosis: "K02.1",
				treatmentPlan: "",
			},
			serverDraftSyncState: "idle",
		});
		useAppStore.setState({
			dashboard: {
				appointments: [
					{
						id: testAppointmentId,
						organizationId: "org-1",
						patientId: testPatientId,
						doctorUserId: "doc-1",
						chairId: "chair-1",
						startsAt: "2026-09-28T10:00:00.000Z",
						endsAt: "2026-09-28T10:30:00.000Z",
						status: "planned",
						reason: "Консультация",
						comment: null,
					},
				],
			} as any,
		});
	});

	afterEach(async () => {
		clearStoredTeethData(testPatientId);
		await deleteVisitDraft(testVisitId);
		await deleteVisitDraft(testVisitId, "org-a");
		await deleteVisitDraft(testVisitId, "org-b");
		clearInMemoryStorageCache();
	});

	it("1. executeOptimisticMutation updates state immediately and rolls back cleanly on failure", async () => {
		let stateValue = 100;
		const result = await executeOptimisticMutation<number, string>({
			captureSnapshot: () => stateValue,
			applyOptimistic: () => {
				stateValue = 200;
			},
			mutation: async () => {
				throw new Error("Network timeout");
			},
			rollback: (snapshot) => {
				stateValue = snapshot;
			},
			notifyDoctor: false,
		});

		assert.equal(result.success, false);
		assert.equal(result.rolledBack, true);
		assert.equal(stateValue, 100, "State must be reverted to pre-mutation snapshot");
	});

	it("2. guardScheduleAppointmentMove rolls back appointment when network fails", async () => {
		const result = await guardScheduleAppointmentMove({
			appointmentId: testAppointmentId,
			newStartsAt: "2026-09-28T14:00:00.000Z",
			newEndsAt: "2026-09-28T14:30:00.000Z",
			newChairId: "chair-9",
			mutation: async () => {
				throw new Error("Server 500 error");
			},
		});

		assert.equal(result.success, false);
		assert.equal(result.rolledBack, true);

		const restoredAppt = useAppStore
			.getState()
			.dashboard?.appointments?.find((a) => a.id === testAppointmentId);
		assert.equal(restoredAppt?.startsAt, "2026-09-28T10:00:00.000Z");
		assert.equal(restoredAppt?.chairId, "chair-1");
	});

	it("3. guardOdontogramToothToggle rolls back tooth state in cache and memory on network failure", async () => {
		// Initialize healthy tooth 16
		saveStoredTeethData(testPatientId, [{ toothNumber: 16, state: "Healthy" }]);

		const result = await guardOdontogramToothToggle({
			patientId: testPatientId,
			toothNumber: 16,
			updatedTooth: { state: "Caries", surfaces: ["O"] },
			mutation: async () => {
				throw new TypeError("Failed to fetch");
			},
		});

		assert.equal(result.success, false);
		assert.equal(result.rolledBack, true);

		const teethAfterRollback = loadStoredTeethData(testPatientId);
		const tooth16 = teethAfterRollback?.find((t) => t.toothNumber === 16);
		assert.equal(tooth16?.state, "Healthy", "Tooth 16 must roll back to Healthy");
	});

	it("4. guardVisitNotesAutosave preserves doctor keystrokes in L1 RAM / offline cache on failure", async () => {
		const newForm = {
			complaint: "Новая жалоба: острая боль 3.6",
			diagnosis: "K04.0 Пульпит",
		};

		const result = await guardVisitNotesAutosave({
			visitId: testVisitId,
			newForm,
			mutation: async () => {
				throw new Error("Connection dropped");
			},
		});

		assert.equal(result.success, false);
		assert.equal(result.rolledBack, true);

		// Keystrokes must NOT be erased!
		const storeForm = useVisitStore.getState().visitNoteForm;
		assert.equal(storeForm.complaint, "Новая жалоба: острая боль 3.6");
		assert.equal(storeForm.diagnosis, "K04.0 Пульпит");

		// L1 RAM debounced draft must be present
		const draft = loadVisitDraftSync(testVisitId);
		assert.ok(draft, "Draft must persist in offline storage");
		assert.equal((draft?.data as any)?.complaint, "Новая жалоба: острая боль 3.6");
		assert.notEqual(draft?.organizationId, "org-default", "Draft must not use hardcoded org-default scope");
		assert.equal(draft?.draftKey.includes("org-default"), false, "Draft key must never contain org-default");
	});

	it("4b. guardVisitNotesAutosave isolates drafts between org-a and org-b and follows active org scope", async () => {
		const prevLs = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
		const prevWin = Object.getOwnPropertyDescriptor(globalThis, "window");
		const map = new Map<string, string>();
		const ls: Storage = {
			get length() { return map.size; },
			key: (i: number) => Array.from(map.keys())[i] ?? null,
			getItem: (k: string) => map.get(k) ?? null,
			setItem: (k: string, v: string) => { map.set(k, String(v)); },
			removeItem: (k: string) => { map.delete(k); },
			clear: () => { map.clear(); },
		};
		Object.defineProperty(globalThis, "localStorage", { value: ls, configurable: true, writable: true });
		Object.defineProperty(globalThis, "window", { value: { localStorage: ls }, configurable: true, writable: true });

		try {
			// Implicit org scope resolves from active localStorage organization (never org-default)
			ls.setItem("dente_organization_id", "org-a");
			clearInMemoryStorageCache();
			await guardVisitNotesAutosave({
				visitId: testVisitId,
				newForm: { complaint: "Черновик клиники A" },
				mutation: async () => { throw new Error("Offline A"); },
			});
			const draftAImplicit = loadVisitDraftSync<{ complaint: string }>(testVisitId);
			assert.equal(draftAImplicit?.organizationId, "org-a");
			assert.equal(draftAImplicit?.draftKey, `dente_diary_draft:org-a:${testVisitId}`);
			assert.equal(draftAImplicit?.data?.complaint, "Черновик клиники A");

			// Switch active org to org-b: must NOT see org-a draft
			ls.setItem("dente_organization_id", "org-b");
			clearInMemoryStorageCache();
			assert.equal(loadVisitDraftSync(testVisitId), null, "org-b must never read org-a draft");

			// Save org-b draft for the same visitId: must NOT overwrite org-a draft
			await guardVisitNotesAutosave({
				visitId: testVisitId,
				organizationId: "org-b",
				newForm: { complaint: "Черновик клиники B" },
				mutation: async () => { throw new Error("Offline B"); },
			});
			assert.equal(loadVisitDraftSync<{ complaint: string }>(testVisitId, "org-a")?.data?.complaint, "Черновик клиники A");
			assert.equal(loadVisitDraftSync<{ complaint: string }>(testVisitId, "org-b")?.data?.complaint, "Черновик клиники B");
			assert.equal(loadVisitDraftSync(testVisitId, "org-default"), null, "No draft may leak into org-default");

			// Org switch during in-flight mutation must roll back into the original captured org (org-a)
			ls.setItem("dente_organization_id", "org-a");
			clearInMemoryStorageCache();
			await guardVisitNotesAutosave({
				visitId: testVisitId,
				newForm: { complaint: "До переключения клиники" },
				mutation: async () => {
					ls.setItem("dente_organization_id", "org-b");
					clearInMemoryStorageCache();
					throw new Error("Drop after org switch");
				},
			});
			assert.equal(loadVisitDraftSync<{ complaint: string }>(testVisitId, "org-a")?.data?.complaint, "До переключения клиники");
			assert.equal(loadVisitDraftSync<{ complaint: string }>(testVisitId, "org-b")?.data?.complaint, "Черновик клиники B");
		} finally {
			clearInMemoryStorageCache();
			if (prevLs) Object.defineProperty(globalThis, "localStorage", prevLs);
			else Reflect.deleteProperty(globalThis, "localStorage");
			if (prevWin) Object.defineProperty(globalThis, "window", prevWin);
			else Reflect.deleteProperty(globalThis, "window");
		}
	});

	it("5. executeOptimisticMutation reports rolledBack: false when rollback throws and handles snapshot errors honestly", async () => {
		const rollbackFailed = await executeOptimisticMutation<number, string>({
			captureSnapshot: () => 42,
			applyOptimistic: () => {},
			mutation: async () => {
				throw new Error("API 500");
			},
			rollback: () => {
				throw new Error("Rollback store failure");
			},
			notifyDoctor: false,
		});
		assert.equal(rollbackFailed.success, false);
		assert.equal(rollbackFailed.rolledBack, false);

		const snapFailedMutationOk = await executeOptimisticMutation<number, string>({
			captureSnapshot: () => {
				throw new Error("Snapshot clone failed");
			},
			applyOptimistic: () => {},
			mutation: async () => "remote-ok",
			rollback: () => {},
			notifyDoctor: false,
		});
		assert.equal(snapFailedMutationOk.success, true);
		assert.equal(snapFailedMutationOk.result, "remote-ok");
		assert.equal(snapFailedMutationOk.rolledBack, false);

		const snapFailedMutationErr = await executeOptimisticMutation<number, string>({
			captureSnapshot: () => {
				throw new Error("Snapshot clone failed");
			},
			applyOptimistic: () => {},
			mutation: async () => {
				throw new Error("Remote down");
			},
			rollback: () => {},
			notifyDoctor: false,
		});
		assert.equal(snapFailedMutationErr.success, false);
		assert.equal(snapFailedMutationErr.rolledBack, false);
	});
});

describe("Client Resilience: Clinical Error Boundary", () => {
	it("1. Renders children cleanly when no errors occur", () => {
		function SafeChild() {
			return createElement("div", { className: "safe-content" }, "Clinical Content Normal");
		}

		const html = renderToStaticMarkup(
			createElement(
				ClinicalErrorBoundary,
				{ workspaceName: "Приём 043/у", workspaceKey: "visit" },
				createElement(SafeChild),
			),
		);

		assert.ok(html.includes("Clinical Content Normal"));
		assert.ok(!html.includes("Не удалось открыть"));
	});

	it("2. Catches rendering crash, renders recovery card, and offers 1-click recovery actions", () => {
		const boundary = new ClinicalErrorBoundary({
			workspaceName: "Зубная формула",
			workspaceKey: "visit",
			children: createElement("div", null, "Child"),
		});

		const derived = ClinicalErrorBoundary.getDerivedStateFromError(
			new Error("Simulated rendering exception in Odontogram surface"),
		);
		boundary.state = {
			...boundary.state,
			...derived,
			occurredAt: new Date(),
		};

		const rendered = boundary.render() as React.ReactElement;
		const html = renderToStaticMarkup(rendered);

		assert.ok(html.includes("Не удалось открыть «Зубная формула»"), "Must render recovery header");
		assert.ok(html.includes("Повторить"), "Must include retry button");
		assert.ok(
			html.includes("Восстановить черновик"),
			"Must include compact draft recovery button",
		);
		assert.ok(
			html.includes("При отображении раздела произошёл сбой."),
			"Must honestly report render failure without false zero-loss claims",
		);
		assert.equal(html.includes("Все данные и черновик остались в браузере"), false);
		assert.equal(html.includes("Временная изоляция сбоя"), false, "Must remove dev-jargon header");
	});
});
