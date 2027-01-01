/**
 * batch403TelephonyLabTailAnd2FpCleanup6G.test.tsx
 *
 * TS AST + 11-theme WCAG 2.1 AA + live React 19 SSR + negative/edge verification for Batch 403:
 * 1. Confirmed 2FP deletion of dead `DoctorCbctModalHeader.tsx` and `DoctorCalendarSyncHeader.tsx`
 *    while live `DoctorCbctSettingsModal` and `DoctorCalendarSyncModal` preserve header functionality.
 * 2. Telephony semantic token migration: `TelephonyDrawerHeader`, `IncomingCallerCardCompact`,
 *    and `TelephonyHeaderCapsule` (opaque `--paper` backing for `warm_sand`, zero `animate-ping`/`animate-pulse`,
 *    zero ghost `var(--*, fallback)`, zero raw Tailwind palette classes).
 * 3. Lab semantic token migration: `LabOrdersTable` stage badge (`--info-bg`/`--info-fg`/`--info-border`)
 *    and `LabOrderRowActionsMenu` icons (`--info-fg`/`--warn-fg`).
 * 4. All `readFileSync` calls strictly at module scope (0 inside `it(...)`).
 */

import "../../testCssStub.mjs";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ts from "typescript";
import type { DentalLabOrderData } from "../components/lab/labMath.js";
import { LabOrderRowActionsMenu } from "../components/lab/ordersView/LabOrderRowActionsMenu.js";
import { LabOrdersTable } from "../components/lab/ordersView/LabOrdersTable.js";
import { DoctorCalendarSyncModal } from "../components/schedule/DoctorCalendarSyncModal.js";
import { DoctorCbctSettingsModal } from "../components/settings/DoctorCbctSettingsModal.js";
import { TelephonyDrawerHeader } from "../components/telephony/TelephonyDrawerHeader.js";
import { TelephonyHeaderCapsule } from "../components/telephony/headerCapsule/TelephonyHeaderCapsule.js";
import { IncomingCallerCardCompact } from "../components/telephony/incomingCallerCard/IncomingCallerCardCompact.js";
import type { ThemeMode } from "../lib/themeClasses.js";
import { useAppStore } from "../store/appStore.js";
import { useTelephonyStore, type IncomingCallPayload } from "../store/telephonyStore.js";
import {
	collectWcagFailures,
	contrastRatio,
	parseColor,
	parseTokensCss,
	resolveToken,
	type Rgba,
} from "./helpers/cssTokenContrast.js";

const WEB_SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const TOKENS_RAW = readFileSync(path.join(WEB_SRC, "styles/layers/01-tokens.css"), "utf8");
const PARSED_TOKENS = parseTokensCss(TOKENS_RAW);

const DEAD_2FP_FILES = [
	"components/settings/cbct/DoctorCbctModalHeader.tsx",
	"components/schedule/calendarSync/DoctorCalendarSyncHeader.tsx",
] as const;

const TARGET_5_FILES = [
	"components/telephony/TelephonyDrawerHeader.tsx",
	"components/telephony/incomingCallerCard/IncomingCallerCardCompact.tsx",
	"components/telephony/headerCapsule/TelephonyHeaderCapsule.tsx",
	"components/lab/ordersView/LabOrdersTable.tsx",
	"components/lab/ordersView/LabOrderRowActionsMenu.tsx",
] as const;

