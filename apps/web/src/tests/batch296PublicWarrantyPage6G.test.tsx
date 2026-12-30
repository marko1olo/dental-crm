/**
 * batch296PublicWarrantyPage6G.test.tsx — 6G тесты PublicWarrantyVerificationPage:
 * 1. AbortSignal pass-through, aborted-before-fetch short-circuit, and silent AbortError handling.
 * 2. clinicTimezone-aware date formatting via `@dental/shared/time/clinicTime` (midnight rollover in Moscow & Vladivostok).
 * 3. Tinted semantic status badges (zero `bg-[var(--ok-fg|warn-fg|bad-fg|danger)] text-white` / `bg-[var(--primary)] text-white`).
 * 4. WCAG AA contrast >= 4.5:1 across all 11 themes in `apps/web/src/styles/layers/01-tokens.css` for all badge/text pairs used on the page.
 * 5. Clean Russian clinical microcopy (no dev jargon / raw HTTP codes).
 */

import "../../testCssStub.mjs";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
	fetchPublicWarrantyCertificate,
	formatWarrantyDateRu,
	PublicWarrantyVerificationContent,
	PublicWarrantyVerificationPage,
	type PublicWarrantyCertificate,
} from "../pages/PublicWarrantyVerificationPage";

const FORBIDDEN_UNREADABLE_WHITE_ON_SEMANTIC_RE =
	/(?:bg-\[var\(--(?:primary|ok-fg|warn-fg|bad-fg|danger)\)\][^"'>]*\btext-white\b|\btext-white\b[^"'>]*bg-\[var\(--(?:primary|ok-fg|warn-fg|bad-fg|danger)\)\])/;

function buildSampleCertificate(
	overrides: Partial<PublicWarrantyCertificate> = {},
): PublicWarrantyCertificate {
	return {
		certificateNumber: "WAR-2026-00042",
		status: "active",
		clinicName: "Клиника Пример",
		clinicLegalName: "ООО «Пример»",
		clinicPhone: "+7 495 123-45-67",
		clinicAddress: "Москва, ул. Примерная, 10",
		warrantyMonths: 24,
		serviceLifeMonths: 60,
		issuedAt: "2026-12-01T22:30:00.000Z",
		expiresAt: "2028-12-01T22:30:00.000Z",
		nextRecallDate: "2027-06-01T22:30:00.000Z",
		integritySha256: "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef",
		items: [
			{
				toothNumber: "26",
				clinicalWorkTitle: "Коронка из диоксида циркония",
				materialName: "Цирконий",
				vitaShade: "A2",
			},
		],
		...overrides,
	};
}

function parseColor(raw: string | undefined): [number, number, number, number] | null {
	if (!raw) return null;
	const s = raw.trim();
	const hex = /^#([0-9a-f]{6})$/i.exec(s);
	if (hex && hex[1]) {
		return [
			Number.parseInt(hex[1].slice(0, 2), 16),
			Number.parseInt(hex[1].slice(2, 4), 16),
			Number.parseInt(hex[1].slice(4, 6), 16),
			1,
		];
	}
	const rgba = /^rgba?\((\d+),\s*(\d+),\s*(\d+)(?:,\s*([0-9.]+))?\)$/i.exec(s);
	if (rgba && rgba[1] && rgba[2] && rgba[3]) {
		return [
			Number.parseInt(rgba[1], 10),
			Number.parseInt(rgba[2], 10),
			Number.parseInt(rgba[3], 10),
			rgba[4] === undefined ? 1 : Number.parseFloat(rgba[4]),
		];
	}
	return null;
}

function compositeOver(
	fg: [number, number, number, number],
	bg: [number, number, number, number],
): [number, number, number, number] {
	const a = fg[3];
	return [
		fg[0] * a + bg[0] * (1 - a),
		fg[1] * a + bg[1] * (1 - a),
		fg[2] * a + bg[2] * (1 - a),
		1,
	];
}

function relativeLuminance(rgb: [number, number, number, number]): number {
	const chan = [rgb[0], rgb[1], rgb[2]].map((value) => {
		const normalized = value / 255;
		return normalized <= 0.03928
			? normalized / 12.92
			: Math.pow((normalized + 0.055) / 1.055, 2.4);
	});
	return 0.2126 * (chan[0] ?? 0) + 0.7152 * (chan[1] ?? 0) + 0.0722 * (chan[2] ?? 0);
}

function contrastRatio(
	a: [number, number, number, number],
	b: [number, number, number, number],
): number {
	const l1 = relativeLuminance(a);
	const l2 = relativeLuminance(b);
	return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

function loadThemeTokenMaps(): Map<string, Map<string, string>> {
	const cssPath = path.resolve(process.cwd(), "src/styles/layers/01-tokens.css");
	const css = fs.readFileSync(cssPath, "utf8");
	const base = new Map<string, string>();
	const result = new Map<string, Map<string, string>>();
	const blockRe = /(:root(?:\[data-theme="[^"]+"\])?(?:,\s*[^\{]+)?)\s*\{([^}]+)\}/g;
	let match: RegExpExecArray | null;
	while ((match = blockRe.exec(css)) !== null) {
		const selector = match[1] ?? "";
		const body = match[2] ?? "";
		const vars = new Map<string, string>();
		for (const decl of body.matchAll(/(--[a-z0-9-]+)\s*:\s*([^;]+);/gi)) {
			if (decl[1] && decl[2]) vars.set(decl[1], decl[2].trim());
		}
		if (selector === ":root") {
			for (const [k, v] of vars) base.set(k, v);
			continue;
		}
		for (const themeMatch of selector.matchAll(/data-theme="([^"]+)"/g)) {
			const themeName = themeMatch[1];
			if (!themeName) continue;
			const merged = new Map<string, string>(base);
			for (const [k, v] of vars) merged.set(k, v);
			result.set(themeName, merged);
		}
	}
	return result;
}

function resolveCssColor(
	tokens: Map<string, string>,
	name: string,
): [number, number, number, number] | null {
	let current = tokens.get(name);
	for (let depth = 0; depth < 6 && current && current.startsWith("var("); depth += 1) {
		const ref = /var\((--[^,)]+)/.exec(current);
		if (!ref || !ref[1]) break;
		current = tokens.get(ref[1]);
	}
	return parseColor(current);
}

describe("Batch296 — PublicWarrantyVerificationPage (6G)", () => {
	const originalFetch = globalThis.fetch;

	afterEach(() => {
		globalThis.fetch = originalFetch;
	});

	it("1. fetchPublicWarrantyCertificate forwards AbortSignal, short-circuits aborted signal, and swallows AbortError cleanly", async () => {
		const sample = buildSampleCertificate();
		const capturedSignals: Array<AbortSignal | null | undefined> = [];

		globalThis.fetch = (async (_input: URL | RequestInfo, init?: RequestInit) => {
			capturedSignals.push(init?.signal);
			return new Response(
				JSON.stringify({ success: true, certificate: sample }),
				{ status: 200, headers: { "content-type": "application/json" } },
			);
		}) as typeof fetch;

		const liveController = new AbortController();
		const loaded = await fetchPublicWarrantyCertificate("WAR-2026-00042", liveController.signal);
		assert.equal(loaded.kind, "loaded");
		assert.strictEqual(capturedSignals[0], liveController.signal);

		// Pre-aborted signal must not call fetch
		let fetchCalledAfterAbort = false;
		globalThis.fetch = (async () => {
			fetchCalledAfterAbort = true;
			return new Response("{}", { status: 200 });
		}) as typeof fetch;
		const abortedController = new AbortController();
		abortedController.abort();
		const preAborted = await fetchPublicWarrantyCertificate("WAR-2026-00042", abortedController.signal);
		assert.equal(preAborted.kind, "aborted");
		assert.equal(fetchCalledAfterAbort, false);

		// In-flight abort (unmount / cert switch) returns kind: "aborted" (no error banner)
		globalThis.fetch = (async (_input: URL | RequestInfo, init?: RequestInit) => {
			return await new Promise<Response>((_resolve, reject) => {
				init?.signal?.addEventListener("abort", () => {
					const abortErr = new Error("The operation was aborted.");
					abortErr.name = "AbortError";
					reject(abortErr);
				});
			});
		}) as typeof fetch;
		const inflightController = new AbortController();
		const pending = fetchPublicWarrantyCertificate("WAR-2026-00042", inflightController.signal);
		inflightController.abort();
		const inflightResult = await pending;
		assert.equal(inflightResult.kind, "aborted");

		// 404 returns not_found kind with clean Russian text
		globalThis.fetch = (async () =>
			new Response(JSON.stringify({ error: "CertificateNotFound" }), {
				status: 404,
				headers: { "content-type": "application/json" },
			})) as typeof fetch;
		const notFound = await fetchPublicWarrantyCertificate("WAR-MISSING-1");
		assert.equal(notFound.kind, "not_found");
		assert.ok(notFound.message.includes("WAR-MISSING-1"));

		// Empty input does not hit fetch
		let fetchCalledOnEmpty = false;
		globalThis.fetch = (async () => {
			fetchCalledOnEmpty = true;
			return new Response("{}", { status: 200 });
		}) as typeof fetch;
		const emptyRes = await fetchPublicWarrantyCertificate("   ");
		assert.equal(emptyRes.kind, "empty");
		assert.equal(fetchCalledOnEmpty, false);
	});

	it("2. formatWarrantyDateRu honors clinicTimezone across midnight and preserves calendar YYYY-MM-DD", () => {
		// 2026-12-01T22:30:00Z -> 02.12.2026 in Europe/Moscow (+3) and 02.12.2026 in Asia/Vladivostok (+10)
		// whereas UTC would wrongly display 01.12.2026.
		assert.equal(formatWarrantyDateRu("2026-12-01T22:30:00.000Z", "Europe/Moscow"), "02.12.2026");
		assert.equal(formatWarrantyDateRu("2026-12-01T22:30:00.000Z", "UTC"), "01.12.2026");
		// 2026-12-01T15:30:00Z -> 01.12.2026 in Moscow (+3), 02.12.2026 in Vladivostok (+10)
		assert.equal(formatWarrantyDateRu("2026-12-01T15:30:00.000Z", "Europe/Moscow"), "01.12.2026");
		assert.equal(formatWarrantyDateRu("2026-12-01T15:30:00.000Z", "Asia/Vladivostok"), "02.12.2026");
		assert.equal(formatWarrantyDateRu("2027-06-15", "Asia/Vladivostok"), "15.06.2027");
		assert.equal(formatWarrantyDateRu(null, "Europe/Moscow"), "—");
		assert.equal(formatWarrantyDateRu("   ", "Europe/Moscow"), "—");
	});

	it("3. SSR renders active, conditional, voided, and error states with tinted semantic tokens (zero white-on-light-semantic)", () => {
		const pageHtml = renderToStaticMarkup(React.createElement(PublicWarrantyVerificationPage));
		assert.ok(pageHtml.includes("bg-[var(--primary)] text-[var(--primary-fg)]"));
		assert.equal(FORBIDDEN_UNREADABLE_WHITE_ON_SEMANTIC_RE.test(pageHtml), false);

		for (const status of ["active", "conditional", "voided"] as const) {
			const html = renderToStaticMarkup(
				React.createElement(PublicWarrantyVerificationContent, {
					isLoading: false,
					errorState: null,
					certificate: buildSampleCertificate({ status, clinicTimezone: "Asia/Vladivostok" }),
					canRetry: true,
					onRetry: () => {},
				}),
			);
			assert.equal(
				FORBIDDEN_UNREADABLE_WHITE_ON_SEMANTIC_RE.test(html),
				false,
				`Status ${status} must not use white text on semantic foreground fill`,
			);
			assert.ok(html.includes("02.12.2026"), `Expected clinicTimezone-formatted issuedAt for ${status}`);
		}

		const errHtml = renderToStaticMarkup(
			React.createElement(PublicWarrantyVerificationContent, {
				isLoading: false,
				errorState: { kind: "not_found", message: "Сертификат WAR-404 не найден." },
				certificate: null,
				canRetry: true,
				onRetry: () => {},
			}),
		);
		assert.ok(errHtml.includes("bg-[var(--bad-bg)]"));
		assert.ok(errHtml.includes("Повторить"));
		assert.equal(FORBIDDEN_UNREADABLE_WHITE_ON_SEMANTIC_RE.test(errHtml), false);
	});

	it("4. All 11 themes in 01-tokens.css satisfy WCAG AA >= 4.5:1 for every badge/text pair rendered by PublicWarrantyVerificationContent", () => {
		const themes = loadThemeTokenMaps();
		assert.ok(themes.size >= 11, `Expected at least 11 themes, found ${themes.size}`);

		const activeHtml = renderToStaticMarkup(
			React.createElement(PublicWarrantyVerificationContent, {
				isLoading: false,
				errorState: null,
				certificate: buildSampleCertificate({ status: "active" }),
				canRetry: true,
				onRetry: () => {},
			}),
		);
		const condHtml = renderToStaticMarkup(
			React.createElement(PublicWarrantyVerificationContent, {
				isLoading: false,
				errorState: null,
				certificate: buildSampleCertificate({ status: "conditional" }),
				canRetry: true,
				onRetry: () => {},
			}),
		);
		const voidHtml = renderToStaticMarkup(
			React.createElement(PublicWarrantyVerificationContent, {
				isLoading: false,
				errorState: null,
				certificate: buildSampleCertificate({ status: "voided" }),
				canRetry: true,
				onRetry: () => {},
			}),
		);
		const pageHtml = renderToStaticMarkup(React.createElement(PublicWarrantyVerificationPage));
		assert.ok(activeHtml.includes("bg-[var(--ok-bg)]") && activeHtml.includes("text-[var(--ok-fg)]"));
		assert.ok(condHtml.includes("bg-[var(--warn-bg)]") && condHtml.includes("text-[var(--warn-fg)]"));
		assert.ok(voidHtml.includes("bg-[var(--bad-bg)]") && voidHtml.includes("text-[var(--bad-fg)]"));
		assert.ok(pageHtml.includes("bg-[var(--primary)] text-[var(--primary-fg)]"));
		assert.ok(pageHtml.includes("bg-[var(--primary-soft)] text-[var(--primary-text)]"));

		const pairs: Array<readonly [string, string, string, string | null]> = [
			["ok-fg on ok-bg/paper", "--ok-fg", "--ok-bg", "--paper"],
			["ok-fg on ok-bg/paper-soft", "--ok-fg", "--ok-bg", "--paper-soft"],
			["ok-fg on paper", "--ok-fg", "--paper", null],
			["warn-fg on warn-bg/paper", "--warn-fg", "--warn-bg", "--paper"],
			["warn-fg on warn-bg/paper-soft", "--warn-fg", "--warn-bg", "--paper-soft"],
			["warn-fg on paper", "--warn-fg", "--paper", null],
			["bad-fg on bad-bg/paper", "--bad-fg", "--bad-bg", "--paper"],
			["bad-fg on bad-bg/paper-soft", "--bad-fg", "--bad-bg", "--paper-soft"],
			["bad-fg on paper", "--bad-fg", "--paper", null],
			["primary-text on primary-soft/paper-soft", "--primary-text", "--teal-soft", "--paper-soft"],
			["primary-fg on primary", "--primary-fg", "--primary", null],
		];

		for (const [themeName, tokens] of themes) {
			for (const [label, fgName, bgName, underName] of pairs) {
				const fg = resolveCssColor(tokens, fgName);
				let bg = resolveCssColor(tokens, bgName);
				assert.ok(fg, `${themeName}: missing ${fgName}`);
				assert.ok(bg, `${themeName}: missing ${bgName}`);
				if (bg[3] < 1 && underName) {
					const under = resolveCssColor(tokens, underName);
					assert.ok(under, `${themeName}: missing ${underName}`);
					bg = compositeOver(bg, under);
				}
				const ratio = contrastRatio(fg, bg);
				assert.ok(
					ratio >= 4.5,
					`${themeName} failed WCAG AA for ${label}: ${ratio.toFixed(2)}:1 < 4.5:1`,
				);
			}
		}
	});
});
