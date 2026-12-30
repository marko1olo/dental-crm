/**
 * batch88PatientsScheduleWcag.test.tsx
 *
 * Behavioral, PostCSS AST, 11-theme WCAG 2.1 AA, and live SSR verification for Batch 88
 * (`apps/web/src/components/patients/**` and `apps/web/src/components/schedule/**`,
 * excluding stop-zone peers `whatsapp/**`, `generateAppointmentWhatsAppMessage.ts`,
 * and `appointmentReminderLocales.ts`):
 * 1. Scans all 46 non-test CSS files via PostCSS AST: zero foreground `color/fill/stroke:
 *    var(--primary|--teal|--primary-strong|--primary-hover|--teal-dark)`, zero
 *    `background(-color): var(--teal|--teal-dark)`, zero `#0d9488`, `#2dd4bf`, `#5eead4`,
 *    or dark-slate `#1e293b/#334155/#475569/#0f172a` hexes, zero cyclic custom properties,
 *    zero global `@media (pointer: coarse)`, and zero `html.dark:not([data-theme="light"])` clobber.
 * 2. Scans all 842 non-test TS/TSX files: zero `text-[var(--primary)]` / `text-[var(--teal)]`
 *    (including fallback/modifier variants), zero `bg-[var(--primary|--teal)]/5..20`, zero
 *    `bg-[var(--teal)]`, zero inline `color: "var(--primary|--teal)"`, and zero `--primary-rgb`.
 * 3. Evaluates real WCAG 2.1 AA (>= 4.5:1) across all 11 themes (`light`, `dark`, `night`,
 *    `oled`, `calm_teal`, `contrast`, `sakura`, `ocean`, `emerald`, `cyber_xray`, `warm_sand`)
 *    for extracted CSS rule pairs and semantic `--primary-text` / `--teal-text` over all 5 solid
 *    backdrops and tinted `--teal-soft` / `--teal-surface` surfaces.
 * 4. Verifies live SSR rendering (`renderToStaticMarkup`) for key Patients & Schedule components:
 *    zero legacy `text-[var(--primary)]` / `text-[var(--teal)]`, active `--primary-text` /
 *    `--teal-text` classes, and intact Primary CTA fills.
 * 5. Proves pre-Batch88 legacy tokens fail WCAG 2.1 AA on dark, sakura, ocean, emerald, and
 *    cyber_xray themes.
 */

import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import postcss, { type Root } from "postcss";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { LabOrderCardItem } from "../components/patients/LabOrderCardItem";
import { FamilyPooledBalanceCard } from "../components/patients/family/familyWalletModal/FamilyPooledBalanceCard";
import { MobilePatientFamilySection } from "../components/patients/mobileProfile/MobilePatientFamilySection";
import { PatientDocumentsBlanksMenu } from "../components/patients/tabs/documents/PatientDocumentsBlanksMenu";
import { DmsPolicyCard } from "../components/patients/tabs/generalInfo/DmsPolicyCard";
import { AppointmentModalLabSection } from "../components/schedule/AppointmentModalLabSection";
import { ScheduleShiftAnalytics } from "../components/schedule/ScheduleShiftAnalytics";
import { QuickBookingDrawerFooter } from "../components/schedule/QuickBookingDrawer";
import { ScheduleMobileWeekStrip } from "../components/schedule/mobile/ScheduleMobileWeekStrip";
import { WaitlistSlotBanner } from "../components/schedule/waitlist/modules/WaitlistSlotBanner";
import {
	contrastRatio,
	parseColor,
	parseTokensCss,
	resolveToken,
	type Rgba,
} from "./helpers/cssTokenContrast";

const WEB_SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const ROOTS = [
	path.join(WEB_SRC, "components/patients"),
	path.join(WEB_SRC, "components/schedule"),
];
const STOP_PREFIXES = [
	"components/patients/whatsapp/",
	"components/schedule/generateAppointmentWhatsAppMessage.ts",
	"components/schedule/appointmentReminderLocales.ts",
];
function readCssText(filePath: string): string {
	return readFileSync(filePath, "utf8");
}

