#!/usr/bin/env node
/**
 * scripts/check-ui-xray.mjs
 *
 * Честный ЖИВОЙ браузерный аудит фронтенда (Chromium + API PG18 + Vite).
 * Проходит реальные экраны приложения в 4 состояниях (1440x900 Light/Dark, 390x844 Light/Dark),
 * снимает живой DOM X-Ray (`dom-xray-probe.mjs`) и оценивает каждый кадр (`evaluateDomXrayReport`).
 *
 * НИКАКОГО ЗАДУВАНИЯ САХАРА:
 * если хотя бы на одном экране обрезана кнопка, FAB наехал на контрол, висит забор Primary CTA,
 * торчит неон #2dd4bf, #1e293b, низкий контраст или экран загрузки — скрипт ПАДАЕТ с Exit Code 1
 * и выводит полный манифест по каждому проваленному экрану.
 *
 * Использование:
 *   node scripts/check-ui-xray.mjs                       # ВСЕ рабочие экраны, студии, модалки и порталы из screen-targets.mjs
 *   node scripts/check-ui-xray.mjs --all                 # Вообще ВСЕ цели включая Day-0 empty states
 *   node scripts/check-ui-xray.mjs --all-views           # Все group=views цели (001..021)
 *   node scripts/check-ui-xray.mjs --quick               # Быстрый smoke первых 10 экранов (включая 004 VisitView)
 *   node scripts/check-ui-xray.mjs --ids 001,004,008     # Точечные экраны из screen-targets.mjs
 */

import { spawn } from "node:child_process";
import crypto from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { chromium } from "playwright";
import { runDomXrayProbeInPage } from "../.agents/skills/visual-audit-pipeline/scripts/dom-xray-probe.mjs";
import { SCREEN_TARGETS, THEMES, VIEWPORTS } from "../.agents/skills/visual-audit-pipeline/scripts/screen-targets.mjs";
import { evaluateDomXrayReport, formatDomXrayBlockers, parseXrayArgs, resolveXrayTargets } from "./lib/ui-xray-rules.mjs";
import { printFailureManifesto } from "./manifests/failure-manifestos.mjs";

const API_BASE = process.env.API_BASE || "http://127.0.0.1:4100";
const APP_BASE = process.env.APP_BASE || "http://127.0.0.1:5173";

const BROWSER_CANDIDATES = [
	process.env.BROWSER_BIN,
	"C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
	"C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe",
	"C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe",
	"C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
].filter(Boolean);

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

function withTimeout(promise, ms, label) {
	let timer;
	const timeoutPromise = new Promise((_, reject) => {
		timer = setTimeout(() => reject(new Error(`Frame timeout (${ms}ms): ${label}`)), ms);
	});
	return Promise.race([promise, timeoutPromise]).finally(() => clearTimeout(timer));
}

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
	try {
		const [apiR, webR] = await Promise.all([fetch(`${API_BASE}/api/health`), fetch(APP_BASE)]);
		return apiR.ok && (webR.ok || webR.status === 304);
	} catch {
		return false;
	}
}

async function startTempServersIfRequested(shouldBoot) {
	if (await serversReachable()) return null;
	if (!shouldBoot) {
		throw new Error(`Серверы ${API_BASE} или ${APP_BASE} не запущены! Передай --boot или подними dev-окружение.`);
	}
	const child = spawn(process.platform === "win32" ? "npm.cmd" : "npm", ["run", "dev"], {
		stdio: "ignore",
		shell: process.platform === "win32",
		detached: false,
	});
	const deadline = Date.now() + 45_000;
	while (Date.now() < deadline) {
		if (await serversReachable()) return child;
		await wait(1000);
	}
	child.kill();
	throw new Error("Не удалось дождаться старта API/Web серверов за 45с.");
}

