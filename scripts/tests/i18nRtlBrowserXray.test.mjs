#!/usr/bin/env node
/**
 * scripts/tests/i18nRtlBrowserXray.test.mjs
 *
 * Live Vite + Playwright Chromium X-Ray & 6-State RTL/Multi-Locale Visual Proof.
 * Boots Vite programmatically with `apps/web/vite.config.ts` and real `styles/index.css`
 * (6-Layer CSS DAG + Tailwind v4), mounts `ClinicLocaleLiveStandShell` with
 * real `WheelerToothArch` and `@/components/ui`, runs `dom-xray-probe.mjs` on all 6 states,
 * verifies RTL `dir="rtl"` vs anatomical `dir="ltr"` tooth ordering, interactive switching,
 * and saves >=20KB PNG proofs to `docs/proofs/i2-i18n-rtl/`.
 */

import assert from "node:assert/strict";
import { existsSync, mkdirSync, statSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import { createServer as createViteServer } from "vite";
import webViteConfig from "../../apps/web/vite.config.ts";
import { runDomXrayProbeInPage } from "../../.agents/skills/visual-audit-pipeline/scripts/dom-xray-probe.mjs";
import { evaluateDomXrayReport, formatDomXrayBlockers } from "../lib/ui-xray-rules.mjs";
import { findBrowserExecutable, MIN_SCREENSHOT_BYTES, stabilizeDOM } from "../lib/visualProofEngine.mjs";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const repoRoot = path.resolve(__dirname, "../..");
const webRoot = path.join(repoRoot, "apps", "web");
const proofsDir = path.join(repoRoot, "docs", "proofs", "i2-i18n-rtl");

const STAND_ROUTE = "/__i18n-live-stand";

const STAND_HTML_TEMPLATE = `<!doctype html>
<html lang="ru" class="light">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no, viewport-fit=cover, interactive-widget=resizes-content" />
    <title>DENTE CRM — I18n & RTL Live Stand</title>
  </head>
  <body>
    <div id="root"></div>
    <script type="module">
      import "/src/styles/index.css";
      import React from "react";
      import { createRoot } from "react-dom/client";
      import { createI18nStore } from "/src/i18n/i18nStore.ts";
      import { ClinicLocaleLiveStandShell } from "/src/i18n/ClinicLocaleLiveStandShell.tsx";

      const params = new URLSearchParams(window.location.search);
      const staffLocale = params.get("staffLocale") || "ru-RU";
      const patientLocale = params.get("patientLocale") || staffLocale;
      const notation = params.get("notation") || "fdi";
      const currency = params.get("currency") || "RUB";
      const themeMode = params.get("theme") === "dark" ? "dark" : "light";

      const store = createI18nStore({
        staffUiLocale: staffLocale,
        patientPreferredLocale: patientLocale,
        toothNotation: notation,
        currencyCode: currency,
        patientCurrencyCode: currency,
      });

      await Promise.all([
        store.preloadLocale(staffLocale),
        store.preloadLocale(patientLocale),
        store.preloadLocale("ru-RU"),
      ]);

      window.__DENTE_I18N_STORE__ = store;
      const rootEl = document.getElementById("root");
      createRoot(rootEl).render(
        React.createElement(ClinicLocaleLiveStandShell, {
          store,
          themeMode,
        })
      );
      window.__DENTE_I18N_READY__ = true;
    </script>
  </body>
</html>`;

const CAPTURE_STATES = [
	{
		file: "01_i18n_en_universal_pc_light_1440x900.png",
		viewport: { width: 1440, height: 900 },
		isMobile: false,
		theme: "light",
		staffLocale: "en-US",
		patientLocale: "en-US",
		notation: "universal",
		currency: "USD",
		expectedDir: "ltr",
		expectedTooth16: "#3",
	},
	{
		file: "02_i18n_ru_fdi_pc_dark_1440x900.png",
		viewport: { width: 1440, height: 900 },
		isMobile: false,
		theme: "dark",
		staffLocale: "ru-RU",
		patientLocale: "ar-AE",
		notation: "fdi",
		currency: "RUB",
		expectedDir: "ltr",
		expectedTooth16: "16",
	},
	{
		file: "03_i18n_ar_rtl_pc_light_1440x900.png",
		viewport: { width: 1440, height: 900 },
		isMobile: false,
		theme: "light",
		staffLocale: "ar-AE",
		patientLocale: "ar-AE",
		notation: "fdi",
		currency: "AED",
		expectedDir: "rtl",
		expectedTooth16: "16",
	},
	{
		file: "04_i18n_ar_rtl_pc_dark_1440x900.png",
		viewport: { width: 1440, height: 900 },
		isMobile: false,
		theme: "dark",
		staffLocale: "ar-AE",
		patientLocale: "en-US",
		notation: "palmer",
		currency: "KWD",
		expectedDir: "rtl",
		expectedTooth16: "UR6",
	},
	{
		file: "05_i18n_kk_cis_mobile_light_390x844.png",
		viewport: { width: 390, height: 844 },
		isMobile: true,
		theme: "light",
		staffLocale: "kk-KZ",
		patientLocale: "uz-Latn-UZ",
		notation: "fdi",
		currency: "KZT",
		expectedDir: "ltr",
		expectedTooth16: "16",
	},
	{
		file: "06_i18n_ar_rtl_mobile_dark_390x844.png",
		viewport: { width: 390, height: 844 },
		isMobile: true,
		theme: "dark",
		staffLocale: "ar-AE",
		patientLocale: "ar-AE",
		notation: "universal",
		currency: "AED",
		expectedDir: "rtl",
		expectedTooth16: "#3",
	},
];

function createI18nStandPlugin() {
	return {
		name: "dente-i18n-live-stand",
		configureServer(server) {
			server.middlewares.use(async (req, res, next) => {
				if (!req.url || !req.url.startsWith(STAND_ROUTE)) {
					next();
					return;
				}
				try {
					const html = await server.transformIndexHtml(req.url, STAND_HTML_TEMPLATE);
					res.statusCode = 200;
					res.setHeader("Content-Type", "text/html; charset=utf-8");
					res.end(html);
				} catch (err) {
					next(err);
				}
			});
		},
	};
}

test("Live Vite i18n + RTL + Tooth Notation + 6-state Chromium X-Ray & Proof Capture", { timeout: 120_000 }, async () => {
	mkdirSync(proofsDir, { recursive: true });

	const vite = await createViteServer({
		...webViteConfig,
		configFile: false,
		root: webRoot,
		plugins: [
			...(Array.isArray(webViteConfig.plugins)
				? webViteConfig.plugins.filter((p) => {
						const name = p && typeof p === "object" && "name" in p ? String(p.name) : "";
						return !name.includes("pwa");
					})
				: []),
			createI18nStandPlugin(),
		],
		optimizeDeps: {
			include: ["react", "react-dom", "react/jsx-runtime", "react/jsx-dev-runtime", "lucide-react", "zod"],
			entries: [path.join(webRoot, "src/i18n/ClinicLocaleLiveStandShell.tsx")],
		},
		server: {
			...(webViteConfig.server ?? {}),
			host: "127.0.0.1",
			port: 0,
			strictPort: false,
			hmr: false,
			watch: null,
		},
		logLevel: "error",
	});

	await vite.listen();
	const address = vite.httpServer?.address();
	if (!address || typeof address === "string") {
		await vite.close();
		throw new Error("Vite server failed to bind to an ephemeral TCP port");
	}
	const baseUrl = `http://127.0.0.1:${address.port}`;

	const executablePath = findBrowserExecutable();
	const browser = await chromium.launch({
		headless: true,
		...(executablePath ? { executablePath } : {}),
		args: [
			"--no-sandbox",
			"--disable-setuid-sandbox",
			"--disable-gpu",
			"--enable-unsafe-swiftshader",
			"--disable-dev-shm-usage",
		],
	});

	try {
		for (const state of CAPTURE_STATES) {
			const context = await browser.newContext({
				viewport: state.viewport,
				deviceScaleFactor: state.isMobile ? 2 : 1,
				isMobile: state.isMobile,
				hasTouch: state.isMobile,
				colorScheme: state.theme,
			});

			try {
				const page = await context.newPage();
				const consoleErrors = [];
				page.on("pageerror", (err) => consoleErrors.push(err.message));

				const query = new URLSearchParams({
					staffLocale: state.staffLocale,
					patientLocale: state.patientLocale,
					notation: state.notation,
					currency: state.currency,
					theme: state.theme,
				});
				await page.goto(`${baseUrl}${STAND_ROUTE}?${query.toString()}`, {
					waitUntil: "domcontentloaded",
					timeout: 60_000,
				});

				await page.waitForFunction(
					() =>
						window.__DENTE_I18N_READY__ === true &&
						Boolean(document.querySelector('[data-testid="i18n-live-stand-shell"]')),
					{ timeout: 45_000 },
				);

				await stabilizeDOM(page);

				assert.deepEqual(
					consoleErrors,
					[],
					`Unexpected page errors in ${state.file}: ${consoleErrors.join("; ")}`,
				);

				const layoutCheck = await page.evaluate(() => {
					const html = document.documentElement;
					const chip16 = document.querySelector('[data-testid="i18n-tooth-chip-16"]');
					const ltrGuard = document.querySelector('[data-testid="i18n-tooth-strip-ltr"]');
					const wheelerLtr = document.querySelector('[data-testid="i18n-wheeler-ltr-box"]');
					const toothChips = ["18", "11", "21", "26"].map((fdi) => {
						const el = document.querySelector(`[data-testid="i18n-tooth-chip-${fdi}"]`);
						return el ? el.getBoundingClientRect().x : null;
					});
					const archTooth16 = document.querySelector('[data-testid="i18n-arch-tooth-16"]');
					const archQuadrantX = ["18", "11", "21", "28"].map((fdi) => {
						const el = document.querySelector(`[data-testid="i18n-arch-tooth-${fdi}"]`);
						if (!el) return null;
						const rect = el.getBoundingClientRect();
						return { x: rect.x, right: rect.right, width: rect.width };
					});
					const cta = document.querySelector('[data-testid="i18n-apply-settings-cta"]');
					const ctaStyle = cta ? getComputedStyle(cta) : null;
					const bidiRanges = Array.from(document.querySelectorAll(".dente-bidi-ltr")).map((el) => {
						const cs = getComputedStyle(el);
						const rects = [];
						const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
						let node;
						while ((node = walker.nextNode())) {
							const txt = node.textContent ?? "";
							for (let i = 0; i < txt.length; i++) {
								const range = document.createRange();
								range.setStart(node, i);
								range.setEnd(node, i + 1);
								rects.push({ ch: txt[i], x: range.getBoundingClientRect().left });
							}
						}
						const visualOrder = [...rects]
							.sort((a, b) => a.x - b.x)
							.map((r) => r.ch)
							.join("");
						return {
							text: el.textContent?.trim() ?? "",
							visualOrder: visualOrder.trim(),
							direction: cs.direction,
							unicodeBidi: cs.unicodeBidi,
						};
					});
					const bodyText = document.body.textContent ?? "";
					return {
						dir: html.getAttribute("dir"),
						lang: html.getAttribute("lang"),
						theme: html.getAttribute("data-theme"),
						scrollWidth: html.scrollWidth,
						innerWidth: window.innerWidth,
						chip16Text: chip16?.textContent?.trim() ?? "",
						arch16Text: archTooth16?.textContent?.trim() ?? "",
						ltrGuardDir: ltrGuard ? getComputedStyle(ltrGuard).direction : null,
						wheelerLtrDir: wheelerLtr ? getComputedStyle(wheelerLtr).direction : null,
						toothChipsX: toothChips,
						archQuadrantX,
						ctaBg: ctaStyle?.backgroundColor ?? "",
						ctaColor: ctaStyle?.color ?? "",
						bidiRanges,
						hasLegacyQaBadge:
							bodyText.includes("Порядок челюсти защищён") ||
							bodyText.includes("Jaw order protected"),
					};
				});

				assert.equal(layoutCheck.dir, state.expectedDir, `${state.file}: unexpected <html dir>`);
				assert.equal(layoutCheck.lang, state.staffLocale, `${state.file}: unexpected <html lang>`);
				assert.equal(layoutCheck.theme, state.theme, `${state.file}: unexpected data-theme`);
				assert.ok(
					layoutCheck.scrollWidth <= layoutCheck.innerWidth,
					`${state.file}: horizontal overflow ${layoutCheck.scrollWidth} > ${layoutCheck.innerWidth}`,
				);
				assert.ok(
					layoutCheck.ctaBg === "rgb(15, 118, 110)" || layoutCheck.ctaBg === "rgb(13, 148, 136)",
					`${state.file}: Primary CTA bg must be Noble Teal (#0f766e/#0d9488), got ${layoutCheck.ctaBg}`,
				);
				assert.equal(
					layoutCheck.ctaColor,
					"rgb(255, 255, 255)",
					`${state.file}: Primary CTA text must be white (#ffffff), got ${layoutCheck.ctaColor}`,
				);
				assert.equal(
					layoutCheck.hasLegacyQaBadge,
					false,
					`${state.file}: unexpected QA badge text in clinical UI`,
				);
				assert.ok(
					layoutCheck.bidiRanges.length >= 3 &&
						layoutCheck.bidiRanges.every(
							(b) =>
								b.direction === "ltr" &&
								b.unicodeBidi === "bidi-override" &&
								b.visualOrder === b.text,
						),
					`${state.file}: BiDi LTR protection or visual order broken on arch ranges: ${JSON.stringify(layoutCheck.bidiRanges)}`,
				);
				assert.equal(
					layoutCheck.chip16Text,
					state.expectedTooth16,
					`${state.file}: expected tooth 16 formatted as ${state.expectedTooth16}, got ${layoutCheck.chip16Text}`,
				);
				assert.equal(
					layoutCheck.arch16Text,
					state.expectedTooth16,
					`${state.file}: expected dental arch tooth 16 formatted as ${state.expectedTooth16}, got ${layoutCheck.arch16Text}`,
				);
				assert.equal(layoutCheck.ltrGuardDir, "ltr", `${state.file}: tooth strip must stay dir='ltr'`);
				assert.equal(layoutCheck.wheelerLtrDir, "ltr", `${state.file}: dental chart must stay dir='ltr'`);

				// Verify anatomical order left-to-right (18 < 11 < 21 < 26) is NEVER mirrored in RTL
				const [x18, x11, x21, x26] = layoutCheck.toothChipsX;
				assert.ok(
					x18 !== null && x11 !== null && x21 !== null && x26 !== null && x18 < x11 && x11 < x21 && x21 < x26,
					`${state.file}: anatomical tooth order mirrored or broken: ${JSON.stringify(layoutCheck.toothChipsX)}`,
				);
				const [arch18, arch11, arch21, arch28] = layoutCheck.archQuadrantX;
				assert.ok(
					arch18 && arch11 && arch21 && arch28 &&
						arch18.x < arch11.x &&
						arch21.x < arch28.x &&
						arch18.x >= 0 &&
						arch28.right <= layoutCheck.innerWidth,
					`${state.file}: dental arch teeth clipped or mirrored in RTL: ${JSON.stringify(layoutCheck.archQuadrantX)}`,
				);

				const xrayMetrics = await page.evaluate(runDomXrayProbeInPage, {
					isMobile: state.isMobile,
					theme: state.theme,
				});
				const xrayReport = evaluateDomXrayReport(xrayMetrics, {
					state: `${state.isMobile ? "mobile" : "pc"}_${state.theme}`,
				});
				assert.equal(
					xrayReport.passed,
					true,
					`${state.file} failed DOM X-Ray:\n${formatDomXrayBlockers(xrayReport)}`,
				);

				// Interactive live switch smoke on the first PC frame: click Universal -> Palmer -> FDI
				if (state.file === "01_i18n_en_universal_pc_light_1440x900.png") {
					await page.click('[data-testid="i18n-notation-palmer"]');
					await page.waitForFunction(
						() => document.querySelector('[data-testid="i18n-tooth-chip-16"]')?.textContent?.trim() === "UR6",
					);
					await page.click('[data-testid="i18n-notation-universal"]');
					await page.waitForFunction(
						() => document.querySelector('[data-testid="i18n-tooth-chip-16"]')?.textContent?.trim() === "#3",
					);
				}

				const outPath = path.join(proofsDir, state.file);
				await page.screenshot({ path: outPath, fullPage: true });
				const sizeBytes = statSync(outPath).size;
				assert.ok(
					sizeBytes >= MIN_SCREENSHOT_BYTES,
					`${state.file} too small (${sizeBytes} bytes < ${MIN_SCREENSHOT_BYTES} bytes)`,
				);
			} finally {
				await context.close();
			}
		}
	} finally {
		await browser.close();
		await vite.close();
	}
});
