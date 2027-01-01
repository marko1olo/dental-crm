#!/usr/bin/env node
/**
 * capture_full_audit.mjs — Боевой Playwright-коллектор Visual Audit Pipeline.
 *
 * Особенности:
 *  1. Реальная живая аутентификация (POST /api/auth/setup/init + staff/unlock) — 0 фейков.
 *  2. Богатый клинический seed (пациенты, аллергии, записи, визит, счёт) для рабочих экранов
 *     + чистая Day-0 клиника для группы `empty`.
 *  3. Маршрутизация строго по реальным hash-URL из screen-targets.mjs (SSOT).
 *  4. Для каждого кадра снимает PNG (>= 20KB, проверка MD5 на уникальность) + DOM X-Ray `.metrics.json`.
 *  5. Складывает всё в artifacts/visual-audit/round_{N}/ (в .gitignore, не замусоривает git).
 *
 * Использование:
 *  node .agents/skills/visual-audit-pipeline/scripts/capture_full_audit.mjs --round 1
 *  node .agents/skills/visual-audit-pipeline/scripts/capture_full_audit.mjs --round 1 --group views --limit 5
 *  node .agents/skills/visual-audit-pipeline/scripts/capture_full_audit.mjs --round 1 --ids 002,030,032
 *  node .agents/skills/visual-audit-pipeline/scripts/capture_full_audit.mjs --dry-run
 */

import crypto from "node:crypto";
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import { SCREEN_TARGETS, THEMES, VIEWPORTS } from "./screen-targets.mjs";
import { runDomXrayProbeInPage } from "./dom-xray-probe.mjs";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, "..", "..", "..", "..");

const API_BASE = process.env.API_BASE || "http://127.0.0.1:4100";
const APP_BASE = process.env.APP_BASE || "http://127.0.0.1:5173";
const MIN_PNG_BYTES = 20480;

function parseArgs(argv) {
	const opts = {
		round: 1,
		group: null,
		ids: null,
		viewport: null,
		theme: null,
		limit: null,
		dryRun: false,
		resume: false,
	};
	for (let i = 0; i < argv.length; i++) {
		const a = argv[i];
		if (a === "--round" && argv[i + 1]) opts.round = Number.parseInt(argv[++i], 10) || 1;
		else if (a === "--group" && argv[i + 1]) opts.group = argv[++i];
		else if (a === "--ids" && argv[i + 1]) opts.ids = new Set(argv[++i].split(",").map((s) => s.trim()));
		else if (a === "--viewport" && argv[i + 1]) opts.viewport = argv[++i];
		else if (a === "--theme" && argv[i + 1]) opts.theme = argv[++i];
		else if (a === "--limit" && argv[i + 1]) opts.limit = Number.parseInt(argv[++i], 10);
		else if (a === "--dry-run") opts.dryRun = true;
		else if (a === "--resume") opts.resume = true;
	}
	return opts;
}

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function resolveValidTimeZone(candidate) {
	const fallbacks = [
		typeof candidate === "string" ? candidate.trim() : "",
		Intl.DateTimeFormat().resolvedOptions().timeZone || "",
		"UTC",
	];
	for (const tz of fallbacks) {
		if (!tz) continue;
		try {
			new Intl.DateTimeFormat("en-US", { timeZone: tz });
			return tz;
		} catch {
			// Try next fallback timezone candidate
		}
	}
	return "UTC";
}

function getTimeZoneWallClockParts(utcMs, timeZone) {
	const parts = new Intl.DateTimeFormat("en-US", {
		timeZone,
		year: "numeric",
		month: "2-digit",
		day: "2-digit",
		hour: "2-digit",
		minute: "2-digit",
		second: "2-digit",
		hourCycle: "h23",
	}).formatToParts(new Date(utcMs));
	const map = {};
	for (const part of parts) {
		if (part.type !== "literal") map[part.type] = Number.parseInt(part.value, 10);
	}
	const rawHour = map.hour ?? 0;
	return {
		year: map.year ?? 1970,
		month: map.month ?? 1,
		day: map.day ?? 1,
		hour: rawHour === 24 ? 0 : rawHour,
		minute: map.minute ?? 0,
		second: map.second ?? 0,
	};
}

function getTimeZoneOffsetMs(utcMs, timeZone) {
	const p = getTimeZoneWallClockParts(utcMs, timeZone);
	return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - utcMs;
}

