import { describe, it } from "node:test";
import assert from "node:assert/strict";
import React, { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { useVisitSaveExecutor } from "../save/useVisitSaveExecutor";
import type { VisitNoteForm } from "../../../AppHelpers";

function renderHookProbe<T>(hookFn: () => T): T {
	let result!: T;
	function Probe() {
		result = hookFn();
		return createElement("span", null, "probe");
	}
	renderToStaticMarkup(createElement(Probe));
	return result;
}

describe("useVisitSaveExecutor Autonomy & Resilience (Defect 1 Invariant)", () => {
	it("executes local queueSave and returns success: true without 422 network request when patientId is undefined or invalid", async () => {
		let fetchCalled = false;

		const originalFetch = globalThis.fetch;
		const mockFetch: typeof globalThis.fetch = async (input) => {
			const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
			fetchCalled = true;
			if (url.includes("/draft/autosave")) {
				return new Response(
					JSON.stringify({ error: "ValidationError", message: "Invalid patientId" }),
					{ status: 422, headers: { "Content-Type": "application/json" } },
				);
			}
			return new Response(JSON.stringify({}), { status: 200, headers: { "Content-Type": "application/json" } });
		};
		globalThis.fetch = mockFetch;

		try {
			const currentFormRef = {
				current: {
					complaints: "Боль в зубе 46",
					anamnesis: "Без соматической патологии",
					objective: "Глубокий кариес 46",
					diagnosis: "K02.1 Кариес дентина",
					treatment: "Препарирование и пломба",
				} as VisitNoteForm,
			};
			const currentTranscriptRef = { current: "Осмотр зуба 46" };
			const lastSavedSignatureRef = { current: "initial-sig" };
			const isMountedRef = { current: true };

			let saveState = "idle";
			let serverSyncState = "idle";

			const saveExecutor = renderHookProbe(() =>
				useVisitSaveExecutor({
					canSave: true,
					computeSignature: () => "sig-new-1",
					lastSavedSignatureRef,
					currentFormRef,
					currentTranscriptRef,
					isMountedRef,
					visitId: "11111111-2222-3333-4444-555555555555",
					patientId: undefined, // Отсутствует patientId (Дефект 1)
					activeVisit: { id: "11111111-2222-3333-4444-555555555555", patientId: undefined },
					setSaveState: (s) => {
						saveState = s;
					},
					setLastSavedAt: () => {},
					setHasUnsavedChanges: () => {},
					setServerDraftSyncState: (s) => {
						serverSyncState = s;
					},
					setLastServerDraftSavedAt: () => {},
				}),
			);

			const outcome = await saveExecutor({ force: true });

			assert.equal(outcome.success, true, "Must succeed via queueSave fallback");
			assert.equal(outcome.queued, true, "Must explicitly mark draft as queued");
			assert.equal(outcome.reason, "offline_queued");
			assert.equal(fetchCalled, false, "Must NOT dispatch invalid network fetch leading to 422");
			assert.equal(saveState, "queued", "Must transition saveState to queued");
			assert.equal(serverSyncState, "queued", "Must transition serverDraftSyncState to queued");
		} finally {
			globalThis.fetch = originalFetch;
		}
	});

	it("dispatches network PUT /draft/autosave when both visitId and patientId are valid UUIDs", async () => {
		if (typeof navigator !== "undefined") {
			try {
				Object.defineProperty(navigator, "onLine", { value: true, configurable: true });
			} catch {}
		}
		let fetchUrl = "";
		let requestBody: any = null;

		const originalFetch = globalThis.fetch;
		const mockFetch: typeof globalThis.fetch = async (input, init) => {
			fetchUrl = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
			if (typeof init?.body === "string") requestBody = JSON.parse(init.body);
			return new Response(
				JSON.stringify({
					serverDraft: {
						serverSavedAt: new Date().toISOString(),
					},
				}),
				{ status: 200, headers: { "Content-Type": "application/json" } },
			);
		};
		globalThis.fetch = mockFetch;

		try {
			const currentFormRef = {
				current: {
					complaints: "Жалоб нет",
				} as VisitNoteForm,
			};
			const currentTranscriptRef = { current: "" };
			const lastSavedSignatureRef = { current: "sig-old" };
			const isMountedRef = { current: true };

			const validVisitId = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";
			const validPatientId = "ffffffff-1111-4222-8333-444444444444";

			const saveExecutor = renderHookProbe(() =>
				useVisitSaveExecutor({
					canSave: true,
					computeSignature: () => "sig-valid-uuid",
					lastSavedSignatureRef,
					currentFormRef,
					currentTranscriptRef,
					isMountedRef,
					visitId: validVisitId,
					patientId: validPatientId,
					setSaveState: () => {},
					setLastSavedAt: () => {},
					setHasUnsavedChanges: () => {},
					setServerDraftSyncState: () => {},
					setLastServerDraftSavedAt: () => {},
				}),
			);

			const outcome = await saveExecutor({ force: true });

			assert.equal(outcome.success, true, "Must succeed on 200 OK");
			assert.ok(fetchUrl.includes(`/api/visits/${validVisitId}/draft/autosave`), "Must call autosave endpoint");
			assert.equal(requestBody?.patientId, validPatientId, "Must send valid patientId UUID in payload");
		} finally {
			globalThis.fetch = originalFetch;
		}
	});

	it("returns success: false with reason 'locked' when canSave is false", async () => {
		const currentFormRef = {
			current: {
				complaints: "Тест",
			} as VisitNoteForm,
		};
		const currentTranscriptRef = { current: "" };
		const lastSavedSignatureRef = { current: "sig-old" };
		const isMountedRef = { current: true };

		const saveExecutor = renderHookProbe(() =>
			useVisitSaveExecutor({
				canSave: false,
				computeSignature: () => "sig-valid-uuid",
				lastSavedSignatureRef,
				currentFormRef,
				currentTranscriptRef,
				isMountedRef,
				visitId: "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee",
				patientId: "ffffffff-1111-4222-8333-444444444444",
				setSaveState: () => {},
				setLastSavedAt: () => {},
				setHasUnsavedChanges: () => {},
				setServerDraftSyncState: () => {},
				setLastServerDraftSavedAt: () => {},
			}),
		);

		const outcome = await saveExecutor({ force: true });
		assert.equal(outcome.success, false, "Must not return false positive when canSave is false");
		assert.equal(outcome.reason, "locked", "Must specify reason locked");
	});

	it("queues draft locally on HTTP 404 and suppresses repeated 404 requests for the same missing visitId", async () => {
		if (typeof navigator !== "undefined") {
			try {
				Object.defineProperty(navigator, "onLine", { value: true, configurable: true });
			} catch {}
		}
		let fetchCount = 0;
		const originalFetch = globalThis.fetch;
		const mockFetch: typeof globalThis.fetch = async () => {
			fetchCount++;
			return new Response(
				JSON.stringify({ error: "VisitNotFound", reason: "visit_not_found" }),
				{ status: 404, headers: { "Content-Type": "application/json" } },
			);
		};
		globalThis.fetch = mockFetch;

		try {
			const currentFormRef = {
				current: { complaint: "Боль при надкусывании 36" } as VisitNoteForm,
			};
			const currentTranscriptRef = { current: "" };
			const lastSavedSignatureRef = { current: "sig-init" };
			const isMountedRef = { current: true };
			let saveState = "idle";
			let serverSyncState = "idle";
			const missingVisitId = "01a297f2-5c28-7641-a320-2932cc509c30";
			const patientId = "ffffffff-1111-4222-8333-444444444444";

			const saveExecutor = renderHookProbe(() =>
				useVisitSaveExecutor({
					canSave: true,
					computeSignature: (form) => `sig:${form?.complaint ?? ""}`,
					lastSavedSignatureRef,
					currentFormRef,
					currentTranscriptRef,
					isMountedRef,
					visitId: missingVisitId,
					patientId,
					setSaveState: (s) => { saveState = s; },
					setLastSavedAt: () => {},
					setHasUnsavedChanges: () => {},
					setServerDraftSyncState: (s) => { serverSyncState = s; },
					setLastServerDraftSavedAt: () => {},
				}),
			);

			const first = await saveExecutor({ force: true });
			assert.equal(first.success, true);
			assert.equal(first.queued, true);
			assert.equal(first.reason, "visit_not_found_queued");
			assert.equal(fetchCount, 1);
			assert.equal(saveState, "queued");
			assert.equal(serverSyncState, "queued");

			currentFormRef.current = { complaint: "Боль при надкусывании 36 (обновлено)" } as VisitNoteForm;
			const second = await saveExecutor({ force: true });
			assert.equal(second.success, true);
			assert.equal(fetchCount, 1, "Must NOT repeat 404 PUT /draft/autosave for the same missing visitId");
		} finally {
			globalThis.fetch = originalFetch;
		}
	});

	it("handles HTTP 409 conflict by CRDT merging, retrying save with server revision, updating reactive form, and exiting saving state", async () => {
		if (typeof navigator !== "undefined") {
			try {
				Object.defineProperty(navigator, "onLine", { value: true, configurable: true });
			} catch (err) {
				void err;
			}
		}
		const capturedRequests: Array<{ body: Record<string, unknown>; idempotencyKey: string | null }> = [];
		const originalFetch = globalThis.fetch;
		globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
			const headersObj = new Headers(init?.headers);
			const parsedBody =
				typeof init?.body === "string"
					? (JSON.parse(init.body) as Record<string, unknown>)
					: {};
			capturedRequests.push({
				body: parsedBody,
				idempotencyKey: headersObj.get("Idempotency-Key"),
			});
			if (capturedRequests.length === 1) {
				return new Response(
					JSON.stringify({
						data: {
							serverDraft: {
								serverSavedAt: "2026-12-21T18:00:00.000Z",
								baseRevision: 7,
								draft: {
									complaint: "Боль от холодного 36",
									anamnesis: "Со слов пациента 2 дня",
									objectiveStatus: "Кариозная полость на окклюзии",
									diagnosis: "K02.1",
									treatmentPlan: "Реставрация",
								},
							},
						},
					}),
					{ status: 409, headers: { "Content-Type": "application/json" } },
				);
			}
			return new Response(
				JSON.stringify({
					serverDraft: {
						serverSavedAt: "2026-12-21T18:00:05.000Z",
						baseRevision: 8,
						draft: parsedBody.draft,
					},
				}),
				{ status: 200, headers: { "Content-Type": "application/json" } },
			);
		}) as typeof globalThis.fetch;

		try {
			const currentFormRef = {
				current: {
					complaint: "Локальная жалоба 36",
					anamnesis: "",
					objectiveStatus: "",
					diagnosis: "",
					treatmentPlan: "",
				} as VisitNoteForm,
			};
			const currentTranscriptRef = { current: "" };
			const lastSavedSignatureRef = { current: "sig-init" };
			const isMountedRef = { current: true };
			let saveState = "idle";
			let serverSyncState = "idle";
			let lastServerSavedAt = "";
			let reactiveForm: VisitNoteForm | null = null;

			const saveExecutor = renderHookProbe(() =>
				useVisitSaveExecutor({
					canSave: true,
					computeSignature: (form) => `sig:${form?.complaint ?? ""}|${form?.diagnosis ?? ""}`,
					lastSavedSignatureRef,
					currentFormRef,
					currentTranscriptRef,
					isMountedRef,
					visitId: "01a297f2-5c28-7641-a320-2932cc509c31",
					patientId: "ffffffff-1111-4222-8333-444444444444",
					activeVisit: {
						id: "01a297f2-5c28-7641-a320-2932cc509c31",
						patientId: "ffffffff-1111-4222-8333-444444444444",
						revision: 2,
					},
					setVisitNoteForm: (updater) => {
						reactiveForm = updater(currentFormRef.current);
					},
					setSaveState: (s) => { saveState = s; },
					setLastSavedAt: () => {},
					setHasUnsavedChanges: () => {},
					setServerDraftSyncState: (s) => { serverSyncState = s; },
					setLastServerDraftSavedAt: (iso) => { lastServerSavedAt = iso; },
				}),
			);

			const outcome = await saveExecutor({ force: true });
			assert.equal(outcome.success, true);
			assert.equal(outcome.reason, "conflict_merged_saved");
			assert.notEqual(saveState, "saving", "Must NEVER leave saveState stuck in saving after HTTP 409");
			assert.equal(saveState, "saved");
			assert.equal(serverSyncState, "saved");
			assert.equal(lastServerSavedAt, "2026-12-21T18:00:05.000Z");
			assert.equal(capturedRequests.length, 2, "Must dispatch exactly one retry PUT after 409 CRDT merge");
			assert.equal(capturedRequests[1]?.body.baseRevision, 7, "Retry must carry resolved server revision");
			assert.notEqual(
				capturedRequests[0]?.idempotencyKey,
				capturedRequests[1]?.idempotencyKey,
				"Retry must generate a fresh Idempotency-Key",
			);
			assert.ok(currentFormRef.current.complaint.includes("Локальная жалоба 36"));
			assert.ok(currentFormRef.current.complaint.includes("Боль от холодного 36"));
			assert.equal(currentFormRef.current.diagnosis, "K02.1");
			assert.ok(reactiveForm?.complaint.includes("Боль от холодного 36"), "Must update reactive form state");
		} finally {
			globalThis.fetch = originalFetch;
		}
	});

	it("queues merged draft locally and exits saving state when 409 conflict retry fails, and sets error on visit_closed 409", async () => {
		if (typeof navigator !== "undefined") {
			try {
				Object.defineProperty(navigator, "onLine", { value: true, configurable: true });
			} catch (err) {
				void err;
			}
		}
		let callIndex = 0;
		const originalFetch = globalThis.fetch;
		globalThis.fetch = (async () => {
			callIndex++;
			if (callIndex === 1) {
				return new Response(
					JSON.stringify({
						serverDraft: {
							serverSavedAt: "2026-12-21T18:00:00.000Z",
							baseRevision: 5,
							draft: {
								complaint: "Серверная жалоба 46",
								anamnesis: "",
								objectiveStatus: "",
								diagnosis: "K04.0",
								treatmentPlan: "",
							},
						},
					}),
					{ status: 409, headers: { "Content-Type": "application/json" } },
				);
			}
			if (callIndex === 2) {
				return new Response(JSON.stringify({ error: "ServiceUnavailable" }), {
					status: 503,
					headers: { "Content-Type": "application/json" },
				});
			}
			return new Response(
				JSON.stringify({ error: "VisitDraftMutationRejected", reason: "visit_closed" }),
				{ status: 409, headers: { "Content-Type": "application/json" } },
			);
		}) as typeof globalThis.fetch;

		try {
			const currentFormRef = {
				current: {
					complaint: "Локальная жалоба 46",
					anamnesis: "",
					objectiveStatus: "",
					diagnosis: "",
					treatmentPlan: "",
				} as VisitNoteForm,
			};
			let saveState = "idle";
			let serverSyncState = "idle";

			const saveExecutor = renderHookProbe(() =>
				useVisitSaveExecutor({
					canSave: true,
					computeSignature: (form) => `sig:${form?.complaint ?? ""}|${form?.diagnosis ?? ""}`,
					lastSavedSignatureRef: { current: "sig-old" },
					currentFormRef,
					currentTranscriptRef: { current: "" },
					isMountedRef: { current: true },
					visitId: "01a297f2-5c28-7641-a320-2932cc509c34",
					patientId: "ffffffff-1111-4222-8333-444444444444",
					setSaveState: (s) => { saveState = s; },
					setLastSavedAt: () => {},
					setHasUnsavedChanges: () => {},
					setServerDraftSyncState: (s) => { serverSyncState = s; },
					setLastServerDraftSavedAt: () => {},
				}),
			);

			const queuedOutcome = await saveExecutor({ force: true });
			assert.equal(queuedOutcome.success, true);
			assert.equal(queuedOutcome.queued, true);
			assert.equal(queuedOutcome.reason, "conflict_merged_queued");
			assert.notEqual(saveState, "saving");
			assert.equal(saveState, "queued");
			assert.equal(serverSyncState, "queued");
			assert.ok(currentFormRef.current.complaint.includes("Локальная жалоба 46"));
			assert.ok(currentFormRef.current.complaint.includes("Серверная жалоба 46"));

			// Call 3: 409 visit_closed without serverDraft -> error state, never stuck in saving
			const closedOutcome = await saveExecutor({ force: true });
			assert.equal(closedOutcome.success, false);
			assert.equal(closedOutcome.reason, "visit_closed");
			assert.notEqual(saveState, "saving");
			assert.equal(saveState, "error");
			assert.equal(serverSyncState, "error");
		} finally {
			globalThis.fetch = originalFetch;
		}
	});

	it("deduplicates concurrent manual Save clicks during in-flight 409 retry and skips redundant re-send after merged save", async () => {
		if (typeof navigator !== "undefined") {
			try {
				Object.defineProperty(navigator, "onLine", { value: true, configurable: true });
			} catch (err) {
				void err;
			}
		}
		let fetchCalls = 0;
		const originalFetch = globalThis.fetch;
		globalThis.fetch = (async () => {
			fetchCalls++;
			await new Promise((r) => setTimeout(r, 20));
			if (fetchCalls === 1) {
				return new Response(
					JSON.stringify({
						serverDraft: {
							serverSavedAt: "2026-12-21T18:00:00.000Z",
							baseRevision: 4,
							draft: {
								complaint: "Серверная жалоба 16",
								anamnesis: "",
								objectiveStatus: "",
								diagnosis: "",
								treatmentPlan: "",
							},
						},
					}),
					{ status: 409, headers: { "Content-Type": "application/json" } },
				);
			}
			return new Response(JSON.stringify({ error: "GatewayTimeout" }), {
				status: 504,
				headers: { "Content-Type": "application/json" },
			});
		}) as typeof globalThis.fetch;

		try {
			const currentFormRef = {
				current: {
					complaint: "Локальная жалоба 16",
					anamnesis: "",
					objectiveStatus: "",
					diagnosis: "",
					treatmentPlan: "",
				} as VisitNoteForm,
			};
			let saveState = "idle";
			const saveExecutor = renderHookProbe(() =>
				useVisitSaveExecutor({
					canSave: true,
					computeSignature: (form) => `sig:${form?.complaint ?? ""}`,
					lastSavedSignatureRef: { current: "sig-init" },
					currentFormRef,
					currentTranscriptRef: { current: "" },
					isMountedRef: { current: true },
					visitId: "01a297f2-5c28-7641-a320-2932cc509c35",
					patientId: "ffffffff-1111-4222-8333-444444444444",
					setSaveState: (s) => { saveState = s; },
					setLastSavedAt: () => {},
					setHasUnsavedChanges: () => {},
					setServerDraftSyncState: () => {},
					setLastServerDraftSavedAt: () => {},
				}),
			);

			const [first, concurrent] = await Promise.all([
				saveExecutor({ force: true }),
				saveExecutor({ force: true }),
			]);
			assert.equal(first.reason, "conflict_merged_queued");
			assert.equal(concurrent.reason, "conflict_merged_queued");
			assert.equal(fetchCalls, 2, "Concurrent manual click must share in-flight save, not double-send");
			assert.equal(saveState, "queued");

			// Subsequent non-forced call with identical merged signature must not re-send
			const redundant = await saveExecutor();
			assert.equal(redundant.success, true);
			assert.equal(fetchCalls, 2, "Must not re-send unchanged merged signature");
		} finally {
			globalThis.fetch = originalFetch;
		}
	});

	it("returns queued: true on sync network error and success: false when draft payload cannot be queued", async () => {
		if (typeof navigator !== "undefined") {
			try {
				Object.defineProperty(navigator, "onLine", { value: true, configurable: true });
			} catch (err) {
				void err;
			}
		}
		const originalFetch = globalThis.fetch;
		globalThis.fetch = (async () => {
			throw new TypeError("Network offline");
		}) as typeof globalThis.fetch;

		try {
			let saveState = "idle";
			let serverSyncState = "idle";
			const validFormRef = { current: { complaint: "Симптом" } as VisitNoteForm };
			const saveExecutor = renderHookProbe(() =>
				useVisitSaveExecutor({
					canSave: true,
					computeSignature: () => "sig-net-fail",
					lastSavedSignatureRef: { current: "sig-prev" },
					currentFormRef: validFormRef,
					currentTranscriptRef: { current: "" },
					isMountedRef: { current: true },
					visitId: "01a297f2-5c28-7641-a320-2932cc509c32",
					patientId: "ffffffff-1111-4222-8333-444444444444",
					setSaveState: (s) => { saveState = s; },
					setLastSavedAt: () => {},
					setHasUnsavedChanges: () => {},
					setServerDraftSyncState: (s) => { serverSyncState = s; },
					setLastServerDraftSavedAt: () => {},
				}),
			);

			const queuedOutcome = await saveExecutor({ force: true });
			assert.equal(queuedOutcome.success, true);
			assert.equal(queuedOutcome.queued, true);
			assert.equal(queuedOutcome.reason, "offline_queued");
			assert.equal(saveState, "queued");
			assert.equal(serverSyncState, "queued");

			const emptyFormRef: { current: VisitNoteForm } = {
				current: validFormRef.current,
			};
			Object.defineProperty(emptyFormRef, "current", {
				value: undefined,
				writable: true,
				configurable: true,
			});
			const failingQueueExecutor = renderHookProbe(() =>
				useVisitSaveExecutor({
					canSave: true,
					computeSignature: () => "sig-empty-form",
					lastSavedSignatureRef: { current: "sig-prev" },
					currentFormRef: emptyFormRef,
					currentTranscriptRef: { current: "dictation" },
					isMountedRef: { current: true },
					visitId: "01a297f2-5c28-7641-a320-2932cc509c33",
					patientId: "ffffffff-1111-4222-8333-444444444444",
					setSaveState: (s) => { saveState = s; },
					setLastSavedAt: () => {},
					setHasUnsavedChanges: () => {},
					setServerDraftSyncState: (s) => { serverSyncState = s; },
					setLastServerDraftSavedAt: () => {},
				}),
			);

			const failedOutcome = await failingQueueExecutor({ force: true });
			assert.equal(failedOutcome.success, false);
			assert.equal(saveState, "error");
			assert.equal(serverSyncState, "error");
		} finally {
			globalThis.fetch = originalFetch;
		}
	});
});