const SOURCE_RECORDS = TARGET_5_FILES.map((relPath) => ({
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

const RAW_TW_PALETTE_RE =
	/\b(?:bg|text|border|hover:bg|hover:border|hover:text|dark:bg|dark:text|dark:border|ring|from|to|via)-(?:emerald|rose|amber|cyan|blue|indigo|sky|teal|slate|zinc|red|green|gray|white|black)(?:-\d{2,3})?(?:\/\d+)?\b/;
const VAR_FALLBACK_RE = /var\(\s*--[\w-]+\s*,/;
const MOTION_NOISE_RE = /\banimate-(?:pulse|ping|bounce)\b/;
const VAR_REF_RE = /var\(\s*(--[\w-]+)/g;
const NOOP = () => undefined;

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

function alphaOver(top: Rgba, bottom: Rgba): Rgba {
	return [
		top[3] * top[0] + (1 - top[3]) * bottom[0],
		top[3] * top[1] + (1 - top[3]) * bottom[1],
		top[3] * top[2] + (1 - top[3]) * bottom[2],
		1,
	];
}

function resolveColor(token: string, theme: Exclude<ThemeMode, "auto"> | null): Rgba {
	const entry = resolveToken(PARSED_TOKENS, token, theme);
	assert.ok(entry, `Missing CSS token ${token} in ${theme ?? ":root"}`);
	return parseColor(entry.value);
}

const B403_WCAG_PAIRS: readonly (readonly [string, string])[] = [
	["--ok-fg", "--ok-bg"],
	["--ok-fg", "--paper"],
	["--ok-fg", "--paper-soft"],
	["--info-fg", "--info-bg"],
	["--info-fg", "--paper"],
	["--info-fg", "--paper-soft"],
	["--warn-fg", "--warn-bg"],
	["--warn-fg", "--paper"],
	["--warn-fg", "--paper-soft"],
	["--bad-fg", "--bad-bg"],
	["--bad-fg", "--paper"],
	["--primary-text", "--teal-soft"],
	["--primary-fg", "--primary"],
	["--ink", "--paper-soft"],
	["--muted", "--paper"],
	["--muted", "--paper-soft"],
];

describe("Batch 403 — Telephony/Lab semantic tails & 2FP header removals (6G)", () => {
	it("1. TS AST: all 5 target files have 0 raw palette classes, 0 var() fallbacks, 0 motion noise, and 100% resolved tokens", () => {
		const violations: string[] = [];
		const unresolved: string[] = [];

		for (const { relPath, source } of SOURCE_RECORDS) {
			violations.push(...scanTsStringLiterals(relPath, source, RAW_TW_PALETTE_RE));
			violations.push(...scanTsStringLiterals(relPath, source, VAR_FALLBACK_RE));
			violations.push(...scanTsStringLiterals(relPath, source, MOTION_NOISE_RE));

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

		// Negative controls confirming AST guards catch regressions while ignoring comments
		assert.equal(scanTsStringLiterals("n.tsx", 'const c = "bg-emerald-100 text-emerald-700";', RAW_TW_PALETTE_RE).length, 1);
		assert.equal(scanTsStringLiterals("n.tsx", 'const c = "bg-sky-50 text-sky-700";', RAW_TW_PALETTE_RE).length, 1);
		assert.equal(scanTsStringLiterals("n.tsx", 'const c = "text-amber-500";', RAW_TW_PALETTE_RE).length, 1);
		assert.equal(scanTsStringLiterals("n.tsx", 'const c = "animate-ping";', MOTION_NOISE_RE).length, 1);
		assert.equal(scanTsStringLiterals("n.tsx", 'const c = "bg-[var(--paper-soft,#f8fafc)]";', VAR_FALLBACK_RE).length, 1);
		assert.equal(scanTsStringLiterals("ok.tsx", '// bg-sky-50 animate-ping var(--muted,#64748b)\nconst c = "bg-[var(--info-bg)]";', RAW_TW_PALETTE_RE).length, 0);
	});

	it("2. 2FP cleanup: dead header files are gone and live modal facades render headers cleanly", () => {
		for (const rel of DEAD_2FP_FILES) {
			assert.equal(existsSync(path.join(WEB_SRC, rel)), false, `Dead 2FP file must remain deleted: ${rel}`);
		}

		const cbctHtml = renderToStaticMarkup(
			React.createElement(DoctorCbctSettingsModal, { isOpen: true, onClose: NOOP }),
		);
		assert.ok(cbctHtml.includes('data-testid="doctor-cbct-settings-modal"'));
		assert.ok(cbctHtml.includes("Интерактивный тюнер КЛКТ"));
		assert.ok(cbctHtml.includes("2600/720"));

		const calHtml = renderToStaticMarkup(
			React.createElement(DoctorCalendarSyncModal, { isOpen: true, onClose: NOOP }),
		);
		assert.ok(calHtml.includes('data-testid="doctor-calendar-sync-modal"'));
		assert.ok(calHtml.includes("Синхронизация календаря врача"));
	});

	it("3. TelephonyDrawerHeader renders upcoming badge with semantic --ok-* tokens and fallback text when unscheduled", () => {
		const scheduledHtml = renderToStaticMarkup(
			React.createElement(TelephonyDrawerHeader, {
				onClose: NOOP,
				isKnownPatient: true,
				callAttribution: null,
				currentCall: null,
				isCapturingLead: false,
				onCaptureLead: NOOP,
				upcomingAppointment: {
					id: "appt-1",
					date: "2026-12-31",
					time: "14:00",
					formattedDate: "31.12.2026",
					formattedTime: "14:00",
					doctorName: "Тестов А.В.",
					specialty: "therapist",
					reason: "Осмотр",
					status: "confirmed",
					isToday: true,
					isTomorrow: false,
				},
				onSendWhatsApp: NOOP,
				onCopySms: NOOP,
				smsCopied: false,
				isCallAnswered: false,
				onToggleTransferPanel: NOOP,
				onToggleOutcomePanel: NOOP,
				onOpenFullPatientView: NOOP,
			}),
		);
		assert.ok(scheduledHtml.includes("bg-[var(--ok-bg)] text-[var(--ok-fg)] border border-[var(--ok-border)]"));
		assert.ok(scheduledHtml.includes("Запись: 31.12.2026 в 14:00"));
		assert.equal(RAW_TW_PALETTE_RE.test(scheduledHtml), false);

		const unscheduledHtml = renderToStaticMarkup(
			React.createElement(TelephonyDrawerHeader, {
				onClose: NOOP,
				isKnownPatient: false,
				callAttribution: null,
				currentCall: null,
				isCapturingLead: false,
				onCaptureLead: NOOP,
				upcomingAppointment: null,
				onSendWhatsApp: NOOP,
				onCopySms: NOOP,
				smsCopied: false,
				isCallAnswered: false,
				onToggleTransferPanel: NOOP,
				onToggleOutcomePanel: NOOP,
				onOpenFullPatientView: NOOP,
			}),
		);
		assert.ok(unscheduledHtml.includes("Новый звонящий"));
		assert.equal(unscheduledHtml.includes("bg-[var(--ok-bg)]"), false);
	});

	it("4. IncomingCallerCardCompact uses semantic tokens across debt, advance, DMS, unverified, active plan, allergy & acute pain", () => {
		const alertHtml = renderToStaticMarkup(
			React.createElement(IncomingCallerCardCompact, {
				callerName: "Смирнов Иван",
				formattedPhone: "+7 (900) 111-22-33",
				initials: "СИ",
				avatarColors: { bg: "#0f766e", text: "#ffffff" },
				isKnownPatient: true,
				resolvedCategory: "Постоянный",
				hasDebt: true,
				hasDms: true,
				financialSummary: {
					balanceRub: -5000,
					formattedBalance: "-5 000 ₽",
					hasDebt: true,
					debtRub: 5000,
					formattedDebt: "5 000 ₽",
					hasInsurance: true,
					insuranceName: "Страховая",
					policyNumber: "123",
				},
				activeTreatmentPlan: {
					hasActivePlan: true,
					planId: "tp-1",
					planTitle: "План санации",
					progressPercent: 40,
					totalItems: 5,
					completedItems: 2,
				},
				somaticAlerts: [],
				allergyAlerts: [{ id: "a1", category: "allergy", label: "Латекс", severity: "high" }],
				acutePainAlerts: [{ id: "p1", category: "acute_pain", label: "Острая боль", severity: "critical" }],
			}),
		);
		assert.equal(RAW_TW_PALETTE_RE.test(alertHtml), false);
		assert.equal(VAR_FALLBACK_RE.test(alertHtml), false);
		assert.ok(alertHtml.includes("bg-[var(--info-bg)] text-[var(--info-fg)] border border-[var(--info-border)]"));
		assert.ok(alertHtml.includes("text-[var(--bad-fg)]"));
		assert.ok(alertHtml.includes("text-[var(--warn-fg)] shrink-0"));
		assert.ok(alertHtml.includes("border-[var(--bad-line)] bg-[var(--bad-bg)] text-[var(--bad-fg)]"));
		assert.ok(alertHtml.includes("border-[var(--bad-fg)] bg-[var(--bad-bg)] text-[var(--bad-fg)]"));

		const advanceHtml = renderToStaticMarkup(
			React.createElement(IncomingCallerCardCompact, {
				callerName: "Петрова Анна",
				formattedPhone: "+7 (900) 222-33-44",
				initials: "ПА",
				avatarColors: { bg: "#0f766e", text: "#ffffff" },
				isKnownPatient: true,
				resolvedCategory: "VIP",
				hasDebt: false,
				hasDms: false,
				financialSummary: {
					balanceRub: 12000,
					formattedBalance: "+12 000 ₽",
					hasDebt: false,
					debtRub: 0,
					formattedDebt: "0 ₽",
					hasInsurance: false,
					insuranceName: null,
					policyNumber: null,
				},
				somaticAlerts: [],
				allergyAlerts: [],
				acutePainAlerts: [],
			}),
		);
		assert.ok(advanceHtml.includes("text-[var(--ok-fg)]"));
		assert.equal(advanceHtml.includes("bg-[var(--bad-bg)]"), false);

		const unverifiedHtml = renderToStaticMarkup(
			React.createElement(IncomingCallerCardCompact, {
				callerName: "Новый пациент",
				formattedPhone: "+7 (900) 333-44-55",
				initials: "НП",
				avatarColors: { bg: "#0f766e", text: "#ffffff" },
				isKnownPatient: true,
				resolvedCategory: "Первичный",
				hasDebt: false,
				hasDms: false,
				financialSummary: {
					balanceRub: null,
					formattedBalance: "",
					hasDebt: false,
					debtRub: null,
					formattedDebt: "",
					hasInsurance: false,
					insuranceName: null,
					policyNumber: null,
				},
				somaticAlerts: [],
				allergyAlerts: [],
				acutePainAlerts: [],
			}),
		);
		assert.ok(unverifiedHtml.includes('data-testid="incoming-caller-balance-unverified"'));
		assert.ok(unverifiedHtml.includes("Не рассчитан"));
	});

	it("5. TelephonyHeaderCapsule stays calm with --paper backing across online/dnd/pause/ringing/answered and doctor sterile hide", () => {
		const prevRole = useAppStore.getState().selectedWorkspaceRole;
		const prevView = useAppStore.getState().currentView;
		const prevHash = typeof window !== "undefined" ? window.location.hash : "";
		try {
			useAppStore.setState({ selectedWorkspaceRole: "administrator", currentView: "schedule" });
			if (typeof window !== "undefined") window.location.hash = "";

			useTelephonyStore.setState({
				activeCall: null,
				agentState: "online",
				sipStatus: { localPbxOnline: true, cloudWebhookActive: false },
			});
			const onlineHtml = renderToStaticMarkup(React.createElement(TelephonyHeaderCapsule));
			assert.ok(onlineHtml.includes("bg-[var(--paper)]"));
			assert.ok(onlineHtml.includes("bg-[var(--ok-fg)]"));
			assert.equal(RAW_TW_PALETTE_RE.test(onlineHtml), false);
			assert.equal(MOTION_NOISE_RE.test(onlineHtml), false);

			useTelephonyStore.setState({ activeCall: null, agentState: "dnd" });
			const dndHtml = renderToStaticMarkup(React.createElement(TelephonyHeaderCapsule));
			assert.ok(dndHtml.includes("bg-[var(--bad-fg)]"));

			useTelephonyStore.setState({ activeCall: null, agentState: "pause" });
			const pauseHtml = renderToStaticMarkup(React.createElement(TelephonyHeaderCapsule));
			assert.ok(pauseHtml.includes("bg-[var(--warn-fg)]"));

			const ringingCall: IncomingCallPayload = {
				id: "ring-403",
				patientId: null,
				phone: "+7 (999) 403-00-01",
				patientName: "Тестов Сергей",
				status: "ringing",
			};
			const ringingHtml = renderToStaticMarkup(
				React.createElement(TelephonyHeaderCapsule, { activeCall: ringingCall }),
			);
			assert.ok(ringingHtml.includes("border-[var(--ok-border)] bg-[var(--ok-bg)] text-[var(--ok-fg)]"));
			assert.ok(ringingHtml.includes("text-[var(--bad-fg)] hover:bg-[var(--bad-bg)]"));
			assert.equal(MOTION_NOISE_RE.test(ringingHtml), false);
			assert.equal(RAW_TW_PALETTE_RE.test(ringingHtml), false);

			const answeredCall: IncomingCallPayload = {
				id: "ans-403",
				patientId: null,
				phone: "+7 (999) 403-00-02",
				patientName: "Тестов Сергей",
				status: "answered",
				callStartedAt: Date.now() - 12000,
			};
			const answeredHtml = renderToStaticMarkup(
				React.createElement(TelephonyHeaderCapsule, { activeCall: answeredCall }),
			);
			assert.ok(answeredHtml.includes("text-[var(--primary-text)] shrink-0"));
			assert.ok(answeredHtml.includes('data-testid="header-capsule-end-btn"'));
			assert.equal(MOTION_NOISE_RE.test(answeredHtml), false);

			useAppStore.setState({ selectedWorkspaceRole: "doctor", currentView: "schedule" });
			assert.equal(renderToStaticMarkup(React.createElement(TelephonyHeaderCapsule)), "");
		} finally {
			useAppStore.setState({ selectedWorkspaceRole: prevRole, currentView: prevView });
			useTelephonyStore.setState({ activeCall: null, agentState: "online", sipStatus: null });
			if (typeof window !== "undefined") window.location.hash = prevHash;
		}
	});

	it("6. LabOrdersTable stage badge and LabOrderRowActionsMenu icons emit semantic --info-* / --warn-* tokens", () => {
		const orderWithStage: DentalLabOrderData = {
			id: "ord-403",
			orderNumber: "ЗТЛ-403",
			patientId: "pt-403",
			patientName: "Соколова Елена",
			doctorName: "Воронов А.В.",
			toothFdi: "16",
			constructionType: "single_crown",
			material: "zirconia_multilayer",
			colorVita: "A2",
			status: "in_production",
			stageNumber: 2,
			priceKopecks: 2200000,
			dueDate: "2027-01-10",
		};
		const tableHtml = renderToStaticMarkup(
			React.createElement(LabOrdersTable, {
				orders: [orderWithStage],
				openMenuOrderId: null,
				setOpenMenuOrderId: NOOP,
				onSelectTimelineOrder: NOOP,
				onOpenReadyInClinicPrompt: NOOP,
				onOpenPrintOrder: NOOP,
				onOpenTracking: NOOP,
				onView3DScan: NOOP,
				onPayFromCashbox: NOOP,
				onMarkInstalled: NOOP,
				onAttach3DScan: NOOP,
				onAttachBitePhoto: NOOP,
				onTechnicianComment: NOOP,
				onRepeatFitting: NOOP,
				onReclamation: NOOP,
				onOpenEditOrder: NOOP,
				copyPortalLink: NOOP,
				getStatusBadge: (s) => React.createElement("span", null, s || ""),
			}),
		);
		assert.ok(tableHtml.includes("bg-[var(--info-bg)] text-[var(--info-fg)] border border-[var(--info-border)]"));
		assert.ok(tableHtml.includes("Этап 2"));
		assert.equal(RAW_TW_PALETTE_RE.test(tableHtml), false);

		// Render menu closed state (portal content opens client-side) and confirm clean AST + button rendering
		const menuClosedHtml = renderToStaticMarkup(
			React.createElement(LabOrderRowActionsMenu, {
				order: orderWithStage,
				isOpen: false,
				onToggle: NOOP,
				onClose: NOOP,
				onView3DScan: NOOP,
				onPayFromCashbox: NOOP,
				onMarkInstalled: NOOP,
				onAttach3DScan: NOOP,
				onAttachBitePhoto: NOOP,
				onTechnicianComment: NOOP,
				onOpenPrintOrder: NOOP,
				onRepeatFitting: NOOP,
				onReclamation: NOOP,
				onOpenEditOrder: NOOP,
				copyPortalLink: NOOP,
			}),
		);
		assert.ok(menuClosedHtml.includes('data-testid="lab-order-table-menu-btn-ord-403"'));
		assert.equal(RAW_TW_PALETTE_RE.test(menuClosedHtml), false);
		// Open popover markup renders via createPortal when mounted; inspect both JSX source AST and live portal button SSR
		const menuRecord = SOURCE_RECORDS.find((r) => r.relPath.endsWith("LabOrderRowActionsMenu.tsx"));
		assert.ok(menuRecord);
		assert.equal(
			scanTsStringLiterals(menuRecord.relPath, menuRecord.source, /\btext-(?:sky|amber)-500\b/).length,
			0,
		);
		assert.ok(menuRecord.source.includes('text-[var(--info-fg)]'));
		assert.ok(menuRecord.source.includes('text-[var(--warn-fg)]'));
	});

	it("7. WCAG 2.1 AA >= 4.5:1 holds across :root + all 11 themes and proves warm_sand backing constraints", () => {
		const failures: string[] = [];
		for (const theme of [null, ...ALL_11_THEMES] as const) {
			failures.push(...collectWcagFailures(PARSED_TOKENS, theme, B403_WCAG_PAIRS, ["--paper", "--paper-soft"]));
		}
		assert.deepEqual(failures, [], `WCAG AA failures:\n${failures.join("\n")}`);

		// Verify warm_sand constraints that dictated opaque bg-[var(--paper)] and distinct borders
		const wsPaper = resolveColor("--paper", "warm_sand");
		const wsPaperSoft = resolveColor("--paper-soft", "warm_sand");
		const wsOkFg = resolveColor("--ok-fg", "warm_sand");
		const wsTealSurf = alphaOver(resolveColor("--teal-surface", "warm_sand"), wsPaper);
		const wsOkBg = alphaOver(resolveColor("--ok-bg", "warm_sand"), wsPaper);
		assert.ok(contrastRatio(wsOkFg, wsTealSurf) < 4.51, "warm_sand --ok-fg on --teal-surface hovers at ~4.50:1");
		assert.ok(contrastRatio(wsOkFg, wsOkBg) >= 4.56, "warm_sand --ok-fg on --ok-bg over --paper clears AA (4.5668:1)");
		const wsWarnBg = resolveColor("--warn-bg", "warm_sand");
		assert.ok(contrastRatio(wsWarnBg, wsPaperSoft) < 1.2, "warm_sand --warn-bg vs --paper-soft needs visible border");
	});
});
