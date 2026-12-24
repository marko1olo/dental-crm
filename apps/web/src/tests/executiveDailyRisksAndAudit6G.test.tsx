import assert from "node:assert/strict";
import { describe, test } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { AnalyticsInsightsPanel } from "../components/analytics/AnalyticsInsightsPanel";
import { ExecutiveDailyRisksStrip } from "../components/analytics/ExecutiveDailyRisksStrip";
import {
	ExecutiveDashboard,
	resolveExecutiveDashboardVisibility,
} from "../components/analytics/ExecutiveDashboard";
import { ExecutiveFinancialSummary } from "../components/analytics/ExecutiveFinancialSummary";
import {
	buildDailyRisksSummary,
	buildFraudAlertCopilotPrompt,
	canAccessFraudAudit,
	resolveFraudAlertNavigationAction,
} from "../components/analytics/fraudAuditAccess";
import { AnalyticsFraudAuditSubtab } from "../components/analytics/insights/AnalyticsFraudAuditSubtab";
import { buildAppViewHashUrl } from "../router/hashRouteBus";
import {
	fraudAuditAlertSchema,
	type FraudAuditAlert,
} from "../services/analyticsApiSchemas";

const SAMPLE_ALERTS: readonly FraudAuditAlert[] = [
	fraudAuditAlertSchema.parse({
		id: "11111111-1111-4111-8111-111111111111",
		ruleCode: "completed_visit_zero_billing",
		severity: "high",
		entityType: "visit",
		entityId: "22222222-2222-4222-8222-222222222222",
		estimatedExposureKopecks: 1_200_000,
		status: "open",
		detectedAt: "2026-12-20T18:30:00.000Z",
		occurredAt: "2026-12-20T15:15:00.000Z",
		patientId: "33333333-3333-4333-8333-333333333333",
		patientName: "Смирнова Елена Петровна",
		doctorName: "Орлов Алексей Викторович",
		entityTitle: "Приём: Пульпит 36 зуба",
		visitId: "22222222-2222-4222-8222-222222222222",
	}),
	fraudAuditAlertSchema.parse({
		id: "11111111-1111-4111-8111-111111111112",
		ruleCode: "completed_visit_zero_billing",
		severity: "high",
		entityType: "visit",
		entityId: "22222222-2222-4222-8222-222222222223",
		estimatedExposureKopecks: 650_000,
		status: "open",
		detectedAt: "2026-12-20T19:00:00.000Z",
		occurredAt: "2026-12-20T16:40:00.000Z",
		patientId: "33333333-3333-4333-8333-333333333334",
		patientName: "Петров Иван Иванович",
		doctorName: "Орлов Алексей Викторович",
		entityTitle: "Завершённый приём",
		visitId: "22222222-2222-4222-8222-222222222223",
	}),
	fraudAuditAlertSchema.parse({
		id: "11111111-1111-4111-8111-111111111113",
		ruleCode: "shift_cash_discrepancy",
		severity: "critical",
		entityType: "cash_box_shift",
		entityId: "44444444-4444-4444-8444-444444444444",
		estimatedExposureKopecks: 250_000,
		status: "open",
		detectedAt: "2026-12-20T20:10:00.000Z",
		occurredAt: "2026-12-20T20:05:00.000Z",
		patientId: null,
		patientName: null,
		doctorName: "Козлова Нина Сергеевна",
		entityTitle: "Кассовая смена №17",
		shiftId: "44444444-4444-4444-8444-444444444444",
	}),
	fraudAuditAlertSchema.parse({
		id: "11111111-1111-4111-8111-111111111114",
		ruleCode: "price_override_abuse",
		severity: "medium",
		entityType: "invoice_item",
		entityId: "55555555-5555-4555-8555-555555555555",
		estimatedExposureKopecks: 900_000,
		status: "open",
		detectedAt: "2026-12-20T14:00:00.000Z",
		occurredAt: "2026-12-20T13:20:00.000Z",
		patientId: "33333333-3333-4333-8333-333333333335",
		patientName: "Кузнецов Дмитрий Сергеевич",
		doctorName: "Волкова Анна Игоревна",
		entityTitle: "Лечение пульпита (скидка 61%)",
		invoiceId: "66666666-6666-4666-8666-666666666666",
	}),
];

