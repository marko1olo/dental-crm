/**
 * apps/web/src/lib/query/__tests__/f1dDataLayerCutover.test.tsx
 *
 * Integration tests for Wave F1-D Data Layer Cutover:
 * - GET /api/bootstrap hydration (clinicMode, organizationId, onboardingCompleted, staffToken priority)
 * - GET /api/catalogs/:kind with ETag / If-None-Match -> 304 Not Modified cache reuse
 * - Keyset pagination for /api/patients and /api/invoices without duplicates
 * - 409 Conflict handling exposing serverEntity & serverUpdatedAt (no silent fallback)
 * - Granular clinicQueryKeys invalidation without /api/dashboard reloads
 * - Real React rendering of Data Layer consumers (useClinicBootstrapQuery, useCatalogQuery, usePatientsKeysetQuery, useInvoicesKeysetQuery, useUpdatePatientMutation, useUpdateInvoiceMutation, IcdDiagnosesWidget)
 */

import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { IcdDiagnosesWidget } from "../../../components/visit/IcdDiagnosesWidget.js";
import { useWorkspaceProfileStore } from "../../../hooks/useWorkspaceProfile.js";
import { useAppStore } from "../../../store/appStore.js";
import { useClinicShellStore } from "../../../store/useClinicShellStore.js";
import { useSettingsStore } from "../../../store/settingsStore.js";
import { inMemoryClinicalCacheMap } from "../../../services/offline/storage/idbMemory.js";
import {
	DENTE_CLINIC_TOKEN_KEY,
	DENTE_STAFF_TOKEN_KEY,
	safeLocalStorageRemoveItem,
	safeLocalStorageSetItem,
} from "../../safeLocalStorage.js";
import {
	applyOrganizationSwitchBarrier,
	attachOrganizationStorageListener,
	Conflict409Error,
	clearCatalogEtagCache,
	clinicQueryKeys,
	executeClinicMutation,
	extractCatalogItems,
	extractInvoicesFromResponse,
	fetchCatalogWithEtag,
	fetchClinicBootstrap,
	fetchInvoicesKeysetPage,
	fetchPatientsKeysetPage,
	hasClinicBootstrapCredentials,
	invalidateClinicDomains,
	mergeUniquePatientsById,
	useCatalogQuery,
	useClinicBootstrapQuery,
	useInvoicesKeysetQuery,
	usePatientsKeysetQuery,
	useUpdateInvoiceMutation,
	useUpdatePatientMutation,
	type StaticCatalogKind,
} from "../index.js";

function createMemoryStorage(): Storage {
	const store = new Map<string, string>();
	return {
		get length() {
			return store.size;
		},
		clear() {
			store.clear();
		},
		getItem(key: string) {
			return store.get(key) ?? null;
		},
		key(index: number) {
			return Array.from(store.keys())[index] ?? null;
		},
		removeItem(key: string) {
			store.delete(key);
		},
		setItem(key: string, value: string) {
			store.set(key, String(value));
		},
	};
}

function setupBrowserStorageShim(): () => void {
	const prevWindow = globalThis.window;
	const prevLocalStorage = globalThis.localStorage;
	const storage = createMemoryStorage();
	const fakeWindow = Object.assign(new EventTarget(), {
		localStorage: storage,
		location: { origin: "http://127.0.0.1:5173", hash: "", search: "", pathname: "/" },
	});
	Object.defineProperty(globalThis, "localStorage", { value: storage, configurable: true, writable: true });
	Object.defineProperty(globalThis, "window", { value: fakeWindow, configurable: true, writable: true });
	return () => {
		Object.defineProperty(globalThis, "window", { value: prevWindow, configurable: true, writable: true });
		Object.defineProperty(globalThis, "localStorage", { value: prevLocalStorage, configurable: true, writable: true });
	};
}

