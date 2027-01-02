/**
 * batch294BrandingLoungeAbortTelephony6G.test.tsx
 *
 * Batch294 6G behavioral tests:
 * 1. generateDoctorEarningsPayslipHtml omits phantom "Стоматологическая клиника",
 *    empty .clinic-sub div, and dangling " • " separator while preserving escaped INN.
 * 2. useDocumentBrandingStore defaults and resets clinicName to "" (no phantom).
 * 3. useLoungeQueueState cancels in-flight requests via AbortController on poll overlap,
 *    unmount, and auth token switch; drops stale responses even if fetch ignores abort;
 *    clears clinic snapshot on auth change/logout and 401/403 in production.
 * 4. IncomingCallerCardCompact preserves Batch283 null balance behavior and renders calm
 *    allergy & acute pain alerts without "!", "Внимание:", or "(Cito)".
 */

import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
	generateDoctorEarningsPayslipHtml,
	type PatientFinancialSummary,
} from "@dental/shared";
import { useLoungeQueueState } from "../components/lounge/useLoungeQueueState";
import { useClinicShellStore } from "../store/useClinicShellStore";
import { IncomingCallerCardCompact } from "../components/telephony/incomingCallerCard/IncomingCallerCardCompact";
import { setRuntimeDemoMode } from "../lib/demoMode";
import {
	DENTE_STAFF_TOKEN_KEY,
	resetInMemoryAuthTokens,
	safeLocalStorageRemoveItem,
	safeLocalStorageSetItem,
} from "../lib/safeLocalStorage";
import { useDocumentBrandingStore } from "../store/documentBrandingStore";
import { logger } from "../utils/logger.js";
import { createHookRunner } from "./helpers/reactHookTestRunner";

const PHANTOM_CLINIC = "Стоматологическая клиника";

function makeSummary(overrides: Partial<PatientFinancialSummary>): PatientFinancialSummary {
	return {
		balanceRub: 0,
		formattedBalance: "0 ₽",
		hasDebt: false,
		debtRub: 0,
		formattedDebt: "0 ₽",
		hasInsurance: false,
		insuranceName: null,
		policyNumber: null,
		...overrides,
	};
}

function makePayslipBase() {
	return {
		organizationName: "Клиника Восток",
		doctorName: "Орлова А. В.",
		specialtyTitle: "Врач-стоматолог",
		periodFromIso: "2026-12-01T00:00:00.000Z",
		periodToIso: "2026-12-31T00:00:00.000Z",
		grossRevenueRub: 10000,
		netBaseRevenueRub: 10000,
		pieceworkAccruedRub: 3000,
		totalAccruedRub: 3000,
		ndflTaxRub: 390,
		withheldLabRub: 0,
		withheldMaterialRub: 0,
		netPayoutRub: 2610,
	};
}

function makeAbortError(): Error {
	const err = new Error("Aborted");
	err.name = "AbortError";
	return err;
}

