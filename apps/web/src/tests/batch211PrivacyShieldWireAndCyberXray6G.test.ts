/**
 * batch211PrivacyShieldWireAndCyberXray6G.test.ts
 *
 * PostCSS AST + behavioral DOM/SSR + 11-theme WCAG 2.1 AA verification for Batch 211:
 * 1. `styles/index.css` transitively imports `styles/modules/chairside-ergonomics.css` in
 *    `layer(overrides)` so Patient Privacy Shield (`Alt+H`) actually masks live UI.
 * 2. Live Privacy Shield rule covers `.dente-money`, `[data-testid="mobile-patient-balance-value"]`,
 *    `[data-testid="patient-financial-balance"]`, `[data-testid="doctor-salary-card"]`,
 *    `[data-privacy-auto-masked="true"]`, `[data-privacy-sensitive="true"]`, has 0 `!important`,
 *    0 dead `.chairside-toast-*` / `.chairside-privacy-*` selectors, provides a GPU-free
 *    `.low-spec-mode` fallback (`var(--ink)` AA >= 4.5:1 across all 11 themes), and NEVER
 *    obscures/disables `#topbar-patient-privacy-btn`, `[data-testid="topbar-patient-privacy-btn"]`,
 *    `[data-testid="privacy-shield-active-indicator"]`, `[data-testid="global-toast"]`, or `.sa-toast`
 *    (and never clobbers child semantic colors via `color: inherit`).
 * 3. Behavioral DOM tests for `togglePatientPrivacyShield(true/false)`, `isSensitiveCurrencyText`,
 *    and `syncPatientPrivacyShieldDom`: multi-currency matching (₽, руб., $, €, ₸, £, UZS, KZT, USD,
 *    EUR, RUB, BYN), clinical false-positive rejection (рубец, трубка, грубый, $price, bare headers),
 *    control/toast exemption, full cleanup on disable, and resilience when `localStorage` throws.
 * 4. Behavioral SSR tests for `WorkspaceTopBarActions`, `WorkspaceTopBarProfileMenu`, and
 *    `UserProfileMenuItems`: 0px noise when inactive, active indicator button & `aria-pressed="true"`
 *    when active.
 * 5. Zero `cyber-xray` typo across ALL `apps/web/src/**\/*.css` files, canonical `cyber_xray`
 *    active in `marketingThemeTokens.css` & `cabinetThemeOverrides.css`, with WCAG 2.1 AA >= 4.5:1.
 * 6. Synthetic negative guards prove AST & currency checks catch injected regressions.
 */

import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import postcss, { type Root, type Rule } from "postcss";
import {
	DENTE_PRIVACY_SHIELD_ATTR,
	DENTE_PRIVACY_SHIELD_LOCKED_KEY,
	DENTE_PRIVACY_SHIELD_STORAGE_KEY,
	isPatientPrivacyShieldActive,
	isSensitiveCurrencyText,
	syncPatientPrivacyShieldDom,
	togglePatientPrivacyShield,
} from "../lib/chairsideErgonomics.js";
import { UserProfileMenuItems } from "../components/appLayout/topBarModules/UserProfileMenuItems.js";
import {
	WorkspaceTopBarActions,
	WorkspaceTopBarProfileMenu,
} from "../workspaceShellModules/topBarModules/WorkspaceTopBarActions.js";
import type { I18nKey } from "../i18n/types.js";
import {
	contrastRatio,
	parseColor,
	parseTokensCss,
	resolveToken,
	type Rgba,
} from "./helpers/cssTokenContrast.js";

const WEB_SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const PARSED_TOKENS = parseTokensCss(
	readFileSync(path.join(WEB_SRC, "styles/layers/01-tokens.css"), "utf8"),
);

const ALL_11_THEMES = [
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
] as const;

const REQUIRED_PRIVACY_TARGETS = [
	".dente-money",
	'[data-testid="mobile-patient-balance-value"]',
	'[data-testid="patient-financial-balance"]',
	'[data-testid="doctor-salary-card"]',
	'[data-privacy-auto-masked="true"]',
	'[data-privacy-sensitive="true"]',
] as const;

