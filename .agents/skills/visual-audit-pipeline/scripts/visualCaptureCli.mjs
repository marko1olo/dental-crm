#!/usr/bin/env node
/**
 * .agents/skills/visual-audit-pipeline/scripts/visualCaptureCli.mjs
 *
 * Единый SSOT-скрипт живого захвата 4-State UI на http://127.0.0.1:5173/ (PG18 + Fastify + Vite).
 * Переиспользует существующие модули проекта:
 *  - scripts/lib/visualProofEngine.mjs (запуск Chromium, стабилизация DOM, порог 20KB)
 *  - scripts/lib/ui-xray-rules.mjs (оценка DOM X-Ray замеров)
 *  - .agents/skills/visual-audit-pipeline/scripts/dom-xray-probe.mjs (браузерный DOM-зонд)
 *  - .agents/skills/visual-audit-pipeline/scripts/screen-targets.mjs (SSOT-реестр экранов)
 *  - .agents/skills/visual-audit-pipeline/scripts/capture_full_audit.mjs (живая сессия PG18 и ожидания)
 *  - sharp (попиксельный diff относительно --diff-baseline)
 */

import { execFileSync, spawn } from "node:child_process";
import crypto from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";
import { evaluateDomXrayReport, formatDomXrayBlockers } from "../../../../scripts/lib/ui-xray-rules.mjs";
import {
	launchProofBrowser,
	MIN_SCREENSHOT_BYTES,
	stabilizeDOM,
} from "../../../../scripts/lib/visualProofEngine.mjs";
import {
	applyTheme,
	buildTargetUrl,
	provisionClinic,
	runTrigger,
	waitForTargetContentReady,
} from "./capture_full_audit.mjs";
import { runDomXrayProbeInPage } from "./dom-xray-probe.mjs";
import { DEFAULT_STATES, resolveScreenTargets, resolveStates, SCREEN_TARGETS } from "./screen-targets.mjs";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, "..", "..", "..", "..");
const DEFAULT_API_BASE = process.env.API_BASE || "http://127.0.0.1:4100";
const DEFAULT_APP_BASE = process.env.APP_BASE || "http://127.0.0.1:5173";
const SPLASH_TEXT_RE =
	/(Загрузка системы|Загрузка клинического|Загрузка рабочего места|Загрузка рабочей смены|Загрузка рабочего экрана|Загружаем раздел|Подготовка рабочего места|Подготовка модулей|Открытие модуля|Сервер отвечает дольше обычного|Loading\.\.\.)/i;

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function sha256Hex(buffer) {
	return crypto.createHash("sha256").update(buffer).digest("hex");
}

function writeFileAtomic(targetPath, data) {
	mkdirSync(path.dirname(targetPath), { recursive: true });
	const tmpPath = `${targetPath}.tmp-${process.pid}-${Date.now()}`;
	writeFileSync(tmpPath, data);
	renameSync(tmpPath, targetPath);
}

function formatRunStamp(date = new Date()) {
	const pad = (n) => String(n).padStart(2, "0");
	return `${date.getUTCFullYear()}${pad(date.getUTCMonth() + 1)}${pad(date.getUTCDate())}_${pad(date.getUTCHours())}${pad(date.getUTCMinutes())}${pad(date.getUTCSeconds())}`;
}

export function parseModalTrigger(spec) {
	if (!spec) return null;
	const raw = String(spec).trim();
	const sep = raw.indexOf(":");
	if (sep <= 0) {
		throw new Error(`Неверный формат --modal "${raw}". Используйте click:<selector>, event:<name> или hotkey:<key>.`);
	}
	const type = raw.slice(0, sep).trim().toLowerCase();
	const value = raw.slice(sep + 1).trim();
	if (!value) {
		throw new Error(`Пустое значение триггера в --modal "${raw}".`);
	}
	if (type === "click") return { type: "click", selector: value, waitSelector: "[role='dialog']" };
	if (type === "event") return { type: "event", eventName: value, waitSelector: "[role='dialog']" };
	if (type === "hotkey") return { type: "hotkey", key: value, waitSelector: "[role='dialog']" };
	throw new Error(`Неизвестный тип --modal "${type}". Допустимы click, event, hotkey.`);
}

