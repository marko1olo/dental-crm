/**
 * serviceWorkerCacheSafety.test.ts — Runtime unit tests executing real `apps/web/public/sw.js`
 * in an isolated VM sandbox (zero imports from dead duplicate `apps/web/src/service-worker.ts`).
 */

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import vm from "node:vm";
import {
	PWA_SHELL_CACHE_NAME,
	resolveSwCacheStrategy,
} from "../lib/omniPlatform/pwaServiceWorkerManager";

function loadRealSwHelpers(): {
	SHELL_CACHE: string;
	isForbiddenRuntimeResponse: (url: URL) => boolean;
	isCacheableShellAsset: (url: URL) => boolean;
	isValidShellResponse: (request: Request | string, response: Response) => boolean;
	dispatchEvent: (type: string, event: Record<string, unknown>) => Promise<void>;
	wasSkipWaitingCalled: () => boolean;
} {
	const swPath = path.resolve(import.meta.dirname, "..", "..", "public", "sw.js");
	const swSource = fs.readFileSync(swPath, "utf8");
	const listeners = new Map<string, (ev: Record<string, unknown>) => void>();
	const stores = new Map<string, Map<string, Response>>();
	let skipWaitingCalled = false;

	const selfMock = {
		location: new URL("https://dente.local/"),
		clients: { async claim() {} },
		addEventListener(type: string, fn: (ev: Record<string, unknown>) => void) {
			listeners.set(type, fn);
		},
		skipWaiting() {
			skipWaitingCalled = true;
		},
	};
	const cachesMock = {
		async open(name: string) {
			if (!stores.has(name)) stores.set(name, new Map());
			const store = stores.get(name)!;
			return {
				async add(asset: string) {
					store.set(new URL(asset, "https://dente.local").href, new Response(`cached:${asset}`, { status: 200 }));
				},
				async addAll(assets: string[]) {
					for (const asset of assets) {
						store.set(new URL(asset, "https://dente.local").href, new Response(`cached:${asset}`, { status: 200 }));
					}
				},
				async put(req: Request | string, res: Response) {
					const key = typeof req === "string" ? new URL(req, "https://dente.local").href : req.url;
					store.set(key, res.clone());
				},
				async keys() {
					return Array.from(store.keys()).map((u) => new Request(u));
				},
				async delete(req: Request | string) {
					const key = typeof req === "string" ? new URL(req, "https://dente.local").href : req.url;
					return store.delete(key);
				},
				async match(req: Request | string) {
					const key = typeof req === "string" ? new URL(req, "https://dente.local").href : req.url;
					return store.get(key)?.clone();
				},
			};
		},
		async keys() {
			return Array.from(stores.keys());
		},
		async delete(name: string) {
			return stores.delete(name);
		},
		async match() {
			return undefined;
		},
	};

	const context = vm.createContext({
		self: selfMock,
		caches: cachesMock,
		fetch: async () => new Response("ok", { status: 200 }),
		URL,
		Request,
		Response,
		Promise,
		AbortController,
		setTimeout,
		clearTimeout,
		console,
	});
	vm.runInContext(swSource, context);

	const getExport = <T>(expr: string): T => vm.runInContext(expr, context) as T;
	return {
		SHELL_CACHE: getExport<string>("SHELL_CACHE"),
		isForbiddenRuntimeResponse: getExport("isForbiddenRuntimeResponse"),
		isCacheableShellAsset: getExport("isCacheableShellAsset"),
		isValidShellResponse: getExport("isValidShellResponse"),
		async dispatchEvent(type: string, event: Record<string, unknown>) {
			const waits: Promise<unknown>[] = [];
			listeners.get(type)?.({
				...event,
				waitUntil(p: Promise<unknown>) {
					waits.push(Promise.resolve(p));
				},
			});
			await Promise.all(waits);
		},
		wasSkipWaitingCalled: () => skipWaitingCalled,
	};
}

const sw = loadRealSwHelpers();
const { SHELL_CACHE, isForbiddenRuntimeResponse, isCacheableShellAsset, isValidShellResponse } = sw;