const REQUIRED_EXEMPTIONS = [
	"#topbar-patient-privacy-btn",
	'[data-testid="topbar-patient-privacy-btn"]',
	'[data-testid="privacy-shield-active-indicator"]',
	'[data-testid="global-toast"]',
	".sa-toast",
] as const;

const DEAD_SELECTORS = [
	".chairside-toast-container",
	".chairside-toast-card",
	".chairside-toast-thumb",
	".chairside-toast-btn-primary",
	".chairside-privacy-bottom-badge",
	".chairside-privacy-pill",
	"chairsideToastSlideUp",
	"chairsidePulse",
	"chairside-ergonomics-host",
] as const;

function parseCssFile(absPath: string): Root {
	return postcss.parse(readFileSync(absPath, "utf8"), { from: absPath });
}

function getDeclMap(rule: Rule): Map<string, string> {
	const map = new Map<string, string>();
	rule.each((node) => {
		if (node.type === "decl") map.set(node.prop.trim().toLowerCase(), node.value.trim());
	});
	return map;
}

function collectTransitiveCssImports(
	entryAbs: string,
	visited = new Map<string, string>(),
): Map<string, string> {
	if (visited.has(entryAbs) || !existsSync(entryAbs)) return visited;
	if (!visited.has(entryAbs)) visited.set(entryAbs, "");
	const root = parseCssFile(entryAbs);
	root.walkAtRules("import", (at) => {
		const m = /["']([^"']+\.css)["'](?:\s+layer\(([^)]+)\))?/.exec(at.params.trim());
		if (!m?.[1]) return;
		const childAbs = path.resolve(path.dirname(entryAbs), m[1]);
		if (!existsSync(childAbs)) return;
		const layer = m[2]?.trim() ?? visited.get(entryAbs) ?? "";
		if (!visited.has(childAbs)) {
			visited.set(childAbs, layer);
			collectTransitiveCssImports(childAbs, visited);
		}
	});
	return visited;
}

function walkCssFiles(dir: string): string[] {
	const out: string[] = [];
	for (const entry of readdirSync(dir, { withFileTypes: true })) {
		const full = path.join(dir, entry.name);
		if (entry.isDirectory()) {
			if (entry.name === "node_modules" || entry.name === "dist") continue;
			out.push(...walkCssFiles(full));
		} else if (entry.isFile() && entry.name.endsWith(".css")) {
			out.push(full);
		}
	}
	return out.sort();
}

function alphaOver(top: Rgba, bottom: Rgba): Rgba {
	return [
		top[3] * top[0] + (1 - top[3]) * bottom[0],
		top[3] * top[1] + (1 - top[3]) * bottom[1],
		top[3] * top[2] + (1 - top[3]) * bottom[2],
		1,
	];
}

function auditPrivacyCss(root: Root): string[] {
	const issues: string[] = [];
	const rules: Rule[] = [];
	root.walkRules((r) => rules.push(r));

	const blurRule = rules.find((r) => getDeclMap(r).get("filter") === "blur(8px)");
	if (!blurRule) {
		issues.push("missing filter: blur(8px) rule");
	} else {
		const norm = blurRule.selector.replace(/\s+/g, " ").trim();
		for (const target of REQUIRED_PRIVACY_TARGETS) {
			if (!norm.includes(target)) issues.push(`missing target ${target}`);
		}
		for (const exempt of REQUIRED_EXEMPTIONS) {
			if (!norm.includes(`:not(${exempt})`)) issues.push(`missing :not(${exempt})`);
			if (!norm.includes(`:not(${exempt} *)`)) issues.push(`missing :not(${exempt} *)`);
		}
	}

	const lowSpecRule = rules.find(
		(r) =>
			r.selector.includes(".low-spec-mode") &&
			getDeclMap(r).get("filter") === "none" &&
			getDeclMap(r).get("color") === "transparent",
	);
	if (!lowSpecRule) {
		issues.push("missing low-spec-mode fallback");
	} else {
		const decls = getDeclMap(lowSpecRule);
		if (decls.get("-webkit-text-fill-color") !== "transparent") {
			issues.push("low-spec rule missing -webkit-text-fill-color: transparent");
		}
		if (decls.get("text-shadow") !== "0 0 10px var(--ink)") {
			issues.push("low-spec rule missing text-shadow: 0 0 10px var(--ink)");
		}
	}

	const guardRule = rules.find(
		(r) =>
			getDeclMap(r).get("pointer-events") === "auto" &&
			getDeclMap(r).get("filter") === "none",
	);
	if (!guardRule) {
		issues.push("missing explicit safety guard rule");
	} else {
		const decls = getDeclMap(guardRule);
		if (decls.has("color")) {
			issues.push("safety guard must not clobber child semantic color via color property");
		}
		for (const exempt of REQUIRED_EXEMPTIONS) {
			if (!guardRule.selector.includes(exempt)) {
				issues.push(`safety guard missing ${exempt}`);
			}
		}
	}

	root.walkDecls((d) => {
		if (d.important) issues.push(`forbidden !important: ${d.prop}`);
	});

	const raw = root.toString();
	for (const dead of DEAD_SELECTORS) {
		if (raw.includes(dead)) issues.push(`dead selector present: ${dead}`);
	}
	return issues;
}

