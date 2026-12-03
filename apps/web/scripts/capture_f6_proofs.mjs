import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, "../../..");
const WEB_ROOT = path.resolve(__dirname, "..");
const PROOFS_DIR = path.join(REPO_ROOT, "docs/proofs/f6-apk-tablet");
const DEFAULT_APP_BASE = "http://127.0.0.1:5173";
const FALLBACK_PORT = 5179;
const API_BASE = "http://127.0.0.1:4100";

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const logInfo = (msg) => process.stdout.write(`${msg}\n`);
const logErr = (msg) => process.stderr.write(`${msg}\n`);

const DEMO_BEFORE_SMILE_SVG =
	"data:image/svg+xml;utf8," +
	encodeURIComponent(`
<svg xmlns="http://www.w3.org/2000/svg" width="960" height="720" viewBox="0 0 960 720">
  <defs>
    <radialGradient id="bgClinicalBefore" cx="50%" cy="50%" r="70%">
      <stop offset="0%" stop-color="#15211f"/>
      <stop offset="100%" stop-color="#0b1110"/>
    </radialGradient>
    <linearGradient id="teethClinicalBefore" x1="0%" y1="0%" x2="0%" y2="100%">
      <stop offset="0%" stop-color="#e7e5d8"/>
      <stop offset="60%" stop-color="#d6d2be"/>
      <stop offset="100%" stop-color="#b8b29b"/>
    </linearGradient>
  </defs>
  <rect width="960" height="720" fill="url(#bgClinicalBefore)"/>
  <ellipse cx="480" cy="380" rx="280" ry="140" fill="#172220" opacity="0.85"/>
  <path d="M 280,360 Q 480,330 680,360 Q 640,430 480,440 Q 320,430 280,360 Z" fill="#0b1110"/>
  <rect x="425" y="340" width="48" height="65" rx="6" fill="url(#teethClinicalBefore)"/>
  <rect x="487" y="340" width="48" height="65" rx="6" fill="url(#teethClinicalBefore)"/>
  <rect x="370" y="348" width="45" height="58" rx="6" fill="url(#teethClinicalBefore)"/>
  <rect x="545" y="348" width="45" height="58" rx="6" fill="url(#teethClinicalBefore)"/>
  <rect x="320" y="355" width="42" height="54" rx="6" fill="url(#teethClinicalBefore)"/>
  <rect x="600" y="355" width="42" height="54" rx="6" fill="url(#teethClinicalBefore)"/>
</svg>`);

const DEMO_AFTER_SMILE_SVG =
	"data:image/svg+xml;utf8," +
	encodeURIComponent(`
<svg xmlns="http://www.w3.org/2000/svg" width="960" height="720" viewBox="0 0 960 720">
  <defs>
    <radialGradient id="bgClinicalAfter" cx="50%" cy="50%" r="70%">
      <stop offset="0%" stop-color="#15211f"/>
      <stop offset="100%" stop-color="#0b1110"/>
    </radialGradient>
    <linearGradient id="teethClinicalAfter" x1="0%" y1="0%" x2="0%" y2="100%">
      <stop offset="0%" stop-color="#ffffff"/>
      <stop offset="60%" stop-color="#f8fafc"/>
      <stop offset="100%" stop-color="#e9f2ef"/>
    </linearGradient>
  </defs>
  <rect width="960" height="720" fill="url(#bgClinicalAfter)"/>
  <ellipse cx="480" cy="380" rx="280" ry="140" fill="#172220" opacity="0.85"/>
  <path d="M 280,360 Q 480,330 680,360 Q 640,430 480,440 Q 320,430 280,360 Z" fill="#0b1110"/>
  <rect x="428" y="338" width="50" height="68" rx="8" fill="url(#teethClinicalAfter)"/>
  <rect x="482" y="338" width="50" height="68" rx="8" fill="url(#teethClinicalAfter)"/>
  <rect x="372" y="345" width="48" height="62" rx="8" fill="url(#teethClinicalAfter)"/>
  <rect x="540" y="345" width="48" height="62" rx="8" fill="url(#teethClinicalAfter)"/>
  <rect x="320" y="352" width="44" height="56" rx="8" fill="url(#teethClinicalAfter)"/>
  <rect x="596" y="352" width="44" height="56" rx="8" fill="url(#teethClinicalAfter)"/>
</svg>`);