export function buildClinicWorkdaySlotIso({
	clinicTimezone,
	hour = 11,
	minute = 0,
	durationMinutes = 60,
	now = new Date(),
} = {}) {
	if (!Number.isInteger(hour) || hour < 0 || hour > 23) {
		throw new RangeError(`hour must be an integer 0..23, got ${hour}`);
	}
	if (!Number.isInteger(minute) || minute < 0 || minute > 59) {
		throw new RangeError(`minute must be an integer 0..59, got ${minute}`);
	}
	if (!Number.isFinite(durationMinutes) || durationMinutes <= 0) {
		throw new RangeError(`durationMinutes must be > 0, got ${durationMinutes}`);
	}
	const tz = resolveValidTimeZone(clinicTimezone);
	const nowMs = now instanceof Date ? now.getTime() : new Date(now).getTime();
	if (!Number.isFinite(nowMs)) {
		throw new RangeError("now must be a valid Date or timestamp");
	}
	const today = getTimeZoneWallClockParts(nowMs, tz);
	const wallTargetMs = Date.UTC(today.year, today.month - 1, today.day, hour, minute, 0, 0);
	let startMs = wallTargetMs - getTimeZoneOffsetMs(wallTargetMs, tz);
	startMs = wallTargetMs - getTimeZoneOffsetMs(startMs, tz);
	const endMs = startMs + durationMinutes * 60 * 1000;
	const pad = (n) => String(n).padStart(2, "0");
	return {
		startsAt: new Date(startMs).toISOString(),
		endsAt: new Date(endMs).toISOString(),
		clinicTimezone: tz,
		dateYmd: `${today.year}-${pad(today.month)}-${pad(today.day)}`,
	};
}

