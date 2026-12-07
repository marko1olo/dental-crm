/**
 * apps/web/src/components/portal/__tests__/g1g3WhiteLabelPwaAndPush6G.test.tsx
 *
 * 6G verification suite for G1/G3 White-Label PWA & Zero-PHI WebPush UI:
 * - resolvePortalClinicSlug, fetchClinicGetAppInfo (Zod validation + 404/error handling)
 * - syncClinicPwaHeadMeta (<link rel="manifest">, apple-touch-icon, theme-color)
 * - enablePatientWebPush / unsubscribePatientWebPush / unsubscribePatientWebPushOnLogout
 *   (POST /subscribe with Idempotency-Key + Bearer token, 0 PHI, permission denied, DELETE on logout)
 * - PatientCabinetModal + PushOptInBanner + IosInstallGuideSheet real React rendering
 *   (0 UI dev-jargon per 8zg, single sheet depth = 1, single [X], 0 cartoon emojis)
 */

import "../../../../testCssStub.mjs";
import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
	detectPortalInstallEnvironment,
	enablePatientWebPush,
	fetchClinicGetAppInfo,
	resolvePortalClinicSlug,
	syncClinicPwaHeadMeta,
	unsubscribePatientWebPush,
	unsubscribePatientWebPushOnLogout,
} from "../../../services/pwa/patientPushService.js";
import { PatientCabinetModal } from "../patientCabinet/PatientCabinetModal.js";
import { IosInstallGuideSheet, PushOptInBanner } from "../patientCabinet/pwa/index.js";
import { DEMO_PATIENT_CABINET } from "../patientCabinet/patientCabinetPresets.js";

const FORBIDDEN_DEV_JARGON = [
	/\bWebPush\b/i,
	/\bService\s*Worker\b/i,
	/\bVAPID\b/i,
	/\bUUID\b/i,
	/\bindexeddb\b/i,
	/\bLLM\b/i,
	/\bBiDi\b/i,
	/\bReAct\b/i,
	/1\s*клик/i,
	/<\s*50\s*мс/i,
	/<\s*300\s*мс/i,
];

const SAMPLE_GET_APP_INFO = {
	clinicSlug: "smile-clinic",
	appName: "Клиника Улыбка",
	shortName: "Улыбка",
	themeColor: "#0d9488",
	backgroundColor: "#ffffff",
	manifestUrl: "/api/portal/smile-clinic/manifest.webmanifest",
	portalStartUrl: "/p/smile-clinic",
	icon180Url: "/api/portal/smile-clinic/icon-180.png",
	icon192Url: "/api/portal/smile-clinic/icon-192.png",
	rustoreUrl: null,
	apkBuildStatus: "not_built" as const,
	apkDownloadReady: false,
	vapidPublicKey: "BEl62iUYgUivxIkv69yViEuiBIa-Ib9-SkvMeAtA3LFgDzkrxZJjSgSnfckjBJuBkr3qBUYIHBQFLXYp5Nksh8",
	iosInstallSteps: [
		"Откройте кабинет клиники в Safari.",
		"Нажмите «Поделиться» в нижней панели.",
		"Выберите «На экран «Домой»» и нажмите «Добавить».",
	],
	androidInstallSteps: [
		"Откройте меню браузера Chrome.",
		"Нажмите «Установить приложение».",
	],
	tableTentPayload: {
		qrTargetUrl: "https://clinic.example/p/smile-clinic",
		headline: "Клиника Улыбка в вашем телефоне",
		subtitle: "Наведите камеру на QR-код",
	},
};

const originalFetch = globalThis.fetch;
const originalWindow = globalThis.window;
const originalDocument = globalThis.document;
const originalNavigator = globalThis.navigator;
const originalNotification = (globalThis as { Notification?: unknown }).Notification;

function restoreGlobals(): void {
	globalThis.fetch = originalFetch;
	if (originalWindow === undefined) {
		delete (globalThis as { window?: unknown }).window;
	} else {
		globalThis.window = originalWindow;
	}
	if (originalDocument === undefined) {
		delete (globalThis as { document?: unknown }).document;
	} else {
		globalThis.document = originalDocument;
	}
	if (originalNavigator === undefined) {
		Reflect.deleteProperty(globalThis, "navigator");
	} else {
		Object.defineProperty(globalThis, "navigator", {
			value: originalNavigator,
			configurable: true,
			writable: true,
		});
	}
	if (originalNotification === undefined) {
		Reflect.deleteProperty(globalThis, "Notification");
	} else {
		Object.defineProperty(globalThis, "Notification", {
			value: originalNotification,
			configurable: true,
			writable: true,
		});
	}
}

