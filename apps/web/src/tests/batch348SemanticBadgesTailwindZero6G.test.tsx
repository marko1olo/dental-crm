/**
 * batch348SemanticBadgesTailwindZero6G.test.tsx
 *
 * PostCSS AST + 11-theme WCAG 2.1 AA + live SSR + pure function verification for Batch 348:
 * 1. `clinicalDiarySomaticNorm.css`: last non-test `border-color: var(--amber-soft, ...)`
 *    migrated to `var(--warn-border)` (with `--warn-fg`/`--warn-bg`/`--bad-line` clean tokens).
 * 2. 10 non-radiology semantic badge/alert modules + `PatientSearchResultRow.tsx`:
 *    - `PatientSearchResultRow` (real path: `patients/patientSearchAutocomplete/`), `ё` title
 *    - `FiscalReceiptStatusBadge` (all 7 statuses + fallback, zero `opacity-80` on receipt number)
 *    - `WarehouseStockAlertBadges` (calm soft-negative-stock warnings)
 *    - `fefoTrafficLightCore` (`getExpiryTrafficLight` + `getFefoTrafficLight`)
 *    - `AllergyChipsGrid` (Mandate `8y` calm norm chips without green screaming icons)
 *    - `clinicalToothStates` (distinct hues per pathology, verified `color-mix` AA)
 *    - `specialtyThemes` (6 distinct specialty badges, GridAppointmentCard contracts kept)
 *    - `PatientHeaderBalanceBadge` (`null`/`undefined`/`NaN` != `0 ₽`, `.dente-money`)
 *    - `PatientDuplicateConflictAlert` (`text-[var(--ink)]` body fixes `ocean` 4.12:1 AA)
 *    - `LabActionPromptModal` (`LabPromptHeader` + `LabPromptQuickPresets` + modal)
 *    - `PatientFamilyAndInsuranceWidget` (`null`/0/`+`/`-` balance + `text-current` icon)
 * 3. Every icon inside semantic badges carries `text-current shrink-0` (guards `B337` WCAG rule).
 */

import "../../testCssStub.mjs";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import type { Patient } from "@dental/shared";
import { AlertTriangle } from "lucide-react";
import postcss, { type Root, type Rule } from "postcss";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
	FiscalReceiptStatusBadge,
	type FiscalReceiptStatusBadgeProps,
	type FiscalReceiptStatusCode,
} from "../components/finance/FiscalReceiptStatusBadge.js";
import { WarehouseStockAlertBadges } from "../components/inventory/WarehouseStockAlertBadges.js";
import { getExpiryTrafficLight, getFefoTrafficLight } from "../components/inventory/fefo/fefoTrafficLightCore.js";
import { LabActionPromptModal, LabPromptHeader, LabPromptQuickPresets } from "../components/lab/LabActionPromptModal.js";
import { CLINICAL_TOOTH_STATES } from "../components/odontogram/clinical/clinicalToothStates.js";
import { PatientFamilyAndInsuranceWidget } from "../components/patients/PatientFamilyAndInsuranceWidget.js";
import { PatientHeaderBalanceBadge } from "../components/patients/headerModules/PatientHeaderBalanceBadge.js";
import { PatientDuplicateConflictAlert } from "../components/patients/patientCreation/PatientDuplicateConflictAlert.js";
import { PatientSearchResultRow } from "../components/patients/patientSearchAutocomplete/PatientSearchResultRow.js";
import { AllergyChipsGrid } from "../components/patients/tabs/generalInfo/AllergyChipsGrid.js";
import { getDoctorSpecialtyTheme } from "../components/schedule/appointmentCard/specialtyThemes.js";
import type { ThemeMode } from "../lib/themeClasses.js";
import {
	contrastRatio,
	parseColor,
	parseTokensCss,
	resolveToken,
	type Rgba,
} from "./helpers/cssTokenContrast.js";