export function parseCaptureCliArgs(argv) {
	const opts = {
		screens: null,
		preset: "core",
		groups: null,
		states: [...DEFAULT_STATES],
		deviceScale: null,
		out: null,
		tag: "run",
		stageDir: null,
		blind: false,
		waitReady: true,
		warmup: true,
		spawnServers: false,
		keepWelcome: false,
		crop: null,
		fullScroll: false,
		modal: null,
		diffBaseline: null,
		dryRun: false,
		apiBase: DEFAULT_API_BASE,
		appBase: DEFAULT_APP_BASE,
		help: false,
	};

	const readVal = (i, flag) => {
		const next = argv[i + 1];
		if (!next || next.startsWith("--")) {
			throw new Error(`Флаг ${flag} требует значение.`);
		}
		return next;
	};

	for (let i = 0; i < argv.length; i++) {
		const a = argv[i];
		const takeNext = () => {
			const val = readVal(i, a);
			i++;
			return val;
		};
		if (a === "--help" || a === "-h") opts.help = true;
		else if (a === "--screens") opts.screens = takeNext().split(",").map((s) => s.trim()).filter(Boolean);
		else if (a.startsWith("--screens=")) opts.screens = a.slice(10).split(",").map((s) => s.trim()).filter(Boolean);
		else if (a === "--preset") opts.preset = takeNext().trim().toLowerCase();
		else if (a.startsWith("--preset=")) opts.preset = a.slice(9).trim().toLowerCase();
		else if (a === "--group") opts.groups = takeNext().split(",").map((s) => s.trim()).filter(Boolean);
		else if (a.startsWith("--group=")) opts.groups = a.slice(8).split(",").map((s) => s.trim()).filter(Boolean);
		else if (a === "--states") opts.states = takeNext().split(",").map((s) => s.trim()).filter(Boolean);
		else if (a.startsWith("--states=")) opts.states = a.slice(9).split(",").map((s) => s.trim()).filter(Boolean);
		else if (a === "--device-scale") opts.deviceScale = Number.parseInt(takeNext(), 10);
		else if (a.startsWith("--device-scale=")) opts.deviceScale = Number.parseInt(a.slice(15), 10);
		else if (a === "--out") opts.out = path.resolve(takeNext());
		else if (a.startsWith("--out=")) opts.out = path.resolve(a.slice(6));
		else if (a === "--tag") opts.tag = takeNext().replace(/[^a-zA-Z0-9_-]/g, "_");
		else if (a.startsWith("--tag=")) opts.tag = a.slice(6).replace(/[^a-zA-Z0-9_-]/g, "_");
		else if (a === "--stage-dir") opts.stageDir = path.resolve(takeNext());
		else if (a.startsWith("--stage-dir=")) opts.stageDir = path.resolve(a.slice(12));
		else if (a === "--crop") opts.crop = takeNext();
		else if (a.startsWith("--crop=")) opts.crop = a.slice(7);
		else if (a === "--modal") opts.modal = parseModalTrigger(takeNext());
		else if (a.startsWith("--modal=")) opts.modal = parseModalTrigger(a.slice(8));
		else if (a === "--diff-baseline") opts.diffBaseline = path.resolve(takeNext());
		else if (a.startsWith("--diff-baseline=")) opts.diffBaseline = path.resolve(a.slice(16));
		else if (a === "--api-base") opts.apiBase = takeNext().replace(/\/+$/, "");
		else if (a.startsWith("--api-base=")) opts.apiBase = a.slice(11).replace(/\/+$/, "");
		else if (a === "--app-base") opts.appBase = takeNext().replace(/\/+$/, "");
		else if (a.startsWith("--app-base=")) opts.appBase = a.slice(11).replace(/\/+$/, "");
		else if (a === "--blind") opts.blind = true;
		else if (a === "--wait-ready") opts.waitReady = true;
		else if (a === "--no-warmup") opts.warmup = false;
		else if (a === "--spawn-servers") opts.spawnServers = true;
		else if (a === "--keep-welcome") opts.keepWelcome = true;
		else if (a === "--full-scroll") opts.fullScroll = true;
		else if (a === "--dry-run") opts.dryRun = true;
		else throw new Error(`Неизвестный флаг: ${a}. Запустите с --help.`);
	}

	if (!["core", "changed", "all"].includes(opts.preset)) {
		throw new Error(`Недопустимый --preset="${opts.preset}". Допустимы core, changed, all.`);
	}
	if (!opts.out) {
		opts.out = path.join(REPO_ROOT, "scratch", "visual_runs", `${formatRunStamp()}_${opts.tag}`);
	}
	return opts;
}

function deterministicShuffle(items, seedText) {
	const copy = [...items];
	let hash = crypto.createHash("sha256").update(seedText).digest();
	for (let i = copy.length - 1; i > 0; i--) {
		if (i % 8 === 0) hash = crypto.createHash("sha256").update(hash).digest();
		const j = hash.readUInt32BE((i % 8) * 4) % (i + 1);
		const tmp = copy[i];
		copy[i] = copy[j];
		copy[j] = tmp;
	}
	return copy;
}