const DEMO_PRESENTATION_PAYLOAD = {
	beforeImageUrl: DEMO_BEFORE_SMILE_SVG,
	afterImageUrl: DEMO_AFTER_SMILE_SVG,
	beforeLabel: "Исходная ситуация",
	afterLabel: "Моделирование улыбки",
	beforeShade: "A3.5",
	afterShade: "BL2",
	clinicName: "Клиника ДЕНТЕ F6",
	patientName: "Воронова Елена Павловна",
	mode: "split",
	splitDirection: "vertical",
	splitPercent: 50,
	clinicalStages: [
		{
			id: "stage-hygiene",
			title: "Профессиональная гигиена и санация полости рта",
			status: "done",
			durationLabel: "Этап 1 · Выполнен",
		},
		{
			id: "stage-dsd",
			title: "Цифровое моделирование улыбки и примерка прототипа",
			status: "active",
			durationLabel: "Этап 2 · Текущий визит",
		},
		{
			id: "stage-veneers",
			title: "Фиксация цельнокерамических реставраций 13–23",
			status: "planned",
			durationLabel: "Этап 3 · 10–14 дней",
		},
	],
};

const F6_CLINIC = {
	id: "org-f6",
	name: "Клиника ДЕНТЕ F6",
	mode: "clinic",
	timezone: "Europe/Moscow",
	telegramBotUsername: "dente_f6_bot",
};

const F6_STAFF = {
	id: "doc-f6",
	organizationId: "org-f6",
	name: "Орлов Алексей Викторович",
	fullName: "Орлов Алексей Викторович",
	role: "doctor",
	email: "orlov@dente.ru",
	active: true,
	pin: "1234",
};

const F6_PATIENT = {
	id: "pat-f6-1",
	organizationId: "org-f6",
	fullName: "Воронова Елена Павловна",
	name: "Воронова Елена Павловна",
	cardNumber: "К-01A23B",
	phone: "+7 (999) 456-78-90",
	birthDate: "1990-05-14",
	allergies: "Нет",
	balanceKopecks: 0,
};

const F6_APPOINTMENT = {
	id: "appt-f6-1",
	organizationId: "org-f6",
	patientId: "pat-f6-1",
	patientName: "Воронова Елена Павловна",
	doctorUserId: "doc-f6",
	doctorId: "doc-f6",
	doctorName: "Орлов Алексей Викторович",
	chairId: "chair-1",
	chairNumber: 1,
	startsAt: new Date().toISOString(),
	endsAt: new Date(Date.now() + 45 * 60 * 1000).toISOString(),
	status: "in_treatment",
	reason: "Плановый терапевтический приём",
};

const F6_DASHBOARD = {
	clinic: F6_CLINIC,
	clinicName: F6_CLINIC.name,
	clinicSettings: {
		staff: [F6_STAFF],
		profile: {
			name: F6_CLINIC.name,
			address: "ул. Клиническая, д. 12",
			phone: "+7 (495) 123-45-67",
			mode: "clinic",
			timezone: "Europe/Moscow",
			defaultVisitMinutes: 30,
		},
		chairs: [{ id: "chair-1", name: "Кресло 1", active: true }],
	},
	activeDoctor: F6_STAFF,
	activePatient: F6_PATIENT,
	activeAppointment: F6_APPOINTMENT,
	staff: [F6_STAFF],
	appointments: [F6_APPOINTMENT],
	patients: [F6_PATIENT],
	recentPatients: [F6_PATIENT],
	serviceCatalog: [
		{ id: "srv-1", code804n: "A16.07.002.011", title: "Восстановление зуба пломбой", priceKopecks: 450000, active: true },
	],
	waitlist: [],
	imagingStudies: [],
	notifications: [],
	shifts: [],
	scheduleSlots: [],
};

async function isHttpAlive(url) {
	try {
		const res = await fetch(url, { signal: AbortSignal.timeout(2000) });
		return res.ok;
	} catch {
		return false;
	}
}

