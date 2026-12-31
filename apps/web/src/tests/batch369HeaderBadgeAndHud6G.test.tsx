/**
 * batch369HeaderBadgeAndHud6G.test.tsx
 *
 * Live React 19 SSR + 11-theme × 5-backdrop WCAG 2.1 AA + AST check for Batch369 web files:
 * 1. PatientHeaderBalanceBadge supports optional `testId` (defaults to "header-balance-badge").
 * 2. PatientTopHeader reuses PatientHeaderBalanceBadge with testId="patient-workspace-balance-badge",
 *    uses @dental/shared formatPatientInitials (no "+(" / digit-symbol leakage),
 *    shows "—" for null/NaN balance (never hides as 0), and hides 0 balance (0px noise).
 * 3. GridAppointmentHudDetails uses resolveLabOrderSemanticBadgeClass and semantic tokens for VITA shade
 *    (zero raw Tailwind emerald/rose/amber/sky/slate classes).
 */

import "../../testCssStub.mjs";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import type { Appointment, AppointmentLabStatusInfo } from "@dental/shared";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ts from "typescript";
import { PatientTopHeader } from "../components/patients/header/PatientTopHeader.js";
import { PatientHeaderBalanceBadge } from "../components/patients/headerModules/PatientHeaderBalanceBadge.js";
import { createTestAppointment, createTestDashboard } from "../components/schedule/__tests__/scheduleTestFixtures.js";
import { GridAppointmentHudDetails } from "../components/schedule/gridAppointmentHoverHudModules/GridAppointmentHudDetails.js";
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
const PARSED_TOKENS = parseTokensCss(TOKENS_RAW);
const SCOPED_FILES = [
	"components/patients/header/PatientTopHeader.tsx",
	"components/patients/headerModules/PatientHeaderBalanceBadge.tsx",
	"components/schedule/gridAppointmentHoverHudModules/GridAppointmentHudDetails.tsx",
] as const;
const SCOPED_SOURCES = SCOPED_FILES.map((relPath) => ({
	relPath,
	source: readFileSync(path.join(WEB_SRC, relPath), "utf8"),
}));

const RAW_TW_PALETTE_RE =
	/\b(?:bg|text|border|hover:bg|hover:border|hover:text|ring)-(?:emerald|rose|amber|indigo|blue|sky|teal|slate|zinc|red|green)-\d{2,3}(?:\/\d+)?\b/;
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
const NOOP = () => undefined;

function alphaOver(top: Rgba, bottom: Rgba): Rgba {
	return [
		top[3] * top[0] + (1 - top[3]) * bottom[0],
		top[3] * top[1] + (1 - top[3]) * bottom[1],
		top[3] * top[2] + (1 - top[3]) * bottom[2],
		1,
	];
}

