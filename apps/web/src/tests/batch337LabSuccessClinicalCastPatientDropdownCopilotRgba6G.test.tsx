/**
 * batch337LabSuccessClinicalCastPatientDropdownCopilotRgba6G.test.tsx
 *
 * PostCSS AST + TypeScript AST + 11-theme WCAG 2.1 AA + live SSR + live React 19 hook
 * verification for Batch 337:
 * 1. `DentalLabOrdersKanbanBoard.tsx`: `CANONICAL_5_KANBAN_COLUMNS` / `CANONICAL_4_KANBAN_COLUMNS`
 *    emit bare `var(--ok-fg)` (`installed_completed`), `var(--warn-fg)` (`fitting_scheduled`),
 *    and `var(--accent)` (`in_progress`) with zero comma fallbacks; full non-test scan of
 *    `apps/web/src` confirms `var(--success,` is now 0 globally (B335 closed `ViewerCanvasViewport.tsx`).
 * 2. `useClinicalTasksState.ts`: live `createHookRunner` execution verifies optimistic completion,
 *    `PATCH /api/clinical/tasks/:id` JSON payload `{ status: "completed" }`, and 500 reload rollback
 *    (`as ClinicalTaskStatus` removal verified via `scripts/lib/code-health-ast.mjs` `scanProductionSource`).
 * 3. `PatientSearchResultsDropdown.tsx`: live SSR renders for fuzzy, reliable+deposit,
 *    new+null balance, high_risk+debt, and attention confirm canonical semantic classes
 *    (`--warn-*`, `--ok-*`, `--bad-*`, `text-current`), zero raw Tailwind `emerald/rose/amber-500/15`,
 *    and zero green deposit styling when `balanceRub` is `null`; 11-theme WCAG AA checks pass.
 * 4. 6 `copilot*` CSS files + `consentsCardStyles.ts` + already-migrated `analyticsStudio.css`:
 *    PostCSS AST confirms zero raw `rgba(217, 119, 6, 0.3)` / `rgba(185, 28, 28, 0.3)` /
 *    legacy `rgba(21, 128, 61, ...)` / `rgba(5, 150, 105, ...)` in migrated rules, zero undefined
 *    `var(--...)` tokens across `:root` and all 11 live themes, canonical bindings, preserved
 *    `background-color: var(--rust-soft)` for B282, and live SSR class alignment.
 * 5. Synthetic negative controls prove detectors catch regressions and legacy `#d97706` on `#fef3c7`
 *    fails WCAG 2.1 AA (< 4.5:1).
 */

import "../../testCssStub.mjs";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import type { Patient } from "@dental/shared";
import postcss, { type Root, type Rule } from "postcss";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { ActionConfirmHeader } from "../components/copilot/actionConfirm/ActionConfirmHeader.js";
import { CopilotVisitCardConfirm } from "../components/copilot/cards/CopilotVisitCardConfirm.js";
import { EstimateTierCard } from "../components/copilot/cards/EstimateTierCard.js";
import { PatientProfileCard } from "../components/copilot/cards/PatientProfileCard.js";
import {
	CANONICAL_4_KANBAN_COLUMNS,
	CANONICAL_5_KANBAN_COLUMNS,
} from "../components/lab/DentalLabOrdersKanbanBoard.js";
import { createTestAppointment, createTestDashboard, createTestPatient } from "../components/schedule/__tests__/scheduleTestFixtures.js";
import { PatientSearchResultsDropdown } from "../components/schedule/quickBookingPatient/PatientSearchResultsDropdown.js";
import type { ClinicalTask } from "../components/tasks/clinicalTasksTypes.js";
import { useClinicalTasksState } from "../components/tasks/panelModules/useClinicalTasksState.js";
import { CONSENTS_CARD_STYLES } from "../components/visit/consents/styles/consentsCardStyles.js";
import type { ThemeMode } from "../lib/themeClasses.js";
import {
	contrastRatio,
	parseColor,
	parseTokensCss,
	resolveToken,
	type Rgba,
} from "./helpers/cssTokenContrast.js";
import { createHookRunner } from "./helpers/reactHookTestRunner.js";

const WEB_SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const TOKENS_RAW = readFileSync(path.join(WEB_SRC, "styles/layers/01-tokens.css"), "utf8");
const PARSED_TOKENS = parseTokensCss(TOKENS_RAW);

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

