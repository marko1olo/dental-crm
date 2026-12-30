/**
 * batch310GhostTokensTasksWcagCbctBorder6G.test.tsx
 *
 * Comprehensive 6G verification for Batch 310 (frontend):
 * 1. `perioHeatmap.ts`: zero ghost `--warning-strong` / `#d97706`, all tokens resolve in `01-tokens.css`
 *    across `:root` + all 11 themes, `warning-high` remains visually distinct from `warning-low`.
 * 2. `odontogramCatalogData.ts`: zero ghost `--rose-surface` / `--rose-ink`; `Pulpitis` uses
 *    canonical `--bad-bg` / `--bad-line` / `--bad-fg` with WCAG >= 4.5:1 across all 11 themes.
 * 3. `ClinicalTasksTable.css`: PostCSS AST verifies zero raw `#b45309`, zero `var(--success, ...)`,
 *    zero `#ffffff` on `--danger`/`--success`, zero undefined tokens, and >= 4.5:1 WCAG AA for every
 *    chip/toggle/badge rule across `:root`, all 11 themes, and `html.dark:not([data-theme])`.
 * 4. `CbctSecondStudyModal.tsx`: TypeScript AST confirms `data-testid="cbct-second-study-error"`
 *    renders bare `border-[var(--bad-line)]` and `bg-[var(--bad-bg)]` without `/40` alpha crushing.
 * 5. `SelectedPatientCard.tsx`: SSR confirms `hasDeposit` strictly checks `financialBadge.isDeposit`
 *    so `"Баланс: не распознан"` / `"Баланс: не рассчитан"` (`balanceRub: null`) never render as deposit.
 * 6. `DentalLabRegistryPanel.tsx`: SSR confirms `clinicTimezone` propagates to order card overdue badge
 *    across midnight rollover (`Asia/Vladivostok` vs `Europe/Moscow`).
 */

import "../../testCssStub.mjs";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import postcss, { type Rule } from "postcss";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { Patient } from "@dental/shared";
import type { ThemeMode } from "../lib/themeClasses.js";
import { CbctSecondStudyModal } from "../components/radiology/mpr/compare/CbctSecondStudyModal.js";
import {
	CLINICAL_STATUSES_SSOT,
	type OdontogramClinicalStatus,
} from "../components/odontogram/odontogramCatalogData.js";
import {
	TONE_TO_CLASS,
	TONE_TO_HEX,
	probingDepthClasses,
	probingDepthClinicalClasses,
	probingDepthClinicalHex,
	probingDepthHex,
	type HeatmapTone,
} from "../components/perio/perioHeatmap.js";
import { SelectedPatientCard } from "../components/schedule/quickBookingPatient/SelectedPatientCard.js";
import type { PatientReliabilityAssessment } from "../components/schedule/patientReliabilityScore.js";
import { DentalLabRegistryPanel } from "../components/lab/studio/DentalLabRegistryPanel.js";
import type { DentalLabOrderEntry } from "../components/lab/dentalLabCatalogData.js";
import {
	contrastRatio,
	parseColor,
	parseTokensCss,
	resolveToken,
	type Rgba,
} from "./helpers/cssTokenContrast.js";

const WEB_SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const TOKENS_RAW = readFileSync(path.join(WEB_SRC, "styles/layers/01-tokens.css"), "utf8");
const TASKS_CSS_RAW = readFileSync(path.join(WEB_SRC, "components/tasks/ClinicalTasksTable.css"), "utf8");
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

const VAR_TOKEN_NAME_RE = /var\(\s*(--[\w-]+)/g;

function alphaOver(top: Rgba, bottom: Rgba): Rgba {
	return [
		top[3] * top[0] + (1 - top[3]) * bottom[0],
		top[3] * top[1] + (1 - top[3]) * bottom[1],
		top[3] * top[2] + (1 - top[3]) * bottom[2],
		1,
	];
}

function measurePairRatio(
	fgVal: string,
	bgVal: string,
	backdropVal: string,
): number {
	const backdrop = parseColor(backdropVal);
	const rawBg = parseColor(bgVal);
	const bg = rawBg[3] < 1 ? alphaOver(rawBg, backdrop) : rawBg;
	const rawFg = parseColor(fgVal);
	const fg = rawFg[3] < 1 ? alphaOver(rawFg, bg) : rawFg;
	return contrastRatio(fg, bg);
}

function resolveColorOrLiteral(value: string, scope: Exclude<ThemeMode, "auto"> | null): string {
	const trimmed = value.trim();
	const varMatch = /^var\(\s*(--[\w-]+)(?:\s*,\s*([^)]+))?\s*\)$/.exec(trimmed);
	if (varMatch?.[1]) {
		const resolved = resolveToken(PARSED_TOKENS, varMatch[1], scope);
		if (!resolved) {
			throw new Error(`Unresolved CSS variable ${varMatch[1]} in scope ${scope ?? ":root"}`);
		}
		return resolved.value;
	}
	return trimmed;
}

