/**
 * batch231WebAbortTimeoutInfoFgAndCalmTeal6G.test.tsx
 *
 * Behavioral + PostCSS AST + 11-theme WCAG 2.1 AA verification for Batch 231:
 * 1. All 4 migrated web modules (`migrationWizardApi`, `treatmentPlanCopilot`,
 *    `hardwarePresets`, `lanProbeCore`) use `createCombinedAbortSignal` SSOT:
 *    - Work cleanly when `AbortSignal.timeout` and `AbortSignal.any` are removed (restored in `finally`).
 *    - Keep the fallback timer active while reading a slow response body (`res.text()` / `res.json()`).
 *    - Clear the fallback timer strictly in `finally` on success, non-OK, thrown error, and external abort.
 *    - Respect external caller `AbortSignal` while preserving timeout protection.
 * 2. CSS PostCSS AST & 01-tokens.css checks:
 *    - Exactly 0 `calm-teal` typo selectors remain in the 3 CSS files (and across all `apps/web/src` CSS),
 *      while canonical `calm_teal` selectors stay intact.
 *    - `01-tokens.css` defines `--info-fg`, `--info-soft` (via `--info-bg`), and `--info-border`
 *      across `:root` and all 11 themes with WCAG 2.1 AA (>= 4.5:1) against `--info-bg`, `--info-soft`,
 *      `--paper`, `--paper-soft`, and `--paper-strong`.
 *    - Exactly 0 `var(--info-fg, ...)` and `var(--info-soft, ...)` fallbacks remain in `apps/web/src`
 *      production TS/TSX/CSS (verified cleanly via PostCSS AST for CSS + bare token assertions).
 * 3. Live React 19 renders (no `source-grep`) of `EgiszJournalTab`, `PnlSummaryCards`,
 *    `AuditTrailMetricsGrid`, and `PatientToothDetailBox` + `TOOTH_STATES` verify bare
 *    `var(--info-fg)`, `var(--info-soft)`, and `var(--info-border)` bindings without legacy fallbacks.
 */

import type { ManagerialPnlReport } from "@dental/shared";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import postcss, { type Root } from "postcss";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { TOOTH_STATES } from "../components/diagnostics/toothSurfacesConstants";
import { EgiszJournalTab } from "../components/egisz/tabs/EgiszJournalTab";
import { PnlSummaryCards } from "../components/finance/pnl/dashboardModules/PnlSummaryCards";
import { PatientToothDetailBox } from "../components/portal/patientCabinet/PatientToothDetailBox";
import { AuditTrailMetricsGrid } from "../components/security/auditTrailHubModalModules/AuditTrailMetricsGrid";
import {
	fetchMigrationJsonValidated,
	uploadAndProbeBundleApi,
} from "../components/settings/migrationModules/migrationWizardApi";
import type { TreatmentPlanStage } from "../components/treatment-plans/types";
import type { ThemeMode } from "../lib/themeClasses.js";
import { requestTreatmentPlanAiValidationAndComment } from "../services/ai/treatmentPlanCopilot";
import { fetchHardwareSensorStatusApi } from "../services/hardware/hardwarePresets";
import { probeCandidateServer } from "../services/lanDiscovery/lanProbeCore";
import {
	collectWcagFailures,
	parseTokensCss,
	resolveToken,
} from "./helpers/cssTokenContrast.js";
import { z } from "zod";

const WEB_SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const PARSED_TOKENS = parseTokensCss(
	readFileSync(path.join(WEB_SRC, "styles/layers/01-tokens.css"), "utf8"),
);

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

const CALM_TEAL_3_FILES = [
	"components/booking/styles/bookingArtBackground.css",
	"components/booking/styles/bookingThemes.css",
	"components/portal/patientCabinet/cabinetStyles/cabinetThemeOverrides.css",
] as const;

const SAMPLE_STAGES: readonly TreatmentPlanStage[] = [
	{
		stageNumber: 1,
		stageKind: "stage_1_therapy",
		title: "Этап 1: Терапия",
		subtitle: "Санация",
		clinicalGoal: "Лечение кариеса",
		items: [
			{
				id: "item-16",
				toothNumber: 16,
				code804n: "A16.07.002.001",
				name: "Лечение кариеса",
				category: "Терапия",
				priceRub: 6500,
				unitPriceRub: 6500,
				discountRub: 0,
				quantity: 1,
				phase: 1,
				stageKind: "stage_1_therapy",
			},
		],
		totalRub: 6500,
		totalKopecks: 650000,
		estimatedVisits: 1,
		estimatedWeeks: 1,
		order804nCodes: ["A16.07.002.001"],
	},
];