export function buildBlindSlotPlan(frames, seed = "dente-blind-v1") {
	const ordered = deterministicShuffle(frames, String(seed));
	const width = Math.max(2, String(ordered.length).length);
	const plan = [];
	const blindKey = {};
	for (let i = 0; i < ordered.length; i++) {
		const frame = ordered[i];
		const slotId = `slot_${String(i + 1).padStart(width, "0")}`;
		const blindFile = `${slotId}.png`;
		plan.push({
			...frame,
			slotId,
			outputFile: blindFile,
		});
		blindKey[slotId] = {
			originalBaseName: frame.baseName,
			targetId: frame.target.id,
			component: frame.target.component,
			domain: frame.target.domain,
			stateId: frame.state.id,
			viewport: `${frame.state.width}x${frame.state.height}`,
			theme: frame.state.theme,
			file: blindFile,
		};
	}
	return { plan, blindKey };
}

export function evaluateCaptureTelemetry(record, options = {}) {
	const minBytes = options.minBytes ?? MIN_SCREENSHOT_BYTES;
	const blockers = [];
	const label = record.slotId || record.file || "frame";

	if (!record || typeof record !== "object") {
		return { ok: false, blockers: [{ code: "MISSING_TELEMETRY", message: `[${label}] Телеметрия отсутствует.` }] };
	}
	if (typeof record.pngBytes !== "number" || record.pngBytes < minBytes) {
		blockers.push({
			code: "PNG_TOO_SMALL",
			message: `[${label}] Размер PNG ${record.pngBytes ?? 0} байт ниже порога ${minBytes} байт.`,
		});
	}
	if (record.isSplashOrBlank) {
		blockers.push({
			code: "SPLASH_OR_BLANK",
			message: `[${label}] Кадр застрял на экране загрузки или пустом рабочем холсте.`,
		});
	}
	if (record.expectedSelectorMissing) {
		blockers.push({
			code: "EXPECTED_SELECTOR_MISSING",
			message: `[${label}] Ожидаемый селектор "${record.expectedSelector || "unknown"}" не появился (expected=${record.expectedHash || "?"}, finalHash=${record.finalHash || "?"}, dialogs=${record.dialogsCount ?? 0}).`,
		});
	}
	if ((record.xOverflowPx ?? 0) > 0) {
		blockers.push({
			code: "HORIZONTAL_OVERFLOW",
			message: `[${label}] Горизонтальный скролл xOverflowPx=${record.xOverflowPx}px (норма 0px).`,
		});
	}
	if (Array.isArray(record.pageErrors) && record.pageErrors.length > 0) {
		blockers.push({
			code: "PAGE_ERROR",
			message: `[${label}] Исключения на странице (${record.pageErrors.length}): ${record.pageErrors.slice(0, 3).join(" | ")}`,
		});
	}
	if (Array.isArray(record.http4xx5xx) && record.http4xx5xx.length > 0) {
		blockers.push({
			code: "HTTP_ERROR",
			message: `[${label}] Ошибки сетевых запросов (${record.http4xx5xx.length}): ${record.http4xx5xx.slice(0, 3).join(" | ")}`,
		});
	}
	if (Array.isArray(record.xrayBlockers) && record.xrayBlockers.length > 0) {
		for (const xb of record.xrayBlockers) {
			if (xb.code === "HORIZONTAL_OVERFLOW") continue;
			blockers.push(xb);
		}
	}
	return { ok: blockers.length === 0, blockers };
}