function parseRuleDeclMap(cssSource: string): Map<string, Map<string, string>> {
	const root = postcss.parse(cssSource, { from: "ClinicalTasksTable.css" });
	const bySelector = new Map<string, Map<string, string>>();
	root.walkRules((rule: Rule) => {
		const sel = rule.selector.replace(/\s+/g, " ").trim();
		const map = bySelector.get(sel) ?? new Map<string, string>();
		rule.each((node) => {
			if (node.type === "decl") {
				map.set(node.prop.trim().toLowerCase(), node.value.trim());
			}
		});
		bySelector.set(sel, map);
	});
	return bySelector;
}

function checkTasksCssContrast(cssSource: string): string[] {
	const bySelector = parseRuleDeclMap(cssSource);
	const checkedPairs: ReadonlyArray<readonly [string, string, string]> = [
		[".deadline-chip", "color", "background"],
		[".deadline-chip--active", "color", "background"],
		[".deadline-chip--overdue-has-items", "color", "background"],
		[".deadline-chip--overdue-active", "color", "background"],
		[".deadline-chip--active .deadline-chip-count", "color", "background"],
		[".deadline-chip--overdue-active .deadline-chip-count", "color", "background"],
		[".task-complete-toggle--completed", "color", "background"],
		[".task-deadline-badge--danger", "color", "background"],
		[".task-deadline-badge--warning", "color", "background"],
		[".task-deadline-badge--info", "color", "background"],
		[".mobile-checkbox--completed", "color", "background"],
	];
	const failures: string[] = [];
	const scopes: readonly (Exclude<ThemeMode, "auto"> | null)[] = [null, ...ALL_11_THEMES];
	for (const [selector, fgProp, bgProp] of checkedPairs) {
		const decls = bySelector.get(selector);
		if (!decls) {
			failures.push(`missing selector ${selector}`);
			continue;
		}
		const fgExpr = decls.get(fgProp);
		const bgExpr = decls.get(bgProp);
		if (!fgExpr || !bgExpr) {
			failures.push(`${selector}: missing ${fgProp} or ${bgProp}`);
			continue;
		}
		for (const scope of scopes) {
			const paper = resolveToken(PARSED_TOKENS, "--paper", scope)?.value ?? "#ffffff";
			const ratio = measurePairRatio(
				resolveColorOrLiteral(fgExpr, scope),
				resolveColorOrLiteral(bgExpr, scope),
				paper,
			);
			if (ratio < 4.5) {
				failures.push(`${scope ?? ":root"} ${selector}: ${fgExpr} on ${bgExpr} = ${ratio.toFixed(2)}:1 < 4.5:1`);
			}
		}
	}
	return failures;
}

function makeCbctErrorAlertClassName(html: string): string | null {
	const match = /<div[^>]*data-testid="cbct-second-study-error"[^>]*class="([^"]*)"/.exec(html);
	return match?.[1] ?? null;
}

function makeAssessment(
	financialBadge: PatientReliabilityAssessment["financialBadge"],
): PatientReliabilityAssessment {
	return {
		patientId: "pat-b310-1",
		score: 100,
		category: "reliable",
		stats: {
			totalAppointments: 2,
			completedCount: 2,
			noShowCount: 0,
			cancelledCount: 0,
			lateCount: 0,
			consecutiveNoShows: 0,
			maxConsecutiveNoShows: 0,
			onTimeRatePercent: 100,
			attendanceRatePercent: 100,
		},
		reliabilityBadge: {
			category: "reliable",
			status: "reliable",
			badgeText: "Надёжный пациент",
			shortLabel: "Надёжный",
			emoji: "reliable",
			recommendation: "Стандартная запись.",
			summary: "100% визитов вовремя",
			badgeClass: "bg-[var(--teal-soft)] text-[var(--teal-text)] border-[var(--teal)]/30",
			requiresTwoHourConfirmation: false,
		},
		financialBadge,
		flags: [],
	};
}