export function makeUuidV7() {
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

const BROWSER_CANDIDATES = [
	process.env.BROWSER_BIN,
	"C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
	"C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe",
	"C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
	"C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe",
].filter(Boolean);

async function launchBrowser() {
	const executablePath = BROWSER_CANDIDATES.find((p) => existsSync(p));
	return chromium.launch({
		headless: true,
		...(executablePath ? { executablePath } : {}),
		args: [
			"--no-sandbox",
			"--disable-setuid-sandbox",
			"--disable-gpu",
			"--disable-dev-shm-usage",
			"--disable-background-networking",
			"--disable-extensions",
			"--hide-scrollbars",
			"--font-render-hinting=none",
		],
	});
}

async function safeFetch(url, options) {
	try {
		return await fetch(url, options);
	} catch (err) {
		process.stderr.write(`[WARN] Fetch failed for ${url}: ${err?.message || String(err)}\n`);
		return null;
	}
}

async function waitForOptionalSelector(page, selector, timeoutMs) {
	try {
		await page.waitForSelector(selector, { timeout: timeoutMs });
	} catch (err) {
		process.stderr.write(`[INFO] Selector timeout (${timeoutMs}ms): ${selector} — ${err?.message || ""}\n`);
	}
}

export async function provisionClinic(prefix, withSeedData, apiBase = API_BASE, options = {}) {
	const { dismissWelcome = false } = options;
	const uniqueId = `${prefix}-${Date.now()}`;
	const email = `${uniqueId}@dente.local`;
	const password = "AuditPassword123!";
	const ownerPin = "123456";

	const adminSetupKey = process.env.ADMIN_SETUP_KEY?.trim() || "";
	const initRes = await fetch(`${apiBase}/api/auth/setup/init`, {
		method: "POST",
		headers: {
			"Content-Type": "application/json",
			"Idempotency-Key": makeUuidV7(),
			...(adminSetupKey ? { "x-admin-setup-key": adminSetupKey } : {}),
		},
		body: JSON.stringify({
			clinicName: withSeedData ? "Клиника ДЕНТЕ Премиум" : "Клиника Старт",
			email,
			password,
			ownerName: "Орлов Алексей Викторович",
			ownerPin,
			...(withSeedData ? { clinicMode: "small_clinic", chairCount: 2 } : {}),
		}),
	});
	if (!initRes.ok) {
		const hint =
			(initRes.status === 401 || initRes.status === 403) && !adminSetupKey
				? " (ADMIN_SETUP_KEY не задан — прокиньте ключ сервера или запустите visualCaptureCli.mjs с --spawn-servers)"
				: "";
		throw new Error(`setup/init failed (${initRes.status})${hint}: ${await initRes.text()}`);
	}
	const initJson = await initRes.json();
	const initData = initJson?.data ?? initJson;

	const unlockRes = await fetch(`${apiBase}/api/auth/staff/unlock`, {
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

	const auth = {
		clinicToken: initData.clinicToken,
		staffToken: unlockData.staffToken,
		organizationId: initData.organizationId,
		ownerUserId: initData.ownerUserId,
		patientId: null,
	};

	if (withSeedData) {
		const headers = {
			"Content-Type": "application/json",
			Authorization: `Bearer ${auth.staffToken || auth.clinicToken}`,
			"x-dente-clinic-token": auth.clinicToken,
			"x-dente-staff-token": auth.staffToken,
			"Idempotency-Key": makeUuidV7(),
		};

		// 0. Назначить владельцу врачебную специальность (в small_clinic владелец без specialties не считается bookable clinician → 409)
		const ownerSpecRes = await safeFetch(`${apiBase}/api/staff/${auth.ownerUserId}/profile`, {
			method: "PUT",
			headers: { ...headers, "Idempotency-Key": makeUuidV7() },
			body: JSON.stringify({ specialties: ["universal"] }),
		});
		if (!ownerSpecRes?.ok) {
			const specBody = ownerSpecRes ? await ownerSpecRes.text().catch(() => "") : "";
			process.stderr.write(`[WARN] Owner specialties update failed (${ownerSpecRes?.status ?? "network"}): ${specBody.slice(0, 240)}\n`);
		}

		// 1. Взрослый пациент с аллергией (для карточки, ЭМК, одонтограммы, кассы)
		const p1Res = await safeFetch(`${apiBase}/api/patients`, {
			method: "POST",
			headers,
			body: JSON.stringify({
				fullName: "Смирнова Екатерина Васильевна",
				phone: "+7 (916) 442-18-90",
				birthDate: "1989-05-14",
				clinicalSafetyProfile: { allergies: "Лидокаин, пенициллины" },
			}),
		});
		if (p1Res?.ok) {
			const p1Json = await p1Res.json();
			auth.patientId = (p1Json?.data ?? p1Json)?.id ?? null;
		}

		// 2. Второй пациент (ребёнок) + третий (для списков и очередей)
		await safeFetch(`${apiBase}/api/patients`, {
			method: "POST",
			headers: { ...headers, "Idempotency-Key": makeUuidV7() },
			body: JSON.stringify({
				fullName: "Волков Артём Дмитриевич",
				phone: "+7 (926) 771-03-45",
				birthDate: "2017-09-22",
			}),
		});

		// 3. Запись в расписание на дневной рабочий слот (11:00–12:00 в реальной clinicTimezone клиники)
		if (auth.patientId) {
			let clinicTimezone = null;
			const bootstrapRes = await safeFetch(`${apiBase}/api/bootstrap`, {
				method: "GET",
				headers: {
					Authorization: `Bearer ${auth.staffToken || auth.clinicToken}`,
					"x-dente-clinic-token": auth.clinicToken,
					"x-dente-staff-token": auth.staffToken,
				},
			});
			if (bootstrapRes?.ok) {
				const bootstrapJson = await bootstrapRes.json();
				const bootstrapData = bootstrapJson?.data ?? bootstrapJson;
				clinicTimezone = bootstrapData?.organization?.timezone ?? null;
			} else {
				process.stderr.write(`[WARN] /api/bootstrap timezone fetch failed (${bootstrapRes?.status ?? "network"}), falling back to host/UTC timezone\n`);
			}
			const slot = buildClinicWorkdaySlotIso({
				clinicTimezone,
				hour: 11,
				minute: 0,
				durationMinutes: 60,
			});
			const apptRes = await safeFetch(`${apiBase}/api/appointments`, {
				method: "POST",
				headers: { ...headers, "Idempotency-Key": makeUuidV7() },
				body: JSON.stringify({
					patientId: auth.patientId,
					doctorUserId: auth.ownerUserId,
					startsAt: slot.startsAt,
					endsAt: slot.endsAt,
					reason: "Лечение кариеса 36 зуба",
					status: "confirmed",
				}),
			});
			if (!apptRes?.ok) {
				const apptBody = apptRes ? await apptRes.text().catch(() => "") : "";
				process.stderr.write(`[WARN] Seed appointment creation failed (${apptRes?.status ?? "network"}): ${apptBody.slice(0, 240)}\n`);
			}
		}
	}

	if (dismissWelcome) {
		const progressRes = await safeFetch(`${apiBase}/api/onboarding/v2/my-progress`, {
			method: "PATCH",
			headers: {
				"Content-Type": "application/json",
				Authorization: `Bearer ${auth.staffToken || auth.clinicToken}`,
				"x-dente-clinic-token": auth.clinicToken,
				"x-dente-staff-token": auth.staffToken,
				"Idempotency-Key": makeUuidV7(),
			},
			body: JSON.stringify({ status: "completed" }),
		});
		if (!progressRes?.ok) {
			process.stderr.write(`[WARN] onboarding/v2/my-progress dismiss failed (${progressRes?.status ?? "network"})\n`);
		}
	}

	return auth;
}

export function buildTargetUrl(target, auth, appBase = APP_BASE) {
	let hash = target.hash || "#shift";
	hash = hash
		.replace("{{patientId}}", auth.patientId || "")
		.replace("{{organizationId}}", auth.organizationId || "");
	const query = target.urlQuery || "";
	return `${appBase}/${query}${hash}`;
}

export async function applyTheme(page, theme) {
	await page.evaluate((th) => {
		document.documentElement.setAttribute("data-theme", th);
		const isDark = th === "dark";
		document.documentElement.classList.toggle("dark", isDark);
		document.documentElement.classList.toggle("light", !isDark);
		document.body.className = isDark ? "dark" : "light";
		document.documentElement.style.colorScheme = isDark ? "dark" : "light";
		localStorage.setItem("dente_theme_mode", th);
		if (window.__useThemeStore?.getState?.().setThemeMode) {
			window.__useThemeStore.getState().setThemeMode(th);
		}
	}, theme);
	await wait(350);
}

export async function waitForTargetContentReady(page, target, vp) {
	if (target.id === "073") {
		try {
			await page.waitForFunction(
				(isMobile) => {
					const modal = document.querySelector('[data-testid="cbct-studio-modal"]');
					if (!modal) return false;
					if (/Загрузка рабочего экрана/i.test(document.body?.innerText || "")) return false;
					if (modal.querySelector('[data-testid="cbct-empty-volume-dropzone"]')) {
						const dropText = modal.innerText || "";
						if (
							modal.querySelector('[data-testid="cbct-empty-load-cancel-btn"]') ||
							/Читаем данные|Загружаем срезы|Загружаем первый срез|Загружаем резервный|Дозагружаем объём|Ожидаем 3D-объём|Загрузка рабочего экрана/i.test(dropText)
						) {
							return false;
						}
						return Boolean(
							modal.querySelector('[data-testid="cbct-btn-load-demo-empty"]') ||
							modal.querySelector('[data-testid="cbct-empty-load-error-banner"]'),
						);
					}
					if (modal.querySelector('[data-testid="cbct-progressive-load-bar"]')) return false;
					if (modal.getAttribute("data-volume-ready") !== "true") return false;
					const text = modal.innerText || "";
					if (/Читаем данные исследования|Загружаем срезы|Дозагружаем объём|Ожидаем 3D-объём|Загрузка рабочего экрана/i.test(text)) {
						return false;
					}
					const hasMultiRowPaint = (canvas) => {
						try {
							const ctx2d = canvas.getContext("2d");
							if (ctx2d) {
								const data = ctx2d.getImageData(0, 0, canvas.width, canvas.height).data;
								const rowCount = 12;
								let paintedRows = 0;
								for (let ri = 1; ri <= rowCount; ri++) {
									const y = Math.min(canvas.height - 1, Math.floor((canvas.height * ri) / (rowCount + 1)));
									let rowHits = 0;
									const xStep = Math.max(1, Math.floor(canvas.width / 40));
									for (let x = 0; x < canvas.width; x += xStep) {
										const i = (y * canvas.width + x) * 4;
										if ((data[i + 3] ?? 0) > 16 && Math.max(data[i] ?? 0, data[i + 1] ?? 0, data[i + 2] ?? 0) > 16) {
											rowHits++;
											if (rowHits >= 3) break;
										}
									}
									if (rowHits >= 3) paintedRows++;
								}
								return paintedRows >= 4;
							}
							const gl = canvas.getContext("webgl2") || canvas.getContext("webgl");
							if (gl) {
								const px = new Uint8Array(4);
								let hits = 0;
								for (let fy = 0.25; fy <= 0.76 && hits < 3; fy += 0.25) {
									for (let fx = 0.25; fx <= 0.76 && hits < 3; fx += 0.25) {
										gl.readPixels(Math.floor(canvas.width * fx), Math.floor(canvas.height * fy), 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
										if ((px[3] ?? 0) > 16 && Math.max(px[0] ?? 0, px[1] ?? 0, px[2] ?? 0) > 16) hits++;
									}
								}
								return hits >= 2;
							}
						} catch {
							return false;
						}
						return false;
					};
					const viewportIds = isMobile ? ["axial"] : ["axial", "coronal", "sagittal"];
					let painted = 0;
					for (const vpId of viewportIds) {
						const container = modal.querySelector(`[data-testid="cbct-viewport-container-${vpId}"]`);
						const baseCanvas = container?.querySelector("canvas");
						if (!baseCanvas) continue;
						const st = window.getComputedStyle(baseCanvas);
						if (st.display === "none" || st.visibility === "hidden") continue;
						const r = baseCanvas.getBoundingClientRect();
						if (r.width <= 80 || r.height <= 80 || baseCanvas.width <= 80 || baseCanvas.height <= 80) continue;
						if (hasMultiRowPaint(baseCanvas)) painted++;
					}
					return painted >= viewportIds.length;
				},
				vp.mobile,
				{ timeout: 40000, polling: 250 },
			);
			await wait(500);
		} catch (err) {
			process.stderr.write(`[WARN] CBCT 312/312 readiness wait timed out for 073 (${vp.mobile ? "mobile" : "desktop"}): ${err?.message || err}\n`);
		}
		return;
	}

	if (target.id === "006") {
		try {
			await page.waitForFunction(
				() => {
					const btn = document.querySelector('[data-testid="btn-open-cashbox-payment-modal"]');
					if (!btn) return false;
					const st = window.getComputedStyle(btn);
					if (st.display === "none" || st.visibility === "hidden") return false;
					const r = btn.getBoundingClientRect();
					if (r.width <= 0 || r.height <= 0) return false;
					const visiblePulse = Array.from(document.querySelectorAll(".animate-pulse")).some((el) => {
						const es = window.getComputedStyle(el);
						if (es.display === "none" || es.visibility === "hidden") return false;
						const er = el.getBoundingClientRect();
						return er.width > 80 && er.height > 20;
					});
					return !visiblePulse;
				},
				null,
				{ timeout: 20000, polling: 200 },
			);
			await wait(300);
		} catch (err) {
			process.stderr.write(`[WARN] Finance readiness wait timed out for 006: ${err?.message || err}\n`);
		}
		return;
	}

	if (target.id === "050") {
		try {
			await page.waitForFunction(
				() => {
					const modal = document.querySelector('[data-testid="prescription-modal"]');
					if (!modal) return false;
					const st = window.getComputedStyle(modal);
					return st.visibility !== "hidden" && Number.parseFloat(st.opacity || "1") >= 0.99;
				},
				null,
				{ timeout: 10000, polling: 100 },
			);
			await wait(250);
		} catch (err) {
			process.stderr.write(`[WARN] Prescription modal settle wait timed out for 050: ${err?.message || err}\n`);
		}
		return;
	}

	const isSettingsTarget = target.domain === "settings" || (target.id >= "015" && target.id <= "020");
	const isImagingTarget = target.id === "009";
	if (isSettingsTarget || isImagingTarget) {
		const rootSel = isSettingsTarget
			? ".workspace.view-settings, .settings-zone, [data-testid='settings-view']"
			: ".workspace.view-imaging, .imaging-panel";
		try {
			await page.waitForFunction(
				({ sel, checkImaging, checkBranches }) => {
					const container = document.querySelector(sel);
					if (!container) return false;
					if (container.querySelector('[data-testid="clinical-view-skeleton"]')) return false;
					const txt = (container.innerText || "").trim();
					if (/Загружаем раздел/i.test(txt)) return false;
					if (checkBranches && /Загружаем филиалы|Загрузка филиалов/i.test(txt)) return false;
					const visiblePulse = Array.from(container.querySelectorAll(".animate-pulse")).some((el) => {
						const st = window.getComputedStyle(el);
						if (st.display === "none" || st.visibility === "hidden") return false;
						const r = el.getBoundingClientRect();
						return r.width > 80 && r.height > 20;
					});
					if (visiblePulse) return false;
					if (checkImaging) {
						const hasEmpty = Boolean(container.querySelector('[data-testid="imaging-empty-workspace"]'));
						const hasMobile = Boolean(container.querySelector('[data-testid="mobile-radiology-container"], .mobile-radiology-container'));
						const hasUploadBtn = Array.from(container.querySelectorAll("button")).some((b) =>
							/Загрузить снимок|Сделать снимок|Открыть снимок/i.test(b.textContent || ""),
						);
						if (hasEmpty || hasMobile || hasUploadBtn) return true;
					}
					const interactiveCount = container.querySelectorAll("input, select, textarea, button").length;
					return interactiveCount >= 2 && txt.length >= 50;
				},
				{ sel: rootSel, checkImaging: isImagingTarget, checkBranches: target.id === "015" },
				{ timeout: 20000, polling: 200 },
			);
			await wait(300);
		} catch (err) {
			process.stderr.write(`[WARN] Lazy view content wait timed out for ${target.id}: ${err?.message || err}\n`);
		}
	}
}

export async function runTrigger(page, trigger) {
	if (!trigger) return;
	if (trigger.type === "hotkey") {
		await page.keyboard.press(trigger.key);
	} else if (trigger.type === "event") {
		await page.evaluate((ev) => {
			window.dispatchEvent(new CustomEvent(ev, { detail: {} }));
		}, trigger.eventName);
	} else if (trigger.type === "click" && trigger.selector) {
		await page.locator(trigger.selector).first().click({ timeout: 5000 });
	}
	if (trigger.waitSelector) {
		await waitForOptionalSelector(page, trigger.waitSelector, 5000);
	}
	await wait(450);
}

async function main() {
	const opts = parseArgs(process.argv.slice(2));
	let targets = SCREEN_TARGETS.filter((t) => {
		if (opts.group && t.group !== opts.group) return false;
		if (opts.ids && !opts.ids.has(t.id)) return false;
		return true;
	});
	if (opts.limit && opts.limit > 0) {
		targets = targets.slice(0, opts.limit);
	}

	const roundDir = path.join(REPO_ROOT, "artifacts", "visual-audit", `round_${opts.round}`);
	const shotsDir = path.join(roundDir, "shots");
	const verdictsDir = path.join(roundDir, "verdicts");
	mkdirSync(shotsDir, { recursive: true });
	mkdirSync(verdictsDir, { recursive: true });

	const vpList = opts.viewport ? [opts.viewport] : Object.keys(VIEWPORTS);
	const themeList = opts.theme ? [opts.theme] : THEMES;

	if (opts.dryRun) {
		process.stdout.write(`[DRY-RUN] Round ${opts.round} | Targets: ${targets.length}\n`);
		let totalPlanned = 0;
		for (const t of targets) {
			const tvp = (t.viewports || vpList).filter((v) => vpList.includes(v));
			const tth = (t.themes || themeList).filter((th) => themeList.includes(th));
			totalPlanned += tvp.length * tth.length;
			process.stdout.write(`  ${t.id} [${t.group}/${t.domain}] ${t.component} -> ${t.hash} (${tvp.length * tth.length} shots)\n`);
		}
		process.stdout.write(`[DRY-RUN] Total planned screenshots: ${totalPlanned}\n`);
		process.stdout.write(`[DRY-RUN] Output dir: ${shotsDir}\n`);
		return;
	}

	// Preflight API & Web
	const apiHealth = await safeFetch(`${API_BASE}/api/health`);
	if (!apiHealth?.ok) {
		process.stderr.write(`❌ API server is not reachable at ${API_BASE}. Start dev server first (npm run dev).\n`);
		process.exit(1);
	}
	const webHealth = await safeFetch(APP_BASE);
	if (!webHealth || (webHealth.status !== 200 && webHealth.status !== 304)) {
		process.stderr.write(`❌ Web server is not reachable at ${APP_BASE}. Start dev server first (npm run dev).\n`);
		process.exit(1);
	}

	const hasSeededTargets = targets.some((t) => t.group !== "empty");
	const hasEmptyTargets = targets.some((t) => t.group === "empty");
	const seededAuth = hasSeededTargets ? await provisionClinic("audit-seeded", true) : null;
	const emptyAuth = hasEmptyTargets ? await provisionClinic("audit-empty", false) : null;

	const browser = await launchBrowser();
	const manifestPath = path.join(roundDir, "capture_manifest.json");
	const manifestByBaseName = new Map();
	if (opts.resume && existsSync(manifestPath)) {
		try {
			const prev = JSON.parse(readFileSync(manifestPath, "utf8"));
			for (const item of prev?.items || []) {
				if (item?.baseName) manifestByBaseName.set(item.baseName, item);
			}
		} catch {
			// Ignore malformed previous manifest
		}
	}
	const md5Registry = new Map();
	for (const item of manifestByBaseName.values()) {
		if (item?.md5 && !item.isBlank) md5Registry.set(item.md5, item.baseName);
	}
	let failedCount = 0;

	const writeManifestSnapshot = () => {
		const items = [...manifestByBaseName.values()].sort((a, b) => a.baseName.localeCompare(b.baseName));
		const blankCount = items.filter((i) => i.isBlank).length;
		const duplicateCount = items.filter((i) => Boolean(i.duplicateOf)).length;
		writeFileSync(
			manifestPath,
			JSON.stringify({
				round: opts.round,
				capturedAt: new Date().toISOString(),
				total: items.length,
				blankCount,
				duplicateCount,
				failedCount,
				items,
			}, null, 2),
			"utf8",
		);
		return { total: items.length, blankCount, duplicateCount };
	};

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

	try {
		// Warm up Vite dev server & initial module graph in reusable desktop/light context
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
				await wait(500);
			} finally {
				await warmPage.close();
			}
		}

		for (const target of targets) {
			const auth = target.group === "empty" ? emptyAuth : seededAuth;
			const authKey = target.group === "empty" ? "empty" : target.group === "portals" ? "portals" : "seeded";
			if (target.requiresPatientId && !auth?.patientId) {
				console.warn(`⚠️ Skip ${target.id} (${target.component}): patientId missing`);
				continue;
			}

			const tvp = (target.viewports || vpList).filter((v) => vpList.includes(v));
			const tth = (target.themes || themeList).filter((th) => themeList.includes(th));

			for (const vpKey of tvp) {
				const vp = VIEWPORTS[vpKey];
				for (const theme of tth) {
					const baseName = `${target.id}_${target.domain}_${target.component}_${vp.width}x${vp.height}_${theme}`;
					const pngPath = path.join(shotsDir, `${baseName}.png`);
					const metricsPath = path.join(shotsDir, `${baseName}.metrics.json`);

					if (opts.resume && existsSync(pngPath) && existsSync(metricsPath) && statSync(pngPath).size >= MIN_PNG_BYTES) {
						try {
							const existingMetrics = JSON.parse(readFileSync(metricsPath, "utf8"));
							if (!existingMetrics.isBlank && !existingMetrics.dom?.splashScreenDetected) {
								manifestByBaseName.set(baseName, {
									baseName,
									targetId: target.id,
									domain: target.domain,
									component: target.component,
									viewportKey: vpKey,
									theme,
									bytes: existingMetrics.bytes,
									md5: existingMetrics.md5,
									isBlank: false,
									duplicateOf: existingMetrics.duplicateOf || null,
									overflowPx: existingMetrics.dom?.horizontalOverflowPx ?? 0,
									clippedCount: existingMetrics.dom?.clippedTextsCount ?? 0,
									undersizedCount: existingMetrics.dom?.undersizedTargetsCount ?? 0,
									primaryCtas: existingMetrics.dom?.primaryCtaCount ?? 0,
									allCapsCount: existingMetrics.dom?.allCapsViolationsCount ?? 0,
									whiteBlobs: existingMetrics.dom?.darkModeWhiteBlobsCount ?? 0,
								});
								process.stdout.write(`⏭️ RESUMED ${baseName}.png\n`);
								continue;
							}
						} catch {
							// Re-capture if metrics unreadable
						}
					}

					const context = await getOrCreateContext(authKey, vpKey, vp, theme);
					let captured = false;
					let lastErr = null;
					for (let attempt = 1; attempt <= 2 && !captured; attempt++) {
						const page = await context.newPage();

						const consoleErrors = [];
						const pageErrors = [];
						const apiErrors = [];
						page.on("console", (msg) => {
							if (msg.type() === "error") consoleErrors.push(msg.text().slice(0, 240));
						});
						page.on("pageerror", (err) => {
							pageErrors.push(String(err).slice(0, 240));
						});
						page.on("response", (res) => {
							if (res.status() >= 400 && !res.url().includes("favicon")) {
								apiErrors.push(`${res.status()} ${res.url()}`);
							}
						});

						try {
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
								}, {
									cToken: auth.clinicToken,
									sToken: auth.staffToken,
									pId: auth.patientId,
									thm: theme,
								});
							}

							const url = buildTargetUrl(target, auth);
							await page.goto(url, { waitUntil: "domcontentloaded", timeout: 45000 });
							const hydrationCheck = () => {
								const boot = document.querySelector(".boot-state, .boot-screen, .app-loading-state, [data-testid='app-boot-splash']");
								const visibleBoot = boot && window.getComputedStyle(boot).display !== "none" && window.getComputedStyle(boot).visibility !== "hidden";
								if (visibleBoot) return false;
								const content = document.querySelector("section.workspace, main, [role='dialog'], .auth-hub-card");
								if (!content) return false;
								const txt = (content.innerText || "").trim();
								return txt.length > 15 && !/(Загрузка системы|Загрузка клинического|Загрузка рабочего места|Загрузка рабочей смены|Загрузка рабочего экрана|Загружаем раздел|Подготовка рабочего места|Подготовка модулей|Открытие модуля|Сервер отвечает дольше обычного)/i.test(txt);
							};
							try {
								await page.waitForFunction(hydrationCheck, null, { timeout: 35000 });
							} catch (err) {
								if (attempt < 2) {
									throw new Error(`Hydration timeout (splash still visible): ${err?.message || err}`);
								}
								console.warn(`[capture] Hydration wait fallback for ${target.id} (${vpKey}/${theme}): ${err?.message || err}`);
							}
							if (target.waitFor) {
								await waitForOptionalSelector(page, target.waitFor, 3000);
							}
							await wait(500);
							await applyTheme(page, theme);
							await runTrigger(page, target.trigger);
							await waitForTargetContentReady(page, target, vp);
							await page.evaluate(async () => {
								if (document.fonts?.ready) await document.fonts.ready;
								await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
							});
							await wait(350);

							const buffer = await page.screenshot({ fullPage: false, animations: "disabled" });
							writeFileSync(pngPath, buffer);

							const md5 = crypto.createHash("md5").update(buffer).digest("hex");
							const domMetrics = await page.evaluate(runDomXrayProbeInPage, {
								isMobile: vp.mobile,
								theme,
							});
							const isBlank = buffer.length < MIN_PNG_BYTES || Boolean(domMetrics.emptyMainDetected);
							const duplicateOf = md5Registry.get(md5) || null;
							if (!duplicateOf && !isBlank) md5Registry.set(md5, baseName);

							const fullMetrics = {
								targetId: target.id,
								group: target.group,
								domain: target.domain,
								component: target.component,
								title: target.title,
								url,
								viewportKey: vpKey,
								theme,
								screenshotFile: `${baseName}.png`,
								bytes: buffer.length,
								md5,
								isBlank,
								duplicateOf,
								files: target.files,
								consoleErrors: consoleErrors.slice(0, 10),
								pageErrors: pageErrors.slice(0, 10),
								apiErrors: apiErrors.slice(0, 10),
								dom: domMetrics,
							};
							writeFileSync(metricsPath, JSON.stringify(fullMetrics, null, 2), "utf8");

							manifestByBaseName.set(baseName, {
								baseName,
								targetId: target.id,
								domain: target.domain,
								component: target.component,
								viewportKey: vpKey,
								theme,
								bytes: buffer.length,
								md5,
								isBlank,
								duplicateOf,
								overflowPx: domMetrics.horizontalOverflowPx,
								clippedCount: domMetrics.clippedTextsCount,
								undersizedCount: domMetrics.undersizedTargetsCount,
								primaryCtas: domMetrics.primaryCtaCount,
								allCapsCount: domMetrics.allCapsViolationsCount,
								whiteBlobs: domMetrics.darkModeWhiteBlobsCount,
							});
							writeManifestSnapshot();

							const statusIcon = isBlank ? "❌ BLANK" : duplicateOf ? "⚠️ DUP" : "✅";
							process.stdout.write(`${statusIcon} ${baseName}.png (${(buffer.length / 1024).toFixed(1)}KB | ovf:${domMetrics.horizontalOverflowPx}px | clip:${domMetrics.clippedTextsCount} | small:${domMetrics.undersizedTargetsCount})\n`);
							captured = true;
						} catch (err) {
							lastErr = err;
							const transient = /Execution context was destroyed|Timeout|Hydration timeout|net::ERR_ABORTED/i.test(String(err?.message || err));
							if (attempt < 2 && transient) {
								process.stderr.write(`↻ RETRY ${baseName} (attempt ${attempt}): ${err.message}\n`);
							}
						} finally {
							await page.close().catch(() => {});
						}
					}
					if (!captured && lastErr) {
						failedCount++;
						process.stderr.write(`❌ FAILED ${baseName}: ${lastErr.message}\n`);
					}
				}
			}
		}
	} finally {
		for (const ctx of contextPool.values()) {
			await ctx.close().catch(() => {});
		}
		await browser.close();
	}

	const finalStats = writeManifestSnapshot();
	process.stdout.write(`\n📊 ROUND ${opts.round} CAPTURE COMPLETE: ${finalStats.total} shots | blank=${finalStats.blankCount} | dup=${finalStats.duplicateCount} | failed=${failedCount}\n`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(__filename)) {
	main().catch((err) => {
		console.error("Fatal error:", err);
		process.exit(2);
	});
}
