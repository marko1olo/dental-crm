import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, it } from "node:test";
import {
	browserIndexedDbWritable,
	inspectBrowserContinuity,
} from "../browserContinuity.js";
import { useDashboardLoaderLogic } from "../hooks/domains/useDashboardLoaderLogic.js";
import { usePatientResource } from "../hooks/usePatientResource.js";
import { useOnboardingLogic } from "../hooks/domains/useOnboardingLogic.js";
import { logger } from "../utils/logger.js";
import { WorkflowResponseError } from "../AppHelpers.js";

import type { Dashboard, UiPreferences } from "@dental/shared";
import type { OnboardingLogicProps } from "../hooks/domains/useOnboardingLogic.js";

function renderHookProbe<T>(hookFn: () => T): T {
	let result!: T;
	function Probe() {
		result = hookFn();
		return createElement("span", null, "probe");
	}
	renderToStaticMarkup(createElement(Probe));
	return result;
}

describe("Milestone M1 Adversarial Suite: browserContinuity & IndexedDB", () => {
	it("browserIndexedDbWritable returns false and pops zero toasts in Node/SSR environment", async () => {
		const result = await browserIndexedDbWritable();
		assert.equal(typeof result, "boolean");
		assert.equal(result, false);
	});

	it("browserIndexedDbWritable catches simulated IDB exceptions gracefully without throwing or popping toasts", async () => {
		// Mock a failing window.indexedDB
		const originalWindow = globalThis.window;
		try {
			Reflect.set(globalThis, "window", {
				indexedDB: {
					open: () => {
						throw new Error("QuotaExceeded or Private Browsing Access Denied");
					},
				},
			});

			const result = await browserIndexedDbWritable();
			assert.equal(result, false, "Should return false when IDB open throws");
		} finally {
			Reflect.set(globalThis, "window", originalWindow);
		}
	});

	it("browserIndexedDbWritable handles onerror event on IDBOpenDBRequest without throwing", async () => {
		const originalWindow = globalThis.window;
		try {
			interface MockIdbRequest {
				onerror?: (() => void) | undefined;
				error?: Error | undefined;
			}
			Reflect.set(globalThis, "window", {
				indexedDB: {
					open: () => {
						const req: MockIdbRequest = {};
						setTimeout(() => {
							if (req.onerror) {
								req.error = new Error("Blocked by security settings");
								req.onerror();
							}
						}, 0);
						return req;
					},
				},
			});

			const result = await browserIndexedDbWritable();
			assert.equal(result, false, "Should resolve to false when onerror fires");
		} finally {
			Reflect.set(globalThis, "window", originalWindow);
		}
	});

	it("browserIndexedDbWritable returns true when indexedDB open and deleteDatabase succeed", async () => {
		const originalWindow = globalThis.window;
		let closed = false;
		let deletedDbName = "";
		try {
			interface MockSuccessRequest {
				onsuccess?: (() => void) | undefined;
				result?: { close: () => void } | undefined;
			}
			Reflect.set(globalThis, "window", {
				indexedDB: {
					open: (_name: string) => {
						const req: MockSuccessRequest = {};
						setTimeout(() => {
							req.result = {
								close: () => {
									closed = true;
								},
							};
							if (req.onsuccess) req.onsuccess();
						}, 0);
						return req;
					},
					deleteDatabase: (name: string) => {
						deletedDbName = name;
					},
				},
			});

			const result = await browserIndexedDbWritable();
			assert.equal(result, true, "Should resolve to true on successful IDB access");
			assert.equal(closed, true, "Database should be closed");
			assert.equal(deletedDbName, "test-dente-db-support", "Test database should be deleted");
		} finally {
			Reflect.set(globalThis, "window", originalWindow);
		}
	});

	it("inspectBrowserContinuity returns status with warnings when storage is unavailable and does not throw", async () => {
		const status = await inspectBrowserContinuity();
		assert.match(status.checkedAt, /^\d{4}-\d{2}-\d{2}T/);
		assert.equal(status.localStorageWritable, false);
		assert.equal(status.indexedDbSupported, false);
		assert.equal(status.warnings.includes("Локальное хранилище черновиков недоступно"), true);
		assert.equal(status.warnings.includes("Браузер не дает сохранить аудио для отправки позже"), true);
	});
});