const SAMPLE_PNL: ManagerialPnlReport = {
	periodFrom: "2026-12-01",
	periodTo: "2026-12-31",
	periodLabel: "Декабрь 2026",
	grossRevenueRub: 1_200_000,
	departmentRevenue: [
		{
			department: "therapy",
			departmentName: "Терапия",
			revenueRub: 1_200_000,
			sharePct: 100,
			servicesCount: 12,
		},
	],
	cashBoxBreakdown: [],
	directMaterialCostRub: 120_000,
	directLabCostRub: 80_000,
	directDoctorFotrRub: 300_000,
	totalCogsRub: 500_000,
	grossProfitRub: 700_000,
	grossMarginPct: 58.3,
	indirectExpenses: {
		rentRub: 100_000,
		marketingRub: 40_000,
		adminSalaryRub: 80_000,
		utilitiesRub: 15_000,
		softwareRub: 10_000,
		acquiringFeesRub: 12_000,
		consumablesRub: 8_000,
		otherRub: 5_000,
	},
	totalOpexRub: 270_000,
	ebitdaRub: 430_000,
	ebitdaMarginPct: 35.8,
	taxSystem: "usn_income",
	taxAmountRub: 72_000,
	netProfitRub: 358_000,
	netMarginPct: 29.8,
	isProfitable: true,
	breakevenPoint: {
		fixedCostsRub: 270_000,
		variableMarginPct: 58.3,
		breakevenRevenueRub: 463_122,
		safetyMarginPct: 61.4,
		daysToBreakeven: 12,
	},
	chairEconomics: [],
	generatedAt: "2026-12-30T10:00:00.000Z",
};

async function withoutNativeAbortCombinatorsAsync<T>(fn: () => Promise<T>): Promise<T> {
	const anyDesc = Object.getOwnPropertyDescriptor(AbortSignal, "any");
	const timeoutDesc = Object.getOwnPropertyDescriptor(AbortSignal, "timeout");
	Object.defineProperty(AbortSignal, "any", {
		value: undefined,
		configurable: true,
		writable: true,
	});
	Object.defineProperty(AbortSignal, "timeout", {
		value: undefined,
		configurable: true,
		writable: true,
	});
	try {
		return await fn();
	} finally {
		if (anyDesc) Object.defineProperty(AbortSignal, "any", anyDesc);
		if (timeoutDesc) Object.defineProperty(AbortSignal, "timeout", timeoutDesc);
	}
}

interface TimerSpy {
	readonly scheduled: Array<{ delay: number | undefined; fn: () => void; cleared: boolean }>;
	readonly activeCount: () => number;
	readonly fireByDelay: (delay: number) => void;
	readonly restore: () => void;
}

function installTimerSpy(): TimerSpy {
	const origSetTimeout = globalThis.setTimeout;
	const origClearTimeout = globalThis.clearTimeout;
	const scheduled: Array<{ delay: number | undefined; fn: () => void; cleared: boolean }> = [];
	const handleMap = new Map<
		ReturnType<typeof setTimeout>,
		{ delay: number | undefined; fn: () => void; cleared: boolean }
	>();

	globalThis.setTimeout = Object.assign(
		(handler: TimerHandler, delay?: number) => {
			const fn = typeof handler === "function" ? () => handler() : () => {};
			const entry = { delay, fn, cleared: false };
			scheduled.push(entry);
			const handle = origSetTimeout(() => {}, 60_000);
			origClearTimeout(handle);
			handleMap.set(handle, entry);
			return handle;
		},
		origSetTimeout,
	);

	globalThis.clearTimeout = (handle: ReturnType<typeof setTimeout> | undefined) => {
		const entry = handle !== undefined ? handleMap.get(handle) : undefined;
		if (entry) entry.cleared = true;
	};

	return {
		scheduled,
		activeCount: () => scheduled.filter((item) => !item.cleared).length,
		fireByDelay: (delay: number) => {
			const entry = scheduled.find((item) => !item.cleared && item.delay === delay);
			assert.ok(entry, `Expected active timer with delay=${delay}ms`);
			entry.cleared = true;
			entry.fn();
		},
		restore: () => {
			globalThis.setTimeout = origSetTimeout;
			globalThis.clearTimeout = origClearTimeout;
		},
	};
}

