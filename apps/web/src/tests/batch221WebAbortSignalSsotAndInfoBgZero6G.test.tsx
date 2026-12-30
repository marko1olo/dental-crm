/**
 * batch221WebAbortSignalSsotAndInfoBgZero6G.test.tsx
 *
 * Behavioral + PostCSS AST + 11-theme WCAG 2.1 AA verification for Batch 221:
 * 1. `createCombinedAbortSignal` SSOT:
 *    - Already-aborted `externalSignal` short-circuits BEFORE starting any timer
 *      (in BOTH fallback mode with `AbortSignal.any`/`timeout` removed AND native mode).
 *    - Cleanup clears timers and removes `"abort"` listeners strictly once (idempotent).
 *    - External abort before timeout clears the fallback timer immediately even before caller `cleanup()`.
 *    - Timeout fires with `DOMException(..., "TimeoutError")` and removes listeners.
 *    - Invalid `timeoutMs` (`<= 0`, `NaN`, `Infinity`) falls back to `DEFAULT_CLINIC_QUERY_TIMEOUT_MS` (15 000 ms).
 * 2. Behavioral React 19 tests (zero-DOM `createComponentRunner`, zero `source-grep`):
 *    - `EgiszBlankPermissionsWidget` & `YandexCalendarSyncsWidget` run cleanly when
 *      `AbortSignal.any`/`AbortSignal.timeout` are unavailable, cancel cleanly on unmount
 *      with 0 leaked fallback timers and 0 `AbortError` logs to `clientLogger.warn`
 *      (including abort during JSON body parsing & 501 JSON parsing), and honestly report
 *      real `TimeoutError` timeouts with Retry UI.
 *    - `YandexCalendarSyncsWidget` manual `"Подключить подписку"` button uses the SSOT
 *      and clears its fallback timer in `finally` without native `AbortSignal.timeout`.
 * 3. PostCSS AST scan across ALL `apps/web/src/**\/*.css`:
 *    - EXACTLY 0 `var(--info-bg, ...)` fallbacks remain; all 5 migrated CSS files bind
 *      bare `var(--info-bg)` while preserving tooth artistry tokens.
 *    - `01-tokens.css` explicitly defines `--info-bg` and `--info-fg` in `:root` and all 11
 *      themes and meets WCAG 2.1 AA (>= 4.5:1) including `.tooth-treatment` (`#3730a3`)
 *      across all 5 light themes.
 *    - Synthetic negative AST guard proves the detector catches injected fallbacks.
 */

import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import postcss, { type Root, type Rule } from "postcss";
import React from "react";
import { EgiszBlankPermissionsWidget } from "../components/integrations/egiszModules/EgiszBlankPermissionsWidget";
import { YandexCalendarSyncsWidget } from "../components/integrations/YandexCalendarSyncsWidget";
import {
	createCombinedAbortSignal,
	DEFAULT_CLINIC_QUERY_TIMEOUT_MS,
} from "../lib/query/combinedAbortSignal";
import type { ThemeMode } from "../lib/themeClasses.js";
import { clientLogger } from "../services/logging/clientLogger";
import {
	collectWcagFailures,
	contrastRatio,
	parseColor,
	parseTokensCss,
	resolveToken,
} from "./helpers/cssTokenContrast.js";
import { createComponentRunner } from "./helpers/reactHookTestRunner";

const WEB_SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const PARSED_TOKENS = parseTokensCss(
	readFileSync(path.join(WEB_SRC, "styles/layers/01-tokens.css"), "utf8"),
);

const ALL_11_THEMES: readonly Exclude<ThemeMode, "auto">[] = [
	"light",
	"dark",
	"night",
	"oled",
	"calm_teal",
	"contrast",
	"sakura",
	"ocean",
	"emerald",
	"cyber_xray",
	"warm_sand",
];

const LIGHT_5_THEMES = ["light", "calm_teal", "contrast", "sakura", "warm_sand"] as const;

const INFO_BG_5_FILES = [
	"components/lounge/loungeCabinetRow.css",
	"components/photography/styles/photoGrid.css",
	"components/marketing/romiStyles/marketingRomiBadgesAndTotals.css",
	"components/odontogram/odontogramStyles/odontogramCariesShaders.css",
	"components/odontogram/odontogramStyles/odontogramRestorations.css",
] as const;

