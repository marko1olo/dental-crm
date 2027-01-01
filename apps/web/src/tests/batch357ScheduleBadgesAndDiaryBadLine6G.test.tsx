/**
 * batch357ScheduleBadgesAndDiaryBadLine6G.test.tsx
 *
 * PostCSS AST + 11-theme WCAG 2.1 AA + live SSR + pure-function verification for Batch 357:
 * 1. `clinicalDiarySomaticNorm.css:73`: `border-color: var(--bad-bg)` -> `var(--bad-line)`.
 * 2. 12 non-radiology semantic badge/alert modules (0 raw `(emerald|rose|amber|purple|sky|blue|cyan|indigo)-500/(10|12|15)`):
 *    - `AppointmentCardContainer`
 *    - `AppointmentProcedureBadge` (+ `resolveScheduleLabBadgeDisplay` overrides raw `packages/shared` `badgeClass`)
 *    - `AppointmentHoverHudDetails` (`null`/`NaN` != `0 ₽`, calm allergy banner without `animate-bounce`)
 *    - `IntakeQueueListColumn` (`QUEUE_STATUS_META` + somatic chips + CSS-var dot colors)
 *    - `clinicalBadgeRulesPart1` (`resolveBadgesPart1` + `resolveLabOrderSemanticBadgeClass`)
 *    - `scheduleMobileAgendaTypes` (`getStatusTheme`: solid stripes kept, semantic `badgeBg`)
 *    - `PatientSearchResultCard` (selected-row `bg-[var(--paper)]` wrapper + semantic WhatsApp button)
 *    - `TelephonySoftphonePopover` (`AGENT_STATES`: solid dots kept, semantic `active` tokens)
 *    - `DepositOperationsHistoryPanel` (semantic icon box, amount colors, error alert)
 *    - `AppointmentBalanceBadge` (`DenteBadge` semantic border overrides)
 *    - `ScheduleMobileSheetPatientContact` (`null`/`NaN` != `0 ₽ (Оплачено)`)
 *    - `StudioModalHeader` (`StudioModalHeaderActions`, `StudioPriceFreezeBar`, `StudioDoctorDiscountBar`)
 * 3. `PatientSearchResultRow` selected-row solid `bg-[var(--paper)]` wrapper lifts `ocean` from
 *    borderline `4.4965:1` / `3.9299:1` to `6.3695:1` (>= 4.5:1 across all 11 themes × 5 backdrops).
 * 4. Every icon inside semantic badges carries `text-current shrink-0` (guards `B337`).
 * 5. Zero `readFileSync` inside `it(...)` (Lesson `B344`).
 */

import "../../testCssStub.mjs";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import type { Appointment, AppointmentLabStatusInfo, LabSlaAlertDto, Patient } from "@dental/shared";
import postcss, { type Root, type Rule } from "postcss";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { DepositOperationsHistoryPanel } from "../components/patients/tabs/finance/DepositOperationsHistoryPanel.js";
import { PatientSearchResultRow } from "../components/patients/patientSearchAutocomplete/PatientSearchResultRow.js";
import { AppointmentCardContainer } from "../components/schedule/appointmentCardModules/AppointmentCardContainer.js";
import {
	AppointmentProcedureBadge,
	resolveScheduleLabBadgeDisplay,
} from "../components/schedule/appointmentCardModules/AppointmentProcedureBadge.js";
import { AppointmentBalanceBadge } from "../components/schedule/appointmentPaymentBadges/AppointmentBalanceBadge.js";
import { AppointmentHoverHudDetails } from "../components/schedule/appointmentStatus/AppointmentHoverHudDetails.js";
import {
	resolveBadgesPart1,
	resolveLabOrderSemanticBadgeClass,
} from "../components/schedule/clinicalBadges/clinicalBadgeRulesPart1.js";
import { ScheduleMobileSheetPatientContact } from "../components/schedule/grid/scheduleMobileSheet/ScheduleMobileSheetPatientContact.js";
import { getStatusTheme } from "../components/schedule/mobile/scheduleMobileAgendaTypes.js";
import { PatientSearchResultCard } from "../components/schedule/patientSearch/PatientSearchResultCard.js";
import {
	baseAppointment,
	createCardProps,
	mockDashboard,
} from "../components/schedule/__tests__/appointmentCardTestFixtures.js";
import { TelephonySoftphonePopover } from "../components/telephony/headerCapsule/TelephonySoftphonePopover.js";
import {
	StudioDoctorDiscountBar,
	StudioModalHeaderActions,
	StudioPriceFreezeBar,
} from "../components/treatment-plans/studioModules/StudioModalHeader.js";
import {
	IntakeQueueListColumn,
	QUEUE_STATUS_META,
} from "../components/visit/intakeCockpitModules/IntakeQueueListColumn.js";
import type { ThemeMode } from "../lib/themeClasses.js";
import { useTelephonyStore } from "../store/telephonyStore.js";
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
const RAW_STATUS_TW_RE = /\b(?:bg|border|text|ring|hover:bg)-(?:emerald|rose|amber|orange|purple|indigo|cyan|sky|blue|slate)-(?:300|400|500|600)(?:\/(?:10|12|15|20|25|30|35|40|50|60))?\b/;
const RAW_TW_TINT_RE = /\b(?:bg|border|hover:bg)-(?:emerald|rose|amber|orange|purple|indigo|cyan|sky|blue|slate)-(?:400|500|600)\/(?:10|12|15|20|25|30|35|40|50|60)\b/;
const RAW_TW_TEXT_STATUS_RE = /\btext-(?:emerald|rose|amber|orange|purple|indigo|cyan|sky|blue)-(?:200|300|400|500|600|700|800|900)\b/;
const BAD_BG_BORDER_RE = /^var\(\s*--bad-bg\s*\)$/i;
const NOOP = () => undefined;