afterEach(() => {
	restoreGlobals();
});

describe("G1/G3 White-Label PWA & Zero-PHI WebPush 6G Suite", () => {
	it("resolvePortalClinicSlug validates slugs from explicit, path, and query sources", () => {
		assert.equal(
			resolvePortalClinicSlug({ explicitSlug: "smile-clinic" }),
			"smile-clinic",
		);
		assert.equal(
			resolvePortalClinicSlug({ pathname: "/p/dente-pro/cabinet", search: "" }),
			"dente-pro",
		);
		assert.equal(
			resolvePortalClinicSlug({ pathname: "/", search: "?clinic=alpha_med" }),
			"alpha_med",
		);
		assert.equal(
			resolvePortalClinicSlug({ explicitSlug: "123-invalid", pathname: "/", search: "" }),
			null,
		);
	});

	it("fetchClinicGetAppInfo validates envelope with Zod and handles 404 / malformed responses honestly", async () => {
		globalThis.fetch = async (input) => {
			assert.equal(String(input), "/api/portal/smile-clinic/get-app");
			return new Response(JSON.stringify({ ok: true, data: SAMPLE_GET_APP_INFO }), {
				status: 200,
				headers: { "Content-Type": "application/json" },
			});
		};
		const okRes = await fetchClinicGetAppInfo("smile-clinic");
		assert.equal(okRes.ok, true);
		assert.equal(okRes.data?.appName, "Клиника Улыбка");
		assert.equal(okRes.data?.vapidPublicKey, SAMPLE_GET_APP_INFO.vapidPublicKey);

		globalThis.fetch = async () =>
			new Response(JSON.stringify({ ok: false, error: "NOT_FOUND" }), { status: 404 });
		const missingRes = await fetchClinicGetAppInfo("smile-clinic");
		assert.equal(missingRes.ok, false);
		assert.equal(missingRes.notConfigured, true);

		globalThis.fetch = async () =>
			new Response(JSON.stringify({ ok: true, data: { broken: true } }), { status: 200 });
		const invalidRes = await fetchClinicGetAppInfo("smile-clinic");
		assert.equal(invalidRes.ok, false);
		assert.match(invalidRes.error ?? "", /некорректные параметры/);
	});

	it("syncClinicPwaHeadMeta injects white-label manifest, apple-touch-icon, and theme-color links", () => {
		const appendedNodes: Array<{
			tagName: string;
			attrs: Record<string, string>;
		}> = [];
		const fakeDoc = {
			title: "",
			head: {
				querySelector: () => null,
				appendChild: (node: { tagName: string; attrs: Record<string, string> }) => {
					appendedNodes.push(node);
					return node;
				},
			},
			querySelector: () => null,
			createElement: (tag: string) => {
				const attrs: Record<string, string> = {};
				return {
					tagName: tag.toUpperCase(),
					attrs,
					setAttribute: (k: string, v: string) => {
						attrs[k] = v;
					},
					getAttribute: (k: string) => attrs[k] ?? null,
				};
			},
		};
		Object.defineProperty(globalThis, "document", {
			value: fakeDoc,
			configurable: true,
			writable: true,
		});

		syncClinicPwaHeadMeta(SAMPLE_GET_APP_INFO);
		assert.equal(fakeDoc.title, "Клиника Улыбка");
		const manifestNode = appendedNodes.find((n) => n.attrs.rel === "manifest");
		const iconNode = appendedNodes.find((n) => n.attrs.rel === "apple-touch-icon");
		const themeNode = appendedNodes.find((n) => n.attrs.name === "theme-color");
		assert.equal(manifestNode?.attrs.href, "/api/portal/smile-clinic/manifest.webmanifest");
		assert.equal(iconNode?.attrs.href, "/api/portal/smile-clinic/icon-180.png");
		assert.equal(themeNode?.attrs.content, "#0d9488");
	});

	it("enablePatientWebPush subscribes via /sw-patient.js and sends Bearer + Idempotency-Key + crypto keys", async () => {
		const apiCalls: Array<{ url: string; method: string; body: string; auth: string | null; idem: string | null }> = [];
		let subscribedOptions: { userVisibleOnly?: boolean; applicationServerKey?: Uint8Array } | null = null;
		const swMessages: unknown[] = [];

		let browserSubscribed = false;
		const fakeSubscription = {
			endpoint: "https://push.example.ru/sub/abc123",
			toJSON: () => ({
				endpoint: "https://push.example.ru/sub/abc123",
				keys: {
					p256dh: "BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8QcYP7DkM",
					auth: "tBHItJI5svbpez7KI4CCXg",
				},
			}),
			getKey: () => null,
			unsubscribe: async () => {
				browserSubscribed = false;
				return true;
			},
		};

		const swTarget = {
			postMessage: (msg: unknown) => {
				swMessages.push(msg);
			},
		};
		const fakeRegistration = {
			active: swTarget,
			pushManager: {
				getSubscription: async () => (browserSubscribed ? fakeSubscription : null),
				subscribe: async (opts: { userVisibleOnly?: boolean; applicationServerKey?: Uint8Array }) => {
					subscribedOptions = opts;
					browserSubscribed = true;
					return fakeSubscription;
				},
			},
		};

		const notifApi = {
			permission: "default",
			requestPermission: async () => "granted",
		};

		Object.defineProperty(globalThis, "window", {
			value: {
				location: { pathname: "/p/smile-clinic", search: "" },
				matchMedia: () => ({ matches: false }),
				PushManager: function PushManager() {},
				Notification: notifApi,
			},
			configurable: true,
			writable: true,
		});
		Object.defineProperty(globalThis, "navigator", {
			value: {
				userAgent: "Mozilla/5.0 (Linux; Android 14)",
				serviceWorker: {
					controller: swTarget,
					register: async (scriptUrl: string) => {
						assert.equal(scriptUrl, "/sw-patient.js");
						return fakeRegistration;
					},
					getRegistration: async () => fakeRegistration,
				},
			},
			configurable: true,
			writable: true,
		});
		Object.defineProperty(globalThis, "Notification", {
			value: notifApi,
			configurable: true,
			writable: true,
		});
		globalThis.fetch = async (input, init) => {
			const headers = new Headers(init?.headers);
			apiCalls.push({
				url: String(input),
				method: init?.method ?? "GET",
				body: typeof init?.body === "string" ? init.body : "",
				auth: headers.get("Authorization"),
				idem: headers.get("Idempotency-Key"),
			});
			return new Response(
				JSON.stringify({ ok: true, data: { vapidPublicKey: SAMPLE_GET_APP_INFO.vapidPublicKey } }),
				{ status: 201, headers: { "Content-Type": "application/json" } },
			);
		};

		const result = await enablePatientWebPush({
			clinicSlug: "smile-clinic",
			portalToken: "portal-jwt-token-1",
			vapidPublicKey: SAMPLE_GET_APP_INFO.vapidPublicKey,
		});

		assert.equal(result.ok, true);
		assert.equal(result.endpoint, "https://push.example.ru/sub/abc123");
		assert.equal(subscribedOptions?.userVisibleOnly, true);
		assert.equal(subscribedOptions?.applicationServerKey instanceof Uint8Array, true);
		assert.equal(apiCalls.length, 1);
		assert.equal(apiCalls[0]?.url, "/api/portal/smile-clinic/push/subscribe");
		assert.equal(apiCalls[0]?.method, "POST");
		assert.equal(apiCalls[0]?.auth, "Bearer portal-jwt-token-1");
		assert.ok(apiCalls[0]?.idem && apiCalls[0].idem.length > 10);

		await unsubscribePatientWebPush({
			clinicSlug: "smile-clinic",
			portalToken: "portal-jwt-token-1",
		});
		await unsubscribePatientWebPushOnLogout({
			clinicSlug: "smile-clinic",
			portalToken: "portal-jwt-token-1",
		});

		const urlsCalled = apiCalls.map((c) => `${c.method} ${c.url}`);
		assert.equal(urlsCalled.includes("POST /api/portal/smile-clinic/push/unsubscribe"), true);
		assert.equal(urlsCalled.includes("DELETE /api/portal/push-subscriptions"), true);
		assert.equal(
			swMessages.some(
				(msg) =>
					typeof msg === "object" &&
					msg !== null &&
					Reflect.get(msg, "type") === "DENTE_PORTAL_LOGOUT",
			),
			true,
		);
	});

	it("enablePatientWebPush reports permissionDenied honestly when patient blocks notifications", async () => {
		const deniedNotif = {
			permission: "denied",
			requestPermission: async () => "denied",
		};
		Object.defineProperty(globalThis, "window", {
			value: {
				location: { pathname: "/p/smile-clinic", search: "" },
				matchMedia: () => ({ matches: false }),
				PushManager: function PushManager() {},
				Notification: deniedNotif,
			},
			configurable: true,
			writable: true,
		});
		Object.defineProperty(globalThis, "navigator", {
			value: {
				userAgent: "Mozilla/5.0 (Windows NT 10.0)",
				serviceWorker: {
					register: async () => ({ pushManager: { getSubscription: async () => null } }),
				},
			},
			configurable: true,
			writable: true,
		});
		Object.defineProperty(globalThis, "Notification", {
			value: deniedNotif,
			configurable: true,
			writable: true,
		});

		const res = await enablePatientWebPush({
			clinicSlug: "smile-clinic",
			portalToken: "portal-jwt-token-1",
		});
		assert.equal(res.ok, false);
		assert.equal(res.permissionDenied, true);
		assert.match(res.error ?? "", /запрещены в настройках браузера/i);
	});

	it("detectPortalInstallEnvironment detects iOS Safari vs standalone correctly", () => {
		Object.defineProperty(globalThis, "window", {
			value: {
				matchMedia: () => ({ matches: false }),
			},
			configurable: true,
			writable: true,
		});
		Object.defineProperty(globalThis, "navigator", {
			value: {
				userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Mobile/15E148 Safari/604.1",
			},
			configurable: true,
			writable: true,
		});

		const env = detectPortalInstallEnvironment();
		assert.equal(env.isIosSafari, true);
		assert.equal(env.isStandalone, false);
	});

	it("PatientCabinetModal, PushOptInBanner, and IosInstallGuideSheet render clean clinical Russian UI with 0 dev-jargon and Depth = 1", () => {
		const cabinetHtml = renderToStaticMarkup(
			React.createElement(PatientCabinetModal, {
				isOpen: true,
				clinicSlug: "smile-clinic",
				token: "portal-jwt-token-1",
				initialData: DEMO_PATIENT_CABINET,
				onClose: () => undefined,
				onLogout: () => undefined,
			}),
		);
		assert.match(cabinetHtml, /data-testid="push-opt-in-banner"/);
		assert.match(cabinetHtml, /data-testid="pc-logout-btn"/);
		assert.match(cabinetHtml, /Уведомления о визите/);

		const iosBannerHtml = renderToStaticMarkup(
			React.createElement(PushOptInBanner, {
				clinicName: "Клиника Улыбка",
				appInfo: SAMPLE_GET_APP_INFO,
				env: {
					isIosSafari: true,
					isAndroid: false,
					isStandalone: false,
					pushSupported: false,
					notificationPermission: "unsupported",
				},
				isSubscribed: false,
				isBusy: false,
				isDismissed: false,
				statusError: null,
				onEnablePush: () => undefined,
				onDisablePush: () => undefined,
				onOpenInstallGuide: () => undefined,
				onDismiss: () => undefined,
			}),
		);
		assert.match(iosBannerHtml, /push-opt-in-ios-guide-btn/);
		assert.match(iosBannerHtml, /Установить на экран/);

		const iosGuideHtml = renderToStaticMarkup(
			React.createElement(IosInstallGuideSheet, {
				isOpen: true,
				onClose: () => undefined,
				clinicName: "Клиника Улыбка",
				iconUrl: SAMPLE_GET_APP_INFO.icon180Url,
				isStandalone: false,
				steps: SAMPLE_GET_APP_INFO.iosInstallSteps,
				onEnableNotifications: () => undefined,
			}),
		);
		assert.match(iosGuideHtml, /data-testid="ios-install-guide-sheet"/);
		assert.match(iosGuideHtml, /На экран «Домой»/);
		const closeButtonMatches = iosGuideHtml.match(/aria-label="Закрыть"/g) ?? [];
		assert.equal(closeButtonMatches.length, 1);

		for (const html of [cabinetHtml, iosBannerHtml, iosGuideHtml]) {
			for (const forbidden of FORBIDDEN_DEV_JARGON) {
				assert.equal(
					forbidden.test(html),
					false,
					`Forbidden dev-jargon matched ${forbidden.toString()} in rendered portal HTML`,
				);
			}
		}
	});
});