const WEB_SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const TOKENS_RAW = readFileSync(path.join(WEB_SRC, "styles/layers/01-tokens.css"), "utf8");
const SOMATIC_NORM_REL = "components/visit/diaryStyles/clinicalDiarySomaticNorm.css";
const SOMATIC_NORM_RAW = readFileSync(path.join(WEB_SRC, SOMATIC_NORM_REL), "utf8");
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
const RAW_TW_TARGET_RE = /\b(?:bg|border|hover:bg)-(?:emerald|rose|amber)-(?:500|600)\/(?:10|15)\b/;
const RAW_TW_500_15_RE = /\b(?:bg|border|hover:bg)-(?:emerald|rose|amber|orange|blue|purple|red)-(?:500|600)\/(?:10|15)\b/;
const RAW_TW_ICON_COLOR_RE = /\btext-(?:emerald|rose|amber|orange)-(?:400|500|600)\b/;
const AMBER_SOFT_BORDER_RE = /border-color\s*:\s*var\(\s*--amber-soft/i;
const VAR_FALLBACK_RE = /var\(\s*--[\w-]+\s*,/;
const VAR_TOKEN_RE = /var\(\s*(--[\w-]+)/g;

const NOOP = () => undefined;

const BASE_PATIENT: Patient = {
	id: "pat-348",
	organizationId: "org-348",
	status: "active",
	fullName: "Тестов Алексей Петрович",
	phone: "+7 999 000-00-00",
	birthDate: "1990-05-15",
	gender: "male",
	email: null,
	notes: null,
	administrativeProfile: null,
	balanceRub: 4500,
	createdAt: "2026-01-01T00:00:00.000Z",
	updatedAt: "2026-01-01T00:00:00.000Z",
};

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

function mixRgb(a: Rgba, b: Rgba, weightA: number): Rgba {
	const wB = 1 - weightA;
	return [
		a[0] * weightA + b[0] * wB,
		a[1] * weightA + b[1] * wB,
		a[2] * weightA + b[2] * wB,
		a[3] * weightA + b[3] * wB,
	];
}

function assertCleanSemanticMarkup(label: string, html: string): void {
	assert.equal(RAW_TW_500_15_RE.test(html), false, `${label} leaked raw Tailwind 500/10|15 status class: ${html}`);
	assert.equal(RAW_TW_ICON_COLOR_RE.test(html), false, `${label} leaked raw icon color class: ${html}`);
}

function assertSvgIconsUseTextCurrent(label: string, html: string): void {
	const svgs = html.match(/<svg\b[^>]*>/g) ?? [];
	assert.ok(svgs.length > 0, `${label} expected at least one SVG icon`);
	for (const svgTag of svgs) {
		assert.equal(
			svgTag.includes("text-current") && svgTag.includes("shrink-0"),
			true,
			`${label} SVG icon must carry text-current shrink-0: ${svgTag}`,
		);
	}
}

describe("Batch 348 — Semantic badges, zero raw Tailwind 500/15, WCAG AA & calm clinical UI (6G)", () => {
	it("1. clinicalDiarySomaticNorm.css migrates border-color off --amber-soft with 0 var() fallbacks", () => {
		const root = postcss.parse(SOMATIC_NORM_RAW, { from: SOMATIC_NORM_REL });

		const amberSel = ".clinical-diary__btn--amber, .vde-043__btn--amber";
		const amberHoverSel = ".clinical-diary__btn--amber:hover:not(:disabled), .vde-043__btn--amber:hover:not(:disabled)";

		assert.equal(readRuleDecl(root, amberSel, "color"), "var(--warn-fg)");
		assert.equal(readRuleDecl(root, amberSel, "border-color"), "var(--warn-border)");
		assert.equal(readRuleDecl(root, amberHoverSel, "background"), "var(--warn-bg)");
		assert.equal(readRuleDecl(root, amberHoverSel, "color"), "var(--warn-fg)");

		root.walkDecls((decl) => {
			assert.equal(
				AMBER_SOFT_BORDER_RE.test(`${decl.prop}: ${decl.value}`),
				false,
				`Unexpected --amber-soft border in ${SOMATIC_NORM_REL}:${decl.source?.start?.line ?? 0}`,
			);
			assert.equal(
				VAR_FALLBACK_RE.test(decl.value),
				false,
				`Unexpected var() fallback in ${SOMATIC_NORM_REL}:${decl.source?.start?.line ?? 0} ${decl.prop}: ${decl.value}`,
			);
			for (const match of decl.value.matchAll(VAR_TOKEN_RE)) {
				const token = match[1];
				if (!token) continue;
				assert.ok(resolveToken(PARSED_TOKENS, token, null), `Undefined token ${token} in :root`);
				for (const theme of ALL_11_THEMES) {
					assert.ok(resolveToken(PARSED_TOKENS, token, theme), `Undefined token ${token} in ${theme}`);
				}
			}
		});
	});

	it("2. PatientSearchResultRow renders semantic fuzzy/somatic/balance badges, ё title & hides null balance", () => {
		const rowHtml = renderToStaticMarkup(
			React.createElement(PatientSearchResultRow, {
				item: {
					patient: BASE_PATIENT,
					score: 80,
					isFuzzy: true,
					suggestedName: "Тестов",
					fullNameHighlights: [{ text: BASE_PATIENT.fullName, isMatch: true }],
					phoneHighlights: [{ text: BASE_PATIENT.phone ?? "", isMatch: false }],
				},
				isSelected: false,
				somaticBadge: { label: "Стоп-фактор", isCritical: true },
				onSelect: NOOP,
				onMouseEnter: NOOP,
			}),
		);
		assertCleanSemanticMarkup("PatientSearchResultRow(critical+deposit)", rowHtml);
		assert.ok(rowHtml.includes("Нечёткое совпадение: Тестов"));
		assert.ok(rowHtml.includes("bg-[var(--warn-bg)] text-[var(--warn-fg)] border border-[var(--warn-border)]"));
		assert.ok(rowHtml.includes("bg-[var(--bad-bg)] text-[var(--bad-fg)] border border-[var(--bad-line)]"));
		assert.ok(rowHtml.includes("bg-[var(--ok-bg)] text-[var(--ok-fg)] border-[var(--ok-border)]"));
		const fuzzyMatch = rowHtml.match(/data-testid="patient-search-fuzzy-badge"[^>]*>([\s\S]*?)<\/span>\s*<span/);
		assert.ok(fuzzyMatch?.[1], "Missing fuzzy badge markup");
		assertSvgIconsUseTextCurrent("PatientSearchResultRow(fuzzy)", fuzzyMatch[1]);
		const somaticMatch = rowHtml.match(/title="Клинический стоп-фактор: Стоп-фактор"[^>]*>([\s\S]*?)<\/span>\s*<\/div>/);
		assert.ok(somaticMatch?.[1], "Missing somatic badge markup");
		assertSvgIconsUseTextCurrent("PatientSearchResultRow(somatic)", somaticMatch[1]);

		const nullPatient: Patient = { ...BASE_PATIENT, id: "pat-null", balanceRub: null };
		const nullRowHtml = renderToStaticMarkup(
			React.createElement(PatientSearchResultRow, {
				item: {
					patient: nullPatient,
					score: 90,
					isFuzzy: false,
					fullNameHighlights: [{ text: nullPatient.fullName, isMatch: true }],
					phoneHighlights: [],
				},
				isSelected: false,
				somaticBadge: { label: "Риск", isCritical: false },
				onSelect: NOOP,
				onMouseEnter: NOOP,
			}),
		);
		assertCleanSemanticMarkup("PatientSearchResultRow(warn+null)", nullRowHtml);
		assert.equal(nullRowHtml.includes("bg-[var(--ok-bg)]"), false);
		assert.equal(nullRowHtml.includes("Аванс"), false);
		assert.equal(nullRowHtml.includes("Долг"), false);
	});

	it("3. FiscalReceiptStatusBadge renders all 7 statuses + fallback cleanly with text-current icons", () => {
		const statuses: readonly FiscalReceiptStatusCode[] = [
			"fiscalized",
			"pending",
			"pending_fiscal_sync",
			"offline_buffered",
			"refund",
			"correction",
			"error",
		];
		for (const status of statuses) {
			const html = renderToStaticMarkup(
				React.createElement(FiscalReceiptStatusBadge, {
					status,
					receiptNumber: "Ч-042",
					showDetails: true,
					fiscalDocumentNumber: "102",
				}),
			);
			assertCleanSemanticMarkup(`FiscalReceiptStatusBadge(${status})`, html);
			assertSvgIconsUseTextCurrent(`FiscalReceiptStatusBadge(${status})`, html);
			assert.equal(html.includes("opacity-80"), false, "Receipt number must stay full contrast without opacity-80");
		}
		const fallbackProps: FiscalReceiptStatusBadgeProps = Object.assign(
			{ status: "fiscalized" as const },
			{ status: "unmapped_future_status" },
		);
		const fallbackHtml = renderToStaticMarkup(
			React.createElement(FiscalReceiptStatusBadge, fallbackProps),
		);
		assertCleanSemanticMarkup("FiscalReceiptStatusBadge(fallback)", fallbackHtml);
		assert.ok(fallbackHtml.includes("bg-[var(--ok-bg)] text-[var(--ok-fg)] border-[var(--ok-border)]"));
	});

	it("4. WarehouseStockAlertBadges & fefoTrafficLightCore use calm semantic tokens without regressions", () => {
		const warnHtml = renderToStaticMarkup(
			React.createElement(WarehouseStockAlertBadges, {
				metrics: {
					overdraftCount: 2,
					zeroStockCount: 1,
					zeroStockNoThresholdCount: 1,
					lowStockCount: 3,
					expiredCount: 0,
					expiringSoonCount: 4,
					hasAlerts: true,
				},
			}),
		);
		assertCleanSemanticMarkup("WarehouseStockAlertBadges(warn)", warnHtml);
		assertSvgIconsUseTextCurrent("WarehouseStockAlertBadges(warn)", warnHtml);
		assert.ok(warnHtml.includes("Ожидается поставка (дефицит: 2 поз.)"));
		assert.ok(warnHtml.includes("bg-[var(--warn-bg)] border border-[var(--warn-border)] text-[var(--warn-fg)]"));
		assert.equal(warnHtml.includes("bg-[var(--bad-bg)]"), false);

		const expHtml = renderToStaticMarkup(
			React.createElement(WarehouseStockAlertBadges, {
				metrics: {
					overdraftCount: 0,
					zeroStockCount: 0,
					zeroStockNoThresholdCount: 0,
					lowStockCount: 0,
					expiredCount: 2,
					expiringSoonCount: 1,
					hasAlerts: true,
				},
			}),
		);
		assertCleanSemanticMarkup("WarehouseStockAlertBadges(expired)", expHtml);
		assertSvgIconsUseTextCurrent("WarehouseStockAlertBadges(expired)", expHtml);
		assert.ok(expHtml.includes("bg-[var(--bad-bg)] border-[var(--bad-line)] text-[var(--bad-fg)]"));

		const ref = new Date("2026-09-24T00:00:00Z");
		const expiryCases = [
			getExpiryTrafficLight("2026-08-01", ref),
			getExpiryTrafficLight("2026-10-10", ref),
			getExpiryTrafficLight("2027-05-01", ref),
			getExpiryTrafficLight("2026-11-15", ref),
			getExpiryTrafficLight(null, ref),
		];
		for (const item of expiryCases) {
			assertCleanSemanticMarkup(`getExpiryTrafficLight(${item.status})`, item.className);
		}
		assert.ok(expiryCases[0]?.className.includes("var(--bad-bg)"));
		assert.ok(expiryCases[1]?.className.includes("var(--warn-bg)"));
		assert.ok(expiryCases[2]?.className.includes("var(--ok-bg)"));
		assert.equal(expiryCases[0]?.isBlocked, true);

		const fefoCases = [
			getFefoTrafficLight("2026-08-01", ref),
			getFefoTrafficLight("2026-09-24", ref),
			getFefoTrafficLight("2026-10-10", ref),
			getFefoTrafficLight("2027-05-01", ref),
			getFefoTrafficLight(null, ref),
		];
		for (const item of fefoCases) {
			assertCleanSemanticMarkup(`getFefoTrafficLight(${item.status})`, `${item.bgClass} ${item.textClass} ${item.borderClass}`);
		}
		assert.equal(fefoCases[0]?.dotColor, "#ef4444");
		assert.equal(fefoCases[2]?.dotColor, "#f59e0b");
		assert.equal(fefoCases[3]?.dotColor, "#10b981");
		assert.equal(fefoCases[4]?.bgClass, "bg-[var(--paper-soft)]");
	});

	it("5. AllergyChipsGrid stays calm on norm (8y) and activates semantic tokens only when filled", () => {
		const normHtml = renderToStaticMarkup(
			React.createElement(AllergyChipsGrid, {
				currentProfile: {
					pregnancyTrimester: "none",
					hasPenicillinAllergy: false,
					hasNsaidAllergy: false,
					hasLatexAllergy: false,
				},
				onToggleAllergy: NOOP,
			}),
		);
		assertCleanSemanticMarkup("AllergyChipsGrid(norm)", normHtml);
		assertSvgIconsUseTextCurrent("AllergyChipsGrid(norm)", normHtml);
		assert.equal(normHtml.includes("var(--bad-bg)"), false);
		assert.equal(normHtml.includes("var(--warn-bg)"), false);

		const activeHtml = renderToStaticMarkup(
			React.createElement(AllergyChipsGrid, {
				currentProfile: {
					pregnancyTrimester: "none",
					hasPenicillinAllergy: true,
					hasNsaidAllergy: true,
					hasLatexAllergy: true,
				},
				onToggleAllergy: NOOP,
			}),
		);
		assertCleanSemanticMarkup("AllergyChipsGrid(active)", activeHtml);
		assertSvgIconsUseTextCurrent("AllergyChipsGrid(active)", activeHtml);
		assert.ok(activeHtml.includes("bg-[var(--bad-bg)] text-[var(--bad-fg)] border-[var(--bad-line)]"));
		assert.ok(activeHtml.includes("bg-[var(--warn-bg)] text-[var(--warn-fg)] border-[var(--warn-border)]"));
	});

	it("6. clinicalToothStates & specialtyThemes keep distinct hues per pathology/specialty", () => {
		const distinctStates = [
			"Healthy",
			"Caries",
			"Filled",
			"Pulpitis",
			"Periodontitis",
			"Crown",
			"Implant",
			"Planned_Implant",
			"Missing",
			"Retained",
			"Root",
		] as const;
		const migratedStates = new Set(["Healthy", "Caries", "Filled", "Pulpitis", "Implant", "Missing", "Root"]);
		const seenBadges = new Set<string>();
		for (const state of distinctStates) {
			const desc = CLINICAL_TOOTH_STATES[state];
			assert.ok(desc, `Missing descriptor for ${state}`);
			const combined = `${desc.colorClass} ${desc.badgeBg} ${desc.badgeText} ${desc.badgeBorder}`;
			if (migratedStates.has(state)) {
				assertCleanSemanticMarkup(`CLINICAL_TOOTH_STATES.${state}`, combined);
			} else {
				assert.equal(RAW_TW_TARGET_RE.test(combined), false, `CLINICAL_TOOTH_STATES.${state} leaked raw emerald/rose/amber 500/10|15: ${combined}`);
			}
			const signature = `${desc.badgeBg}|${desc.badgeText}|${desc.badgeBorder}`;
			assert.equal(
				seenBadges.has(signature),
				false,
				`Clinical pathology '${state}' collapsed onto duplicate badge style: ${signature}`,
			);
			seenBadges.add(signature);
		}
		assert.ok(CLINICAL_TOOTH_STATES.Pulpitis.badgeBg.includes("var(--violet-50)"));
		assert.ok(CLINICAL_TOOTH_STATES.Root.badgeBg.includes("var(--warn-bg)"));

		const specialties = ["therapist", "orthopedist", "surgeon", "orthodontist", "hygienist", "pediatric"] as const;
		const migratedSpecs = new Set(["surgeon", "orthodontist", "hygienist", "pediatric"]);
		const seenSpecBadges = new Set<string>();
		for (const key of specialties) {
			const theme = getDoctorSpecialtyTheme(key);
			assert.ok(theme, `Missing theme for ${key}`);
			const badgeRe = migratedSpecs.has(key) ? RAW_TW_500_15_RE : RAW_TW_TARGET_RE;
			assert.equal(badgeRe.test(theme.badgeClass), false, `Specialty ${key} badgeClass leaked raw status 500/15: ${theme.badgeClass}`);
			assert.equal(seenSpecBadges.has(theme.badgeClass), false, `Duplicate specialty badgeClass for ${key}`);
			seenSpecBadges.add(theme.badgeClass);
		}
		assert.equal(getDoctorSpecialtyTheme("surgeon")?.badgeClass, "bg-[var(--bad-bg)] text-[var(--bad-fg)] border-[var(--bad-line)]");
		assert.equal(getDoctorSpecialtyTheme("orthodontist")?.badgeClass, "bg-[var(--ok-bg)] text-[var(--ok-fg)] border-[var(--ok-border)]");
		assert.equal(getDoctorSpecialtyTheme("pediatric")?.badgeClass, "bg-[var(--warn-bg)] text-[var(--warn-fg)] border-[var(--warn-border)]");
	});

	it("7. Balance badges, duplicate alert & LabActionPromptModal honour null honesty, .dente-money & semantic tokens", () => {
		const posBal = renderToStaticMarkup(React.createElement(PatientHeaderBalanceBadge, { balance: 12000 }));
		const negBal = renderToStaticMarkup(React.createElement(PatientHeaderBalanceBadge, { balance: -3500 }));
		const zeroBal = renderToStaticMarkup(React.createElement(PatientHeaderBalanceBadge, { balance: 0 }));
		const nullBal = renderToStaticMarkup(React.createElement(PatientHeaderBalanceBadge, { balance: null }));
		const nanBal = renderToStaticMarkup(React.createElement(PatientHeaderBalanceBadge, { balance: Number.NaN }));

		for (const [name, html] of [["pos", posBal], ["neg", negBal], ["zero", zeroBal], ["null", nullBal], ["nan", nanBal]] as const) {
			assertCleanSemanticMarkup(`PatientHeaderBalanceBadge(${name})`, html);
			assertSvgIconsUseTextCurrent(`PatientHeaderBalanceBadge(${name})`, html);
			assert.ok(html.includes("dente-money"));
			assert.equal(html.includes("opacity-80"), false);
		}
		assert.ok(posBal.includes("bg-[var(--ok-bg)] text-[var(--ok-fg)]"));
		assert.ok(negBal.includes("bg-[var(--bad-bg)] text-[var(--bad-fg)]"));
		assert.ok(zeroBal.includes("0 ₽"));
		assert.equal(nullBal.includes("0 ₽"), false);
		assert.ok(nullBal.includes("Баланс не рассчитан"));
		assert.ok(nanBal.includes("Баланс не рассчитан"));

		const dupHtml = renderToStaticMarkup(
			React.createElement(PatientDuplicateConflictAlert, {
				duplicateConflict: {
					message: "Совпадает номер телефона",
					existingPatientId: "pat-existing",
					isNameOnlyDuplicate: true,
				},
				onCreateAsNewDuplicate: NOOP,
				onSelectExistingPatient: NOOP,
			}),
		);
		assertCleanSemanticMarkup("PatientDuplicateConflictAlert", dupHtml);
		assertSvgIconsUseTextCurrent("PatientDuplicateConflictAlert", dupHtml);
		assert.ok(dupHtml.includes("m-0 text-[var(--ink)]"));
		assert.equal(dupHtml.includes("text-[var(--muted)]"), false, "Muted body inside warn-bg fails WCAG AA in ocean");

		const headerDangerHtml = renderToStaticMarkup(
			React.createElement(LabPromptHeader, {
				title: "Отменить наряд",
				isDanger: true,
				icon: React.createElement(AlertTriangle, { className: "w-4 h-4 text-current shrink-0" }),
				onClose: NOOP,
			}),
		);
		const presetsHtml = renderToStaticMarkup(
			React.createElement(LabPromptQuickPresets, {
				quickPresets: ["Брак каркаса", "Цвет"],
				value: "Брак каркаса",
				onSelect: NOOP,
			}),
		);
		const modalHtml = renderToStaticMarkup(
			React.createElement(LabActionPromptModal, {
				state: { title: "Возврат в лабораторию", submitVariant: "danger", quickPresets: ["Трещина"], onSubmit: NOOP },
				onClose: NOOP,
			}),
		);
		for (const [name, html] of [["LabPromptHeader", headerDangerHtml], ["LabPromptQuickPresets", presetsHtml], ["LabActionPromptModal", modalHtml]] as const) {
			assertCleanSemanticMarkup(name, html);
		}
		assert.ok(headerDangerHtml.includes("bg-[var(--bad-bg)] text-[var(--bad-fg)]"));
		assert.ok(presetsHtml.includes("bg-[var(--bad-bg)] border-[var(--bad-line)] text-[var(--bad-fg)] font-bold"));

		const famPos = renderToStaticMarkup(
			React.createElement(PatientFamilyAndInsuranceWidget, { patient: BASE_PATIENT, patientBalance: 45000 }),
		);
		const famNeg = renderToStaticMarkup(
			React.createElement(PatientFamilyAndInsuranceWidget, { patient: BASE_PATIENT, patientBalance: -3200 }),
		);
		const famNull = renderToStaticMarkup(
			React.createElement(PatientFamilyAndInsuranceWidget, { patient: BASE_PATIENT, patientBalance: null }),
		);
		assertCleanSemanticMarkup("PatientFamilyAndInsuranceWidget(pos)", famPos);
		assertCleanSemanticMarkup("PatientFamilyAndInsuranceWidget(neg)", famNeg);
		assertCleanSemanticMarkup("PatientFamilyAndInsuranceWidget(null)", famNull);
		assert.ok(famPos.includes("bg-[var(--ok-bg)] text-[var(--ok-fg)]"));
		assert.ok(famNeg.includes("bg-[var(--bad-bg)] text-[var(--bad-fg)]"));
		assert.equal(famNull.includes("patient-quick-balance-btn"), false);
		assert.equal(famPos.includes("text-[var(--success-ink)]"), false);
	});

	it("8. 11-theme × 5-backdrop WCAG 2.1 AA passes for all pairs & color-mix blends; negative controls catch regressions", () => {
		const tokenPairs: ReadonlyArray<readonly [string, string]> = [
			["--ok-fg", "--ok-bg"],
			["--warn-fg", "--warn-bg"],
			["--bad-fg", "--bad-bg"],
			["--info-fg", "--info-bg"],
			["--violet-700", "--violet-50"],
			["--ink", "--warn-bg"],
		];
		const failures: string[] = [];
		for (const theme of ALL_11_THEMES) {
			for (const backdropTok of SOLID_BACKDROPS) {
				const backdrop = parseColor(resolveToken(PARSED_TOKENS, backdropTok, theme)?.value ?? "#ffffff");
				const solid = (tok: string): Rgba => {
					const entry = resolveToken(PARSED_TOKENS, tok, theme);
					assert.ok(entry, `Missing ${tok} in ${theme}`);
					const c = parseColor(entry.value);
					return c[3] < 1 ? alphaOver(c, backdrop) : c;
				};
				for (const [fgTok, bgTok] of tokenPairs) {
					const bg = solid(bgTok);
					const rawFg = parseColor(resolveToken(PARSED_TOKENS, fgTok, theme)?.value ?? "#000000");
					const fg = rawFg[3] < 1 ? alphaOver(rawFg, bg) : rawFg;
					const ratio = contrastRatio(fg, bg);
					if (ratio < 4.5) failures.push(`${theme}/${backdropTok} ${fgTok} on ${bgTok}: ${ratio.toFixed(2)}:1`);
				}
				const pulpFg = mixRgb(solid("--bad-fg"), solid("--violet-700"), 0.55);
				const pulpBg = mixRgb(solid("--bad-bg"), solid("--violet-50"), 0.55);
				const pulpRatio = contrastRatio(pulpFg, pulpBg);
				if (pulpRatio < 4.5) failures.push(`${theme}/${backdropTok} Pulpitis mix: ${pulpRatio.toFixed(2)}:1`);

				const rootFg = mixRgb(solid("--bad-fg"), solid("--warn-fg"), 0.6);
				const rootBg = mixRgb(solid("--bad-bg"), solid("--warn-bg"), 0.6);
				const rootRatio = contrastRatio(rootFg, rootBg);
				if (rootRatio < 4.5) failures.push(`${theme}/${backdropTok} Root mix: ${rootRatio.toFixed(2)}:1`);
			}
		}
		assert.deepEqual(failures, [], `WCAG AA failures:\n${failures.join("\n")}`);

		// Synthetic negative controls proving guards fail when legacy classes/tokens return
		assert.equal(RAW_TW_500_15_RE.test("bg-emerald-500/15"), true);
		assert.equal(RAW_TW_500_15_RE.test("bg-rose-500/15"), true);
		assert.equal(RAW_TW_500_15_RE.test("bg-amber-500/15"), true);
		assert.equal(RAW_TW_500_15_RE.test("bg-[var(--ok-bg)] text-[var(--ok-fg)]"), false);
		assert.equal(AMBER_SOFT_BORDER_RE.test("border-color: var(--amber-soft, rgba(217, 119, 6, 0.35))"), true);
		assert.equal(AMBER_SOFT_BORDER_RE.test("border-color: var(--warn-border)"), false);

		assert.throws(() => assertSvgIconsUseTextCurrent("neg", '<svg class="w-4 h-4 shrink-0"></svg>'));

		const oceanStrong = parseColor(resolveToken(PARSED_TOKENS, "--paper-strong", "ocean")?.value ?? "#000000");
		const oceanWarnBg = alphaOver(parseColor(resolveToken(PARSED_TOKENS, "--warn-bg", "ocean")?.value ?? "#000000"), oceanStrong);
		const oceanMuted = parseColor(resolveToken(PARSED_TOKENS, "--muted", "ocean")?.value ?? "#000000");
		assert.ok(contrastRatio(oceanMuted, oceanWarnBg) < 4.5, "ocean --muted on --warn-bg must fail AA (< 4.5:1)");

		const lightOkFg = parseColor(resolveToken(PARSED_TOKENS, "--ok-fg", "light")?.value ?? "#000000");
		const lightTealSoft = parseColor(resolveToken(PARSED_TOKENS, "--teal-soft", "light")?.value ?? "#000000");
		assert.ok(contrastRatio(lightOkFg, lightTealSoft) < 4.5, "light --ok-fg on --teal-soft must fail AA (< 4.5:1)");
	});
});