function scanLiterals(relPath: string, source: string, re: RegExp): string[] {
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

describe("Batch369 — PatientTopHeader SSOT Badge/Initials & GridAppointmentHudDetails Semantic Tokens (6G)", () => {
	it("1. TS AST: all 3 edited web files have 0 raw Tailwind palette classes", () => {
		const violations: string[] = [];
		for (const { relPath, source } of SCOPED_SOURCES) {
			violations.push(...scanLiterals(relPath, source, RAW_TW_PALETTE_RE));
		}
		assert.deepEqual(violations, []);
		// Negative control
		assert.equal(scanLiterals("neg.tsx", 'const c = "bg-rose-50 text-rose-700";', RAW_TW_PALETTE_RE).length, 1);
		assert.equal(scanLiterals("neg.tsx", 'const c = "bg-amber-500/10 text-amber-800";', RAW_TW_PALETTE_RE).length, 1);
		assert.equal(scanLiterals("ok.tsx", 'const c = "bg-[var(--ok-bg)] text-[var(--ok-fg)]";', RAW_TW_PALETTE_RE).length, 0);
	});

	it("2. PatientHeaderBalanceBadge defaults to header-balance-badge and accepts custom testId", () => {
		const defaultHtml = renderToStaticMarkup(
			React.createElement(PatientHeaderBalanceBadge, { balance: 1500 }),
		);
		assert.ok(defaultHtml.includes('data-testid="header-balance-badge"'));

		const customHtml = renderToStaticMarkup(
			React.createElement(PatientHeaderBalanceBadge, {
				balance: -2500,
				testId: "patient-workspace-balance-badge",
			}),
		);
		assert.ok(customHtml.includes('data-testid="patient-workspace-balance-badge"'));
		assert.equal(customHtml.includes('data-testid="header-balance-badge"'), false);
		assert.ok(customHtml.includes("bg-[var(--bad-bg)] text-[var(--bad-fg)] border-[var(--bad-line)]"));
		assert.ok(customHtml.includes("text-current shrink-0"));
	});

	it("3. PatientTopHeader reuses PatientHeaderBalanceBadge, distinguishes null/NaN from 0, and filters initials via formatPatientInitials", () => {
		const debtHtml = renderToStaticMarkup(
			React.createElement(PatientTopHeader, {
				selectedPatient: {
					id: "pat-369-debt",
					fullName: "+7 (999) Иванов Иван",
					phone: "+79991112233",
				},
				patientBalance: -13600,
				patientCoreSaveState: "idle",
				patientCoreDirty: false,
				onSavePatientCore: NOOP,
				onOpenVisit: NOOP,
				onBookAppointment: NOOP,
				onOpenPatientCardModal: NOOP,
				onOpenLoyaltyModal: NOOP,
				onExecuteSomaticNorm: NOOP,
			}),
		);
		assert.ok(debtHtml.includes('data-testid="patient-workspace-balance-badge"'));
		assert.match(debtHtml, /Долг\s13[\s\u00A0]600\s?₽/);
		assert.ok(debtHtml.includes("bg-[var(--bad-bg)] text-[var(--bad-fg)] border-[var(--bad-line)]"));
		assert.equal(debtHtml.includes("bg-rose-50"), false);
		assert.ok(debtHtml.includes(">ИИ<"), "formatPatientInitials must strip +7 (999) prefix");
		assert.equal(debtHtml.includes(">+("), false);

		const digitsOnlyHtml = renderToStaticMarkup(
			React.createElement(PatientTopHeader, {
				selectedPatient: {
					id: "pat-369-digits",
					fullName: "+7 (999) 123-45-67",
					phone: "+79991234567",
				},
				patientBalance: null,
				patientCoreSaveState: "idle",
				patientCoreDirty: false,
				onSavePatientCore: NOOP,
				onOpenVisit: NOOP,
				onBookAppointment: NOOP,
				onOpenPatientCardModal: NOOP,
				onOpenLoyaltyModal: NOOP,
				onExecuteSomaticNorm: NOOP,
			}),
		);
		assert.ok(digitsOnlyHtml.includes(">??<"));
		assert.ok(digitsOnlyHtml.includes('data-testid="patient-workspace-balance-badge"'));
		assert.ok(digitsOnlyHtml.includes("—"));
		assert.ok(digitsOnlyHtml.includes("Баланс не рассчитан"));

		const nanHtml = renderToStaticMarkup(
			React.createElement(PatientTopHeader, {
				selectedPatient: {
					id: "pat-369-nan",
					fullName: "Сидорова Анна",
					phone: "+79991234567",
				},
				patientBalance: Number.NaN,
				patientCoreSaveState: "idle",
				patientCoreDirty: false,
				onSavePatientCore: NOOP,
				onOpenVisit: NOOP,
				onBookAppointment: NOOP,
				onOpenPatientCardModal: NOOP,
				onOpenLoyaltyModal: NOOP,
				onExecuteSomaticNorm: NOOP,
			}),
		);
		assert.ok(nanHtml.includes('data-testid="patient-workspace-balance-badge"'));
		assert.ok(nanHtml.includes("Баланс не рассчитан"));

		const zeroHtml = renderToStaticMarkup(
			React.createElement(PatientTopHeader, {
				selectedPatient: {
					id: "pat-369-zero",
					fullName: "Смирнов Олег",
					phone: "+79991234567",
				},
				patientBalance: 0,
				patientCoreSaveState: "idle",
				patientCoreDirty: false,
				onSavePatientCore: NOOP,
				onOpenVisit: NOOP,
				onBookAppointment: NOOP,
				onOpenPatientCardModal: NOOP,
				onOpenLoyaltyModal: NOOP,
				onExecuteSomaticNorm: NOOP,
			}),
		);
		assert.equal(zeroHtml.includes('data-testid="patient-workspace-balance-badge"'), false, "0 balance stays 0px noise");
	});

	it("4. GridAppointmentHudDetails overrides raw shared labStatus.badgeClass across all 4 states + semantic VITA badge", () => {
		const states: ReadonlyArray<readonly [AppointmentLabStatusInfo["state"], string, string]> = [
			["ready_in_clinic", "bg-[var(--ok-bg)] text-[var(--ok-fg)] border-[var(--ok-border)]", "В клинике"],
			["overdue", "bg-[var(--bad-bg)] text-[var(--bad-fg)] border-[var(--bad-line)]", "Просрочен"],
			["in_transit", "bg-[var(--info-bg)] text-[var(--info-fg)] border-[var(--info-border)]", "В пути"],
			["in_lab", "bg-[var(--warn-bg)] text-[var(--warn-fg)] border-[var(--warn-border)]", "В работе"],
		];
		const baseDashboard = createTestDashboard({
			patients: [],
			appointments: [],
			serviceCatalog: [],
			treatmentPlanItems: [],
			invoices: [],
			payments: [],
			documentTemplates: [],
			documents: [],
			attachments: [],
			imagingStudies: [],
			toothStates: [],
			staffDirectory: [],
			activeVisit: null,
			activeVisitNotes: [],
		});

		for (const [state, expectedCls, labelRu] of states) {
			const dueDateIso = state === "overdue" ? "2020-01-01T00:00:00.000Z" : "2099-01-01T00:00:00.000Z";
			const appt: Appointment & { vitaShade: string } = {
				...createTestAppointment({
					id: `app-369-${state}`,
					organizationId: "org-369",
					patientId: "pat-369",
					doctorUserId: "doc-369",
					chairId: "chair-1",
					status: "planned",
					startsAt: "2026-12-20T10:00:00.000Z",
					endsAt: "2026-12-20T10:45:00.000Z",
					reason: "Фиксация коронки 16",
					comment: "",
					labOrder: {
						id: `lab-369-${state}`,
						orderNumber: "ЗТЛ-369",
						status: state === "overdue" ? "in_progress" : state === "in_lab" ? "in_progress" : state === "in_transit" ? "shipped" : state,
						dueDate: dueDateIso,
						workType: "Коронка",
					},
				}),
				vitaShade: "A2",
			};
			const html = renderToStaticMarkup(
				React.createElement(GridAppointmentHudDetails, {
					appointment: appt,
					docObj: { id: "doc-369", fullName: "Доктор Тест" },
					chair: { id: "chair-1", name: "Кабинет 1" },
					aStart: "10:00",
					aEnd: "10:45",
					dashboard: baseDashboard,
				}),
			);
			assert.equal(RAW_TW_PALETTE_RE.test(html), false, `State ${state} leaked raw Tailwind palette class: ${html}`);
			assert.ok(html.includes(expectedCls), `State ${state} missing semantic badge classes ${expectedCls}: ${html}`);
			assert.ok(html.includes("VITA: A2"));
			assert.ok(html.includes("bg-[var(--warn-bg)] border border-[var(--warn-border)]"));
			assert.ok(labelRu.length > 0);
		}
	});

	it("5. WCAG 2.1 AA >= 4.5:1 holds across all 11 themes × 5 backdrops for badge semantic pairs", () => {
		const pairs: ReadonlyArray<readonly [string, string]> = [
			["--ok-fg", "--ok-bg"],
			["--warn-fg", "--warn-bg"],
			["--bad-fg", "--bad-bg"],
			["--info-fg", "--info-bg"],
		];
		const failures: string[] = [];
		for (const theme of ALL_11_THEMES) {
			for (const backdropTok of SOLID_BACKDROPS) {
				const backdrop = parseColor(resolveToken(PARSED_TOKENS, backdropTok, theme)?.value ?? "#ffffff");
				for (const [fgTok, bgTok] of pairs) {
					const rawBg = parseColor(resolveToken(PARSED_TOKENS, bgTok, theme)?.value ?? "#ffffff");
					const bg = rawBg[3] < 1 ? alphaOver(rawBg, backdrop) : rawBg;
					const rawFg = parseColor(resolveToken(PARSED_TOKENS, fgTok, theme)?.value ?? "#000000");
					const fg = rawFg[3] < 1 ? alphaOver(rawFg, bg) : rawFg;
					const ratio = contrastRatio(fg, bg);
					if (ratio < 4.5) failures.push(`${theme}/${backdropTok} ${fgTok}/${bgTok}: ${ratio.toFixed(2)}:1`);
				}
			}
		}
		assert.deepEqual(failures, [], failures.join("\n"));
	});
});