function parseStylesheet(filePath: string, fromName: string): Root {
	return postcss.parse(readCssText(filePath), { from: fromName });
}

const PARSED_TOKENS = parseTokensCss(
	readCssText(path.join(WEB_SRC, "styles/layers/01-tokens.css")),
);

const ALL_11_THEMES = [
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
] as const;
const DARK_THEMES = ["dark", "night", "oled", "ocean", "emerald", "cyber_xray"] as const;
const SOLID_BACKDROPS = ["--bg", "--paper", "--paper-soft", "--paper-strong", "--elev"] as const;
type ThemeId = (typeof ALL_11_THEMES)[number];

const TEXT_COLOR_PROPS = new Set([
	"color",
	"fill",
	"stroke",
	"caret-color",
	"text-decoration-color",
]);
const BARE_ACCENT_VAR_RE = /^var\(\s*--(?:primary|teal|primary-strong|primary-hover|teal-dark)(?:\s*,[^)]+)?\)$/;
const CSS_BG_TEAL_RE = /^var\(\s*--(?:teal|teal-dark)(?:\s*,[^)]+)?\)$/;
const DARK_SLATE_HEX_RE = /#(?:1e293b|334155|475569|0f172a)\b/gi;
const RAW_ACCENT_HEX_RE = /#(?:0d9488|2dd4bf|5eead4)\b/gi;
const TW_BARE_ACCENT_RE = /text-\[var\(--(?:primary|teal)(?!-text)(?:,[^\]\s]+|\s*,[^\]\s]+)?\)\]/g;
const TW_BG_ALPHA_RE = /bg-\[var\(--(?:primary|teal)(?:,[^\]\s]+)?\)\]\/(?:5|8|10|12|15|20|25)\b/g;
const TW_BG_TEAL_RE = /bg-\[var\(--teal(?:\s*,[^\]\s]+)?\)\]/g;
const INLINE_FG_RE = /\b(?:color|fill|stroke)\s*:\s*["'`]var\(--(?:primary|teal|primary-strong|primary-hover|teal-dark)(?:\s*,[^)]+)?\)["'`]/;
const CYCLIC_VAR_RE = /^var\(\s*(--[\w-]+)(?:\s*,[^)]+)?\)$/;

function rel(absPath: string): string {
	return path.relative(WEB_SRC, absPath).replace(/\\/g, "/");
}

function isStop(r: string): boolean {
	return STOP_PREFIXES.some((prefix) => r === prefix || r.startsWith(prefix));
}

function walkFiles(dir: string, extRe: RegExp, out: string[] = []): string[] {
	for (const entry of readdirSync(dir, { withFileTypes: true })) {
		const full = path.join(dir, entry.name);
		const r = rel(full);
		if (entry.isDirectory()) {
			if (entry.name === "__tests__" || isStop(r + "/")) continue;
			walkFiles(full, extRe, out);
		} else if (extRe.test(entry.name) && !/\.test\./.test(entry.name) && !isStop(r)) {
			out.push(full);
		}
	}
	return out.sort();
}

function alphaOver(top: Rgba, bottom: Rgba): Rgba {
	return [
		top[3] * top[0] + (1 - top[3]) * bottom[0],
		top[3] * top[1] + (1 - top[3]) * bottom[1],
		top[3] * top[2] + (1 - top[3]) * bottom[2],
		1,
	];
}

function resolveThemeColor(token: string, theme: ThemeId): Rgba {
	const entry = resolveToken(PARSED_TOKENS, token, theme);
	assert.ok(entry, `Missing token ${token} in theme ${theme}`);
	return parseColor(entry.value);
}

function resolveCssColorExpr(expr: string, theme: ThemeId): Rgba {
	const trimmed = expr.trim();
	const varMatch = /^var\(\s*(--[\w-]+)(?:\s*,\s*(.+))?\s*\)$/.exec(trimmed);
	if (varMatch?.[1]) {
		const entry = resolveToken(PARSED_TOKENS, varMatch[1], theme);
		if (entry) return parseColor(entry.value);
		if (varMatch[2]) return parseColor(varMatch[2].trim());
		throw new Error(`Unresolved token ${varMatch[1]} in theme ${theme}`);
	}
	return parseColor(trimmed);
}

