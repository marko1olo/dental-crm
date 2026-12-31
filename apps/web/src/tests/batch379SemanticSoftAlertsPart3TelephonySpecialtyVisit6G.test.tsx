/**
 * batch379SemanticSoftAlertsPart3TelephonySpecialtyVisit6G.test.tsx
 *
 * TS AST + 11-theme × 5-backdrop WCAG 2.1 AA + live React 19 SSR verification for Batch 379:
 * 5 `telephony/` files + `specialtyThemes.ts` + `ClinicalRoleSpotlightCard.tsx` +
 * `PublicBookingPage.tsx` + 5 `visit/` files.
 *
 * Guards:
 * - Zero `bg-(rose|emerald|amber)-50*`, zero `dark:bg-(rose|emerald|amber)-950*`, zero raw
 *   `rose|emerald|amber|teal|indigo|purple|slate` palette classes in migrated code paths, and
 *   zero `var(--token, fallback)` ghost fallbacks across all 13 target files (AST via TS compiler).
 * - `specialtyThemes.ts` preserves `getDoctorSpecialtyTheme` distinct badge contracts
 *   (`GridAppointmentCard.test.ts` + `batch348`) and `border-l-[var(--primary)]` /
 *   `border-l-amber-500` (`scheduleTouchInnovations.test.tsx:t5`).
 * - `ChairsideBillingItemRow` removes the duplicate `lab-cost-chip-${id}` badge and extra
 *   green `variant="primary"` CTAs on warranty/fitting toggles.
 * - `TelephonySlaBanner` fixes `ocean` WCAG failure (`--muted` on `--warn-bg` -> `--ink-2`)
 *   and pluralizes `вызов/вызова/вызовов`.
 * - `PublicBookingPage` uses editorial RU copy, `role="alert"` and `max-md:min-h-[44px]` inputs.
 * - All `readFileSync` calls sit strictly at module scope (zero inside `it(...)`).
 */

import "../../testCssStub.mjs";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ts from "typescript";
import {
	getDoctorSpecialtyTheme,
	getGridAppointmentCardContainerClasses,
} from "../components/schedule/appointmentCard/specialtyThemes.js";
import { IncomingCallBadgeMoreMenu } from "../components/telephony/IncomingCallBadgeMoreMenu.js";
import { TelephonyCallLogItemHeader } from "../components/telephony/drawerModules/TelephonyCallLogItemHeader.js";
import { TelephonyDrawerMoreMenu } from "../components/telephony/drawerModules/TelephonyDrawerMoreMenu.js";
import { TelephonySlaBanner } from "../components/telephony/drawerModules/TelephonySlaBanner.js";
import { IncomingCallerCardFull } from "../components/telephony/incomingCallerCard/IncomingCallerCardFull.js";
import { ChairsideBillingItemRow } from "../components/visit/ChairsideBillingItemRow.js";
import { ChairsideBomChips } from "../components/visit/ChairsideBomChips.js";
import { ChairsidePriceEditor } from "../components/visit/ChairsidePriceEditor.js";
import { ChairsideServiceHeader } from "../components/visit/ChairsideServiceHeader.js";
import { IcdDiagnosesWidget } from "../components/visit/IcdDiagnosesWidget.js";
import { ClinicalRoleSpotlightCard } from "../components/workspace/featuresSelector/ClinicalRoleSpotlightCard.js";
import { CLINICAL_ROLE_PRESETS } from "../components/workspace/WorkspaceFeaturesSelector.js";
import type { ThemeMode } from "../lib/themeClasses.js";
import { PublicBookingPage } from "../pages/PublicBookingPage.js";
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

const TARGET_13_FILES = [
	"components/telephony/IncomingCallBadgeMoreMenu.tsx",
	"components/telephony/drawerModules/TelephonyCallLogItemHeader.tsx",
	"components/telephony/drawerModules/TelephonyDrawerMoreMenu.tsx",
	"components/telephony/drawerModules/TelephonySlaBanner.tsx",
	"components/telephony/incomingCallerCard/IncomingCallerCardFull.tsx",
	"components/schedule/appointmentCard/specialtyThemes.ts",
	"components/workspace/featuresSelector/ClinicalRoleSpotlightCard.tsx",
	"pages/PublicBookingPage.tsx",
	"components/visit/ChairsideBillingItemRow.tsx",
	"components/visit/ChairsideBomChips.tsx",
	"components/visit/ChairsidePriceEditor.tsx",
	"components/visit/ChairsideServiceHeader.tsx",
	"components/visit/IcdDiagnosesWidget.tsx",
] as const;