const INFO_BG_FALLBACK_RE = /var\(\s*--info-bg\s*,/i;

function withoutNativeAbortCombinators<T>(fn: () => T): T {
	const anyDesc = Object.getOwnPropertyDescriptor(AbortSignal, "any");
	const timeoutDesc = Object.getOwnPropertyDescriptor(AbortSignal, "timeout");
	Object.defineProperty(AbortSignal, "any", {
		value: undefined,
		configurable: true,
		writable: true,
	});
	Object.defineProperty(AbortSignal, "timeout", {
		value: undefined,
		configurable: true,
		writable: true,
	});
	try {
		return fn();
	} finally {
		if (anyDesc) Object.defineProperty(AbortSignal, "any", anyDesc);
		if (timeoutDesc) Object.defineProperty(AbortSignal, "timeout", timeoutDesc);
	}
}

async function withoutNativeAbortCombinatorsAsync<T>(fn: () => Promise<T>): Promise<T> {
	const anyDesc = Object.getOwnPropertyDescriptor(AbortSignal, "any");
	const timeoutDesc = Object.getOwnPropertyDescriptor(AbortSignal, "timeout");
	Object.defineProperty(AbortSignal, "any", {
		value: undefined,
		configurable: true,
		writable: true,
	});
	Object.defineProperty(AbortSignal, "timeout", {
		value: undefined,
		configurable: true,
		writable: true,
	});
	try {
		return await fn();
	} finally {
		if (anyDesc) Object.defineProperty(AbortSignal, "any", anyDesc);
		if (timeoutDesc) Object.defineProperty(AbortSignal, "timeout", timeoutDesc);
	}
}

interface TimerSpy {
	readonly scheduled: Array<{ id: number; delay: number | undefined; fn: () => void; cleared: boolean }>;
	readonly clearCalls: number[];
	readonly activeCount: () => number;
	readonly fireByDelay: (delay: number) => void;
	readonly restore: () => void;
}

function installTimerSpy(): TimerSpy {
	const origSetTimeout = globalThis.setTimeout;
	const origClearTimeout = globalThis.clearTimeout;
	const scheduled: Array<{ id: number; delay: number | undefined; fn: () => void; cleared: boolean }> = [];
	const handleMap = new Map<ReturnType<typeof setTimeout>, { id: number; delay: number | undefined; fn: () => void; cleared: boolean }>();
	const clearCalls: number[] = [];
	let nextId = 1000;

	const spySetTimeout: typeof globalThis.setTimeout = Object.assign(
		(handler: TimerHandler, delay?: number) => {
			const id = nextId;
			nextId += 1;
			const fn = typeof handler === "function" ? () => handler() : () => {};
			const entry = { id, delay, fn, cleared: false };
			scheduled.push(entry);
			const handle = origSetTimeout(() => {}, 60_000);
			origClearTimeout(handle);
			handleMap.set(handle, entry);
			return handle;
		},
		origSetTimeout,
	);
	globalThis.setTimeout = spySetTimeout;

	globalThis.clearTimeout = (handle: ReturnType<typeof setTimeout> | undefined) => {
		const entry = handle !== undefined ? handleMap.get(handle) : undefined;
		clearCalls.push(entry ? entry.id : -1);
		if (entry) entry.cleared = true;
	};

	return {
		scheduled,
		clearCalls,
		activeCount: () => scheduled.filter((item) => !item.cleared).length,
		fireByDelay: (delay: number) => {
			const entry = scheduled.find((item) => !item.cleared && item.delay === delay);
			assert.ok(entry, `Expected active timer with delay=${delay}ms`);
			entry.cleared = true;
			entry.fn();
		},
		restore: () => {
			globalThis.setTimeout = origSetTimeout;
			globalThis.clearTimeout = origClearTimeout;
		},
	};
}

function createAbortRejectingFetchPromise(signal: AbortSignal | null | undefined): Promise<Response> {
	return new Promise<Response>((_resolve, reject) => {
		const onAbort = () => {
			const reason: unknown = signal?.reason;
			reject(reason instanceof Error ? reason : new DOMException("The operation was aborted.", "AbortError"));
		};
		if (signal?.aborted) {
			onAbort();
			return;
		}
		signal?.addEventListener("abort", onAbort, { once: true });
	});
}

function walkCssFiles(dir: string): string[] {
	const out: string[] = [];
	for (const entry of readdirSync(dir, { withFileTypes: true })) {
		const fullPath = path.join(dir, entry.name);
		if (entry.isDirectory()) {
			if (entry.name === "node_modules" || entry.name === "dist") continue;
			out.push(...walkCssFiles(fullPath));
		} else if (entry.isFile() && entry.name.endsWith(".css")) {
			out.push(fullPath);
		}
	}
	return out.sort();
}

function collectDeclHits(
	files: readonly { readonly relPath: string; readonly root: Root }[],
	re: RegExp,
): string[] {
	const hits: string[] = [];
	for (const { relPath, root } of files) {
		root.walkDecls((decl) => {
			if (re.test(decl.value)) {
				hits.push(`${relPath}:${decl.source?.start?.line ?? 0} ${decl.prop}: ${decl.value}`);
			}
		});
	}
	return hits;
}

function getDeclMap(rule: Rule): Map<string, string> {
	const map = new Map<string, string>();
	rule.each((node) => {
		if (node.type === "decl") {
			map.set(node.prop.trim().toLowerCase(), node.value.trim());
		}
	});
	return map;
}

function assertRuleDecls(
	byPath: ReadonlyMap<string, Root>,
	expectations: ReadonlyArray<readonly [string, string, string, string]>,
): void {
	for (const [relPath, sel, prop, expected] of expectations) {
		const root = byPath.get(relPath);
		assert.ok(root, `Missing AST for ${relPath}`);
		let matchedRule: Rule | null = null;
		root.walkRules((rule) => {
			if (matchedRule === null && rule.selector.replace(/\s+/g, " ").trim() === sel) {
				matchedRule = rule;
			}
		});
		assert.ok(matchedRule, `Missing rule "${sel}" in ${relPath}`);
		assert.equal(getDeclMap(matchedRule).get(prop), expected, `${relPath} ${sel} ${prop}`);
	}
}

describe("Batch 221: createCombinedAbortSignal SSOT, last AbortSignal.any migrations & var(--info-bg,) CSS zero (6G)", () => {
	it("1. createCombinedAbortSignal short-circuits already-aborted signal with 0 timers in fallback & native paths", () => {
		const timerSpy = installTimerSpy();
		try {
			const ext = new AbortController();
			const customReason = new Error("unmounted-before-start");
			ext.abort(customReason);

			let addListenerCalls = 0;
			const origAdd = ext.signal.addEventListener.bind(ext.signal);
			ext.signal.addEventListener = (...args: Parameters<AbortSignal["addEventListener"]>) => {
				addListenerCalls += 1;
				return origAdd(...args);
			};

			// Fallback path (no AbortSignal.any / AbortSignal.timeout)
			withoutNativeAbortCombinators(() => {
				const res = createCombinedAbortSignal(ext.signal, 8000);
				assert.equal(res.signal.aborted, true);
				assert.equal(res.signal.reason, customReason);
				assert.equal(timerSpy.scheduled.length, 0, "Already-aborted signal must NOT start setTimeout");
				assert.equal(addListenerCalls, 0, "Already-aborted signal must NOT attach abort listener");
				res.cleanup();
				res.cleanup();
				assert.equal(timerSpy.clearCalls.length, 0);
			});

			// Native path: must NOT allocate AbortSignal.timeout either
			const timeoutDesc = Object.getOwnPropertyDescriptor(AbortSignal, "timeout");
			let nativeTimeoutCalls = 0;
			Object.defineProperty(AbortSignal, "timeout", {
				value: (_ms: number) => {
					nativeTimeoutCalls += 1;
					return new AbortController().signal;
				},
				configurable: true,
				writable: true,
			});
			try {
				const res = createCombinedAbortSignal(ext.signal, 8000);
				assert.equal(res.signal.aborted, true);
				assert.equal(res.signal.reason, customReason);
				assert.equal(nativeTimeoutCalls, 0, "Native path must short-circuit before AbortSignal.timeout");
				res.cleanup();
			} finally {
				if (timeoutDesc) Object.defineProperty(AbortSignal, "timeout", timeoutDesc);
			}
		} finally {
			timerSpy.restore();
		}
	});

	it("2. Fallback cleanup is idempotent, external abort clears timer eagerly, timeout emits TimeoutError, invalid timeout uses default", () => {
		const timerSpy = installTimerSpy();
		try {
			withoutNativeAbortCombinators(() => {
				// 2a. Explicit cleanup is idempotent and removes listener + clears timer once
				const ext1 = new AbortController();
				let removes1 = 0;
				const origRemove1 = ext1.signal.removeEventListener.bind(ext1.signal);
				ext1.signal.removeEventListener = (...args: Parameters<AbortSignal["removeEventListener"]>) => {
					removes1 += 1;
					return origRemove1(...args);
				};
				const r1 = createCombinedAbortSignal(ext1.signal, 8000);
				assert.equal(timerSpy.activeCount(), 1);
				assert.equal(r1.signal.aborted, false);
				r1.cleanup();
				r1.cleanup();
				assert.equal(timerSpy.activeCount(), 0);
				assert.equal(timerSpy.clearCalls.length, 1, "Second cleanup() must be a no-op");
				assert.equal(removes1, 1, "removeEventListener must run exactly once");

				// 2b. External abort clears timer immediately even before caller invokes cleanup()
				const ext2 = new AbortController();
				const r2 = createCombinedAbortSignal(ext2.signal, 8000);
				assert.equal(timerSpy.activeCount(), 1);
				const abortReason = new Error("route-change");
				ext2.abort(abortReason);
				assert.equal(r2.signal.aborted, true);
				assert.equal(r2.signal.reason, abortReason);
				assert.equal(timerSpy.activeCount(), 0, "External abort must clear timer immediately");
				r2.cleanup();
				assert.equal(timerSpy.clearCalls.length, 2, "cleanup() after external abort must be a no-op");

				// 2c. Timeout fires TimeoutError and removes external listener
				const ext3 = new AbortController();
				let removes3 = 0;
				const origRemove3 = ext3.signal.removeEventListener.bind(ext3.signal);
				ext3.signal.removeEventListener = (...args: Parameters<AbortSignal["removeEventListener"]>) => {
					removes3 += 1;
					return origRemove3(...args);
				};
				const r3 = createCombinedAbortSignal(ext3.signal, 4321);
				timerSpy.fireByDelay(4321);
				assert.equal(r3.signal.aborted, true);
				assert.ok(r3.signal.reason instanceof DOMException);
				assert.equal(r3.signal.reason.name, "TimeoutError");
				assert.equal(removes3, 1);
				assert.equal(timerSpy.activeCount(), 0);
				r3.cleanup();

				// 2d. Non-positive / non-finite timeoutMs uses DEFAULT_CLINIC_QUERY_TIMEOUT_MS
				for (const badMs of [0, -100, Number.NaN, Number.POSITIVE_INFINITY]) {
					const before = timerSpy.scheduled.length;
					const r = createCombinedAbortSignal(undefined, badMs);
					const created = timerSpy.scheduled[before];
					assert.ok(created);
					assert.equal(
						created.delay,
						DEFAULT_CLINIC_QUERY_TIMEOUT_MS,
						`timeoutMs=${String(badMs)} must default to ${DEFAULT_CLINIC_QUERY_TIMEOUT_MS}`,
					);
					r.cleanup();
				}
				assert.equal(timerSpy.activeCount(), 0);
			});
		} finally {
			timerSpy.restore();
		}
	});

	it("3. EgiszBlankPermissionsWidget cancels cleanly without native AbortSignal APIs, suppresses AbortError warns, and reports real TimeoutError", async () => {
		const origFetch = globalThis.fetch;
		const origWarn = clientLogger.warn;
		const timerSpy = installTimerSpy();
		const warnCalls: unknown[][] = [];
		clientLogger.warn = (...args: unknown[]) => {
			warnCalls.push(args);
		};

		try {
			await withoutNativeAbortCombinatorsAsync(async () => {
				// 3a. Unmount during pending fetch -> signal aborted, 0 timers left, 0 warn logs
				let capturedSignal: AbortSignal | null | undefined;
				globalThis.fetch = (_input, init) => {
					capturedSignal = init?.signal;
					return createAbortRejectingFetchPromise(init?.signal);
				};
				const runner1 = createComponentRunner(() => React.createElement(EgiszBlankPermissionsWidget));
				runner1.render(undefined);
				assert.equal(timerSpy.activeCount(), 1, "Fallback 8000ms timer should be active while fetching");
				runner1.unmount();
				await runner1.flushAll();
				assert.equal(capturedSignal?.aborted, true);
				assert.equal(timerSpy.activeCount(), 0, "Unmount cleanup must clear fallback timer");
				assert.equal(warnCalls.length, 0, "Cancelled fetch must not log AbortError warning");

				// 3b. Unmount during res.json() -> 0 warn logs, 0 timers left
				let resolveJson: (value: unknown) => void = () => {};
				globalThis.fetch = async () =>
					({
						ok: true,
						status: 200,
						json: () =>
							new Promise((resolve) => {
								resolveJson = resolve;
							}),
					}) as Response;
				const runner2 = createComponentRunner(() => React.createElement(EgiszBlankPermissionsWidget));
				runner2.render(undefined);
				await runner2.flushAll();
				runner2.unmount();
				resolveJson([]);
				await runner2.flushAll();
				assert.equal(timerSpy.activeCount(), 0);
				assert.equal(warnCalls.length, 0);

				// 3c. Real TimeoutError (NOT unmount) -> warn logged, state="network", timer cleaned up
				globalThis.fetch = (_input, init) => createAbortRejectingFetchPromise(init?.signal);
				const runner3 = createComponentRunner(() => React.createElement(EgiszBlankPermissionsWidget));
				runner3.render(undefined);
				assert.equal(timerSpy.activeCount(), 1);
				timerSpy.fireByDelay(8000);
				await runner3.flushAll();
				assert.equal(warnCalls.length, 1, "Real TimeoutError must log warn");
				const rootEl = runner3.findByTestId("egisz-blank-permissions-widget");
				assert.equal(rootEl?.props["data-egisz-catalog-state"], "network");
				assert.equal(timerSpy.activeCount(), 0);
				runner3.unmount();
			});
		} finally {
			clientLogger.warn = origWarn;
			globalThis.fetch = origFetch;
			timerSpy.restore();
		}
	});

	it("4. YandexCalendarSyncsWidget handles unmount abort (incl. 501 res.json AbortError), real TimeoutError, and ICS load without native AbortSignal APIs", async () => {
		const origFetch = globalThis.fetch;
		const origWarn = clientLogger.warn;
		const origSetInterval = globalThis.setInterval;
		const origClearInterval = globalThis.clearInterval;
		const timerSpy = installTimerSpy();
		const warnCalls: unknown[][] = [];
		clientLogger.warn = (...args: unknown[]) => {
			warnCalls.push(args);
		};
		const activeIntervals = new Set<ReturnType<typeof setInterval>>();
		const spySetInterval: typeof globalThis.setInterval = Object.assign(
			(_handler: TimerHandler, _delay?: number) => {
				const handle = origSetInterval(() => {}, 60_000);
				origClearInterval(handle);
				activeIntervals.add(handle);
				return handle;
			},
			origSetInterval,
		);
		globalThis.setInterval = spySetInterval;
		globalThis.clearInterval = (handle: ReturnType<typeof setInterval> | undefined) => {
			if (handle !== undefined) activeIntervals.delete(handle);
		};

		try {
			await withoutNativeAbortCombinatorsAsync(async () => {
				// 4a. Unmount during pending fetch -> 0 timers, 0 warn logs, polling interval cleared
				let capturedSignal: AbortSignal | null | undefined;
				globalThis.fetch = (_input, init) => {
					capturedSignal = init?.signal;
					return createAbortRejectingFetchPromise(init?.signal);
				};
				const runner1 = createComponentRunner(() => React.createElement(YandexCalendarSyncsWidget));
				runner1.render(undefined);
				assert.equal(timerSpy.activeCount(), 1);
				assert.equal(activeIntervals.size, 1);
				runner1.unmount();
				await runner1.flushAll();
				assert.equal(capturedSignal?.aborted, true);
				assert.equal(timerSpy.activeCount(), 0);
				assert.equal(activeIntervals.size, 0);
				assert.equal(warnCalls.length, 0);

				// 4b. Unmount during 501 res.json() rejection with AbortError -> 0 warn logs
				let reject501Json: (reason: unknown) => void = () => {};
				globalThis.fetch = async () =>
					({
						ok: false,
						status: 501,
						json: () =>
							new Promise((_resolve, reject) => {
								reject501Json = reject;
							}),
					}) as Response;
				const runner2 = createComponentRunner(() => React.createElement(YandexCalendarSyncsWidget));
				runner2.render(undefined);
				await runner2.flushAll();
				runner2.unmount();
				reject501Json(new DOMException("The operation was aborted.", "AbortError"));
				await runner2.flushAll();
				assert.equal(timerSpy.activeCount(), 0);
				assert.equal(warnCalls.length, 0, "501 JSON AbortError after unmount must NOT log warn");

				// 4c. Real TimeoutError -> warn logged, data-yandex-sync-state="network", Retry button visible
				globalThis.fetch = (_input, init) => createAbortRejectingFetchPromise(init?.signal);
				const runner3 = createComponentRunner(() => React.createElement(YandexCalendarSyncsWidget));
				runner3.render(undefined);
				timerSpy.fireByDelay(8000);
				await runner3.flushAll();
				assert.equal(warnCalls.length, 1);
				const rootEl = runner3.findByTestId("yandex-calendar-syncs-widget");
				assert.equal(rootEl?.props["data-yandex-sync-state"], "network");
				assert.ok(runner3.getText().includes("Повторить"));
				assert.equal(timerSpy.activeCount(), 0);
				runner3.unmount();

				// 4d. Manual ICS subscription button works without AbortSignal.timeout and cleans timer in finally
				globalThis.fetch = async (input) => {
					const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
					assert.ok(url.includes("/api/schedule/ical/doctor/doc-42/feed-url"), `Unexpected URL: ${url}`);
					return new Response(JSON.stringify({ feedUrl: "/api/schedule/ical/doctor/feed-42.ics" }), {
						status: 200,
						headers: { "Content-Type": "application/json" },
					});
				};
				const runner4 = createComponentRunner(() =>
					React.createElement(YandexCalendarSyncsWidget, {
						doctorUserId: "doc-42",
						initialState: { kind: "not_configured", icsFeedAvailable: true },
					}),
				);
				runner4.render(undefined);
				const loadIcsBtn = runner4.findByTestId("yandex-calendar-load-ics-btn");
				assert.ok(loadIcsBtn, "Expected ICS load button");
				await runner4.click(loadIcsBtn);
				assert.ok(runner4.findByTestId("yandex-calendar-ics-download-link"));
				assert.equal(timerSpy.activeCount(), 0, "handleLoadIcsFeed must clean up fallback timer in finally");
				runner4.unmount();
			});
		} finally {
			globalThis.setInterval = origSetInterval;
			globalThis.clearInterval = origClearInterval;
			clientLogger.warn = origWarn;
			globalThis.fetch = origFetch;
			timerSpy.restore();
		}
	});

	it("5. All 5 CSS files drop var(--info-bg, ...) fallbacks and repo-wide PostCSS AST hits EXACTLY 0", () => {
		const parsed5 = INFO_BG_5_FILES.map((relPath) => ({
			relPath,
			root: postcss.parse(readFileSync(path.join(WEB_SRC, relPath), "utf8"), { from: relPath }),
		}));
		assert.deepEqual(
			collectDeclHits(parsed5, INFO_BG_FALLBACK_RE),
			[],
			"Residual var(--info-bg, ...) fallback found in target 5 CSS files",
		);

		const byPath = new Map(parsed5.map((item) => [item.relPath, item.root]));
		assertRuleDecls(byPath, [
			[INFO_BG_5_FILES[0], ".lounge-status-badge--treatment", "background", "var(--info-bg)"],
			[INFO_BG_5_FILES[1], ".photo-category-pill.extraoral", "background", "var(--info-bg)"],
			[INFO_BG_5_FILES[1], '[data-theme="dark"] .photo-category-pill.extraoral, .dark .photo-category-pill.extraoral', "background", "var(--info-bg)"],
			[INFO_BG_5_FILES[2], ".romi-badge.organic", "background", "var(--info-bg)"],
			[INFO_BG_5_FILES[2], ':is([data-theme="dark"], [data-theme="night"], .dark) .romi-badge.organic', "background", "var(--info-bg)"],
			[INFO_BG_5_FILES[3], ".tooth-treatment", "background", "var(--info-bg)"],
			[INFO_BG_5_FILES[3], ".tooth-treatment", "color", "#3730a3"],
			[INFO_BG_5_FILES[4], ".tooth-menu-btn.crown", "background-color", "var(--info-bg)"],
			[INFO_BG_5_FILES[4], ".tooth-menu-btn.crown:hover", "background-color", "var(--info-bg)"],
		]);

		// Verify artistic tooth colors stayed untouched
		assertRuleDecls(byPath, [
			[INFO_BG_5_FILES[3], ".tooth-planned", "color", "#7d2c25"],
			[INFO_BG_5_FILES[3], ".tooth-watch", "color", "#79500f"],
			[INFO_BG_5_FILES[3], ".tooth-done", "color", "#26562f"],
		]);

		const allCss = walkCssFiles(WEB_SRC).map((fullPath) => ({
			relPath: path.relative(WEB_SRC, fullPath).replace(/\\/g, "/"),
			root: postcss.parse(readFileSync(fullPath, "utf8"), { from: fullPath }),
		}));
		assert.ok(allCss.length >= 1100, `Expected >=1100 CSS files, got ${allCss.length}`);
		assert.deepEqual(
			collectDeclHits(allCss, INFO_BG_FALLBACK_RE),
			[],
			"Expected 0 var(--info-bg, ...) hits across entire apps/web/src CSS",
		);
	});

	it("6. 01-tokens.css defines --info-bg/--info-fg across :root and all 11 themes with WCAG 2.1 AA (>=4.5:1)", () => {
		assert.ok(resolveToken(PARSED_TOKENS, "--info-bg", null));
		assert.ok(resolveToken(PARSED_TOKENS, "--info-fg", null));

		for (const theme of ALL_11_THEMES) {
			assert.ok(
				PARSED_TOKENS.themeVars[theme]?.["--info-bg"],
				`Missing explicit --info-bg declaration in :root[data-theme="${theme}"]`,
			);
			assert.ok(
				PARSED_TOKENS.themeVars[theme]?.["--info-fg"],
				`Missing explicit --info-fg declaration in :root[data-theme="${theme}"]`,
			);
			const fails = collectWcagFailures(
				PARSED_TOKENS,
				theme,
				[
					["--info-fg", "--info-bg"],
					["--ink", "--info-bg"],
				],
				["--bg", "--paper", "--paper-soft", "--paper-strong"],
			);
			assert.deepEqual(fails, [], `${theme} info WCAG AA failed: ${fails.join("; ")}`);
		}

		// Verify .tooth-treatment literal `#3730a3` stays AA >= 4.5:1 against `--info-bg` in all 5 light themes
		const toothTreatmentFg = parseColor("#3730a3");
		for (const lightTheme of LIGHT_5_THEMES) {
			const bgEntry = resolveToken(PARSED_TOKENS, "--info-bg", lightTheme);
			assert.ok(bgEntry, `Missing --info-bg in ${lightTheme}`);
			const ratio = contrastRatio(toothTreatmentFg, parseColor(bgEntry.value));
			assert.ok(
				ratio >= 4.5,
				`${lightTheme}: #3730a3 on --info-bg (${bgEntry.value}) = ${ratio.toFixed(2)}:1 < 4.5:1`,
			);
		}
	});

	it("7. Synthetic negative AST guard catches injected var(--info-bg, ...) fallbacks and spares bare tokens", () => {
		const injected = [
			{
				relPath: "fake.css",
				root: postcss.parse(
					".a { background: var(--info-bg, #e0f2fe); } .b { background-color: var( --info-bg , rgba(56, 189, 248, 0.2)); }",
				),
			},
		];
		assert.equal(collectDeclHits(injected, INFO_BG_FALLBACK_RE).length, 2);

		const clean = [
			{
				relPath: "clean.css",
				root: postcss.parse(".a { background: var(--info-bg); } .b { background-color: var(--info-bg); }"),
			},
		];
		assert.equal(collectDeclHits(clean, INFO_BG_FALLBACK_RE).length, 0);
	});
});
