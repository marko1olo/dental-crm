/**
 * batch376VisitSettingsStagePipelineBadgesZero6G.test.tsx
 *
 * TS AST + 11-theme × 5-backdrop WCAG 2.1 AA + Darkroom + live React 19 SSR verification
 * for Batch 376: final 12 non-schedule/non-radiology files migrated off `(emerald|rose|amber)-500/15`
 * and companion raw Tailwind palette classes to canonical semantic tokens (`--ok-*`, `--warn-*`,
 * `--bad-*`, `--info-*`, `--teal-*`, `--primary-*`, `--violet-700`).
 *
 * Rules guarded:
 * - Zero raw Tailwind palette classes across all 12 files (`emerald|rose|amber|cyan|blue|indigo|sky|teal|slate|zinc|red|green|gray|white|black`).
 * - Zero `var(--token, fallback)` ghosts, zero `animate-pulse`/`animate-ping`/`animate-bounce`, zero `kopecksTo*(Number(`.
 * - Solid `bg-[var(--paper)]` wrapper around nested badges inside `bg-[var(--teal-surface)]`
 *   (`VisitPlanStageHandoffBanner`, `ChairsideTeethQuickSelector`) lifting `emerald/--paper-strong`
 *   above WCAG 2.1 AA (`>= 4.5:1`) instead of `4.12:1` / `4.46:1`.
 * - `DoctorCbctSettingsModal` canonical/custom header tokens resolve with `>= 4.5:1` across both 11 light/dark themes AND `DARKROOM_TOKEN_SCOPE` (`B403` removed dead `DoctorCbctModalHeader.tsx`).
 * - `getPatientInitials` delegates to `formatPatientInitials` (ROT-051: no `"+("` leakage).
 * - All `readFileSync` calls stay strictly at module scope (`B344`).
 */

import "../../testCssStub.mjs";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import {
	toExactKopecks,
	type DoctorPieceRatePayoutResult,
	type Patient,
	type ServiceCatalogItem,
} from "@dental/shared";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ts from "typescript";
import { DARKROOM_TOKEN_SCOPE } from "../components/imaging/darkroomTokens.js";
import { SettingsPricesCategoryGroup } from "../components/settings/SettingsPricesCategoryGroup.js";
import { DoctorCbctSettingsModal } from "../components/settings/DoctorCbctSettingsModal.js";
import { PieceRateSummaryCard } from "../components/settings/owner/pieceRateModules/PieceRateSummaryCard.js";
import { StageFooterLabOrderButtons } from "../components/treatment-plans/stageFooter/StageFooterLabOrderButtons.js";
import type { TreatmentPlanStage } from "../components/treatment-plans/types/planStageTypes.js";
import { CitoEmergencyIntakeModal } from "../components/visit/CitoEmergencyIntakeModal.js";
import { VisitPlanStageHandoffBanner } from "../components/visit/VisitPlanStageHandoffBanner.js";
import type {
	ClinicalChunk1142,
	GroupedClinicalProcedure,
} from "../components/visit/clinicalCatalog/clinicalProtocolsTypes.js";
import { ClinicalDiagnosesGrid } from "../components/visit/clinicalCatalog/modalModules/ClinicalDiagnosesGrid.js";
import { ClinicalProcedureCard } from "../components/visit/clinicalCatalog/modalModules/ClinicalProcedureCard.js";
import {
	getPatientInitials,
	IntakePatientsCardGridColumn,
} from "../components/visit/intakeCockpitModules/IntakePatientsCardGridColumn.js";
import { ChairsideTeethQuickSelector } from "../components/visit/mobileChairside/ChairsideTeethQuickSelector.js";
import { ToothQuickStatusSheet } from "../components/visit/mobileChairside/ToothQuickStatusSheet.js";
import type { ThemeMode } from "../lib/themeClasses.js";
import { TreatmentPipelineToolbar } from "../pages/coordinator/pipeline/TreatmentPipelineToolbar.js";
import {
	contrastRatio,
	parseColor,
	parseTokensCss,
	resolveToken,
	type Rgba,
} from "./helpers/cssTokenContrast.js";

