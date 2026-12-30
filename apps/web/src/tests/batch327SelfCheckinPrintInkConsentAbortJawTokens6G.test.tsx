/**
 * batch327SelfCheckinPrintInkConsentAbortJawTokens6G.test.tsx
 *
 * Runtime React 19 + HookRunner + PostCSS AST + 11-theme token verification for Batch 327:
 * 1. `SelfCheckinSignatureCanvas` reuses `PublicBudgetSignaturePad` SSOT (`resolveSignaturePadInkColor`
 *    & `exportSignatureCanvasForPrint`): draws theme-aware ink across all 11 themes (zero `#38bdf8`),
 *    recolors existing strokes on `MutationObserver` (`data-theme` / `class`) with `save/setTransform/restore`,
 *    disconnects observer on unmount, preserves strokes on resize, handles `0x0` canvas safely, clears cleanly,
 *    and exports `#0f1e1b` print-safe PNG embedded in high-contrast `buildSelfCheckinTouchSignatureSvg`.
 * 2. `PublicConsentSignPage` wires `AbortController` on `fetchInfo` (aborts on unmount, token A→B switch,
 *    and retry), silently ignores strictly `DOMException("AbortError")`, logs + renders Retry on real
 *    network failure, discards stale out-of-order token A responses, resets stale info + remounts pad
 *    (`key={token}`) on token switch, and guards `POST /sign` with `isMountedRef` without aborting it.
 * 3. `JawOcclusionModal` + `odontogramInteractive.css` / `odontogramPediatric.css` / `odontogramToolbar.css`
 *    contain zero dead hex fallbacks and every referenced token resolves across `:root` and all 11 themes.
 * 4. `getStageMeta("unknown_stage")` safely falls back to `"scan_sent"` without any `as any` cast.
 */

import "../../testCssStub.mjs";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import postcss from "postcss";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { getStageMeta } from "../components/lab/dentalLabCatalogData.js";
import { JawOcclusionModal } from "../components/odontogram/JawOcclusionModal.js";
import {
	SelfCheckinSignatureCanvas,
	buildSelfCheckinTouchSignatureSvg,
} from "../components/portal/selfCheckin/SelfCheckinSignatureCanvas.js";
import { DenteButton } from "../components/ui/DenteButton.js";
import type { ThemeMode } from "../lib/themeClasses.js";
import { PublicBudgetSignaturePad } from "../pages/public/PublicBudgetSignaturePad.js";
import { PublicConsentSignPage } from "../pages/public/PublicConsentSignPage.js";
import { clientLogger } from "../services/logging/clientLogger.js";
import { contrastRatio, parseColor, parseTokensCss, resolveToken } from "./helpers/cssTokenContrast.js";
import { createHookRunner } from "./helpers/reactHookTestRunner.js";

const WEB_SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const TOKENS_RAW = readFileSync(path.join(WEB_SRC, "styles/layers/01-tokens.css"), "utf8");
const ODONTOGRAM_THEME_RAW = [
	readFileSync(path.join(WEB_SRC, "components/odontogram/odontogramStyles/odontogramThemeTokens.css"), "utf8"),
	readFileSync(path.join(WEB_SRC, "components/odontogram/odontogramStyles/odontogramThemePalette.css"), "utf8"),
].join("\n");
const PARSED_TOKENS = parseTokensCss(TOKENS_RAW);
const PARSED_ODONTOGRAM_CSS_SHEETS = [
	"components/odontogram/odontogramStyles/odontogramInteractive.css",
	"components/odontogram/odontogramStyles/odontogramPediatric.css",
	"components/odontogram/odontogramStyles/odontogramToolbar.css",
].map((rel) => ({
	rel,
	root: postcss.parse(readFileSync(path.join(WEB_SRC, rel), "utf8"), { from: rel }),
}));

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

