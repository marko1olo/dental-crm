import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
	attachDenteDeepLinkListener,
	resolveDeepLinkNavigationTarget,
	type DeepLinkAppPluginLike,
	type ResolvedDeepLinkTarget,
} from "../deepLinkListener";
import { parseDenteDeepLink } from "../shareAndDeepLinkBridge";

function createFakeAppPlugin(initialLaunchUrl?: string) {
	let openHandler: ((data: { url?: string | undefined }) => void) | null = null;
	let addCalls = 0;
	let removeCalls = 0;
	const plugin: DeepLinkAppPluginLike = {
		addListener: (_event, cb) => {
			addCalls += 1;
			openHandler = cb;
			return {
				remove: () => {
					removeCalls += 1;
					openHandler = null;
				},
			};
		},
		getLaunchUrl: async () => (initialLaunchUrl ? { url: initialLaunchUrl } : undefined),
	};
	return {
		plugin,
		emitOpen: (url: string | undefined) => {
			openHandler?.({ url });
		},
		getAddCalls: () => addCalls,
		getRemoveCalls: () => removeCalls,
	};
}

describe("A40-23: deepLinkListener (dente:// appUrlOpen & security guards)", () => {
	it("maps valid dente:// and same-origin https:// links into canonical workspace hashes", () => {
		const visit = resolveDeepLinkNavigationTarget(
			"dente://open-visit?patientId=pat-100&visitId=vis-200",
			"https://crm.example.com",
		);
		assert.ok(visit);
		assert.equal(visit.action, "open-visit");
		assert.equal(visit.view, "visit");
		assert.equal(visit.studio, "emr_record");
		assert.equal(visit.hashUrl, "#emr-record?view=visit&patientId=pat-100&visitId=vis-200");

		const patient = resolveDeepLinkNavigationTarget(
			"https://crm.example.com/open-patient?pid=pat_42",
			"https://crm.example.com",
		);
		assert.ok(patient);
		assert.equal(patient.action, "open-patient");
		assert.equal(patient.hashUrl, "#patient-card?view=patients&patientId=pat_42");

		const invoice = resolveDeepLinkNavigationTarget(
			"dente://open-invoice?patientId=pat-1&invoiceId=inv-9",
			"https://crm.example.com",
		);
		assert.ok(invoice);
		assert.equal(invoice.hashUrl, "#cashbox?view=finance&patientId=pat-1&invoiceId=inv-9");

		const tax = resolveDeepLinkNavigationTarget(
			"dente://open-tax-cert?patientId=pat-7",
			"https://crm.example.com",
		);
		assert.ok(tax);
		assert.equal(tax.hashUrl, "#egisz-certificates?view=documents&patientId=pat-7&section=tax_deduction");

		const sanpin = resolveDeepLinkNavigationTarget("dente://open-sanpin");
		assert.ok(sanpin);
		assert.equal(sanpin.hashUrl, "#sanpin?view=warehouse");
	});

	it("rejects dangerous schemes, cross-origin URLs, userinfo, control chars, traversal IDs, and malformed percent encoding", () => {
		const rejected: ReadonlyArray<string> = [
			"",
			"   ",
			"javascript:alert(1)",
			"JAVASCRIPT://comment%0aalert(1)",
			"data:text/html,<script>alert(1)</script>",
			"vbscript:msgbox(1)",
			"file:///etc/passwd",
			"https://evil.com/open-patient?patientId=pat-1",
			"https://crm.example.com:8443/open-patient?patientId=pat-1",
			"https://user:pass@crm.example.com/open-patient?patientId=pat-1",
			"dente://user@open-patient?patientId=pat-1",
			"dente://open-patient?patientId=../../admin",
			"dente://open-patient?patientId=pat%2Fevil",
			"dente://open-patient?patientId=pat<script>",
			"dente://open-patient\r\n?patientId=pat-1",
			"dente://unknown-action?patientId=pat-1",
			`dente://open-patient?patientId=${"a".repeat(2100)}`,
		];
		for (const raw of rejected) {
			assert.equal(
				resolveDeepLinkNavigationTarget(raw, "https://crm.example.com"),
				null,
				`Expected rejection for: ${raw}`,
			);
		}

		// http(s) without known currentOrigin must fail-closed
		assert.equal(
			resolveDeepLinkNavigationTarget("https://crm.example.com/open-patient?patientId=pat-1", null),
			null,
		);

		// malformed percent encoding must not throw
		const badEncoding = parseDenteDeepLink("dente://open-patient?patientId=%E0%A4%A");
		assert.ok(badEncoding);
		assert.equal(badEncoding.patientId, undefined);
	});

	it("deduplicates cold-start getLaunchUrl + repeated appUrlOpen within window and allows repeat after window", async () => {
		let nowMs = 1_000;
		const visited: ResolvedDeepLinkTarget[] = [];
		const fake = createFakeAppPlugin("dente://open-patient?patientId=pat-cold");

		const handle = attachDenteDeepLinkListener({
			appPlugin: fake.plugin,
			currentOrigin: "https://crm.example.com",
			dedupWindowMs: 2000,
			now: () => nowMs,
			onNavigate: (t) => visited.push(t),
		});

		await Promise.resolve();
		await Promise.resolve();
		assert.equal(visited.length, 1);
		assert.equal(fake.getAddCalls(), 1);

		// Duplicate cold-start appUrlOpen inside 2000ms window
		nowMs = 1_500;
		fake.emitOpen("dente://open-patient?patientId=pat-cold");
		assert.equal(visited.length, 1);

		// Evil link ignored completely
		fake.emitOpen("https://evil.com/open-patient?patientId=pat-evil");
		assert.equal(visited.length, 1);

		// Same link after dedup window -> accepted again
		nowMs = 3_500;
		fake.emitOpen("dente://open-patient?patientId=pat-cold");
		assert.equal(visited.length, 2);

		// Dispose cleans up listener idempotently and ignores subsequent events
		handle.dispose();
		handle.dispose();
		assert.equal(fake.getRemoveCalls(), 1);
		fake.emitOpen("dente://open-visit?patientId=pat-2&visitId=vis-2");
		assert.equal(visited.length, 2);
	});

	it("removes listener immediately if disposed while async addListener promise is still pending", async () => {
		let resolveAdd!: (h: { remove: () => void }) => void;
		let removeCalls = 0;
		const pendingPlugin: DeepLinkAppPluginLike = {
			addListener: () =>
				new Promise<{ remove: () => void }>((resolve) => {
					resolveAdd = resolve;
				}),
		};

		const handle = attachDenteDeepLinkListener({
			appPlugin: pendingPlugin,
			onNavigate: () => {},
		});
		handle.dispose();
		resolveAdd({
			remove: () => {
				removeCalls += 1;
			},
		});
		await new Promise((r) => setTimeout(r, 0));
		assert.equal(removeCalls, 1);
	});

	it("handles StrictMode mount -> unmount -> mount cleanly without duplicate listeners", async () => {
		const originalWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
		const seen: ResolvedDeepLinkTarget[] = [];
		const handlers = new Set<(data: { url?: string | undefined }) => void>();
		let removeCalls = 0;
		const mockPlugin: DeepLinkAppPluginLike = {
			addListener: (_event, cb) => {
				handlers.add(cb);
				return {
					remove: () => {
						removeCalls += 1;
						handlers.delete(cb);
					},
				};
			},
		};
		const fakeWindow = {
			location: { origin: "https://crm.example.com", hash: "" },
			Capacitor: {
				isNativePlatform: () => true,
				getPlatform: () => "android",
				Plugins: { App: mockPlugin },
			},
		};
		Object.defineProperty(globalThis, "window", { value: fakeWindow, configurable: true, writable: true });
		try {
			const h1 = attachDenteDeepLinkListener({ onNavigate: (t) => seen.push(t) });
			await Promise.resolve();
			await Promise.resolve();
			h1.dispose();
			const h2 = attachDenteDeepLinkListener({ onNavigate: (t) => seen.push(t) });
			await Promise.resolve();
			await Promise.resolve();
			assert.equal(handlers.size, 1);
			assert.equal(removeCalls, 1);
			for (const cb of handlers) {
				cb({ url: "dente://open-patient?patientId=pat-strict" });
			}
			assert.equal(seen.length, 1);
			assert.equal(seen[0]?.hashUrl, "#patient-card?view=patients&patientId=pat-strict");
			h2.dispose();
			assert.equal(handlers.size, 0);
			assert.equal(removeCalls, 2);
		} finally {
			if (originalWindow) Object.defineProperty(globalThis, "window", originalWindow);
			else Reflect.deleteProperty(globalThis, "window");
		}
	});

	it("is a clean no-op in SSR and non-native Web environments (0 navigations, hash untouched)", () => {
		const navigated: ResolvedDeepLinkTarget[] = [];
		const ssrHandle = attachDenteDeepLinkListener({
			onNavigate: (t) => navigated.push(t),
		});
		assert.equal(ssrHandle.dispose(), undefined);
		assert.equal(ssrHandle.dispose(), undefined);
		assert.deepEqual(navigated, []);

		const originalWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
		const webWindow = {
			location: { origin: "https://crm.example.com", hash: "#schedule" },
			Capacitor: {
				isNativePlatform: () => false,
				getPlatform: () => "web",
			},
		};
		Object.defineProperty(globalThis, "window", {
			value: webWindow,
			configurable: true,
			writable: true,
		});
		try {
			const webHandle = attachDenteDeepLinkListener({
				onNavigate: (t) => navigated.push(t),
			});
			assert.equal(webHandle.dispose(), undefined);
			assert.equal(webWindow.location.hash, "#schedule");
			assert.deepEqual(navigated, []);
		} finally {
			if (originalWindow) Object.defineProperty(globalThis, "window", originalWindow);
			else Reflect.deleteProperty(globalThis, "window");
		}
	});
});