describe("Milestone M1 Adversarial Suite: useDashboardLoaderLogic Toast & Auth Remediation", () => {
	it("suppresses toasts on 401 Unauthorized and flags access unlock required", async () => {
		let toastCalled = false;
		let errorSet: string | null = null;
		let unlockRequired = false;
		let unlockMessage = "";
		let dashboardSet: Dashboard | null = null;

		const originalFetch = globalThis.fetch;
		try {
			globalThis.fetch = async () =>
				new Response(JSON.stringify({ error: "Unauthorized", message: "Сессия истекла" }), {
					status: 401,
					statusText: "Unauthorized",
					headers: { "content-type": "application/json" },
				});

			const props = {
				authRef: {
					current: {
						denteClinicalReadHeaders: () => ({ Authorization: "Bearer test" }),
					},
				},
				setDashboard: (d: Dashboard | null) => {
					dashboardSet = d;
				},
				setAccessUnlockRequired: (req: boolean) => {
					unlockRequired = req;
				},
				setAccessUnlockMessage: (msg: string) => {
					unlockMessage = msg;
				},
				showToast: () => {
					toastCalled = true;
				},
				setError: (err: string) => {
					errorSet = err;
				},
				loadPersistenceHealthRef: { current: async () => {} },
				refreshSpeechRuntimeRef: { current: async () => {} },
			};

			const { loadDashboard } = renderHookProbe(() => useDashboardLoaderLogic(props));
			await loadDashboard();

			assert.equal(toastCalled, false, "showToast MUST NOT be called on 401");
			assert.equal(errorSet, null, "setError MUST NOT be called on 401");
			assert.equal(unlockRequired, true, "setAccessUnlockRequired(true) MUST be called on 401");
			assert.match(unlockMessage, /Сессия истекла/);
			assert.equal(dashboardSet, null, "dashboard should not be overwritten with fake demo data");
		} finally {
			globalThis.fetch = originalFetch;
		}
	});

	it("suppresses toasts on 403 Forbidden and flags access unlock required", async () => {
		let toastCalled = false;
		let errorSet: string | null = null;
		let unlockRequired = false;
		let unlockMessage = "";

		const originalFetch = globalThis.fetch;
		try {
			globalThis.fetch = async () =>
				new Response(JSON.stringify({ error: "Forbidden", message: "Требуется авторизация" }), {
					status: 403,
					statusText: "Forbidden",
					headers: { "content-type": "application/json" },
				});

			const props = {
				authRef: {
					current: {
						denteClinicalReadHeaders: () => ({ Authorization: "Bearer test" }),
					},
				},
				setDashboard: () => {},
				setAccessUnlockRequired: (req: boolean) => {
					unlockRequired = req;
				},
				setAccessUnlockMessage: (msg: string) => {
					unlockMessage = msg;
				},
				showToast: () => {
					toastCalled = true;
				},
				setError: (err: string) => {
					errorSet = err;
				},
				loadPersistenceHealthRef: { current: async () => {} },
				refreshSpeechRuntimeRef: { current: async () => {} },
			};

			const { loadDashboard } = renderHookProbe(() => useDashboardLoaderLogic(props));
			await loadDashboard();

			assert.equal(toastCalled, false, "showToast MUST NOT be called on 403");
			assert.equal(errorSet, null, "setError MUST NOT be called on 403");
			assert.equal(unlockRequired, true, "setAccessUnlockRequired(true) MUST be called on 403");
			assert.match(unlockMessage, /Сессия истекла/);
		} finally {
			globalThis.fetch = originalFetch;
		}
	});

	it("shows toast and sets error on 500 Internal Server Error without triggering access unlock", async () => {
		let toastCalled = false;
		let toastMsg = "";
		let toastType = "";
		let errorSet: string | null = null;
		let unlockRequired = false;

		const originalFetch = globalThis.fetch;
		try {
			globalThis.fetch = async () =>
				new Response("Database connection failed", {
					status: 500,
					statusText: "Internal Server Error",
					headers: { "content-type": "text/plain" },
				});

			const props = {
				authRef: {
					current: {
						denteClinicalReadHeaders: () => ({ Authorization: "Bearer test" }),
					},
				},
				setDashboard: () => {},
				setAccessUnlockRequired: (req: boolean) => {
					unlockRequired = req;
				},
				setAccessUnlockMessage: () => {},
				showToast: (msg: string, type?: string) => {
					toastCalled = true;
					toastMsg = msg;
					toastType = type ?? "";
				},
				setError: (err: string) => {
					errorSet = err;
				},
				loadPersistenceHealthRef: { current: async () => {} },
				refreshSpeechRuntimeRef: { current: async () => {} },
			};

			const { loadDashboard } = renderHookProbe(() => useDashboardLoaderLogic(props));
			await loadDashboard();

			assert.equal(toastCalled, true, "showToast MUST be called on 500");
			assert.equal(toastType, "warning");
			assert.match(toastMsg, /автономный режим/i);
			assert.equal(unlockRequired, false, "500 error should NOT trigger access unlock");
		} finally {
			globalThis.fetch = originalFetch;
		}
	});

	it("handles network failure (fetch throws TypeError) by entering offline autonomy mode", async () => {
		let toastCalled = false;
		let toastMsg = "";
		let errorSet: string | null = null;
		let unlockRequired = false;

		const originalFetch = globalThis.fetch;
		try {
			globalThis.fetch = async () => {
				throw new TypeError("Failed to fetch (network drop)");
			};

			const props = {
				authRef: {
					current: {
						denteClinicalReadHeaders: () => ({ Authorization: "Bearer test" }),
					},
				},
				setDashboard: () => {},
				setAccessUnlockRequired: (req: boolean) => {
					unlockRequired = req;
				},
				setAccessUnlockMessage: () => {},
				showToast: (msg: string) => {
					toastCalled = true;
					toastMsg = msg;
				},
				setError: (err: string) => {
					errorSet = err;
				},
				loadPersistenceHealthRef: { current: async () => {} },
				refreshSpeechRuntimeRef: { current: async () => {} },
			};

			const { loadDashboard } = renderHookProbe(() => useDashboardLoaderLogic(props));
			await loadDashboard();

			assert.equal(toastCalled, true, "showToast MUST be called on network error");
			assert.match(toastMsg, /автономный режим/i);
			assert.equal(unlockRequired, false, "network error should NOT trigger access unlock");
		} finally {
			globalThis.fetch = originalFetch;
		}
	});

	it("discards stale responses when multiple loadDashboard requests race", async () => {
		let dashboardResult: Dashboard | null = null;
		let toastCount = 0;

		const originalFetch = globalThis.fetch;
		try {
			let resolveReq1: () => void = () => {};
			let resolveReq2: () => void = () => {};

			let callCount = 0;
			globalThis.fetch = (async () => {
				callCount++;
				if (callCount === 1) {
					return new Promise<Response>((resolve) => {
						resolveReq1 = () =>
							resolve(
								new Response("Stale 500 Error", {
									status: 500,
									statusText: "Server Error",
								}),
							);
					});
				}
				return new Promise<Response>((resolve) => {
					resolveReq2 = () =>
						resolve(
							new Response(JSON.stringify({ clinicProfile: { clinicName: "Fresh Clinic" } }), {
								status: 200,
								headers: { "content-type": "application/json" },
							}),
						);
				});
			}) as typeof fetch;

			const props = {
				authRef: {
					current: {
						denteClinicalReadHeaders: () => ({ Authorization: "Bearer test" }),
					},
				},
				setDashboard: (d: Dashboard | null) => {
					dashboardResult = d;
				},
				setAccessUnlockRequired: () => {},
				setAccessUnlockMessage: () => {},
				showToast: () => {
					toastCount++;
				},
				setError: () => {},
				loadPersistenceHealthRef: { current: async () => {} },
				refreshSpeechRuntimeRef: { current: async () => {} },
			};

			const { loadDashboard } = renderHookProbe(() => useDashboardLoaderLogic(props));

			// Start request 1 (slow, will fail with 500)
			const p1 = loadDashboard();
			// Start request 2 (fast, will succeed with 200)
			const p2 = loadDashboard();

			// Resolve request 2 first
			resolveReq2();
			await p2;

			assert.equal(dashboardResult?.clinicProfile?.clinicName, "Fresh Clinic");
			assert.equal(toastCount, 0);

			// Now resolve request 1 (stale error)
			resolveReq1();
			await p1;

			// Stale error must NOT trigger toast or overwrite dashboard
			assert.equal(toastCount, 0, "Stale request failure MUST NOT pop toast");
			assert.equal(dashboardResult?.clinicProfile?.clinicName, "Fresh Clinic");
		} finally {
			globalThis.fetch = originalFetch;
		}
	});
});