function makeBootstrapPayload(orgId = "11111111-1111-4111-8111-111111111111") {
	return {
		ok: true,
		organization: {
			id: orgId,
			name: "Клиника Смайл",
			legalName: "ООО «Клиника Смайл»",
			inn: "7707083893",
			clinicMode: "solo_doctor",
			onboardingCompleted: true,
			timezone: "Europe/Moscow",
			activeClinicId: null,
			activeClinicName: "Клиника Смайл",
		},
		branding: {
			clinicDisplayName: "Клиника Смайл",
			portalAccentHex: "#0d9488",
			brandLogoUrl: null,
		},
		capabilities: {
			isSoloDoctor: true,
			multiChair: false,
			multiBranch: false,
			hasAssistants: false,
			hasCurators: false,
			hasPayroll: false,
			hasPnl: false,
			requireInnForWalkin: false,
			egiszEnabled: false,
			onlineBookingEnabled: true,
			telephonyEnabled: false,
			familyWalletEnabled: true,
		},
		staff: {
			userId: "22222222-2222-4222-8222-222222222222",
			fullName: "Иванов Сергей Петрович",
			role: "doctor",
			permissions: ["patients.read", "patients.write", "schedule.read"],
			authorityFlags: {
				canSignMedicalRecords: true,
				canManageMoney: false,
				canManageImports: false,
			},
		},
		onboarding: {
			completed: true,
			myProgressStatus: "completed",
			trainingSandboxActive: false,
		},
		workstation: {
			id: "33333333-3333-4333-8333-333333333333",
			displayName: "Кабинет 1",
			platform: "web_browser",
			hardwareTier: "standard",
			lowSpecOverride: "auto",
		},
		catalogVersions: {
			icd10Catalog: "mkb10-v1",
			consentTemplates: "consent-v1",
			warrantyPresets: "warranty-v1",
			clinicalBundles: "bundles-v1",
		},
		serverTimeIso: "2026-12-03T12:00:00.000Z",
	};
}