async function ensureViteServer() {
	if (await isHttpAlive(DEFAULT_APP_BASE)) {
		return { baseUrl: DEFAULT_APP_BASE, owned: false, stop: async () => {} };
	}
	const fallbackUrl = `http://127.0.0.1:${FALLBACK_PORT}`;
	logInfo(`[F6-PROOFS] Starting Vite dev server on ${fallbackUrl}...`);
	const viteBin = path.join(REPO_ROOT, "node_modules/vite/bin/vite.js");
	const proc = spawn(
		process.execPath,
		["--max-old-space-size=1536", viteBin, "--host", "127.0.0.1", "--port", String(FALLBACK_PORT), "--strictPort"],
		{
			cwd: WEB_ROOT,
			stdio: ["ignore", "pipe", "pipe"],
			env: { ...process.env, VITE_DISABLE_HMR: "true" },
		},
	);
	let stderrTail = "";
	proc.stderr?.on("data", (chunk) => {
		stderrTail = (stderrTail + chunk.toString()).slice(-1000);
	});
	const deadline = Date.now() + 45000;
	while (Date.now() < deadline) {
		if (await isHttpAlive(fallbackUrl)) {
			return {
				baseUrl: fallbackUrl,
				owned: true,
				stop: async () => {
					proc.kill();
				},
			};
		}
		await wait(400);
	}
	proc.kill();
	throw new Error(`Timed out starting Vite dev server at ${fallbackUrl}. stderr: ${stderrTail}`);
}

async function installApiRouteFallback(context, apiAlive, options = {}) {
	if (apiAlive) return;
	const { unauthenticated = false } = options;
	await context.route("**/api/**", async (route) => {
		const url = new URL(route.request().url());
		const p = url.pathname;
		if (!p.startsWith("/api/")) {
			return route.continue();
		}
		const json = (body, status = 200) =>
			route.fulfill({ status, contentType: "application/json; charset=utf-8", body: JSON.stringify(body) });

		if (p === "/api/health") return json({ ok: true, status: "healthy" });
		if (unauthenticated) {
			if (p === "/api/auth/me" || p === "/api/auth/staff/me" || p === "/api/dashboard" || p === "/api/bootstrap") {
				return json({ error: "Unauthorized" }, 401);
			}
		}
		if (p === "/api/bootstrap") {
			return json({
				ok: true,
				clinic: F6_CLINIC,
				activeStaffUser: F6_STAFF,
				capabilities: { mode: "clinic", hasInventoryModule: true, hasAnalyticsModule: true },
			});
		}
		if (p === "/api/dashboard") return json(F6_DASHBOARD);
		if (p.startsWith("/api/auth/me") || p.startsWith("/api/auth/staff/me")) {
			return json({ ok: true, clinic: F6_CLINIC, staff: F6_STAFF, user: F6_STAFF });
		}
		if (p === "/api/patients" || p.startsWith("/api/patients/pat-f6-1")) {
			if (p === "/api/patients") return json({ items: [F6_PATIENT], patients: [F6_PATIENT] });
			if (p.endsWith("/tooth-states") || p.endsWith("/odontogram")) return json({ teeth: [], states: [] });
			if (p.endsWith("/photos") || p.endsWith("/photo-protocol")) return json({ photos: [], slots: {} });
			return json({ patient: F6_PATIENT, ...F6_PATIENT });
		}
		if (p.startsWith("/api/portal/")) {
			return json({
				ok: true,
				clinicName: F6_CLINIC.name,
				telegramBotUsername: F6_CLINIC.telegramBotUsername,
				appointments: [],
				familyMembers: [{ id: "pat-f6-1", name: "Пациент", relation: "self" }],
				bonusBalance: 0,
				studies: [],
				treatmentPlans: [],
			});
		}
		if (p.startsWith("/api/public/")) {
			return json({
				ok: true,
				clinic: { id: F6_CLINIC.id, name: F6_CLINIC.name, telegramBotUsername: F6_CLINIC.telegramBotUsername },
				doctors: [F6_STAFF],
				slots: [],
			});
		}
		if (p.includes("catalog") || p.includes("pricelist") || p.includes("templates")) {
			return json({ items: [], templates: [], services: F6_DASHBOARD.serviceCatalog });
		}
		return json({ ok: true, items: [] });
	});
}