const SOLID_BACKDROPS = ["--bg", "--paper", "--paper-soft", "--paper-strong", "--elev"] as const;

const COPILOT_6_CSS_FILES = [
	"components/copilot/actionStyles/copilotActionConfirmHeader.css",
	"components/copilot/cardsStyles/copilotEstimateTierBody.css",
	"components/copilot/cardsStyles/copilotPatientFinanceStrip.css",
	"components/copilot/cardsStyles/copilotPatientProfileCard.css",
	"components/copilot/cardsStyles/copilotProtocol043Header.css",
	"components/copilot/cardsStyles/copilotSentimentBadges.css",
] as const;

const SUCCESS_FALLBACK_RE = /var\(\s*--success\s*,/i;
const RAW_AMBER_OR_RED_RGBA_03_RE = /rgba\(\s*(?:217\s*,\s*119\s*,\s*6|185\s*,\s*28\s*,\s*28)\s*,\s*0\.3\s*\)/i;
const RAW_LEGACY_GREEN_RGBA_RE = /rgba\(\s*(?:21\s*,\s*128\s*,\s*61|5\s*,\s*150\s*,\s*105)\s*,/i;
const RAW_TW_STATUS_RE = /\b(?:bg|text|border)-(?:emerald|rose|amber|sky)-(?:500\/15|500\/30|500|700|800|300|200)\b/;
const VAR_TOKEN_RE = /var\(\s*(--[\w-]+)/g;

function stripCommentsPreservingLines(source: string): string {
	return source
		.replace(/\/\*[\s\S]*?\*\//g, (match) => match.replace(/[^\n]/g, " "))
		.replace(/(^|[^:])\/\/.*$/gm, "$1");
}

function collectProdFilesWithMatch(rootDir: string, re: RegExp): string[] {
	const found: string[] = [];
	const walk = (dir: string) => {
		for (const entry of readdirSync(dir, { withFileTypes: true })) {
			const full = path.join(dir, entry.name);
			if (entry.isDirectory()) {
				if (entry.name === "node_modules" || entry.name === "dist" || entry.name === "__tests__" || entry.name === "tests") {
					continue;
				}
				walk(full);
				continue;
			}
			if (!/\.(?:ts|tsx|css)$/.test(entry.name)) continue;
			if (/\.(?:test|spec)\.[tj]sx?$/.test(entry.name)) continue;
			const cleaned = stripCommentsPreservingLines(readFileSync(full, "utf8"));
			if (re.test(cleaned)) {
				found.push(path.relative(WEB_SRC, full).replace(/\\/g, "/"));
			}
		}
	};
	walk(rootDir);
	return found.sort();
}

function parseCssFile(relPath: string): Root {
	return postcss.parse(readFileSync(path.join(WEB_SRC, relPath), "utf8"), { from: relPath });
}

function readRuleDecl(root: Root, selector: string, prop: string): string | null {
	let found: string | null = null;
	root.walkRules((rule: Rule) => {
		const normSel = rule.selector.replace(/\s+/g, " ").trim();
		if (normSel !== selector) return;
		rule.walkDecls((decl) => {
			if (decl.prop.trim().toLowerCase() === prop.toLowerCase()) {
				found = decl.value.trim();
			}
		});
	});
	return found;
}

function alphaOver(top: Rgba, bottom: Rgba): Rgba {
	return [
		top[3] * top[0] + (1 - top[3]) * bottom[0],
		top[3] * top[1] + (1 - top[3]) * bottom[1],
		top[3] * top[2] + (1 - top[3]) * bottom[2],
		1,
	];
}

function collectUndefinedVarsFromRoots(roots: ReadonlyArray<{ readonly relPath: string; readonly root: Root }>): string[] {
	const missing: string[] = [];
	for (const { relPath, root } of roots) {
		root.walkDecls((decl) => {
			for (const match of decl.value.matchAll(VAR_TOKEN_RE)) {
				const token = match[1];
				if (!token) continue;
				if (!resolveToken(PARSED_TOKENS, token, null)) {
					missing.push(`${relPath}:${decl.source?.start?.line ?? 0} ${token} (:root)`);
					continue;
				}
				for (const theme of ALL_11_THEMES) {
					if (!resolveToken(PARSED_TOKENS, token, theme)) {
						missing.push(`${relPath}:${decl.source?.start?.line ?? 0} ${token} (${theme})`);
					}
				}
			}
		});
	}
	return missing;
}

async function flushHookFetch(runner: { flushAll(): Promise<void> }): Promise<void> {
	for (let i = 0; i < 6; i += 1) {
		await new Promise<void>((resolve) => {
			setImmediate(resolve);
		});
		await runner.flushAll();
	}
}

describe("Batch 337 — Lab success token, clinical task cast, patient dropdown & copilot/consents RGBA", () => {
	it("1. DentalLabOrdersKanbanBoard emits bare semantic tokens and global var(--success,) hits 0", () => {
		const byId = new Map(CANONICAL_5_KANBAN_COLUMNS.map((c) => [c.id, c.colorHex]));
		assert.equal(byId.get("sent_to_lab"), "var(--info-fg)");
		assert.equal(byId.get("in_progress"), "var(--accent)");
		assert.equal(byId.get("fitting_scheduled"), "var(--warn-fg)");
		assert.equal(byId.get("ready_in_clinic"), "var(--primary)");
		assert.equal(byId.get("installed_completed"), "var(--ok-fg)");

		for (const col of CANONICAL_5_KANBAN_COLUMNS) {
			assert.equal(col.colorHex.includes(","), false, `Column ${col.id} must not carry fallback comma: ${col.colorHex}`);
		}
		const done4 = CANONICAL_4_KANBAN_COLUMNS.find((c) => c.id === "installed_completed");
		assert.ok(done4);
		assert.equal(done4.colorHex, "var(--ok-fg)");

		const remaining = collectProdFilesWithMatch(WEB_SRC, SUCCESS_FALLBACK_RE);
		assert.deepEqual(remaining, []);
	});

	it("2. useClinicalTasksState handles PATCH completion, optimistic update, and 500 server rollback honestly", async () => {
		const initialTask: ClinicalTask = {
			id: "task-337",
			organizationId: "org-337",
			patientId: "pat-337",
			treatmentPlanId: null,
			assignedDoctorId: "doc-1",
			taskType: "postop_call",
			status: "pending",
			title: "Контрольный осмотр 337",
			description: null,
			dueAt: null,
			createdAt: "2026-12-30T10:00:00.000Z",
		};

		const calls: Array<{ url: string; method: string; body: string | null }> = [];
		let patchStatus = 200;
		const origFetch = globalThis.fetch;
		globalThis.fetch = async (input, init) => {
			const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
			const method = init?.method ?? "GET";
			const body = typeof init?.body === "string" ? init.body : null;
			calls.push({ url, method, body });
			if (method === "PATCH") {
				return new Response(JSON.stringify(patchStatus === 200 ? { ok: true } : { message: "db error" }), {
					status: patchStatus,
					headers: { "Content-Type": "application/json" },
				});
			}
			if (url.includes("/api/crm/custom-task-types")) {
				return new Response(JSON.stringify([]), {
					status: 200,
					headers: { "Content-Type": "application/json" },
				});
			}
			return new Response(JSON.stringify([initialTask]), {
				status: 200,
				headers: { "Content-Type": "application/json" },
			});
		};

		const runner = createHookRunner((p: { patientId: string }) =>
			useClinicalTasksState({ patientId: p.patientId }),
		);
		try {
			runner.render({ patientId: "pat-337" });
			await flushHookFetch(runner);
			assert.equal(runner.getResult().tasks?.length, 1);
			assert.equal(runner.getResult().tasks?.[0]?.status, "pending");

			await runner.getResult().handleCompleteTask("task-337");
			await flushHookFetch(runner);

			const patchCall = calls.find((c) => c.method === "PATCH" && c.url.includes("/api/clinical/tasks/task-337"));
			assert.ok(patchCall, "Expected PATCH /api/clinical/tasks/task-337 call");
			assert.deepEqual(JSON.parse(patchCall.body ?? "{}"), { status: "completed" });
			assert.equal(runner.getResult().tasks?.[0]?.status, "completed");

			// Failure boundary: 500 must trigger GET reload and revert optimistic status to server truth
			const getsBeforeFail = calls.filter((c) => c.method === "GET" && c.url.includes("/api/clinical/tasks")).length;
			patchStatus = 500;
			await runner.getResult().handleCompleteTask("task-337");
			await flushHookFetch(runner);
			const getsAfterFail = calls.filter((c) => c.method === "GET" && c.url.includes("/api/clinical/tasks")).length;
			assert.ok(getsAfterFail > getsBeforeFail, "500 response must trigger server reload");
			assert.equal(runner.getResult().tasks?.[0]?.status, "pending");
		} finally {
			runner.unmount();
			globalThis.fetch = origFetch;
		}
	});

	it("3. PatientSearchResultsDropdown renders semantic tokens for all statuses, blocks green on null balance, and passes 11-theme WCAG AA", () => {
		const noop = () => {};
		const reliablePatient: Patient = createTestPatient({ id: "pat-rel", fullName: "Надёжный Тест", balanceRub: 5000 });
		const nullPatient: Patient = createTestPatient({ id: "pat-null", fullName: "Нулевой Баланс", balanceRub: null });
		const riskPatient: Patient = createTestPatient({ id: "pat-risk", fullName: "Риск Тест", balanceRub: -3500 });
		const attnPatient: Patient = createTestPatient({ id: "pat-attn", fullName: "Внимание Тест", balanceRub: 0 });

		const appointments = [
			createTestAppointment({ id: "a1", patientId: "pat-rel", startsAt: "2026-08-01T10:00:00Z", status: "completed" }),
			createTestAppointment({ id: "a2", patientId: "pat-risk", startsAt: "2026-08-01T10:00:00Z", status: "no_show" }),
			createTestAppointment({ id: "a3", patientId: "pat-risk", startsAt: "2026-08-05T10:00:00Z", status: "no_show" }),
			createTestAppointment({ id: "a4", patientId: "pat-attn", startsAt: "2026-08-01T10:00:00Z", status: "completed" }),
			createTestAppointment({ id: "a5", patientId: "pat-attn", startsAt: "2026-08-05T10:00:00Z", status: "no_show" }),
		];

		const html = renderToStaticMarkup(
			React.createElement(PatientSearchResultsDropdown, {
				searchResults: [
					{ patient: reliablePatient, isFuzzy: true, suggestedName: "Надёжный" },
					{ patient: nullPatient },
					{ patient: riskPatient },
					{ patient: attnPatient },
				],
				highlightedIndex: 0,
				selectPatient: noop,
				dashboard: createTestDashboard({ appointments }),
				searchQuery: "Тест",
				setShowInlineNewPatient: noop,
				setIsTypeaheadOpen: noop,
				setNewPatientFullName: noop,
				setNewPatientPhone: noop,
			}),
		);

		assert.equal(RAW_TW_STATUS_RE.test(html), false, `Found raw Tailwind status classes in dropdown HTML: ${html}`);
		assert.ok(html.includes("bg-[var(--warn-bg)] text-[var(--warn-fg)] border border-[var(--warn-border)]"));
		assert.ok(html.includes("Нечёткое совпадение по опечатке"));
		assert.equal((html.match(/text-current shrink-0/g) ?? []).length, 5);
		assert.ok(html.includes("bg-[var(--bad-bg)] text-[var(--bad-fg)] border border-[var(--bad-line)]"));
		assert.ok(html.includes("bg-[var(--ok-bg)] text-[var(--ok-fg)] border border-[var(--ok-border)]"));

		const nullOnlyHtml = renderToStaticMarkup(
			React.createElement(PatientSearchResultsDropdown, {
				searchResults: [{ patient: nullPatient }],
				highlightedIndex: -1,
				selectPatient: noop,
				searchQuery: "Нулевой",
				setShowInlineNewPatient: noop,
				setIsTypeaheadOpen: noop,
				setNewPatientFullName: noop,
				setNewPatientPhone: noop,
			}),
		);
		assert.equal(nullOnlyHtml.includes("bg-[var(--ok-bg)]"), false);
		assert.equal(nullOnlyHtml.includes("bg-[var(--bad-bg)]"), false);
		assert.equal(nullOnlyHtml.includes("0 ₽"), false);

		const pairs: ReadonlyArray<readonly [string, string]> = [
			["--warn-fg", "--warn-bg"],
			["--bad-fg", "--bad-bg"],
			["--ok-fg", "--ok-bg"],
			["--teal-text", "--teal-soft"],
			["--primary-text", "--primary-soft"],
			["--danger", "--danger-soft"],
			["--warning", "--warning-soft"],
		];
		const failures: string[] = [];
		for (const theme of ALL_11_THEMES) {
			for (const [fgTok, bgTok] of pairs) {
				const fgEntry = resolveToken(PARSED_TOKENS, fgTok, theme);
				const bgEntry = resolveToken(PARSED_TOKENS, bgTok, theme);
				assert.ok(fgEntry && bgEntry, `Missing token ${fgTok} or ${bgTok} in ${theme}`);
				const rawFg = parseColor(fgEntry.value);
				const rawBg = parseColor(bgEntry.value);
				if (rawBg[3] < 1) {
					for (const backdropTok of SOLID_BACKDROPS) {
						const bEntry = resolveToken(PARSED_TOKENS, backdropTok, theme);
						assert.ok(bEntry);
						const bg = alphaOver(rawBg, parseColor(bEntry.value));
						const fg = rawFg[3] < 1 ? alphaOver(rawFg, bg) : rawFg;
						const ratio = contrastRatio(fg, bg);
						if (ratio < 4.5) failures.push(`${theme} ${fgTok} on ${bgTok} over ${backdropTok}: ${ratio.toFixed(2)}:1`);
					}
				} else {
					const fg = rawFg[3] < 1 ? alphaOver(rawFg, rawBg) : rawFg;
					const ratio = contrastRatio(fg, rawBg);
					if (ratio < 4.5) failures.push(`${theme} ${fgTok} on ${bgTok}: ${ratio.toFixed(2)}:1`);
				}
			}
		}
		assert.deepEqual(failures, [], `WCAG AA failures:\n${failures.join("\n")}`);
	});

	it("4. All 6 copilot CSS files, consentsCardStyles.ts & analyticsStudio.css use semantic border/color tokens with 0 raw RGBA", () => {
		const parsedCss = [
			...COPILOT_6_CSS_FILES.map((relPath) => ({ relPath, root: parseCssFile(relPath) })),
			{ relPath: "components/analytics/styles/analyticsStudio.css", root: parseCssFile("components/analytics/styles/analyticsStudio.css") },
			{ relPath: "components/visit/consents/styles/consentsCardStyles.ts", root: postcss.parse(CONSENTS_CARD_STYLES, { from: "consentsCardStyles.ts" }) },
		];

		for (const { relPath, root } of parsedCss) {
			root.walkDecls((decl) => {
				assert.equal(
					RAW_AMBER_OR_RED_RGBA_03_RE.test(decl.value),
					false,
					`Raw rgba(217,119,6,0.3)/rgba(185,28,28,0.3) left in ${relPath}:${decl.source?.start?.line ?? 0} ${decl.prop}: ${decl.value}`,
				);
				assert.equal(
					RAW_LEGACY_GREEN_RGBA_RE.test(decl.value),
					false,
					`Legacy green rgba left in ${relPath}:${decl.source?.start?.line ?? 0} ${decl.prop}: ${decl.value}`,
				);
			});
		}

		assert.deepEqual(collectUndefinedVarsFromRoots(parsedCss), []);

		const byFile = new Map(parsedCss.map((entry) => [entry.relPath, entry.root]));
		const expectations: ReadonlyArray<readonly [string, string, string, string]> = [
			["components/copilot/actionStyles/copilotActionConfirmHeader.css", ".copilot-action-confirm-status-pill.pending", "background-color", "var(--warn-bg)"],
			["components/copilot/actionStyles/copilotActionConfirmHeader.css", ".copilot-action-confirm-status-pill.pending", "color", "var(--warn-fg)"],
			["components/copilot/actionStyles/copilotActionConfirmHeader.css", ".copilot-action-confirm-status-pill.pending", "border", "1px solid var(--warn-border)"],
			["components/copilot/cardsStyles/copilotEstimateTierBody.css", ".copilot-et-badge.premium", "background-color", "var(--warn-bg)"],
			["components/copilot/cardsStyles/copilotEstimateTierBody.css", ".copilot-et-badge.premium", "color", "var(--warn-fg)"],
			["components/copilot/cardsStyles/copilotEstimateTierBody.css", ".copilot-et-badge.premium", "border-color", "var(--warn-border)"],
			["components/copilot/cardsStyles/copilotPatientFinanceStrip.css", ".copilot-pp-allergy-alert", "background-color", "var(--warn-bg)"],
			["components/copilot/cardsStyles/copilotPatientFinanceStrip.css", ".copilot-pp-allergy-alert", "color", "var(--warn-fg)"],
			["components/copilot/cardsStyles/copilotPatientFinanceStrip.css", ".copilot-pp-allergy-alert", "border", "1px solid var(--warn-border)"],
			["components/copilot/cardsStyles/copilotPatientFinanceStrip.css", ".copilot-pp-allergy-alert.danger", "background-color", "var(--rust-soft)"],
			["components/copilot/cardsStyles/copilotPatientFinanceStrip.css", ".copilot-pp-allergy-alert.danger", "border-color", "var(--bad-line)"],
			["components/copilot/cardsStyles/copilotPatientProfileCard.css", ".copilot-pp-status-badge.vip", "background-color", "var(--warn-bg)"],
			["components/copilot/cardsStyles/copilotPatientProfileCard.css", ".copilot-pp-status-badge.vip", "color", "var(--warn-fg)"],
			["components/copilot/cardsStyles/copilotPatientProfileCard.css", ".copilot-pp-status-badge.vip", "border-color", "var(--warn-border)"],
			["components/copilot/cardsStyles/copilotProtocol043Header.css", ".copilot-043-status-pill.saved", "background-color", "var(--ok-bg)"],
			["components/copilot/cardsStyles/copilotProtocol043Header.css", ".copilot-043-status-pill.saved", "color", "var(--ok-fg)"],
			["components/copilot/cardsStyles/copilotProtocol043Header.css", ".copilot-043-status-pill.saved", "border", "1px solid color-mix(in srgb, var(--ok-fg) 30%, transparent)"],
			["components/copilot/cardsStyles/copilotProtocol043Header.css", ".copilot-043-status-pill.editing", "background-color", "var(--warn-bg)"],
			["components/copilot/cardsStyles/copilotProtocol043Header.css", ".copilot-043-status-pill.editing", "color", "var(--warn-fg)"],
			["components/copilot/cardsStyles/copilotProtocol043Header.css", ".copilot-043-status-pill.editing", "border", "1px solid var(--warn-border)"],
			["components/copilot/cardsStyles/copilotSentimentBadges.css", ".copilot-sentiment-badge.sentiment-anxious", "background-color", "var(--warn-bg)"],
			["components/copilot/cardsStyles/copilotSentimentBadges.css", ".copilot-sentiment-badge.sentiment-anxious", "color", "var(--warn-fg)"],
			["components/copilot/cardsStyles/copilotSentimentBadges.css", ".copilot-sentiment-badge.sentiment-anxious", "border-color", "var(--warn-border)"],
			["components/analytics/styles/analyticsStudio.css", ".studio-badge-norm-reserve", "border", "1px solid var(--warn-line)"],
			["components/analytics/styles/analyticsStudio.css", ".studio-badge-norm-overload", "border", "1px solid var(--bad-line)"],
			["components/visit/consents/styles/consentsCardStyles.ts", ".vct-badge-signed", "background", "var(--ok-bg)"],
			["components/visit/consents/styles/consentsCardStyles.ts", ".vct-badge-signed", "color", "var(--ok-fg)"],
			["components/visit/consents/styles/consentsCardStyles.ts", ".vct-badge-signed", "border", "1px solid color-mix(in srgb, var(--ok-fg) 30%, transparent)"],
			["components/visit/consents/styles/consentsCardStyles.ts", ".vct-badge-required", "background", "var(--warn-bg)"],
			["components/visit/consents/styles/consentsCardStyles.ts", ".vct-badge-required", "color", "var(--warn-fg)"],
			["components/visit/consents/styles/consentsCardStyles.ts", ".vct-badge-required", "border", "1px solid var(--warn-border)"],
		];
		for (const [relPath, selector, prop, expected] of expectations) {
			const root = byFile.get(relPath);
			assert.ok(root, `Missing parsed root for ${relPath}`);
			assert.equal(readRuleDecl(root, selector, prop), expected, `${relPath} ${selector} ${prop}`);
		}

		// Confirm zero remaining rgba(217,119,6,0.3)/rgba(185,28,28,0.3) across ALL copilot prod files
		const copilotRemaining = collectProdFilesWithMatch(path.join(WEB_SRC, "components/copilot"), RAW_AMBER_OR_RED_RGBA_03_RE);
		assert.deepEqual(copilotRemaining, []);

		// Live SSR alignment check on migrated copilot cards
		const confirmHtml = renderToStaticMarkup(
			React.createElement(ActionConfirmHeader, { actionTitle: "Тест", isDestructive: false, isEditing: false }),
		);
		assert.ok(confirmHtml.includes("copilot-action-confirm-status-pill pending"));

		const vipHtml = renderToStaticMarkup(
			React.createElement(PatientProfileCard, {
				patient: { id: "p1", fullName: "Тест", status: "VIP", allergies: [] },
			}),
		);
		assert.ok(vipHtml.includes("copilot-pp-status-badge vip"));
		assert.equal(vipHtml.includes("copilot-pp-allergy-alert"), false);

		const alertHtml = renderToStaticMarkup(
			React.createElement(PatientProfileCard, {
				patient: { id: "p2", fullName: "Тест", allergies: ["Пенициллин"] },
			}),
		);
		assert.ok(alertHtml.includes("copilot-pp-allergy-alert danger"));

		const tierHtml = renderToStaticMarkup(
			React.createElement(EstimateTierCard, {
				activeTier: "premium",
				data: {
					selectedTier: "premium",
					tiers: [
						{ tierKey: "premium", tierName: "Премиум", badge: "Топ", totalRub: 50000, stages: [] },
					],
				},
			}),
		);
		assert.ok(tierHtml.includes("copilot-et-badge premium"));

		const visitHtml = renderToStaticMarkup(
			React.createElement(CopilotVisitCardConfirm, { data: { diagnosis: "K02.1" }, resolved: "confirm" }),
		);
		assert.ok(visitHtml.includes("copilot-043-status-pill saved"));
	});

	it("5. Synthetic negative controls prove detectors catch regressions and legacy #d97706 / light --ok-fg on --teal-soft fail WCAG AA", () => {
		assert.equal(SUCCESS_FALLBACK_RE.test('colorHex: "var(--success, #10b981)"'), true);
		assert.equal(SUCCESS_FALLBACK_RE.test('colorHex: "var(--ok-fg)"'), false);
		assert.equal(RAW_TW_STATUS_RE.test("bg-emerald-500/15"), true);
		assert.equal(RAW_TW_STATUS_RE.test("bg-rose-500/15"), true);
		assert.equal(RAW_TW_STATUS_RE.test("bg-amber-500/15"), true);
		assert.equal(RAW_TW_STATUS_RE.test("bg-[var(--ok-bg)] text-[var(--ok-fg)]"), false);
		assert.equal(RAW_AMBER_OR_RED_RGBA_03_RE.test("1px solid rgba(217, 119, 6, 0.3)"), true);
		assert.equal(RAW_AMBER_OR_RED_RGBA_03_RE.test("1px solid rgba(185, 28, 28, 0.3)"), true);
		assert.equal(RAW_AMBER_OR_RED_RGBA_03_RE.test("1px solid var(--warn-border)"), false);

		const legacyAmberRatio = contrastRatio(parseColor("#d97706"), parseColor("#fef3c7"));
		assert.ok(legacyAmberRatio < 4.5, `Expected legacy #d97706 on #fef3c7 < 4.5:1, got ${legacyAmberRatio.toFixed(2)}:1`);

		const lightOkFg = resolveToken(PARSED_TOKENS, "--ok-fg", "light");
		const lightTealSoft = resolveToken(PARSED_TOKENS, "--teal-soft", "light");
		assert.ok(lightOkFg && lightTealSoft);
		const iconMismatchRatio = contrastRatio(parseColor(lightOkFg.value), parseColor(lightTealSoft.value));
		assert.ok(iconMismatchRatio < 4.5, `Expected light --ok-fg on --teal-soft < 4.5:1, got ${iconMismatchRatio.toFixed(2)}:1`);
	});
});