const WEB_SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const TOKENS_RAW = readFileSync(path.join(WEB_SRC, "styles/layers/01-tokens.css"), "utf8");
const PARSED_TOKENS = parseTokensCss(TOKENS_RAW);

const TARGET_12_FILES = [
	"components/settings/SettingsPricesCategoryGroup.tsx",
	"components/settings/DoctorCbctSettingsModal.tsx",
	"components/settings/owner/pieceRateModules/PieceRateSummaryCard.tsx",
	"components/treatment-plans/stageFooter/StageFooterLabOrderButtons.tsx",
	"components/visit/CitoEmergencyIntakeModal.tsx",
	"components/visit/VisitPlanStageHandoffBanner.tsx",
	"components/visit/clinicalCatalog/modalModules/ClinicalDiagnosesGrid.tsx",
	"components/visit/clinicalCatalog/modalModules/ClinicalProcedureCard.tsx",
	"components/visit/intakeCockpitModules/IntakePatientsCardGridColumn.tsx",
	"components/visit/mobileChairside/ChairsideTeethQuickSelector.tsx",
	"components/visit/mobileChairside/ToothQuickStatusSheet.tsx",
	"pages/coordinator/pipeline/TreatmentPipelineToolbar.tsx",
] as const;

const SOURCE_RECORDS = TARGET_12_FILES.map((relPath) => ({
	relPath,
	source: readFileSync(path.join(WEB_SRC, relPath), "utf8"),
}));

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
const RAW_TW_PALETTE_RE =
	/\b(?:bg|text|border|hover:bg|hover:border|hover:text|dark:bg|dark:text|dark:border|ring|from|to|via)-(?:emerald|rose|amber|cyan|blue|indigo|sky|teal|slate|zinc|red|green|gray|white|black)(?:-\d{2,3})?(?:\/\d+)?\b/;