interface MockDomNode {
	readonly tag: string;
	readonly textContent: string;
	readonly children: MockDomNode[];
	readonly attrs: Map<string, string>;
	readonly parent: MockDomNode | null;
	readonly id?: string | undefined;
	readonly testId?: string | undefined;
	readonly className?: string | undefined;
	getAttribute(name: string): string | null;
	setAttribute(name: string, value: string): void;
	removeAttribute(name: string): void;
	closest(selector: string): MockDomNode | null;
}

function matchesSimpleSelector(node: MockDomNode, token: string): boolean {
	const t = token.trim();
	if (!t) return false;
	if (t.startsWith("#")) return node.id === t.slice(1);
	if (t.startsWith(".")) return (node.className ?? "").split(/\s+/).includes(t.slice(1));
	const attrMatch = /^\[data-testid="([^"]+)"\]$/.exec(t);
	if (attrMatch?.[1]) return node.testId === attrMatch[1];
	return node.tag.toLowerCase() === t.toLowerCase();
}

function createMockNode(opts: {
	tag: string;
	textContent?: string;
	id?: string;
	testId?: string;
	className?: string;
	parent?: MockDomNode | null;
	hasChild?: boolean;
}): MockDomNode {
	const attrs = new Map<string, string>();
	if (opts.id) attrs.set("id", opts.id);
	if (opts.testId) attrs.set("data-testid", opts.testId);
	const node: MockDomNode = {
		tag: opts.tag,
		textContent: opts.textContent ?? "",
		children: opts.hasChild ? [{} as MockDomNode] : [],
		attrs,
		parent: opts.parent ?? null,
		id: opts.id,
		testId: opts.testId,
		className: opts.className,
		getAttribute: (name) => attrs.get(name) ?? null,
		setAttribute: (name, value) => {
			attrs.set(name, value);
		},
		removeAttribute: (name) => {
			attrs.delete(name);
		},
		closest: (selectorList) => {
			const parts = selectorList.split(",");
			let cur: MockDomNode | null = node;
			while (cur) {
				if (parts.some((p) => matchesSimpleSelector(cur!, p))) return cur;
				cur = cur.parent;
			}
			return null;
		},
	};
	return node;
}

function createStorageMock(throwOnWrite = false): {
	readonly store: Map<string, string>;
	readonly api: Storage;
} {
	const store = new Map<string, string>();
	const api: Storage = {
		get length() {
			return store.size;
		},
		clear: () => store.clear(),
		getItem: (k) => store.get(k) ?? null,
		key: (i) => [...store.keys()][i] ?? null,
		removeItem: (k) => {
			if (throwOnWrite) throw new Error("storage blocked");
			store.delete(k);
		},
		setItem: (k, v) => {
			if (throwOnWrite) throw new Error("QuotaExceededError");
			store.set(k, v);
		},
	};
	return { store, api };
}

