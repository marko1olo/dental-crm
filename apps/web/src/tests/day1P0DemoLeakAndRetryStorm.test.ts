import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import React, { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { Dashboard } from "@dental/shared";
import { AppLoadingState, AppUnlockState, DEFAULT_BOOT_TIMEOUT_MS } from "../AppBootState.js";
import { AppBootSplash } from "../components/common/AppBootSplash.js";
import { getQuickResumeData } from "../components/auth/authSmartIdentity.js";
import { isDemoOrFallbackStaff } from "../components/auth/staffPinPad/staffPinPadApi.js";
import { StaffPinPadSelector } from "../components/auth/staffPinPad/StaffPinPadSelector.js";
import {
	DEMO_CHIEF_DOCTOR,
	resolveInitialSelectedStaff,
} from "../components/auth/staffUnlockState.js";
import { useDashboardLoaderLogic } from "../hooks/domains/useDashboardLoaderLogic.js";
import { HttpResponseError } from "../lib/apiResponseHandler.js";
import { DEMO_SHOWCASE_ORG_ID, setRuntimeDemoMode } from "../lib/demoMode.js";
import { shouldRetryClinicQuery } from "../lib/queryClient.js";
import {
	CIRCUIT_BREAKER_COOLDOWN_MS,
	CIRCUIT_BREAKER_FAILURE_THRESHOLD,
	CircuitBreaker,
	globalCircuitBreaker,
	resilientFetch,
} from "../lib/resilience/apiClientResilience.js";
import { clearInMemoryStorageCache } from "../lib/safeLocalStorage.js";
import { resolveClinicFallbackWsUrl, resolveClinicWsUrl } from "../lib/wsUrlResolver.js";
import {
	cacheActiveStaffUser,
	clearOfflineClinicCaches,
	createOfflineFallbackDashboard,
	getCachedActiveStaffUser,
	getCachedClinicDashboard,
	getCachedClinicProfile,
	getCachedStaffList,
} from "../services/offline/offlineStorage.js";
import { safeLocalStorageSetJson } from "../services/offline/storage/idbLocalStorageFallback.js";
import { DENTE_CACHED_CLINIC_PROFILE_KEY } from "../services/offline/storage/constants.js";
import { resolveTelephonyFallbackWsUrl } from "../store/telephonyStore.js";

function renderHookProbe<T>(hookFn: () => T): T {
	let result!: T;
	function Probe() {
		result = hookFn();
		return createElement("span", null, "probe");
	}
	renderToStaticMarkup(createElement(Probe));
	return result;
}

describe("Day-1 P0 Remediation: Zero demo leaks, bounded 503 retries, Vite WS proxy & splash", () => {
	beforeEach(() => {
		setRuntimeDemoMode(false);
		clearInMemoryStorageCache();
		clearOfflineClinicCaches();
		globalCircuitBreaker.reset();
	});

	afterEach(() => {
		setRuntimeDemoMode(false);
		clearInMemoryStorageCache();
		clearOfflineClinicCaches();
		globalCircuitBreaker.reset();
	});

	it("P0-1a: real clinic 503 without cache emits honest offline error with 0 demo leaks and 0 secondary fan-out", async () => {
		const capturedDashboards: Array<Dashboard | null> = [];
		let errorText = "";
		let speechRefreshes = 0;
		let healthChecks = 0;

		const prevFetch = globalThis.fetch;
		globalThis.fetch = async () =>
			new Response(JSON.stringify({ error: "ServiceUnavailable" }), {
				status: 503,
				headers: { "Content-Type": "application/json" },
			});
		try {
			const { loadDashboard } = renderHookProbe(() =>
				useDashboardLoaderLogic({
					authRef: { current: { denteClinicalReadHeaders: () => ({}) } },
					setDashboard: (d) => capturedDashboards.push(d),
					setAccessUnlockRequired: () => {},
					setAccessUnlockMessage: () => {},
					showToast: () => {},
					setError: (err) => {
						errorText = err;
					},
					loadPersistenceHealthRef: {
						current: () => {
							healthChecks += 1;
						},
					},
					refreshSpeechRuntimeRef: {
						current: () => {
							speechRefreshes += 1;
						},
					},
				}),
			);
			await loadDashboard();
		} finally {
			globalThis.fetch = prevFetch;
		}

		assert.equal(capturedDashboards.length, 0, "Must NOT fabricate a demo dashboard on Day-1 real 503");
		assert.ok(errorText.length > 0, "Must surface retryable error text");
		assert.equal(errorText.includes("503"), false, "Must not leak raw HTTP 503 status");
		assert.equal(speechRefreshes, 0, "Must not fan out speech refresh on failed dashboard");
		assert.equal(healthChecks, 0, "Must not fan out persistence health check on failed dashboard");
	});

	it("P0-1b: real clinic 503 with cached real profile uses real org/staff only (0 DEMO_SHOWCASE_ORG_ID, 0 demo-doctor-chief)", async () => {
		const realOrgId = "99990000-0000-7000-8000-000000000042";
		safeLocalStorageSetJson(
			DENTE_CACHED_CLINIC_PROFILE_KEY,
			{ organizationId: realOrgId, clinicName: "Клиника Север", mode: "small_clinic" },
			true,
		);
		cacheActiveStaffUser({
			id: "real-user-77",
			organizationId: realOrgId,
			fullName: "Орлова Ольга",
			role: "doctor",
		});

		const capturedDashboards: Array<Dashboard | null> = [];
		const prevFetch = globalThis.fetch;
		globalThis.fetch = async () => new Response("{}", { status: 503 });
		try {
			const { loadDashboard } = renderHookProbe(() =>
				useDashboardLoaderLogic({
					authRef: { current: { denteClinicalReadHeaders: () => ({}) } },
					setDashboard: (d) => capturedDashboards.push(d),
					setAccessUnlockRequired: () => {},
					setAccessUnlockMessage: () => {},
					showToast: () => {},
					setError: () => {},
					loadPersistenceHealthRef: { current: undefined },
					refreshSpeechRuntimeRef: { current: undefined },
				}),
			);
			await loadDashboard();
		} finally {
			globalThis.fetch = prevFetch;
		}

		assert.equal(capturedDashboards.length, 1);
		const dash = capturedDashboards[0];
		assert.ok(dash);
		assert.equal(dash.clinicSettings.profile.organizationId, realOrgId);
		assert.notEqual(dash.clinicSettings.profile.organizationId, DEMO_SHOWCASE_ORG_ID);
		assert.equal(dash.clinicName, "Клиника Север");
		assert.equal(dash.clinicSettings.staff.length, 1);
		assert.equal(dash.clinicSettings.staff[0]?.id, "real-user-77");
		assert.notEqual(dash.clinicSettings.staff[0]?.id, "demo-doctor-chief");
		assert.equal(dash.clinicSettings.chairs.length, 0);
		assert.equal(dash.patients.length, 0);
		assert.equal(dash.shiftIntelligence.modeFit.title, "Клиника");
	});

	it("P0-1c: authSmartIdentity, staffUnlockState, staffPinPadApi & StaffPinPadSelector isolate demo profiles", () => {
		cacheActiveStaffUser({ fullName: "Случайный кэш без ID" });
		const resume = getQuickResumeData();
		assert.equal(resume.hasResume, false);
		assert.equal(resume.rawUser, null);

		assert.equal(
			isDemoOrFallbackStaff({ id: DEMO_CHIEF_DOCTOR.id, fullName: "Доктор Демо", role: "doctor" }),
			false,
		);
		assert.equal(
			isDemoOrFallbackStaff({ id: "01a00000-0000-0003-000000000001", fullName: "Фейк", role: "doctor" }),
			false,
		);

		for (const phase of ["loading", "failed", "empty"] as const) {
			assert.equal(
				resolveInitialSelectedStaff({
					activeStaff: [],
					listPhase: phase,
					isDemoMode: false,
					demoFallbackUser: DEMO_CHIEF_DOCTOR,
				}),
				null,
			);
			const html = renderToStaticMarkup(
				React.createElement(StaffPinPadSelector, {
					listPhase: phase,
					activeStaff: [],
					selectedUser: null,
					staffListStatus: phase === "failed" ? 503 : null,
					onSelectUser: () => {},
					onRetryStaffList: () => {},
					onClinicLogout: () => {},
				}),
			);
			assert.equal(html.includes("Доктор Демо"), false, `Real clinic phase=${phase} must not show Доктор Демо`);
			assert.equal(html.includes("demo-doctor-chief"), false);
		}
	});

	it("P0-2a: shouldRetryClinicQuery blocks 502/503/504/4xx double-retry and CircuitBreaker fails fast on GET cooldown", async () => {
		for (const status of [400, 401, 403, 404, 409, 429, 502, 503, 504]) {
			assert.equal(shouldRetryClinicQuery(0, new HttpResponseError("err", status)), false);
		}
		assert.equal(shouldRetryClinicQuery(0, new Error("boom")), true);
		assert.equal(shouldRetryClinicQuery(1, new Error("boom")), false);

		// Exponential cooldown progression on repeated trips
		const cb = new CircuitBreaker();
		const realNow = Date.now;
		let nowMs = 1_000_000;
		Date.now = () => nowMs;
		try {
			cb.trip("offline-cache");
			nowMs += CIRCUIT_BREAKER_COOLDOWN_MS - 1;
			assert.equal(cb.getState(), "offline-cache");
			nowMs += 1;
			assert.equal(cb.getState(), "half-open");
			// Second consecutive trip doubles cooldown to 20s
			cb.trip("offline-cache");
			nowMs += CIRCUIT_BREAKER_COOLDOWN_MS;
			assert.equal(cb.getState(), "offline-cache");
			nowMs += CIRCUIT_BREAKER_COOLDOWN_MS;
			assert.equal(cb.getState(), "half-open");
			// Success resets cooldown progression
			cb.recordSuccess();
			assert.equal(cb.getState(), "closed");
		} finally {
			Date.now = realNow;
		}

		// Fan-out storm guard: once 5 failures trip the breaker, 10 GETs make 0 network calls
		let networkCalls = 0;
		const fetch503: typeof fetch = async () => {
			networkCalls += 1;
			return new Response("{}", { status: 503 });
		};
		for (let i = 0; i < CIRCUIT_BREAKER_FAILURE_THRESHOLD; i += 1) {
			await resilientFetch("/api/branches", { method: "GET" }, { fetchFn: fetch503, maxRetries: 0 });
		}
		assert.equal(networkCalls, CIRCUIT_BREAKER_FAILURE_THRESHOLD);
		assert.equal(globalCircuitBreaker.getState(), "offline-cache");

		for (const url of [
			"/api/branches",
			"/api/branches",
			"/api/bootstrap",
			"/api/onboarding/v2/my-progress",
			"/api/settings/v2/resolved",
		]) {
			const res = await resilientFetch(url, { method: "GET" }, { fetchFn: fetch503, maxRetries: 3 });
			assert.equal(res.status, 503);
		}
		assert.equal(networkCalls, CIRCUIT_BREAKER_FAILURE_THRESHOLD, "Cooldown GETs must fail fast with 0 network calls");
	});

	it("P0-1d: demo cache read-path rejects stale DEMO_SHOWCASE_ORG_ID & demo-doctor-chief after switching to real clinic", () => {
		setRuntimeDemoMode(true);
		const demoSnap = createOfflineFallbackDashboard();
		safeLocalStorageSetJson("dente_cached_dashboard_v1", demoSnap, true);
		safeLocalStorageSetJson(
			DENTE_CACHED_CLINIC_PROFILE_KEY,
			{ organizationId: DEMO_SHOWCASE_ORG_ID, clinicName: "Демо-кабинет" },
			true,
		);
		cacheActiveStaffUser({
			id: DEMO_CHIEF_DOCTOR.id,
			organizationId: DEMO_SHOWCASE_ORG_ID,
			fullName: "Доктор Демо (Главный врач)",
			role: "doctor",
		});

		setRuntimeDemoMode(false);
		safeLocalStorageSetJson("dente_cached_staff_list", [DEMO_CHIEF_DOCTOR], true);
		assert.equal(getCachedClinicDashboard(), null);
		assert.equal(getCachedClinicProfile(), null);
		assert.equal(getCachedActiveStaffUser(), null);
		assert.equal(getCachedStaffList(), null);
	});

	it("P0-2b: WS URL resolution covers Vite proxy, Electron same-origin :4100, and Caddy HTTPS wss://", () => {
		const devLoc = {
			protocol: "http:",
			host: "127.0.0.1:5173",
			hostname: "127.0.0.1",
			port: "5173",
		};
		assert.equal(
			resolveClinicFallbackWsUrl("/api/ws/schedule", {
				envWsUrl: undefined,
				envApiOrigin: undefined,
				lanServerUrl: null,
				activeBaseUrl: null,
				location: devLoc,
				allowDevPortFallback: false,
			}),
			"",
		);
		assert.equal(
			resolveClinicFallbackWsUrl("/api/ws/schedule", {
				envWsUrl: undefined,
				envApiOrigin: undefined,
				lanServerUrl: null,
				activeBaseUrl: null,
				location: devLoc,
				allowDevPortFallback: true,
			}),
			"ws://127.0.0.1:4100/api/ws/schedule",
		);
		// Caddy HTTPS production
		assert.equal(
			resolveClinicWsUrl("/api/ws/schedule", {
				envWsUrl: undefined,
				envApiOrigin: undefined,
				lanServerUrl: null,
				activeBaseUrl: null,
				location: {
					protocol: "https:",
					host: "app.dentecrm.ru",
					hostname: "app.dentecrm.ru",
					port: "",
				},
			}),
			"wss://app.dentecrm.ru/api/ws/schedule",
		);
		// Electron serving UI and API from same-origin :4100
		assert.equal(
			resolveClinicWsUrl("/api/ws/schedule", {
				envWsUrl: undefined,
				envApiOrigin: undefined,
				lanServerUrl: null,
				activeBaseUrl: null,
				location: {
					protocol: "http:",
					host: "127.0.0.1:4100",
					hostname: "127.0.0.1",
					port: "4100",
				},
			}),
			"ws://127.0.0.1:4100/api/ws/schedule",
		);
		// Vite dev proxy same-origin :5173
		assert.equal(
			resolveClinicWsUrl("/api/ws/schedule", {
				envWsUrl: undefined,
				envApiOrigin: undefined,
				lanServerUrl: null,
				activeBaseUrl: null,
				location: devLoc,
			}),
			"ws://127.0.0.1:5173/api/ws/schedule",
		);

		const prevWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
		Object.defineProperty(globalThis, "window", {
			configurable: true,
			value: { location: devLoc },
		});
		try {
			assert.equal(resolveTelephonyFallbackWsUrl(), "");
		} finally {
			if (prevWindow) {
				Object.defineProperty(globalThis, "window", prevWindow);
			} else {
				Reflect.deleteProperty(globalThis, "window");
			}
		}
	});

	it("P1-2: createRoot registry reuses a single Root per container across HMR reloads", async () => {
		const { getOrCreateAppRoot } = await import("../main.js");
		let createCalls = 0;
		const fakeCreateRoot = (_el: { readonly id: string }) => {
			createCalls += 1;
			return {
				render: () => {},
				unmount: () => {},
			};
		};
		const containerA = { id: "root-a" };
		const containerB = { id: "root-b" };

		const rootA1 = getOrCreateAppRoot(containerA, fakeCreateRoot);
		const rootA2 = getOrCreateAppRoot(containerA, fakeCreateRoot);
		const rootB1 = getOrCreateAppRoot(containerB, fakeCreateRoot);

		assert.equal(rootA1, rootA2);
		assert.notEqual(rootA1, rootB1);
		assert.equal(createCalls, 2);
	});

	it("P2-4: boot splash uses 10s cold-start threshold and removes DENTE branding", () => {
		assert.equal(DEFAULT_BOOT_TIMEOUT_MS, 10_000);
		const splashHtml = renderToStaticMarkup(React.createElement(AppBootSplash));
		const loadingHtml = renderToStaticMarkup(
			React.createElement(AppLoadingState, { message: "Загрузка" }),
		);
		const unlockHtml = renderToStaticMarkup(
			React.createElement(AppUnlockState, {
				accessMessage: "Нужен вход",
				adminSecretDraft: "",
				onAdminSecretChange: () => {},
				onUnlock: () => {},
			}),
		);
		for (const html of [splashHtml, loadingHtml, unlockHtml]) {
			assert.equal(html.includes("DENTE"), false);
			assert.ok(html.includes("Dental CRM"));
		}
		assert.ok(splashHtml.includes("<svg"));
		assert.equal(splashHtml.includes(">D<"), false);
	});
});