const RAW_500_15_RE = /\b(?:emerald|rose|amber)-500\/15\b/;
const VAR_FALLBACK_RE = /var\(\s*--[\w-]+\s*,/;
const VAR_REF_RE = /var\(\s*(--[\w-]+)/g;
const MOTION_NOISE_RE = /\banimate-(?:pulse|ping|bounce)\b/;
const KOPECKS_NUMBER_RE = /kopecksTo\w*\(\s*Number\(/;
const NOOP = () => undefined;

function alphaOver(top: Rgba, bottom: Rgba): Rgba {
	return [
		top[3] * top[0] + (1 - top[3]) * bottom[0],
		top[3] * top[1] + (1 - top[3]) * bottom[1],
		top[3] * top[2] + (1 - top[3]) * bottom[2],
		1,
	];
}

function resolveColor(token: string, theme: Exclude<ThemeMode, "auto">): Rgba {
	const entry = resolveToken(PARSED_TOKENS, token, theme);
	assert.ok(entry, `Missing token ${token} in ${theme}`);
	return parseColor(entry.value);
}

function resolveDarkroomColor(expr: string, depth = 0): Rgba {
	assert.ok(depth <= 6, `Cyclic Darkroom token reference: ${expr}`);
	const trimmed = expr.trim();
	const match = /^var\(\s*(--[\w-]+)\s*\)$/.exec(trimmed);
	if (match?.[1]) {
		const tok = match[1];
		const scoped = DARKROOM_TOKEN_SCOPE[tok as `--${string}`];
		if (scoped) return resolveDarkroomColor(scoped, depth + 1);
		return resolveColor(tok, "light");
	}
	return parseColor(trimmed);
}

function scanTsStringLiterals(relPath: string, source: string, pattern: RegExp): string[] {
	const re = new RegExp(pattern.source, pattern.flags);
	const hits: string[] = [];
	const sf = ts.createSourceFile(relPath, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
	const visit = (node: ts.Node): void => {
		if (
			ts.isStringLiteral(node) ||
			ts.isNoSubstitutionTemplateLiteral(node) ||
			ts.isTemplateHead(node) ||
			ts.isTemplateMiddle(node) ||
			ts.isTemplateTail(node)
		) {
			if (re.test(node.text)) {
				const { line } = sf.getLineAndCharacterOfPosition(node.getStart(sf));
				hits.push(`${relPath}:${line + 1} ${node.text.trim()}`);
			}
		}
		ts.forEachChild(node, visit);
	};
	visit(sf);
	return hits;
}

function assertIconsHaveCurrentShrink(label: string, html: string): void {
	const svgs = html.match(/<svg\b[^>]*>/g) ?? [];
	assert.ok(svgs.length > 0, `${label} expected at least one SVG icon`);
	for (const tag of svgs) {
		assert.equal(
			tag.includes("text-current") && tag.includes("shrink-0"),
			true,
			`${label} SVG icon must carry text-current shrink-0: ${tag}`,
		);
	}
}

describe("Batch 376 — 12 visit/settings/stage/pipeline files zero raw 500/15, Darkroom & WCAG AA (6G)", () => {
	it("1. TS AST: all 12 files have 0 raw Tailwind palette classes, 0 var() fallbacks, 0 motion noise, 0 kopecksTo*(Number(), and resolved tokens", () => {
		const violations: string[] = [];
		const unresolved: string[] = [];

		for (const { relPath, source } of SOURCE_RECORDS) {
			violations.push(...scanTsStringLiterals(relPath, source, RAW_TW_PALETTE_RE));
			violations.push(...scanTsStringLiterals(relPath, source, RAW_500_15_RE));
			violations.push(...scanTsStringLiterals(relPath, source, VAR_FALLBACK_RE));
			violations.push(...scanTsStringLiterals(relPath, source, MOTION_NOISE_RE));
			if (KOPECKS_NUMBER_RE.test(source)) {
				violations.push(`${relPath}: forbidden kopecksTo*(Number(`);
			}

			for (const literal of scanTsStringLiterals(relPath, source, VAR_REF_RE)) {
				for (const m of literal.matchAll(VAR_REF_RE)) {
					const tok = m[1];
					if (!tok) continue;
					if (!resolveToken(PARSED_TOKENS, tok, null)) {
						unresolved.push(`${relPath} ${tok} (:root)`);
					}
					for (const theme of ALL_11_THEMES) {
						if (!resolveToken(PARSED_TOKENS, tok, theme)) {
							unresolved.push(`${relPath} ${tok} (${theme})`);
						}
					}
				}
			}
		}

		assert.deepEqual(violations, [], `AST violations:\n${violations.join("\n")}`);
		assert.deepEqual(unresolved, [], `Unresolved CSS tokens:\n${unresolved.join("\n")}`);

		// Negative controls proving AST detectors catch regressions immediately
		assert.equal(
			scanTsStringLiterals("neg.tsx", 'const a = "bg-emerald-500/15 text-emerald-800";', RAW_TW_PALETTE_RE).length,
			1,
		);
		assert.equal(
			scanTsStringLiterals("neg.tsx", 'const a = "bg-rose-500/15 animate-pulse";', MOTION_NOISE_RE).length,
			1,
		);
		assert.equal(
			scanTsStringLiterals("neg.tsx", 'const a = "dark:bg-white/5 shrink-0";', RAW_TW_PALETTE_RE).length,
			1,
		);
		assert.equal(
			scanTsStringLiterals("neg.tsx", 'const a = "text-[var(--muted,#64748b)]";', VAR_FALLBACK_RE).length,
			1,
		);
		assert.equal(
			scanTsStringLiterals("ok.tsx", '// bg-amber-500/15\nconst a = "bg-[var(--warn-bg)] text-[var(--warn-fg)]";', RAW_TW_PALETTE_RE).length,
			0,
		);
	});

	it("2. SettingsPricesCategoryGroup, DoctorCbctSettingsModal, PieceRateSummaryCard & StageFooterLabOrderButtons emit semantic tokens", () => {
		const vatItem: ServiceCatalogItem = {
			id: "svc-vat",
			organizationId: "org-376",
			code: "A16.07.002",
			title: "Коронка циркониевая",
			category: "orthopedics",
			specialty: "orthopedist",
			basePriceRub: 25000,
			priceRub: 25000,
			basePriceKopecks: 2500000,
			priceKopecks: 2500000,
			active: true,
			isActive: true,
			taxDeductible: true,
			vatRate: "vat_20",
			createdAt: "2026-12-31T00:00:00.000Z",
			updatedAt: "2026-12-31T00:00:00.000Z",
		};
		const exemptItem: ServiceCatalogItem = {
			...vatItem,
			id: "svc-exempt",
			vatRate: "vat_exempt",
			taxDeductible: false,
			active: false,
			isActive: false,
		};
		const pricesHtml = renderToStaticMarkup(
			React.createElement(SettingsPricesCategoryGroup, {
				category: "orthopedics",
				items: [vatItem, exemptItem],
				categoryLimits: { orthopedics: 40 },
				setCategoryLimits: NOOP,
				serviceCategoryLabels: { orthopedics: "Ортопедия" },
				specialtyLabels: { orthopedist: "Ортопедия" },
				deletingServiceId: null,
				onEditService: NOOP,
				onDeleteService: NOOP,
			}),
		);
		assert.equal(RAW_TW_PALETTE_RE.test(pricesHtml), false);
		assert.ok(pricesHtml.includes("!bg-[var(--warn-bg)] !text-[var(--warn-fg)] border !border-[var(--warn-border)]"));
		assert.ok(pricesHtml.includes("!bg-[var(--ok-bg)] !text-[var(--ok-fg)] border !border-[var(--ok-border)]"));

		const cbctModalHtml = renderToStaticMarkup(
			React.createElement(DoctorCbctSettingsModal, { isOpen: true, onClose: NOOP }),
		);
		// Verify the live modal header (replacing dead DoctorCbctModalHeader) without pulling in overlay backdrop or darkroom canvas child presets.
		const cbctHeaderStart = cbctModalHtml.indexOf("min-h-14 py-2.5");
		const cbctHeaderEnd = cbctModalHtml.indexOf('data-dente-modal-body="true"');
		assert.ok(cbctHeaderStart > -1 && cbctHeaderEnd > cbctHeaderStart, "Expected live ResponsiveModalSurface header");
		const cbctHeaderHtml = cbctModalHtml.slice(cbctHeaderStart, cbctHeaderEnd);
		assert.equal(RAW_TW_PALETTE_RE.test(cbctHeaderHtml), false, `Header leaked raw palette: ${cbctHeaderHtml}`);
		assert.ok(cbctModalHtml.includes('data-testid="doctor-cbct-settings-modal"'));
		assert.ok(cbctHeaderHtml.includes("bg-[var(--success-soft)] text-[var(--ok-fg)]"));
		assert.ok(cbctHeaderHtml.includes("Интерактивный тюнер КЛКТ"));
		assert.ok(cbctHeaderHtml.includes("shrink-0"), "Close icon must keep shrink-0");

		const calc: DoctorPieceRatePayoutResult = {
			totalRevenueKopecks: 10000000,
			accruedTherapyKopecks: 2000000,
			accruedOrthopedicsKopecks: 1000000,
			accruedSurgeryKopecks: 0,
			accruedHygieneKopecks: 0,
			accruedOtherKopecks: 0,
			grossAccruedCommissionKopecks: 3000000,
			withheldLabKopecks: 400000,
			withheldMaterialKopecks: 100000,
			totalDeductionsKopecks: 500000,
			baseShiftSalaryKopecks: 200000,
			netPayoutKopecks: 2700000,
			clinicMarginPct: 73,
		};
		const summaryHtml = renderToStaticMarkup(React.createElement(PieceRateSummaryCard, { calculation: calc }));
		assert.equal(RAW_TW_PALETTE_RE.test(summaryHtml), false);
		assert.ok(summaryHtml.includes("text-[var(--ok-fg)] dente-money tabular-nums"));
		assert.ok(summaryHtml.includes("text-[var(--warn-fg)] dente-money tabular-nums"));
		assert.ok(summaryHtml.includes("bg-[var(--ok-bg)] text-[var(--ok-fg)] border border-[var(--ok-border)]"));

		const orthoStage: TreatmentPlanStage = {
			id: "stg-3",
			stageNumber: 3,
			stageKind: "stage_3_orthopedics",
			title: "Ортопедия",
			subtitle: "Фиксация коронки",
			clinicalGoal: "Жевательная функция",
			items: [],
			totalRub: 25000,
			totalKopecks: toExactKopecks(2500000),
			estimatedVisits: 2,
			estimatedWeeks: 2,
		};
		const labHtml = renderToStaticMarkup(
			React.createElement(StageFooterLabOrderButtons, {
				stage: orthoStage,
				flags: {
					isLabOrderEligible: true,
					isAction1Start: false,
					isAction1WriteOff: false,
					isAction2Estimate: false,
					isAction2Pay: false,
					isAction2WriteOff: false,
					showWriteOffInMenu: false,
					showPayInMenu: false,
					showEstimateInMenu: false,
					hasSecondaryActions: true,
				},
				onClose: NOOP,
				onOneClickLabOrder: NOOP,
			}),
		);
		assert.equal(RAW_TW_PALETTE_RE.test(labHtml), false);
		assert.ok(labHtml.includes("!text-[var(--warn-fg)] hover:!bg-[var(--warn-bg)]"));
		assertIconsHaveCurrentShrink("StageFooterLabOrderButtons(quick)", labHtml);
	});

	it("3. CitoEmergencyIntakeModal, VisitPlanStageHandoffBanner, ClinicalDiagnosesGrid & ClinicalProcedureCard stay calm & accessible", () => {
		const citoHtml = renderToStaticMarkup(
			React.createElement(CitoEmergencyIntakeModal, { open: true, onClose: NOOP }),
		);
		// ResponsiveModalSurface backdrop legitimately renders overlay `bg-black/80`; strip only the modal overlay wrapper class.
		const citoInnerHtml = citoHtml.replace(/bg-black\/80 backdrop-blur-\[4px\]/g, "");
		const citoMatched = citoInnerHtml.match(new RegExp(RAW_TW_PALETTE_RE.source, "g")) ?? [];
		assert.deepEqual(
			citoMatched,
			[],
			`CitoEmergencyIntakeModal leaked raw palette classes: ${citoMatched.join(", ")}`,
		);
		assert.equal(MOTION_NOISE_RE.test(citoHtml), false);
		assert.ok(citoHtml.includes("max-md:!w-11 max-md:!h-11 max-md:!min-w-[44px] max-md:!min-h-[44px]"));
		const citoCta = /<button[^>]*data-testid="cito-start-visit-btn"[^>]*>/.exec(citoHtml)?.[0] ?? "";
		assert.ok(citoCta.length > 0 && !citoCta.includes("disabled="), "CITO Primary CTA must remain unlocked");

		const handoffHtml = renderToStaticMarkup(
			React.createElement(VisitPlanStageHandoffBanner, {
				loadedTreatmentPlan: {
					id: "tp-376",
					name: "План санации",
					status: "Approved",
					items: [
						{ id: "it-1", stageNumber: 1, name: "Гигиена", price: 5000, status: "completed", isCompleted: true },
						{ id: "it-2", stageNumber: 2, name: "Коронка", price: 25000, status: "planned", toothNumber: 16 },
					],
				},
				activeAppointment: { stageNumber: 1, durationMinutes: 45 },
			}),
		);
		assert.equal(RAW_TW_PALETTE_RE.test(handoffHtml), false);
		assert.equal(VAR_FALLBACK_RE.test(handoffHtml), false);
		assert.ok(
			handoffHtml.includes(
				'bg-[var(--paper)] shrink-0"><span data-testid="handoff-stage-completed-badge" class="text-[10px] font-bold px-2 py-0.5 rounded-full bg-[var(--ok-bg)] text-[var(--ok-fg)] border border-[var(--ok-border)]',
			),
			"Completed stage badge inside bg-[var(--teal-surface)] must sit on opaque var(--paper)",
		);
		assert.ok(handoffHtml.includes("dente-money tabular-nums"));
		const completedBadgeHtml =
			/<span[^>]*data-testid="handoff-stage-completed-badge"[^>]*>([\s\S]*?)<\/span>\s*<\/span>/.exec(handoffHtml)?.[1] ?? "";
		assertIconsHaveCurrentShrink("VisitPlanStageHandoffBanner(completed)", completedBadgeHtml);

		const diagChunk: ClinicalChunk1142 = {
			id: 1,
			name: "Глубокий кариес",
			categoryName: "Терапия",
			categoryKey: "therapy",
			categoryId: 1,
			chunkType: "diagnosis",
			procedureName: "Лечение кариеса",
			text: "Кариес дентина",
			icd10: "K02.1",
		};
		const diagHtml = renderToStaticMarkup(
			React.createElement(ClinicalDiagnosesGrid, {
				filteredDiagnoses: [diagChunk],
				paginatedDiagnoses: [diagChunk],
				searchQuery: "",
				onApplyDiagnosis: NOOP,
				onShowMore: NOOP,
				pageSize: 20,
			}),
		);
		assert.equal(RAW_TW_PALETTE_RE.test(diagHtml), false);
		assert.ok(diagHtml.includes("bg-[var(--warn-bg)] text-[var(--warn-fg)] border border-[var(--warn-border)]"));
		assertIconsHaveCurrentShrink("ClinicalDiagnosesGrid", diagHtml);

		const proc: GroupedClinicalProcedure = {
			id: "proc-1",
			procedureName: "Реставрация зуба",
			categoryKey: "therapy",
			categoryName: "Терапия",
			matchedIcd10: "K02.1 Кариес дентина",
			totalChunks: 1,
			treatment: diagChunk,
		};
		const procHtml = renderToStaticMarkup(
			React.createElement(ClinicalProcedureCard, {
				proc,
				isExpanded: false,
				onToggleExpand: NOOP,
				onApplyFull: NOOP,
				onApplyChunk: NOOP,
			}),
		);
		assert.equal(RAW_TW_PALETTE_RE.test(procHtml), false);
		assert.ok(procHtml.includes("bg-[var(--warn-bg)] text-[var(--warn-fg)] border border-[var(--warn-border)]"));
		assertIconsHaveCurrentShrink("ClinicalProcedureCard", procHtml);
	});

	it("4. IntakePatientsCardGridColumn, ChairsideTeethQuickSelector, ToothQuickStatusSheet & TreatmentPipelineToolbar", () => {
		assert.equal(getPatientInitials("+7 (999) 123-45-67"), "П");
		assert.equal(getPatientInitials("(Смирнова) Елена"), "СЕ");
		assert.equal(getPatientInitials("Тестова Анна Сергеевна"), "ТА");
		assert.equal(getPatientInitials(""), "П");

		const vipPatient = {
			id: "pat-vip",
			organizationId: "org-376",
			status: "active",
			fullName: "Тестова Анна Сергеевна",
			birthDate: "1990-05-01",
			phone: "+7 999 000-11-22",
			email: null,
			notes: null,
			administrativeProfile: null,
			balanceRub: 0,
			createdAt: "2026-12-31T00:00:00.000Z",
			updatedAt: "2026-12-31T00:00:00.000Z",
			isVip: true,
			allergies: "Латекс",
		} as Patient;
		const intakeHtml = renderToStaticMarkup(
			React.createElement(IntakePatientsCardGridColumn, {
				filteredPatients: [vipPatient],
				searchQuery: "",
				onSelectPatient: NOOP,
			}),
		);
		assert.equal(RAW_TW_PALETTE_RE.test(intakeHtml), false);
		assert.ok(intakeHtml.includes("bg-[var(--teal-surface)] text-[var(--primary-text)] border border-[var(--teal-border)]"));
		assert.ok(intakeHtml.includes("bg-[var(--warn-bg)] text-[var(--warn-fg)] border border-[var(--warn-border)]"));
		assert.ok(intakeHtml.includes("text-[var(--bad-fg)] font-bold"));
		const vipBadgeHtml =
			/<span[^>]*bg-\[var\(--warn-bg\)\][^>]*>([\s\S]*?)<\/span>/.exec(intakeHtml)?.[1] ?? "";
		assertIconsHaveCurrentShrink("IntakePatientsCardGridColumn(vip)", vipBadgeHtml);

		const intakeEmptyHtml = renderToStaticMarkup(
			React.createElement(IntakePatientsCardGridColumn, {
				filteredPatients: [],
				searchQuery: "Неизвестный",
				onSelectPatient: NOOP,
			}),
		);
		assert.equal(RAW_TW_PALETTE_RE.test(intakeEmptyHtml), false);
		assert.ok(intakeEmptyHtml.includes("text-[var(--warn-fg)] shrink-0"));

		const chairsideHtml = renderToStaticMarkup(
			React.createElement(ChairsideTeethQuickSelector, {
				activeQuadrant: 1,
				onQuadrantChange: NOOP,
				toothStateByCode: { "16": "Caries", "11": "Healthy" },
				setToothState: NOOP,
			}),
		);
		assert.equal(RAW_TW_PALETTE_RE.test(chairsideHtml), false);
		assert.ok(chairsideHtml.includes("bg-[var(--ok-bg)] text-[var(--ok-fg)] border-[var(--ok-border)]"));
		assert.ok(chairsideHtml.includes("bg-[var(--warn-bg)] text-[var(--warn-fg)] border-[var(--warn-border)]"));
		assertIconsHaveCurrentShrink("ChairsideTeethQuickSelector", chairsideHtml);

		const sheetHtml = renderToStaticMarkup(
			React.createElement(ToothQuickStatusSheet, {
				toothNumber: "36",
				isOpen: true,
				currentStatus: "Healthy",
				onClose: NOOP,
				onSelectStatus: NOOP,
			}),
		);
		assert.equal(RAW_TW_PALETTE_RE.test(sheetHtml), false);
		assert.ok(sheetHtml.includes("text-[var(--ok-fg)] shrink-0"));
		assert.ok(sheetHtml.includes("text-[var(--bad-fg)] shrink-0"));
		assert.ok(sheetHtml.includes("text-[var(--info-fg)] shrink-0"));
		assert.ok(sheetHtml.includes("text-[var(--violet-700)] shrink-0"));
		assert.ok(
			sheetHtml.includes("!bg-[var(--ok-bg)] hover:!bg-[var(--ok-bg)] hover:opacity-90 !border-[var(--ok-border)] !text-[var(--ok-fg)]"),
		);
		const normBtnBlock = /data-testid="mobile-tooth-quick-status-sheet-healthy-norm-btn"[\s\S]*?<\/button>/.exec(sheetHtml)?.[0] ?? "";
		assertIconsHaveCurrentShrink("ToothQuickStatusSheet(norm)", normBtnBlock);

		const toolbarHtml = renderToStaticMarkup(
			React.createElement(TreatmentPipelineToolbar, {
				searchQuery: "Иванов",
				onSearchQueryChange: NOOP,
				selectedStage: "requires_budget",
				onResetStageFilter: NOOP,
				selectedDoctorId: "all",
				onDoctorIdChange: NOOP,
				accumulatedDoctors: [{ id: "d1", name: "Д-р Тестовый" }],
				dropoutMessage: "Есть пациенты без записи",
				onDismissDropoutMessage: NOOP,
			}),
		);
		assert.equal(RAW_TW_PALETTE_RE.test(toolbarHtml), false);
		assert.ok(toolbarHtml.includes("bg-[var(--warn-bg)] border border-[var(--warn-border)]"));
		assert.ok(toolbarHtml.includes("!bg-[var(--primary-soft)] !text-[var(--primary-text)] !border-[var(--teal-border)]"));
		const alertBlock = /data-testid="pipeline-dropout-alert-banner"[\s\S]*?<\/div>\s*<div/.exec(toolbarHtml)?.[0] ?? "";
		assertIconsHaveCurrentShrink("TreatmentPipelineToolbar(alert)", alertBlock);
	});

	it("5. WCAG 2.1 AA >= 4.5:1 holds across ALL 11 themes × 5 backdrops, Darkroom scope, and nested --teal-surface negative proof", () => {
		const pairs: ReadonlyArray<readonly [string, string]> = [
			["--ok-fg", "--ok-bg"],
			["--warn-fg", "--warn-bg"],
			["--bad-fg", "--bad-bg"],
			["--primary-text", "--teal-soft"],
			["--primary-text", "--primary-soft"],
		];
		const failures: string[] = [];

		for (const theme of ALL_11_THEMES) {
			const paper = resolveColor("--paper", theme);
			for (const backdropTok of SOLID_BACKDROPS) {
				const backdrop = resolveColor(backdropTok, theme);
				for (const [fgTok, bgTok] of pairs) {
					const rawBg = resolveColor(bgTok, theme);
					const bg = rawBg[3] < 1 ? alphaOver(rawBg, backdrop) : rawBg;
					const rawFg = resolveColor(fgTok, theme);
					const fg = rawFg[3] < 1 ? alphaOver(rawFg, bg) : rawFg;
					const ratio = contrastRatio(fg, bg);
					if (ratio < 4.5) {
						failures.push(`${theme}/${backdropTok} ${fgTok} on ${bgTok}: ${ratio.toFixed(2)}:1`);
					}
				}
				for (const fgTok of ["--ok-fg", "--warn-fg", "--bad-fg", "--info-fg", "--violet-700", "--primary-text"] as const) {
					const rawFg = resolveColor(fgTok, theme);
					const fg = rawFg[3] < 1 ? alphaOver(rawFg, backdrop) : rawFg;
					const ratio = contrastRatio(fg, backdrop);
					if (ratio < 4.5) {
						failures.push(`${theme}/${backdropTok} ${fgTok} direct: ${ratio.toFixed(2)}:1`);
					}
				}
			}

			// Nested badges wrapped in opaque --paper inside --teal-surface pass AA across all 11 themes
			for (const [fgTok, bgTok] of [["--ok-fg", "--ok-bg"], ["--warn-fg", "--warn-bg"]] as const) {
				const rawBg = resolveColor(bgTok, theme);
				const wrappedBg = rawBg[3] < 1 ? alphaOver(rawBg, paper) : rawBg;
				const ratio = contrastRatio(resolveColor(fgTok, theme), wrappedBg);
				if (ratio < 4.5) {
					failures.push(`${theme}/paper-wrap ${fgTok} on ${bgTok}: ${ratio.toFixed(2)}:1`);
				}
			}
		}
		assert.deepEqual(failures, [], `WCAG AA failures:\n${failures.join("\n")}`);

		// Darkroom scope for DoctorCbctSettingsModal badges
		const g950 = resolveDarkroomColor("var(--palette-graphite-950)");
		assert.ok(
			contrastRatio(
				resolveDarkroomColor("var(--ok-fg)"),
				alphaOver(resolveDarkroomColor("var(--ok-bg)"), g950),
			) >= 4.5,
			"Darkroom DoctorCbctSettingsModal canonical badge must pass AA",
		);
		assert.ok(
			contrastRatio(
				resolveDarkroomColor("var(--primary-text)"),
				alphaOver(resolveDarkroomColor("var(--teal-soft)"), g950),
			) >= 4.5,
			"Darkroom DoctorCbctSettingsModal custom profile badge must pass AA",
		);

		// Negative proof: why solid bg-[var(--paper)] wrapper is mandatory inside bg-[var(--teal-surface)]
		const emStrong = resolveColor("--paper-strong", "emerald");
		const emTealSurf = alphaOver(resolveColor("--teal-surface", "emerald"), emStrong);
		const emOkUnbacked = alphaOver(resolveColor("--ok-bg", "emerald"), emTealSurf);
		const emWarnUnbacked = alphaOver(resolveColor("--warn-bg", "emerald"), emTealSurf);
		assert.ok(
			contrastRatio(resolveColor("--ok-fg", "emerald"), emOkUnbacked) < 4.5,
			"emerald/--paper-strong nested --ok-fg on unbacked --ok-bg over --teal-surface fails AA (4.12:1)",
		);
		assert.ok(
			contrastRatio(resolveColor("--warn-fg", "emerald"), emWarnUnbacked) < 4.5,
			"emerald/--paper-strong nested --warn-fg on unbacked --warn-bg over --teal-surface fails AA (4.46:1)",
		);
	});
});
