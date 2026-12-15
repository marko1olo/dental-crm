#!/usr/bin/env node
import { spawn, spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { launchProofBrowser } from "./lib/visualProofEngine.mjs";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export const SOAK_THRESHOLDS = Object.freeze({
	MAX_HEAP_GROWTH_MB: 35,
	MAX_DETACHED_DOM: 250,
	MAX_OBJECT_URL_LEAKS: 0,
	MAX_PAGE_ERRORS: 0,
});

function makeUuidV7() {
	const ms = BigInt(Date.now());
	const rand = crypto.randomBytes(10);
	const b = Buffer.alloc(16);
	b[0] = Number((ms >> 40n) & 0xffn);
	b[1] = Number((ms >> 32n) & 0xffn);
	b[2] = Number((ms >> 24n) & 0xffn);
	b[3] = Number((ms >> 16n) & 0xffn);
	b[4] = Number((ms >> 8n) & 0xffn);
	b[5] = Number(ms & 0xffn);
	b[6] = 0x70 | (rand[0] & 0x0f);
	b[7] = rand[1];
	b[8] = 0x80 | (rand[2] & 0x3f);
	rand.copy(b, 9, 3, 10);
	const hex = b.toString("hex");
	return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

export function evaluateSoakThresholds(metrics, thresholds = SOAK_THRESHOLDS) {
	const violations = [];
	if (metrics.heapGrowthMb > thresholds.MAX_HEAP_GROWTH_MB) {
		violations.push(
			`JSHeapGrowth ${metrics.heapGrowthMb.toFixed(2)} MB exceeds ${thresholds.MAX_HEAP_GROWTH_MB} MB`,
		);
	}
	if (metrics.detachedDomCount > thresholds.MAX_DETACHED_DOM) {
		violations.push(
			`Detached DOM ${metrics.detachedDomCount} exceeds ${thresholds.MAX_DETACHED_DOM}`,
		);
	}
	if (metrics.objectUrlLeaks > thresholds.MAX_OBJECT_URL_LEAKS) {
		violations.push(
			`ObjectURL leaks ${metrics.objectUrlLeaks} exceeds ${thresholds.MAX_OBJECT_URL_LEAKS}`,
		);
	}
	if ((metrics.pageErrors?.length ?? 0) > thresholds.MAX_PAGE_ERRORS) {
		violations.push(
			`Page errors ${metrics.pageErrors.length} exceeds ${thresholds.MAX_PAGE_ERRORS}`,
		);
	}
	return {
		ok: violations.length === 0,
		violations,
	};
}

async function provisionLiveShiftSession(apiBase) {
	const email = `soak-shift-${Date.now()}-${Math.random().toString(16).slice(2, 6)}@dente.local`;
	const password = "SoakAuditPassword123!";
	const ownerPin = "123456";

	const initRes = await fetch(`${apiBase}/api/auth/setup/init`, {
		method: "POST",
		headers: { "Content-Type": "application/json", "Idempotency-Key": makeUuidV7() },
		body: JSON.stringify({
			clinicName: "Клиника ДЕНТЕ Soak",
			email,
			password,
			ownerName: "Орлов Алексей Викторович",
			ownerPin,
		}),
	});
	if (!initRes.ok) {
		throw new Error(`setup/init failed (${initRes.status}): ${await initRes.text()}`);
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

	const headers = {
		"Content-Type": "application/json",
		Authorization: `Bearer ${unlockData.staffToken || initData.clinicToken}`,
		"x-dente-clinic-token": initData.clinicToken,
		"x-dente-staff-token": unlockData.staffToken,
		"Idempotency-Key": makeUuidV7(),
	};

	await fetch(`${apiBase}/api/onboarding/v2/my-progress`, {
		method: "PATCH",
		headers: { ...headers, "Idempotency-Key": makeUuidV7() },
		body: JSON.stringify({ status: "completed" }),
	}).catch((err) => {
		console.warn("[soak-shift] onboarding progress update skipped:", err?.message ?? err);
	});

	const patientIds = [];
	const patientsSeed = [
		{ fullName: "Воронова Елена Павловна", phone: "+7 (916) 442-18-90", birthDate: "1989-05-14" },
		{ fullName: "Соколов Дмитрий Андреевич", phone: "+7 (916) 510-22-11", birthDate: "1985-09-02" },
	];
	for (const p of patientsSeed) {
		const pRes = await fetch(`${apiBase}/api/patients`, {
			method: "POST",
			headers: { ...headers, "Idempotency-Key": makeUuidV7() },
			body: JSON.stringify(p),
		});
		if (pRes.ok) {
			const pJson = await pRes.json();
			const id = (pJson?.data ?? pJson)?.id;
			if (id) patientIds.push(id);
		}
	}

	return {
		clinicToken: initData.clinicToken,
		staffToken: unlockData.staffToken,
		organizationId: initData.organizationId,
		ownerUserId: initData.ownerUserId,
		patientIds,
	};
}

async function measureDetachedDom(cdp) {
	const proto = await cdp.send("Runtime.evaluate", {
		expression: "HTMLElement.prototype",
		returnByValue: false,
	});
	const group = await cdp.send("Runtime.queryObjects", {
		prototypeObjectId: proto.result.objectId,
	});
	const res = await cdp.send("Runtime.callFunctionOn", {
		objectId: group.objects.objectId,
		functionDeclaration:
			"function() { var c = 0; for (var i = 0; i < this.length; i++) { if (this[i] && !this[i].isConnected) c++; } return c; }",
		returnByValue: true,
	});
	await cdp.send("Runtime.releaseObject", { objectId: proto.result.objectId }).catch(() => {});
	await cdp.send("Runtime.releaseObject", { objectId: group.objects.objectId }).catch(() => {});
	return Number(res?.result?.value ?? 0);
}

async function collectGcAndSnapshot(cdp, page) {
	await cdp.send("HeapProfiler.collectGarbage");
	await page.waitForTimeout(80);
	await cdp.send("HeapProfiler.collectGarbage");
	await page.waitForTimeout(40);
	const metricsRes = await cdp.send("Performance.getMetrics");
	const metricsMap = new Map(metricsRes.metrics.map((m) => [m.name, m.value]));
	const jsHeapBytes = Number(metricsMap.get("JSHeapUsedSize") ?? 0);
	const detachedDomCount = await measureDetachedDom(cdp);
	const objectUrlStats = await page.evaluate(() => {
		const tracker = window.__denteSoakObjectUrlTracker;
		return tracker
			? {
					active: tracker.active.size,
					created: tracker.created,
					revoked: tracker.revoked,
				}
			: { active: 0, created: 0, revoked: 0 };
	});
	return { jsHeapBytes, detachedDomCount, objectUrlStats };
}

async function isHttpReady(url) {
	try {
		const res = await fetch(url, { signal: AbortSignal.timeout(1500) });
		return res.ok;
	} catch {
		return false;
	}
}

async function waitForHttpReady(url, label, timeoutMs = 45000) {
	const deadline = Date.now() + timeoutMs;
	while (Date.now() < deadline) {
		if (await isHttpReady(url)) return;
		await new Promise((r) => setTimeout(r, 400));
	}
	throw new Error(`${label} did not become ready at ${url} within ${timeoutMs}ms`);
}

function stopChildTree(child) {
	if (!child || child.killed || child.pid === undefined) return;
	if (process.platform === "win32") {
		spawnSync("taskkill", ["/PID", String(child.pid), "/T", "/F"], { stdio: "ignore" });
	} else {
		child.kill("SIGTERM");
	}
}

async function ensureServersForSoak(apiBase, appBase) {
	const rootDir = path.resolve(__dirname, "..");
	const spawned = [];
	const cleanup = () => {
		for (const child of spawned) {
			stopChildTree(child);
		}
	};

	try {
		const apiReady = await isHttpReady(`${apiBase}/api/health`);
		if (!apiReady) {
			const apiPort = new URL(apiBase).port || "4100";
			const distServer = path.join(rootDir, "apps", "api", "dist", "server.js");
			const apiArgs = fs.existsSync(distServer)
				? ["--max-old-space-size=1536", distServer]
				: [
						"--max-old-space-size=1536",
						path.join(rootDir, "node_modules", "tsx", "dist", "cli.mjs"),
						"src/server.ts",
					];
			const apiChild = spawn(process.execPath, apiArgs, {
				cwd: path.join(rootDir, "apps", "api"),
				env: {
					...process.env,
					NODE_ENV: process.env.NODE_ENV || "development",
					PORT: apiPort,
				},
				stdio: "ignore",
			});
			spawned.push(apiChild);
			await waitForHttpReady(`${apiBase}/api/health`, "API server", 45000);
		}

		const appReady = await isHttpReady(appBase);
		if (!appReady) {
			const appPort = new URL(appBase).port || "5173";
			const viteChild = spawn(
				process.execPath,
				[
					"--max-old-space-size=2048",
					path.join(rootDir, "node_modules", "vite", "bin", "vite.js"),
					"--host",
					"127.0.0.1",
					"--port",
					appPort,
				],
				{
					cwd: path.join(rootDir, "apps", "web"),
					env: { ...process.env, DENTAL_API_PROXY_TARGET: apiBase },
					stdio: "ignore",
				},
			);
			spawned.push(viteChild);
			await waitForHttpReady(appBase, "Vite web server", 45000);
		}

		return cleanup;
	} catch (err) {
		cleanup();
		throw err;
	}
}

async function runSoak() {
	const args = process.argv.slice(2);
	const cyclesArg = args.find((a) => a.startsWith("--cycles="));
	const cycles = cyclesArg ? Math.max(2, Number.parseInt(cyclesArg.split("=")[1], 10)) : 8;
	const apiBase = process.env.API_BASE || "http://127.0.0.1:4100";
	const appBase = process.env.APP_BASE || "http://127.0.0.1:5173";

	const cleanupServers = await ensureServersForSoak(apiBase, appBase);
	let browser = null;
	const pageErrors = [];

	try {
		const session = await provisionLiveShiftSession(apiBase);
		browser = await launchProofBrowser({ headless: true });
		const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
		await context.addInitScript(
			({ cToken, sToken, orgId, ownerId, patientId }) => {
				localStorage.setItem("dente_organization_id", orgId);
				localStorage.setItem("dente_clinic_token", cToken);
				localStorage.setItem("dente_staff_token", sToken);
				localStorage.setItem("dente_active_session_token", sToken);
				localStorage.setItem("dente_user_id", ownerId);
				localStorage.setItem("dente_user_name", "Орлов Алексей Викторович");
				localStorage.setItem("dente_user_role", "owner");
				localStorage.setItem("dente_role", "owner");
				localStorage.setItem("dente_perspective", "owner");
				if (patientId) localStorage.setItem("dente_active_patient_id", patientId);
				localStorage.setItem("dente_onboarding_completed", "true");
				localStorage.setItem("dente_tour_completed", "true");
				localStorage.setItem("dente_tour_dismissed", "true");
				localStorage.setItem("dente_guide_tour_dismissed_v2", "true");
				localStorage.setItem("dental-crm:onboarding:v1", JSON.stringify({ dismissed: true, step: "done", completed: true }));
				document.cookie = `dente_clinic_token=${encodeURIComponent(cToken)}; path=/; max-age=3600`;
				document.cookie = `dente_staff_token=${encodeURIComponent(sToken)}; path=/; max-age=3600`;

				const active = new Set();
				const origCreate = URL.createObjectURL.bind(URL);
				const origRevoke = URL.revokeObjectURL.bind(URL);
				window.__denteSoakObjectUrlTracker = { active, created: 0, revoked: 0 };
				URL.createObjectURL = function patchedCreateObjectUrl(obj) {
					const u = origCreate(obj);
					active.add(u);
					window.__denteSoakObjectUrlTracker.created += 1;
					return u;
				};
				URL.revokeObjectURL = function patchedRevokeObjectUrl(u) {
					active.delete(u);
					window.__denteSoakObjectUrlTracker.revoked += 1;
					return origRevoke(u);
				};
			},
			{
				cToken: session.clinicToken,
				sToken: session.staffToken,
				orgId: session.organizationId,
				ownerId: session.ownerUserId,
				patientId: session.patientIds[0] ?? "",
			},
		);

		const page = await context.newPage();
		const consoleErrors = [];
		page.on("pageerror", (err) => {
			pageErrors.push(err.message);
		});
		page.on("console", (msg) => {
			if (msg.type() === "error") consoleErrors.push(msg.text());
		});

		const cdp = await context.newCDPSession(page);
		await cdp.send("Performance.enable");
		await cdp.send("HeapProfiler.enable");

		await page.goto(`${appBase}/#shift`, { waitUntil: "domcontentloaded", timeout: 45000 });
		try {
			await page.waitForSelector("section.workspace, main", { timeout: 25000 });
		} catch (waitErr) {
			const diag = await page.evaluate(() => ({
				url: window.location.href,
				htmlLen: document.body?.innerHTML?.length ?? 0,
				textPreview: (document.body?.innerText ?? "").slice(0, 400),
				hasViteErrorOverlay: Boolean(document.querySelector("vite-error-overlay")),
			})).catch(() => ({}));
			console.error("[soak:shift] Selector wait failed:", JSON.stringify({ diag, pageErrors, consoleErrors: consoleErrors.slice(0, 5) }));
			throw waitErr;
		}
		await page.waitForTimeout(600);

		// Warmup pass across views so lazy module imports stabilize before baseline heap
		const routeCycle = ["schedule", "patients", "imaging", "visit", "finance", "documents", "shift"];
		for (const view of routeCycle) {
			const link = page.locator(`nav a[href="#${view}"]`).first();
			if ((await link.count()) > 0) {
				await link.click();
			} else {
				await page.evaluate((v) => {
					window.location.hash = `#${v}`;
				}, view);
			}
			await page.waitForTimeout(180);
		}

		// Verify RU-layout physical event.code (Ctrl+KeyK) opens Omnibar & Escape LIFO closes it cleanly
		await page.evaluate(() => {
			window.dispatchEvent(
				new KeyboardEvent("keydown", {
					key: "л",
					code: "KeyK",
					ctrlKey: true,
					bubbles: true,
					cancelable: true,
				}),
			);
		});
		await page.waitForTimeout(120);
		const omnibarVisible = (await page.locator('[data-testid="global-omnibar-input"], input[placeholder*="Поиск"]').count()) > 0;
		await page.evaluate(() => {
			window.dispatchEvent(
				new KeyboardEvent("keydown", {
					key: "Escape",
					code: "Escape",
					bubbles: true,
					cancelable: true,
				}),
			);
		});
		await page.waitForTimeout(100);

		const baseline = await collectGcAndSnapshot(cdp, page);

		// Accelerated 12-hour shift soak cycles: switch views, switch patients, open/close Omnibar & Help drawer via Esc
		const startedAt = Date.now();
		for (let i = 0; i < cycles; i += 1) {
			const view = routeCycle[i % routeCycle.length];
			const link = page.locator(`nav a[href="#${view}"]`).first();
			if ((await link.count()) > 0) {
				await link.click();
			} else {
				await page.evaluate((v) => {
					window.location.hash = `#${v}`;
				}, view);
			}
			await page.waitForTimeout(100);

			if (session.patientIds.length > 0) {
				const nextPid = session.patientIds[i % session.patientIds.length];
				await page.evaluate((pid) => {
					localStorage.setItem("dente_active_patient_id", pid);
					window.dispatchEvent(new CustomEvent("dente:patient-switch", { detail: { patientId: pid } }));
				}, nextPid);
			}

			// Open Omnibar via RU KeyK and close via Escape
			await page.evaluate(() => {
				window.dispatchEvent(
					new KeyboardEvent("keydown", {
						key: "л",
						code: "KeyK",
						ctrlKey: true,
						bubbles: true,
						cancelable: true,
					}),
				);
			});
			await page.waitForTimeout(60);
			await page.keyboard.press("Escape");
			await page.waitForTimeout(60);

			// Open Help drawer via F1 and close via Escape
			await page.keyboard.press("F1");
			await page.waitForTimeout(60);
			await page.keyboard.press("Escape");
			await page.waitForTimeout(60);
		}
		const durationMs = Date.now() - startedAt;

		const finalSnap = await collectGcAndSnapshot(cdp, page);
		const heapGrowthMb = Number(
			((finalSnap.jsHeapBytes - baseline.jsHeapBytes) / (1024 * 1024)).toFixed(2),
		);
		const report = {
			cycles,
			durationMs,
			omnibarCodeCheck: omnibarVisible,
			baselineHeapMb: Number((baseline.jsHeapBytes / (1024 * 1024)).toFixed(2)),
			finalHeapMb: Number((finalSnap.jsHeapBytes / (1024 * 1024)).toFixed(2)),
			heapGrowthMb,
			detachedDomCount: finalSnap.detachedDomCount,
			objectUrlLeaks: finalSnap.objectUrlStats.active,
			objectUrlCreated: finalSnap.objectUrlStats.created,
			objectUrlRevoked: finalSnap.objectUrlStats.revoked,
			pageErrors,
		};

		const verdict = evaluateSoakThresholds(report);
		console.log(`[soak:shift] ${JSON.stringify(report)}`);
		if (!verdict.ok) {
			for (const v of verdict.violations) {
				console.error(`[soak:shift] FAIL: ${v}`);
			}
			process.exitCode = 1;
		}
	} finally {
		if (browser) {
			await browser.close();
		}
		cleanupServers();
	}
}

const isEntryRun =
	process.argv[1] &&
	path.resolve(process.argv[1]) === path.resolve(__filename);
if (isEntryRun) {
	runSoak().catch((err) => {
		console.error("[soak:shift] Fatal error:", err);
		process.exitCode = 1;
	});
}