export async function computePngDiff(baselinePath, currentPath) {
	if (!existsSync(baselinePath)) {
		return { available: false, reason: "baseline_missing", baselinePath };
	}
	const baseBuf = readFileSync(baselinePath);
	const currBuf = readFileSync(currentPath);
	const baseSha = sha256Hex(baseBuf);
	const currSha = sha256Hex(currBuf);
	const byteDelta = currBuf.length - baseBuf.length;

	if (baseSha === currSha) {
		return {
			available: true,
			baselineBytes: baseBuf.length,
			currentBytes: currBuf.length,
			byteDelta: 0,
			sha256Changed: false,
			dimensionsChanged: false,
			pixelDiffRatio: 0,
			meanAbsDiff: 0,
			comparedPixels: 0,
		};
	}

	const baseImg = await sharp(baseBuf).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
	const currImg = await sharp(currBuf).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
	const sameDims = baseImg.info.width === currImg.info.width && baseImg.info.height === currImg.info.height;
	if (!sameDims) {
		return {
			available: true,
			baselineBytes: baseBuf.length,
			currentBytes: currBuf.length,
			byteDelta,
			sha256Changed: true,
			dimensionsChanged: true,
			baselineDimensions: `${baseImg.info.width}x${baseImg.info.height}`,
			currentDimensions: `${currImg.info.width}x${currImg.info.height}`,
			pixelDiffRatio: 1,
			meanAbsDiff: null,
			comparedPixels: 0,
		};
	}

	const totalPixels = baseImg.info.width * baseImg.info.height;
	let diffPixels = 0;
	let absSum = 0;
	for (let i = 0; i < baseImg.data.length; i += 4) {
		const dr = Math.abs(currImg.data[i] - baseImg.data[i]);
		const dg = Math.abs(currImg.data[i + 1] - baseImg.data[i + 1]);
		const db = Math.abs(currImg.data[i + 2] - baseImg.data[i + 2]);
		const da = Math.abs(currImg.data[i + 3] - baseImg.data[i + 3]);
		const pxDiff = dr + dg + db + da;
		absSum += pxDiff;
		if (pxDiff > 8) diffPixels++;
	}

	return {
		available: true,
		baselineBytes: baseBuf.length,
		currentBytes: currBuf.length,
		byteDelta,
		sha256Changed: true,
		dimensionsChanged: false,
		pixelDiffRatio: Number((diffPixels / totalPixels).toFixed(6)),
		meanAbsDiff: Number((absSum / (totalPixels * 4)).toFixed(4)),
		comparedPixels: totalPixels,
	};
}

function getChangedWebFiles() {
	try {
		const out = execFileSync("git", ["diff", "--name-only", "HEAD"], { cwd: REPO_ROOT, encoding: "utf8" });
		return out.split(/\r?\n/).map((l) => l.trim()).filter((l) => l.startsWith("apps/web/src/"));
	} catch (err) {
		throw new Error(`Не удалось определить изменённые файлы через git diff: ${err instanceof Error ? err.message : String(err)}`);
	}
}

async function waitForPageReadySoft(page, target, state) {
	const requireWorkspace = target.group === "overlays";
	const splashProbe = ({ patternSource, requireWs }) => {
		const re = new RegExp(patternSource, "i");
		const boot = document.querySelector(".boot-state, .boot-screen, .app-loading-state, [data-testid='app-boot-splash']");
		if (boot) {
			const bs = window.getComputedStyle(boot);
			if (bs.display !== "none" && bs.visibility !== "hidden" && Number.parseFloat(bs.opacity || "1") > 0.05) {
				return false;
			}
		}
		const spinners = Array.from(document.querySelectorAll("[data-testid='clinical-view-skeleton'], .animate-spin, .skeleton"));
		const activeBigSpinner = spinners.some((el) => {
			const st = window.getComputedStyle(el);
			if (st.display === "none" || st.visibility === "hidden") return false;
			const r = el.getBoundingClientRect();
			return r.width >= 32 && r.height >= 32;
		});
		if (activeBigSpinner) return false;
		if (requireWs) {
			const ws = document.querySelector("section.workspace, main");
			if (!ws) return false;
			const wsTxt = (ws.innerText || "").trim();
			if (wsTxt.length < 15 || re.test(wsTxt)) return false;
			const dlg = document.querySelector("[role='dialog']");
			if (!dlg) return false;
			const dlgTxt = (dlg.innerText || "").trim();
			return dlgTxt.length >= 15 && !re.test(dlgTxt);
		}
		const main = document.querySelector("section.workspace, main, [role='dialog'], .auth-hub-card");
		if (!main) return false;
		const txt = (main.innerText || "").trim();
		if (txt.length < 15) return false;
		return !re.test(txt);
	};

	let waitWarning = null;
	try {
		await page.waitForFunction(
			splashProbe,
			{ patternSource: SPLASH_TEXT_RE.source, requireWs: requireWorkspace },
			{ timeout: 40_000, polling: 250 },
		);
	} catch (err) {
		waitWarning = `SPLASH_WAIT_TIMEOUT: ${err instanceof Error ? err.message : String(err)}`;
	}
	let expectedSelectorMissing = false;
	if (target.waitFor) {
		try {
			await page.locator(target.waitFor).first().waitFor({ state: "visible", timeout: 10_000 });
		} catch {
			expectedSelectorMissing = true;
		}
	}
	await waitForTargetContentReady(page, target, { mobile: state.mobile }).catch((err) => {
		process.stderr.write(`[visualCaptureCli] contentReady warning (${target.id}/${state.id}): ${err?.message ?? err}\n`);
	});
	await page.waitForLoadState("networkidle", { timeout: 8_000 }).catch((err) => {
		process.stderr.write(`[visualCaptureCli] networkidle warning (${target.id}/${state.id}): ${err?.message ?? err}\n`);
	});
	await stabilizeDOM(page);
	await wait(200);
	return { waitWarning, expectedSelectorMissing };
}

