/**
 * batch18EmeraldRolesCurator.test.tsx
 *
 * Real behavioral & WCAG 2.1 verification for Batch 18:
 * 1. Dark themes (`dark`, `night`, `oled`, `ocean`, `emerald`, `cyber_xray`) WCAG 2.1 AA (>= 4.5:1)
 *    across `--bg`, `--paper`, `--paper-strong`, `--paper-soft`, `--elev` and alpha-composited
 *    `--teal-soft`, `--teal-surface`, `--ok-bg`, `--warn-bg`, `--bad-bg`, `--info-bg`.
 * 2. Primary button text contrast (`#ffffff` on `#0f766e` / `#047857` / `#0369a1` / `#0e7490`).
 * 3. `RoleSelectorSegmentedBar` & `GranularRoleMatrixView` dynamic `.length` counts (never stale "12"/"7").
 * 4. `StudioCuratorAssignmentTab` Russian role display labels via `ROLE_DISPLAY_NAMES`, fallback handling
 *    for unknown roles, `name`-only staff compatibility without casts, `Сохраняю…` / `договорённости`,
 *    and `setTimeout` cleanup on unmount.
 * 5. `checkoutFiscalFeedback.css` & `list-redesign.css` dark theme coverage without legacy `#1e293b` fallback.
 */

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { ROLE_REGISTRY } from "@dental/shared";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
	ADMINISTRATIVE_ROLES,
	ALL_TWELVE_ROLES,
	CLINICAL_ROLES,
	ROLE_DISPLAY_NAMES,
} from "../components/settings/roleMatrix/roleMatrixConstants.js";
import { RoleSelectorSegmentedBar } from "../components/settings/roleMatrix/RoleSelectorSegmentedBar.js";
import { GranularRoleMatrixView } from "../components/settings/GranularRoleMatrixView.js";
import {
	buildCuratorStaffOptions,
	clearCuratorSuccessBannerTimer,
	formatCuratorRoleLabel,
	readStaffDisplayName,
	scheduleCuratorSuccessBannerClear,
	StudioCuratorAssignmentTab,
} from "../components/treatment-plans/studioTabs/StudioCuratorAssignmentTab.js";
import { SignatureModalFooter } from "../components/treatment-plans/signatureModal/SignatureModalFooter.js";
import {
	collectWcagFailures,
	parseTokensCss,
	resolveToken,
} from "./helpers/cssTokenContrast.js";

const WEB_SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const TOKENS_CSS = readFileSync(path.join(WEB_SRC, "styles/layers/01-tokens.css"), "utf8");
const CHECKOUT_FEEDBACK_CSS = readFileSync(
	path.join(WEB_SRC, "styles/checkoutStyles/checkoutFiscalFeedback.css"),
	"utf8",
);
const LIST_REDESIGN_CSS = readFileSync(
	path.join(WEB_SRC, "styles/modules/list-redesign.css"),
	"utf8",
);

const DARK_THEMES = ["dark", "night", "oled", "ocean", "emerald", "cyber_xray"] as const;
const DARK_BACKDROPS = ["--bg", "--paper", "--paper-strong", "--elev"] as const;
const DARK_WCAG_PAIRS: readonly (readonly [string, string])[] = [
	// Foreground text directly on every solid dark surface
	...["--ink", "--ink-2", "--muted", "--teal-text", "--accent-text", "--primary-text", "--teal-2", "--ok-fg", "--warn-fg", "--bad-fg", "--info-fg"].flatMap(
		(fg) =>
			["--bg", "--paper", "--paper-strong", "--paper-soft", "--elev"].map(
				(bg) => [fg, bg] as const,
			),
	),
	// Translucent soft badges composited over --bg / --paper / --paper-strong / --elev
	["--teal-text", "--teal-soft"],
	["--accent-text", "--teal-soft"],
	["--primary-text", "--teal-soft"],
	["--primary-text", "--teal-surface"],
	["--ok-fg", "--ok-bg"],
	["--warn-fg", "--warn-bg"],
	["--bad-fg", "--bad-bg"],
	["--info-fg", "--info-bg"],
	// Primary & accent button pairs
	["--primary-fg", "--primary"],
	["--primary-fg", "--primary-strong"],
	["--primary-fg", "--primary-hover"],
	["--on-teal", "--teal"],
	["--on-teal", "--teal-fill"],
	["--on-teal", "--teal-dark"],
];