function parseSummaryJsonArg(argv) {
	for (let i = 0; i < argv.length; i++) {
		if (argv[i] === "--summary-json" && argv[i + 1]) return argv[i + 1];
		if (argv[i]?.startsWith("--summary-json=")) return argv[i].slice("--summary-json=".length);
	}
	return process.env.XRAY_SUMMARY_JSON || null;
}

async function provisionLiveSession(withSeed = true) {
	const email = `xray-${withSeed ? "seeded" : "empty"}-${Date.now()}-${Math.random().toString(16).slice(2, 6)}@dente.local`;
	const password = "AuditPassword123!";
	const ownerPin = "123456";

	const initRes = await fetch(`${API_BASE}/api/auth/setup/init`, {
		method: "POST",
		headers: { "Content-Type": "application/json", "Idempotency-Key": makeUuidV7() },
		body: JSON.stringify({
			clinicName: withSeed ? "Клиника ДЕНТЕ X-Ray" : "Новая Стоматология (Day-0)",
			email,
			password,
			ownerName: "Орлов Алексей Викторович",
			ownerPin,
		}),
	});
	if (!initRes.ok) throw new Error(`setup/init failed (${initRes.status}): ${await initRes.text()}`);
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
	if (!unlockRes.ok) throw new Error(`staff/unlock failed (${unlockRes.status}): ${await unlockRes.text()}`);
	const unlockJson = await unlockRes.json();
	const unlockData = unlockJson?.data ?? unlockJson;

	const headers = {
		"Content-Type": "application/json",
		Authorization: `Bearer ${unlockData.staffToken || initData.clinicToken}`,
		"x-dente-clinic-token": initData.clinicToken,
		"x-dente-staff-token": unlockData.staffToken,
		"Idempotency-Key": makeUuidV7(),
	};

	let patientId = null;
	if (withSeed) {
		const progressRes = await fetch(`${API_BASE}/api/onboarding/v2/my-progress`, {
			method: "PATCH",
			headers: { ...headers, "Idempotency-Key": makeUuidV7() },
			body: JSON.stringify({ status: "completed" }),
		});
		if (!progressRes.ok) {
			console.warn(`[check-ui-xray] onboarding/v2/my-progress failed (${progressRes.status})`);
		}

		const pRes = await fetch(`${API_BASE}/api/patients`, {
			method: "POST",
			headers,
			body: JSON.stringify({
				fullName: "Воронова Елена Павловна",
				phone: "+7 (916) 442-18-90",
				birthDate: "1989-05-14",
				clinicalSafetyProfile: { allergies: "Лидокаин, пенициллины" },
			}),
		});
		if (pRes.ok) {
			const pJson = await pRes.json();
			patientId = (pJson?.data ?? pJson)?.id ?? null;
		}

		if (patientId) {
			const start = new Date();
			start.setMinutes(0, 0, 0);
			const end = new Date(start.getTime() + 3600_000);
			await fetch(`${API_BASE}/api/appointments`, {
				method: "POST",
				headers: { ...headers, "Idempotency-Key": makeUuidV7() },
				body: JSON.stringify({
					patientId,
					doctorUserId: initData.ownerUserId,
					startsAt: start.toISOString(),
					endsAt: end.toISOString(),
					reason: "Лечение кариеса",
					status: "confirmed",
				}),
			});
		}
	}

	return {
		clinicToken: initData.clinicToken,
		staffToken: unlockData.staffToken,
		organizationId: initData.organizationId,
		patientId,
	};
}