function readRuleDecl(root: Root, selector: string, prop: string): string | null {
	let found: string | null = null;
	root.walkRules((rule) => {
		const parts = rule.selector
			.replace(/\s+/g, " ")
			.split(",")
			.map((s) => s.trim());
		if (!parts.includes(selector)) return;
		rule.walkDecls((decl) => {
			if (decl.prop.trim().toLowerCase() === prop.toLowerCase()) {
				found = decl.value.trim();
			}
		});
	});
	return found;
}

describe("Batch 88: Patients & Schedule WCAG 11-theme AA, zero bare primary/teal text, mobile HIG", () => {
	it("1. All 46 non-test patients/schedule CSS files pass PostCSS AST checks", () => {
		const cssFiles = ROOTS.flatMap((dir) => walkFiles(dir, /\.css$/));
		assert.equal(cssFiles.length, 46, `Expected 46 CSS files, got ${cssFiles.length}`);

		const violations: string[] = [];
		for (const absPath of cssFiles) {
			const r = rel(absPath);
			const root = parseStylesheet(absPath, r);

			root.walkAtRules("media", (at) => {
				if (/pointer\s*:\s*coarse/i.test(at.params)) {
					violations.push(`${r}:${at.source?.start?.line ?? 0} forbidden @media (pointer: coarse)`);
				}
			});

			root.walkRules((rule) => {
				if (rule.selector.includes('html.dark:not([data-theme="light"])')) {
					violations.push(`${r}:${rule.source?.start?.line ?? 0} dark clobber selector ${rule.selector}`);
				}
			});

			root.walkDecls((decl) => {
				const prop = decl.prop.trim().toLowerCase();
				const value = decl.value.trim();
				const line = decl.source?.start?.line ?? 0;

				if (TEXT_COLOR_PROPS.has(prop) && BARE_ACCENT_VAR_RE.test(value)) {
					violations.push(`${r}:${line} bare accent fg ${prop}: ${value}`);
				}
				if ((prop === "background" || prop === "background-color") && CSS_BG_TEAL_RE.test(value)) {
					violations.push(`${r}:${line} background uses var(--teal): ${value}`);
				}
				if (DARK_SLATE_HEX_RE.test(value)) {
					violations.push(`${r}:${line} dark-slate hex in ${prop}: ${value}`);
				}
				DARK_SLATE_HEX_RE.lastIndex = 0;
				if (RAW_ACCENT_HEX_RE.test(value)) {
					violations.push(`${r}:${line} raw accent hex in ${prop}: ${value}`);
				}
				RAW_ACCENT_HEX_RE.lastIndex = 0;
				if (prop.startsWith("--")) {
					const m = CYCLIC_VAR_RE.exec(value);
					if (m?.[1] === prop) {
						violations.push(`${r}:${line} cyclic custom property ${prop}: ${value}`);
					}
				}
				if (
					(prop === "background" || prop === "background-color" || prop === "border-color") &&
					/^var\(\s*--(?:primary|teal)-text\s*\)$/.test(value)
				) {
					const sel = decl.parent && "selector" in decl.parent ? decl.parent.selector : "";
					if (!sel.includes("schedule-mobile-day-dot")) {
						violations.push(`${r}:${line} ${prop} uses -text token: ${value}`);
					}
				}
			});
		}

		assert.deepEqual(violations, [], `CSS AST violations:\n${violations.join("\n")}`);
	});

	it("2. All 843 non-test patients/schedule TS/TSX files have zero bare primary/teal text, alpha tint, or bg-[var(--teal)]", () => {
		const tsFiles = ROOTS.flatMap((dir) => walkFiles(dir, /\.tsx?$/));
		// Batch123 (f4616c0bbf) removed DrawerHeader.tsx (843 -> 842); Batch168 added patients/attachments/attachmentErrorState.ts (842 -> 843).
		assert.equal(tsFiles.length, 843, `Expected 843 non-test TS/TSX files, got ${tsFiles.length}`);

		const issues: string[] = [];
		for (const absPath of tsFiles) {
			const r = rel(absPath);
			const lines = readCssText(absPath).split(/\r?\n/);
			lines.forEach((line, idx) => {
				const ln = idx + 1;
				const bareText = line.match(TW_BARE_ACCENT_RE);
				if (bareText) issues.push(`${r}:${ln} bare TW text: ${bareText.join(", ")}`);
				const alphaBg = line.match(TW_BG_ALPHA_RE);
				if (alphaBg) issues.push(`${r}:${ln} low-contrast alpha bg: ${alphaBg.join(", ")}`);
				const tealBg = line.match(TW_BG_TEAL_RE);
				if (tealBg) issues.push(`${r}:${ln} bg-[var(--teal)]: ${tealBg.join(", ")}`);
				if (INLINE_FG_RE.test(line) && r !== "components/schedule/grid/gridConstants.ts") {
					issues.push(`${r}:${ln} inline bare fg: ${line.trim()}`);
				}
				if (line.includes("--primary-rgb")) issues.push(`${r}:${ln} undefined --primary-rgb`);
			});
		}

		assert.deepEqual(issues, [], `TS/TSX violations:\n${issues.join("\n")}`);
	});

	it("3. Extracted CSS rules & semantic tokens achieve WCAG 2.1 AA (>= 4.5:1) across all 11 themes and mobile touch targets >= 44px", () => {
		const rulesToCheck: Array<{
			file: string;
			selector: string;
			bgProp?: string;
			fallbackBgToken?: string;
		}> = [
			{ file: "components/patients/styles/patientStudio.css", selector: ".patient-studio-tab-btn.active", bgProp: "background-color" },
			{ file: "components/patients/styles/patientStudio.css", selector: ".patient-studio-primary-cta", bgProp: "background-color" },
			{ file: "components/patients/styles/patientStudio.css", selector: ".patient-studio-primary-cta:hover", bgProp: "background-color" },
			{ file: "components/patients/styles/patientStudio.css", selector: ".patient-studio-badge-regular", bgProp: "background-color" },
			{ file: "components/patients/patientHistory/styles/timelineBadges.css", selector: ".clinical-pill-tooth", fallbackBgToken: "--teal-soft" },
			{ file: "components/patients/patientHistory/styles/timelineButtons.css", selector: ".clinical-timeline-primary-btn", bgProp: "background" },
			{ file: "components/patients/patientHistory/styles/timelineActions.css", selector: ".clinical-btn-goto", bgProp: "background" },
			{ file: "components/patients/patientHistory/styles/timelineToolbar.css", selector: ".clinical-filter-chip.active", bgProp: "background" },
			{ file: "components/patients/patientHistory/styles/timelineScansGrid.css", selector: ".clinical-scan-tooth", bgProp: "background" },
			{ file: "components/schedule/chairStyles/chairSchedulePillsAndDrag.css", selector: ".schedule-reassign-pill.active", bgProp: "background" },
			{ file: "components/schedule/mobile/agendaStyles/agendaBottomBar.css", selector: ".schedule-mobile-primary-action-btn", bgProp: "background" },
			{ file: "components/schedule/mobile/agendaStyles/agendaCardMeta.css", selector: ".schedule-mobile-tooth-badge", bgProp: "background" },
			{ file: "components/schedule/mobile/agendaStyles/agendaFilterChips.css", selector: ".schedule-mobile-filter-chip.active", bgProp: "background" },
			{ file: "components/schedule/scheduleStyles/scheduleModalChips.css", selector: ".appointment-modal-duration-chip.active", bgProp: "background-color" },
			{ file: "components/schedule/scheduleStyles/scheduleModalChips.css", selector: ".appointment-modal-status-chip--in_treatment", bgProp: "background-color" },
			{ file: "components/schedule/scheduleStyles/scheduleModalChips.css", selector: ".appointment-modal-status-chip--in_treatment.active", bgProp: "background-color" },
			{ file: "components/schedule/scheduleStyles/scheduleModalChips.css", selector: ".appointment-modal-status-chip--completed.active", bgProp: "background-color" },
			{ file: "components/schedule/scheduleStyles/scheduleToolbarAndChips.css", selector: ".schedule-toolbar-primary-quick-booking-btn", bgProp: "background" },
			{ file: "components/schedule/scheduleStyles/scheduleToolbarAndChips.css", selector: ".schedule-toolbar-primary-quick-booking-btn:hover", bgProp: "background" },
			{ file: "components/schedule/roster/doctorMatrix/shiftEditor/shiftEditor.css", selector: ".shift-editor-action-btn-primary", bgProp: "background" },
		];

		const roots = new Map<string, Root>();
		const getRoot = (file: string): Root => {
			let r = roots.get(file);
			if (!r) {
				r = parseStylesheet(path.join(WEB_SRC, file), file);
				roots.set(file, r);
			}
			return r;
		};

		const failures: string[] = [];
		for (const spec of rulesToCheck) {
			const root = getRoot(spec.file);
			const fgExpr =
				readRuleDecl(root, spec.selector, "color") ??
				(spec.selector.includes(":hover") ? "var(--primary-fg, #ffffff)" : null);
			const bgExpr = spec.bgProp
				? (readRuleDecl(root, spec.selector, spec.bgProp) ?? "var(--paper)")
				: `var(${spec.fallbackBgToken ?? "--paper"})`;
			assert.ok(fgExpr, `Missing color for ${spec.file} ${spec.selector}`);

			for (const theme of ALL_11_THEMES) {
				const rawFg = resolveCssColorExpr(fgExpr, theme);
				const rawBg = resolveCssColorExpr(bgExpr, theme);
				if (rawBg[3] < 1) {
					for (const backdropTok of SOLID_BACKDROPS) {
						const bg = alphaOver(rawBg, resolveThemeColor(backdropTok, theme));
						const fg = rawFg[3] < 1 ? alphaOver(rawFg, bg) : rawFg;
						const ratio = contrastRatio(fg, bg);
						if (ratio < 4.5) {
							failures.push(`${theme} ${spec.file} ${spec.selector} over ${backdropTok}: ${ratio.toFixed(2)}:1`);
						}
					}
				} else {
					const fg = rawFg[3] < 1 ? alphaOver(rawFg, rawBg) : rawFg;
					const ratio = contrastRatio(fg, rawBg);
					if (ratio < 4.5) {
						failures.push(`${theme} ${spec.file} ${spec.selector}: ${ratio.toFixed(2)}:1`);
					}
				}
			}
		}

		// Verify --primary-text and --teal-text over all 5 solid backdrops and tinted surfaces in all 11 themes
		for (const theme of ALL_11_THEMES) {
			for (const fgTok of ["--primary-text", "--teal-text"] as const) {
				const fg = resolveThemeColor(fgTok, theme);
				for (const bgTok of [...SOLID_BACKDROPS, "--teal-soft", "--teal-surface"] as const) {
					const rawBg = resolveThemeColor(bgTok, theme);
					if (rawBg[3] < 1) {
						for (const backdropTok of SOLID_BACKDROPS) {
							const bg = alphaOver(rawBg, resolveThemeColor(backdropTok, theme));
							const ratio = contrastRatio(fg, bg);
							if (ratio < 4.5) {
								failures.push(`${theme}: ${fgTok} on ${bgTok} over ${backdropTok} = ${ratio.toFixed(2)}:1`);
							}
						}
					} else {
						const ratio = contrastRatio(fg, rawBg);
						if (ratio < 4.5) {
							failures.push(`${theme}: ${fgTok} on ${bgTok} = ${ratio.toFixed(2)}:1`);
						}
					}
				}
			}
		}

		assert.deepEqual(failures, [], `WCAG 2.1 AA failures:\n${failures.join("\n")}`);

		// Mobile HIG >= 44px touch targets in mobile agenda CSS
		const dayCellHeight = readRuleDecl(getRoot("components/schedule/mobile/agendaStyles/agendaDayStrip.css"), ".schedule-mobile-day-cell", "min-height");
		const chipHeight = readRuleDecl(getRoot("components/schedule/mobile/agendaStyles/agendaFilterChips.css"), ".schedule-mobile-filter-chip", "min-height");
		const navBtnHeight = readRuleDecl(getRoot("components/schedule/mobile/agendaStyles/agendaMonthNav.css"), ".schedule-mobile-nav-btn", "min-height");
		assert.ok(Number.parseInt(dayCellHeight ?? "0", 10) >= 44);
		assert.ok(Number.parseInt(chipHeight ?? "0", 10) >= 44);
		assert.ok(Number.parseInt(navBtnHeight ?? "0", 10) >= 44);
	});

	it("4. 10 migrated Patients & Schedule components render clean SSR markup with AA accent text tokens", () => {
		const noop = () => {};
		const basePatient = {
			id: "pat-1",
			organizationId: "org-1",
			fullName: "Тестов Пациент",
			phone: "+79990001122",
			familyGroupId: "fam-1",
		};
		const baseAppt = {
			id: "appt-1",
			organizationId: "org-1",
			patientId: "pat-1",
			doctorUserId: "doc-1",
			chairId: "ch-1",
			startsAt: "2026-12-30T10:00:00Z",
			endsAt: "2026-12-30T10:30:00Z",
			status: "planned" as const,
			reason: "Осмотр",
		};

		const renders: Array<readonly [string, string]> = [
			[
				"LabOrderCardItem",
				renderToStaticMarkup(
					<LabOrderCardItem
						order={{
							id: "lab-1",
							orderNumber: "ЗТЛ-12",
							status: "sent",
							toothFdi: "36",
							dueDate: "2026-12-31T10:00:00Z",
						}}
						onStatusTransition={noop}
					/>,
				),
			],
			[
				"PatientDocumentsBlanksMenu",
				renderToStaticMarkup(
					<PatientDocumentsBlanksMenu
						patient={basePatient}
						onClose={noop}
						onOpenFastPrint={noop}
					/>,
				),
			],
			[
				"DmsPolicyCard",
				renderToStaticMarkup(<DmsPolicyCard patient={basePatient} />),
			],
			[
				"FamilyPooledBalanceCard",
				renderToStaticMarkup(
					<FamilyPooledBalanceCard familyBalanceNumeric={15000} onNavigateTab={noop} />,
				),
			],
			[
				"MobilePatientFamilySection",
				renderToStaticMarkup(
					<MobilePatientFamilySection
						patient={basePatient}
						balanceRub={5000}
						money={(n) => `${n} ₽`}
						onSelectPatient={noop}
						onOpenFamilyTaxCertificate={noop}
					/>,
				),
			],
			[
				"AppointmentModalLabSection",
				renderToStaticMarkup(
					<AppointmentModalLabSection
						appointment={baseAppt}
						activeLabOrders={[
							{
								id: "lo-1",
								orderNumber: "14",
								patientId: "pat-1",
								status: "in_production",
								dueDate: "2026-12-31T12:00:00Z",
								workType: "Коронка",
								toothFdi: "11",
							},
						]}
					/>,
				),
			],
			[
				"ScheduleShiftAnalytics",
				renderToStaticMarkup(
					<ScheduleShiftAnalytics
						onOpenDoctorShiftDrawer={noop}
						onOpenChairDateRangeModal={noop}
					/>,
				),
			],
			[
				"QuickBookingDrawerFooter",
				renderToStaticMarkup(
					<QuickBookingDrawerFooter
						isSubmitting={false}
						hasCollision={false}
						isDirty={true}
						onSubmit={noop}
						onRequestClose={noop}
						onDiscardDraft={noop}
						onCopyConfirmation={noop}
					/>,
				),
			],
			[
				"ScheduleMobileWeekStrip",
				renderToStaticMarkup(
					<ScheduleMobileWeekStrip
						weekDays={[
							{
								dateIso: "2026-12-30",
								dayLabel: "Ср",
								dayNumber: 30,
								isToday: true,
								isSelected: true,
								hasAppointments: true,
								appointmentCount: 3,
							},
						]}
						onDateChange={noop}
					/>,
				),
			],
			[
				"WaitlistSlotBanner",
				renderToStaticMarkup(
					<WaitlistSlotBanner
						targetSlot={{
							appointmentId: "appt-1",
							startsAt: "2026-12-30T10:00:00Z",
							endsAt: "2026-12-30T10:30:00Z",
							doctorName: "Врач Тест",
							chairName: "Кресло 1",
						}}
						matchedCount={2}
					/>,
				),
			],
		];

		for (const [name, html] of renders) {
			assert.equal(TW_BARE_ACCENT_RE.test(html), false, `${name} emitted bare text-[var(--primary|--teal)]`);
			TW_BARE_ACCENT_RE.lastIndex = 0;
			assert.equal(TW_BG_ALPHA_RE.test(html), false, `${name} emitted low-contrast alpha tint`);
			TW_BG_ALPHA_RE.lastIndex = 0;
			assert.equal(TW_BG_TEAL_RE.test(html), false, `${name} emitted bg-[var(--teal)]`);
			TW_BG_TEAL_RE.lastIndex = 0;
			assert.equal(html.includes("--primary-rgb"), false, `${name} emitted --primary-rgb`);
			assert.equal(
				html.includes("var(--primary-text)") || html.includes("var(--teal-text)"),
				true,
				`${name} expected --primary-text or --teal-text`,
			);
		}
		assert.equal(renders[7]?.[1].includes("primary-button"), true, "QuickBookingDrawerFooter lost primary-button");
		assert.equal(renders[8]?.[1].includes("bg-[var(--primary)] text-[var(--primary-fg)]"), true, "ScheduleMobileWeekStrip selected pill lost primary fill");
		assert.equal(renders[8]?.[1].includes("bg-[var(--primary)] text-white"), false, "ScheduleMobileWeekStrip must not hardcode text-white");
		assert.equal(renders[9]?.[1].includes("bg-[var(--primary)] text-[var(--primary-fg)]"), true, "WaitlistSlotBanner badge lost primary fill");
		assert.equal(renders[9]?.[1].includes("bg-[var(--primary)] text-white"), false, "WaitlistSlotBanner must not hardcode text-white");
	});

	it("5. Negative guards prove pre-Batch88 legacy tokens fail WCAG 2.1 AA", () => {
		for (const theme of DARK_THEMES) {
			assert.ok(
				contrastRatio(resolveThemeColor("--primary", theme), resolveThemeColor("--paper", theme)) < 4.5,
				`Expected bare --primary on ${theme} --paper to fail AA`,
			);
		}
		for (const theme of ["dark", "night", "oled"] as const) {
			assert.ok(
				contrastRatio(resolveThemeColor("--teal", theme), resolveThemeColor("--paper", theme)) < 4.5,
				`Expected bare --teal on ${theme} --paper to fail AA`,
			);
		}
		assert.ok(
			contrastRatio(resolveThemeColor("--teal", "sakura"), resolveThemeColor("--paper-soft", "sakura")) < 4.5,
		);
		const white = parseColor("#ffffff");
		assert.ok(contrastRatio(white, parseColor("#0d9488")) < 4.5);
		for (const theme of ["ocean", "emerald", "cyber_xray"] as const) {
			assert.ok(
				contrastRatio(white, resolveThemeColor("--teal", theme)) < 4.5,
				`Expected white on --teal to fail AA in ${theme}`,
			);
		}
		for (const theme of ["light", "calm_teal", "sakura"] as const) {
			const p = resolveThemeColor("--primary", theme);
			const bg = alphaOver([p[0], p[1], p[2], 0.2], resolveThemeColor("--paper", theme));
			assert.ok(contrastRatio(resolveThemeColor("--primary-text", theme), bg) < 4.5);
		}
	});
});