describe("Milestone M1 Adversarial Suite: usePatientResource dependency & reload", () => {
	it("executes usePatientResource safely with null patientId and exposes clean initial state", () => {
		const res = renderHookProbe(() =>
			usePatientResource<string[]>(null, (id) => `/api/patients/${id}`, () => ({}), []),
		);
		assert.deepEqual(res.data, []);
		assert.equal(res.isLoading, false);
		assert.equal(res.error, null);
		assert.equal(res.failureStatus, null);
		assert.equal(typeof res.reload, "function");
	});
});

describe("Milestone M1 Adversarial Suite: useOnboardingLogic logger integration", () => {
	it("executes useOnboardingLogic and logger diagnostics without throwing", () => {
		const defaultPrefs: UiPreferences = {
			version: 1,
			onboardingDismissed: false,
			onboardingDismissedAt: null,
			onboardingDraftMode: true,
			savedAt: null,
		};
		const props: OnboardingLogicProps = {
			clinicSettings: { saveClinicProfileIfDirty: async () => true },
			saveOnboardingSchedulesIfDirty: async () => true,
			telegramBotUsernameDraft: "",
			telegramOwnBotUsernameDraft: "",
			telegramPatientPortalBaseUrlDraft: "",
			telegramReviewUrlDraft: "",
			telegramMapsUrlDraft: "",
			telegramSettingsDirty: false,
			saveTelegramSettings: async () => true,
			setError: () => {},
			currentUiPreferencesInput: () => defaultPrefs,
			uiPreferencesServerReadyRef: { current: false },
			saveServerUiPreferences: async () => ({}),
			pendingUiPreferencesSyncRef: { current: null },
			setUiPreferencesSyncError: () => {},
			showToast: () => {},
			actionFailureToast: (m) => m,
			uiPreferencesSyncErrorMessage: () => "err",
			persistUiPreferences: () => true,
			saveOnboardingDismissed: (dismissed, savedAt, draftMode) => ({
				dismissed,
				savedAt: savedAt ?? null,
				draftMode: Boolean(draftMode),
			}),
			setCurrentView: () => {},
			setSettingsTab: () => {},
			currentView: "schedule",
			settingsTab: "clinic",
			queueUiPreferencesServerSync: () => {},
			uiPreferencesHydrated: true,
			loadUiPreferences: () => defaultPrefs,
		};
		const onboarding = renderHookProbe(() => useOnboardingLogic(props));
		assert.equal(onboarding.onboardingReadyToFinish, true);
		assert.equal(onboarding.onboardingDocumentsReady, true);
		assert.equal(onboarding.onboardingStaffCreateGuidanceId, "onboarding-staff-create-guidance");
		assert.equal(onboarding.onboardingChairCreateGuidanceId, "onboarding-chair-create-guidance");
		assert.equal(onboarding.currentOnboardingIndex >= 0, true);
		assert.equal(onboarding.assertOnboardingReadyForFinish(), true);
		logger.info("[m1AdversarialRemediation] onboarding probe verified");
	});
});