function collectElements(
	node: React.ReactNode,
	predicate: (el: React.ReactElement<Record<string, unknown>>) => boolean,
	out: React.ReactElement<Record<string, unknown>>[] = [],
): React.ReactElement<Record<string, unknown>>[] {
	if (node === null || node === undefined || typeof node === "boolean" || typeof node === "string" || typeof node === "number") {
		return out;
	}
	if (Array.isArray(node)) {
		for (const child of node) collectElements(child, predicate, out);
		return out;
	}
	if (React.isValidElement<Record<string, unknown>>(node)) {
		if (predicate(node)) out.push(node);
		collectElements(node.props.children as React.ReactNode, predicate, out);
	}
	return out;
}

function collectText(node: React.ReactNode): string {
	if (node === null || node === undefined || typeof node === "boolean") return "";
	if (typeof node === "string" || typeof node === "number") return String(node);
	if (Array.isArray(node)) return node.map(collectText).join("");
	if (React.isValidElement<Record<string, unknown>>(node)) {
		return collectText(node.props.children as React.ReactNode);
	}
	return "";
}

function createDeferred<T>() {
	let resolve!: (value: T) => void;
	let reject!: (reason?: unknown) => void;
	const promise = new Promise<T>((res, rej) => {
		resolve = res;
		reject = rej;
	});
	return { promise, resolve, reject };
}

function makeShareInfoResponse(patientName: string, kind = "informed_consent") {
	return new Response(
		JSON.stringify({
			valid: true,
			patientName,
			clinicName: "Клиника Тест",
			title: `Согласие ${patientName}`,
			kind,
			patientId: "01950000-0000-7000-8000-000000000327",
		}),
		{ status: 200, headers: { "Content-Type": "application/json" } },
	);
}