describe("Batch294: Doctor payslip branding, DocumentBrandingStore, Lounge AbortController, CallerCard copy (6G)", () => {
	let origFetch: typeof globalThis.fetch;
	let origSetInterval: typeof globalThis.setInterval;
	let origClearInterval: typeof globalThis.clearInterval;
	let origDocDesc: PropertyDescriptor | undefined;
	let origWarn: typeof logger.warn;
	let origBrandingName: string;

	beforeEach(() => {
		origFetch = globalThis.fetch;
		origSetInterval = globalThis.setInterval;
		origClearInterval = globalThis.clearInterval;
		origDocDesc = Object.getOwnPropertyDescriptor(globalThis, "document");
		origWarn = logger.warn;
		origBrandingName = useDocumentBrandingStore.getState().clinicName;
		setRuntimeDemoMode(false);
		resetInMemoryAuthTokens();
		safeLocalStorageSetItem(DENTE_STAFF_TOKEN_KEY, "tok-clinic-a");
	});

	afterEach(() => {
		globalThis.fetch = origFetch;
		globalThis.setInterval = origSetInterval;
		globalThis.clearInterval = origClearInterval;
		logger.warn = origWarn;
		if (origDocDesc) Object.defineProperty(globalThis, "document", origDocDesc);
		else Reflect.deleteProperty(globalThis, "document");
		setRuntimeDemoMode(null);
		resetInMemoryAuthTokens();
		safeLocalStorageRemoveItem(DENTE_STAFF_TOKEN_KEY);
		useDocumentBrandingStore.setState({ clinicName: origBrandingName });
	});

	function installLoungeBrowserEnv() {
		let pollCallback: (() => void) | null = null;
		let clearedIntervals = 0;
		Object.defineProperty(globalThis, "document", {
			configurable: true,
			value: {
				fullscreenElement: null,
				addEventListener: () => {},
				removeEventListener: () => {},
			},
		});
		globalThis.setInterval = ((handler: TimerHandler, timeout?: number) => {
			if (timeout === 15000 && typeof handler === "function") {
				pollCallback = () => {
					handler();
				};
			}
			const handle = origSetInterval(() => {}, 60000);
			if (
				typeof handle === "object" &&
				handle !== null &&
				"unref" in handle &&
				typeof handle.unref === "function"
			) {
				handle.unref();
			}
			return handle;
		}) as typeof setInterval;
		globalThis.clearInterval = ((handle?: ReturnType<typeof setInterval>) => {
			clearedIntervals += 1;
			if (handle !== undefined) origClearInterval(handle);
		}) as typeof clearInterval;

		return {
			getPoll: () => pollCallback,
			getClearedIntervals: () => clearedIntervals,
		};
	}

	it("1. generateDoctorEarningsPayslipHtml omits empty clinic-sub, phantom clinic label, and dangling bullet", () => {
		for (const organizationInn of [undefined, "", "   "] as const) {
			const html = generateDoctorEarningsPayslipHtml({
				...makePayslipBase(),
				organizationInn,
			});
			assert.equal(html.includes(PHANTOM_CLINIC), false, `Phantom leaked for INN=${String(organizationInn)}`);
			assert.equal(html.includes('<div class="clinic-sub">'), false, `Empty clinic-sub leaked for INN=${String(organizationInn)}`);
			assert.equal(html.includes(" • "), false, `Dangling bullet leaked for INN=${String(organizationInn)}`);
		}

		const withInn = generateDoctorEarningsPayslipHtml({
			...makePayslipBase(),
			organizationInn: "  7701234567<tag>  ",
		});
		assert.equal(withInn.includes(PHANTOM_CLINIC), false);
		assert.ok(withInn.includes('<div class="clinic-sub">ИНН: 7701234567&lt;tag&gt;</div>'));
		assert.equal(withInn.includes(" • "), false);
	});

	it("2. useDocumentBrandingStore defaults and resets clinicName to empty string", () => {
		useDocumentBrandingStore.getState().resetToDefaults();
		assert.equal(useDocumentBrandingStore.getState().clinicName, "");
		assert.equal(useDocumentBrandingStore.getState().clinicName.includes(PHANTOM_CLINIC), false);

		useDocumentBrandingStore.getState().updateBranding({ clinicName: "Клиника Аврора" });
		assert.equal(useDocumentBrandingStore.getState().clinicName, "Клиника Аврора");

		useDocumentBrandingStore.getState().resetToDefaults();
		assert.equal(useDocumentBrandingStore.getState().clinicName, "");
	});

	it("3. useLoungeQueueState aborts overlapping polls, drops stale clinic responses across token switch, and suppresses AbortError on unmount", async () => {
		const env = installLoungeBrowserEnv();
		const warnLogs: unknown[][] = [];
		logger.warn = ((...args: unknown[]) => {
			warnLogs.push(args);
		}) as typeof logger.warn;

		interface PendingRequest {
			readonly url: string;
			readonly auth: string | null;
			readonly signal: AbortSignal | undefined;
			readonly resolve: (res: Response) => void;
			readonly reject: (err: unknown) => void;
		}
		const requests: PendingRequest[] = [];

		globalThis.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
			const headers = init?.headers;
			let auth: string | null = null;
			if (headers && typeof headers === "object" && !Array.isArray(headers) && !(headers instanceof Headers)) {
				const rawAuth = Reflect.get(headers, "Authorization");
				auth = typeof rawAuth === "string" ? rawAuth : null;
			}
			return new Promise<Response>((resolve, reject) => {
				requests.push({
					url: String(input),
					auth,
					signal: init?.signal ?? undefined,
					resolve,
					reject,
				});
			});
		}) as typeof fetch;

		const runner = createHookRunner(() => useLoungeQueueState());
		try {
			runner.render(undefined);
			await runner.flushAll();

			assert.equal(requests.length, 1);
			const reqA = requests[0];
			assert.ok(reqA);
			assert.equal(reqA.url, "/api/dashboard/lounge-queue");
			assert.ok(reqA.signal instanceof AbortSignal, "fetch must receive AbortSignal");
			assert.equal(reqA.signal.aborted, false);

			// Switch token from Clinic A to Clinic B before reqA completes
			safeLocalStorageSetItem(DENTE_STAFF_TOKEN_KEY, "tok-clinic-b");
			const poll = env.getPoll();
			assert.ok(poll !== null);
			poll();
			await runner.flushAll();

			assert.equal(requests.length, 2);
			const reqB = requests[1];
			assert.ok(reqB);
			assert.equal(reqA.signal.aborted, true, "Previous in-flight poll must abort on new poll/token change");
			assert.equal(reqB.signal?.aborted, false);
			assert.equal(reqB.auth, "Bearer tok-clinic-b");

			// Resolve Clinic B first
			reqB.resolve(
				new Response(
					JSON.stringify({
						data: {
							clinic: { name: "Клиника Б", phone: "+79002223344", guestWifiSsid: "WifiB" },
							items: [
								{ id: "q-b", cabinetNumber: "Кабинет 2", doctorName: "Иванов И. И.", status: "waiting" },
							],
						},
					}),
					{ status: 200 },
				),
			);
			await runner.flushAll();

			assert.equal(runner.rerender().clinicDisplayName, "Клиника Б");
			assert.equal(runner.rerender().clinicDisplayPhone, "+79002223344");
			assert.equal(runner.rerender().clinicWifiName, "WifiB");
			assert.equal(runner.rerender().queueItems[0]?.id, "q-b");

			// Resolve STALE Clinic A even though abort was ignored by fetch -> MUST NOT overwrite Clinic B!
			reqA.resolve(
				new Response(
					JSON.stringify({
						data: {
							clinic: { name: "Старая Клиника А", phone: "+79001110000", guestWifiSsid: "WifiA" },
							items: [
								{ id: "q-a", cabinetNumber: "Кабинет 1", doctorName: "Петров П. П.", status: "calling" },
							],
						},
					}),
					{ status: 200 },
				),
			);
			await runner.flushAll();

			assert.equal(runner.rerender().clinicDisplayName, "Клиника Б");
			assert.equal(runner.rerender().clinicDisplayPhone, "+79002223344");
			assert.equal(runner.rerender().clinicWifiName, "WifiB");
			assert.equal(runner.rerender().queueItems[0]?.id, "q-b");
			assert.equal(runner.rerender().connectionError, null);

			// Switch to logged-out (no token) -> must immediately clear Clinic B snapshot
			resetInMemoryAuthTokens();
			safeLocalStorageRemoveItem(DENTE_STAFF_TOKEN_KEY);
			poll();
			await runner.flushAll();

			assert.equal(runner.rerender().requiresAuth, true);
			assert.equal(runner.rerender().clinicDisplayName, null);
			assert.equal(runner.rerender().clinicDisplayPhone, null);
			assert.equal(runner.rerender().clinicWifiName, null);
			assert.equal(runner.rerender().queueItems.length, 0);

			// Start another in-flight request, then unmount and reject with AbortError -> 0 warnings, 0 errors
			safeLocalStorageSetItem(DENTE_STAFF_TOKEN_KEY, "tok-clinic-c");
			poll();
			await runner.flushAll();
			assert.equal(requests.length, 3);
			const reqC = requests[2];
			assert.ok(reqC);
			assert.equal(reqC.signal?.aborted, false);

			runner.unmount();
			assert.equal(reqC.signal?.aborted, true, "Unmount must abort in-flight request");
			reqC.reject(makeAbortError());
			await Promise.resolve();
			await Promise.resolve();
			assert.equal(warnLogs.length, 0, `AbortError on unmount must not warn, got ${JSON.stringify(warnLogs)}`);
			assert.ok(env.getClearedIntervals() >= 2);
		} finally {
			if (env.getClearedIntervals() < 2) runner.unmount();
		}
	});

	it("4. useLoungeQueueState clears previous clinic snapshot on HTTP 401/403 in production", async () => {
		const env = installLoungeBrowserEnv();
		let statusCode = 200;
		globalThis.fetch = (async () => {
			if (statusCode === 401) {
				return new Response(JSON.stringify({ error: "Unauthorized" }), { status: 401 });
			}
			return new Response(
				JSON.stringify({
					data: {
						clinic: { name: "Клиника Альфа", phone: "+79005556677", guestWifiSsid: "Alpha" },
						items: [{ id: "item-1", cabinetNumber: "Кабинет 1", doctorName: "Смирнов А. В.", status: "waiting" }],
					},
				}),
				{ status: 200 },
			);
		}) as typeof fetch;

		const runner = createHookRunner(() => useLoungeQueueState());
		try {
			runner.render(undefined);
			await runner.flushAll();
			assert.equal(runner.rerender().clinicDisplayName, "Клиника Альфа");
			assert.equal(runner.rerender().queueItems.length, 1);

			statusCode = 401;
			const poll = env.getPoll();
			assert.ok(poll !== null);
			poll();
			await runner.flushAll();

			assert.equal(runner.rerender().requiresAuth, true);
			assert.equal(runner.rerender().clinicDisplayName, null);
			assert.equal(runner.rerender().clinicDisplayPhone, null);
			assert.equal(runner.rerender().clinicWifiName, null);
			assert.equal(runner.rerender().queueItems.length, 0);
		} finally {
			runner.unmount();
		}
	});

	it("5. IncomingCallerCardCompact keeps calm alerts without '!', 'Внимание:', or '(Cito)' and preserves null balance", () => {
		const html = renderToStaticMarkup(
			React.createElement(IncomingCallerCardCompact, {
				callerName: "Петрова Анна",
				formattedPhone: "+7 999 000-11-22",
				rawPhone: "+79990001122",
				initials: "ПА",
				avatarColors: { bg: "#0f766e", text: "#ffffff" },
				isKnownPatient: true,
				resolvedCategory: "Постоянный",
				hasDebt: false,
				hasDms: false,
				financialSummary: makeSummary({
					balanceRub: null,
					formattedBalance: "Не рассчитан",
					debtRub: null,
					formattedDebt: "Не рассчитан",
				}),
				somaticAlerts: [],
				allergyAlerts: [
					{ id: "a-1", label: "Аллергия на лидокаин", category: "allergy", severity: "high", icon: "" },
				],
				acutePainAlerts: [
					{ id: "p-1", label: "Острая боль", category: "pain", severity: "high", icon: "" },
				],
				upcomingAppointment: null,
			}),
		);

		assert.ok(html.includes('data-testid="incoming-caller-balance-unverified"'));
		assert.ok(html.includes("Не рассчитан"));
		assert.ok(html.includes("В карте отмечена аллергия — уточните препараты"));
		assert.ok(html.includes("Острая боль — предложите ближайший внеочередной приём"));
		assert.equal(html.includes("Внимание:"), false);
		assert.equal(html.includes("(Cito)"), false);
		assert.equal(html.includes("пациента!"), false);
		assert.equal(html.includes("Острая боль!"), false);
	});

	it("6. useLoungeQueueState appends ?clinicId=<activeBranchUuid> and ignores 'all'/non-UUID values", async () => {
		const env = installLoungeBrowserEnv();
		const prevShellBranch = useClinicShellStore.getState().activeBranchId;
		const requestedUrls: string[] = [];
		globalThis.fetch = (async (input: RequestInfo | URL) => {
			requestedUrls.push(String(input));
			return new Response(
				JSON.stringify({ data: { clinic: { name: "Филиал 2", phone: null, guestWifiSsid: null }, items: [] } }),
				{ status: 200 },
			);
		}) as typeof fetch;

		const branchUuid = "11111111-2222-4333-8444-555555555555";
		const runner = createHookRunner(() => useLoungeQueueState());
		try {
			safeLocalStorageSetItem(DENTE_STAFF_TOKEN_KEY, "tok-branch-check");
			useClinicShellStore.setState({ activeBranchId: branchUuid });
			runner.render(undefined);
			await runner.flushAll();
			assert.equal(requestedUrls.at(-1), `/api/dashboard/lounge-queue?clinicId=${branchUuid}`);

			// Non-UUID or "all" must NOT send garbage query string
			useClinicShellStore.setState({ activeBranchId: "all" });
			runner.rerender();
			await runner.flushAll();
			assert.equal(requestedUrls.at(-1), "/api/dashboard/lounge-queue");

			useClinicShellStore.setState({ activeBranchId: "not-a-uuid" });
			runner.rerender();
			await runner.flushAll();
			assert.equal(requestedUrls.at(-1), "/api/dashboard/lounge-queue");
			assert.ok(env.getPoll() !== null);
		} finally {
			runner.unmount();
			useClinicShellStore.setState({ activeBranchId: prevShellBranch });
		}
	});
});