async function main() {
	const argv = process.argv.slice(2);
	const opts = parseXrayArgs(argv);
	const summaryJsonPath = parseSummaryJsonArg(argv);
	const resumeSummary = argv.includes("--resume");
	const targets = resolveXrayTargets(SCREEN_TARGETS, argv);

	if (targets.length === 0) {
		console.error("❌ Нет выбранных экранов для живого X-Ray аудита.");
		process.exit(1);
	}

	let tempDevChild = null;
	try {
		tempDevChild = await startTempServersIfRequested(opts.boot);
	} catch (err) {
		console.error(`❌ ${err.message}`);
		process.exit(1);
	}

	const hasSeededTargets = targets.some((t) => t.group !== "empty");
	const hasEmptyTargets = targets.some((t) => t.group === "empty");
	const seededAuth = hasSeededTargets ? await provisionLiveSession(true) : null;
	const emptyAuth = hasEmptyTargets ? await provisionLiveSession(false) : null;

	const execPath = BROWSER_CANDIDATES.find((p) => existsSync(p));
	const launchArgs = ["--no-sandbox", "--disable-setuid-sandbox", "--disable-gpu", "--enable-unsafe-swiftshader", "--disable-dev-shm-usage"];
	let browser;
	try {
		browser = await chromium.launch({
			headless: true,
			...(execPath ? { executablePath: execPath } : {}),
			args: launchArgs,
		});
	} catch {
		browser = await chromium.launch({
			headless: true,
			args: launchArgs,
		});
	}

	const contextPool = new Map();
	const getOrCreateContext = async (authKey, vpKey, vp, theme) => {
		const poolKey = `${authKey}_${vpKey}_${theme}`;
		let ctx = contextPool.get(poolKey);
		if (!ctx) {
			ctx = await browser.newContext({
				viewport: { width: vp.width, height: vp.height },
				deviceScaleFactor: vp.deviceScaleFactor,
				isMobile: vp.mobile,
				hasTouch: vp.mobile,
				colorScheme: theme,
			});
			contextPool.set(poolKey, ctx);
		}
		return ctx;
	};

	const failures = [];
	const results = [];
	const resultsByKey = new Map();
	let checkedFrames = 0;

	const resolvedSummary = summaryJsonPath
		? (path.isAbsolute(summaryJsonPath) ? summaryJsonPath : path.resolve(process.cwd(), summaryJsonPath))
		: null;

	if (resumeSummary && resolvedSummary && existsSync(resolvedSummary)) {
		try {
			const prev = JSON.parse(readFileSync(resolvedSummary, "utf8"));
			const allTargetById = new Map(SCREEN_TARGETS.map((t) => [t.id, t]));
			for (const r of prev?.results || []) {
				const frameKey = `${r.targetId}::${r.vpKey}::${r.theme}`;
				const tObj = allTargetById.get(r.targetId);
				if (!tObj) continue;
				resultsByKey.set(frameKey, r);
				results.push(r);
				checkedFrames++;
				if (!r.passed) {
					failures.push({
						target: tObj,
						vpKey: r.vpKey,
						theme: r.theme,
						report: { passed: false, blockers: r.blockers || [], warnings: r.warnings || [] },
					});
				}
			}
			if (results.length > 0) {
				console.log(`⏭️ Resumed ${results.length} X-Ray frames from ${resolvedSummary}`);
			}
		} catch {
			// Ignore malformed previous summary
		}
	}

	const writeSummarySnapshot = () => {
		if (!resolvedSummary) return;
		mkdirSync(path.dirname(resolvedSummary), { recursive: true });
		const sortedResults = [...results].sort((a, b) =>
			`${a.targetId}::${a.vpKey}::${a.theme}`.localeCompare(`${b.targetId}::${b.vpKey}::${b.theme}`),
		);
		const uniqueTargetsChecked = new Set(sortedResults.map((r) => r.targetId)).size;
		const uniqueFailedTargets = new Set(failures.map((f) => f.target.id)).size;
		writeFileSync(
			resolvedSummary,
			JSON.stringify({
				generatedAt: new Date().toISOString(),
				targetsRequested: SCREEN_TARGETS.length,
				targetsChecked: uniqueTargetsChecked,
				targetsPassed: uniqueTargetsChecked - uniqueFailedTargets,
				targetsFailed: uniqueFailedTargets,
				checkedFrames,
				passedFrames: checkedFrames - failures.length,
				failedFrames: failures.length,
				results: sortedResults,
			}, null, 2),
			"utf8",
		);
	};

	try {
		if (seededAuth) {
			const warmCtx = await getOrCreateContext("seeded", "desktop", VIEWPORTS.desktop, "light");
			const warmPage = await warmCtx.newPage();
			try {
				await warmPage.addInitScript(({ cToken, sToken, pId }) => {
					localStorage.setItem("dente_clinic_token", cToken);
					localStorage.setItem("dente_staff_token", sToken);
					localStorage.setItem("dente_theme_mode", "light");
					localStorage.setItem("dente_workspace_perspective", "owner");
					localStorage.setItem("dente_user_role", "owner");
					localStorage.setItem("dental-crm:onboarding:v1", JSON.stringify({ dismissed: true, step: "done" }));
					localStorage.setItem("dental-crm:web-ui-preferences:v1", JSON.stringify({
						version: 1,
						uiLanguage: "ru",
						selectedWorkspaceRole: "owner",
						selectedSpecialty: "therapist",
						selectedPatientId: pId,
						onboardingDismissed: true,
					}));
				}, { cToken: seededAuth.clinicToken, sToken: seededAuth.staffToken, pId: seededAuth.patientId });
				await warmPage.goto(`${APP_BASE}/#shift`, { waitUntil: "domcontentloaded", timeout: 45000 }).catch(() => {});
				await warmPage.waitForSelector("section.workspace, main", { timeout: 25000 }).catch(() => {});
				await wait(400);
			} finally {
				await warmPage.close().catch(() => {});
			}
		}

		for (const target of targets) {
			const auth = target.group === "empty" ? emptyAuth : seededAuth;
			const authKey = target.group === "empty" ? "empty" : target.group === "portals" ? "portals" : "seeded";
			if (target.requiresPatientId && !auth?.patientId) {
				console.error(`❌ [${target.id}] ${target.component} — patientId отсутствует после seed`);
				failures.push({
					target,
					vpKey: "desktop",
					theme: "light",
					report: {
						passed: false,
						blockers: [{ code: "SEED_PATIENT_MISSING", message: `Не удалось создать тестового пациента для ${target.id}` }],
						warnings: [],
					},
				});
				continue;
			}

			const tvp = target.viewports && target.viewports.length > 0 ? target.viewports : ["desktop", "mobile"];
			const tth = target.themes && target.themes.length > 0 ? target.themes : THEMES;
			const frameTasks = [];

			for (const vpKey of tvp) {
				const vp = VIEWPORTS[vpKey];
				if (!vp) continue;
				for (const theme of tth) {
					const frameKey = `${target.id}::${vpKey}::${theme}`;
					if (resumeSummary && resultsByKey.has(frameKey)) {
						continue;
					}
					frameTasks.push(async () => {
						let frameDone = false;
						let lastFrameError = null;

						for (let attempt = 1; attempt <= 2 && !frameDone; attempt++) {
							const ctx = await getOrCreateContext(authKey, vpKey, vp, theme);
							const page = await ctx.newPage();
							const runtimeErrors = [];
							page.on("pageerror", (err) => runtimeErrors.push(`pageerror: ${err.message}`));
							page.on("console", (msg) => {
								if (msg.type() === "error") {
									const txt = msg.text();
									if (!txt.includes("favicon.ico")) runtimeErrors.push(`console.error: ${txt.slice(0, 140)}`);
								}
							});
							page.on("response", (res) => {
								if (res.status() >= 500 && !res.url().includes("favicon")) {
									runtimeErrors.push(`HTTP ${res.status()} ${res.url().replace(API_BASE, "")}`);
								}
							});

							try {
								await withTimeout((async () => {
									if (target.group !== "portals") {
										await page.addInitScript(({ cToken, sToken, pId, thm }) => {
											localStorage.setItem("dente_clinic_token", cToken);
											localStorage.setItem("dente_staff_token", sToken);
											localStorage.setItem("dente_theme_mode", thm);
											localStorage.setItem("dente_workspace_perspective", "owner");
											localStorage.setItem("dente_user_role", "owner");
											localStorage.setItem("dental-crm:onboarding:v1", JSON.stringify({ dismissed: true, step: "done" }));
											localStorage.setItem("dental-crm:web-ui-preferences:v1", JSON.stringify({
												version: 1,
												uiLanguage: "ru",
												selectedWorkspaceRole: "owner",
												selectedSpecialty: "therapist",
												selectedPatientId: pId,
												onboardingDismissed: true,
											}));
										}, { cToken: auth.clinicToken, sToken: auth.staffToken, pId: auth.patientId, thm: theme });
									}

									const hash = (target.hash || "#shift")
										.replace("{{patientId}}", auth.patientId || "")
										.replace("{{organizationId}}", auth.organizationId || "");
									const url = `${APP_BASE}/${target.urlQuery || ""}${hash}`;

									await page.goto(url, { waitUntil: "domcontentloaded", timeout: 30000 });
									await page.waitForFunction(
										() => {
											const boot = document.querySelector(".boot-state, .boot-screen, .app-loading-state");
											const visibleBoot = boot && window.getComputedStyle(boot).display !== "none";
											const main = document.querySelector("section.workspace, main, [role='dialog'], .auth-hub-card");
											if (!main) return false;
											const txt = (main.innerText || "").trim();
											return !visibleBoot && txt.length > 20 && !/(Загрузка системы|Загрузка клинического|Загрузка рабочего места|Подготовка модулей|Открытие модуля)/i.test(txt);
										},
										null,
										{ timeout: 20000 },
									).catch((err) => {
										console.warn(`[check-ui-xray] Hydration timeout for ${target.id} (${vpKey}/${theme}): ${err?.message || err}`);
									});
									if (target.waitFor) {
										await page.waitForSelector(target.waitFor, { timeout: 2500 }).catch(() => {});
									}
									if (target.trigger) {
										if (target.trigger.type === "hotkey" && target.trigger.key) {
											await page.keyboard.press(target.trigger.key).catch(() => {});
										} else if (target.trigger.type === "event" && target.trigger.eventName) {
											await page.evaluate((ev) => window.dispatchEvent(new CustomEvent(ev)), target.trigger.eventName).catch(() => {});
										} else if (target.trigger.type === "click" && target.trigger.selector) {
											await page.locator(target.trigger.selector).first().click({ timeout: 4000 }).catch(() => {});
										}
										if (target.trigger.waitSelector) {
											await page.waitForSelector(target.trigger.waitSelector, { timeout: 2500 }).catch(() => {});
										}
									}
									await wait(250);
									await page.evaluate((thm) => {
										document.documentElement.setAttribute("data-theme", thm);
										document.documentElement.classList.toggle("dark", thm === "dark");
										document.documentElement.classList.toggle("light", thm !== "dark");
										document.body.className = thm === "dark" ? "dark" : "light";
										document.documentElement.style.colorScheme = thm === "dark" ? "dark" : "light";
									}, theme);
									await wait(150);

									const metrics = await page.evaluate(runDomXrayProbeInPage, { isMobile: vp.mobile, theme });
									const report = evaluateDomXrayReport(metrics, {
										state: `${target.id} ${target.component} ${vp.width}x${vp.height} ${theme}`,
										viewport: vp,
										theme,
										runtimeErrors,
									});
									checkedFrames++;

									const entry = {
										targetId: target.id,
										group: target.group,
										domain: target.domain,
										component: target.component,
										files: target.files,
										vpKey,
										viewport: `${vp.width}x${vp.height}`,
										theme,
										passed: report.passed,
										blockers: report.blockers,
										warnings: report.warnings,
										runtimeErrors,
									};
									resultsByKey.set(frameKey, entry);
									results.push(entry);

									if (!report.passed) {
										console.error(`❌ [${target.id}] ${target.component} (${vp.width}x${vp.height} ${theme}) — ${report.blockers.length} блокер(ов)!`);
										failures.push({ target, vpKey, theme, report });
									} else {
										console.log(`✅ [${target.id}] ${target.component} (${vp.width}x${vp.height} ${theme}) — 0 блокеров (warnings=${report.warnings.length})`);
									}
									writeSummarySnapshot();
									frameDone = true;
								})(), 42000, `${target.id} ${vpKey}/${theme}`);
							} catch (err) {
								lastFrameError = err;
								const isFrameHang = /Frame timeout/i.test(String(err?.message || err));
								if (isFrameHang) {
									const poolKey = `${authKey}_${vpKey}_${theme}`;
									contextPool.delete(poolKey);
									await withTimeout(ctx.close(), 3000, "ctx.close").catch(() => {});
									break;
								}
								const transient = /Execution context was destroyed|Timeout|net::ERR_ABORTED/i.test(String(err?.message || err));
								if (attempt < 2 && transient) {
									console.warn(`↻ [${target.id}] Retry ${vpKey}/${theme}: ${err.message}`);
								}
							} finally {
								await withTimeout(page.close(), 3000, "page.close").catch(() => {});
							}
						}

						if (!frameDone && lastFrameError) {
							checkedFrames++;
							const report = {
								passed: false,
								blockers: [{ code: "XRAY_NAVIGATION_ERROR", message: `[${target.id} ${target.component} ${vp.width}x${vp.height} ${theme}] ${lastFrameError.message}`, hint: "Проверь загрузку маршрута/Vite и повтори прогон." }],
								warnings: [],
							};
							const entry = {
								targetId: target.id,
								group: target.group,
								domain: target.domain,
								component: target.component,
								files: target.files,
								vpKey,
								viewport: `${vp.width}x${vp.height}`,
								theme,
								passed: false,
								blockers: report.blockers,
								warnings: [],
								runtimeErrors: [lastFrameError.message],
							};
							resultsByKey.set(frameKey, entry);
							results.push(entry);
							failures.push({ target, vpKey, theme, report });
							writeSummarySnapshot();
							console.error(`❌ [${target.id}] ${target.component} (${vp.width}x${vp.height} ${theme}) — NAVIGATION ERROR: ${lastFrameError.message}`);
						}
					});
				}
			}
			if (frameTasks.length > 0) {
				await frameTasks[0]();
				if (frameTasks.length > 1) {
					await Promise.all(frameTasks.slice(1).map((fn) => fn()));
				}
			}
		}
	} finally {
		for (const ctx of contextPool.values()) {
			await ctx.close().catch(() => {});
		}
		await browser.close();
		if (tempDevChild && tempDevChild.pid) {
			if (process.platform === "win32") {
				spawn("taskkill", ["/pid", String(tempDevChild.pid), "/T", "/F"], { stdio: "ignore" });
			} else {
				tempDevChild.kill();
			}
		}
	}

	if (resolvedSummary) {
		writeSummarySnapshot();
		console.log(`📄 Summary JSON saved: ${resolvedSummary}`);
	}

	console.log(`\n================================================================`);
	console.log(`LIVE DOM X-RAY SUMMARY: Checked ${checkedFrames} frames | Failed frames: ${failures.length}`);
	console.log(`================================================================`);

	if (failures.length > 0) {
		const details = failures
			.map((f) => `\n=== ${f.target.id} ${f.target.component} (${f.vpKey}/${f.theme}) | Файлы: ${f.target.files.join(", ")} ===\n${formatDomXrayBlockers(f.report)}`)
			.join("\n");
		console.error(details);
		printFailureManifesto("UI_XRAY_LAYOUT", {
			details: `Провалено ${failures.length} из ${checkedFrames} живых экранов браузера. Исправь вёрстку и кнопки по координатам выше!`,
		});
		process.exit(1);
	}

	console.log(`✅ Все ${checkedFrames} живых экранов прошли браузерный DOM X-Ray без блокеров.`);
}

main().catch((err) => {
	console.error(`❌ [check-ui-xray] Fatal error: ${err.stack || err.message}`);
	process.exit(1);
});