function installDomEnv(nodes: MockDomNode[], throwOnStorage = false) {
	const rootAttrs = new Map<string, string>();
	const ls = createStorageMock(throwOnStorage);
	const ss = createStorageMock(throwOnStorage);
	const origDoc = Object.getOwnPropertyDescriptor(globalThis, "document");
	const origWin = Object.getOwnPropertyDescriptor(globalThis, "window");
	const origLs = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
	const origSs = Object.getOwnPropertyDescriptor(globalThis, "sessionStorage");

	const docElem = {
		getAttribute: (k: string) => rootAttrs.get(k) ?? null,
		setAttribute: (k: string, v: string) => {
			rootAttrs.set(k, v);
		},
		removeAttribute: (k: string) => {
			rootAttrs.delete(k);
		},
	};

	Object.defineProperty(globalThis, "document", {
		configurable: true,
		value: {
			documentElement: docElem,
			querySelectorAll: (sel: string) => {
				if (sel === '[data-privacy-auto-masked="true"]') {
					return nodes.filter((n) => n.getAttribute("data-privacy-auto-masked") === "true");
				}
				const tags = sel.split(",").map((s) => s.trim().toLowerCase());
				return nodes.filter((n) => tags.includes(n.tag.toLowerCase()));
			},
		},
	});
	Object.defineProperty(globalThis, "localStorage", { configurable: true, value: ls.api });
	Object.defineProperty(globalThis, "sessionStorage", { configurable: true, value: ss.api });
	Object.defineProperty(globalThis, "window", {
		configurable: true,
		value: {
			localStorage: ls.api,
			sessionStorage: ss.api,
			location: { hash: "#shift" },
			dispatchEvent: () => true,
		},
	});

	return {
		rootAttrs,
		lsStore: ls.store,
		ssStore: ss.store,
		restore: () => {
			if (origDoc) Object.defineProperty(globalThis, "document", origDoc);
			else Reflect.deleteProperty(globalThis, "document");
			if (origWin) Object.defineProperty(globalThis, "window", origWin);
			else Reflect.deleteProperty(globalThis, "window");
			if (origLs) Object.defineProperty(globalThis, "localStorage", origLs);
			else Reflect.deleteProperty(globalThis, "localStorage");
			if (origSs) Object.defineProperty(globalThis, "sessionStorage", origSs);
			else Reflect.deleteProperty(globalThis, "sessionStorage");
		},
	};
}

let activeRestore: (() => void) | null = null;
afterEach(() => {
	activeRestore?.();
	activeRestore = null;
});

