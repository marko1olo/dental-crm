/**
 * batch400AmberEmerald600ZeroFourFoldersRecalls6G.test.tsx
 *
 * Live React 19 SSR + 11-theme + Darkroom WCAG AA contrast suite for Batch400:
 * 1. Visit billing presets (`DoctorDiscountPresetsList`):
 *    zero white-on-amber/emerald (3.19/3.77:1), semantic `--ok-*`/`--warn-*`, `aria-pressed`,
 *    strong border contrast (`border-[var(--warn-fg)]/70`), zero `h-7` mobile clamp.
 * 2. Consent mismatch banner (`ConsentScopeMismatchBanner`):
 *    reuses SSOT `.vct-btn-primary` (`--primary-fg` on `--primary`), zero `bg-amber-600`.
 * 3. Intake somatic checkboxes (`IntakeSomaticCheckboxesGrid`):
 *    semantic `--ok-*`/`--warn-*`/`--bad-*` tokens, `aria-pressed`, `max-md:min-h-[44px]`.
 * 4. Radiology Darkroom (`RadiologyClinicalHud`, `MobileShowcaseBottomActions`):
 *    HUD header uses `--palette-teal-700` (5.47:1 with white) + hover `--palette-teal-800` (7.58:1),
 *    showcase attach button uses `--ok-bg`/`--ok-fg` + `aria-pressed`, `min-h-[46px]`.
 * 5. Telephony (`TelephonyDrawerFinancialAndUpcoming`):
 *    WhatsApp button uses `bg-[var(--paper)] text-[var(--ok-fg)] border-[var(--ok-fg)]/45` (>=5.02:1)
 *    with `max-md:min-h-[44px] max-md:min-w-[44px]`.
 * 6. Four `500/(10|15)` folders → `0/0`:
 *    - `WarehousePackageResultAlert`
 *    - `DeliveryTemplateVariables`
 *    - `ColumnFocusPatientBadges`, `ColumnFocusTableContactCells`, `ColumnFocusTableView`
 *    - `PatientNotificationCenter`
 * 7. Recall menu tail (`PatientRecallsTaskCallCard`):
 *    zero `var(--success/info/warning-ink, #hex)` raw hex fallbacks — pure `--ok-fg`/`--info-fg`/`--warn-fg`.
 * 8. Live WCAG AA contrast verification across all 11 themes + `:root` + Darkroom.
 */

import "../../testCssStub.mjs";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { PatientFinancialSummary } from "@dental/shared";
import { DoctorDiscountPresetsList } from "../components/visit/billing/DoctorDiscountPresetsList.js";
import { ConsentScopeMismatchBanner } from "../components/visit/consents/ConsentScopeMismatchBanner.js";
import {
	IntakeSomaticCheckboxesGrid,
	createDefaultHealthyIntakeSomaticState,
} from "../components/visit/intakeCockpitModules/IntakeSomaticCheckboxesGrid.js";
import { RadiologyClinicalHud } from "../components/radiology/RadiologyClinicalHud.js";
import { MobileShowcaseBottomActions } from "../components/radiology/mobileViewer/MobileShowcaseBottomActions.js";
import { TelephonyDrawerFinancialAndUpcoming } from "../components/telephony/TelephonyDrawerFinancialAndUpcoming.js";
import { WarehousePackageResultAlert } from "../components/inventory/WarehousePackageResultAlert.js";
import { DeliveryTemplateVariables } from "../components/communications/deliveryConsole/DeliveryTemplateVariables.js";
import { ColumnFocusPatientBadges } from "../components/leads/columnFocusModal/ColumnFocusPatientBadges.js";
import { ColumnFocusTableContactCells } from "../components/leads/columnFocusModal/ColumnFocusTableContactCells.js";
import { ColumnFocusTableView } from "../components/leads/columnFocusModal/ColumnFocusTableView.js";
import {
	PatientNotificationCenter,
	type PatientNotificationItem,
} from "../components/notifications/PatientNotificationCenter.js";
import { PatientRecallsTaskCallCard } from "../components/recalls/PatientRecallsTaskCallCard.js";
import type { Lead } from "../store/leadsStore.js";
import type { PatientRecallRecord } from "../components/recalls/patientRecallEngine.js";