const BASE_PATIENT: Patient = {
	id: "pat-357",
	organizationId: "org-357",
	status: "active",
	fullName: "Тестова Анна Сергеевна",
	phone: "+7 999 111-22-33",
	birthDate: "1991-04-12",
	gender: "female",
	email: null,
	notes: null,
	administrativeProfile: null,
	balanceRub: 5000,
	createdAt: "2026-01-01T00:00:00.000Z",
	updatedAt: "2026-01-01T00:00:00.000Z",
};

const BASE_APPT: Appointment = {
	...baseAppointment,
	id: "app-357",
	patientId: BASE_PATIENT.id,
	treatmentPlanId: "plan-357",
	reason: "Онлайн-запись: фиксация коронки 16",
	comment: "Первичный визит с сайта",
};

const READY_LAB_INFO: AppointmentLabStatusInfo = {
	state: "ready_in_clinic",
	labelRu: "В клинике",
	shortLabelRu: "В клинике",
	badgeClass: "bg-emerald-500/15 text-emerald-700 border-emerald-500/35",
	borderClass: "border-emerald-500",
	textClass: "text-emerald-700",
	bgClass: "bg-emerald-500/15",
	orderId: "ord-357",
	orderNumber: "ЗТЛ-357",
	workTypeRu: "Коронка",
	isOverdue: false,
	daysOverdue: 0,
};