async function applyTheme(page, theme) {
	await page.evaluate((th) => {
		const isDark = th === "dark";
		document.documentElement.classList.remove(isDark ? "light" : "dark");
		document.documentElement.classList.add(th);
		document.documentElement.setAttribute("data-theme", th);
		document.documentElement.style.colorScheme = th;
		try {
			localStorage.setItem("dente_theme_mode", th);
			localStorage.setItem("dente_theme", th);
		} catch {
			// ignore
		}
		if (window.__useThemeStore) {
			window.__useThemeStore.getState().setThemeMode(th);
		}
	}, theme);
	await wait(450);
}

function resolveBrowserExecutable() {
	const candidates = [
		"C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
		"C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe",
		"C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
	];
	return candidates.find((p) => fs.existsSync(p));
}

async function run() {
	fs.mkdirSync(PROOFS_DIR, { recursive: true });
	const viteServer = await ensureViteServer();
	const APP_BASE = viteServer.baseUrl;
	const apiAlive = await isHttpAlive(`${API_BASE}/api/health`);
	logInfo(`[F6-PROOFS] Vite=${APP_BASE} (owned=${viteServer.owned}), API=${apiAlive ? "live" : "route-fallback"}`);

	const browser = await chromium.launch({
		headless: true,
		executablePath: resolveBrowserExecutable(),
		args: ["--no-sandbox", "--disable-setuid-sandbox", "--disable-gpu"],
	});

	const reports = [];
	const saveShot = async (page, filename) => {
		await page.evaluate(() => {
			for (const btn of document.querySelectorAll('[role="status"] button, [data-testid="global-toast"] button')) {
				if (btn instanceof HTMLElement) btn.click();
			}
		});
		await wait(150);
		const target = path.join(PROOFS_DIR, filename);
		await page.screenshot({ path: target, fullPage: false });
		const kb = (fs.statSync(target).size / 1024).toFixed(1);
		logInfo(`[SHOT] ${filename} (${kb} KB)`);
	};

	const attachErrorLogs = (page, label) => {
		page.on("pageerror", (err) => logErr(`[PAGEERROR:${label}] ${err.message}`));
		page.on("console", (msg) => {
			if (msg.type() === "error") logErr(`[CONSOLE:${label}] ${msg.text()}`);
		});
	};

	try {
		// 1. Auth Login (4 PNG)
		for (const vp of [
			{ tag: "desktop", width: 1440, height: 900, isMobile: false },
			{ tag: "mobile", width: 390, height: 844, isMobile: true },
		]) {
			const ctx = await browser.newContext({ viewport: { width: vp.width, height: vp.height }, isMobile: vp.isMobile });
			await installApiRouteFallback(ctx, apiAlive, { unauthenticated: true });
			const page = await ctx.newPage();
			attachErrorLogs(page, `auth-${vp.tag}`);
			await page.goto(`${APP_BASE}/`, { waitUntil: "domcontentloaded", timeout: 45000 });
			await page.waitForSelector(".auth-modal", { state: "visible", timeout: 60000 }).catch(async (err) => {
				const snippet = await page.evaluate(() => document.body?.innerHTML?.slice(0, 600) ?? "");
				logErr(`[AUTH-DEBUG] body: ${snippet}`);
				throw err;
			});
			for (const theme of ["light", "dark"]) {
				await applyTheme(page, theme);
				await saveShot(page, `auth-login-${vp.tag}-${theme}.png`);
			}
			if (vp.tag === "mobile") {
				const authMetrics = await page.evaluate(() => {
					const tabs = Array.from(document.querySelectorAll('.auth-segmented-nav [role="tab"]')).map((el) => {
						const r = el.getBoundingClientRect();
						const txt = el.querySelector("span:last-child")?.getBoundingClientRect();
						return { text: el.textContent?.trim(), rect: { left: r.left, right: r.right, width: r.width, height: r.height }, txtRight: txt?.right };
					});
					const dots = document.querySelectorAll(".auth-footer-dot").length;
					return { tabs, dots, overflowX: document.documentElement.scrollWidth - document.documentElement.clientWidth };
				});
				reports.push({ screen: "auth-login-mobile", ...authMetrics });
			}
			await ctx.close();
		}

		// 2. Telegram Mini App (4 PNG)
		for (const vp of [
			{ tag: "desktop", width: 1440, height: 900, isMobile: false },
			{ tag: "mobile", width: 390, height: 844, isMobile: true },
		]) {
			const ctx = await browser.newContext({ viewport: { width: vp.width, height: vp.height }, isMobile: vp.isMobile });
			await installApiRouteFallback(ctx, apiAlive);
			const page = await ctx.newPage();
			await page.goto(`${APP_BASE}/#/tgapp?tab=appointments`, { waitUntil: "domcontentloaded", timeout: 30000 });
			await page.waitForSelector(".tg-app-header", { state: "visible", timeout: 20000 });
			for (const theme of ["light", "dark"]) {
				await applyTheme(page, theme);
				await saveShot(page, `tgapp-${vp.tag}-${theme}.png`);
				if (vp.tag === "mobile" && theme === "light") {
					const tgMetrics = await page.evaluate(() => {
						const buttons = Array.from(document.querySelectorAll("button")).filter((b) => {
							const style = getComputedStyle(b);
							const bg = style.backgroundColor;
							return bg === "rgb(13, 148, 136)" || bg === "rgb(15, 118, 110)";
						});
						return {
							filledPrimaryCount: buttons.length,
							filledPrimaryLabels: buttons.map((b) => b.textContent?.trim()),
						};
					});
					reports.push({ screen: "tgapp-mobile-light", ...tgMetrics });
				}
			}
			await ctx.close();
		}

		// 3. Patient Presentation 2nd Monitor (4 PNG, populated state)
		for (const vp of [
			{ tag: "desktop", width: 1440, height: 900, isMobile: false },
			{ tag: "mobile", width: 390, height: 844, isMobile: true },
		]) {
			const ctx = await browser.newContext({ viewport: { width: vp.width, height: vp.height }, isMobile: vp.isMobile });
			await installApiRouteFallback(ctx, apiAlive);
			const page = await ctx.newPage();
			await page.addInitScript((payload) => {
				sessionStorage.setItem("dente_presentation_cached_state", JSON.stringify(payload));
			}, DEMO_PRESENTATION_PAYLOAD);
			for (const theme of ["light", "dark"]) {
				await page.goto(`${APP_BASE}/?view=patient-presentation&theme=${theme}#presentation`, {
					waitUntil: "domcontentloaded",
					timeout: 30000,
				});
				await page.waitForSelector('[data-testid="patient-presentation-view"]', { state: "visible", timeout: 20000 });
				await wait(500);
				await saveShot(page, `patient-presentation-${vp.tag}-${theme}.png`);
			}
			await ctx.close();
		}

		// Authenticated clinic context helper
		const createAuthedPage = async (viewport, isMobile = false) => {
			const ctx = await browser.newContext({ viewport, isMobile });
			await installApiRouteFallback(ctx, apiAlive);
			const page = await ctx.newPage();
			await page.addInitScript(({ clinic, staff, patient }) => {
				localStorage.setItem("dente_clinic_token", "demo-f6-clinic-token");
				localStorage.setItem("dente_staff_token", "demo-f6-staff-token");
				localStorage.setItem("dente_workspace_perspective", "doctor");
				localStorage.setItem("dente_user_role", "doctor");
				localStorage.setItem("dente_active_clinic", JSON.stringify(clinic));
				localStorage.setItem("dente_active_staff_user", JSON.stringify(staff));
				localStorage.setItem("dente_active_patient_id", patient.id);
				localStorage.setItem("dental-crm:onboarding:v1", JSON.stringify({ dismissed: true, step: "done" }));
				localStorage.setItem(
					"dental-crm:web-ui-preferences:v1",
					JSON.stringify({
						version: 1,
						uiLanguage: "ru",
						selectedWorkspaceRole: "doctor",
						selectedSpecialty: "therapist",
						onboardingDismissed: true,
					}),
				);
			}, { clinic: F6_CLINIC, staff: F6_STAFF, patient: F6_PATIENT });
			return { ctx, page };
		};

		// 4. Photo Protocol (4 PNG)
		for (const vp of [
			{ tag: "desktop", width: 1440, height: 900, isMobile: false },
			{ tag: "mobile", width: 390, height: 844, isMobile: true },
		]) {
			const { ctx, page } = await createAuthedPage({ width: vp.width, height: vp.height }, vp.isMobile);
			await page.goto(`${APP_BASE}/#photo-protocol?patientId=${F6_PATIENT.id}`, {
				waitUntil: "domcontentloaded",
				timeout: 30000,
			});
			await page.waitForSelector('[data-testid="clinical-photo-protocol-modal"]', { state: "visible", timeout: 25000 });
			await wait(700);
			for (const theme of ["light", "dark"]) {
				await applyTheme(page, theme);
				await saveShot(page, `photo-protocol-${vp.tag}-${theme}.png`);
			}
			if (vp.tag === "mobile") {
				const protoMetrics = await page.evaluate(() => {
					const modal = document.querySelector('[data-testid="clinical-photo-protocol-modal"]')?.getBoundingClientRect();
					const header = document.querySelector(".photo-protocol-header")?.getBoundingClientRect();
					const closeBtn = document.querySelector(".photo-protocol-close-btn")?.getBoundingClientRect();
					const firstCardBtn = document.querySelector(".photo-slot-actions button")?.getBoundingClientRect();
					return {
						viewportHeight: window.innerHeight,
						modalBottom: modal?.bottom,
						headerHeight: header?.height,
						closeTop: closeBtn?.top,
						closeRight: closeBtn?.right,
						firstCardBtnBottom: firstCardBtn?.bottom,
						overflowX: document.documentElement.scrollWidth - document.documentElement.clientWidth,
					};
				});
				reports.push({ screen: "photo-protocol-mobile", ...protoMetrics });
			}
			await ctx.close();
		}

		// 5 & 6. Tablet Chairside Visit + Tablet Handoff Overlay (4 PNG at 1024x768)
		{
			const { ctx, page } = await createAuthedPage({ width: 1024, height: 768 }, false);
			await page.goto(`${APP_BASE}/#visit?patientId=${F6_PATIENT.id}`, {
				waitUntil: "domcontentloaded",
				timeout: 30000,
			});
			await page.waitForSelector('[data-testid="anatomical-tooth-cell-28"]', { state: "visible", timeout: 25000 });
			await wait(700);

			for (const theme of ["light", "dark"]) {
				await applyTheme(page, theme);
				await saveShot(page, `tablet-chairside-visit-tablet-${theme}.png`);
			}

			const tabletOdontogramMetrics = await page.evaluate(() => {
				const t18 = document.querySelector('[data-testid="anatomical-tooth-cell-18"]')?.getBoundingClientRect();
				const t28 = document.querySelector('[data-testid="anatomical-tooth-cell-28"]')?.getBoundingClientRect();
				const t48 = document.querySelector('[data-testid="anatomical-tooth-cell-48"]')?.getBoundingClientRect();
				const t38 = document.querySelector('[data-testid="anatomical-tooth-cell-38"]')?.getBoundingClientRect();
				const arch = document.querySelector('[data-testid="wheeler-tooth-arch"]')?.getBoundingClientRect();
				return {
					viewportWidth: window.innerWidth,
					archLeft: arch?.left,
					archRight: arch?.right,
					t18Left: t18?.left,
					t28Right: t28?.right,
					t48Left: t48?.left,
					t38Right: t38?.right,
					overflowX: document.documentElement.scrollWidth - document.documentElement.clientWidth,
				};
			});
			reports.push({ screen: "tablet-chairside-visit", ...tabletOdontogramMetrics });

			// Open Tablet Patient Handoff Overlay
			await page.click('[data-testid="sidebar-tablet-handoff-btn"]');
			await page.waitForSelector('[data-testid="tablet-patient-handoff-overlay"]', { state: "visible", timeout: 15000 });
			await wait(450);

			for (const theme of ["light", "dark"]) {
				await applyTheme(page, theme);
				await saveShot(page, `tablet-handoff-overlay-tablet-${theme}.png`);
			}

			await ctx.close();
		}

		logInfo("=== F6 DOM GEOMETRY VERIFICATION ===");
		logInfo(JSON.stringify(reports, null, 2));
	} finally {
		await browser.close();
		await viteServer.stop();
	}
}

run().catch((err) => {
	logErr(`[F6-PROOFS] Fatal error: ${err instanceof Error ? err.stack ?? err.message : String(err)}`);
	process.exit(1);
});