function killProcessTree(pid) {
	if (!pid) return;
	if (process.platform === "win32") {
		try {
			execFileSync("cmd.exe", ["/c", `taskkill /PID ${pid} /T /F >nul 2>&1`], { stdio: "ignore" });
		} catch (err) {
			process.stderr.write(`[visualCaptureCli] taskkill warning (pid=${pid}): ${err instanceof Error ? err.message : String(err)}\n`);
		}
		return;
	}
	try {
		process.kill(pid, "SIGTERM");
	} catch (err) {
		process.stderr.write(`[visualCaptureCli] kill warning (pid=${pid}): ${err instanceof Error ? err.message : String(err)}\n`);
	}
}

async function waitForHttp200(url, timeoutMs = 90_000) {
	const deadline = Date.now() + timeoutMs;
	while (Date.now() < deadline) {
		try {
			const res = await fetch(url);
			if (res.status === 200 || res.status === 304) return true;
		} catch {
			// Server still booting; retry until deadline
		}
		await wait(600);
	}
	return false;
}

async function spawnLocalAuditServers(apiBase, appBase) {
	const setupKey = process.env.ADMIN_SETUP_KEY?.trim() || crypto.randomBytes(24).toString("hex");
	process.env.ADMIN_SETUP_KEY = setupKey;
	const apiPort = new URL(apiBase).port || "4100";
	const webUrl = new URL(appBase);
	const webPort = webUrl.port || "5173";
	const webHost = webUrl.hostname || "127.0.0.1";
	const childEnv = {
		...process.env,
		ADMIN_SETUP_KEY: setupKey,
		DENTE_BACKUP_MODE: "off",
		DENTE_LOW_SPEC: "1",
		VITE_DISABLE_HMR: "true",
		VITE_DISABLE_WATCH: "true",
		PORT: apiPort,
		CI: "",
	};
	console.log(`[visualCaptureCli] Запуск локальных серверов :${apiPort} (API, backup=off, low-spec=1) и :${webPort} (Vite, HMR/watch=off)...`);
	const apiProc = spawn(
		"node",
		["--max-old-space-size=1536", "../../node_modules/tsx/dist/cli.mjs", "src/server.ts"],
		{ cwd: path.join(REPO_ROOT, "apps", "api"), env: childEnv, stdio: "ignore" },
	);
	const webProc = spawn(
		"node",
		["--max-old-space-size=2048", "../../node_modules/vite/bin/vite.js", "--host", webHost, "--port", webPort],
		{ cwd: path.join(REPO_ROOT, "apps", "web"), env: childEnv, stdio: "ignore" },
	);
	const stop = async () => {
		killProcessTree(webProc.pid);
		killProcessTree(apiProc.pid);
		await wait(1200);
	};
	const [apiOk, webOk] = await Promise.all([
		waitForHttp200(`${apiBase}/api/health`),
		waitForHttp200(appBase),
	]);
	if (!apiOk || !webOk) {
		await stop();
		throw new Error(`Не удалось дождаться старта локальных серверов (api=${apiOk}, web=${webOk}).`);
	}
	return { stop };
}