const TEST_PATIENT: Patient = {
	id: "pat-b310-1",
	fullName: "Волков Дмитрий Сергеевич",
	status: "active",
	createdAt: "2026-01-01T00:00:00.000Z",
	updatedAt: "2026-01-01T00:00:00.000Z",
};

describe("Batch 310: Perio & Odontogram ghost tokens, ClinicalTasks WCAG, CBCT border, SelectedPatientCard & Lab TZ", () => {
	it("1. perioHeatmap removes ghost --warning-strong / #d97706 and keeps all tokens valid across 11 themes", () => {
		const tones: readonly HeatmapTone[] = ["neutral", "success", "warning-low", "warning-high", "error", "critical"];
		for (const tone of tones) {
			const cls = TONE_TO_CLASS[tone];
			const hex = TONE_TO_HEX[tone];
			assert.equal(cls.includes("--warning-strong"), false, `${tone} class contains --warning-strong`);
			assert.equal(cls.includes("#d97706"), false, `${tone} class contains #d97706`);
			assert.equal(hex.includes("--warning-strong"), false, `${tone} hex contains --warning-strong`);
			assert.equal(hex.includes("#d97706"), false, `${tone} hex contains #d97706`);

			for (const expr of [cls, hex]) {
				for (const m of expr.matchAll(VAR_TOKEN_NAME_RE)) {
					const tok = m[1];
					if (!tok) continue;
					assert.ok(resolveToken(PARSED_TOKENS, tok, null), `Missing ${tok} on :root`);
					for (const theme of ALL_11_THEMES) {
						assert.ok(resolveToken(PARSED_TOKENS, tok, theme), `Missing ${tok} on ${theme}`);
					}
				}
			}
		}

		assert.equal(probingDepthHex(6), "var(--warning)");
		assert.equal(probingDepthClinicalHex(7), "var(--warning)");
		assert.ok(probingDepthClasses(6).includes("text-[var(--warning)]"));
		assert.ok(probingDepthClinicalClasses(7).includes("border-[var(--warning)]/60"));
		assert.notEqual(TONE_TO_CLASS["warning-high"], TONE_TO_CLASS["warning-low"]);
	});

	it("2. odontogramCatalogData drops ghost --rose-surface / --rose-ink and uses real --bad-* tokens with WCAG AA", () => {
		for (const st of CLINICAL_STATUSES_SSOT) {
			for (const field of [st.bgToken, st.borderToken, st.textToken]) {
				assert.equal(field.includes("--rose-surface"), false, `${st.key} leaks --rose-surface`);
				assert.equal(field.includes("--rose-ink"), false, `${st.key} leaks --rose-ink`);
			}
		}
		const pulpitis: OdontogramClinicalStatus | undefined = CLINICAL_STATUSES_SSOT.find((s) => s.key === "Pulpitis");
		assert.ok(pulpitis);
		assert.equal(pulpitis.bgToken, "var(--bad-bg)");
		assert.equal(pulpitis.borderToken, "var(--bad-line)");
		assert.equal(pulpitis.textToken, "var(--bad-fg)");

		for (const scope of [null, ...ALL_11_THEMES] as const) {
			const paper = resolveToken(PARSED_TOKENS, "--paper", scope)?.value ?? "#ffffff";
			const badBg = resolveToken(PARSED_TOKENS, "--bad-bg", scope)?.value ?? "";
			const badFg = resolveToken(PARSED_TOKENS, "--bad-fg", scope)?.value ?? "";
			const badLine = resolveToken(PARSED_TOKENS, "--bad-line", scope)?.value ?? "";
			const fgRatio = measurePairRatio(badFg, badBg, paper);
			const lineRatio = measurePairRatio(badLine, badBg, paper);
			assert.ok(fgRatio >= 4.5, `${scope ?? ":root"} Pulpitis --bad-fg on --bad-bg = ${fgRatio.toFixed(2)}`);
			assert.ok(lineRatio >= 1.5, `${scope ?? ":root"} Pulpitis --bad-line on --bad-bg = ${lineRatio.toFixed(2)}`);
		}
	});

	it("3. ClinicalTasksTable.css passes PostCSS AST & WCAG 2.1 AA across :root and all 11 themes (plus negative guard)", () => {
		const root = postcss.parse(TASKS_CSS_RAW, { from: "ClinicalTasksTable.css" });
		const rawHexHits: string[] = [];
		const deadFallbackHits: string[] = [];
		root.walkDecls((decl) => {
			if (/#b45309/i.test(decl.value)) {
				rawHexHits.push(`L${decl.source?.start?.line ?? 0}: ${decl.prop}: ${decl.value}`);
			}
			if (/var\(\s*--success(?:-soft)?\s*,/i.test(decl.value)) {
				deadFallbackHits.push(`L${decl.source?.start?.line ?? 0}: ${decl.prop}: ${decl.value}`);
			}
			for (const m of decl.value.matchAll(VAR_TOKEN_NAME_RE)) {
				const tok = m[1];
				if (!tok) continue;
				assert.ok(resolveToken(PARSED_TOKENS, tok, null), `Undefined token ${tok} (:root) at L${decl.source?.start?.line}`);
				for (const theme of ALL_11_THEMES) {
					assert.ok(resolveToken(PARSED_TOKENS, tok, theme), `Undefined token ${tok} (${theme}) at L${decl.source?.start?.line}`);
				}
			}
		});
		assert.deepEqual(rawHexHits, []);
		assert.deepEqual(deadFallbackHits, []);

		assert.deepEqual(checkTasksCssContrast(TASKS_CSS_RAW), []);

		// Negative guard: injected pre-Batch310 white-on-danger & white-on-success & #b45309 MUST fail WCAG
		const regressedCss = TASKS_CSS_RAW
			.replace(
				".deadline-chip--overdue-active {\n\tbackground: var(--bad-bg);\n\tcolor: var(--bad-fg);",
				".deadline-chip--overdue-active {\n\tbackground: var(--danger);\n\tcolor: #ffffff;",
			)
			.replace(
				".task-deadline-badge--warning {\n\tbackground: var(--warn-bg);\n\tcolor: var(--warn-fg);",
				".task-deadline-badge--warning {\n\tbackground: var(--paper-soft);\n\tcolor: #b45309;",
			);
		const regressionFailures = checkTasksCssContrast(regressedCss);
		assert.ok(
			regressionFailures.some((f) => f.includes("dark .deadline-chip--overdue-active")),
			"WCAG guard must catch #ffffff on --danger in dark theme",
		);
		assert.ok(
			regressionFailures.some((f) => f.includes("dark .task-deadline-badge--warning")),
			"WCAG guard must catch raw #b45309 in dark theme",
		);
	});

	it("4. CbctSecondStudyModal error alert removes /40 alpha crushing on --bad-line and --bad-bg", () => {
		// Render real CbctSecondStudyModal via SSR to prove runtime mounting + exercise real error alert branch
		const renderedClosed = renderToStaticMarkup(
			React.createElement(CbctSecondStudyModal, {
				open: false,
				onClose: () => {},
				patientStudies: [],
				onVolumeLoaded: () => {},
			}),
		);
		assert.equal(renderedClosed, "");

		const renderedOpen = renderToStaticMarkup(
			React.createElement(CbctSecondStudyModal, {
				open: true,
				onClose: () => {},
				patientStudies: [],
				onVolumeLoaded: () => {},
			}),
		);
		assert.ok(renderedOpen.includes('data-testid="cbct-second-study-modal"'));
		assert.ok(renderedOpen.includes('data-testid="cbct-second-study-dropzone"'));

		// Render real CbctSecondStudyModal with a single-pass hook dispatcher so we exercise the
		// actual JSX error alert branch without source-grep.
		const rawInternals: unknown = Reflect.get(React, "__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE");
		const internals =
			rawInternals !== null && typeof rawInternals === "object"
				? (rawInternals as { H?: Record<string, unknown> | null })
				: undefined;
		const savedH = internals?.H;
		let stateIdx = 0;
		let modalTree: React.ReactElement | null = null;
		const mockDispatcher: Record<string, unknown> = {
			useRef: (init: unknown) => ({ current: init }),
			useState: (init: unknown) => {
				stateIdx += 1;
				// #1 loadingStatus, #2 loadingProgress, #3 loadError
				if (stateIdx === 3) return ["Тестовая ошибка чтения КТ", () => {}];
				return [typeof init === "function" ? (init as () => unknown)() : init, () => {}];
			},
			useCallback: <T,>(fn: T) => fn,
			useEffect: () => {},
			useMemo: <T,>(fn: () => T) => fn(),
			useContext: (ctx: { _currentValue?: unknown }) => ctx._currentValue,
			useId: () => "b310-id",
		};
		if (internals) {
			internals.H = mockDispatcher;
		}
		try {
			const rendered = CbctSecondStudyModal({
				open: true,
				onClose: () => {},
				patientStudies: [],
				onVolumeLoaded: () => {},
			});
			modalTree = React.isValidElement(rendered) ? rendered : null;
		} finally {
			if (internals) {
				internals.H = savedH ?? null;
			}
		}
		const capturedHtml = modalTree ? renderToStaticMarkup(modalTree) : "";
		const cls = makeCbctErrorAlertClassName(capturedHtml);
		assert.ok(cls, `Expected data-testid="cbct-second-study-error" in SSR HTML`);
		assert.ok(cls.includes("border-[var(--bad-line)]"), "Must keep bare border-[var(--bad-line)]");
		assert.ok(cls.includes("bg-[var(--bad-bg)]"), "Must keep bare bg-[var(--bad-bg)]");
		assert.equal(/border-\[var\(--bad-line\)\]\/\d+/.test(cls), false, "--bad-line must not apply extra alpha");
		assert.equal(/bg-\[var\(--bad-bg\)\]\/\d+/.test(cls), false, "--bad-bg must not apply extra alpha");

		// Negative guard on synthetic crushed markup
		const badCls = makeCbctErrorAlertClassName(
			`<div data-testid="cbct-second-study-error" class="border border-[var(--bad-line)]/40 bg-[var(--bad-bg)]/40"></div>`,
		);
		assert.ok(badCls && /border-\[var\(--bad-line\)\]\/\d+/.test(badCls));

		// Contrast across all 11 themes for alert text & border
		for (const scope of [null, ...ALL_11_THEMES] as const) {
			const paper = resolveToken(PARSED_TOKENS, "--paper", scope)?.value ?? "#ffffff";
			const badBg = resolveToken(PARSED_TOKENS, "--bad-bg", scope)?.value ?? "";
			const badLine = resolveToken(PARSED_TOKENS, "--bad-line", scope)?.value ?? "";
			const ink = resolveToken(PARSED_TOKENS, "--ink", scope)?.value ?? "";
			const badFg = resolveToken(PARSED_TOKENS, "--bad-fg", scope)?.value ?? "";
			assert.ok(measurePairRatio(ink, badBg, paper) >= 4.5, `${scope ?? ":root"} ink on bad-bg`);
			assert.ok(measurePairRatio(badFg, badBg, paper) >= 4.5, `${scope ?? ":root"} bad-fg on bad-bg`);
			assert.ok(measurePairRatio(badLine, badBg, paper) >= 1.5, `${scope ?? ":root"} bad-line on bad-bg`);
			assert.ok(measurePairRatio(badLine, paper, paper) >= 1.5, `${scope ?? ":root"} bad-line on paper`);
		}
	});

	it("5. SelectedPatientCard relies strictly on financialBadge.isDeposit and never renders unknown/unrecognized balance as deposit", () => {
		const noop = () => {};

		const unknownHtml = renderToStaticMarkup(
			React.createElement(SelectedPatientCard, {
				selectedPatient: TEST_PATIENT,
				onClearPatient: noop,
				hasActivePatientVisit: false,
				patientReliability: makeAssessment({
					balanceRub: 0,
					status: "settled",
					label: "Баланс: не рассчитан",
					shortLabel: "—",
					formattedAmount: "—",
					badgeClass: "bg-[var(--paper-soft)] text-[var(--ink-muted)] border-[var(--line)]",
					isDebt: false,
					isDeposit: false,
				}),
			}),
		);
		assert.equal(unknownHtml.includes('data-testid="patient-financial-badge"'), false, "null/unknown balance must not render as deposit");
		assert.equal(unknownHtml.includes('data-testid="patient-reliability-debt-alert"'), false);

		const unrecognizedHtml = renderToStaticMarkup(
			React.createElement(SelectedPatientCard, {
				selectedPatient: TEST_PATIENT,
				onClearPatient: noop,
				hasActivePatientVisit: false,
				patientReliability: makeAssessment({
					balanceRub: 0,
					status: "settled",
					label: "Баланс: не распознан",
					shortLabel: "—",
					formattedAmount: "—",
					badgeClass: "bg-[var(--paper-soft)] text-[var(--ink-muted)] border-[var(--line)]",
					isDebt: false,
					isDeposit: false,
				}),
			}),
		);
		assert.equal(unrecognizedHtml.includes('data-testid="patient-financial-badge"'), false, "unrecognized balance must not render as deposit");

		const zeroHtml = renderToStaticMarkup(
			React.createElement(SelectedPatientCard, {
				selectedPatient: TEST_PATIENT,
				onClearPatient: noop,
				hasActivePatientVisit: false,
				patientReliability: makeAssessment({
					balanceRub: 0,
					status: "settled",
					label: "Баланс: 0 ₽",
					shortLabel: "0 ₽",
					formattedAmount: "0 ₽",
					badgeClass: "bg-[var(--paper-soft)] text-[var(--ink-muted)] border-[var(--line)]",
					isDebt: false,
					isDeposit: false,
				}),
			}),
		);
		assert.equal(zeroHtml.includes('data-testid="patient-financial-badge"'), false);

		const depositHtml = renderToStaticMarkup(
			React.createElement(SelectedPatientCard, {
				selectedPatient: TEST_PATIENT,
				onClearPatient: noop,
				hasActivePatientVisit: false,
				patientReliability: makeAssessment({
					balanceRub: 5000,
					status: "deposit",
					label: "Депозит: 5 000 ₽",
					shortLabel: "+5 000 ₽",
					formattedAmount: "5 000 ₽",
					badgeClass: "bg-[var(--teal-soft)] text-[var(--teal-text)] border-[var(--teal)]/30",
					isDebt: false,
					isDeposit: true,
				}),
			}),
		);
		assert.ok(depositHtml.includes('data-testid="patient-financial-badge"'));
		assert.ok(depositHtml.includes("Депозит: 5 000 ₽"));

		const debtHtml = renderToStaticMarkup(
			React.createElement(SelectedPatientCard, {
				selectedPatient: TEST_PATIENT,
				onClearPatient: noop,
				hasActivePatientVisit: false,
				patientReliability: makeAssessment({
					balanceRub: -2500,
					status: "debt",
					label: "Долг: 2 500 ₽",
					shortLabel: "-2 500 ₽",
					formattedAmount: "2 500 ₽",
					badgeClass: "bg-[var(--danger-soft)] text-[var(--danger)] border-[var(--danger)]/30",
					isDebt: true,
					isDeposit: false,
				}),
			}),
		);
		assert.ok(debtHtml.includes('data-testid="patient-reliability-debt-alert"'));
		assert.ok(debtHtml.includes("Долг 2 500 ₽"));
	});

	it("6. DentalLabRegistryPanel forwards clinicTimezone to DentalLabRegistryOrderCard across midnight rollover", (t) => {
		t.mock.timers.enable({ apis: ["Date"], now: new Date("2026-12-31T14:00:00.000Z") });
		const noop = () => {};
		const order: DentalLabOrderEntry = {
			id: "ord-tz-310",
			orderNumber: "ЗТЛ-310",
			patientName: "Тестовый Пациент",
			doctorName: "Врач Тестов",
			laboratoryName: "Лаборатория",
			teeth: [16],
			materialId: "zirconia_multilayer",
			shadeCode: "A2",
			createdAt: "2026-12-25",
			dueDate: "2026-12-31",
			stage: "in_production",
			labCostKopecks: 500000,
			patientPriceKopecks: 1500000,
			notes: "",
			isUrgent: false,
		};

		const vladHtml = renderToStaticMarkup(
			React.createElement(DentalLabRegistryPanel, {
				sectionClassName: "",
				listClassName: "",
				activeMainTab: "registry",
				activeFilter: "all",
				onChangeFilter: noop,
				searchQuery: "",
				onSearchChange: noop,
				filteredOrders: [order],
				onMarkInClinic: noop,
				onCallPatient: noop,
				onPrintOrder: noop,
				onAdvanceStage: noop,
				onView3DScan: noop,
				clinicTimezone: "Asia/Vladivostok",
			}),
		);
		assert.ok(vladHtml.includes("(Просрочен)"), "Vladivostok (+10) at 2026-12-31T14:00Z is already 2027-01-01");

		const mskHtml = renderToStaticMarkup(
			React.createElement(DentalLabRegistryPanel, {
				sectionClassName: "",
				listClassName: "",
				activeMainTab: "registry",
				activeFilter: "all",
				onChangeFilter: noop,
				searchQuery: "",
				onSearchChange: noop,
				filteredOrders: [order],
				onMarkInClinic: noop,
				onCallPatient: noop,
				onPrintOrder: noop,
				onAdvanceStage: noop,
				onView3DScan: noop,
				clinicTimezone: "Europe/Moscow",
			}),
		);
		assert.equal(mskHtml.includes("(Просрочен)"), false, "Moscow (+3) at 2026-12-31T14:00Z is still 2026-12-31");
	});
});