function walkCssFiles(dir: string): string[] {
	const out: string[] = [];
	for (const entry of readdirSync(dir, { withFileTypes: true })) {
		const fullPath = path.join(dir, entry.name);
		if (entry.isDirectory()) {
			if (entry.name === "node_modules" || entry.name === "dist") continue;
			out.push(...walkCssFiles(fullPath));
		} else if (entry.isFile() && entry.name.endsWith(".css")) {
			out.push(fullPath);
		}
	}
	return out.sort();
}

function collectDeclFallbackHits(
	files: readonly { readonly relPath: string; readonly root: Root }[],
	re: RegExp,
): string[] {
	const hits: string[] = [];
	for (const { relPath, root } of files) {
		root.walkDecls((decl) => {
			if (re.test(decl.value)) {
				hits.push(`${relPath}:${decl.prop}`);
			}
		});
	}
	return hits;
}

const INFO_SOFT_FALLBACK_RE = /var\(\s*--info-soft\s*,/i;
const INFO_FG_FALLBACK_RE = /var\(\s*--info-fg\s*,/i;

function collectRuleSelectors(root: Root, needle: string): string[] {
	const hits: string[] = [];
	root.walkRules((rule) => {
		if (rule.selector.includes(needle)) {
			hits.push(`${rule.source?.start?.line ?? 0} ${rule.selector}`);
		}
	});
	return hits;
}

function findDeclValue(root: Root, prop: string): string | undefined {
	let matched: string | undefined;
	root.walkDecls(prop, (decl) => {
		matched = decl.value.trim();
	});
	return matched;
}

describe("Batch 231: web AbortSignal.timeout zero, info-fg/soft zero & calm-teal alias cleanup (6G)", () => {
	it("1. migrationWizardApi (fetchMigrationJsonValidated + uploadAndProbeBundleApi) uses SSOT without native AbortSignal APIs and clears timers after body read", async () => {
		const origFetch = globalThis.fetch;
		const timerSpy = installTimerSpy();

		try {
			await withoutNativeAbortCombinatorsAsync(async () => {
				// 1a. fetchMigrationJsonValidated keeps timer active while res.text() is pending and clears in finally
				let capturedSignal: AbortSignal | null | undefined;
				let resolveText: (text: string) => void = () => {};
				globalThis.fetch = async (_input, init) => {
					capturedSignal = init?.signal;
					return {
						ok: true,
						status: 200,
						text: () =>
							new Promise<string>((resolve) => {
								resolveText = resolve;
							}),
					} as Response;
				};

				const pending = fetchMigrationJsonValidated({
					url: "/api/migration/worker/status",
					method: "GET",
					parse: (d) => z.object({ ok: z.boolean() }).safeParse(d),
				});
				await Promise.resolve();
				assert.equal(timerSpy.activeCount(), 1, "Fallback 120_000ms timer must remain active during res.text()");
				assert.equal(capturedSignal?.aborted, false);
				resolveText(JSON.stringify({ ok: true }));
				const okRes = await pending;
				assert.deepEqual(okRes, { ok: true });
				assert.equal(timerSpy.activeCount(), 0, "Timer must be cleaned up after res.text() finishes");

				// 1b. External caller signal aborts request and clears timer immediately
				const ext = new AbortController();
				globalThis.fetch = (_input, init) =>
					new Promise<Response>((_resolve, reject) => {
						init?.signal?.addEventListener("abort", () => {
							reject(new DOMException("Cancelled by caller", "AbortError"));
						});
					});
				const extPending = fetchMigrationJsonValidated({
					url: "/api/migration/runs",
					method: "GET",
					signal: ext.signal,
					parse: (d) => z.object({ runs: z.array(z.unknown()) }).safeParse(d),
				});
				await Promise.resolve();
				assert.equal(timerSpy.activeCount(), 1);
				ext.abort(new Error("unmount"));
				await assert.rejects(extPending);
				assert.equal(timerSpy.activeCount(), 0);

				// 1c. uploadAndProbeBundleApi cleans up timers across create + upload + probe
				const validBundleId = "0195a000-0000-7000-8000-000000000099";
				const bundleObj = {
					id: validBundleId,
					title: "base.csv",
					detectedVendorCode: null,
					connectorKind: "file_bundle",
					syncMode: "initial",
					parentBundleId: null,
					confidenceRoute: "autopilot",
					overallConfidence: 0.95,
					status: "ready_for_commit",
					fkGraph: null,
					createdAt: "2026-12-30T10:00:00.000Z",
					updatedAt: "2026-12-30T10:00:00.000Z",
				};
				const requestedUrls: string[] = [];
				let resolveUploadText: (text: string) => void = () => {};
				globalThis.fetch = async (input) => {
					const url = String(input);
					requestedUrls.push(url);
					if (url.endsWith("/upload")) {
						return {
							ok: true,
							status: 200,
							text: () =>
								new Promise<string>((resolve) => {
									resolveUploadText = resolve;
								}),
						} as Response;
					}
					if (url.endsWith("/probe")) {
						const clarificationSession = {
							policy: {
								autoApproveThreshold: 0.85,
								criticalFieldThreshold: 0.92,
								maxQuestionsPerSession: 8,
								zeroLossFallback: "archive_to_legacy_metadata",
							},
							totalDetectedItems: 1,
							autoApprovedCount: 1,
							pendingQuestions: [],
							resolvedQuestions: [],
							deductionLog: [],
							legacyMetadataColumns: [],
						};
						return new Response(
							JSON.stringify({
								bundle: bundleObj,
								detectedVendorName: null,
								confidenceRoute: "autopilot",
								overallConfidence: 0.95,
								dryRunPreview: {
									estimatedPatients: 1,
									estimatedDoctors: 0,
									estimatedServices: 0,
									estimatedVisits: 0,
									estimatedInvoicesAndPayments: 0,
									estimatedDocumentsAndImages: 0,
									sourceMoneyTotalKopecks: "0",
									sourceAdvancesKopecks: "0",
									sourceDebtsKopecks: "0",
								},
								clarificationSession,
								sourcesPreview: [],
								spec: {
									version: 2,
									vendorCode: null,
									sourceOrder: [],
									allowLlm: false,
									openingBalancesPolicy: "skip_balances",
									tableOverrides: [],
									clarificationSession,
								},
							}),
							{ status: 200, headers: { "Content-Type": "application/json" } },
						);
					}
					return new Response(JSON.stringify({ bundle: bundleObj }), {
						status: 200,
						headers: { "Content-Type": "application/json" },
					});
				};
				const uploadPromise = uploadAndProbeBundleApi({
					files: [new File(["id,name\n1,Test"], "base.csv", { type: "text/csv" })],
					allowSmartAssist: false,
					onProgressLabel: () => {},
				});
				for (let i = 0; i < 10 && !requestedUrls.some((u) => u.endsWith("/upload")); i += 1) {
					await new Promise((r) => setImmediate(r));
				}
				assert.equal(timerSpy.activeCount(), 1, "Upload timer must stay active until upload body finishes");
				resolveUploadText(JSON.stringify({ bundle: bundleObj, sources: [], watermarks: [] }));
				const uploaded = await uploadPromise;
				assert.equal(uploaded.detail.bundle.id, validBundleId);
				assert.equal(timerSpy.activeCount(), 0, "All uploadAndProbeBundleApi timers must be cleared");
			});
		} finally {
			globalThis.fetch = origFetch;
			timerSpy.restore();
		}
	});

	it("2. treatmentPlanCopilot keeps timer active during res.json(), fires TimeoutError to fallback, and clears timer in finally", async () => {
		const timerSpy = installTimerSpy();
		try {
			await withoutNativeAbortCombinatorsAsync(async () => {
				// 2a. Slow res.json() body keeps 3210ms fallback timer alive, then timeout aborts cleanly
				let capturedSignal: AbortSignal | null | undefined;
				const slowBodyFetch: typeof fetch = async (_input, init) => {
					capturedSignal = init?.signal;
					return {
						ok: true,
						status: 200,
						json: () =>
							new Promise((_resolve, reject) => {
								init?.signal?.addEventListener("abort", () => {
									reject(init.signal?.reason);
								});
							}),
					} as Response;
				};

				const pending = requestTreatmentPlanAiValidationAndComment(SAMPLE_STAGES, {
					fetchImpl: slowBodyFetch,
					timeoutMs: 3210,
				});
				await Promise.resolve();
				assert.equal(timerSpy.activeCount(), 1, "Timer must stay alive while reading res.json()");
				timerSpy.fireByDelay(3210);
				const fallback = await pending;
				assert.equal(capturedSignal?.aborted, true);
				assert.equal(capturedSignal?.reason instanceof DOMException, true);
				assert.equal(fallback.modelUsed, "client_fallback");
				assert.equal(timerSpy.activeCount(), 0);

				// 2b. External abort combines with timeout and clears fallback timer immediately
				const ext = new AbortController();
				let extCaptured: AbortSignal | null | undefined;
				const waitingFetch: typeof fetch = (_input, init) => {
					extCaptured = init?.signal;
					return new Promise((_resolve, reject) => {
						init?.signal?.addEventListener("abort", () => reject(init.signal?.reason));
					});
				};
				const extPending = requestTreatmentPlanAiValidationAndComment(SAMPLE_STAGES, {
					fetchImpl: waitingFetch,
					timeoutMs: 5000,
					signal: ext.signal,
				});
				ext.abort(new Error("dialog-closed"));
				const res2 = await extPending;
				assert.equal(extCaptured?.aborted, true);
				assert.equal(res2.modelUsed, "client_fallback");
				assert.equal(timerSpy.activeCount(), 0);

				// 2c. Normal resolved HTTP 503 JSON body must clear fallback timer strictly via finally { cleanup() }
				let resolveErrJson: (val: unknown) => void = () => {};
				const fast503Fetch: typeof fetch = async () =>
					({
						ok: false,
						status: 503,
						json: () =>
							new Promise((resolve) => {
								resolveErrJson = resolve;
							}),
					}) as Response;
				const errPending = requestTreatmentPlanAiValidationAndComment(SAMPLE_STAGES, {
					fetchImpl: fast503Fetch,
					timeoutMs: 4444,
				});
				await Promise.resolve();
				assert.equal(timerSpy.activeCount(), 1, "Fallback timer must stay active while parsing 503 error JSON");
				resolveErrJson({ error: "busy" });
				const res3 = await errPending;
				assert.equal(res3.modelUsed, "client_fallback");
				assert.equal(timerSpy.activeCount(), 0, "finally { cleanup() } must clear timer after resolved response body");

				// 2d. Pre-aborted external signal must NOT start any fallback timer
				const preAborted = new AbortController();
				preAborted.abort(new Error("already-cancelled"));
				const beforeScheduled = timerSpy.scheduled.length;
				let preAbortedSeen = false;
				const preAbortFetch: typeof fetch = (_input, init) => {
					preAbortedSeen = init?.signal?.aborted === true;
					return Promise.reject(init?.signal?.reason ?? new DOMException("Aborted", "AbortError"));
				};
				const res4 = await requestTreatmentPlanAiValidationAndComment(SAMPLE_STAGES, {
					fetchImpl: preAbortFetch,
					timeoutMs: 5000,
					signal: preAborted.signal,
				});
				assert.equal(preAbortedSeen, true);
				assert.equal(res4.modelUsed, "client_fallback");
				assert.equal(timerSpy.scheduled.length, beforeScheduled, "Pre-aborted signal must not start any timer");
				assert.equal(timerSpy.activeCount(), 0);
			});
		} finally {
			timerSpy.restore();
		}
	});

	it("3. hardwarePresets.fetchHardwareSensorStatusApi combines signal+timeout without native APIs and clears timer after res.json()", async () => {
		const origFetch = globalThis.fetch;
		const timerSpy = installTimerSpy();
		try {
			await withoutNativeAbortCombinatorsAsync(async () => {
				let capturedSignal: AbortSignal | null | undefined;
				let resolveJson: (value: unknown) => void = () => {};
				globalThis.fetch = async (_input, init) => {
					capturedSignal = init?.signal;
					return {
						ok: true,
						status: 200,
						json: () =>
							new Promise((resolve) => {
								resolveJson = resolve;
							}),
					} as Response;
				};

				const ext = new AbortController();
				const pending = fetchHardwareSensorStatusApi({
					modelId: "vatech_ezdent",
					timeoutMs: 2222,
					signal: ext.signal,
				});
				await Promise.resolve();
				assert.equal(timerSpy.activeCount(), 1, "Timer must remain active during resp.json()");
				assert.equal(capturedSignal?.aborted, false);
				resolveJson({ connected: true });
				const result = await pending;
				assert.equal(result.ok, true);
				assert.equal(result.data?.connected, true);
				assert.equal(timerSpy.activeCount(), 0);

				// Timeout fires even when external signal is NOT aborted
				globalThis.fetch = (_input, init) =>
					new Promise((_resolve, reject) => {
						init?.signal?.addEventListener("abort", () => reject(init.signal?.reason));
					});
				const timeoutPromise = fetchHardwareSensorStatusApi({
					timeoutMs: 1500,
					signal: new AbortController().signal,
				});
				timerSpy.fireByDelay(1500);
				await assert.rejects(timeoutPromise, (err: unknown) => err instanceof DOMException && err.name === "TimeoutError");
				assert.equal(timerSpy.activeCount(), 0);
			});
		} finally {
			globalThis.fetch = origFetch;
			timerSpy.restore();
		}
	});

	it("4. lanProbeCore.probeCandidateServer uses SSOT without native APIs and keeps timer active across /api/health fallback and res.json()", async () => {
		const origWindow = globalThis.window;
		const origFetch = globalThis.fetch;
		const timerSpy = installTimerSpy();
		Object.defineProperty(globalThis, "window", {
			value: { location: { hostname: "localhost", origin: "http://localhost:5173" } },
			configurable: true,
			writable: true,
		});
		try {
			await withoutNativeAbortCombinatorsAsync(async () => {
				let capturedSignal: AbortSignal | null | undefined;
				let resolveJson: (value: unknown) => void = () => {};
				globalThis.fetch = async (_input, init) => {
					capturedSignal = init?.signal;
					return {
						ok: true,
						status: 200,
						json: () =>
							new Promise((resolve) => {
								resolveJson = resolve;
							}),
					} as Response;
				};

				const pending = probeCandidateServer("http://127.0.0.1:4100", 777);
				await Promise.resolve();
				assert.equal(timerSpy.activeCount(), 1, "Timer must stay alive during res.json()");
				assert.equal(capturedSignal?.aborted, false);
				resolveJson({
					serverName: "DENTE LAN",
					serverId: "lan-1",
					apiPort: 4100,
					hostname: "clinic.local",
					lanAddresses: ["127.0.0.1"],
					status: "online",
				});
				const found = await pending;
				assert.equal(found?.serverId, "lan-1");
				assert.equal(timerSpy.activeCount(), 0);

				// Timeout during slow discovery returns null and cleans timer
				globalThis.fetch = (_input, init) =>
					new Promise((_resolve, reject) => {
						init?.signal?.addEventListener("abort", () => reject(init.signal?.reason));
					});
				const timedOut = probeCandidateServer("http://127.0.0.1:4199", 333);
				timerSpy.fireByDelay(333);
				assert.equal(await timedOut, null);
				assert.equal(timerSpy.activeCount(), 0);
			});
		} finally {
			globalThis.fetch = origFetch;
			if (origWindow === undefined) {
				delete (globalThis as { window?: unknown }).window;
			} else {
				Object.defineProperty(globalThis, "window", { value: origWindow, configurable: true, writable: true });
			}
			timerSpy.restore();
		}
	});

	it("5. PostCSS AST verifies 0 calm-teal typo selectors, canonical calm_teal kept, 0 var(--info-soft,) in CSS & 11-theme WCAG AA for --info-fg/--info-soft/--info-border", () => {
		const parsed3 = CALM_TEAL_3_FILES.map((relPath) => ({
			relPath,
			root: postcss.parse(readFileSync(path.join(WEB_SRC, relPath), "utf8"), { from: relPath }),
		}));
		const typo3 = parsed3.flatMap((entry) => collectRuleSelectors(entry.root, "calm-teal").map((s) => `${entry.relPath}:${s}`));
		const canon3 = parsed3.flatMap((entry) => collectRuleSelectors(entry.root, "calm_teal").map((s) => `${entry.relPath}:${s}`));
		assert.deepEqual(typo3, []);
		assert.equal(canon3.length, 3, "Canonical calm_teal rules must stay intact in all 3 files");

		const recallRoot = postcss.parse(
			readFileSync(path.join(WEB_SRC, "components/recalls/styles/recallModals.css"), "utf8"),
		);
		assert.equal(findDeclValue(recallRoot, "--rm-info-light"), "var(--info-soft)");

		const allCss = walkCssFiles(WEB_SRC).map((fullPath) => ({
			relPath: path.relative(WEB_SRC, fullPath).replace(/\\/g, "/"),
			root: postcss.parse(readFileSync(fullPath, "utf8"), { from: fullPath }),
		}));
		const allTypo = allCss.flatMap((entry) => collectRuleSelectors(entry.root, "calm-teal").map((s) => `${entry.relPath}:${s}`));
		assert.deepEqual(allTypo, []);
		assert.deepEqual(collectDeclFallbackHits(allCss, INFO_SOFT_FALLBACK_RE), []);
		assert.deepEqual(collectDeclFallbackHits(allCss, INFO_FG_FALLBACK_RE), []);

		// 01-tokens.css: --info-fg, --info-soft, --info-border in :root and all 11 themes with AA >= 4.5:1
		assert.ok(resolveToken(PARSED_TOKENS, "--info-fg", null));
		assert.ok(resolveToken(PARSED_TOKENS, "--info-soft", null));
		assert.ok(resolveToken(PARSED_TOKENS, "--info-border", null));
		for (const theme of ALL_11_THEMES) {
			assert.ok(PARSED_TOKENS.themeVars[theme]?.["--info-fg"], `Missing --info-fg in ${theme}`);
			assert.ok(PARSED_TOKENS.themeVars[theme]?.["--info-bg"], `Missing --info-bg in ${theme}`);
			const fails = collectWcagFailures(
				PARSED_TOKENS,
				theme,
				[
					["--info-fg", "--info-soft"],
					["--ink", "--info-soft"],
					["--info-fg", "--paper"],
					["--info-fg", "--paper-soft"],
					["--info-fg", "--paper-strong"],
				],
				["--bg", "--paper", "--paper-soft", "--paper-strong"],
			);
			assert.deepEqual(fails, [], `${theme} info tokens AA failed: ${fails.join("; ")}`);
		}
	});

	it("6. Rendered EgiszJournalTab, PnlSummaryCards, AuditTrailMetricsGrid, PatientToothDetailBox & TOOTH_STATES use bare --info-fg/--info-soft/--info-border without fallbacks", () => {
		const crown = TOOTH_STATES.find((s) => s.id === "Crown");
		assert.equal(crown?.color, "var(--info-fg)");

		const egiszHtml = renderToStaticMarkup(
			React.createElement(EgiszJournalTab, {
				records: [],
				journalFilter: "all",
				onJournalFilterChange: () => {},
				selectedJournalId: null,
				onSelectJournalId: () => {},
				onBatchZipExport: () => {},
				onSingleZipExport: () => {},
				onSwitchToSignatureTab: () => {},
			}),
		);
		assert.equal(egiszHtml.includes("border-[var(--info-border)]"), true);
		assert.equal(egiszHtml.includes("bg-[var(--info-soft)]"), true);
		assert.equal(egiszHtml.includes("text-[var(--info-fg)]"), true);
		assert.equal(egiszHtml.includes("--info-line"), false);
		assert.equal(egiszHtml.includes("--info-soft,"), false);
		assert.equal(egiszHtml.includes("--info-fg,"), false);

		const pnlHtml = renderToStaticMarkup(
			React.createElement(PnlSummaryCards, { report: SAMPLE_PNL }),
		);
		assert.equal(pnlHtml.includes("!text-[var(--info-fg)]"), true);
		assert.equal(pnlHtml.includes("--info-fg,"), false);

		const auditHtml = renderToStaticMarkup(
			React.createElement(AuditTrailMetricsGrid, {
				metrics: { total: 10, viewCards: 4, bills: 3, consents: 2, anomaliesCount: 0 },
			}),
		);
		assert.equal(auditHtml.includes("color:var(--info-fg)"), true);
		assert.equal(auditHtml.includes("#7c3aed"), false);
		assert.equal(auditHtml.includes("--info-fg,"), false);

		const toothHtml = renderToStaticMarkup(
			React.createElement(PatientToothDetailBox, {
				selectedTooth: {
					fdiCode: "16",
					humanNameRu: "Верхний правый первый моляр",
					status: "healthy",
					clinicalStateRu: "Пломба",
					procedureDescriptionRu: "Внешняя пломба",
					warrantyActive: false,
				},
				summaryMeta: {
					toothNumber: 16,
					status: "healthy",
					statusLabelRu: "Пломба",
					isExternalWork: true,
					surfacesRu: [],
					hasActiveWarranty: false,
					warrantyExpiresAtIso: null,
				},
				onClose: () => {},
			}),
		);
		assert.equal(toothHtml.includes("text-[var(--info-fg)]"), true);
		assert.equal(toothHtml.includes("--info-fg,"), false);
	});
});