describe("Role 5 (P0-5): Executive Daily Risks Strip, RBAC Isolation & Fraud Audit Context (6Г)", () => {
	test("1. RBAC matrix & solo_doctor isolation: 0px fraud audit for solo_doctor and non-control roles", () => {
		for (const allowedRole of ["owner", "director", "head_doctor", "manager", "accountant"]) {
			assert.equal(canAccessFraudAudit(allowedRole, false), true, `${allowedRole} must access fraud audit`);
			assert.equal(canAccessFraudAudit(allowedRole, true), false, `solo_doctor must NEVER see staff fraud audit (${allowedRole})`);
		}
		for (const deniedRole of ["admin", "senior_admin", "administrator", "registrar", "doctor", "curator", "assistant", "marketer", "", null, undefined]) {
			assert.equal(canAccessFraudAudit(deniedRole, false), false, `${String(deniedRole)} must NOT access fraud audit`);
		}

		// ExecutiveDashboard visibility
		const headDocVis = resolveExecutiveDashboardVisibility({
			clinicMode: "network_clinic",
			selectedWorkspaceRole: "head_doctor",
			hasPayrollModule: true,
			hasMultipleChairs: true,
		});
		assert.equal(headDocVis.showFraudAuditTab, true);

		const soloVis = resolveExecutiveDashboardVisibility({
			clinicMode: "solo_doctor",
			selectedWorkspaceRole: "owner",
			hasPayrollModule: false,
			hasMultipleChairs: false,
		});
		assert.equal(soloVis.showFraudAuditTab, false);

		const oneChairDocVis = resolveExecutiveDashboardVisibility({
			clinicMode: "one_chair",
			selectedWorkspaceRole: "doctor",
			hasPayrollModule: false,
			hasMultipleChairs: false,
		});
		assert.equal(oneChairDocVis.showFinancialTab, true);
		assert.equal(oneChairDocVis.showFraudAuditTab, false);

		// AnalyticsInsightsPanel physically hides "Контроль" for solo_doctor and unauthorized roles
		const soloInsightsHtml = renderToStaticMarkup(
			React.createElement(AnalyticsInsightsPanel, {
				period: "month",
				showFinancialTab: true,
				isSoloDoctor: true,
				workspaceRole: "owner",
			}),
		);
		assert.equal(soloInsightsHtml.includes('data-testid="insights-subtab-fraud"'), false);

		const registrarInsightsHtml = renderToStaticMarkup(
			React.createElement(AnalyticsInsightsPanel, {
				period: "month",
				showFinancialTab: true,
				isSoloDoctor: false,
				workspaceRole: "registrar",
			}),
		);
		assert.equal(registrarInsightsHtml.includes('data-testid="insights-subtab-fraud"'), false);

		const accountantInsightsHtml = renderToStaticMarkup(
			React.createElement(AnalyticsInsightsPanel, {
				period: "month",
				showFinancialTab: true,
				isSoloDoctor: false,
				workspaceRole: "accountant",
			}),
		);
		assert.ok(accountantInsightsHtml.includes('data-testid="insights-subtab-fraud"'));

		// Marketer (non-PnL role with analytics.read) must NEVER land on PnL/chairs/rebooking/fraud tabs -> 0 background 403s
		const marketerVis = resolveExecutiveDashboardVisibility({
			clinicMode: "network_clinic",
			selectedWorkspaceRole: "marketer",
			hasPayrollModule: true,
			hasMultipleChairs: true,
		});
		assert.equal(marketerVis.showFinancialTab, false);
		assert.equal(marketerVis.showChairsTab, false);
		assert.equal(marketerVis.showRebookingTab, false);
		assert.equal(marketerVis.showFraudAuditTab, false);
		assert.equal(marketerVis.showPnlButton, false);

		const marketerDashHtml = renderToStaticMarkup(
			React.createElement(ExecutiveDashboard, {
				period: "month",
				workspaceRole: "marketer",
			}),
		);
		assert.ok(marketerDashHtml.includes('data-testid="analytics-insights-panel"'));
		assert.equal(marketerDashHtml.includes('data-testid="executive-tab-financial"'), false);
		assert.equal(marketerDashHtml.includes('data-testid="executive-tab-chairs"'), false);
		assert.equal(marketerDashHtml.includes('data-testid="executive-tab-rebooking"'), false);
		assert.equal(marketerDashHtml.includes('data-testid="insights-subtab-fraud"'), false);
	});

	test("2. ExecutiveDailyRisksStrip renders 0px when 0 alerts or solo_doctor/unauthorized, and 1-row strip when > 0 alerts", () => {
		const emptyHtml = renderToStaticMarkup(
			React.createElement(ExecutiveDailyRisksStrip, {
				workspaceRole: "owner",
				isSoloDoctor: false,
				onOpenFraudAudit: () => {},
				initialAlerts: [],
			}),
		);
		assert.equal(emptyHtml, "", "0 alerts must render 0px (null)");

		const soloHtml = renderToStaticMarkup(
			React.createElement(ExecutiveDailyRisksStrip, {
				workspaceRole: "owner",
				isSoloDoctor: true,
				onOpenFraudAudit: () => {},
				initialAlerts: SAMPLE_ALERTS,
			}),
		);
		assert.equal(soloHtml, "", "solo_doctor must render 0px even with alerts");

		const doctorHtml = renderToStaticMarkup(
			React.createElement(ExecutiveDailyRisksStrip, {
				workspaceRole: "doctor",
				isSoloDoctor: false,
				onOpenFraudAudit: () => {},
				initialAlerts: SAMPLE_ALERTS,
			}),
		);
		assert.equal(doctorHtml, "", "non-solo doctor must render 0px");

		const stripHtml = renderToStaticMarkup(
			React.createElement(ExecutiveDailyRisksStrip, {
				workspaceRole: "head_doctor",
				isSoloDoctor: false,
				onOpenFraudAudit: () => {},
				initialAlerts: SAMPLE_ALERTS,
			}),
		);
		assert.ok(stripHtml.includes('data-testid="executive-daily-risks-strip"'));
		assert.ok(stripHtml.includes("Контроль дня:"));
		assert.ok(stripHtml.includes("2 визита без счёта"));
		assert.ok(stripHtml.includes("1 расхождение в смене"));
		assert.ok(stripHtml.includes("Открыть разбор"));
		assert.ok(stripHtml.includes("dente-money"));
		assert.equal(/\sdisabled(?==|[\s>])/.test(stripHtml), false, "No disabled buttons");

		// Summary math check
		const summary = buildDailyRisksSummary(SAMPLE_ALERTS, 2);
		assert.equal(summary.totalCount, 4);
		assert.equal(summary.totalExposureKopecks, 3_000_000);
		assert.equal(summary.hasCritical, true);
		assert.equal(summary.items.length, 2);
		assert.equal(summary.extraCount, 1);

		// Embedded in ExecutiveFinancialSummary
		const finHtml = renderToStaticMarkup(
			React.createElement(ExecutiveFinancialSummary, {
				period: "month",
				workspaceRole: "accountant",
				isSoloDoctor: false,
				initialDailyRiskAlerts: SAMPLE_ALERTS,
			}),
		);
		assert.ok(finHtml.includes('data-testid="executive-daily-risks-strip"'));
	});

	test("3. AnalyticsFraudAuditSubtab displays patientName, doctorName, clinicTimezone timestamp, entityTitle & canonical navigation buttons", () => {
		const moscowHtml = renderToStaticMarkup(
			React.createElement(AnalyticsFraudAuditSubtab, {
				clinicTimezone: "Europe/Moscow",
				initialAlerts: SAMPLE_ALERTS,
			}),
		);
		const vladivostokHtml = renderToStaticMarkup(
			React.createElement(AnalyticsFraudAuditSubtab, {
				clinicTimezone: "Asia/Vladivostok",
				initialAlerts: SAMPLE_ALERTS,
			}),
		);

		assert.ok(moscowHtml.includes("Смирнова Елена Петровна"));
		assert.ok(moscowHtml.includes("Орлов Алексей Викторович"));
		assert.ok(moscowHtml.includes("Приём: Пульпит 36 зуба"));
		assert.ok(moscowHtml.includes("Кассовая смена №17"));
		assert.ok(moscowHtml.includes("Лечение пульпита (скидка 61%)"));
		assert.ok(moscowHtml.includes("Открыть карту"));
		assert.ok(moscowHtml.includes("Открыть счёт"));
		assert.ok(moscowHtml.includes("Открыть смену"));
		assert.ok(moscowHtml.includes("Разобрать с ассистентом"));
		assert.equal(/\sdisabled(?==|[\s>])/.test(moscowHtml), false);

		const [firstAlertForPrompt] = SAMPLE_ALERTS;
		assert.ok(firstAlertForPrompt);
		const copilotPrompt = buildFraudAlertCopilotPrompt({
			alert: firstAlertForPrompt,
			ruleTitle: "Завершённый визит без выставленного счёта",
			formattedExposure: "12 000,00 ₽",
			formattedOccurredAt: "20.12.2026 18:15",
		});
		assert.ok(copilotPrompt.includes("Смирнова Елена Петровна"));
		assert.ok(copilotPrompt.includes("Орлов Алексей Викторович"));
		assert.ok(copilotPrompt.includes("12 000,00 ₽"));
		assert.equal(
			/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i.test(copilotPrompt),
			false,
			"Copilot prompt must not leak raw UUIDs",
		);

		// Verify real clinicTimezone rendering: 2026-12-20T15:15:00Z -> 18:15 in Moscow (UTC+3), 01:15 on 21.12 in Vladivostok (UTC+10)
		assert.ok(moscowHtml.includes("20.12.2026 18:15"), `Expected Moscow time 20.12.2026 18:15`);
		assert.ok(vladivostokHtml.includes("21.12.2026 01:15"), `Expected Vladivostok time 21.12.2026 01:15`);

		// Navigation targets produce canonical hash URLs
		const [firstAlert, , thirdAlert, fourthAlert] = SAMPLE_ALERTS;
		assert.ok(firstAlert && thirdAlert && fourthAlert);

		const visitNav = resolveFraudAlertNavigationAction(firstAlert);
		assert.ok(visitNav);
		assert.equal(visitNav.label, "Открыть карту");
		assert.equal(
			buildAppViewHashUrl(visitNav.target),
			"#patients?patientId=33333333-3333-4333-8333-333333333333&visitId=22222222-2222-4222-8222-222222222222",
		);

		const shiftNav = resolveFraudAlertNavigationAction(thirdAlert);
		assert.ok(shiftNav);
		assert.equal(shiftNav.label, "Открыть смену");
		assert.equal(
			buildAppViewHashUrl(shiftNav.target),
			"#finance?shiftId=44444444-4444-4444-8444-444444444444",
		);

		const invoiceNav = resolveFraudAlertNavigationAction(fourthAlert);
		assert.ok(invoiceNav);
		assert.equal(invoiceNav.label, "Открыть счёт");
		assert.equal(
			buildAppViewHashUrl(invoiceNav.target),
			"#finance?patientId=33333333-3333-4333-8333-333333333335&invoiceId=66666666-6666-4666-8666-666666666666",
		);

		// ExecutiveDashboard with initialTab="financial" for owner renders cleanly with single Primary CTA
		const dashHtml = renderToStaticMarkup(
			React.createElement(ExecutiveDashboard, {
				period: "month",
				initialTab: "financial",
				workspaceRole: "owner",
			}),
		);
		assert.ok(dashHtml.includes('data-testid="executive-dashboard-root"'));
	});
});