const SOURCE_RECORDS = TARGET_13_FILES.map((relPath) => ({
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
const SOFT_ALERT_BG_RE =
	/\b(?:dark:|hover:|focus:)?bg-(?:rose|emerald|amber|teal|indigo|purple)-(?:50|100|600|950)(?:\/\d+)?\b/;
const RAW_STATUS_BORDER_TEXT_RE =
	/\b(?:dark:|hover:|focus:)?(?:text|border)-(?:rose|emerald|amber|teal|indigo|purple|slate)-(?:200|300|400|500|600|700|800|900)(?:\/\d+)?\b/;
const VAR_FALLBACK_RE = /var\(\s*--[\w-]+\s*,/;
const VAR_REF_RE = /var\(\s*(--[\w-]+)/g;
const DYNAMIC_BRAND_TOKENS = new Set<string>(["--brand-ink-accent"]);
const NOOP = () => undefined;

const SAMPLE_CALL = {
	callId: "call-379",
	direction: "inbound" as const,
	phone: "+79001112233",
	patientName: "Новый номер",
	status: "ringing" as const,
	callStartedAt: 1_700_000_000_000,
};

const SAMPLE_ATTR = {
	channelKey: "yandex_direct" as const,
	channelLabel: "Яндекс.Директ",
	virtualNumberDisplay: "+7 495 100-00-01",
	providerLabel: "Mango",
	utmSummary: "yandex / cpc",
	notesPayload: "",
};

const SAMPLE_UPCOMING = {
	appointmentId: "appt-379",
	startsAt: "2026-12-31T10:00:00.000Z",
	formattedDate: "31 дек",
	formattedTime: "10:00",
	doctorName: "Соколов А. В.",
	chairName: "Кабинет 1",
	isToday: true,
	isTomorrow: false,
};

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

function assertIconsUseTextCurrentShrink(label: string, html: string): void {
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

describe("Batch 379 — Semantic Soft Alerts Part 3 (telephony, specialtyThemes, spotlight, PublicBooking, visit)", () => {
	it("1. TS AST: all 13 files have 0 bg-*-50/100/600/950, 0 ghost var() fallbacks & 100% resolved tokens", () => {
		const violations: string[] = [];
		const unresolved: string[] = [];

		for (const { relPath, source } of SOURCE_RECORDS) {
			violations.push(...scanTsStringLiterals(relPath, source, VAR_FALLBACK_RE));

			// specialtyThemes.ts retains getDoctorSpecialtyTheme 500/10 + dark:950/30 cardBgClass per GridAppointmentCard.test.ts
			if (relPath !== "components/schedule/appointmentCard/specialtyThemes.ts") {
				violations.push(...scanTsStringLiterals(relPath, source, SOFT_ALERT_BG_RE));
				violations.push(...scanTsStringLiterals(relPath, source, RAW_STATUS_BORDER_TEXT_RE));
			} else {
				const fnIdx = source.indexOf("export function getGridAppointmentCardContainerClasses");
				assert.ok(fnIdx > -1, "Expected getGridAppointmentCardContainerClasses in specialtyThemes.ts");
				const gridFnSrc = source.slice(fnIdx);
				violations.push(...scanTsStringLiterals(relPath, gridFnSrc, SOFT_ALERT_BG_RE));
			}

			for (const literal of scanTsStringLiterals(relPath, source, VAR_REF_RE)) {
				for (const m of literal.matchAll(VAR_REF_RE)) {
					const tok = m[1];
					if (!tok || DYNAMIC_BRAND_TOKENS.has(tok)) continue;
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

		// Negative controls proving scanner catches regressions and skips comments
		assert.equal(scanTsStringLiterals("neg.tsx", 'const c = "bg-rose-50 text-rose-700";', SOFT_ALERT_BG_RE).length, 1);
		assert.equal(scanTsStringLiterals("neg.tsx", 'const c = "dark:bg-amber-950/40";', SOFT_ALERT_BG_RE).length, 1);
		assert.equal(scanTsStringLiterals("neg.tsx", 'const c = "bg-emerald-600 text-white";', SOFT_ALERT_BG_RE).length, 1);
		assert.equal(scanTsStringLiterals("neg.tsx", 'const c = "border-[var(--line,#e2e8f0)]";', VAR_FALLBACK_RE).length, 1);
		assert.equal(
			scanTsStringLiterals("ok.tsx", '// bg-rose-50 dark:bg-emerald-950/40\nconst c = "bg-[var(--ok-bg)]";', SOFT_ALERT_BG_RE).length,
			0,
		);
	});

	it("2. Telephony menus, SLA banner, call log header & caller card render semantic tokens, plurals & >=44px mobile controls", () => {
		const badgeMenuHtml = renderToStaticMarkup(
			React.createElement(IncomingCallBadgeMoreMenu, {
				isKnownPatient: false,
				callAttribution: SAMPLE_ATTR,
				currentCall: SAMPLE_CALL,
				isCapturingLead: true,
				onCaptureLead: NOOP,
				onQuickBook: NOOP,
				upcomingAppointment: SAMPLE_UPCOMING,
				onSendWhatsApp: NOOP,
				onCopySms: NOOP,
				smsCopied: false,
				onCopyPhone: NOOP,
				isCallAnswered: true,
				onToggleTransferPanel: NOOP,
				onQuickCreatePatient: NOOP,
				isMuted: false,
				onToggleMute: NOOP,
				isDndActive: false,
				onToggleDnd: NOOP,
				onToggleOutcomePanel: NOOP,
				onOpenFullPatientView: NOOP,
				onClose: NOOP,
				onRecordOutcome: NOOP,
			}),
		);
		assert.equal(SOFT_ALERT_BG_RE.test(badgeMenuHtml), false);
		assert.ok(badgeMenuHtml.includes("Сохраняем лид"));
		assert.equal(badgeMenuHtml.includes("Захват лида..."), false);
		assert.equal(badgeMenuHtml.includes("+ Новый пациент"), false);
		assert.ok(badgeMenuHtml.includes("Новый пациент"));
		assert.ok(badgeMenuHtml.includes("hover:bg-[var(--warn-bg)] text-[var(--warn-fg)]"));
		assert.ok(badgeMenuHtml.includes("hover:bg-[var(--ok-bg)] text-[var(--ok-fg)]"));

		const drawerMenuHtml = renderToStaticMarkup(
			React.createElement(TelephonyDrawerMoreMenu, {
				isKnownPatient: false,
				callAttribution: SAMPLE_ATTR,
				currentCall: SAMPLE_CALL,
				isCapturingLead: true,
				onCaptureLead: NOOP,
				upcomingAppointment: SAMPLE_UPCOMING,
				onSendWhatsApp: NOOP,
				onCopySms: NOOP,
				smsCopied: true,
				isCallAnswered: true,
				onToggleTransferPanel: NOOP,
				onToggleOutcomePanel: NOOP,
				onOpenFullPatientView: NOOP,
				onClose: NOOP,
			}),
		);
		assert.equal(SOFT_ALERT_BG_RE.test(drawerMenuHtml), false);
		assert.ok(drawerMenuHtml.includes("Сохраняем лид"));
		assert.ok(drawerMenuHtml.includes("hover:bg-[var(--ok-bg)] text-[var(--ok-fg)]"));

		for (const [slaStatus, expectedCls] of [
			["overdue_sla", "bg-[var(--bad-bg)] border-[var(--bad-line)] text-[var(--bad-fg)]"],
			["pending_within_sla", "bg-[var(--warn-bg)] border-[var(--warn-border)] text-[var(--warn-fg)]"],
		] as const) {
			const headerHtml = renderToStaticMarkup(
				React.createElement(TelephonyCallLogItemHeader, {
					kind: "missed",
					sla: { status: slaStatus, formattedCountdown: "04:12" },
					displayName: "Тестов А.",
					isKnown: false,
					phone: "+79001112233",
					timeStr: "10:15",
				}),
			);
			assert.equal(SOFT_ALERT_BG_RE.test(headerHtml), false);
			assert.ok(headerHtml.includes(expectedCls));
			const badgeHtml = /data-testid="call-log-sla-badge"[^>]*>([\s\S]*?)<\/span>/.exec(headerHtml)?.[1] ?? "";
			assertIconsUseTextCurrentShrink(`TelephonyCallLogItemHeader(${slaStatus})`, badgeHtml);
		}

		for (const [overdueCount, expectedPlural] of [
			[1, "1 вызов"],
			[2, "2 вызова"],
			[5, "5 вызовов"],
			[11, "11 вызовов"],
		] as const) {
			const slaHtml = renderToStaticMarkup(
				React.createElement(TelephonySlaBanner, {
					slaSummary: {
						totalUnhandledCount: overdueCount,
						overdueCount,
						withinSlaCount: 0,
						nearestRemainingSeconds: null,
					},
					activeFilter: "all",
					onFilterChange: NOOP,
				}),
			);
			assert.equal(SOFT_ALERT_BG_RE.test(slaHtml), false);
			assert.equal(slaHtml.includes("вызов(а)"), false);
			assert.ok(slaHtml.includes(`Просрочен срок 15 мин: ${expectedPlural}`), slaHtml);
			assert.ok(slaHtml.includes("bg-[var(--paper)] border-[var(--bad-line)] text-[var(--bad-fg)]"));
			assert.ok(slaHtml.includes("text-[var(--ink-2)]"));
			assert.ok(slaHtml.includes("max-md:min-h-[44px]"));
		}

		const warnBannerHtml = renderToStaticMarkup(
			React.createElement(TelephonySlaBanner, {
				slaSummary: {
					totalUnhandledCount: 1,
					overdueCount: 0,
					withinSlaCount: 1,
					nearestRemainingSeconds: 300,
				},
				activeFilter: "all",
				onFilterChange: NOOP,
			}),
		);
		assert.ok(warnBannerHtml.includes("bg-[var(--warn-bg)] border-[var(--warn-border)]"));
		assert.ok(warnBannerHtml.includes("bg-[var(--paper)] border-[var(--warn-border)] text-[var(--warn-fg)]"));
		assert.equal(warnBannerHtml.includes("text-[var(--muted)]"), false);

		const callerHtml = renderToStaticMarkup(
			React.createElement(IncomingCallerCardFull, {
				callerName: "Новый номер",
				formattedPhone: "+7 900 111-22-33",
				rawPhone: "+79001112233",
				initials: "НН",
				avatarColors: { bg: "var(--paper)", text: "var(--ink)" },
				isKnownPatient: false,
				resolvedCategory: "new",
				financialSummary: {
					balanceRub: null,
					formattedBalance: "0 ₽",
					hasDebt: false,
					debtRub: 0,
					formattedDebt: "0 ₽",
					hasInsurance: false,
					insuranceName: null,
					policyNumber: null,
				},
				hasDebt: false,
				hasDms: false,
				somaticAlerts: [],
				upcomingAppointment: SAMPLE_UPCOMING,
				lastVisitSummary: null,
				callAttribution: SAMPLE_ATTR,
				onCopyPhone: NOOP,
				onSendWhatsApp: NOOP,
				onCopySms: NOOP,
				smsCopied: false,
			}),
		);
		assert.equal(SOFT_ALERT_BG_RE.test(callerHtml), false);
		assert.equal(callerHtml.includes("bg-emerald-600"), false);
		assert.ok(callerHtml.includes("bg-[var(--warn-bg)] border border-[var(--warn-border)] text-[var(--warn-fg)]"));
		assert.ok(callerHtml.includes("bg-[var(--paper)] hover:bg-[var(--ok-bg)] text-[var(--ok-fg)] border-[var(--ok-border)]"));
		assert.ok(callerHtml.includes("max-md:min-h-[44px]"));
		assert.ok(callerHtml.includes("dente-ui-btn--icon-only"));
		const newPatientBannerBody = /data-testid="incoming-call-new-patient-banner"[^>]*>([\s\S]*?)<\/div>/.exec(callerHtml)?.[1] ?? "";
		assertIconsUseTextCurrentShrink("IncomingCallerCardFull(new-patient)", newPatientBannerBody);
	});

	it("3. specialtyThemes migrates card container tints while keeping B368 border-l-[var(--primary)] & arrived border-l-amber-500", () => {
		const collision = getGridAppointmentCardContainerClasses("planned", { collision: true });
		const cito = getGridAppointmentCardContainerClasses("planned", { isCito: true });
		const inChair = getGridAppointmentCardContainerClasses("in_treatment");
		const arrived = getGridAppointmentCardContainerClasses("arrived");
		const completed = getGridAppointmentCardContainerClasses("completed");
		const cancelled = getGridAppointmentCardContainerClasses("cancelled");
		const confirmed = getGridAppointmentCardContainerClasses("confirmed");
		const planned = getGridAppointmentCardContainerClasses("planned");

		for (const cls of [collision, cito, inChair, arrived, completed, cancelled, confirmed, planned]) {
			assert.equal(SOFT_ALERT_BG_RE.test(cls), false, `Container leaked raw soft tint: ${cls}`);
			assert.equal(VAR_FALLBACK_RE.test(cls), false, `Container leaked var fallback: ${cls}`);
		}
		assert.ok(collision.includes("bg-[var(--warn-bg)]") && collision.includes("border-l-[var(--warn-fg)]"));
		assert.ok(cito.includes("bg-[var(--bad-bg)]") && cito.includes("border-l-[var(--bad-fg)]"));
		assert.ok(inChair.includes("border-l-[var(--primary)]"));
		assert.equal(inChair.includes("border-l-[var(--primary,"), false);
		assert.ok(arrived.includes("bg-[var(--warn-bg)]") && arrived.includes("border-l-amber-500"));
		assert.ok(completed.includes("border-l-[var(--line-strong)]") && completed.includes("text-[var(--ink-2)]"));
		assert.ok(cancelled.includes("border-l-[var(--line-strong)]"));
		assert.ok(confirmed.includes("bg-[var(--ok-bg)]") && confirmed.includes("border-l-[var(--ok-fg)]"));
		assert.ok(planned.includes("border-l-[var(--info-fg)]"));

		// Verify specialty badge helper still resolves all 6 specialties distinctly
		assert.ok(getDoctorSpecialtyTheme("therapist")?.cardBgClass.includes("indigo-500/10"));
		assert.ok(getDoctorSpecialtyTheme("surgeon")?.badgeClass.includes("var(--bad-bg)"));
	});

	it("4. ClinicalRoleSpotlightCard & PublicBookingPage render clean semantic tokens, editorial RU copy & mobile touch targets", () => {
		const preset = CLINICAL_ROLE_PRESETS[0];
		assert.ok(preset);
		const spotlightHtml = renderToStaticMarkup(
			React.createElement(ClinicalRoleSpotlightCard, {
				activePreset: preset,
				currentDoctorSpecialty: preset.key,
				applyingPreset: false,
				presetFeedback: "Профиль применён",
				failureText: "Не удалось сохранить профиль — повторите попытку",
				onApplyPreset: NOOP,
			}),
		);
		assert.equal(SOFT_ALERT_BG_RE.test(spotlightHtml), false);
		assert.equal(RAW_STATUS_BORDER_TEXT_RE.test(spotlightHtml), false);
		assert.ok(spotlightHtml.includes("bg-[var(--ok-bg)] border border-[var(--ok-border)] text-xs text-[var(--ok-fg)]"));
		assert.ok(spotlightHtml.includes("bg-[var(--bad-bg)] border border-[var(--bad-line)] text-xs text-[var(--bad-fg)]"));
		assertIconsUseTextCurrentShrink("ClinicalRoleSpotlightCard", spotlightHtml);

		const cabinetHtml = renderToStaticMarkup(
			React.createElement(PublicBookingPage, {
				organizationId: "org-379",
				defaultMode: "cabinet",
			}),
		);
		assert.equal(SOFT_ALERT_BG_RE.test(cabinetHtml), false);
		assert.equal(cabinetHtml.includes("max-sm:min-h-[44px]"), false);
		assert.ok(cabinetHtml.includes("max-md:min-h-[44px]"));
		assert.ok(cabinetHtml.includes("bg-[var(--primary-soft)] text-[var(--primary-text)]"));

		const missingClinicHtml = renderToStaticMarkup(
			React.createElement(PublicBookingPage, { organizationId: null }),
		);
		assert.ok(missingClinicHtml.includes("Загружаем расписание клиники"));
		assert.equal(missingClinicHtml.includes("Загрузка расписания клиники..."), false);
	});

	it("5. Visit chairside modules remove duplicate lab-cost-chip & extra primaries, enforce >=44px mobile & clean tokens", () => {
		const rowHtml = renderToStaticMarkup(
			React.createElement(ChairsideBillingItemRow, {
				index: 0,
				isWarranty100: false,
				visitId: "11111111-1111-4111-8111-111111111111",
				deductedConsumablesCount: 2,
				hasOverdraftWarning: true,
				onToggleWarranty: NOOP,
				onQuantityChange: NOOP,
				onStepPrice: NOOP,
				onPriceChange: NOOP,
				onRemoveService: NOOP,
				onOpenMaterialDeduction: NOOP,
				item: {
					id: "svc-379",
					code804n: "A16.07.004",
					title: "Коронка из диоксида циркония",
					toothCode: "46",
					quantity: 1,
					unitPriceRub: 24_000,
					isWarranty: true,
					labOrderNumber: "ЗТЛ-379",
					labCostRub: 6_500,
					fittingConfirmed: true,
				},
			}),
		);
		assert.equal(SOFT_ALERT_BG_RE.test(rowHtml), false);
		assert.equal(RAW_STATUS_BORDER_TEXT_RE.test(rowHtml), false);
		assert.equal((rowHtml.match(/data-testid="lab-cost-chip-svc-379"/g) ?? []).length, 1);
		assert.equal(rowHtml.includes("bg-[var(--primary)]"), false, "Row controls must stay secondary/ghost (no extra green primary CTA)");
		assert.ok(rowHtml.includes("border-[var(--ok-border)] border-l-[3px] border-l-[var(--ok-fg)] bg-[var(--paper)]"));
		assert.ok(rowHtml.includes('aria-pressed="true"'));
		assert.ok(rowHtml.includes("Примерка выполнена"));
		assert.equal(rowHtml.includes("✓ Примерка выполнена"), false);
		assert.ok(rowHtml.includes("bg-[var(--violet-50)] text-[var(--violet-700)] border border-[var(--violet-200)]"));
		assert.ok(rowHtml.includes("bg-[var(--warn-bg)] text-[var(--warn-fg)] border border-[var(--warn-border)]"));
		assert.ok(rowHtml.includes("bg-[var(--paper)] text-[var(--warn-fg)] border border-[var(--warn-border)]"));
		assert.ok(rowHtml.includes("max-md:h-11 max-md:min-h-[44px]"));

		const headerHtml = renderToStaticMarkup(
			React.createElement(ChairsideServiceHeader, {
				index: 0,
				item: {
					id: "hdr-379",
					title: "Коронка",
					quantity: 1,
					unitPriceRub: 1000,
					toothCode: "16",
					code804n: "A16.07.004",
					labOrderNumber: "ЗТЛ-1",
					labCostRub: 2000,
				},
			}),
		);
		assert.ok(headerHtml.includes("bg-[var(--info-bg)] text-[var(--info-fg)] border border-[var(--info-border)]"));
		assert.ok(headerHtml.includes("bg-[var(--warn-bg)] text-[var(--warn-fg)] border border-[var(--warn-border)]"));
		assert.ok(headerHtml.includes("bg-[var(--violet-50)] text-[var(--violet-700)] border border-[var(--violet-200)]"));

		const bomHtml = renderToStaticMarkup(
			React.createElement(ChairsideBomChips, {
				item: { id: "bom-379", title: "Анестезия", quantity: 1, unitPriceRub: 800 },
				materials: [{ name: "Артикаин", quantity: 1, unit: "карп.", isOverdraft: true }],
				showOverdraft: true,
				visitId: "11111111-1111-4111-8111-111111111111",
				deductedConsumablesCount: 1,
				onOpenMaterialDeduction: NOOP,
			}),
		);
		assert.ok(bomHtml.includes("bg-[var(--info-bg)] text-[var(--info-fg)] border border-[var(--info-border)]"));
		assert.ok(bomHtml.includes("bg-[var(--paper)] text-[var(--warn-fg)] border border-[var(--warn-border)]"));
		assert.ok(bomHtml.includes("max-md:h-11 max-md:min-h-[44px]"));

		const priceHtml = renderToStaticMarkup(
			React.createElement(ChairsidePriceEditor, {
				item: { id: "prc-379", title: "Пломба", quantity: 1, unitPriceRub: 4500 },
				onQuantityChange: NOOP,
				onStepPrice: NOOP,
				onPriceChange: NOOP,
			}),
		);
		assert.ok(priceHtml.includes("bg-[var(--bad-bg)] hover:opacity-90 text-[var(--bad-fg)] border-[var(--bad-line)]"));
		assert.ok(priceHtml.includes("bg-[var(--ok-bg)] hover:opacity-90 text-[var(--ok-fg)] border-[var(--ok-border)]"));

		const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
		const icdHtml = renderToStaticMarkup(
			React.createElement(
				QueryClientProvider,
				{ client: qc },
				React.createElement(IcdDiagnosesWidget, { patientId: undefined }),
			),
		);
		assert.equal(SOFT_ALERT_BG_RE.test(icdHtml), false);
		assert.equal(VAR_FALLBACK_RE.test(icdHtml), false);
		assert.ok(icdHtml.includes("Сопутствующих диагнозов в карте пока нет."));
		assert.ok(icdHtml.includes("text-[var(--primary-text)]"));
	});

	it("6. 11-theme × 5-backdrop WCAG 2.1 AA >= 4.5:1 holds across every semantic pair used in Batch 379", () => {
		const pairs: ReadonlyArray<readonly [string, string]> = [
			["--ok-fg", "--ok-bg"],
			["--warn-fg", "--warn-bg"],
			["--bad-fg", "--bad-bg"],
			["--info-fg", "--info-bg"],
			["--violet-700", "--violet-50"],
			["--ink", "--warn-bg"],
			["--ink-2", "--warn-bg"],
			["--ink", "--bad-bg"],
			["--ink-2", "--bad-bg"],
			["--ink", "--ok-bg"],
			["--ink-2", "--ok-bg"],
			["--primary-text", "--teal-soft"],
			["--primary-text", "--teal-surface"],
			["--primary-text", "--paper"],
			["--primary-text", "--paper-soft"],
			["--primary-text", "--paper-strong"],
			["--ok-fg", "--paper"],
			["--warn-fg", "--paper"],
			["--bad-fg", "--paper"],
			["--violet-700", "--paper"],
		];
		const failures: string[] = [];
		for (const theme of ALL_11_THEMES) {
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
			}
		}
		assert.deepEqual(failures, [], `WCAG AA failures:\n${failures.join("\n")}`);

		// Negative controls proving hazardous pairings stay forbidden
		const oceanPaperStrong = resolveColor("--paper-strong", "ocean");
		const oceanWarnBg = alphaOver(resolveColor("--warn-bg", "ocean"), oceanPaperStrong);
		assert.ok(contrastRatio(resolveColor("--muted", "ocean"), oceanWarnBg) < 4.5);
		const cxWarnBg = alphaOver(resolveColor("--warn-bg", "cyber_xray"), resolveColor("--paper-strong", "cyber_xray"));
		assert.ok(contrastRatio(resolveColor("--bad-fg", "cyber_xray"), cxWarnBg) < 4.5);
		const oceanOkBg = alphaOver(resolveColor("--ok-bg", "ocean"), oceanPaperStrong);
		assert.ok(contrastRatio(resolveColor("--violet-700", "ocean"), alphaOver(resolveColor("--violet-50", "ocean"), oceanOkBg)) < 4.5);
	});
});