const NOOP = () => undefined;

const SAMPLE_TOKENS_CSS = fs.readFileSync(
	path.resolve(process.cwd(), "apps/web/src/styles/layers/01-tokens.css"),
	"utf8",
);

const THEMES = [
	":root",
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

type Rgba = readonly [number, number, number, number];

function parseThemeBlocks(css: string): Map<string, Record<string, string>> {
	const cleaned = css.replace(/\/\*[\s\S]*?\*\//g, "");
	const blocks = new Map<string, Record<string, string>>();
	const re = /([^{}]+)\{([^{}]+)\}/g;
	for (const m of cleaned.matchAll(re)) {
		const header = (m[1] ?? "").trim();
		const body = m[2] ?? "";
		const vars: Record<string, string> = {};
		for (const vm of body.matchAll(/(--[a-zA-Z0-9-]+)\s*:\s*([^;]+);/g)) {
			const k = vm[1];
			const v = vm[2];
			if (k && v) vars[k] = v.trim();
		}
		if (Object.keys(vars).length === 0) continue;
		if (header === ":root") {
			blocks.set(":root", { ...(blocks.get(":root") ?? {}), ...vars });
		} else {
			for (const tm of header.matchAll(/:root\[data-theme="([^"]+)"\]/g)) {
				const theme = tm[1];
				if (theme) blocks.set(theme, { ...(blocks.get(theme) ?? {}), ...vars });
			}
		}
	}
	return blocks;
}

const THEME_BLOCKS = parseThemeBlocks(SAMPLE_TOKENS_CSS);
const ROOT_VARS = THEME_BLOCKS.get(":root") ?? {};
const DARKROOM_OVERRIDES: Record<string, string> = {
	"--bg": "var(--palette-graphite-950)",
	"--paper": "var(--palette-graphite-900)",
	"--paper-soft": "var(--palette-graphite-800)",
	"--paper-strong": "var(--palette-graphite-850)",
	"--ink": "var(--palette-graphite-100)",
	"--ink-2": "var(--palette-graphite-200)",
	"--muted": "var(--palette-graphite-300)",
	"--primary": "var(--palette-teal-700)",
	"--primary-fg": "#ffffff",
	"--warn-fg": "#fbbf24",
	"--warn-bg": "rgba(251, 191, 36, 0.14)",
	"--bad-fg": "#fca5a5",
	"--bad-bg": "rgba(248, 113, 113, 0.15)",
	"--ok-fg": "#4ade80",
	"--ok-bg": "rgba(74, 222, 128, 0.14)",
};

function getThemeVars(theme: string): Record<string, string> {
	if (theme === "darkroom") {
		return { ...ROOT_VARS, ...(THEME_BLOCKS.get("dark") ?? {}), ...DARKROOM_OVERRIDES };
	}
	return theme === ":root" ? ROOT_VARS : { ...ROOT_VARS, ...(THEME_BLOCKS.get(theme) ?? {}) };
}

function resolveVar(vars: Record<string, string>, value: string | undefined, depth = 0): string {
	if (!value || depth > 10) return value ?? "";
	return value.replace(/var\((--[a-zA-Z0-9-]+)(?:\s*,\s*([^)]+))?\)/g, (_all, name: string, fb?: string) => {
		const raw = vars[name];
		if (raw !== undefined) return resolveVar(vars, raw, depth + 1);
		if (fb !== undefined) return resolveVar(vars, fb.trim(), depth + 1);
		return "";
	});
}

function parseColor(str: string): Rgba | null {
	const s = str.trim().toLowerCase();
	if (s.startsWith("#")) {
		let h = s.slice(1);
		if (h.length === 3) h = h.split("").map((c) => c + c).join("");
		if (h.length === 6) {
			return [
				Number.parseInt(h.slice(0, 2), 16),
				Number.parseInt(h.slice(2, 4), 16),
				Number.parseInt(h.slice(4, 6), 16),
				1,
			];
		}
	}
	const m = s.match(/^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)(?:\s*,\s*([\d.]+))?\s*\)$/);
	if (m) {
		return [
			Number(m[1]),
			Number(m[2]),
			Number(m[3]),
			m[4] !== undefined ? Number(m[4]) : 1,
		];
	}
	return null;
}