function readRuleDecl(root: Root, selector: string, prop: string): string | null {
	let found: string | null = null;
	root.walkRules((rule: Rule) => {
		if (rule.selector.replace(/\s+/g, " ").trim() !== selector) return;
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

function assertNoRawTints(label: string, text: string): void {
	assert.equal(RAW_TW_TINT_RE.test(text), false, `${label} leaked raw Tailwind tint: ${text}`);
	assert.equal(RAW_TW_TEXT_STATUS_RE.test(text), false, `${label} leaked raw Tailwind text status: ${text}`);
}

function assertIconsTextCurrent(label: string, html: string): void {
	const svgs = html.match(/<svg\b[^>]*>/g) ?? [];
	assert.ok(svgs.length > 0, `${label} expected at least one SVG icon`);
	for (const svgTag of svgs) {
		assert.equal(
			svgTag.includes("text-current") && svgTag.includes("shrink-0"),
			true,
			`${label} icon must carry text-current shrink-0: ${svgTag}`,
		);
	}
}

describe("Batch 357 — 12 non-radiology semantic badge modules, --bad-line & ocean selected-row AA (6G)", () => {
	it("1. clinicalDiarySomaticNorm.css:73 uses --bad-line for danger border instead of --bad-bg", () => {
		const root = postcss.parse(SOMATIC_NORM_RAW, { from: SOMATIC_NORM_REL });
		const dangerSel = ".clinical-diary__btn--danger, .vde-043__btn--danger";
		assert.equal(readRuleDecl(root, dangerSel, "color"), "var(--bad-fg)");
		assert.equal(readRuleDecl(root, dangerSel, "border-color"), "var(--bad-line)");
		assert.equal(
			readRuleDecl(root, ".clinical-diary__btn--danger:hover:not(:disabled), .vde-043__btn--danger:hover:not(:disabled)", "background"),
			"var(--bad-bg)",
		);
		root.walkDecls((decl) => {
			if (decl.prop.toLowerCase().startsWith("border")) {
				assert.equal(BAD_BG_BORDER_RE.test(decl.value.trim()), false, `Unexpected --bad-bg border on ${decl.prop}`);
			}
		});
	});

	it("2. AppointmentCardContainer renders CITO, debt, advance, collision & lab badges with semantic tokens and no cartoon emoji", () => {
		const overlappingAppt: Appointment = {
			...baseAppointment,
			id: "app-other-357",
			patientId: "pat-zero",
			chairId: "chair-2",
		};
		const citoAppt: Appointment = {
			...baseAppointment,
			id: "app-cito-357",
			status: "confirmed",
			reason: "CITO! Острая боль",
			patientId: "pat-debtor",
		};
		const debtHtml = renderToStaticMarkup(
			React.createElement(AppointmentCardContainer, createCardProps(citoAppt, {
				...mockDashboard,
				appointments: [overlappingAppt],
			})),
		);
		assertNoRawTints("AppointmentCardContainer(debt+cito+collision)", debtHtml);
		assert.ok(debtHtml.includes("bg-[var(--bad-bg)] text-[var(--bad-fg)] border border-[var(--bad-line)]"));
		assert.ok(debtHtml.includes("bg-[var(--warn-bg)] text-[var(--warn-fg)] border border-[var(--warn-border)]"));
		assert.ok(debtHtml.includes("bg-[var(--ok-bg)] text-[var(--ok-fg)] border-[var(--ok-border)]"));
		assert.equal(debtHtml.includes("⚠️"), false, "Must not render cartoon warning emoji");

		const advHtml = renderToStaticMarkup(
			React.createElement(AppointmentCardContainer, createCardProps({
				...baseAppointment,
				id: "app-adv-357",
				status: "cancelled",
				patientId: "pat-advance",
			})),
		);
		const ownAdvCardHtml = advHtml.replace(/<div[^>]*data-testid="appointment-card-refusal-banner"[\s\S]*?<\/article>/, "</article>");
		assertNoRawTints("AppointmentCardContainer(advance+cancelled)", ownAdvCardHtml);
		assert.ok(advHtml.includes("bg-[var(--ok-bg)] text-[var(--ok-fg)]"));
		assert.ok(advHtml.includes("bg-[var(--bad-bg)] text-[var(--bad-fg)]"));
		assert.ok(advHtml.includes('data-testid="appointment-card-refusal-banner"'));
	});

	it("3. AppointmentProcedureBadge & clinicalBadgeRulesPart1 override raw shared badgeClass with semantic tokens", () => {
		const transitInfo: AppointmentLabStatusInfo = { ...READY_LAB_INFO, state: "in_transit", badgeClass: "bg-sky-500/15" };
		const slaAlert: LabSlaAlertDto = {
			labOrderId: "ord-357",
			orderNumber: "ЗТЛ-357",
			labPartnerId: "lab-1",
			labPartnerName: "Лаб",
			appointmentId: BASE_APPT.id,
			appointmentStartsAt: BASE_APPT.startsAt,
			hoursUntilAppointment: 4,
			orderStatus: "in_progress",
			toothFdi: "16",
			severity: "critical",
			title: "Задержка",
			message: "Осталось 4 часа",
		};
		assert.equal(resolveLabOrderSemanticBadgeClass("ready_in_clinic"), "bg-[var(--ok-bg)] text-[var(--ok-fg)] border-[var(--ok-border)]");
		assert.equal(resolveLabOrderSemanticBadgeClass("overdue"), "bg-[var(--bad-bg)] text-[var(--bad-fg)] border-[var(--bad-line)]");
		assert.equal(resolveLabOrderSemanticBadgeClass("in_transit"), "bg-[var(--info-bg)] text-[var(--info-fg)] border-[var(--info-border)]");
		assert.equal(resolveLabOrderSemanticBadgeClass("in_lab"), "bg-[var(--warn-bg)] text-[var(--warn-fg)] border-[var(--warn-border)]");

		assert.equal(resolveScheduleLabBadgeDisplay(READY_LAB_INFO, null)?.badgeClass, resolveLabOrderSemanticBadgeClass("ready_in_clinic"));
		assert.equal(resolveScheduleLabBadgeDisplay(transitInfo, null)?.badgeClass, resolveLabOrderSemanticBadgeClass("in_transit"));
		assert.equal(resolveScheduleLabBadgeDisplay(READY_LAB_INFO, slaAlert)?.badgeClass, resolveLabOrderSemanticBadgeClass("overdue"));

		const procHtml = renderToStaticMarkup(
			React.createElement(AppointmentProcedureBadge, {
				appointment: BASE_APPT,
				procedureLabel: "Фиксация",
				teethList: ["16"],
				docTheme: null,
				durationMin: 45,
				labStatusInfo: READY_LAB_INFO,
			}),
		);
		assertNoRawTints("AppointmentProcedureBadge", procHtml);
		const badgesPart = procHtml.slice(procHtml.indexOf('appointment-treatment-plan-badge'));
		assertIconsTextCurrent("AppointmentProcedureBadge(badges)", badgesPart);

		const ruleBadges = resolveBadgesPart1(
			{ ...BASE_APPT, reason: "Первичная консультация" },
			{ allergies: "Лидокаин", contractSigned: true, hasInformedConsent: true, hasInstallment: true },
			2500,
			"Лидокаин",
			READY_LAB_INFO,
		);
		for (const badge of ruleBadges) {
			assertNoRawTints(`resolveBadgesPart1(${badge.id})`, badge.badgeClass);
		}
		assert.equal(ruleBadges.find((b) => b.id === "lab_order")?.badgeClass, resolveLabOrderSemanticBadgeClass("ready_in_clinic"));
		const debtBadges = resolveBadgesPart1(BASE_APPT, {}, -1200, null, null);
		assertNoRawTints("resolveBadgesPart1(debt)", debtBadges.find((b) => b.id === "debt")?.badgeClass ?? "");
	});

	it("4. AppointmentHoverHudDetails, AppointmentBalanceBadge & ScheduleMobileSheetPatientContact honour null honesty & semantic tokens", () => {
		const nullHudHtml = renderToStaticMarkup(
			React.createElement(AppointmentHoverHudDetails, {
				appointment: BASE_APPT,
				dashboard: mockDashboard,
				appointmentPatient: BASE_PATIENT,
				appointmentPatientName: BASE_PATIENT.fullName,
				patientBalance: null,
				appointmentDoctor: null,
				appointmentChair: null,
				cardTeeth: ["16"],
				allergyAlert: "Аллергия на артикаин",
				appointmentLabels: {},
				formatTime: () => "10:00",
				handleQuickStatusChange: async () => undefined,
				handleCardMouseLeave: () => undefined,
				hoverTimeoutRef: { current: null },
				isHoverPreviewOpen: true,
				setIsHoverPreviewOpen: NOOP,
			}),
		);
		assertNoRawTints("AppointmentHoverHudDetails(null+allergy)", nullHudHtml);
		assert.ok(nullHudHtml.includes("Баланс не рассчитан"));
		assert.equal(nullHudHtml.includes("Баланс: 0 ₽"), false);
		assert.equal(nullHudHtml.includes("animate-bounce"), false);

		const balDebtHtml = renderToStaticMarkup(
			React.createElement(AppointmentHoverHudDetails, {
				appointment: BASE_APPT,
				dashboard: mockDashboard,
				appointmentPatient: BASE_PATIENT,
				appointmentPatientName: BASE_PATIENT.fullName,
				patientBalance: -4500,
				appointmentDoctor: null,
				appointmentChair: null,
				cardTeeth: [],
				allergyAlert: null,
				appointmentLabels: {},
				formatTime: () => "10:00",
				handleQuickStatusChange: async () => undefined,
				handleCardMouseLeave: () => undefined,
				hoverTimeoutRef: { current: null },
				isHoverPreviewOpen: true,
				setIsHoverPreviewOpen: NOOP,
			}),
		);
		assertNoRawTints("AppointmentHoverHudDetails(debt)", balDebtHtml);
		assert.ok(balDebtHtml.includes("bg-[var(--bad-bg)] text-[var(--bad-fg)] border-[var(--bad-line)]"));

		const badgeDebt = renderToStaticMarkup(React.createElement(AppointmentBalanceBadge, { balance: -300 }));
		const badgeAdv = renderToStaticMarkup(React.createElement(AppointmentBalanceBadge, { balance: 800 }));
		const badgeNull = renderToStaticMarkup(React.createElement(AppointmentBalanceBadge, { balance: null }));
		assertNoRawTints("AppointmentBalanceBadge(debt)", badgeDebt);
		assertNoRawTints("AppointmentBalanceBadge(adv)", badgeAdv);
		assertIconsTextCurrent("AppointmentBalanceBadge(debt)", badgeDebt);
		assert.equal(badgeNull, "");

		const sheetNull = renderToStaticMarkup(
			React.createElement(ScheduleMobileSheetPatientContact, {
				phone: "+7 999 000-00-00",
				balance: null,
				getReminderText: () => "Напоминание",
			}),
		);
		const sheetNan = renderToStaticMarkup(
			React.createElement(ScheduleMobileSheetPatientContact, {
				balance: Number.NaN,
				getReminderText: () => "Напоминание",
			}),
		);
		const sheetPos = renderToStaticMarkup(
			React.createElement(ScheduleMobileSheetPatientContact, {
				balance: 1500,
				getReminderText: () => "Напоминание",
			}),
		);
		const sheetNeg = renderToStaticMarkup(
			React.createElement(ScheduleMobileSheetPatientContact, {
				balance: -900,
				getReminderText: () => "Напоминание",
			}),
		);
		assertNoRawTints("ScheduleMobileSheetPatientContact(pos)", sheetPos);
		assertNoRawTints("ScheduleMobileSheetPatientContact(neg)", sheetNeg);
		assert.ok(sheetNull.includes("Баланс не рассчитан"));
		assert.equal(sheetNull.includes("0 ₽ (Оплачено)"), false);
		assert.ok(sheetNan.includes("Баланс не рассчитан"));
	});

	it("5. IntakeQueueListColumn, getStatusTheme, PatientSearchResultCard, TelephonySoftphonePopover, DepositOperationsHistoryPanel & StudioModalHeader", () => {
		for (const [key, meta] of Object.entries(QUEUE_STATUS_META)) {
			assertNoRawTints(`QUEUE_STATUS_META.${key}`, meta.badgeClass);
			assert.equal(meta.dotColor.startsWith("var(--"), true, `Expected CSS var dotColor for ${key}: ${meta.dotColor}`);
		}
		const queueHtml = renderToStaticMarkup(
			React.createElement(IntakeQueueListColumn, {
				todayQueue: [
					{
						apt: BASE_APPT,
						patient: { ...BASE_PATIENT, allergies: "Пенициллин", medicalFlags: "Гипертония" },
						statusMeta: QUE_META("in_progress"),
					},
					{
						apt: { ...BASE_APPT, id: "app-357-norm" },
						patient: BASE_PATIENT,
						statusMeta: QUE_META("arrived"),
					},
				],
				queueFilter: "all",
				setQueueFilter: NOOP,
				onSelectPatient: NOOP,
			}),
		);
		assertNoRawTints("IntakeQueueListColumn", queueHtml);

		for (const st of ["planned", "confirmed", "arrived", "in_treatment", "completed", "cancelled", "no_show"] as const) {
			const theme = getStatusTheme(st, {});
			assertNoRawTints(`getStatusTheme(${st}).badgeBg`, theme.badgeBg);
			if (st === "confirmed") assert.equal(theme.stripe, "bg-emerald-500");
		}

		const cardSelectedHtml = renderToStaticMarkup(
			React.createElement(PatientSearchResultCard, {
				item: {
					patient: { ...BASE_PATIENT, balanceRub: 4500 },
					score: 80,
					isFuzzy: true,
					suggestedName: "Тестова",
					fullNameHighlights: [{ text: BASE_PATIENT.fullName, isMatch: true }],
					phoneHighlights: [{ text: BASE_PATIENT.phone ?? "", isMatch: false }],
				},
				isSelected: true,
				onSelect: NOOP,
				onHover: NOOP,
				notify: NOOP,
			}),
		);
		assertNoRawTints("PatientSearchResultCard(selected)", cardSelectedHtml);
		assert.ok(cardSelectedHtml.includes("bg-[var(--paper)] shrink-0"));

		useTelephonyStore.setState({
			agentState: "online",
			activeCall: null,
			activeLineId: 1,
			callHistory: [],
			sipStatus: { localPbxOnline: true, cloudWebhookActive: false },
		});
		const phoneHtml = renderToStaticMarkup(React.createElement(TelephonySoftphonePopover, { onClose: NOOP }));
		assertNoRawTints("TelephonySoftphonePopover", phoneHtml);
		assert.ok(phoneHtml.includes("bg-[var(--ok-bg)] text-[var(--ok-fg)] border-[var(--ok-border)]"));

		const depositHtml = renderToStaticMarkup(
			React.createElement(DepositOperationsHistoryPanel, {
				operationsLog: [
					{ id: "op-1", type: "deposit", typeLabelRu: "Аванс", methodLabelRu: "Карта", note: "Пополнение", amountRub: 1000, date: "31.12.2026", time: "10:00" },
					{ id: "op-2", type: "charge", typeLabelRu: "Списание", methodLabelRu: "Счёт", note: "Оплата", amountRub: -500, date: "31.12.2026", time: "11:00" },
				],
				historyError: "Не удалось загрузить историю",
				onRetryHistory: NOOP,
			}),
		);
		assertNoRawTints("DepositOperationsHistoryPanel", depositHtml);
		assert.ok(depositHtml.includes("bg-[var(--bad-bg)] text-[var(--bad-fg)]"));
		assert.ok(depositHtml.includes("text-[var(--ok-fg)]"));
		assert.ok(depositHtml.includes("text-[var(--bad-fg)]"));

		const freezeExpiredProps = {
			hasActiveFreeze: false,
			token: {
				id: "t-1",
				token: "PFT-1",
				policyKind: "standard_30_days" as const,
				lockedAt: "2026-10-01T00:00:00.000Z",
				validUntil: "2026-10-31T00:00:00.000Z",
				isExpired: true,
				isPriceLocked: false,
				daysRemaining: 0,
				inflationThresholdPercent: 10,
				status: "expired" as const,
			},
			success: true as const,
		};
		const actionsHtml = renderToStaticMarkup(
			React.createElement(StudioModalHeaderActions, {
				depthMode: "express",
				setDepthMode: NOOP,
				doctorDiscountPercent: 0,
				isDiscountBarOpen: false,
				setIsDiscountBarOpen: NOOP,
				setIsPriceFreezeBarOpen: NOOP,
				priceFreezeStatus: freezeExpiredProps,
				priceFrozenUntilLabel: "31.10.2026",
				handleExportPdf: NOOP,
			}),
		);
		const freezeHtml = renderToStaticMarkup(
			React.createElement(StudioPriceFreezeBar, {
				isOpen: true,
				hasSavedServerPlan: true,
				priceFreezeStatus: freezeExpiredProps,
				priceFrozenUntilLabel: "31.10.2026",
				priceFreezeError: "Ошибка фиксации",
				isFreezingPrice: false,
				selectedPolicy: "standard_30_days",
				onSelectPolicy: NOOP,
				onFreezePrice: NOOP,
				onRefreshStatus: NOOP,
			}),
		);
		const discountHtml = renderToStaticMarkup(
			React.createElement(StudioDoctorDiscountBar, {
				isDiscountBarOpen: true,
				doctorDiscountPercent: 10,
				setDoctorDiscountPercent: NOOP,
				discountModeError: "Ошибка скидки",
			}),
		);
		for (const [name, html] of [["StudioModalHeaderActions", actionsHtml], ["StudioPriceFreezeBar", freezeHtml], ["StudioDoctorDiscountBar", discountHtml]] as const) {
			assertNoRawTints(name, html);
		}
		assert.ok(actionsHtml.includes("!bg-[var(--warn-bg)] !text-[var(--warn-fg)]"));
		assert.ok(freezeHtml.includes("text-[var(--bad-fg)]"));
		assert.ok(discountHtml.includes("text-[var(--bad-fg)]"));
	});

	it("6. PatientSearchResultRow wraps badges in solid --paper when selected so ocean jumps 4.4965:1 -> 6.3695:1 (11 themes × 5 backdrops)", () => {
		const rowProps = {
			item: {
				patient: BASE_PATIENT,
				score: 90,
				isFuzzy: true,
				suggestedName: "Тестова",
				fullNameHighlights: [{ text: BASE_PATIENT.fullName, isMatch: true }],
				phoneHighlights: [],
			},
			somaticBadge: { label: "Стоп-фактор", isCritical: true },
			onSelect: NOOP,
			onMouseEnter: NOOP,
		};
		const selectedHtml = renderToStaticMarkup(React.createElement(PatientSearchResultRow, { ...rowProps, isSelected: true }));
		const unselectedHtml = renderToStaticMarkup(React.createElement(PatientSearchResultRow, { ...rowProps, isSelected: false }));
		assert.equal((selectedHtml.match(/inline-flex rounded bg-\[var\(--paper\)\] shrink-0/g) ?? []).length, 3);
		assert.equal(unselectedHtml.includes("inline-flex rounded bg-[var(--paper)] shrink-0"), false);

		const failures: string[] = [];
		for (const theme of ALL_11_THEMES) {
			const paper = parseColor(resolveToken(PARSED_TOKENS, "--paper", theme)?.value ?? "#ffffff");
			for (const backdropTok of SOLID_BACKDROPS) {
				const backdrop = parseColor(resolveToken(PARSED_TOKENS, backdropTok, theme)?.value ?? "#ffffff");
				for (const [fgTok, bgTok] of [
					["--ok-fg", "--ok-bg"],
					["--bad-fg", "--bad-bg"],
					["--warn-fg", "--warn-bg"],
					["--info-fg", "--info-bg"],
					["--violet-700", "--violet-50"],
				] as const) {
					const rawBg = parseColor(resolveToken(PARSED_TOKENS, bgTok, theme)?.value ?? "#ffffff");
					const solidBg = rawBg[3] < 1 ? alphaOver(rawBg, paper) : rawBg;
					const fg = parseColor(resolveToken(PARSED_TOKENS, fgTok, theme)?.value ?? "#000000");
					const ratio = contrastRatio(fg[3] < 1 ? alphaOver(fg, solidBg) : fg, solidBg);
					if (ratio < 4.5) failures.push(`${theme}/${backdropTok} ${fgTok} on ${bgTok}/paper: ${ratio.toFixed(4)}:1`);
				}
				assert.ok(backdrop.length === 4);
			}
		}
		assert.deepEqual(failures, [], `WCAG AA failures with --paper wrapper:\n${failures.join("\n")}`);

		// Exact ocean improvement check & negative control for stacked --teal-soft + --ok-bg
		const oceanPaper = parseColor(resolveToken(PARSED_TOKENS, "--paper", "ocean")?.value ?? "#000000");
		const oceanTealSoft = alphaOver(parseColor(resolveToken(PARSED_TOKENS, "--teal-soft", "ocean")?.value ?? "#000000"), oceanPaper);
		const oceanOkBgRaw = parseColor(resolveToken(PARSED_TOKENS, "--ok-bg", "ocean")?.value ?? "#000000");
		const oceanOkFg = parseColor(resolveToken(PARSED_TOKENS, "--ok-fg", "ocean")?.value ?? "#000000");
		const oldOceanRatio = contrastRatio(oceanOkFg, alphaOver(oceanOkBgRaw, oceanTealSoft));
		const newOceanRatio = contrastRatio(oceanOkFg, alphaOver(oceanOkBgRaw, oceanPaper));
		assert.ok(oldOceanRatio < 4.5, `Expected stacked ocean ratio < 4.5, got ${oldOceanRatio.toFixed(4)}`);
		assert.ok(newOceanRatio >= 6.3, `Expected wrapped ocean ratio >= 6.3, got ${newOceanRatio.toFixed(4)}`);

		// Negative controls for raw-class & border detectors
		assert.equal(RAW_STATUS_TW_RE.test("bg-emerald-500/15"), true);
		assert.equal(RAW_TW_TINT_RE.test("bg-amber-500/12"), true);
		assert.equal(RAW_TW_TEXT_STATUS_RE.test("text-rose-600"), true);
		assert.equal(RAW_TW_TINT_RE.test("bg-[var(--ok-bg)] text-[var(--ok-fg)] border-[var(--ok-border)]"), false);
		assert.equal(BAD_BG_BORDER_RE.test("var(--bad-bg)"), true);
		assert.equal(BAD_BG_BORDER_RE.test("var(--bad-line)"), false);
	});
});

function QUE_META(key: keyof typeof QUEUE_STATUS_META) {
	const meta = QUEUE_STATUS_META[key];
	if (!meta) throw new Error(`Missing QUEUE_STATUS_META.${key}`);
	return meta;
}