describe("F1-D Data Layer Cutover", () => {
	let teardownShim: (() => void) | null = null;

	beforeEach(() => {
		teardownShim = setupBrowserStorageShim();
		clearCatalogEtagCache();
		useSettingsStore.getState().setClinicMode(null);
		useWorkspaceProfileStore.getState().applyPartialFlags({ onboardingCompleted: false });
		safeLocalStorageRemoveItem("dente_organization_id");
		safeLocalStorageRemoveItem(DENTE_STAFF_TOKEN_KEY);
		safeLocalStorageRemoveItem(DENTE_CLINIC_TOKEN_KEY);
	});

	afterEach(() => {
		teardownShim?.();
		teardownShim = null;
	});

	it("1. fetchClinicBootstrap calls /api/bootstrap with staffToken priority and hydrates Zustand & storage", async () => {
		assert.equal(hasClinicBootstrapCredentials(), false);
		safeLocalStorageSetItem(DENTE_CLINIC_TOKEN_KEY, "clinic-tok-lower-prio", true);
		safeLocalStorageSetItem(DENTE_STAFF_TOKEN_KEY, "staff-tok-higher-prio", true);
		assert.equal(hasClinicBootstrapCredentials(), true);

		const recordedCalls: Array<{ url: string; authHeader: string | null }> = [];
		const mockFetch: typeof fetch = async (input, init) => {
			const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
			const headers = new Headers(init?.headers);
			recordedCalls.push({ url, authHeader: headers.get("Authorization") });
			return new Response(JSON.stringify(makeBootstrapPayload()), {
				status: 200,
				headers: { "content-type": "application/json" },
			});
		};

		const data = await fetchClinicBootstrap({ clinicId: "c-1", fetchFn: mockFetch });
		assert.equal(recordedCalls.length, 1);
		assert.equal(recordedCalls[0]?.url, "/api/bootstrap?clinicId=c-1");
		assert.equal(recordedCalls[0]?.authHeader, "Bearer staff-tok-higher-prio");
		assert.equal(data.organization.id, "11111111-1111-4111-8111-111111111111");
		assert.equal(useSettingsStore.getState().clinicMode, "solo_doctor");
		assert.equal(useWorkspaceProfileStore.getState().onboardingCompleted, true);
		assert.equal(globalThis.localStorage.getItem("dente_organization_id"), "11111111-1111-4111-8111-111111111111");

		const client = new QueryClient({
			defaultOptions: { queries: { retry: false, gcTime: 0 }, mutations: { gcTime: 0 } },
		});
		client.setQueryData(clinicQueryKeys.bootstrap("probe-org"), data);
		function BootProbe() {
			const q = useClinicBootstrapQuery({ orgId: "probe-org", enabled: false });
			return React.createElement("div", null, q.data?.organization.name ?? "empty");
		}
		const html = renderToStaticMarkup(
			React.createElement(QueryClientProvider, { client }, React.createElement(BootProbe)),
		);
		assert.ok(html.includes("Клиника Смайл"));
		client.clear();
	});

	it("2. fetchClinicBootstrap rejects invalid payloads or HTTP 500 without returning null", async () => {
		const failingFetch: typeof fetch = async () =>
			new Response(JSON.stringify({ ok: false, message: "Internal error" }), {
				status: 500,
				headers: { "content-type": "application/json" },
			});

		await assert.rejects(
			() => fetchClinicBootstrap({ fetchFn: failingFetch }),
			/Bootstrap failed \(500\)/,
		);
	});

	it("2b. Switching organization in fetchClinicBootstrap resets stale dente_active_branch_id and legacy copilot draft while preserving org-scoped draft", async () => {
		const orgA = "11111111-1111-4111-8111-111111111111";
		const orgB = "22222222-2222-4222-8222-222222222222";
		safeLocalStorageSetItem("dente_organization_id", orgA, true);
		safeLocalStorageSetItem("dente_active_branch_id", "branch-from-org-a", true);
		safeLocalStorageSetItem("dente_copilot_draft_text", "legacy-unscoped-draft", true);
		safeLocalStorageSetItem(`dente_copilot_draft_text:${orgA}`, "org-a-draft", true);
		useClinicShellStore.getState().setActiveBranchId("branch-from-org-a");
		useAppStore.getState().setActiveClinicId("branch-from-org-a");
		inMemoryClinicalCacheMap.set("visit_phi-org-a", {
			cacheKey: "visit_phi-org-a",
			entityKind: "visit",
			entityId: "phi-org-a",
			data: { note: "Секрет клиники А" },
			cachedAtMs: Date.now(),
			cachedAtIso: new Date().toISOString(),
		});
		inMemoryClinicalCacheMap.set("pricelist:org-a", {
			cacheKey: "pricelist:org-a",
			entityKind: "catalog",
			entityId: "pricelist",
			data: [],
			cachedAtMs: Date.now(),
			cachedAtIso: new Date().toISOString(),
		});

		const mockFetchOrgB: typeof fetch = async () =>
			new Response(JSON.stringify(makeBootstrapPayload(orgB)), {
				status: 200,
				headers: { "content-type": "application/json" },
			});

		await fetchClinicBootstrap({ fetchFn: mockFetchOrgB });
		assert.equal(globalThis.localStorage.getItem("dente_organization_id"), orgB);
		assert.equal(globalThis.localStorage.getItem("dente_active_branch_id"), null);
		assert.equal(globalThis.localStorage.getItem("dente_copilot_draft_text"), null);
		assert.equal(globalThis.localStorage.getItem(`dente_copilot_draft_text:${orgA}`), "org-a-draft");
		assert.equal(useClinicShellStore.getState().activeBranchId, null);
		assert.equal(useAppStore.getState().activeClinicId, null);
		assert.equal(inMemoryClinicalCacheMap.has("visit_phi-org-a"), false, "org switch MUST purge PHI from IDB/RAM cache");
		assert.equal(inMemoryClinicalCacheMap.has("pricelist:org-a"), true, "non-PII catalog stays intact");

		// Cross-tab storage event switching orgB -> orgA resets branchId again and detaches cleanly on cleanup
		safeLocalStorageSetItem("dente_active_branch_id", "branch-from-org-b", true);
		useClinicShellStore.getState().setActiveBranchId("branch-from-org-b");
		const detach = attachOrganizationStorageListener();
		try {
			globalThis.window.dispatchEvent(
				Object.assign(new Event("storage"), { key: "dente_organization_id", newValue: orgA }),
			);
			assert.equal(globalThis.localStorage.getItem("dente_organization_id"), orgA);
			assert.equal(globalThis.localStorage.getItem("dente_active_branch_id"), null);
			assert.equal(useClinicShellStore.getState().activeBranchId, null);

			// Cross-tab removal (newValue: null) MUST also clear active branch, clinic IDs, and PHI cache
			safeLocalStorageSetItem("dente_active_branch_id", "branch-before-org-clear", true);
			useClinicShellStore.getState().setActiveBranchId("branch-before-org-clear");
			useAppStore.getState().setActiveClinicId("branch-before-org-clear");
			inMemoryClinicalCacheMap.set("visit_phi-before-clear", {
				cacheKey: "visit_phi-before-clear",
				entityKind: "visit",
				entityId: "phi-before-clear",
				data: { note: "Секрет перед очисткой" },
				cachedAtMs: Date.now(),
				cachedAtIso: new Date().toISOString(),
			});
			globalThis.window.dispatchEvent(
				Object.assign(new Event("storage"), { key: "dente_organization_id", newValue: null }),
			);
			assert.equal(globalThis.localStorage.getItem("dente_active_branch_id"), null);
			assert.equal(useClinicShellStore.getState().activeBranchId, null);
			assert.equal(useAppStore.getState().activeClinicId, null);
			assert.equal(inMemoryClinicalCacheMap.has("visit_phi-before-clear"), false, "org clear MUST purge PHI cache");
		} finally {
			detach();
		}
		// After detach, storage event MUST NOT mutate branchId
		safeLocalStorageSetItem("dente_active_branch_id", "branch-keep-after-detach", true);
		globalThis.window.dispatchEvent(
			Object.assign(new Event("storage"), { key: "dente_organization_id", newValue: orgB }),
		);
		assert.equal(globalThis.localStorage.getItem("dente_active_branch_id"), "branch-keep-after-detach");
		assert.equal(applyOrganizationSwitchBarrier(orgB, orgB), false);
	});

	it("3. fetchCatalogWithEtag caches ETag, sends If-None-Match, and serves cached payload on 304", async () => {
		const kind: StaticCatalogKind = "mkb10";
		const seenIfNoneMatch: Array<string | null> = [];
		let callCount = 0;

		const mockFetch: typeof fetch = async (_input, init) => {
			callCount += 1;
			const headers = new Headers(init?.headers);
			seenIfNoneMatch.push(headers.get("If-None-Match"));
			if (callCount === 1) {
				return new Response(
					JSON.stringify({
						ok: true,
						catalogKind: "mkb10",
						count: 2,
						etag: '"etag-mkb10-v1"',
						items: [
							{ code: "K02.1", name: "Кариес дентина" },
							{ code: "K04.0", name: "Пульпит" },
						],
					}),
					{
						status: 200,
						headers: {
							"content-type": "application/json",
							ETag: '"etag-mkb10-v1"',
						},
					},
				);
			}
			return new Response(null, { status: 304 });
		};

		const first = await fetchCatalogWithEtag(kind, mockFetch);
		const second = await fetchCatalogWithEtag(kind, mockFetch);

		assert.equal(seenIfNoneMatch[0], null);
		assert.equal(seenIfNoneMatch[1], '"etag-mkb10-v1"');
		assert.equal(extractCatalogItems(first).length, 2);
		assert.equal(extractCatalogItems(second).length, 2);
		assert.equal(Reflect.get(extractCatalogItems(second)[0] ?? {}, "code"), "K02.1");

		const client = new QueryClient({
			defaultOptions: { queries: { retry: false, gcTime: 0 }, mutations: { gcTime: 0 } },
		});
		function CatalogProbe() {
			const query = useCatalogQuery("mkb10", { enabled: false });
			return React.createElement("span", null, String(query.data?.count ?? 0));
		}
		const html = renderToStaticMarkup(
			React.createElement(QueryClientProvider, { client }, React.createElement(CatalogProbe)),
		);
		assert.ok(html.includes("2"));
		client.clear();
	});

	it("4. Keyset pagination advances cursor cleanly and deduplicates overlapping records", async () => {
		const patientUrls: string[] = [];
		const mockPatientsFetch: typeof fetch = async (input) => {
			const url = typeof input === "string" ? input : input.toString();
			patientUrls.push(url);
			if (!url.includes("cursorId=")) {
				return new Response(
					JSON.stringify({
						ok: true,
						items: [
							{ id: "p-1", updatedAt: "2026-12-03T10:00:00.000Z", fullName: "Анна" },
							{ id: "p-2", updatedAt: "2026-12-03T09:00:00.000Z", fullName: "Борис" },
						],
						hasMore: true,
						nextCursorUpdatedAt: "2026-12-03T09:00:00.000Z",
						nextCursorId: "p-2",
					}),
					{ status: 200, headers: { "content-type": "application/json" } },
				);
			}
			return new Response(
				JSON.stringify({
					ok: true,
					items: [
						{ id: "p-2", updatedAt: "2026-12-03T09:00:00.000Z", fullName: "Борис (свежий)" },
						{ id: "p-3", updatedAt: "2026-12-03T08:00:00.000Z", fullName: "Вера" },
					],
					hasMore: false,
					nextCursorUpdatedAt: null,
					nextCursorId: null,
				}),
				{ status: 200, headers: { "content-type": "application/json" } },
			);
		};

		const page1 = await fetchPatientsKeysetPage({ limit: 2, fetchFn: mockPatientsFetch });
		assert.equal(page1.hasMore, true);
		const page2 = await fetchPatientsKeysetPage({
			limit: 2,
			cursorUpdatedAt: page1.nextCursorUpdatedAt,
			cursorId: page1.nextCursorId,
			fetchFn: mockPatientsFetch,
		});
		assert.equal(page2.hasMore, false);
		assert.ok(patientUrls[0]?.includes("envelope=1"));
		assert.ok(patientUrls[1]?.includes("cursorId=p-2"));

		const merged = mergeUniquePatientsById(page1.items, page2.items);
		assert.deepEqual(
			merged.map((p) => p.id),
			["p-1", "p-2", "p-3"],
		);

		const invoicePage = await fetchInvoicesKeysetPage({
			patientId: "p-1",
			limit: 50,
			fetchFn: async () =>
				new Response(
					JSON.stringify({
						success: true,
						items: [{ id: "inv-1", updatedAt: "2026-12-03T11:00:00.000Z" }],
						hasMore: false,
						nextCursorUpdatedAt: null,
						nextCursorId: null,
					}),
					{ status: 200, headers: { "content-type": "application/json" } },
				),
		});
		assert.equal(extractInvoicesFromResponse(invoicePage).length, 1);

		const client = new QueryClient({
			defaultOptions: { queries: { retry: false, gcTime: 0 }, mutations: { gcTime: 0 } },
		});
		function KeysetHooksProbe() {
			const pq = usePatientsKeysetQuery({ orgId: "org-1", enabled: false });
			const iq = useInvoicesKeysetQuery({ orgId: "org-1", enabled: false });
			return React.createElement("div", null, `${pq.status}:${iq.status}`);
		}
		const html = renderToStaticMarkup(
			React.createElement(QueryClientProvider, { client }, React.createElement(KeysetHooksProbe)),
		);
		assert.ok(html.includes("pending:pending"));
		client.clear();
	});

	it("5. 409 Conflict surfaces Conflict409Error with serverEntity/serverUpdatedAt and does not reload /api/dashboard", async () => {
		const calls: string[] = [];
		const conflictFetch: typeof fetch = async (input) => {
			const url = typeof input === "string" ? input : input.toString();
			calls.push(url);
			return new Response(
				JSON.stringify({
					ok: false,
					code: "CONFLICT",
					message: "Запись была обновлена другим сотрудником",
					serverEntity: { id: "pat-1", fullName: "Серверное ФИО" },
					serverUpdatedAt: "2026-12-03T12:05:00.000Z",
				}),
				{ status: 409, headers: { "content-type": "application/json" } },
			);
		};

		const client = new QueryClient({
			defaultOptions: { queries: { retry: false, gcTime: 0 }, mutations: { gcTime: 0 } },
		});
		let capturedConflict: Conflict409Error | null = null;

		await assert.rejects(
			() =>
				executeClinicMutation({
					queryClient: client,
					idempotencyKey: "01944c3e-8d12-7000-8000-000000000001",
					input: {
						patientId: "pat-1",
						patch: { fullName: "Локальное ФИО" },
						expectedUpdatedAt: "2026-12-03T12:00:00.000Z",
					},
					options: {
						endpoint: (input) => `/api/patients/${input.patientId}`,
						method: "PUT",
						responseSchema: {
							safeParse: (v: unknown) => ({ success: true as const, data: v }),
						},
						invalidates: () => [clinicQueryKeys.patients.all("org-1")],
						offlinePolicy: "online_only_with_retry_toast",
						fetchFn: conflictFetch,
						onConflict409: (err) => {
							capturedConflict = err;
						},
					},
				}),
			(err: unknown) => err instanceof Conflict409Error && err.serverUpdatedAt === "2026-12-03T12:05:00.000Z",
		);
		const conflictErr: unknown = capturedConflict;
		if (!(conflictErr instanceof Conflict409Error)) {
			throw new Error("Expected Conflict409Error to be captured");
		}
		assert.deepEqual(conflictErr.serverEntity, {
			id: "pat-1",
			fullName: "Серверное ФИО",
		});

		function MutationsProbe() {
			const pm = useUpdatePatientMutation("org-1", { fetchFn: conflictFetch });
			const im = useUpdateInvoiceMutation("org-1", { fetchFn: conflictFetch });
			return React.createElement("div", null, `${pm.status}:${im.status}`);
		}
		const html = renderToStaticMarkup(
			React.createElement(QueryClientProvider, { client }, React.createElement(MutationsProbe)),
		);
		assert.ok(html.includes("idle:idle"));
		assert.equal(calls.some((u) => u.includes("/api/dashboard")), false);
		client.clear();
	});

	it("6. Granular domain invalidation and IcdDiagnosesWidget work without /api/dashboard reloads", async () => {
		const client = new QueryClient({
			defaultOptions: { queries: { retry: false, gcTime: 0 }, mutations: { gcTime: 0 } },
		});
		let patientRefetches = 0;
		let dashboardRefetches = 0;

		await client.fetchQuery({
			queryKey: clinicQueryKeys.patients.list("org-test", { q: "" }),
			queryFn: async () => {
				patientRefetches += 1;
				return [{ id: "p-1" }];
			},
		});
		await client.fetchQuery({
			queryKey: clinicQueryKeys.dashboard("org-test"),
			queryFn: async () => {
				dashboardRefetches += 1;
				return { ok: true };
			},
		});

		const observerPat = client.getQueryCache().find({
			queryKey: clinicQueryKeys.patients.list("org-test", { q: "" }),
		});
		const observerDash = client.getQueryCache().find({
			queryKey: clinicQueryKeys.dashboard("org-test"),
		});
		assert.equal(observerPat?.state.isInvalidated, false);
		assert.equal(observerDash?.state.isInvalidated, false);

		await invalidateClinicDomains(client, ["patients", "invoices"], "org-test");

		assert.equal(observerPat?.state.isInvalidated, true);
		assert.equal(observerDash?.state.isInvalidated, false);
		assert.equal(patientRefetches, 1);
		assert.equal(dashboardRefetches, 1);

		const widgetHtml = renderToStaticMarkup(
			React.createElement(
				QueryClientProvider,
				{ client },
				React.createElement(IcdDiagnosesWidget, { patientId: "p-1" }),
			),
		);
		assert.ok(widgetHtml.includes('data-testid="icd-diagnoses-widget"'));
		client.clear();
	});
});