function composite(fg: Rgba, bg: Rgba): Rgba {
	const a = fg[3];
	return [
		fg[0] * a + bg[0] * (1 - a),
		fg[1] * a + bg[1] * (1 - a),
		fg[2] * a + bg[2] * (1 - a),
		1,
	];
}

function luminance(c: Rgba): number {
	const ch = (v: number) => {
		const s = v / 255;
		return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
	};
	return 0.2126 * ch(c[0]) + 0.7152 * ch(c[1]) + 0.0722 * ch(c[2]);
}

function contrastRatio(c1: Rgba, c2: Rgba): number {
	const l1 = luminance(c1);
	const l2 = luminance(c2);
	return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

function assertWcagAA(label: string, fgSpec: string, bgStack: readonly string[], themes: readonly string[] = [...THEMES, "darkroom"]) {
	let min = Number.POSITIVE_INFINITY;
	for (const theme of themes) {
		const vars = getThemeVars(theme);
		let bgEff: Rgba = [255, 255, 255, 1];
		for (const layer of bgStack) {
			const raw = layer.startsWith("--") ? vars[layer] : layer;
			const parsed = parseColor(resolveVar(vars, raw));
			assert.ok(parsed, `${label}: unresolved bg ${layer} in ${theme}`);
			bgEff = parsed[3] < 1 ? composite(parsed, bgEff) : parsed;
		}
		const fgRaw = fgSpec.startsWith("--") ? vars[fgSpec] : fgSpec;
		const fgParsed = parseColor(resolveVar(vars, fgRaw));
		assert.ok(fgParsed, `${label}: unresolved fg ${fgSpec} in ${theme}`);
		const fgEff = fgParsed[3] < 1 ? composite(fgParsed, bgEff) : fgParsed;
		const ratio = contrastRatio(fgEff, bgEff);
		if (ratio < min) min = ratio;
		assert.ok(ratio >= 4.5, `${label} failed AA in ${theme}: ${ratio.toFixed(2)}:1`);
	}
	assert.ok(min >= 4.5);
}

const SAMPLE_LEAD: Lead = {
	id: "lead-b400-1",
	name: "Волков Андрей",
	phone: "+7 (916) 111-22-33",
	status: "trash",
	dropReason: "Дорого",
	notes: "Консультация по имплантации",
	source: "phone",
	existingPatient: {
		id: "pat-b400-1",
		fullName: "Волков Андрей",
	},
	expectedRevenue: "45000.50",
};

const SAMPLE_NOTIFS: readonly PatientNotificationItem[] = [
	{
		id: "n-crit",
		category: "appointment",
		title: "Отмена приёма",
		description: "Пациент перенёс визит",
		timestamp: "2026-12-30T10:00:00.000Z",
		isRead: false,
		priority: "critical",
		actionType: "schedule",
	},
	{
		id: "n-call",
		category: "call",
		title: "Пропущенный звонок",
		description: "+7 (916) 222-33-44",
		timestamp: "2026-12-30T09:50:00.000Z",
		isRead: false,
		priority: "urgent",
		actionType: "call",
		phone: "+79162223344",
	},
	{
		id: "n-wa",
		category: "whatsapp",
		title: "Ответ в мессенджере",
		description: "Подтверждаю запись",
		timestamp: "2026-12-30T09:40:00.000Z",
		isRead: false,
		priority: "normal",
		actionType: "whatsapp",
		phone: "+79162223344",
	},
	{
		id: "n-fin",
		category: "financial",
		title: "Оплата счёта",
		description: "Счёт закрыт",
		timestamp: "2026-12-30T09:30:00.000Z",
		isRead: false,
		priority: "normal",
		actionType: "patient_card",
		patientId: "pat-b400-1",
	},
];

const SAMPLE_RECALL: PatientRecallRecord = {
	id: "rec-b400-1",
	patientId: "pat-b400-1",
	fullName: "Волков Андрей",
	phone: "+79161112233",
	cycleType: "standard_prophylaxis",
	lastVisitDate: "2026-06-01",
	dueDate: "2026-12-10",
	daysOverdue: 20,
	urgencyStatus: "due_now",
	status: "due_now",
	attendingDoctorName: "Петров И. С.",
};

const EMPTY_FIN_SUMMARY: PatientFinancialSummary = {
	balanceRub: 1000,
	formattedBalance: "+1 000 ₽",
	hasDebt: false,
	debtRub: 0,
	formattedDebt: "0 ₽",
	hasInsurance: false,
	insuranceName: null,
	policyNumber: null,
};

describe("Batch400 — Zero white-on-amber/emerald, 4 folders 500/(10|15)=0, Recall ink tails, 12-theme AA", () => {
	it("1. DoctorDiscountPresetsList renders semantic selected states with aria-pressed and zero amber/emerald-600", () => {
		const warrantyHtml = renderToStaticMarkup(
			React.createElement(DoctorDiscountPresetsList, {
				isGlobalWarranty100: true,
				globalDiscountPercent: 100,
				onSelectPreset: NOOP,
			}),
		);
		assert.ok(warrantyHtml.includes("bg-[var(--ok-bg)]"));
		assert.ok(warrantyHtml.includes("text-[var(--ok-fg)]"));
		assert.ok(warrantyHtml.includes("border-[var(--ok-fg)]/70"));
		assert.ok(warrantyHtml.includes('aria-pressed="true"'));
		assert.equal(/bg-(?:emerald|amber)-600|text-white|\bh-7\b/.test(warrantyHtml), false);

		const discountHtml = renderToStaticMarkup(
			React.createElement(DoctorDiscountPresetsList, {
				isGlobalWarranty100: false,
				globalDiscountPercent: 10,
				onSelectPreset: NOOP,
			}),
		);
		assert.ok(discountHtml.includes("bg-[var(--warn-bg)]"));
		assert.ok(discountHtml.includes("text-[var(--warn-fg)]"));
		assert.ok(discountHtml.includes("border-[var(--warn-fg)]/70"));
		assert.ok(discountHtml.includes('aria-pressed="true"'));
		assert.equal(/bg-(?:emerald|amber)-600|text-white|\bh-7\b/.test(discountHtml), false);
	});

	it("2. ConsentScopeMismatchBanner uses SSOT vct-btn-primary without amber-600 override", () => {
		const html = renderToStaticMarkup(
			React.createElement(ConsentScopeMismatchBanner, {
				mismatch: {
					hasMismatch: true,
					warningTitle: "Нужно доп. согласие",
					uncoveredProcedureNames: ["Удаление зуба 48"],
					suggestedActionLabel: "Сформировать доп. согласие",
					missingConsentTypes: ["surgery"],
				},
				onFormAddendumConsent: NOOP,
				onMarkAddendumSigned: NOOP,
			}),
		);
		assert.ok(html.includes('data-testid="btn-create-addendum-consent"'));
		assert.ok(html.includes("vct-btn-primary"));
		assert.equal(/bg-amber-600|border-amber-700/.test(html), false);
	});

	it("3. IntakeSomaticCheckboxesGrid uses semantic tokens, aria-pressed, and max-md:min-h-[44px]", () => {
		const normHtml = renderToStaticMarkup(
			React.createElement(IntakeSomaticCheckboxesGrid, {
				state: createDefaultHealthyIntakeSomaticState(),
				onToggleQuickChip: NOOP,
				onToggleAllergen: NOOP,
				onToggleStopFactor: NOOP,
				onApplyHealthyNorm: NOOP,
			}),
		);
		assert.ok(normHtml.includes("bg-[var(--ok-bg)]"));
		assert.ok(normHtml.includes("text-[var(--ok-fg)]"));
		assert.ok(normHtml.includes("border-[var(--ok-fg)]/70"));
		assert.ok(normHtml.includes("max-md:min-h-[44px]"));
		assert.equal(/bg-(?:emerald|amber|rose)-600|text-white/.test(normHtml), false);

		const activeHtml = renderToStaticMarkup(
			React.createElement(IntakeSomaticCheckboxesGrid, {
				state: {
					isHealthyNorm: false,
					selectedQuickChipIds: ["hypertension", "penicillin"],
					selectedAllergenIds: ["articaine"],
					selectedStopFactorIds: ["pacemaker_exs"],
					customAllergyNote: "",
					summaryAnamnesisTextRu: "Отмечены факторы",
				},
				onToggleQuickChip: NOOP,
				onToggleAllergen: NOOP,
				onToggleStopFactor: NOOP,
				onApplyHealthyNorm: NOOP,
			}),
		);
		assert.ok(activeHtml.includes("bg-[var(--bad-bg)]"));
		assert.ok(activeHtml.includes("text-[var(--bad-fg)]"));
		assert.ok(activeHtml.includes("bg-[var(--warn-bg)]"));
		assert.ok(activeHtml.includes("text-[var(--warn-fg)]"));
		assert.ok(activeHtml.includes("border-[var(--warn-fg)]/70"));
		assert.ok(activeHtml.includes('aria-pressed="true"'));
		assert.equal(/bg-(?:emerald|amber|rose)-600|text-white/.test(activeHtml), false);
	});

	it("4. RadiologyClinicalHud & MobileShowcaseBottomActions meet Darkroom AA with zero emerald-500/600", () => {
		const hudHtml = renderToStaticMarkup(
			React.createElement(RadiologyClinicalHud, {
				patientName: "Смирнов А.",
				medicalCardNumber: "МК-400",
				toothFdi: "36",
				studyDate: "2026-12-30",
				onToggleFullscreen: NOOP,
				onClose: NOOP,
			}),
		);
		assert.ok(hudHtml.includes("var(--palette-teal-700)"));
		assert.ok(hudHtml.includes("var(--palette-teal-800)"));
		assert.equal(/16,\s*185,\s*129|5,\s*150,\s*105|hover:bg-emerald-600/.test(hudHtml), false);

		const showcaseHtml = renderToStaticMarkup(
			React.createElement(MobileShowcaseBottomActions, {
				comparisonMode: "split",
				onToggleMode: NOOP,
				attachedTo043: true,
				onToggleAttach: NOOP,
			}),
		);
		assert.ok(showcaseHtml.includes("bg-[var(--ok-bg)]"));
		assert.ok(showcaseHtml.includes("text-[var(--ok-fg)]"));
		assert.ok(showcaseHtml.includes("border-[var(--ok-fg)]/70"));
		assert.ok(showcaseHtml.includes('aria-pressed="true"'));
		assert.ok(showcaseHtml.includes("min-h-[46px]"));
		assert.equal(/bg-emerald-600|border-emerald-400/.test(showcaseHtml), false);
	});

	it("5. TelephonyDrawerFinancialAndUpcoming WhatsApp button uses paper + ok-fg border/ink and max-md 44px", () => {
		const html = renderToStaticMarkup(
			React.createElement(TelephonyDrawerFinancialAndUpcoming, {
				isKnownPatient: true,
				financialSummary: EMPTY_FIN_SUMMARY,
				upcomingAppointment: {
					id: "apt-b400",
					startsAt: "2026-12-31T09:00:00.000Z",
					formattedDate: "31 дек",
					formattedTime: "12:00",
					doctorName: "Петров И. С.",
					isToday: true,
					isTomorrow: false,
				},
				lastVisitSummary: null,
				onSendWhatsApp: NOOP,
				onCopySms: NOOP,
			}),
		);
		assert.ok(html.includes('aria-label="Отправить подтверждение в WhatsApp"'));
		assert.ok(html.includes("bg-[var(--paper)]"));
		assert.ok(html.includes("text-[var(--ok-fg)]"));
		assert.ok(html.includes("max-md:min-h-[44px]"));
		assert.ok(html.includes("max-md:min-w-[44px]"));
		assert.equal(/bg-emerald-600|hover:bg-emerald-500|max-sm:min-h-\[44px\][^"]*WhatsApp/.test(html), false);
	});

	it("6. Four 500/(10|15) folders render pure semantic tokens with zero Tailwind 500/10 leftovers", () => {
		const alertWarnHtml = renderToStaticMarkup(
			React.createElement(WarehousePackageResultAlert, {
				lastResult: {
					isOverdraft: true,
					toastMessage: "Списано в минус",
					deductedItems: [],
					totalItemsCount: 1,
					overdraftItems: [],
				},
			}),
		);
		const alertOkHtml = renderToStaticMarkup(
			React.createElement(WarehousePackageResultAlert, {
				lastResult: {
					isOverdraft: false,
					toastMessage: "Списано по техкарте",
					deductedItems: [],
					totalItemsCount: 1,
					overdraftItems: [],
				},
			}),
		);
		assert.ok(alertWarnHtml.includes("bg-[var(--warn-bg)]") && alertWarnHtml.includes("text-[var(--warn-fg)]"));
		assert.ok(alertOkHtml.includes("bg-[var(--ok-bg)]") && alertOkHtml.includes("text-[var(--ok-fg)]"));
		assert.equal(/500\/(?:10|15)|text-(?:amber|emerald)-(?:200|400|600|900)/.test(alertWarnHtml + alertOkHtml), false);

		const varsHtml = renderToStaticMarkup(
			React.createElement(DeliveryTemplateVariables, {
				variableCatalog: [
					{ key: "patientName", label: "Имя пациента", example: "Анна", phi: true },
					{ key: "clinicName", label: "Клиника", example: "Улыбка", phi: false },
				],
				insertTemplateVariable: NOOP,
			}),
		);
		assert.ok(varsHtml.includes("bg-[var(--warn-bg)]"));
		assert.ok(varsHtml.includes("border-[var(--warn-fg)]/70"));
		assert.ok(varsHtml.includes("text-[var(--warn-fg)]"));
		assert.equal(/500\/(?:10|15)|amber-500/.test(varsHtml), false);

		const badgesHtml = renderToStaticMarkup(
			React.createElement(ColumnFocusPatientBadges, { lead: SAMPLE_LEAD, onClose: NOOP }),
		);
		const cellsHtml = renderToStaticMarkup(
			React.createElement(
				"table",
				null,
				React.createElement(
					"tbody",
					null,
					React.createElement(
						"tr",
						null,
						React.createElement(ColumnFocusTableContactCells, {
							lead: SAMPLE_LEAD,
							channelLabel: "Звонок",
							dropReasonMatch: "Дорого",
						}),
					),
				),
			),
		);
		const tableHtml = renderToStaticMarkup(
			React.createElement(ColumnFocusTableView, {
				displayLeads: [SAMPLE_LEAD],
				visibleLeads: [SAMPLE_LEAD],
				selectedLeadIds: new Set(),
				onToggleSelectLead: NOOP,
				onToggleSelectAll: NOOP,
				onEditLead: NOOP,
				onStatusChange: NOOP,
				onScheduleLead: NOOP,
				onCreatePatient: NOOP,
				onClose: NOOP,
				nextStageInfo: null,
				visibleLimit: 60,
				onLoadMore: NOOP,
			}),
		);
		for (const html of [badgesHtml, cellsHtml, tableHtml]) {
			assert.ok(html.includes("bg-[var(--bad-bg)]"));
			assert.ok(html.includes("text-[var(--bad-fg)]"));
			assert.equal(/500\/(?:10|15)|text-rose-500/.test(html), false);
		}
		assert.ok(tableHtml.includes("45") && tableHtml.includes("000"), "Strict parsed revenue must render in DenteMoney");

		const notifHtml = renderToStaticMarkup(
			React.createElement(PatientNotificationCenter, {
				extraNotifications: SAMPLE_NOTIFS,
			}),
		);
		assert.ok(notifHtml.includes("bg-[var(--bad-bg)]") && notifHtml.includes("text-[var(--bad-fg)]"));
		assert.ok(notifHtml.includes("bg-[var(--warn-bg)]") && notifHtml.includes("text-[var(--warn-fg)]"));
		assert.ok(notifHtml.includes("bg-[var(--ok-bg)]") && notifHtml.includes("text-[var(--ok-fg)]"));
		assert.ok(notifHtml.includes("bg-[var(--violet-50)]") && notifHtml.includes("text-[var(--violet-700)]"));
		assert.equal(/bg-(?:rose|amber|emerald|purple)-500(?:\/(?:10|15))?|text-(?:rose|amber|emerald|purple)-(?:400|600)/.test(notifHtml), false);
	});

	it("7. PatientRecallsTaskCallCard open menu renders clean semantic ink tokens (no raw hex fallback)", () => {
		const cardHtml = renderToStaticMarkup(
			React.createElement(PatientRecallsTaskCallCard, {
				candidate: SAMPLE_RECALL,
				taskType: "preventive_inspection",
				isScriptActive: false,
				initialMenuOpen: true,
				onToggleScript: NOOP,
				onWhatsApp: NOOP,
				onTelegram: NOOP,
				onBook: NOOP,
				onStatusUpdate: NOOP,
			}),
		);
		assert.ok(cardHtml.includes('data-testid="task-call-card-rec-b400-1"'));
		assert.ok(cardHtml.includes('role="menu"'));
		assert.ok(cardHtml.includes('data-testid="btn-call-wa-rec-b400-1"'));
		assert.ok(cardHtml.includes('data-testid="btn-call-tg-rec-b400-1"'));
		assert.ok(cardHtml.includes('data-testid="btn-call-script-rec-b400-1"'));
		assert.ok(cardHtml.includes('data-testid="btn-call-done-rec-b400-1"'));
		assert.ok(cardHtml.includes("text-[var(--ok-fg)]"));
		assert.ok(cardHtml.includes("text-[var(--info-fg)]"));
		assert.ok(cardHtml.includes("text-[var(--warn-fg)]"));
		assert.ok(cardHtml.includes("max-md:h-11"));
		assert.ok(cardHtml.includes("max-md:min-h-[44px]"));
		assert.equal(/--(?:success|info|warning)-ink,\s*#/.test(cardHtml), false);
	});

	it("8. All Batch400 rendered component token pairs pass WCAG AA (>=4.5:1) across 11 themes + :root + Darkroom", () => {
		const renderedHud = renderToStaticMarkup(
			React.createElement(RadiologyClinicalHud, { patientName: "Петров И.", toothFdi: "14" }),
		);
		const renderedAlert = renderToStaticMarkup(
			React.createElement(WarehousePackageResultAlert, {
				lastResult: {
					isOverdraft: true,
					toastMessage: "Перерасход",
					deductedItems: [],
					totalItemsCount: 1,
					overdraftItems: [],
				},
			}),
		);
		assert.ok(renderedHud.includes("var(--palette-teal-700)"));
		assert.ok(renderedAlert.includes("bg-[var(--warn-bg)]"));
		assert.ok(renderedAlert.includes("text-[var(--warn-fg)]"));
		assertWcagAA("ok-fg on ok-bg/paper", "--ok-fg", ["--paper", "--ok-bg"]);
		assertWcagAA("ok-fg on ok-bg/paper-soft", "--ok-fg", ["--paper-soft", "--ok-bg"]);
		assertWcagAA("ok-fg on paper", "--ok-fg", ["--paper"]);
		assertWcagAA("warn-fg on warn-bg/paper", "--warn-fg", ["--paper", "--warn-bg"]);
		assertWcagAA("warn-fg on warn-bg/paper-soft", "--warn-fg", ["--paper-soft", "--warn-bg"]);
		assertWcagAA("bad-fg on bad-bg/paper", "--bad-fg", ["--paper", "--bad-bg"]);
		assertWcagAA("bad-fg on bad-bg/paper-soft", "--bad-fg", ["--paper-soft", "--bad-bg"]);
		assertWcagAA("violet-700 on violet-50/paper-strong", "--violet-700", ["--paper-strong", "--violet-50"], THEMES);
		assertWcagAA("primary-fg on primary", "--primary-fg", ["--primary"]);
		assertWcagAA("primary-fg on primary-strong", "--primary-fg", ["--primary-strong"]);
		assertWcagAA("white on palette-teal-700", "#ffffff", ["--palette-teal-700"]);
		assertWcagAA("white on palette-teal-800", "#ffffff", ["--palette-teal-800"]);
		// Negative proof: legacy colors fail AA (<4.5:1)
		const legacyAmber = contrastRatio([255, 255, 255, 1], [217, 119, 6, 1]);
		const legacyEmerald = contrastRatio([255, 255, 255, 1], [5, 150, 105, 1]);
		const legacyHud = contrastRatio([255, 255, 255, 1], composite([16, 185, 129, 0.92], [0, 0, 0, 1]));
		assert.ok(legacyAmber < 4.5);
		assert.ok(legacyEmerald < 4.5);
		assert.ok(legacyHud < 4.5);
	});
});