describe("Batch 211: Privacy Shield CSS wiring, DOM lifecycle & cyber_xray canon (6G)", () => {
	it("1. styles/index.css transitively imports chairside-ergonomics.css in layer(overrides) with zero dead bloat & full guards", () => {
		const indexAbs = path.join(WEB_SRC, "styles/index.css");
		const chairsideAbs = path.join(WEB_SRC, "styles/modules/chairside-ergonomics.css");
		const imports = collectTransitiveCssImports(indexAbs);
		assert.equal(
			imports.get(chairsideAbs),
			"overrides",
			"chairside-ergonomics.css must be imported by styles/index.css inside layer(overrides)",
		);

		const chairsideAst = parseCssFile(chairsideAbs);
		assert.deepEqual(auditPrivacyCss(chairsideAst), []);

		// Low-spec var(--ink) text-shadow remains clearly visible (AA >= 4.5:1) in all 11 themes
		for (const theme of ALL_11_THEMES) {
			const ink = parseColor(resolveToken(PARSED_TOKENS, "--ink", theme)?.value ?? "");
			const paper = parseColor(resolveToken(PARSED_TOKENS, "--paper", theme)?.value ?? "");
			const paperStrong = parseColor(resolveToken(PARSED_TOKENS, "--paper-strong", theme)?.value ?? "");
			assert.ok(contrastRatio(ink, paper) >= 4.5, `${theme}: --ink on --paper < 4.5:1`);
			assert.ok(contrastRatio(ink, paperStrong) >= 4.5, `${theme}: --ink on --paper-strong < 4.5:1`);
		}
	});

	it("2. togglePatientPrivacyShield(true/false) masks multi-currency amounts, spares clinical words/controls/toasts, and cleans up even if storage throws", () => {
		const privacyBtn = createMockNode({ tag: "button", id: "topbar-patient-privacy-btn", testId: "topbar-patient-privacy-btn" });
		const toastBox = createMockNode({ tag: "div", testId: "global-toast" });
		const saToastBox = createMockNode({ tag: "div", className: "sa-toast sa-toast--info" });
		const selectEl = createMockNode({ tag: "select" });
		const activeIndicator = createMockNode({ tag: "button", testId: "privacy-shield-active-indicator" });

		const nRub = createMockNode({ tag: "span", textContent: "4 500 ₽" });
		const nRubWord = createMockNode({ tag: "td", textContent: "12 500 руб." });
		const nRubFull = createMockNode({ tag: "p", textContent: "Оплата: 500 рублей" });
		const nUsd = createMockNode({ tag: "span", textContent: "$120.50" });
		const nEur = createMockNode({ tag: "strong", textContent: "€ 80" });
		const nKzt = createMockNode({ tag: "b", textContent: "15 000 ₸" });
		const nUzs = createMockNode({ tag: "span", textContent: "250 000 UZS" });
		const nIsoPrefix = createMockNode({ tag: "span", textContent: "USD 99" });
		const nByn = createMockNode({ tag: "span", textContent: "1 200 BYN" });

		const nScar = createMockNode({ tag: "p", textContent: "Послеоперационный рубец без воспаления" });
		const nTube = createMockNode({ tag: "span", textContent: "Трубка слюноотсоса" });
		const nRough = createMockNode({ tag: "span", textContent: "Грубый поддесневой налёт" });
		const nHeader = createMockNode({ tag: "span", textContent: "Цены в USD" });
		const nJsVar = createMockNode({ tag: "span", textContent: "const x = $price" });
		const nDigitDollarVar = createMockNode({ tag: "span", textContent: "25 $foo" });
		const nCode = createMockNode({ tag: "span", textContent: "USD100" });
		const nParent = createMockNode({ tag: "div", textContent: "1 000 ₽", hasChild: true });

		const nInBtn = createMockNode({ tag: "span", textContent: "4 500 ₽", parent: privacyBtn });
		const nInToast = createMockNode({ tag: "span", textContent: "4 500 ₽", parent: toastBox });
		const nInSaToast = createMockNode({ tag: "span", textContent: "120 $", parent: saToastBox });
		const nInSelect = createMockNode({ tag: "span", textContent: "100 €", parent: selectEl });
		const nInIndicator = createMockNode({ tag: "span", textContent: "1 000 ₽", parent: activeIndicator });

		const allNodes = [
			nRub, nRubWord, nRubFull, nUsd, nEur, nKzt, nUzs, nIsoPrefix, nByn,
			nScar, nTube, nRough, nHeader, nJsVar, nDigitDollarVar, nCode, nParent,
			nInBtn, nInToast, nInSaToast, nInSelect, nInIndicator,
		];
		const env = installDomEnv(allNodes);
		activeRestore = env.restore;

		assert.equal(togglePatientPrivacyShield(true), true);
		assert.equal(isPatientPrivacyShieldActive(), true);
		assert.equal(env.rootAttrs.get(DENTE_PRIVACY_SHIELD_ATTR), "active");
		assert.equal(env.rootAttrs.get("data-patient-privacy"), "true");
		assert.equal(env.lsStore.get(DENTE_PRIVACY_SHIELD_LOCKED_KEY), "true");
		assert.equal(env.ssStore.get(DENTE_PRIVACY_SHIELD_STORAGE_KEY), "true");

		for (const masked of [nRub, nRubWord, nRubFull, nUsd, nEur, nKzt, nUzs, nIsoPrefix, nByn]) {
			assert.equal(
				masked.getAttribute("data-privacy-auto-masked"),
				"true",
				`Expected masked: "${masked.textContent}"`,
			);
		}
		for (const unmasked of [
			nScar, nTube, nRough, nHeader, nJsVar, nDigitDollarVar, nCode, nParent,
			nInBtn, nInToast, nInSaToast, nInSelect, nInIndicator,
		]) {
			assert.equal(
				unmasked.getAttribute("data-privacy-auto-masked"),
				null,
				`Expected unmasked: "${unmasked.textContent}"`,
			);
		}

		// Disabling strips 100% of root attrs, auto-masked attrs, and storage keys
		assert.equal(togglePatientPrivacyShield(false), false);
		assert.equal(isPatientPrivacyShieldActive(), false);
		assert.equal(env.rootAttrs.size, 0);
		assert.equal(env.lsStore.size, 0);
		assert.equal(env.ssStore.size, 0);
		for (const n of allNodes) {
			assert.equal(n.getAttribute("data-privacy-auto-masked"), null);
		}

		// Storage quota failure must NOT break DOM masking or cleanup
		env.restore();
		const throwingEnv = installDomEnv(allNodes, true);
		activeRestore = throwingEnv.restore;
		assert.equal(togglePatientPrivacyShield(true), true);
		assert.equal(throwingEnv.rootAttrs.get(DENTE_PRIVACY_SHIELD_ATTR), "active");
		assert.equal(nRub.getAttribute("data-privacy-auto-masked"), "true");
		assert.equal(togglePatientPrivacyShield(false), false);
		assert.equal(throwingEnv.rootAttrs.size, 0);
		assert.equal(nRub.getAttribute("data-privacy-auto-masked"), null);

		// Mount hydration helper reapplies attributes cleanly
		syncPatientPrivacyShieldDom(true);
		assert.equal(throwingEnv.rootAttrs.get("data-patient-privacy"), "true");
		assert.equal(nUsd.getAttribute("data-privacy-auto-masked"), "true");
		syncPatientPrivacyShieldDom(false);
		assert.equal(nUsd.getAttribute("data-privacy-auto-masked"), null);
	});

	it("3. Topbar controls stay silent (0px noise) when inactive and expose indicator + aria-pressed when active", () => {
		const env = installDomEnv([]);
		activeRestore = env.restore;
		const tStub = (key: I18nKey) => key;
		const client = new QueryClient({
			defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
		});

		const inactiveHtml = renderToStaticMarkup(
			React.createElement(
				QueryClientProvider,
				{ client },
				React.createElement(WorkspaceTopBarActions, {
					effectiveView: "shift",
					onGoToSchedule: () => {},
					onGoToDictation: () => {},
					showDoctorVisitShortcut: true,
					selectedWorkspaceRole: "doctor",
					showAdministrationTopActions: false,
					onOpenLanQr: () => {},
				}),
			),
		);
		assert.equal(inactiveHtml.includes('data-testid="privacy-shield-active-indicator"'), false);

		const inactiveMenuHtml = renderToStaticMarkup(
			React.createElement(UserProfileMenuItems, {
				selectedWorkspaceRole: "doctor",
				onClose: () => {},
			}),
		);
		assert.equal(inactiveMenuHtml.includes('id="topbar-patient-privacy-btn"'), true);
		assert.equal(inactiveMenuHtml.includes('aria-pressed="false"'), true);

		// Activate Privacy Shield and verify SSR indicator & pressed state
		togglePatientPrivacyShield(true);
		const activeTopbarHtml = renderToStaticMarkup(
			React.createElement(
				QueryClientProvider,
				{ client },
				React.createElement(WorkspaceTopBarActions, {
					effectiveView: "shift",
					onGoToSchedule: () => {},
					onGoToDictation: () => {},
					showDoctorVisitShortcut: true,
					selectedWorkspaceRole: "doctor",
					showAdministrationTopActions: false,
					onOpenLanQr: () => {},
				}),
			),
		);
		assert.equal(activeTopbarHtml.includes('data-testid="privacy-shield-active-indicator"'), true);
		assert.equal(activeTopbarHtml.includes("max-sm:hidden"), true);
		assert.equal(activeTopbarHtml.includes('aria-pressed="true"'), true);

		const activeMenuHtml = renderToStaticMarkup(
			React.createElement(WorkspaceTopBarProfileMenu, {
				effectiveView: "shift",
				selectedWorkspaceRole: "doctor",
				showAdministrationTopActions: false,
				onOpenMobileControl: () => {},
				onOpenLanQr: () => {},
				onOpenQuickSwitch: () => {},
				isPrivacyShieldActive: true,
				onClose: () => {},
				t: tStub,
			}),
		);
		assert.equal(activeMenuHtml.includes('data-testid="topbar-patient-privacy-btn"'), true);
		assert.equal(activeMenuHtml.includes('aria-pressed="true"'), true);

		const activeLegacyMenuHtml = renderToStaticMarkup(
			React.createElement(UserProfileMenuItems, {
				selectedWorkspaceRole: "doctor",
				isPrivacyShieldActive: true,
				onClose: () => {},
			}),
		);
		assert.equal(activeLegacyMenuHtml.includes('aria-pressed="true"'), true);
	});

	it("4. Zero cyber-xray typos across all apps/web/src CSS; marketing & cabinet cyber_xray pass WCAG 2.1 AA (>=4.5:1)", () => {
		const allCss = walkCssFiles(WEB_SRC);
		assert.ok(allCss.length >= 1100, `Expected >=1100 CSS files, got ${allCss.length}`);
		const typos: string[] = [];
		for (const abs of allCss) {
			const txt = readFileSync(abs, "utf8");
			if (txt.includes("cyber-xray")) {
				typos.push(path.relative(WEB_SRC, abs).replace(/\\/g, "/"));
			}
		}
		assert.deepEqual(typos, [], `Residual cyber-xray typos found: ${typos.join(", ")}`);

		// marketingThemeTokens.css cyber_xray rule & badge contrast on cyber_xray surfaces (resolved from :root + 01-tokens.css)
		const mktAst = parseCssFile(path.join(WEB_SRC, "styles/marketingStyles/marketingThemeTokens.css"));
		let mktRootRule: Rule | null = null;
		let mktCyberRule: Rule | null = null;
		mktAst.walkRules((rule) => {
			if (rule.selector.trim() === ":root") mktRootRule = rule;
			if (rule.selector.includes('[data-theme="cyber_xray"]')) mktCyberRule = rule;
		});
		assert.ok(mktRootRule, "marketingThemeTokens.css missing :root rule");
		assert.ok(mktCyberRule, "marketingThemeTokens.css missing [data-theme=\"cyber_xray\"] rule");
		const mktRootDecls = getDeclMap(mktRootRule);
		const mktCyberDecls = getDeclMap(mktCyberRule);
		const resolveMktCyber = (prop: string) => {
			const raw = mktCyberDecls.get(prop) ?? mktRootDecls.get(prop) ?? "";
			const varMatch = /^var\(\s*(--[^,)\s]+)\s*\)$/.exec(raw);
			const tok = varMatch?.[1];
			return parseColor(tok ? (resolveToken(PARSED_TOKENS, tok, "cyber_xray")?.value ?? "") : raw);
		};
		for (const badgeProp of [
			"--mkt-badge-ok-bg",
			"--mkt-badge-ok-fg",
			"--mkt-badge-warn-bg",
			"--mkt-badge-warn-fg",
			"--mkt-badge-danger-bg",
			"--mkt-badge-danger-fg",
		] as const) {
			assert.equal(
				mktCyberDecls.has(badgeProp),
				false,
				`marketingThemeTokens.css dark block must not override ${badgeProp} with stale raw literal`,
			);
		}
		for (const surfaceTok of ["--paper", "--paper-strong"] as const) {
			const base = parseColor(resolveToken(PARSED_TOKENS, surfaceTok, "cyber_xray")?.value ?? "");
			for (const [fgTok, bgTok] of [
				["--mkt-badge-ok-fg", "--mkt-badge-ok-bg"],
				["--mkt-badge-warn-fg", "--mkt-badge-warn-bg"],
				["--mkt-badge-danger-fg", "--mkt-badge-danger-bg"],
			] as const) {
				const fg = resolveMktCyber(fgTok);
				const bgOverlay = resolveMktCyber(bgTok);
				const bg = alphaOver(bgOverlay, base);
				const ratio = contrastRatio(fg, bg);
				assert.ok(ratio >= 4.5, `cyber_xray marketing ${fgTok} on ${bgTok}/${surfaceTok} = ${ratio.toFixed(2)}:1 < 4.5:1`);
			}
		}

		// cabinetThemeOverrides.css cyber_xray rule & WCAG AA
		const cabAst = parseCssFile(
			path.join(WEB_SRC, "components/portal/patientCabinet/cabinetStyles/cabinetThemeOverrides.css"),
		);
		let cabCyberRule: Rule | null = null;
		cabAst.walkRules((rule) => {
			if (rule.selector.includes('[data-theme="cyber_xray"]')) cabCyberRule = rule;
		});
		assert.ok(cabCyberRule, "cabinetThemeOverrides.css missing [data-theme=\"cyber_xray\"] rule");
		assert.equal(cabCyberRule.selector.includes("cyber-xray"), false);
		const cabDecls = getDeclMap(cabCyberRule);
		const resolveCab = (prop: string) => {
			const raw = cabDecls.get(prop) ?? "";
			const varMatch = /^var\((--[^)]+)\)$/.exec(raw);
			const tok = varMatch?.[1] ?? raw;
			return parseColor(resolveToken(PARSED_TOKENS, tok, "cyber_xray")?.value ?? raw);
		};
		for (const [fgProp, bgProp] of [
			["--pc-text-main", "--pc-bg"],
			["--pc-text-muted", "--pc-bg"],
			["--pc-accent-text", "--pc-bg"],
			["--pc-accent-text", "--pc-surface"],
			["--pc-primary-fg", "--pc-primary"],
			["--pc-primary-fg", "--pc-primary-hover"],
			["--pc-muted-fg", "--pc-bg"],
			["--pc-success-fg", "--pc-bg"],
			["--pc-warning-fg", "--pc-bg"],
			["--pc-danger-fg", "--pc-bg"],
			["--pc-info", "--pc-bg"],
		] as const) {
			const ratio = contrastRatio(resolveCab(fgProp), resolveCab(bgProp));
			assert.ok(ratio >= 4.5, `cyber_xray cabinet ${fgProp} on ${bgProp} = ${ratio.toFixed(2)}:1 < 4.5:1`);
		}
	});

	it("5. Synthetic negative guards catch broken Privacy Shield CSS & false-positive currency matching", () => {
		const broken = postcss.parse(
			'[data-dente-privacy-shield="active"] .dente-money { filter: blur(8px) !important; } ' +
				'[data-dente-privacy-shield="active"] [data-testid="global-toast"] { filter: none; color: inherit; pointer-events: auto; } ' +
				".chairside-privacy-pill { display: inline-flex; }",
		);
		const issues = auditPrivacyCss(broken);
		assert.ok(issues.some((i) => i.includes("!important")));
		assert.ok(issues.some((i) => i.includes('[data-testid="mobile-patient-balance-value"]')));
		assert.ok(issues.some((i) => i.includes(":not(#topbar-patient-privacy-btn)")));
		assert.ok(issues.some((i) => i.includes("missing low-spec-mode fallback")));
		assert.ok(issues.some((i) => i.includes("must not clobber child semantic color")));
		assert.ok(issues.some((i) => i.includes(".chairside-privacy-pill")));

		assert.equal(isSensitiveCurrencyText("4 500 ₽"), true);
		assert.equal(isSensitiveCurrencyText("100 руб."), true);
		assert.equal(isSensitiveCurrencyText("$42"), true);
		assert.equal(isSensitiveCurrencyText("€99,50"), true);
		assert.equal(isSensitiveCurrencyText("10 000 ₸"), true);
		assert.equal(isSensitiveCurrencyText("250 000 UZS"), true);
		assert.equal(isSensitiveCurrencyText("рубец"), false);
		assert.equal(isSensitiveCurrencyText("100 рубцов"), false);
		assert.equal(isSensitiveCurrencyText("$varName"), false);
		assert.equal(isSensitiveCurrencyText("Валюта: EUR"), false);
	});
});
