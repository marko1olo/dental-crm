import { afterEach, beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { getClinicTodayYmd } from "@dental/shared/time/clinicTime";
import { resolveRealVisitId, isValidUuidString } from "../lib/resolveRealVisitId";
import { createLocalQueueId } from "../appHelpers/uiFormatters";
import {
	MAX_KEEPALIVE_PAYLOAD_BYTES,
	flushVisitDraftKeepaliveOnExit,
} from "../components/visit/save/useVisitSaveUnloadFlush";
import { useVisitOfflineQueue } from "../hooks/domains/visit/useVisitOfflineQueue";
import { useRetroactiveBatchState } from "../components/sanpin/retroactive/useRetroactiveBatchState";
import { generatePrintableRosterHtml } from "../components/schedule/roster/printableRosterSchedule";
import { initiateOutboundCall } from "../components/telephony/initiateOutboundCall";
import {
	deleteInventoryItemApi,
	saveInventoryItemApi,
} from "../components/inventory/operationsModules/inventoryItemApiMutations";
import {
	mobileQuickDeduct,
	mobileReceiveItem,
} from "../components/inventory/viewModules/inventoryMobileTypes";
import { savePrescriptionToBackend } from "../components/prescriptions/prescriptionApiClient";
import { mapRawSterilizersAndCycles } from "../components/sanpin/sanpinConsolidatedMappers";
import { calculateWarrantyTerms } from "../components/warranty/warrantyCalculation";
import { addMonthsToDate } from "../components/warranty/warrantyDateUtils";
import { invalidateClinicDomainQueries } from "../lib/query/clinicQueryKeys";
import { useAppStore } from "../store/appStore";
import { usePatientStore } from "../store/patientStore";
import {
	__resetClinicHashRouteBusForTests,
	navigateClinicHash,
	subscribeClinicHashRoute,
} from "../router/hashRouteBus";

const RFC_UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function renderHookProbe<T>(hookFn: () => T): T {
	let result!: T;
	function Probe() {
		result = hookFn();
		return createElement("span", null, "probe");
	}
	renderToStaticMarkup(createElement(Probe));
	return result;
}

class MemoryStorage implements Storage {
	private readonly map = new Map<string, string>();
	get length(): number {
		return this.map.size;
	}
	clear(): void {
		this.map.clear();
	}
	getItem(key: string): string | null {
		return this.map.get(key) ?? null;
	}
	key(index: number): string | null {
		return Array.from(this.map.keys())[index] ?? null;
	}
	removeItem(key: string): void {
		this.map.delete(key);
	}
	setItem(key: string, value: string): void {
		this.map.set(key, String(value));
	}
}

describe("Hidden prod mines HM-04..HM-17", () => {
	const originalFetch = globalThis.fetch;
	const originalLocalStorage = globalThis.localStorage;
	const originalSessionStorage = globalThis.sessionStorage;
	const originalWindow = (globalThis as { window?: unknown }).window;
	const originalNavigator = globalThis.navigator;
	const originalDate = globalThis.Date;

	beforeEach(() => {
		const ls = new MemoryStorage();
		ls.setItem("dente_staff_token", "staff-token-test-hm");
		ls.setItem("dente_clinic_token", "clinic-token-test-hm");
		Object.defineProperty(globalThis, "localStorage", { value: ls, configurable: true, writable: true });
		Object.defineProperty(globalThis, "sessionStorage", { value: new MemoryStorage(), configurable: true, writable: true });
	});

	afterEach(() => {
		globalThis.fetch = originalFetch;
		globalThis.Date = originalDate;
		Object.defineProperty(globalThis, "localStorage", { value: originalLocalStorage, configurable: true, writable: true });
		Object.defineProperty(globalThis, "sessionStorage", { value: originalSessionStorage, configurable: true, writable: true });
		if (originalWindow === undefined) {
			delete (globalThis as { window?: unknown }).window;
		} else {
			Object.defineProperty(globalThis, "window", { value: originalWindow, configurable: true, writable: true });
		}
		if (originalNavigator !== undefined) {
			Object.defineProperty(globalThis, "navigator", { value: originalNavigator, configurable: true, writable: true });
		}
		__resetClinicHashRouteBusForTests();
	});

	it("HM-04: createLocalQueueId always returns valid RFC 9562 UUIDv7", () => {
		const id1 = createLocalQueueId();
		const id2 = createLocalQueueId();
		assert.match(id1, RFC_UUID_RE);
		assert.equal(isValidUuidString(id1), true);
		assert.equal(id1.charAt(14), "7");
		assert.notEqual(id1, id2);
	});

	it("HM-04: submitAcceptedVisitDraft sanitizes legacy non-UUID clientMutationId to RFC UUID in Idempotency-Key and body", async () => {
		const visitUuid = "01950000-0000-7000-8000-000000000010";
		const capturedHeaders: Headers[] = [];
		let capturedBody: Record<string, unknown> | null = null;

		globalThis.fetch = (async (_url: RequestInfo | URL, init?: RequestInit) => {
			capturedHeaders.push(new Headers(init?.headers));
			capturedBody = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
			return new Response(
				JSON.stringify({
					visit: { id: visitUuid, patientId: "01950000-0000-7000-8000-000000000011" },
					visitCloseChecklist: [],
					saveReceipt: { warning: null },
				}),
				{ status: 200, headers: { "Content-Type": "application/json" } },
			);
		}) as typeof fetch;

		const hook = renderHookProbe(() =>
			useVisitOfflineQueue({
				auth: {
					denteClinicalMutationHeaders: (extra: Record<string, string> = {}) => ({
						Authorization: "Bearer staff-token-test-hm",
						...extra,
					}),
				} as Parameters<typeof useVisitOfflineQueue>[0]["auth"],
				setError: () => {},
				dashboard: null,
				setDashboard: () => {},
				activeOrganizationId: "org-test",
				setDraft: () => {},
				setVisitNoteForm: () => {},
				setLastVisitSaveReceipt: () => {},
				setPendingVisitSaveCount: () => {},
				setLastPendingVisitSaveAt: () => {},
				isPendingVisitSyncing: false,
				setIsPendingVisitSyncing: () => {},
				isDraftAccepting: false,
				setIsDraftAccepting: () => {},
				hasVisitNoteFormText: true,
				visitNoteForm: {
					complaint: "Боль",
					anamnesis: "",
					objectiveStatus: "",
					diagnosis: "K02.1",
					treatmentPlan: "Пломба",
				},
				draft: null,
				transcript: "",
				selectedSpecialty: "universal",
				visitNoteAcceptMissingSteps: [],
				visitNoteReadyToAccept: true,
				scrollToVisitArea: () => {},
				isDraftAcceptingLocalRef: { current: false },
			}),
		);

		await hook.submitAcceptedVisitDraft(
			visitUuid,
			{
				complaint: "Боль",
				anamnesis: "",
				objectiveStatus: "",
				diagnosis: "K02.1",
				treatmentPlan: "Пломба",
				warnings: [],
			},
			null,
			{
				clientMutationId: "save-1700000000000",
				baseRevision: 1,
				clientSavedAt: new Date().toISOString(),
			},
		);

		assert.equal(capturedHeaders.length, 1);
		const sentKey = capturedHeaders[0]?.get("Idempotency-Key") ?? "";
		assert.match(sentKey, RFC_UUID_RE);
		assert.notEqual(sentKey, "save-1700000000000");
		assert.ok(capturedBody);
		assert.equal(String((capturedBody as Record<string, unknown>).clientMutationId), sentKey);
	});

	it("HM-06: flushVisitDraftKeepaliveOnExit uses fetch PUT keepalive with Authorization and UUID Idempotency-Key (never sendBeacon)", async () => {
		const visitUuid = "01950000-0000-7000-8000-000000000020";
		const patientUuid = "01950000-0000-7000-8000-000000000021";
		let beaconCalled = false;
		Object.defineProperty(globalThis, "navigator", {
			value: {
				sendBeacon: () => {
					beaconCalled = true;
					return true;
				},
			},
			configurable: true,
			writable: true,
		});

		const calls: Array<{ url: string; init?: RequestInit | undefined }> = [];
		globalThis.fetch = (async (url: RequestInfo | URL, init?: RequestInit) => {
			calls.push({ url: String(url), init });
			return new Response("{}", { status: 200 });
		}) as typeof fetch;

		const sharedKey = "01950000-0000-7000-8000-0000000000aa";
		const ok = await flushVisitDraftKeepaliveOnExit({
			visitId: visitUuid,
			patientId: patientUuid,
			idempotencyKey: sharedKey,
			selectedSpecialty: "universal",
			transcript: "стенограмма",
			draftPayload: {
				complaint: "Тест закрытия",
				anamnesis: "",
				objectiveStatus: "",
				diagnosis: "Z01.2",
				treatmentPlan: "Контроль",
				warnings: [],
			},
			baseRevision: 2,
		});

		assert.equal(ok, true);
		assert.equal(beaconCalled, false);
		assert.equal(calls.length, 1);
		assert.match(calls[0]?.url ?? "", new RegExp(`/api/visits/${visitUuid}/draft/autosave$`));
		assert.equal(calls[0]?.init?.method, "PUT");
		assert.equal(calls[0]?.init?.keepalive, true);
		const headers = new Headers(calls[0]?.init?.headers);
		assert.equal(headers.get("Authorization"), "Bearer staff-token-test-hm");
		assert.equal(headers.get("Idempotency-Key"), sharedKey);

		// Oversized payload (> 60 KiB) must skip keepalive fetch cleanly and return false
		let oversizedFetched = false;
		globalThis.fetch = (async () => {
			oversizedFetched = true;
			return new Response("{}", { status: 200 });
		}) as typeof fetch;
		const oversizedOk = await flushVisitDraftKeepaliveOnExit({
			visitId: visitUuid,
			patientId: patientUuid,
			idempotencyKey: sharedKey,
			selectedSpecialty: "universal",
			transcript: "А".repeat(MAX_KEEPALIVE_PAYLOAD_BYTES),
			draftPayload: {
				complaint: "x",
				anamnesis: "",
				objectiveStatus: "",
				diagnosis: "Z01.2",
				treatmentPlan: "y",
				warnings: [],
			},
			baseRevision: 2,
		});
		assert.equal(oversizedOk, false);
		assert.equal(oversizedFetched, false);

		// Non-OK response must return false honestly (never fake success)
		globalThis.fetch = (async () => new Response("{}", { status: 503 })) as typeof fetch;
		const failed = await flushVisitDraftKeepaliveOnExit({
			visitId: visitUuid,
			patientId: patientUuid,
			selectedSpecialty: "universal",
			transcript: "",
			draftPayload: {
				complaint: "x",
				anamnesis: "",
				objectiveStatus: "",
				diagnosis: "Z01.2",
				treatmentPlan: "y",
				warnings: [],
			},
			baseRevision: 2,
		});
		assert.equal(failed, false);
	});

	it("HM-05 & HM-08: inventory, prescription, and outbound call mutations include Authorization + RFC UUID Idempotency-Key", async () => {
		const calls: Array<{ url: string; method: string; headers: Headers }> = [];
		globalThis.fetch = (async (url: RequestInfo | URL, init?: RequestInit) => {
			calls.push({
				url: String(url),
				method: String(init?.method ?? "GET"),
				headers: new Headers(init?.headers),
			});
			return new Response(JSON.stringify({ ok: true, id: "rx-1" }), {
				status: 200,
				headers: { "Content-Type": "application/json" },
			});
		}) as typeof fetch;

		const emptyGetHeaders = (extra?: Record<string, string>) => ({ ...(extra ?? {}) });
		await saveInventoryItemApi({
			effectiveOrgId: "org-1",
			getHeaders: emptyGetHeaders,
			formData: {
				name: "Композит",
				threshold: "2",
				unitCostRub: "1500",
				sku: "",
				barcode: "",
				lotNumber: "",
				expirationDate: "",
			},
			editingItem: null,
		});
		await deleteInventoryItemApi("org-1", "item-1", emptyGetHeaders);
		await mobileQuickDeduct("org-1", "item-1", 1, emptyGetHeaders, () => {});
		await mobileReceiveItem("org-1", "item-1", 5, "L1", "2027-01-01", emptyGetHeaders, () => {});
		await savePrescriptionToBackend({
			patientId: "pat-1",
			formType: "form_107_1_u",
			validityPeriod: "days_30",
			items: [],
		});
		await initiateOutboundCall({ phone: "+79991112233", patientId: "pat-1", patientName: "Тест" });

		assert.equal(calls.length, 6);
		for (const call of calls) {
			assert.equal(call.headers.get("Authorization"), "Bearer staff-token-test-hm", `${call.method} ${call.url} missing Authorization`);
			assert.match(call.headers.get("Idempotency-Key") ?? "", RFC_UUID_RE, `${call.method} ${call.url} missing UUID Idempotency-Key`);
		}
	});

	it("HM-09: resolveRealVisitId strictly returns activeVisit.id and never substitutes appointment.id", () => {
		const apptId = "appt-1111";
		const visitId = "visit-2222";
		const otherApptId = "appt-9999";

		assert.equal(
			resolveRealVisitId(
				{ activeVisit: { id: visitId, appointmentId: apptId, patientId: "pat-1" } },
				{ id: apptId, patientId: "pat-1" },
			),
			visitId,
		);
		assert.equal(
			resolveRealVisitId(
				{ activeVisit: { id: visitId, appointmentId: otherApptId, patientId: "pat-2" } },
				{ id: apptId, patientId: "pat-1" },
			),
			undefined,
		);
		assert.equal(
			resolveRealVisitId({ activeVisit: null }, { id: apptId, patientId: "pat-1" }),
			undefined,
		);
		assert.equal(
			resolveRealVisitId(
				{ activeVisit: { id: visitId, patientId: "pat-2" } },
				{ id: apptId, patientId: "pat-1" },
			),
			undefined,
		);
		assert.equal(
			resolveRealVisitId(
				{ activeVisit: null },
				{ id: apptId, visitId: "explicit-visit-3333" },
			),
			"explicit-visit-3333",
		);
	});

	it("HM-12b: invalidateClinicDomainQueries invalidates both hierarchical clinic keys and documents-studio-patient", () => {
		const matchedKeys: string[] = [];
		const fakeClient = {
			invalidateQueries(filters: { queryKey?: readonly unknown[]; predicate?: (q: { queryKey: readonly unknown[] }) => boolean }) {
				if (filters.predicate) {
					const samples = [
						["clinic", "org-1", "documents", "list"],
						["clinic", "org-1", "patients", "detail", "pat-42"],
						["clinic", "org-1", "inventory", "list"],
					];
					for (const qk of samples) {
						if (filters.predicate({ queryKey: qk })) matchedKeys.push(qk.join(":"));
					}
				} else if (filters.queryKey) {
					matchedKeys.push(filters.queryKey.join(":"));
				}
			},
		};

		invalidateClinicDomainQueries(fakeClient, ["documents", "patients"], "pat-42");
		assert.ok(matchedKeys.includes("clinic:org-1:documents:list"));
		assert.ok(matchedKeys.includes("clinic:org-1:patients:detail:pat-42"));
		assert.ok(!matchedKeys.includes("clinic:org-1:inventory:list"));
		assert.ok(matchedKeys.includes("documents-studio-patient:pat-42"));
	});

	it("HM-13 & HM-14: clinicTimezone dates stay accurate at UTC midnight boundary (MSK & VLAT)", () => {
		const fixedMs = Date.parse("2026-12-23T21:30:00Z");
		const RealDate = originalDate;
		class FakeDate extends RealDate {
			constructor(...args: unknown[]) {
				if (args.length === 0) {
					super(fixedMs);
				} else if (args.length === 1) {
					super(args[0] as string | number | Date);
				} else {
					super(
						args[0] as number,
						args[1] as number,
						(args[2] as number | undefined) ?? 1,
						(args[3] as number | undefined) ?? 0,
						(args[4] as number | undefined) ?? 0,
						(args[5] as number | undefined) ?? 0,
						(args[6] as number | undefined) ?? 0,
					);
				}
			}
			static override now(): number {
				return fixedMs;
			}
		}
		globalThis.Date = FakeDate as DateConstructor;

		assert.equal(getClinicTodayYmd("Europe/Moscow"), "2026-12-24");
		assert.equal(getClinicTodayYmd("Asia/Vladivostok"), "2026-12-24");

		useAppStore.setState({
			dashboard: {
				clinicSettings: { profile: { timezone: "Europe/Moscow" } },
			} as ReturnType<typeof useAppStore.getState>["dashboard"],
		});

		const retroState = renderHookProbe(() =>
			useRetroactiveBatchState({ sterilizerModel: "Melag" }),
		);
		assert.equal(retroState.customStartDate, "2026-12-01");
		assert.equal(retroState.customEndDate, "2026-12-24");

		const mappedMsk = mapRawSterilizersAndCycles(
			[],
			[
				{
					id: "cycle-tz-1",
					timestamp: "2026-12-23T21:30:00Z",
					cycleNumber: 1,
					autoclaveId: "АК-01",
					status: "passed",
				},
			],
			{},
			"Europe/Moscow",
		);
		assert.equal(mappedMsk.form257Records[0]?.date, "2026-12-24");

		const mappedVlat = mapRawSterilizersAndCycles(
			[],
			[
				{
					id: "cycle-tz-2",
					timestamp: "2026-12-23T21:30:00Z",
					cycleNumber: 2,
					autoclaveId: "АК-01",
					status: "passed",
				},
			],
			{},
			"Asia/Vladivostok",
		);
		assert.equal(mappedVlat.form257Records[0]?.date, "2026-12-24");

		const mappedUtc = mapRawSterilizersAndCycles(
			[],
			[
				{
					id: "cycle-tz-3",
					timestamp: "2026-12-23T21:30:00Z",
					cycleNumber: 3,
					autoclaveId: "АК-01",
					status: "passed",
				},
			],
			{},
			"UTC",
		);
		assert.equal(mappedUtc.form257Records[0]?.date, "2026-12-23");

		const warranty = calculateWarrantyTerms({ category: "composite_restoration" });
		assert.equal(warranty.issueDate, "2026-12-24");
		assert.equal(addMonthsToDate("2026-01-31", 1), "2026-02-28");

		const rosterHtml = generatePrintableRosterHtml([], "2026-11-30", "2026-12-02", "Клиника");
		assert.ok(rosterHtml.includes("30.11"));
		assert.ok(rosterHtml.includes("01.12"));
		assert.ok(rosterHtml.includes("02.12"));
	});

	it("HM-15: hash route subscription restores entityId/patientId from #visit?patientId=...", () => {
		const targetPid = "01950000-0000-7000-8000-000000000099";
		const listeners = new Map<string, Set<() => void>>();
		const mockWin = {
			location: { hash: "", pathname: "/", search: "" },
			history: {
				replaceState: (_s: unknown, _t: string, url: string) => {
					const idx = url.indexOf("#");
					mockWin.location.hash = idx >= 0 ? url.slice(idx) : "";
				},
			},
			addEventListener: (type: string, cb: () => void) => {
				if (!listeners.has(type)) listeners.set(type, new Set());
				listeners.get(type)?.add(cb);
			},
			removeEventListener: (type: string, cb: () => void) => {
				listeners.get(type)?.delete(cb);
			},
		};
		Object.defineProperty(globalThis, "window", { value: mockWin, configurable: true, writable: true });

		usePatientStore.getState().setSelectedPatientId(null);

		const unsub = subscribeClinicHashRoute(
			({ route: resolved }) => {
				if ("entityId" in resolved && typeof resolved.entityId === "string" && resolved.entityId.trim()) {
					usePatientStore.getState().setSelectedPatientId(resolved.entityId.trim());
				}
			},
			{ immediate: true },
		);

		navigateClinicHash({ view: "visit", patientId: targetPid });
		for (const cb of listeners.get("hashchange") ?? []) cb();

		assert.equal(usePatientStore.getState().selectedPatientId, targetPid);
		unsub();
	});
});