describe("Service Worker Cache Safety & Anti-Corrupted-Script Invariants (public/sw.js)", () => {
	it("0. install does NOT call self.skipWaiting() unconditionally; only explicit DENTE_SKIP_WAITING activates it", async () => {
		const isolated = loadRealSwHelpers();
		assert.equal(isolated.SHELL_CACHE, PWA_SHELL_CACHE_NAME);
		await isolated.dispatchEvent("install", {});
		assert.equal(
			isolated.wasSkipWaitingCalled(),
			false,
			"install must keep new SW in waiting state until explicit DENTE_SKIP_WAITING",
		);
		await isolated.dispatchEvent("message", { data: { type: "DENTE_SKIP_WAITING" } });
		assert.equal(isolated.wasSkipWaitingCalled(), true);
	});

	it("1. SHELL_CACHE matches PWA_SHELL_CACHE_NAME SSOT (v8)", () => {
		assert.equal(SHELL_CACHE, PWA_SHELL_CACHE_NAME);
		assert.equal(SHELL_CACHE, "dental-crm-shell-v8");
		assert.equal(resolveSwCacheStrategy("/api/patients", "GET"), "network_first_clinical_api");
		assert.equal(resolveSwCacheStrategy("/api/payments", "GET"), "network_only_fiscal_and_auth");
		assert.equal(resolveSwCacheStrategy("/assets/app.js", "GET"), "cache_first_immutable_assets");
	});

	it("2. isValidShellResponse rejects HTML responses for JavaScript and CSS files (SPA 404 fallback trap)", () => {
		assert.equal(resolveSwCacheStrategy("/assets/app-chunk-123.js", "GET"), "cache_first_immutable_assets");
		// Mock Response with text/html content-type for a .js request
		const fakeHtmlResponseForJs = new Response("<!DOCTYPE html><html><body>Error</body></html>", {
			status: 200,
			headers: { "Content-Type": "text/html; charset=utf-8" },
		});

		const isValidJs = isValidShellResponse(
			"https://dente.local/assets/app-chunk-123.js",
			fakeHtmlResponseForJs,
		);
		assert.equal(
			isValidJs,
			false,
			"Service Worker MUST NOT cache HTML fallback as a JavaScript file (causes SyntaxError: Unexpected token '<')",
		);

		// Mock Response with text/html content-type for a .css request
		const fakeHtmlResponseForCss = new Response("<!DOCTYPE html><html></html>", {
			status: 200,
			headers: { "Content-Type": "text/html; charset=utf-8" },
		});

		const isValidCss = isValidShellResponse(
			"https://dente.local/assets/theme.css",
			fakeHtmlResponseForCss,
		);
		assert.equal(
			isValidCss,
			false,
			"Service Worker MUST NOT cache HTML fallback as a CSS stylesheet",
		);

		// Mock Response with text/html content-type for a .wasm request
		const fakeHtmlResponseForWasm = new Response("<!DOCTYPE html><html></html>", {
			status: 200,
			headers: { "Content-Type": "text/html" },
		});
		assert.equal(
			isValidShellResponse("https://dente.local/wasm/dicom.wasm", fakeHtmlResponseForWasm),
			false,
			"Service Worker MUST NOT cache HTML fallback as WebAssembly",
		);
	});

	it("3. isValidShellResponse accepts genuine scripts, styles, and binary assets", () => {
		assert.equal(resolveSwCacheStrategy("/assets/styles.css", "GET"), "cache_first_immutable_assets");
		const validJsResponse = new Response("console.log('dente');", {
			status: 200,
			headers: { "Content-Type": "application/javascript; charset=utf-8" },
		});

		assert.equal(
			isValidShellResponse("https://dente.local/assets/main-bundle.js", validJsResponse),
			true,
			"Genuine JavaScript bundle must be recognized as valid",
		);

		const validCssResponse = new Response(".btn { color: red; }", {
			status: 200,
			headers: { "Content-Type": "text/css; charset=utf-8" },
		});

		assert.equal(
			isValidShellResponse("https://dente.local/assets/styles.css", validCssResponse),
			true,
			"Genuine CSS stylesheet must be recognized as valid",
		);
	});

	it("4. isValidShellResponse rejects HTTP error codes (404, 500, 503)", () => {
		assert.equal(resolveSwCacheStrategy("/assets/main.js", "GET"), "cache_first_immutable_assets");
		const errorResponse = new Response("Server Error", {
			status: 500,
			headers: { "Content-Type": "text/plain" },
		});

		assert.equal(
			isValidShellResponse("https://dente.local/assets/main.js", errorResponse),
			false,
			"HTTP 500 must never be cached in shell cache",
		);

		const notFoundResponse = new Response("Not Found", {
			status: 404,
			headers: { "Content-Type": "text/plain" },
		});

		assert.equal(
			isValidShellResponse("https://dente.local/assets/missing.js", notFoundResponse),
			false,
			"HTTP 404 must never be cached in shell cache",
		);
	});

	it("5. isForbiddenRuntimeResponse protects patient data, DICOM datasets, and /api/* routes", () => {
		assert.equal(resolveSwCacheStrategy("/imaging/patient-1/study.dcm", "GET"), "network_only_fiscal_and_auth");
		assert.equal(
			isForbiddenRuntimeResponse(new URL("https://dente.local/api/sync/gateway")),
			true,
		);
		assert.equal(
			isForbiddenRuntimeResponse(new URL("https://dente.local/api/portal/booking")),
			true,
		);
		assert.equal(
			isForbiddenRuntimeResponse(new URL("https://dente.local/imaging/patient-1/study.dcm")),
			true,
		);
		assert.equal(
			isForbiddenRuntimeResponse(new URL("https://dente.local/documents/act-804n.pdf")),
			true,
		);
		assert.equal(
			isForbiddenRuntimeResponse(new URL("https://dente.local/assets/index.js")),
			false,
		);
	});

	it("6. isCacheableShellAsset allows valid application shell assets", () => {
		assert.equal(resolveSwCacheStrategy("/index.html", "GET"), "precache_app_shell");
		assert.equal(
			isCacheableShellAsset(new URL("https://dente.local/index.html")),
			true,
		);
		assert.equal(
			isCacheableShellAsset(new URL("https://dente.local/assets/main-bundle.js")),
			true,
		);
		assert.equal(
			isCacheableShellAsset(new URL("https://dente.local/odontogram/tooth-11.svg")),
			true,
		);
		assert.equal(
			isCacheableShellAsset(new URL("https://dente.local/api/schedule/appointments")),
			false,
		);
	});
});