function stripCssComments(source: string): string {
	return source.replace(/\/\*[\s\S]*?\*\//g, "");
}

describe("Batch 18: Dark Theme WCAG, Dynamic Role Counts, Curator Labels & CSS Fallbacks", () => {
	it("1. All 6 dark themes satisfy WCAG 2.1 AA (>= 4.5:1) over solid & alpha-composited paper-strong/elev", () => {
		const parsed = parseTokensCss(TOKENS_CSS);
		const failures = DARK_THEMES.flatMap((theme) =>
			collectWcagFailures(parsed, theme, DARK_WCAG_PAIRS, DARK_BACKDROPS),
		);
		assert.deepEqual(
			failures,
			[],
			`Dark theme WCAG 2.1 AA violations (${failures.length}):\n${failures.join("\n")}`,
		);

		// Keep canonical white-text primary button hues intact
		assert.equal(resolveToken(parsed, "--primary", "dark")?.value, "#0f766e");
		assert.equal(resolveToken(parsed, "--primary", "emerald")?.value, "#047857");
		assert.equal(resolveToken(parsed, "--primary", "ocean")?.value, "#0369a1");
		assert.equal(resolveToken(parsed, "--primary", "cyber_xray")?.value, "#0e7490");
	});

	it("2. WCAG evaluator catches regressed emerald #34d399 on --teal-soft over --paper-strong (#064e3b = 3.49:1)", () => {
		const regressed = parseTokensCss(`
			:root[data-theme="emerald"] {
				--bg: #022013;
				--paper: #022c22;
				--paper-strong: #064e3b;
				--elev: #022c22;
				--teal-soft: rgba(52, 211, 153, 0.2);
				--teal-text: #34d399;
				--bad-bg: rgba(248, 113, 113, 0.15);
				--bad-fg: #f87171;
			}
		`);
		const fails = collectWcagFailures(
			regressed,
			"emerald",
			[
				["--teal-text", "--teal-soft"],
				["--bad-fg", "--bad-bg"],
			],
			["--paper", "--paper-strong"],
		);
		assert.equal(fails.length, 2);
		assert.ok(fails[0]?.includes("3.49:1"), `Expected 3.49:1, got: ${fails[0]}`);
		assert.ok(fails[1]?.includes("3.13:1"), `Expected 3.13:1, got: ${fails[1]}`);
	});

	it("3. RoleSelectorSegmentedBar & GranularRoleMatrixView display real array .length counts (13 / 5 / 8)", () => {
		const allCount = ALL_TWELVE_ROLES.length;
		const clinicalCount = CLINICAL_ROLES.length;
		const adminCount = ADMINISTRATIVE_ROLES.length;
		assert.equal(clinicalCount + adminCount, allCount);

		const collapsedHtml = renderToStaticMarkup(
			React.createElement(RoleSelectorSegmentedBar, {
				selectedRole: "doctor",
				onSelectRole: () => {},
				activeCategory: "all",
				onChangeCategory: () => {},
				showAdvanced: false,
				onToggleAdvanced: () => {},
			}),
		);
		assert.ok(collapsedHtml.includes(`Все ${allCount} ролей (расширенно)`));
		assert.equal(collapsedHtml.includes("Все 12 ролей"), false);

		const expandedHtml = renderToStaticMarkup(
			React.createElement(RoleSelectorSegmentedBar, {
				selectedRole: "doctor",
				onSelectRole: () => {},
				activeCategory: "all",
				onChangeCategory: () => {},
				showAdvanced: true,
				onToggleAdvanced: () => {},
			}),
		);
		assert.ok(expandedHtml.includes(`Скрыть список всех ${allCount} ролей`));
		assert.ok(expandedHtml.includes(`Все роли (${allCount})`));
		assert.ok(expandedHtml.includes(`Клиника (${clinicalCount})`));
		assert.ok(expandedHtml.includes(`Администрация и ИТ (${adminCount})`));
		assert.equal(expandedHtml.includes("Все роли (12)"), false);
		assert.equal(expandedHtml.includes("Администрация и ИТ (7)"), false);

		const matrixHtml = renderToStaticMarkup(
			React.createElement(GranularRoleMatrixView, { initialRole: "doctor" }),
		);
		assert.ok(matrixHtml.includes(`${allCount} ролей клиники`));
		assert.equal(matrixHtml.includes("12 ролей клиники"), false);
	});

	it("4. StudioCuratorAssignmentTab renders localized Russian role labels, never leaks raw English slugs, handles unknown roles, and uses typographic copy", () => {
		const staff: Array<{ id: string; role: string; fullName?: string; name?: string }> = [
			{ id: "st-reg", fullName: "Иванова Мария", role: "registrar" },
			{ id: "st-hd", fullName: "Петров Олег", role: "head_doctor" },
			{ id: "st-cur", fullName: "Сидорова Анна", role: "curator" },
			{ id: "st-adm", fullName: "Соколова Елена", role: "administrator" },
			{ id: "st-name-only", name: "Ковалёв Игорь", role: "unknown_custom_slug" },
			{ id: "st-empty", role: "" },
		];

		// Direct execution of the component's live option builder & helpers (SSR Zustand v5 closes over internal api.getInitialState)
		const options = buildCuratorStaffOptions(staff, "Врач Тест");
		assert.deepEqual(options, [
			{ value: "doctor_self", label: "Веду сам (Врач Тест)" },
			{ value: "st-reg", label: `Иванова Мария (${ROLE_DISPLAY_NAMES.registrar})` },
			{ value: "st-hd", label: `Петров Олег (${ROLE_DISPLAY_NAMES.head_doctor})` },
			{ value: "st-cur", label: `Сидорова Анна (${ROLE_DISPLAY_NAMES.curator})` },
			{ value: "st-adm", label: "Соколова Елена (Администратор)" },
			{ value: "st-name-only", label: "Ковалёв Игорь" },
			{ value: "st-empty", label: "Сотрудник" },
		]);
		for (const opt of options) {
			assert.equal(opt.label.includes("(registrar)"), false);
			assert.equal(opt.label.includes("(head_doctor)"), false);
			assert.equal(opt.label.includes("(curator)"), false);
			assert.equal(opt.label.includes("(administrator)"), false);
			assert.equal(opt.label.includes("unknown_custom_slug"), false);
		}
		assert.equal(formatCuratorRoleLabel("registrar"), ROLE_DISPLAY_NAMES.registrar);
		assert.equal(formatCuratorRoleLabel("unknown_custom_slug"), "");
		assert.equal(formatCuratorRoleLabel("manager"), "Управляющий");
		assert.equal(formatCuratorRoleLabel("admin"), ROLE_REGISTRY.admin.labelRu);
		assert.equal(readStaffDisplayName({ fullName: "  " }), "Сотрудник");

		const html = renderToStaticMarkup(
			React.createElement(StudioCuratorAssignmentTab, {
				doctorFullName: "Врач Тест",
				initialCuratorId: "doctor_self",
			}),
		);
		assert.ok(html.includes("Веду сам (Врач Тест)"));
		assert.ok(html.includes("договорённости"));
		assert.equal(html.includes("договоренности"), false);
		assert.equal(html.includes("..."), false);
	});

	it("4b. Curator success timer clears previous handle and cancels pending callback on unmount cleanup", (t) => {
		t.mock.timers.enable({ apis: ["setTimeout"] });
		const ref: { current: ReturnType<typeof setTimeout> | null } = { current: null };
		let bannerCleared = 0;

		scheduleCuratorSuccessBannerClear(ref, () => {
			bannerCleared += 1;
		});
		assert.ok(ref.current !== null);

		// Re-scheduling clears previous handle so advancing 2500ms triggers callback once (not twice)
		scheduleCuratorSuccessBannerClear(ref, () => {
			bannerCleared += 1;
		});
		assert.ok(ref.current !== null);
		t.mock.timers.tick(2499);
		assert.equal(bannerCleared, 0);

		// Unmount cleanup cancels active handle and zeroes ref
		clearCuratorSuccessBannerTimer(ref);
		assert.equal(ref.current, null);
		t.mock.timers.tick(5000);
		assert.equal(bannerCleared, 0);

		// New timer fires at 2500ms and clears ref
		scheduleCuratorSuccessBannerClear(ref, () => {
			bannerCleared += 1;
		});
		t.mock.timers.tick(2500);
		assert.equal(ref.current, null);
		assert.equal(bannerCleared, 1);
	});

	it("5. SignatureModalFooter uses typographic ellipsis while submitting", () => {
		const html = renderToStaticMarkup(
			React.createElement(SignatureModalFooter, {
				isSubmitting: true,
				signMethod: "paper",
				smsSent: false,
				hasConflicts: false,
				onClose: () => {},
				onPaperConfirm: () => {},
				onConfirmAgreement: () => {},
			}),
		);
		assert.ok(html.includes("Сохраняю…"));
		assert.equal(html.includes("Сохранение..."), false);
	});

	it("6. checkoutFiscalFeedback.css and list-redesign.css cover all 6 dark themes with WCAG-verified tokens and zero #1e293b fallback", () => {
		const feedbackClean = stripCssComments(CHECKOUT_FEEDBACK_CSS);
		const listClean = stripCssComments(LIST_REDESIGN_CSS);
		const parsedTokens = parseTokensCss(TOKENS_CSS);

		assert.equal(feedbackClean.includes("#1e293b"), false);
		assert.equal(listClean.includes("#1e293b"), false);
		assert.equal(feedbackClean.includes("#94a3b8"), false);
		assert.equal(listClean.includes("#94a3b8"), false);
		assert.equal(listClean.includes("#f8fafc"), false);
		assert.equal(listClean.includes("#1a202c"), false);
		assert.equal(listClean.includes("#718096"), false);

		const ruleTokenPairs: ReadonlyArray<readonly [string, string]> = [
			["--muted", "--paper-soft"], // .payment-tax-defaults small & .settings-advanced-hint
			["--ink", "--paper-soft"], // .settings-advanced-toggle / .settings-advanced-label
			["--ok-fg", "--ok-bg"], // .payment-capture-feedback
			["--warn-fg", "--warn-bg"], // .payment-capture-missing
			["--ink-2", "--paper"], // .settings-tabs-group-header
		];

		for (const theme of DARK_THEMES) {
			const sel = `[data-theme="${theme}"]`;
			assert.ok(feedbackClean.includes(`${sel} .payment-tax-defaults`), `Missing ${sel} .payment-tax-defaults`);
			assert.ok(feedbackClean.includes(`${sel} .payment-capture-feedback`), `Missing ${sel} .payment-capture-feedback`);
			assert.ok(feedbackClean.includes(`${sel} .payment-capture-missing`), `Missing ${sel} .payment-capture-missing`);
			assert.ok(listClean.includes(`${sel} .settings-advanced-toggle`), `Missing ${sel} .settings-advanced-toggle`);
			assert.ok(listClean.includes(`${sel} .settings-tabs-group-header`), `Missing ${sel} .settings-tabs-group-header`);
			const failures = collectWcagFailures(parsedTokens, theme, ruleTokenPairs, DARK_BACKDROPS);
			assert.deepEqual(failures, [], `WCAG failures for migrated rules in ${theme}: ${failures.join("; ")}`);
		}
	});
});