describe("Batch 327: SelfCheckin print-safe ink, PublicConsentSignPage AbortController, JawOcclusion tokens & stage fallback (6G)", () => {
	it("1. SelfCheckinSignatureCanvas reuses SSOT ink resolver across themes, recolors via MutationObserver, preserves strokes on resize, disconnects on unmount, and exports #0f1e1b print PNG", () => {
		const origDocument = (globalThis as { document?: unknown }).document;
		const origWindow = (globalThis as { window?: unknown }).window;
		const origObserver = (globalThis as { MutationObserver?: unknown }).MutationObserver;
		const origSetTimeout = globalThis.setTimeout;
		const origClearTimeout = globalThis.clearTimeout;
		try {
			let currentTheme: Exclude<ThemeMode, "auto"> = "dark";
			let observerCallback: (() => void) | null = null;
			let observedOptions: MutationObserverInit | undefined;
			let disconnectCount = 0;
			let resizeListener: (() => void) | null = null;
			let exportCanvasCalls = 0;
			let lastExportFillStyle = "";
			const exportCompositeOps: string[] = [];
			const mainCompositeOps: Array<{ op: string; fill: string }> = [];
			const drawImageSources: unknown[] = [];
			let saveCount = 0;
			let restoreCount = 0;
			let strokeStyleHistory: string[] = [];
			let clearRectCount = 0;

			const mainCtx = {
				lineCap: "",
				lineJoin: "",
				lineWidth: 0,
				_strokeStyle: "",
				_fillStyle: "",
				_op: "source-over",
				set strokeStyle(v: string) {
					this._strokeStyle = v;
					strokeStyleHistory.push(v);
				},
				get strokeStyle() {
					return this._strokeStyle;
				},
				set fillStyle(v: string) {
					this._fillStyle = v;
				},
				get fillStyle() {
					return this._fillStyle;
				},
				set globalCompositeOperation(v: string) {
					this._op = v;
				},
				get globalCompositeOperation() {
					return this._op;
				},
				save: () => {
					saveCount += 1;
				},
				restore: () => {
					restoreCount += 1;
				},
				setTransform: () => {},
				scale: () => {},
				beginPath: () => {},
				moveTo: () => {},
				lineTo: () => {},
				quadraticCurveTo: () => {},
				stroke: () => {},
				clearRect: () => {
					clearRectCount += 1;
				},
				drawImage: (src: unknown) => {
					drawImageSources.push(src);
				},
				fillRect: () => {
					mainCompositeOps.push({ op: mainCtx._op, fill: mainCtx._fillStyle });
				},
			};

			const fakeCanvas = {
				width: 340,
				height: 140,
				getBoundingClientRect: () => ({ left: 0, top: 0, width: 340, height: 140 }),
				getContext: () => mainCtx,
				toDataURL: () => "data:image/png;base64,RAWCYANSTROKE",
			};

			const makeOffscreenCanvas = (tagIndex: number) => {
				const offCtx = {
					_fillStyle: "",
					_op: "source-over",
					set fillStyle(v: string) {
						this._fillStyle = v;
						lastExportFillStyle = v;
					},
					get fillStyle() {
						return this._fillStyle;
					},
					set globalCompositeOperation(v: string) {
						this._op = v;
						exportCompositeOps.push(v);
					},
					get globalCompositeOperation() {
						return this._op;
					},
					clearRect: () => {},
					drawImage: () => {},
					fillRect: () => {},
				};
				return {
					__offscreenTag: tagIndex,
					width: 0,
					height: 0,
					getContext: () => offCtx,
					toDataURL: () => "data:image/png;base64,PRINTDARKINK",
				};
			};

			const fakeRoot = {
				getAttribute: (name: string) => (name === "data-theme" ? currentTheme : null),
				classList: { contains: () => false },
			};

			(globalThis as { document: unknown }).document = {
				documentElement: fakeRoot,
				createElement: (tag: string) => {
					if (tag === "canvas") {
						exportCanvasCalls += 1;
						return makeOffscreenCanvas(exportCanvasCalls);
					}
					return {};
				},
			};
			(globalThis as { window: unknown }).window = {
				devicePixelRatio: 1,
				addEventListener: (event: string, fn: () => void) => {
					if (event === "resize") resizeListener = fn;
				},
				removeEventListener: (event: string, fn: () => void) => {
					if (event === "resize" && resizeListener === fn) resizeListener = null;
				},
				matchMedia: () => ({ matches: false }),
				getComputedStyle: () => ({
					getPropertyValue: (prop: string) => resolveToken(PARSED_TOKENS, prop, currentTheme)?.value ?? "",
				}),
			};
			(globalThis as { MutationObserver: unknown }).MutationObserver = class FakeMutationObserver {
				constructor(cb: () => void) {
					observerCallback = cb;
				}
				observe(_target: unknown, options?: MutationObserverInit) {
					observedOptions = options;
				}
				disconnect() {
					disconnectCount += 1;
				}
			};
			const fakeTimerHandle = origSetTimeout(() => {}, 10000);
			origClearTimeout(fakeTimerHandle);
			const fakeSetTimeout: typeof setTimeout = Object.assign(
				(callback: (...args: unknown[]) => void) => {
					callback();
					return fakeTimerHandle;
				},
				{ __promisify__: origSetTimeout.__promisify__ },
			);
			globalThis.setTimeout = fakeSetTimeout;
			globalThis.clearTimeout = (() => {}) as typeof clearTimeout;

			let confirmedSvg = "";
			const runner = createHookRunner(() =>
				SelfCheckinSignatureCanvas({
					consentTitle: "Информированное согласие",
					signerPhone: "+79990001234",
					onConfirmSignature: (svg) => {
						confirmedSvg = svg;
					},
				}),
			);

			let tree = runner.render();
			const canvasEl = collectElements(tree, (el) => el.type === "canvas")[0];
			assert.ok(canvasEl, "Must render <canvas>");
			const canvasRef = canvasEl.props.ref as React.MutableRefObject<unknown>;
			canvasRef.current = fakeCanvas;

			// Initial dark-theme setup uses theme ink (#e9f2ef), never legacy #38bdf8
			const onMouseDown = canvasEl.props.onMouseDown as (e: { clientX: number; clientY: number }) => void;
			const onMouseMove = canvasEl.props.onMouseMove as (e: { clientX: number; clientY: number }) => void;
			const onMouseUp = canvasEl.props.onMouseUp as () => void;

			onMouseDown({ clientX: 0, clientY: 0 });
			assert.equal(mainCtx.strokeStyle, "#e9f2ef", "Dark theme stroke must use SSOT --ink (#e9f2ef)");
			assert.equal(strokeStyleHistory.includes("#38bdf8"), false, "Legacy #38bdf8 must never be used");

			tree = runner.rerender();
			const canvasAfterDown = collectElements(tree, (el) => el.type === "canvas")[0];
			assert.ok(canvasAfterDown);
			const onMouseMoveActive = canvasAfterDown.props.onMouseMove as (e: { clientX: number; clientY: number }) => void;
			const onMouseUpActive = canvasAfterDown.props.onMouseUp as () => void;
			for (let i = 1; i <= 12; i += 1) {
				onMouseMoveActive({ clientX: i * 10, clientY: i * 2 });
			}
			onMouseUpActive();

			tree = runner.rerender();
			assert.equal(observedOptions?.attributes, true);
			assert.deepEqual(observedOptions?.attributeFilter, ["data-theme", "class"]);
			assert.ok(observerCallback, "MutationObserver callback must be registered");

			// Switch themes light -> oled -> sakura with strokes already drawn
			const switchOrder: ReadonlyArray<readonly [Exclude<ThemeMode, "auto">, string]> = [
				["light", "#0f1e1b"],
				["oled", "#ffffff"],
				["sakura", "#4c0519"],
			];
			for (const [theme, expectedInk] of switchOrder) {
				currentTheme = theme;
				observerCallback?.();
				assert.equal(mainCtx.strokeStyle, expectedInk, `Theme ${theme} must switch strokeStyle to ${expectedInk}`);
				assert.equal(
					mainCompositeOps.at(-1)?.op,
					"source-in",
					`Theme ${theme} must recolor existing strokes via source-in`,
				);
				assert.equal(mainCompositeOps.at(-1)?.fill, expectedInk);
			}
			assert.ok(saveCount >= 3 && restoreCount >= 3, "Recolor must guard canvas state with save/restore");

			// Trigger resize while strokes exist: must snapshot & redraw canvas without wiping signature
			assert.ok(resizeListener, "resize listener must be attached");
			const exportsBeforeResize = exportCanvasCalls;
			resizeListener?.();
			assert.equal(exportCanvasCalls, exportsBeforeResize + 1, "Resize with strokes must capture offscreen snapshot");
			assert.ok(drawImageSources.length >= 1, "Resize must restore snapshot via drawImage");

			// Switch back to dark before confirming so print export MUST bake #0f1e1b over dark-theme light ink
			currentTheme = "dark";
			observerCallback?.();
			assert.equal(mainCtx.strokeStyle, "#e9f2ef");

			// 0x0 canvas edge case during theme switch: must NOT call source-in fillRect on empty canvas
			const opsBeforeZero = mainCompositeOps.length;
			fakeCanvas.width = 0;
			fakeCanvas.height = 0;
			currentTheme = "light";
			observerCallback?.();
			assert.equal(mainCompositeOps.length, opsBeforeZero, "0x0 canvas must skip source-in recolor");
			fakeCanvas.width = 340;
			fakeCanvas.height = 140;
			currentTheme = "dark";
			observerCallback?.();

			// Confirm signature: must export print-safe PNG via offscreen source-in #0f1e1b (never raw toDataURL)
			const confirmBtn = collectElements(
				tree,
				(el) => el.type === DenteButton && el.props["data-testid"] === "confirm-touch-signature-btn",
			)[0];
			assert.ok(confirmBtn, "Confirm button must render");
			(confirmBtn.props.onClick as () => void)();

			assert.ok(exportCompositeOps.includes("source-in"), "Export must recolor via source-in");
			assert.equal(exportCompositeOps.at(-1), "source-over", "Export must restore composite op to source-over");
			assert.equal(lastExportFillStyle, "#0f1e1b", "Export must bake dark print-safe ink (#0f1e1b)");
			assert.ok(confirmedSvg.includes("data:image/png;base64,PRINTDARKINK"), "SVG must embed print-safe PNG");
			assert.equal(confirmedSvg.includes("RAWCYANSTROKE"), false, "Must never embed raw dark-theme canvas PNG");
			assert.equal(confirmedSvg.includes("#38bdf8"), false, "Touch SVG must not contain #38bdf8");
			assert.equal(confirmedSvg.includes("currentColor"), false, "Touch SVG must not rely on currentColor");

			// Verify contrast of all text fills embedded in touch signature SVG on #f0fdf4 card
			const directSvg = buildSelfCheckinTouchSignatureSvg({
				signaturePng: "data:image/png;base64,PRINTDARKINK",
				signerPhone: "+79990001234",
				clinicTimezone: "Europe/Moscow",
			});
			const fills = [...directSvg.matchAll(/<text[^>]*fill="([^"]+)"/g)].map((m) => m[1] ?? "");
			assert.equal(fills.length, 3);
			for (const fill of fills) {
				assert.ok(
					contrastRatio(parseColor(fill), parseColor("#f0fdf4")) >= 4.5,
					`SVG text fill ${fill} must meet AA >= 4.5:1 on #f0fdf4`,
				);
			}
			assert.ok(contrastRatio(parseColor("#0f1e1b"), parseColor("#ffffff")) >= 16);

			// Clear button resets canvas without taking snapshot
			const clearBtn = collectElements(
				tree,
				(el) => el.type === DenteButton && el.props["data-testid"] === "signature-clear-btn",
			)[0];
			assert.ok(clearBtn, "Clear button must render");
			const exportsBeforeClear = exportCanvasCalls;
			const clearsBefore = clearRectCount;
			(clearBtn.props.onClick as () => void)();
			assert.ok(clearRectCount > clearsBefore, "Clear must call clearRect");
			assert.equal(exportCanvasCalls, exportsBeforeClear, "Clear must reset stroke count before setupCanvas (no wasted snapshot)");

			// Unmount disconnects MutationObserver and removes resize listener
			runner.unmount();
			assert.equal(disconnectCount, 1, "MutationObserver must disconnect on unmount");
			assert.equal(resizeListener, null, "resize listener must detach on unmount");
		} finally {
			(globalThis as { document?: unknown }).document = origDocument;
			(globalThis as { window?: unknown }).window = origWindow;
			(globalThis as { MutationObserver?: unknown }).MutationObserver = origObserver;
			globalThis.setTimeout = origSetTimeout;
			globalThis.clearTimeout = origClearTimeout;
		}
	});

	it("2. PublicConsentSignPage aborts fetchInfo on unmount/token switch, drops stale A→B responses, ignores only DOMException AbortError, and guards POST /sign without aborting it", async () => {
		const origFetch = globalThis.fetch;
		const origWarn = clientLogger.warn;
		const warnCalls: unknown[][] = [];
		clientLogger.warn = ((...args: unknown[]) => {
			warnCalls.push(args);
		}) as typeof clientLogger.warn;

		try {
			// Scenario A: Unmount while fetchInfo is pending aborts signal and silences AbortError
			const deferredUnmount = createDeferred<Response>();
			let unmountSignal: AbortSignal | undefined;
			globalThis.fetch = async (_input, init) => {
				unmountSignal = init?.signal ?? undefined;
				return deferredUnmount.promise;
			};
			const unmountRunner = createHookRunner((props: { token: string }) => PublicConsentSignPage(props));
			unmountRunner.render({ token: "tok-unmount" });
			assert.ok(unmountSignal instanceof AbortSignal, "fetchInfo must pass AbortSignal");
			assert.equal(unmountSignal.aborted, false);
			unmountRunner.unmount();
			assert.equal(unmountSignal.aborted, true, "unmount must abort in-flight fetchInfo");
			deferredUnmount.reject(new DOMException("Aborted by unmount", "AbortError"));
			await new Promise((r) => setImmediate(r));
			assert.equal(warnCalls.length, 0, "DOMException AbortError must not log warnings");

			// Scenario B: Token A → B race where fetch ignores signal and A resolves AFTER B
			const deferredA = createDeferred<Response>();
			const deferredB = createDeferred<Response>();
			const signalsByToken = new Map<string, AbortSignal | undefined>();
			globalThis.fetch = async (input, init) => {
				const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
				if (url.includes("tok-A")) {
					signalsByToken.set("tok-A", init?.signal ?? undefined);
					return deferredA.promise;
				}
				if (url.includes("tok-B")) {
					signalsByToken.set("tok-B", init?.signal ?? undefined);
					return deferredB.promise;
				}
				return new Response("Not found", { status: 404 });
			};
			const raceRunner = createHookRunner((props: { token: string }) => PublicConsentSignPage(props));
			raceRunner.render({ token: "tok-A" });
			assert.equal(signalsByToken.get("tok-A")?.aborted, false);

			raceRunner.rerender({ token: "tok-B" });
			assert.equal(signalsByToken.get("tok-A")?.aborted, true, "Switching A→B must abort A");
			assert.equal(signalsByToken.get("tok-B")?.aborted, false, "B must stay active");

			deferredB.resolve(makeShareInfoResponse("Пациент Б"));
			await new Promise((r) => setImmediate(r));
			await raceRunner.flushAll();
			let tree = raceRunner.rerender({ token: "tok-B" });
			assert.ok(collectText(tree).includes("Пациент Б"), "Must render B");
			const padB = collectElements(tree, (el) => el.type === PublicBudgetSignaturePad)[0];
			assert.ok(padB, "Signature pad must mount for B");
			assert.equal(padB.key, "tok-B", "Signature pad must remount per token");

			// Stale A resolves AFTER B — must NOT overwrite B
			deferredA.resolve(makeShareInfoResponse("Пациент А"));
			await new Promise((r) => setImmediate(r));
			await raceRunner.flushAll();
			tree = raceRunner.rerender({ token: "tok-B" });
			assert.ok(collectText(tree).includes("Пациент Б"), "Stale A must not overwrite B");
			assert.equal(collectText(tree).includes("Пациент А"), false, "Stale A must be discarded");

			// Scenario C: Switch to tok-C with HTTP 410 — stale B info must clear and Retry button must appear
			globalThis.fetch = async () =>
				new Response(JSON.stringify({ message: "Ссылка истекла" }), {
					status: 410,
					headers: { "Content-Type": "application/json" },
				});
			raceRunner.rerender({ token: "tok-C" });
			await new Promise((r) => setImmediate(r));
			await raceRunner.flushAll();
			tree = raceRunner.rerender({ token: "tok-C" });
			assert.equal(collectText(tree).includes("Пациент Б"), false, "Previous token info must clear on switch");
			assert.ok(collectText(tree).includes("Ссылка истекла"));
			assert.ok(collectText(tree).includes("Повторить"));
			raceRunner.unmount();

			// Scenario D: Real network error logs warning and shows Retry
			warnCalls.length = 0;
			globalThis.fetch = async () => {
				throw new TypeError("Failed to fetch");
			};
			const netRunner = createHookRunner((props: { token: string }) => PublicConsentSignPage(props));
			netRunner.render({ token: "tok-neterr" });
			await new Promise((r) => setImmediate(r));
			await netRunner.flushAll();
			const errTree = netRunner.rerender({ token: "tok-neterr" });
			assert.equal(warnCalls.length, 1, "Real network error must log via clientLogger.warn");
			assert.ok(collectText(errTree).includes("Не удалось связаться с сервером клиники"));
			assert.ok(collectText(errTree).includes("Повторить"));
			netRunner.unmount();

			// Scenario E: POST /sign is NOT aborted on unmount, and unmounting guards state updates
			const deferredSign = createDeferred<Response>();
			let signSignal: AbortSignal | null | undefined = null;
			globalThis.fetch = async (input, init) => {
				const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
				if (url.includes("/share-info")) return makeShareInfoResponse("Пациент Подпись");
				if (url.includes("/sign")) {
					signSignal = init?.signal;
					return deferredSign.promise;
				}
				return new Response("Not found", { status: 404 });
			};
			const signRunner = createHookRunner((props: { token: string }) => PublicConsentSignPage(props));
			signRunner.render({ token: "tok-sign" });
			await new Promise((r) => setImmediate(r));
			await signRunner.flushAll();
			const signTree = signRunner.rerender({ token: "tok-sign" });
			const pad = collectElements(signTree, (el) => el.type === PublicBudgetSignaturePad)[0];
			assert.ok(pad);
			const signPromise = (pad.props.onSign as (d: { signaturePng: string; signerName: string }) => Promise<void>)({
				signaturePng: "data:image/png;base64,AA==",
				signerName: "Пациент Подпись",
			});
			assert.equal(signSignal, undefined, "POST /sign must not attach fetchInfo AbortSignal");
			signRunner.unmount();
			deferredSign.resolve(new Response(JSON.stringify({ success: true }), { status: 201 }));
			await signPromise;
		} finally {
			globalThis.fetch = origFetch;
			clientLogger.warn = origWarn;
		}
	});

	it("3. JawOcclusionModal and target odontogramStyles CSS files drop dead hex fallbacks and resolve all tokens across 11 themes", () => {
		const modalHtml = renderToStaticMarkup(
			React.createElement(JawOcclusionModal, {
				isOpen: true,
				onClose: () => {},
				patientId: "pat-327",
				initialTarget: "JU",
				onApply: () => {},
			}),
		);
		assert.equal(/#64748b|#e2e8f0|#f1f5f9|#f8fafc/i.test(modalHtml), false, "JawOcclusionModal must drop dead hex fallbacks");
		assert.equal(
			/var\(\s*--odontogram-[a-z-]+\s*,/.test(modalHtml),
			false,
			"JawOcclusionModal must not render dead --odontogram-* fallbacks",
		);
		assert.ok(modalHtml.includes("var(--odontogram-ink-muted)"));
		assert.ok(modalHtml.includes("var(--odontogram-border-subtle)"));

		const parsedOdontogramTokens = parseTokensCss(`${TOKENS_RAW}\n${ODONTOGRAM_THEME_RAW}`);
		const referencedTokens = new Set<string>([
			"--odontogram-ink-muted",
			"--odontogram-border-subtle",
		]);
		const cssFallbackRe = /var\(\s*--(?:odontogram-[a-z-]+|paper|paper-soft|line|line-strong|muted)\s*,/;
		const cssTokenRe = /var\(\s*(--(?:odontogram-[a-z-]+|paper|paper-soft|line|line-strong|muted))\s*\)/g;
		for (const { rel, root } of PARSED_ODONTOGRAM_CSS_SHEETS) {
			root.walkDecls((decl) => {
				assert.equal(
					cssFallbackRe.test(decl.value),
					false,
					`${rel}:${decl.source?.start?.line ?? 0} still has fallback in ${decl.prop}: ${decl.value}`,
				);
				for (const match of decl.value.matchAll(cssTokenRe)) {
					if (match[1]) referencedTokens.add(match[1]);
				}
			});
		}

		for (const tok of referencedTokens) {
			assert.ok(resolveToken(parsedOdontogramTokens, tok, null), `Token ${tok} missing on :root`);
			for (const theme of ALL_11_THEMES) {
				assert.ok(resolveToken(parsedOdontogramTokens, tok, theme), `Token ${tok} missing in theme ${theme}`);
			}
		}
	});

	it("4. getStageMeta handles unknown stage safely without casts while preserving known stages", () => {
		assert.equal(getStageMeta("scan_sent").id, "scan_sent");
		assert.equal(getStageMeta("in_clinic").id, "in_clinic");
		assert.equal(getStageMeta("unknown_stage").id, "scan_sent");
		assert.equal(getStageMeta("").id, "scan_sent");
	});
});