async function injectAuthStorage(page, auth, theme) {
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

function printHelp() {
	console.log([
		"Использование: node .agents/skills/visual-audit-pipeline/scripts/visualCaptureCli.mjs [флаги]",
		"  --screens <id1,id2,...>     Экраны из screen-targets.mjs (ID, компонент или hash)",
		"  --preset core|changed|all   Набор экранов (по умолчанию: core)",
		"  --group <views,overlays,..> Фильтр по группе реестра",
		"  --states <список>           desktop-light,desktop-dark,mobile-light,mobile-dark",
		"  --device-scale 1|2          Переопределить deviceScaleFactor",
		"  --out <dir>                 Каталог выгрузки (по умолчанию: scratch/visual_runs/<ts>_<tag>)",
		"  --stage-dir <dir>           Скопировать готовые PNG в каталог показа",
		"  --blind                     Нейтральные имена slot_01..slot_N.png + отдельный blind_key.json",
		"  --spawn-servers             Поднять локальные :4100 (API) и :5173 (Vite, HMR/watch=off) с очисткой в finally",
		"  --no-warmup                 Пропустить одноразовый прогрев Vite на #shift",
		"  --keep-welcome              Не закрывать онбординг my-progress (для аудита приветственного экрана)",
		"  --wait-ready                Строгое ожидание готовности без экрана загрузки (включено)",
		"  --crop <selector>           Снять конкретный DOM-блок",
		"  --full-scroll               Снять всю прокручиваемую высоту страницы",
		"  --modal <type:value>        Триггер модалки: click:<sel> | event:<name> | hotkey:<key>",
		"  --diff-baseline <dir>       Сравнить кадры с эталонным прогоном (sharp pixel diff)",
		"  --dry-run                   Показать план кадров без запуска браузера",
	].join("\n"));
}

async function ensureServersReachable(apiBase, appBase) {
	const [apiRes, webRes] = await Promise.all([
		fetch(`${apiBase}/api/health`),
		fetch(appBase),
	]);
	if (!apiRes.ok) throw new Error(`Сервер API ${apiBase}/api/health вернул ${apiRes.status}`);
	if (!webRes.ok && webRes.status !== 304) throw new Error(`Сервер Web ${appBase} вернул ${webRes.status}`);
}

async function main() {
	const opts = parseCaptureCliArgs(process.argv.slice(2));
	if (opts.help) {
		printHelp();
		return;
	}
	const states = resolveStates(opts.states, opts.deviceScale);
	const changedFiles = opts.preset === "changed" && !opts.screens && !opts.groups ? getChangedWebFiles() : [];
	const targets = resolveScreenTargets({
		screens: opts.screens,
		preset: opts.preset,
		groups: opts.groups,
		changedFiles,
		allTargets: SCREEN_TARGETS,
	});
	if (targets.length === 0) {
		console.log("[visualCaptureCli] Нет целевых экранов для захвата (preset=changed не нашёл правок в apps/web/src/).");
		return;
	}

	const rawFrames = [];
	for (const target of targets) {
		for (const state of states) {
			const baseName = `${target.id}_${target.domain}_${target.component}_${state.width}x${state.height}_${state.theme}`;
			rawFrames.push({ target, state, baseName, outputFile: `${baseName}.png`, slotId: baseName });
		}
	}
	const { plan, blindKey } = opts.blind
		? buildBlindSlotPlan(rawFrames, `${opts.tag}-${Date.now()}`)
		: { plan: rawFrames, blindKey: null };

	if (opts.dryRun) {
		console.log(`[DRY-RUN] Кадров: ${plan.length} | blind=${opts.blind} | out=${opts.out}`);
		for (const item of plan) {
			console.log(`  ${item.slotId} -> ${item.target.id} ${item.target.component} (${item.state.id}, ${item.state.width}x${item.state.height}@${item.state.deviceScaleFactor}x) -> ${item.outputFile}`);
		}
		return;
	}

	let spawnedServers = null;
	try {
		if (opts.spawnServers) {
			spawnedServers = await spawnLocalAuditServers(opts.apiBase, opts.appBase);
		} else {
			await ensureServersReachable(opts.apiBase, opts.appBase);
		}
		mkdirSync(opts.out, { recursive: true });
		if (opts.stageDir) mkdirSync(opts.stageDir, { recursive: true });

		const hasSeeded = targets.some((t) => t.group !== "empty");
		const hasEmpty = targets.some((t) => t.group === "empty");
		process.env.API_BASE = opts.apiBase;
		process.env.APP_BASE = opts.appBase;
		const dismissWelcome = !opts.keepWelcome;
		const seededAuth = hasSeeded ? await provisionClinic("qa-seeded", true, opts.apiBase, { dismissWelcome }) : null;
		const emptyAuth = hasEmpty ? await provisionClinic("qa-empty", false, opts.apiBase, { dismissWelcome }) : null;

		const browser = await launchProofBrowser();
		const telemetryRecords = [];
		const allFailures = [];

		try {
			if (opts.warmup && seededAuth) {
				const warmCtx = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: "ru-RU" });
				const warmPage = await warmCtx.newPage();
				try {
					await injectAuthStorage(warmPage, seededAuth, "light");
					const tWarm = Date.now();
					await warmPage.goto(`${opts.appBase}/#shift`, { waitUntil: "domcontentloaded", timeout: 60_000 });
					await waitForPageReadySoft(warmPage, { id: "warmup", waitFor: "section.workspace, main" }, { mobile: false });
					console.log(`[visualCaptureCli] Прогрев Vite завершён за ${Math.round((Date.now() - tWarm) / 1000)}с`);
				} finally {
					await warmCtx.close().catch(() => {});
				}
			}

			for (const item of plan) {
				const { target, state, slotId, outputFile, baseName } = item;
				const auth = target.group === "empty" ? emptyAuth : seededAuth;
				const ctx = await browser.newContext({
					viewport: { width: state.width, height: state.height },
					deviceScaleFactor: state.deviceScaleFactor,
					isMobile: state.mobile,
					hasTouch: state.mobile,
					colorScheme: state.theme,
					locale: "ru-RU",
				});

				const page = await ctx.newPage();
				const consoleErrors = [];
				const pageErrors = [];
				const http4xx5xx = [];
				page.on("console", (msg) => {
					if (msg.type() === "error" && !msg.text().includes("favicon.ico")) {
						consoleErrors.push(msg.text().slice(0, 240));
					}
				});
				page.on("pageerror", (err) => pageErrors.push(String(err.message || err).slice(0, 240)));
				page.on("response", (res) => {
					if (res.status() >= 400 && !res.url().includes("favicon")) {
						http4xx5xx.push(`${res.status()} ${res.url().replace(opts.apiBase, "")}`);
					}
				});

				try {
					if (target.group !== "portals") {
						await injectAuthStorage(page, auth, state.theme);
					}
					const url = buildTargetUrl(target, auth, opts.appBase);
					await page.goto(url, { waitUntil: "domcontentloaded", timeout: 45_000 });
					let waitWarning = null;
					let expectedSelectorMissing = false;
					if (opts.waitReady) {
						const readyRes = await waitForPageReadySoft(page, { ...target, waitFor: null }, state);
						waitWarning = readyRes.waitWarning;
					}
					await applyTheme(page, state.theme);
					await runTrigger(page, opts.modal || target.trigger);
					if (opts.waitReady) {
						const postRes = await waitForPageReadySoft(page, target, state);
						waitWarning = waitWarning || postRes.waitWarning;
						expectedSelectorMissing = postRes.expectedSelectorMissing;
					}

					const finalHash = await page.evaluate(() => window.location.hash || "");
					const dialogsCount = await page.evaluate(() => document.querySelectorAll("[role='dialog']").length);
					const domMetrics = await page.evaluate(runDomXrayProbeInPage, { isMobile: state.mobile, theme: state.theme });
					const scrollInfo = await page.evaluate(() => ({
						scrollWidth: document.documentElement.scrollWidth,
						clientWidth: document.documentElement.clientWidth,
					}));
					const xOverflowPx = Math.max(0, scrollInfo.scrollWidth - scrollInfo.clientWidth, domMetrics.horizontalOverflowPx ?? 0);
					const outPath = path.join(opts.out, outputFile);

					let buffer;
					if (opts.crop) {
						const loc = page.locator(opts.crop).first();
						await loc.scrollIntoViewIfNeeded();
						await loc.waitFor({ state: "visible", timeout: 10_000 });
						buffer = await loc.screenshot({ animations: "disabled" });
					} else {
						buffer = await page.screenshot({ fullPage: opts.fullScroll, animations: "disabled" });
					}
					writeFileAtomic(outPath, buffer);
					if (opts.stageDir) {
						copyFileSync(outPath, path.join(opts.stageDir, outputFile));
					}

					const xrayReport = evaluateDomXrayReport(domMetrics, {
						state: `${slotId} ${state.width}x${state.height} ${state.theme}`,
						viewport: { width: state.width, height: state.height, isMobile: state.mobile },
						theme: state.theme,
						runtimeErrors: [...pageErrors, ...http4xx5xx.filter((e) => /^5/.test(e))],
					});
					const sha256 = sha256Hex(buffer);
					const isSplashOrBlank = Boolean(domMetrics.splashScreenDetected || domMetrics.emptyMainDetected || buffer.length < MIN_SCREENSHOT_BYTES);
					const diffFromBaseline = opts.diffBaseline
						? await computePngDiff(path.join(opts.diffBaseline, `${baseName}.png`), outPath)
						: null;

					const baseRecord = {
						slotId,
						file: outputFile,
						viewport: { width: state.width, height: state.height, deviceScaleFactor: state.deviceScaleFactor },
						theme: state.theme,
						finalHash,
						dialogsCount,
						expectedSelectorMissing,
						...(waitWarning ? { waitWarning } : {}),
						xOverflowPx,
						primaryCtaCount: domMetrics.primaryCtaCount ?? 0,
						workspacePrimaryCtaCount: domMetrics.workspacePrimaryCtaCount ?? 0,
						modalPrimaryCtaCount: domMetrics.modalPrimaryCtaCount ?? 0,
						truncatedButtonsCount: (domMetrics.clippedTexts || []).filter((c) => c.insideControl).length,
						clippedControls: domMetrics.viewportClippedControls || [],
						smallTouchTargets: state.mobile ? (domMetrics.undersizedTargets || []) : [],
						consoleErrors,
						pageErrors,
						http4xx5xx,
						headerHeightPx: domMetrics.topChromeHeightPx ?? 0,
						modalDepth: domMetrics.stackedModalsCount ?? 0,
						isSplashOrBlank,
						sha256,
						pngBytes: buffer.length,
						xrayPassed: xrayReport.passed,
						xrayBlockers: xrayReport.blockers,
						xrayWarnings: xrayReport.warnings,
						...(diffFromBaseline ? { diffFromBaseline } : {}),
					};
					const publicRecord = opts.blind
						? baseRecord
						: { ...baseRecord, url, expectedHash: target.hash, expectedSelector: target.waitFor || null, targetId: target.id, domain: target.domain, component: target.component };
					const gate = evaluateCaptureTelemetry(
						expectedSelectorMissing
							? { ...publicRecord, expectedHash: target.hash, expectedSelector: target.waitFor || null }
							: publicRecord,
					);
					telemetryRecords.push({ ...publicRecord, passed: gate.ok, gateBlockers: gate.blockers });

					if (!gate.ok) {
						allFailures.push({ slotId, blockers: gate.blockers, xrayReport });
						const tag = expectedSelectorMissing ? "MISS" : "FAIL";
						console.error(`${tag} ${slotId} (${(buffer.length / 1024).toFixed(1)}KB | ovf=${xOverflowPx}px | dlg=${dialogsCount} | hash=${finalHash.split("?")[0]} | blockers=${gate.blockers.length})`);
					} else {
						console.log(`PASS ${slotId} (${(buffer.length / 1024).toFixed(1)}KB | ovf=${xOverflowPx}px | dlg=${dialogsCount} | warn=${xrayReport.warnings.length})`);
					}
				} catch (err) {
					const message = err instanceof Error ? err.message : String(err);
					const isSplashTimeout = /waitForFunction|Timeout|splash/i.test(message);
					const failRecord = {
						slotId,
						file: outputFile,
						viewport: { width: state.width, height: state.height, deviceScaleFactor: state.deviceScaleFactor },
						theme: state.theme,
						finalHash: null,
						dialogsCount: 0,
						expectedSelectorMissing: false,
						xOverflowPx: 0,
						primaryCtaCount: 0,
						truncatedButtonsCount: 0,
						clippedControls: [],
						smallTouchTargets: [],
						consoleErrors,
						pageErrors: [...pageErrors, message],
						http4xx5xx,
						headerHeightPx: 0,
						modalDepth: 0,
						isSplashOrBlank: isSplashTimeout,
						sha256: null,
						pngBytes: 0,
						passed: false,
						gateBlockers: [{ code: isSplashTimeout ? "SPLASH_OR_BLANK" : "CAPTURE_ERROR", message: `[${slotId}] ${message}` }],
					};
					telemetryRecords.push(failRecord);
					allFailures.push({ slotId, blockers: failRecord.gateBlockers, xrayReport: { passed: false, blockers: [] } });
					console.error(`FAIL ${slotId}: ${message}`);
				} finally {
					await page.close().catch(() => {});
					await ctx.close().catch(() => {});
				}
			}
		} finally {
			await browser.close().catch(() => {});
		}

		const summary = {
			generatedAt: new Date().toISOString(),
			blind: opts.blind,
			totalFrames: telemetryRecords.length,
			passedFrames: telemetryRecords.filter((r) => r.passed).length,
			failedFrames: telemetryRecords.filter((r) => !r.passed).length,
			frames: telemetryRecords,
		};
		writeFileAtomic(path.join(opts.out, "telemetry.json"), JSON.stringify(summary, null, 2));
		if (opts.blind && blindKey) {
			writeFileAtomic(path.join(opts.out, "blind_key.json"), JSON.stringify(blindKey, null, 2));
		}

		if (allFailures.length > 0) {
			for (const f of allFailures) {
				console.error(`\n--- ${f.slotId} ---`);
				for (const b of f.blockers) console.error(`  [${b.code}] ${b.message}`);
				if (!f.xrayReport.passed) console.error(formatDomXrayBlockers(f.xrayReport));
			}
			process.exitCode = 1;
			return;
		}
		console.log(`\nГотово: ${summary.passedFrames}/${summary.totalFrames} кадров прошли строгие проверки -> ${opts.out}`);
	} finally {
		if (spawnedServers) {
			await spawnedServers.stop();
		}
	}
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(__filename)) {
	main().catch((err) => {
		console.error(`[visualCaptureCli] Ошибка: ${err instanceof Error ? err.message : String(err)}`);
		process.exit(1);
	});
}
