#!/usr/bin/env node
/**
 * scripts/tests/printLocaleAndKpiPresetsXray.test.mjs
 *
 * Real Live DENTE CRM (`AppShell` + Vite `127.0.0.1:5173` + PG18 API `127.0.0.1:4100`)
 * Chromium Playwright 4-State Visual Proof & DOM X-Ray for:
 * 1) Real `#settings/reporting` (`Настройки -> Финансы -> Отчётность`) with `ClinicKpiNormSettingsCard`
 *    driving the unified `65–85%` -> `70–90%` KPI corridor across 3 `DenteBarChart`s and `DenteHeatmapGrid`.
 * 2) Real `#consents?patientId=...` (`DocumentsStudioModal` over live `AppShell`) with
 *    one-tap `DentePatientLocaleQuickSwitcher` (`RU | EN | KK | UZ | DE | AR`) toggling the A4 sheet
 *    into RTL Arabic / LTR English while clinician chrome remains Russian LTR.
 */

import assert from "node:assert/strict";
import { execSync, spawn } from "node:child_process";
import crypto from "node:crypto";
import { existsSync, mkdirSync, readdirSync, rmSync, statSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import { runDomXrayProbeInPage } from "../../.agents/skills/visual-audit-pipeline/scripts/dom-xray-probe.mjs";
import { evaluateDomXrayReport, formatDomXrayBlockers } from "../lib/ui-xray-rules.mjs";
import {
	findBrowserExecutable,
	MIN_SCREENSHOT_BYTES,
	stabilizeDOM,
} from "../lib/visualProofEngine.mjs";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const repoRoot = path.resolve(__dirname, "../..");
const PROOF_DIR = path.join(repoRoot, "docs", "proofs", "print-locale-kpi-presets");

const API_BASE = process.env.API_BASE || "http://127.0.0.1:4100";
const APP_BASE = process.env.APP_BASE || "http://127.0.0.1:5173";

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

function makeUuidV7() {
	const bytes = crypto.randomBytes(16);
	const ts = BigInt(Date.now());
	bytes[0] = Number((ts >> 40n) & 0xffn);
	bytes[1] = Number((ts >> 32n) & 0xffn);
	bytes[2] = Number((ts >> 24n) & 0xffn);
	bytes[3] = Number((ts >> 16n) & 0xffn);
	bytes[4] = Number((ts >> 8n) & 0xffn);
	bytes[5] = Number(ts & 0xffn);
	bytes[6] = (bytes[6] & 0x0f) | 0x70;
	bytes[8] = (bytes[8] & 0x3f) | 0x80;
	const hex = bytes.toString("hex");
	return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

async function serversReachable() {
	let apiStatus = "err";
	let webStatus = "err";
	try {
		const apiR = await fetch(`${API_BASE}/api/health`);
		apiStatus = String(apiR.status);
	} catch (e) {
		apiStatus = e instanceof Error ? e.message : "err";
	}
	try {
		const webR = await fetch(APP_BASE);
		webStatus = String(webR.status);
	} catch (e) {
		webStatus = e instanceof Error ? e.message : "err";
	}
	return {
		ok: apiStatus === "200" && (webStatus === "200" || webStatus === "304"),
		apiStatus,
		webStatus,
	};
}

async function ensureDevServers() {
	const initial = await serversReachable();
	if (initial.ok) {
		return { children: [], owned: false };
	}
	let apiLogs = "";
	let webLogs = "";
	const appendTail = (prev, chunk) => (prev + String(chunk)).slice(-1200);
	const children = [];
	const needApi = initial.apiStatus !== "200";
	const needWeb = initial.webStatus !== "200" && initial.webStatus !== "304";
	if (needApi) {
		const apiChild = spawn(
			process.execPath,
			[
				"--max-old-space-size=1024",
				path.join(repoRoot, "node_modules/tsx/dist/cli.mjs"),
				"src/server.ts",
			],
			{
				cwd: path.join(repoRoot, "apps/api"),
				stdio: ["ignore", "pipe", "pipe"],
				detached: false,
			},
		);
		apiChild.stdout?.on("data", (d) => { apiLogs = appendTail(apiLogs, d); });
		apiChild.stderr?.on("data", (d) => { apiLogs = appendTail(apiLogs, d); });
		children.push(apiChild);
	}
	if (needWeb) {
		const webChild = spawn(
			process.execPath,
			[
				"--max-old-space-size=1536",
				path.join(repoRoot, "node_modules/vite/bin/vite.js"),
				"--host",
				"127.0.0.1",
				"--port",
				"5173",
			],
			{
				cwd: path.join(repoRoot, "apps/web"),
				stdio: ["ignore", "pipe", "pipe"],
				detached: false,
			},
		);
		webChild.stdout?.on("data", (d) => { webLogs = appendTail(webLogs, d); });
		webChild.stderr?.on("data", (d) => { webLogs = appendTail(webLogs, d); });
		children.push(webChild);
	}
	const deadline = Date.now() + 240_000;
	let lastProbe = initial;
	while (Date.now() < deadline) {
		lastProbe = await serversReachable();
		if (lastProbe.ok) {
			return { children, owned: children.length > 0 };
		}
		await wait(1000);
	}
	for (const ch of children) stopChildTree(ch);
	throw new Error(
		`Timed out waiting for API (4100=${lastProbe.apiStatus}) and Web (5173=${lastProbe.webStatus}) dev servers.\nAPI tail: ${apiLogs}\nWEB tail: ${webLogs}`,
	);
}

function stopChildTree(child) {
	if (!child) return;
	if (process.platform === "win32" && child.pid) {
		try {
			execSync(`taskkill /PID ${child.pid} /T /F`, { stdio: "ignore" });
		} catch {
			child.kill();
		}
		return;
	}
	child.kill();
}

async function provisionLiveSession() {
	const email = `xray-print-kpi-${Date.now()}@dente.local`;
	const password = "AuditPassword123!";
	const ownerPin = "123456";

	const initRes = await fetch(`${API_BASE}/api/auth/setup/init`, {
		method: "POST",
		headers: {
			"Content-Type": "application/json",
			"Idempotency-Key": makeUuidV7(),
		},
		body: JSON.stringify({
			clinicName: "DENTE Dental Clinic",
			email,
			password,
			ownerName: "Dr. Anna Sokolova",
			ownerPin,
		}),
	});
	if (!initRes.ok) {
		throw new Error(`setup/init failed (${initRes.status}): ${await initRes.text()}`);
	}
	const initJson = await initRes.json();
	const initData = initJson?.data ?? initJson;

	const unlockRes = await fetch(`${API_BASE}/api/auth/staff/unlock`, {
		method: "POST",
		headers: {
			"Content-Type": "application/json",
			"x-dente-clinic-token": initData.clinicToken,
			"Idempotency-Key": makeUuidV7(),
		},
		body: JSON.stringify({ userId: initData.ownerUserId, pinCode: ownerPin }),
	});
	if (!unlockRes.ok) {
		throw new Error(`staff/unlock failed (${unlockRes.status}): ${await unlockRes.text()}`);
	}
	const unlockJson = await unlockRes.json();
	const unlockData = unlockJson?.data ?? unlockJson;

	const headers = {
		"Content-Type": "application/json",
		Authorization: `Bearer ${unlockData.staffToken || initData.clinicToken}`,
		"x-dente-clinic-token": initData.clinicToken,
		"x-dente-staff-token": unlockData.staffToken,
		"Idempotency-Key": makeUuidV7(),
	};

	await fetch(`${API_BASE}/api/onboarding/v2/my-progress`, {
		method: "PATCH",
		headers: { ...headers, "Idempotency-Key": makeUuidV7() },
		body: JSON.stringify({ status: "completed" }),
	});

	await fetch(`${API_BASE}/api/settings`, {
		method: "PATCH",
		headers: { ...headers, "Idempotency-Key": makeUuidV7() },
		body: JSON.stringify({
			clinicName: "DENTE Dental Clinic",
			clinicAddress: "12 Sretenka St., Moscow",
			clinicPhone: "+7 (495) 123-45-67",
			medicalLicenseNumber: "MED-7701-2048",
			licenseNumber: "MED-7701-2048",
			clinicInn: "7701234567",
		}),
	});

	const patientRes = await fetch(`${API_BASE}/api/patients`, {
		method: "POST",
		headers: { ...headers, "Idempotency-Key": makeUuidV7() },
		body: JSON.stringify({
			fullName: "Tariq Al-Mansoor",
			phone: "+971 50 555 0199",
			birthDate: "1989-05-14",
		}),
	});
	if (!patientRes.ok) {
		throw new Error(`patients create failed (${patientRes.status}): ${await patientRes.text()}`);
	}
	const pJson = await patientRes.json();
	const patientId = (pJson?.data ?? pJson)?.id;
	assert.ok(patientId, "Created patient must have id");

	return {
		clinicToken: initData.clinicToken,
		staffToken: unlockData.staffToken,
		patientId,
	};
}

function assertCleanLiveFrame(metrics, stateName, { allowLargeModal = false, runtimeErrors = [] } = {}) {
	const report = evaluateDomXrayReport(metrics, {
		viewportWidth: metrics.viewport.width,
		isMobile: metrics.viewport.width <= 768,
		allowLargeModal,
	});
	assert.equal(
		report.blockers.length,
		0,
		`[${stateName}] DOM X-Ray blockers (runtimeErrors=${JSON.stringify(runtimeErrors)}):\n${formatDomXrayBlockers(report)}`,
	);
}

async function openAuthenticatedPage(browser, auth, { viewport, isMobile, theme, hash }) {
	const context = await browser.newContext({
		viewport,
		deviceScaleFactor: isMobile ? 2 : 1,
		isMobile,
		hasTouch: isMobile,
		colorScheme: theme,
	});
	const page = await context.newPage();
	const runtimeErrors = [];
	page.on("pageerror", (err) => runtimeErrors.push(`pageerror: ${err.message}`));
	page.on("console", (msg) => {
		const txt = msg.text();
		if (
			msg.type() === "error" &&
			!txt.includes("favicon") &&
			!txt.includes("signal is aborted without reason") &&
			!txt.includes("AbortError")
		) {
			runtimeErrors.push(`console.error: ${txt.slice(0, 180)}`);
		}
	});
	page.on("response", (res) => {
		if (res.status() >= 400 && !res.url().includes("favicon")) {
			runtimeErrors.push(`HTTP ${res.status()} ${res.url()}`);
		}
	});
	page.on("requestfailed", (req) => {
		const errText = req.failure()?.errorText || "unknown";
		if (!req.url().includes("favicon") && errText !== "net::ERR_ABORTED") {
			runtimeErrors.push(`requestfailed: ${errText} ${req.url()}`);
		}
	});

	await page.addInitScript(
		({ cToken, sToken, pId, thm }) => {
			localStorage.setItem("dente_clinic_token", cToken);
			localStorage.setItem("dente_staff_token", sToken);
			localStorage.setItem("dente_theme_mode", thm);
			localStorage.setItem("dente_workspace_perspective", "owner");
			localStorage.setItem("dente_user_role", "owner");
			localStorage.setItem(
				"dental-crm:onboarding:v1",
				JSON.stringify({ dismissed: true, step: "done" }),
			);
			localStorage.setItem(
				"dental-crm:web-ui-preferences:v1",
				JSON.stringify({
					version: 1,
					uiLanguage: "ru",
					selectedWorkspaceRole: "owner",
					selectedSpecialty: "therapist",
					selectedPatientId: pId,
					onboardingDismissed: true,
				}),
			);
		},
		{
			cToken: auth.clinicToken,
			sToken: auth.staffToken,
			pId: auth.patientId,
			thm: theme,
		},
	);

	await page.goto(`${APP_BASE}/${hash}`, {
		waitUntil: "domcontentloaded",
		timeout: 60_000,
	});

	return { context, page, runtimeErrors };
}

async function ensureSettingsReportingVisible(page, runtimeErrors, bootTimeoutMs = 150_000) {
	await page
		.waitForSelector('[data-testid="settings-view"], [data-testid="clinic-kpi-norm-settings-card"]', {
			timeout: bootTimeoutMs,
		})
		.catch(() => {});
	const cardLocator = page.locator('[data-testid="clinic-kpi-norm-settings-card"]');
	if (!(await cardLocator.isVisible().catch(() => false))) {
		const financeNav = page.locator('[data-testid="mobile-settings-row-finance"], [data-testid="settings-nav-finance"]').first();
		if (await financeNav.isVisible().catch(() => false)) {
			await financeNav.click();
		} else {
			const financeText = page.getByText(/Финансы/i).first();
			if (await financeText.isVisible().catch(() => false)) {
				await financeText.click();
			}
		}
		const repTab = page.getByRole("tab", { name: /Отчётность/i }).first();
		if (await repTab.isVisible().catch(() => false)) {
			await repTab.click();
		} else {
			const repBtn = page.getByText(/Отчётность/i).first();
			if (await repBtn.isVisible().catch(() => false)) await repBtn.click();
		}
	}
	try {
		await page.waitForSelector('[data-testid="clinic-kpi-norm-settings-card"]', {
			timeout: 90_000,
		});
	} catch (err) {
		const diag = await page.evaluate(() => ({
			hash: window.location.hash,
			url: window.location.href,
			text: (document.body.innerText || "").slice(0, 700),
		}));
		throw new Error(
			`Settings card missing: ${err instanceof Error ? err.message : String(err)} | diag=${JSON.stringify(diag)} | errors=${JSON.stringify(runtimeErrors)}`,
		);
	}
}

function prepareProofDir(target) {
	mkdirSync(target, { recursive: true });
	for (const entry of readdirSync(target)) {
		if (entry.endsWith(".png")) {
			rmSync(path.join(target, entry), { force: true });
		}
	}
}

function assertScreenshotBytes(output) {
	assert.ok(statSync(output).size >= MIN_SCREENSHOT_BYTES);
}

test(
	"Live AppShell + PG18 4-State Proof: Real Settings KPI Presets + Real DocumentsStudio Guest Locale Switcher",
	{ timeout: 1_200_000 },
	async () => {
		prepareProofDir(PROOF_DIR);

		const serverState = await ensureDevServers();
		let browser = null;

		try {
			const auth = await provisionLiveSession();
			const executablePath = findBrowserExecutable();
			browser = await chromium.launch({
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

			// Warm up Vite + AppShell once until boot splash disappears
			{
				const warm = await openAuthenticatedPage(browser, auth, {
					viewport: { width: 1440, height: 900 },
					isMobile: false,
					theme: "light",
					hash: "#settings/reporting",
				});
				try {
					await ensureSettingsReportingVisible(warm.page, warm.runtimeErrors, 240_000);
					await warm.page.waitForFunction(
						() => document.querySelectorAll(".recharts-wrapper svg").length >= 1,
						undefined,
						{ timeout: 120_000 },
					);
					await wait(500);
				} catch (err) {
					const warmDiag = await warm.page.evaluate(() => ({
						hash: window.location.hash,
						svgCount: document.querySelectorAll(".recharts-wrapper svg").length,
						text: (document.body.innerText || "").slice(0, 500),
					}));
					throw new Error(
						`Warm failed: ${err instanceof Error ? err.message : String(err)} | warmDiag=${JSON.stringify(warmDiag)} | errors=${JSON.stringify(warm.runtimeErrors)}`,
					);
				} finally {
					await warm.context.close();
				}
			}

			// ─── GROUP 1: Real CRM Settings -> Finance -> Reporting (ClinicKpiNormSettingsCard) ───
			{
				// 1.1 PC Light (default 65–85% corridor inside live AppShell)
				const { context, page, runtimeErrors } = await openAuthenticatedPage(
					browser,
					auth,
					{
						viewport: { width: 1440, height: 900 },
						isMobile: false,
						theme: "light",
						hash: "#settings/reporting",
					},
				);
				try {
					await ensureSettingsReportingVisible(page, runtimeErrors);
					await page.waitForFunction(
						() => document.querySelectorAll(".recharts-wrapper svg").length >= 1,
						undefined,
						{ timeout: 60_000 },
					);
					await stabilizeDOM(page);

					const kpiState = await page.evaluate(() => {
						const bars = [...document.querySelectorAll("[data-kpi-preset]")];
						const gridCells = [
							...document.querySelectorAll('[role="gridcell"]'),
						];
						const heatmapGrid = document.querySelector('[role="grid"]');
						const hmRect = heatmapGrid?.getBoundingClientRect();
						return {
							hasAppNav: Boolean(document.querySelector("nav, aside, .sidebar")),
							presets: bars.map((b) => ({
								preset: b.getAttribute("data-kpi-preset"),
								range: b.getAttribute("data-kpi-norm-range"),
								label: b.getAttribute("data-kpi-norm-label"),
							})),
							cellsWithPct: gridCells.filter((c) => /%/.test(c.textContent || "")).length,
							totalCells: gridCells.length,
							heatmapVisibleBottom: hmRect ? hmRect.bottom : 9999,
						};
					});
					assert.equal(kpiState.hasAppNav, true, "Must render inside real AppShell navigation");
					assert.equal(kpiState.presets.length, 1);
					for (const item of kpiState.presets) {
						assert.equal(item.range, "65-85");
						assert.equal(item.label, "Целевая норма: 65–85%");
					}
					assert.equal(kpiState.cellsWithPct, kpiState.totalCells, "All heatmap cells must display % values");
					assert.ok(kpiState.heatmapVisibleBottom <= 900, `Heatmap must be visible inside 900px viewport (got bottom=${kpiState.heatmapVisibleBottom})`);

					await page.waitForSelector(".boot-state", { state: "detached", timeout: 15_000 }).catch(() => {});
					const metrics = await page.evaluate(runDomXrayProbeInPage, {
						isMobile: false,
						theme: "light",
					});
					assertCleanLiveFrame(metrics, "kpi_settings_pc_light", { runtimeErrors });
					const shot = path.join(PROOF_DIR, "kpi_settings_pc_light.png");
					await page.screenshot({ path: shot, fullPage: true });
					assertScreenshotBytes(shot);
					assert.deepEqual(runtimeErrors, []);
				} finally {
					await context.close();
				}
			}

			{
				// 1.2 PC Dark (switch corridor live -> 70–90%)
				const { context, page, runtimeErrors } = await openAuthenticatedPage(
					browser,
					auth,
					{
						viewport: { width: 1440, height: 900 },
						isMobile: false,
						theme: "dark",
						hash: "#settings/reporting",
					},
				);
				try {
					await ensureSettingsReportingVisible(page, runtimeErrors);
					await page.waitForSelector('[data-testid="kpi-corridor-intensive"]', {
						timeout: 15_000,
					});
					await page.waitForFunction(
						() => document.querySelectorAll(".recharts-wrapper svg").length >= 1,
						undefined,
						{ timeout: 60_000 },
					);
					await page.click('[data-testid="kpi-corridor-intensive"]');
					await page.waitForFunction(
						() => {
							const bars = [...document.querySelectorAll("[data-kpi-preset]")];
							return (
								bars.length >= 1 &&
								bars.every((b) => b.getAttribute("data-kpi-norm-range") === "70-90")
							);
						},
						undefined,
						{ timeout: 15_000 },
					);
					await stabilizeDOM(page);

					const metrics = await page.evaluate(runDomXrayProbeInPage, {
						isMobile: false,
						theme: "dark",
					});
					assertCleanLiveFrame(metrics, "kpi_settings_pc_dark");
					const shot = path.join(PROOF_DIR, "kpi_settings_pc_dark.png");
					await page.screenshot({ path: shot, fullPage: true });
					assertScreenshotBytes(shot);
					assert.deepEqual(runtimeErrors, []);
				} finally {
					await context.close();
				}
			}

			for (const theme of ["light", "dark"]) {
				// 1.3 Mobile 390x844 Light & Dark for Settings Reporting KPI
				const { context, page, runtimeErrors } = await openAuthenticatedPage(
					browser,
					auth,
					{
						viewport: { width: 390, height: 844 },
						isMobile: true,
						theme,
						hash: "#settings/reporting",
					},
				);
				try {
					await ensureSettingsReportingVisible(page, runtimeErrors);
					await page.waitForFunction(
						() => document.querySelectorAll(".recharts-wrapper svg").length >= 1,
						undefined,
						{ timeout: 45_000 },
					);
					await stabilizeDOM(page);

					const metrics = await page.evaluate(runDomXrayProbeInPage, {
						isMobile: true,
						theme,
					});
					assertCleanLiveFrame(metrics, `kpi_settings_mobile_${theme}`);
					const shot = path.join(PROOF_DIR, `kpi_settings_mobile_${theme}.png`);
					await page.screenshot({ path: shot, fullPage: true });
					assertScreenshotBytes(shot);
					assert.deepEqual(runtimeErrors, []);
				} finally {
					await context.close();
				}
			}

			// ─── GROUP 2: Real CRM Documents Studio Modal (`#consents?patientId=...`) ───
			{
				// 2.1 PC Light (RU default) + Interactive AR RTL Switch
				const { context, page, runtimeErrors } = await openAuthenticatedPage(
					browser,
					auth,
					{
						viewport: { width: 1440, height: 900 },
						isMobile: false,
						theme: "light",
						hash: `#consents?patientId=${encodeURIComponent(auth.patientId)}`,
					},
				);
				try {
					await page.waitForFunction(
						() =>
							Boolean(document.querySelector('[data-testid="dente-a4-paper-sheet"]')) &&
							(document.body.innerText || "").includes("Tariq Al-Mansoor") &&
							(document.body.innerText || "").includes("DENTE Dental Clinic"),
						undefined,
						{ timeout: 90_000 },
					);
					await stabilizeDOM(page);

					const lightMetrics = await page.evaluate(runDomXrayProbeInPage, {
						isMobile: false,
						theme: "light",
					});
					assertCleanLiveFrame(lightMetrics, "print_studio_pc_light", {
						allowLargeModal: true,
						runtimeErrors,
					});
					const ruShot = path.join(PROOF_DIR, "print_studio_pc_light.png");
					await page.screenshot({ path: ruShot });
					assertScreenshotBytes(ruShot);

					// Select Arabic in real DocumentsStudioHeader DenteSelect
					await page.click('[data-testid="studio-header-patient-locale-select"]');
					await page.locator('[role="option"]', { hasText: "العربية" }).first().click();
					await page.waitForFunction(
						() => {
							const sheet = document.querySelector('[data-testid="dente-a4-paper-sheet"]');
							return (
								sheet?.getAttribute("dir") === "rtl" &&
								sheet?.getAttribute("data-patient-locale") === "ar-AE" &&
								(sheet?.textContent || "").includes("المريض")
							);
						},
						undefined,
						{ timeout: 45_000 },
					);
					await stabilizeDOM(page);

					const rtlState = await page.evaluate(() => {
						const sheet = document.querySelector('[data-testid="dente-a4-paper-sheet"]');
						const headerTitle = document.querySelector("#dente-docs-studio-title");
						return {
							rootDir: document.documentElement.getAttribute("dir") || "ltr",
							sheetDir: sheet?.getAttribute("dir"),
							headerText: headerTitle?.textContent || "",
							sheetText: sheet?.textContent || "",
						};
					});
					assert.equal(rtlState.rootDir, "ltr", "Clinician CRM root must stay LTR");
					assert.equal(rtlState.sheetDir, "rtl", "A4 sheet must enter RTL");
					assert.ok(rtlState.headerText.includes("Согласия и договоры"));
					assert.ok(rtlState.sheetText.includes("المريض"));
					assert.ok(rtlState.sheetText.includes("إقرار الموافقة"), "A4 body must be localized to Arabic");
					assert.ok(!rtlState.sheetText.includes("Информированное добровольное"), "A4 body must not leak Russian boilerplate in AR mode");
					assert.ok(rtlState.sheetText.includes("DENTE Dental Clinic"), "Real clinic name must render instead of underscores");
					assert.ok(rtlState.sheetText.includes("14.05.1989"), "Birth date must use DD.MM.YYYY regional format");
					assert.ok(!rtlState.sheetText.includes("1989-05-14"), "Raw ISO birth date must not leak into A4");
					assert.ok(!rtlState.sheetText.includes("0.00 RUB") && !rtlState.sheetText.includes("Сумма: 0"), "Zero estimate total must stay hidden on consent forms");

					const arMetrics = await page.evaluate(runDomXrayProbeInPage, {
						isMobile: false,
						theme: "light",
					});
					assertCleanLiveFrame(arMetrics, "print_studio_pc_ar_rtl_light", {
						allowLargeModal: true,
						runtimeErrors,
					});
					const arShot = path.join(PROOF_DIR, "print_studio_pc_ar_rtl_light.png");
					await page.screenshot({ path: arShot });
					assertScreenshotBytes(arShot);
					assert.deepEqual(runtimeErrors, []);
				} finally {
					await context.close();
				}
			}

			{
				// 2.2 PC Dark (AR RTL white A4 paper shield inside Dark CRM shell)
				const { context, page, runtimeErrors } = await openAuthenticatedPage(
					browser,
					auth,
					{
						viewport: { width: 1440, height: 900 },
						isMobile: false,
						theme: "dark",
						hash: `#consents?patientId=${encodeURIComponent(auth.patientId)}`,
					},
				);
				try {
					await page.waitForFunction(
						() =>
							Boolean(document.querySelector('[data-testid="dente-a4-paper-sheet"]')) &&
							(document.body.innerText || "").includes("Tariq Al-Mansoor") &&
							(document.body.innerText || "").includes("DENTE Dental Clinic"),
						undefined,
						{ timeout: 120_000 },
					);
					await page.click('[data-testid="studio-header-patient-locale-select"]');
					await page.locator('[role="option"]', { hasText: "العربية" }).first().click();
					await page.waitForFunction(
						() =>
							document
								.querySelector('[data-testid="dente-a4-paper-sheet"]')
								?.getAttribute("dir") === "rtl",
						undefined,
						{ timeout: 45_000 },
					);
					await stabilizeDOM(page);

					const darkMetrics = await page.evaluate(runDomXrayProbeInPage, {
						isMobile: false,
						theme: "dark",
					});
					assertCleanLiveFrame(darkMetrics, "print_studio_pc_dark", {
						allowLargeModal: true,
						runtimeErrors,
					});
					const darkShot = path.join(PROOF_DIR, "print_studio_pc_dark.png");
					await page.screenshot({ path: darkShot });
					assertScreenshotBytes(darkShot);
					assert.deepEqual(runtimeErrors, []);
				} finally {
					await context.close();
				}
			}

			for (const theme of ["light", "dark"]) {
				// 2.3 Mobile 390x844 Light & Dark (switch to EN inside Preview tab)
				const { context, page, runtimeErrors } = await openAuthenticatedPage(
					browser,
					auth,
					{
						viewport: { width: 390, height: 844 },
						isMobile: true,
						theme,
						hash: `#consents?patientId=${encodeURIComponent(auth.patientId)}`,
					},
				);
				try {
					await page.waitForFunction(
						() =>
							Boolean(document.querySelector('[role="dialog"]')) &&
							(document.body.innerText || "").includes("Tariq Al-Mansoor") &&
							(document.body.innerText || "").includes("DENTE Dental Clinic"),
						undefined,
						{ timeout: 120_000 },
					);
					// Activate A4 preview mobile tab inside DocumentsStudioModal
					const previewTab = page.locator('[role="tab"]', { hasText: "Бланк А4" }).first();
					await previewTab.waitFor({ state: "visible", timeout: 30_000 });
					await previewTab.click();
					await page
						.waitForFunction(
							() => {
								const tab = [...document.querySelectorAll('[role="tab"]')].find((el) =>
									(el.textContent || "").includes("Бланк А4"),
								);
								return tab?.getAttribute("aria-selected") === "true";
							},
							undefined,
							{ timeout: 10_000 },
						)
						.catch(async () => {
							await previewTab.click();
						});
					await page.waitForSelector(
						'[data-testid="studio-preview-patient-locale-select"]',
						{ timeout: 45_000 },
					);
					await page.click('[data-testid="studio-preview-patient-locale-select"]');
					await page.locator('[role="option"]', { hasText: "English" }).first().click();
					await page.waitForFunction(
						() => {
							const sheet = document.querySelector('[data-testid="dente-a4-paper-sheet"]');
							const previewTabEl = [...document.querySelectorAll('[role="tab"]')].find((el) =>
								(el.textContent || "").includes("Бланк А4"),
							);
							const txt = sheet?.textContent || "";
							return (
								sheet?.getAttribute("data-patient-locale") === "en-US" &&
								previewTabEl?.getAttribute("aria-selected") === "true" &&
								!sheet?.closest(".dente-docs-preview-area")?.classList.contains("dente-docs-mobile-hidden") &&
								txt.includes("Informed Consent") &&
								!txt.includes("Информированное добровольное")
							);
						},
						undefined,
						{ timeout: 45_000 },
					);
					await stabilizeDOM(page);

					const mobMetrics = await page.evaluate(runDomXrayProbeInPage, {
						isMobile: true,
						theme,
					});
					assertCleanLiveFrame(mobMetrics, `print_studio_mobile_${theme}`, {
						allowLargeModal: true,
						runtimeErrors,
					});
					const mobShot = path.join(
						PROOF_DIR,
						`print_studio_mobile_${theme}.png`,
					);
					await page.screenshot({ path: mobShot });
					assertScreenshotBytes(mobShot);
					assert.deepEqual(runtimeErrors, []);
				} finally {
					await context.close();
				}
			}
		} finally {
			if (browser) await browser.close();
			if (serverState.owned) {
				for (const ch of serverState.children) stopChildTree(ch);
			}
		}
	},
);
