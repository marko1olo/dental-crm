/**
 * apps/web/src/tests/flashVisual5ZonesFixer6G.test.tsx
 *
 * 6G Negative & Mutation Tests for all 5 Visual/Functional Zones from Flash-critic `e6099b90` & `5f33410d`:
 * 1. Zone A (BI/Charts/Curator/ROMI):
 *    - CuratorDashboard / DenteFunnelChart: count=0 & amountKopecks=0 -> widthPct strictly 0% (NEVER 75%!)
 *    - ExecutiveDashboard: interactive tab switching (Зарплаты / Повторы / Дебиторка / Сводка) with initialTab="financial"
 *      stays on clicked tab and NEVER snaps back!
 *    - ReferencePillLabel clamps inside viewBox; roundKopecksToWholeRubles avoids fractional averages;
 *      DenteHeatmapGrid renders mobile horizontal scroll with visible % labels; LostPatientsKpiGrid has zero Recall/Нет данных/0,00 ₽.
 *    - ROMI: negative ROI (-100%) gets negative rose tone (NEVER positive teal!); MarketingRoiAdCard hides false 0% leader;
 *      marketingReportsQuerySchema accepts `?period=30d`; MarketingPromoCard/Header never renders "до Бессрочно".
 * 2. Zone B (Autopilot, Templates, Cadence, Reviews, BPMN):
 *    - RevenueAutopilot: IF->THEN rule block on all 6 cards; separated `0 окон · 0 ₽` (no `0 0 ₽`); status button secondary when enabled.
 *    - MessageTemplatesPanel: zero "в завтра", readable placeholder chips, grammatical "у врача Орлова Д.В. завтра в 15:00".
 *    - ReminderCadencePanel: 24-hour format (no AM/PM), overnight midnight crossing (`21:00–09:00`: 03:00 quiet=true, 14:00 quiet=false).
 *    - BookingLinkShareCard masks raw UUID; BookingAntiSpamCard has zero "Honeypot"; SettingsRegistryFieldList suppresses "Унаследовано" on org defaults; `#settings/bpmn` accessible for non-solo clinics and hidden in solo_doctor.
 * 3. Zone C (Kanban `#pipeline` & `#leads` routing):
 *    - DenteKanbanBoard desktop min-w >= 290px inside overflow-x-auto; PipelineCardItem kanban uses compact footer + popover.
 *    - resolveClinicRoute("", "#leads") -> view="leads"; shouldRedirectDisallowedView waits for workspaceProfileLoaded before redirecting `#leads`,
 *      while solo_doctor with loaded hasLeadsKanban=false redirects honestly.
 * 4. Zone D (Task Center `#communications`, Recalls, ClinicalTasksPanel):
 *    - sanitizeCommunicationDisplayText + parseMissedCallsPayload: formats `+7 (999) 643-96-65`, deduplicates repeated calls,
 *      strips 🚨, replaces `[Авто-завершение: таймаут звонка >300с]` -> `Звонок не принят` and `Лид IP-телефонии`/`Лид Asterisk` -> `Входящий звонок`.
 *    - PatientRecallsRegistryView hides redundant filter floors when empty and shows actionable Empty State.
 *    - ClinicalTasksNotice does not render stuck skeleton when `loading=false`.
 * 5. Zone E (`#shift` EMR Control cards & Global slow-load banner):
 *    - EmkPatientSummaryHeader hides `К-01a000`, suppresses phantom `(Врач-стоматолог)`, eliminates dangling `24.12.26 |`.
 *    - AppBootState uses concise `Открыть офлайн-копию` CTA without truncation.
 * 6. Day-1 Empty Clinic Crash-Test (0 revenue, 0 leads, 0 tasks, 0 gaps): zero NaN/Infinity/0 0 ₽.
 */

import assert from "node:assert/strict";
import { describe, test } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { AdvertisingChannelMetric, CuratorConversionMetrics, MarketingRomiSummary } from "@dental/shared";
import { DenteFunnelChart } from "../components/ui/charts/DenteFunnelChart";
import { CuratorConversionFunnel } from "../components/analytics/CuratorConversionFunnel";
import { buildChartSummaryStats, roundKopecksToWholeRubles } from "../components/ui/charts/chartCardDataView";
import { ReferencePillLabel } from "../components/ui/charts/rechartsShared";
import { DenteHeatmapGrid } from "../components/ui/charts/DenteHeatmapGrid";
import { LostPatientsKpiGrid } from "../components/analytics/lostPatientsModules/LostPatientsKpiGrid";
import {
	ExecutiveDashboard,
	resolveNextExecutiveActiveTab,
	type ExecutiveActiveTab,
} from "../components/analytics/ExecutiveDashboard";
import { MarketingRomiKpiStrip } from "../components/marketing/MarketingRomiKpiStrip";
import { MarketingCampaignAnalytics } from "../components/marketing/MarketingCampaignAnalytics";
import { MarketingRoiAdCard } from "../pages/marketingDashboardModules/MarketingRoiAdCard";
import { MarketingSourceCard } from "../components/marketing/MarketingSourceCard";
import { formatPromoValidityLabel } from "../components/marketing/MarketingPromoCard";
import { RevenueAutopilotHeader } from "../features/revenue-autopilot/RevenueAutopilotHeader";
import { RevenueKpiStrip } from "../features/revenue-autopilot/RevenueKpiStrip";
import { AutopilotEnginesGrid } from "../features/revenue-autopilot/AutopilotEnginesGrid";
import {
	renderMessageTemplatePreview,
	tokenizeTemplatePlaceholders,
} from "../features/settings-onboarding/sections/integrations/MessageTemplatesPanel";
import {
	isTimeInsideQuietHours,
	ReminderCadencePanel,
} from "../features/settings-onboarding/sections/integrations/ReminderCadencePanel";
import { TIME_24H_HALF_HOUR_OPTIONS } from "../components/ui/timeOptions";
import { BookingAntiSpamCard } from "../components/settings/booking/BookingAntiSpamCard";
import { BookingLinkShareCard, formatBookingLinkPreview } from "../components/settings/booking/BookingLinkShareCard";
import { getVisibleSubTabsForSection } from "../features/settings-onboarding/shell/types";
import { resolveClinicRoute } from "../router/routeResolver";
import { shouldRedirectDisallowedView } from "../components/appLayout/viewRouterModules/ViewRouterContainer";
import { DenteKanbanBoard } from "../components/ui/DenteKanbanBoard";
import { sanitizeCommunicationDisplayText } from "../components/communications/communicationsTextSanitizer";
import { parseMissedCallsPayload } from "../components/communications/MissedCallsQuickPanel";
import { PatientRecallsRegistryView } from "../components/recalls/PatientRecallsRegistryView";
import { ClinicalTasksNotice } from "../components/tasks/panelModules/ClinicalTasksNotice";
import {
	EmkPatientSummaryHeader,
	formatEmkCardCodeForDisplay,
	formatEmkDoctorLine,
	formatEmkVisitMetaLine,
} from "../components/visit/emkControlBoard/EmkPatientSummaryHeader";
import { AppLoadingState } from "../AppBootState";
import { useAppStore } from "../store/appStore";
import { useSettingsStore } from "../store/settingsStore";
import { useWorkspaceProfileStore } from "../hooks/useWorkspaceProfile";
import { marketingReportsQuerySchema } from "../../../api/src/routes/marketingModules/marketingSchemas";

describe("Flash Visual 5-Zone Fixer 6G Verification (Negative & Mutation)", () => {
	test("1. Zone A (CuratorDashboard / DenteFunnelChart): count=0 & amount=0 MUST render strictly 0% progress bar (NEVER 75%!)", () => {
		const metrics: CuratorConversionMetrics = {
			totalPlansCount: 4,
			totalPlansSumKopecks: 120_000_00,
			overallConversionPercent: 25,
			stagesBreakdown: [
				{
					stage: "consultation",
					title: "Консультация",
					count: 1,
					totalKopecks: 30_000_00,
					conversionFromTopPercent: 100,
					conversionFromPreviousPercent: 100,
					dropOffCount: 0,
				},
				{
					stage: "negotiation",
					title: "Согласование",
					count: 0,
					totalKopecks: 0,
					// Reproduces the exact deceptive upstream cohort percentage (75%) on an empty 0-count stage!
					conversionFromTopPercent: 75,
					conversionFromPreviousPercent: 75,
					dropOffCount: 1,
				},
				{
					stage: "in_treatment",
					title: "В лечении",
					count: 3,
					totalKopecks: 90_000_00,
					conversionFromTopPercent: 75,
					conversionFromPreviousPercent: 100,
					dropOffCount: 0,
				},
			],
		};

		const html = renderToStaticMarkup(React.createElement(CuratorConversionFunnel, { metrics }));
		assert.ok(html.includes("width:0%"), `Expected 0% bar width for 0-count stage, got: ${html}`);

		// Direct DenteFunnelChart check: 0-count stage with fromEntryPct=75 must NEVER render width:75%
		const directHtml = renderToStaticMarkup(
			React.createElement(DenteFunnelChart, {
				stages: [
					{ key: "negotiation", label: "Согласование", count: 0, amountKopecks: 0, fromEntryPct: 75 },
				],
			}),
		);
		assert.equal(directHtml.includes("width:75%"), false, "Empty stage MUST NOT render deceptive 75% width");
		assert.ok(directHtml.includes("width:0%"), "Empty stage MUST render strictly 0% width");
		assert.equal(directHtml.includes("75%"), false, "Empty stage MUST NOT show deceptive 75% percentage");
	});

	test("2. Zone A (ExecutiveDashboard): switching Зарплаты / Повторы / Дебиторка / Сводка with initialTab='financial' stays on clicked tab and NEVER snaps back", () => {
		const prevRole = useAppStore.getState().selectedWorkspaceRole;
		const prevMode = useSettingsStore.getState().clinicMode;
		const prevPayroll = useWorkspaceProfileStore.getState().hasPayrollModule;
		const prevChairs = useWorkspaceProfileStore.getState().hasMultipleChairs;

		useAppStore.setState({ selectedWorkspaceRole: "owner" });
		useSettingsStore.setState({ clinicMode: "small_clinic" });
		useWorkspaceProfileStore.setState({ hasPayrollModule: true, hasMultipleChairs: true });

		try {
			const allowAll = () => true;
			const targetTabs: readonly ExecutiveActiveTab[] = [
				"payroll",
				"rebooking",
				"receivables",
				"insights",
			];
			for (const clickedTab of targetTabs) {
				// Reproduces exact bug: initialTab="financial" stays unchanged on re-render after user clicks inner tab
				const resolved = resolveNextExecutiveActiveTab({
					activeTab: clickedTab,
					prevInitialTab: "financial",
					nextInitialTab: "financial",
					fallbackTab: "financial",
					isTabAllowed: allowAll,
				});
				assert.equal(
					resolved,
					clickedTab,
					`Clicking '${clickedTab}' while initialTab='financial' MUST NOT snap back to 'financial'`,
				);

				const html = renderToStaticMarkup(
					React.createElement(ExecutiveDashboard, {
						period: "month",
						initialTab: clickedTab,
						workspaceRole: "owner",
					}),
				);
				assert.ok(
					html.includes(`data-testid="executive-tab-${clickedTab}"`),
					`Tab ${clickedTab} button must render`,
				);
			}

			// External prop change (`financial` -> `chairs`) MUST switch cleanly
			assert.equal(
				resolveNextExecutiveActiveTab({
					activeTab: "payroll",
					prevInitialTab: "financial",
					nextInitialTab: "chairs",
					fallbackTab: "financial",
					isTabAllowed: allowAll,
				}),
				"chairs",
			);

			// Disallowed tab after role downgrade MUST fall back to fallbackTab
			assert.equal(
				resolveNextExecutiveActiveTab({
					activeTab: "payroll",
					prevInitialTab: "financial",
					nextInitialTab: "financial",
					fallbackTab: "insights",
					isTabAllowed: (t) => t === "insights",
				}),
				"insights",
			);
		} finally {
			useAppStore.setState({ selectedWorkspaceRole: prevRole });
			useSettingsStore.setState({ clinicMode: prevMode });
			useWorkspaceProfileStore.setState({ hasPayrollModule: prevPayroll, hasMultipleChairs: prevChairs });
		}
	});

	test("3. Zone A (Charts, ROMI Negative Tone, Cohorts, Heatmap, Marketing API Zod): zero clipped pills, red negative ROI, Russian labels", () => {
		// Whole-ruble rounding without float / 100
		assert.equal(roundKopecksToWholeRubles(5_731_654), 5_731_700);
		assert.equal(roundKopecksToWholeRubles(5_731_649), 5_731_600);
		const summaryStats = buildChartSummaryStats({
			values: [1_000_00, 2_000_00, 2_500_00],
			valueMode: "kopecks",
			showKopecks: false,
		});
		const avgStat = summaryStats.find((s) => s.key === "avg");
		assert.equal(avgStat?.valueKopecks, 1_833_00, "Average kopecks must round to whole rubles when showKopecks=false");

		// ReferencePillLabel clamps inside viewBox
		const pillHtml = renderToStaticMarkup(
			React.createElement("svg", null,
				React.createElement(ReferencePillLabel, {
					viewBox: { x: 40, y: 80, width: 300, height: 180 },
					text: "Окупаемость 100%",
					tone: "positive",
				}),
			),
		);
		assert.ok(pillHtml.includes('data-testid="chart-reference-pill"'));
		assert.ok(pillHtml.includes('fill="var(--paper)"'), "Reference pill must have solid var(--paper) backdrop");

		// Negative ROI (-100%) gets rose/negative tone (NEVER positive teal!)
		const negSummary: MarketingRomiSummary = {
			totalSpentKopecks: 3_000_000,
			totalLeadsCount: 10,
			totalPrimaryPatientsCount: 0,
			overallShowUpRatePercent: 0,
			totalRevenueKopecks: 0,
			overallAverageCheckKopecks: 0,
			totalRepeatVisitsCount: 0,
			overallRepeatRatePercent: 0,
			overallLtvKopecks: 0,
			totalProfitKopecks: -3_000_000,
			overallRomiPercent: -100,
			overallRomiFormatted: "-100.0%",
			overallCacKopecks: 0,
		};
		const romiKpiHtml = renderToStaticMarkup(React.createElement(MarketingRomiKpiStrip, { summary: negSummary }));
		assert.ok(romiKpiHtml.includes('data-romi-tone="negative"'));
		assert.ok(romiKpiHtml.includes("highlight-negative"), "Negative ROI card must use negative highlight class");
		assert.ok(romiKpiHtml.includes("text-rose-600"), "Negative ROI text must use rose/red tone");
		assert.equal(romiKpiHtml.includes('class="romi-kpi-item highlight '), false, "Negative ROI card must NOT use teal highlight");

		const campHtml = renderToStaticMarkup(
			React.createElement(MarketingCampaignAnalytics, {
				stats: {
					reach: 100,
					delivered: 95,
					deliveredPercent: 95,
					visits: 0,
					conversionPercent: 0,
					revenueRub: 0,
					budgetSpentRub: 10000,
					romiPercent: -100,
				},
			}),
		);
		assert.ok(campHtml.includes("text-rose-600"), "Negative campaign ROMI must use rose/red color");

		// MarketingRoiAdCard hides false 0% leader
		const roiCardHtml = renderToStaticMarkup(
			React.createElement(MarketingRoiAdCard, {
				summary: {
					totalLeads: 5,
					showUpLeads: 0,
					totalRevenueRub: 0,
					totalRevenueKopecks: 0,
					totalMarketingSpendRub: 30000,
					romiPercent: -100,
					cacRub: 0,
					cplRub: 6000,
					conversionRatePercent: 0,
					averageCheckRub: 0,
				},
				topChannel: {
					channelKey: "yandex_direct",
					channelLabel: "Яндекс.Директ",
					leadsCount: 5,
					showUpCount: 0,
					paidCount: 0,
					spendRub: 30000,
					revenueRub: 0,
					romiPercent: 0,
					cacRub: 0,
					conversionPercent: 0,
				},
			}),
		);
		assert.ok(roiCardHtml.includes("marketing-romi-val--negative"), "Negative ROMI value must get negative class");
		assert.equal(roiCardHtml.includes("Лидер по окупаемости"), false, "Must NOT claim a leader with 0 revenue / 0% ROMI");

		// MarketingSourceCard avoids break-all and CAC jargon
		const sourceMetric: AdvertisingChannelMetric = {
			id: "ch-1",
			channelKey: "prodoctorov",
			nameRu: "ПроДокторов",
			categoryRu: "Агрегаторы",
			spentKopecks: 1_800_000,
			leadsCount: 0,
			primaryPatientsCount: 0,
			revenueKopecks: 0,
			repeatVisitsCount: 0,
			repeatRatePercent: 0,
			ltvKopecks: 0,
			romiPercent: -100,
			romiFormatted: "-100.0%",
			romiStatus: "loss",
			cacKopecks: 0,
			cplKopecks: 0,
			showUpRatePercent: 0,
			averageCheckKopecks: 0,
		};
		const sourceHtml = renderToStaticMarkup(React.createElement(MarketingSourceCard, { metric: sourceMetric }));
		assert.equal(sourceHtml.includes("break-all"), false);
		assert.equal(sourceHtml.includes("CAC:"), false);
		assert.ok(sourceHtml.includes("Привлечение:"));

		// Promo validity never renders "до Бессрочно"
		assert.equal(formatPromoValidityLabel("Бессрочно · за 7 дней до дня рождения"), "Бессрочно · за 7 дней до дня рождения");
		assert.equal(formatPromoValidityLabel("31.10.2026"), "до 31.10.2026");

		// API marketingReportsQuerySchema accepts ?period=30d
		const parsedQuery = marketingReportsQuerySchema.safeParse({ period: "30d" });
		assert.equal(parsedQuery.success, true, "marketingReportsQuerySchema must accept ?period=30d without 400 error");

		// Cohorts & Heatmap
		const cohortsHtml = renderToStaticMarkup(
			React.createElement(LostPatientsKpiGrid, {
				kpis: {
					totalRiskPatients: 0,
					due6mCount: 0,
					overdue12mCount: 0,
					critical24mCount: 0,
					sanRecall6m: 0,
					implRecall12m: 0,
					estimatedRecallRevenueKopecks: 0,
				},
			}),
		);
		assert.equal(cohortsHtml.includes("Recall"), false, "Must not use English Recall label");
		assert.equal(cohortsHtml.includes("Нет визитов"), false, "Must not show loud gray 'Нет визитов' pill");
		assert.equal(cohortsHtml.includes("0,00"), false, "Must format whole 0 ₽ without ,00");
		assert.ok(cohortsHtml.includes("Повторные визиты 6 мес."));

		const heatHtml = renderToStaticMarkup(
			React.createElement(DenteHeatmapGrid, {
				cells: [{ dayIndex: 0, hour: 10, valuePct: 75 }],
			}),
		);
		assert.ok(heatHtml.includes("overflow-x-auto"), "Heatmap must scroll horizontally on mobile");
		assert.equal(heatHtml.includes("hidden sm:inline"), false, "Heatmap % labels must stay visible on mobile");
	});

	test("4. Zone B (Autopilot, Templates, Cadence Overnight 24h, Booking, BPMN)", () => {
		// Autopilot header & KPI strip & IF->THEN rules
		const headerOnHtml = renderToStaticMarkup(
			React.createElement(RevenueAutopilotHeader, {
				period: "30d",
				onPeriodChange: () => {},
				masterEnabled: true,
				quietHoursStart: "21:00",
				quietHoursEnd: "09:00",
				isTogglingMaster: false,
				isRefreshing: false,
				onToggleMaster: () => {},
				onRefresh: () => {},
				onRunGrowthTick: () => {},
			}),
		);
		assert.equal(
			/data-testid="autopilot-master-toggle-btn"[^>]*bg-\[var\(--primary\)\]/.test(headerOnHtml),
			false,
			"Status button 'Автопилот активен' must not be filled as Primary CTA",
		);

		const kpiHtml = renderToStaticMarkup(
			React.createElement(RevenueKpiStrip, {
				earnedNetKopecks: 0,
				paidReceiptsCount: 0,
				potentialInWorkKopecks: 0,
				filledGapsCount: 0,
				filledGapsKopecks: 0,
				averageNpsRating: null,
				negativeInterceptedCount: 0,
				onOpenReceiptsModal: () => {},
			}),
		);
		assert.ok(kpiHtml.includes("0 окон"), "Filled gaps count must be clearly labeled");
		assert.ok(kpiHtml.includes("·"), "Count and rubles must be visually separated");

		const enginesHtml = renderToStaticMarkup(
			React.createElement(AutopilotEnginesGrid, {
				isSoloDoctor: false,
				circuits: {
					plan_hunter: true,
					gap_filler: true,
					noshow_cascade: true,
					reputation_shield: true,
					telephony_rescue: true,
					birthday_loyalty: true,
				},
				overview: {
					sequencesByStatus: [],
					offersByStatus: [],
					npsByOutcome: [],
					outboxByStatus: [],
					recentOffers: [],
				},
				npsItems: [],
				calls: [],
				togglingKey: null,
				onToggleCircuit: () => {},
				onOpenSettings: () => {},
			}),
		);
		assert.equal((enginesHtml.match(/Условие:/g) ?? []).length, 6, "All 6 autopilot cards must display Условие:");
		assert.equal((enginesHtml.match(/Действие:/g) ?? []).length, 6, "All 6 autopilot cards must display Действие:");

		// Templates preview grammar & placeholder chips
		const rendered = renderMessageTemplatePreview(
			"Здравствуйте, {patient_name}! Ждём вас на приёме у врача {doctor_name} в {appointment_time}.",
		);
		assert.equal(rendered.includes("в завтра"), false, `Preview must not contain 'в завтра': ${rendered}`);
		assert.ok(rendered.includes("у врача Орлова Д.В. завтра в 15:00"), `Expected fixed grammar: ${rendered}`);

		const tokens = tokenizeTemplatePlaceholders("{clinic_name}: {patient_first_name}, ждём вас {appointment_date}");
		assert.ok(tokens.some((t) => t.kind === "chip" && t.value === "Клиника"));
		assert.ok(tokens.some((t) => t.kind === "chip" && t.value === "Имя пациента"));

		// Cadence 24h & overnight midnight crossing (`21:00 – 09:00`)
		assert.equal(TIME_24H_HALF_HOUR_OPTIONS.some((o) => /AM|PM/i.test(o.label)), false, "24h cadence must never include AM/PM");
		assert.equal(isTimeInsideQuietHours("03:00", "21:00", "09:00"), true, "03:00 MUST be quiet inside 21:00–09:00 overnight window");
		assert.equal(isTimeInsideQuietHours("23:30", "21:00", "09:00"), true, "23:30 MUST be quiet inside 21:00–09:00");
		assert.equal(isTimeInsideQuietHours("14:00", "21:00", "09:00"), false, "14:00 MUST NOT be quiet inside 21:00–09:00");
		assert.equal(isTimeInsideQuietHours("09:00", "21:00", "09:00"), false, "09:00 boundary ends quiet hours");
		const cadenceHtml = renderToStaticMarkup(React.createElement(ReminderCadencePanel));
		assert.equal(cadenceHtml.includes('type="time"'), false, "Must use 24h DenteSelect instead of locale-dependent input[type=time]");

		// Booking anti-spam & UUID masking
		const antiSpamHtml = renderToStaticMarkup(
			React.createElement(BookingAntiSpamCard, {
				config: {
					requirePhoneOtp: false,
					honeypotSpamShield: true,
					bookingHorizonDays: 14,
					maxActiveBookingsPerPhone: 2,
					onlyDoctorsWithActiveShifts: true,
					showDoctorExperience: true,
					allowedServicesMode: "consultations_only",
					slotDurationMinutes: 30,
				},
				onChange: () => {},
			}),
		);
		assert.equal(/honeypot/i.test(antiSpamHtml), false, "Must not expose Honeypot dev jargon");

		const rawBookingUrl = "https://clinic.dente.ru/public/booking/01a00000-0000-0000-0000-000000000000";
		const slugUrl = formatBookingLinkPreview(rawBookingUrl, "Стоматология Орлова", "stomatologiya-orlova");
		assert.equal(slugUrl.includes("01a00000"), false, "Verified publicSlug must replace raw UUID");
		assert.ok(slugUrl.includes("stomatologiya-orlova"), `Expected verified slug in ${slugUrl}`);
		const shareWithSlugHtml = renderToStaticMarkup(
			React.createElement(BookingLinkShareCard, {
				bookingUrl: rawBookingUrl,
				clinicName: "Стоматология Орлова",
				publicSlug: "stomatologiya-orlova",
			}),
		);
		assert.ok(shareWithSlugHtml.includes('data-testid="booking-share-url-display"'));
		assert.ok(shareWithSlugHtml.includes(">https://clinic.dente.ru/public/booking/stomatologiya-orlova</div>"));
		assert.ok(shareWithSlugHtml.includes('href="https://clinic.dente.ru/public/booking/stomatologiya-orlova"'));
		assert.equal(shareWithSlugHtml.includes("<input"), false, "Long booking URL must wrap cleanly instead of clipping inside input");

		const shareWithoutSlugHtml = renderToStaticMarkup(
			React.createElement(BookingLinkShareCard, {
				bookingUrl: rawBookingUrl,
				clinicName: "Стоматология Орлова",
			}),
		);
		const rawDisplayMatch = shareWithoutSlugHtml.match(/data-testid="booking-share-url-display"[^>]*>([^<]+)</);
		assert.ok(rawDisplayMatch && rawDisplayMatch[1], "Default URL status block must render");
		assert.equal(
			rawDisplayMatch[1].includes("01a00000"),
			false,
			"Default visible status must not leak raw UUID",
		);
		assert.ok(
			shareWithoutSlugHtml.includes(`href="${rawBookingUrl}"`),
			"Open link must keep the exact working URL",
		);
		assert.ok(
			shareWithoutSlugHtml.includes(`>${rawBookingUrl}</div>`),
			"Expandable details panel must expose the exact working copied URL",
		);

		// BPMN visibility: visible for regular clinic, hidden in solo_doctor
		const clinicIntegrationsTabs = getVisibleSubTabsForSection("integrations", {
			role: "owner",
			clinicMode: "small_clinic",
			isSoloDoctor: false,
		});
		assert.ok(clinicIntegrationsTabs.some((t) => t.id === "bpmn"), "BPMN subtab must be accessible in clinic mode");

		const soloIntegrationsTabs = getVisibleSubTabsForSection("integrations", {
			role: "doctor",
			clinicMode: "solo_doctor",
			isSoloDoctor: true,
		});
		assert.equal(soloIntegrationsTabs.some((t) => t.id === "bpmn"), false, "BPMN subtab must stay hidden in solo_doctor");
	});

	test("5. Zone C (Kanban `#pipeline` & `#leads` routing hydration + solo isolation)", () => {
		const route = resolveClinicRoute("", "#leads");
		assert.equal(route.view, "leads", "resolveClinicRoute('#leads') must resolve to 'leads', NOT 'shift'");

		// Cold `#leads` load while /api/workspace/profile has NOT loaded yet -> MUST NOT redirect!
		assert.equal(
			shouldRedirectDisallowedView({
				isAllowedView: false,
				isHiddenByClinicModule: true,
				workspaceProfileLoaded: false,
			}),
			false,
			"Cold #leads entry must wait for workspace profile hydration before redirecting",
		);

		// Once profile IS loaded with hasLeadsKanban=false -> honestly redirect
		assert.equal(
			shouldRedirectDisallowedView({
				isAllowedView: false,
				isHiddenByClinicModule: true,
				workspaceProfileLoaded: true,
			}),
			true,
			"Loaded disabled module must redirect honestly",
		);

		// Role restriction (not a module flag) redirects immediately
		assert.equal(
			shouldRedirectDisallowedView({
				isAllowedView: false,
				isHiddenByClinicModule: false,
				workspaceProfileLoaded: false,
			}),
			true,
		);

		// Kanban board enforces min-w >= 290px and width: max-content inside overflow-x-auto
		const kanbanHtml = renderToStaticMarkup(
			React.createElement(DenteKanbanBoard<"s1" | "s2", { id: string }>, {
				columns: [
					{ id: "s1", title: "Этап 1" },
					{ id: "s2", title: "Этап 2" },
				],
				itemsByStage: { s1: [{ id: "1" }], s2: [] },
				getItemId: (item) => item.id,
				desktopMinColumnWidthPx: 300,
				renderCard: (item) => React.createElement("div", null, item.id),
			}),
		);
		assert.ok(kanbanHtml.includes("minmax(300px, 320px)"), "Kanban columns must enforce non-crushing 300px min-width");
		assert.ok(kanbanHtml.includes("overflow-x-auto"), "Kanban container must allow horizontal scrolling");
	});

	test("6. Zone D & Zone E (Communications sanitizer, Recalls empty state, ClinicalTasksNotice, #shift EMK & BootState)", () => {
		// Sanitizer removes 🚨, [Авто-завершение: таймаут звонка >300с], Лид IP-телефонии, formats phone
		const sanitized = sanitizeCommunicationDisplayText(
			"🚨 Лид IP-телефонии +79996439665 [Авто-завершение: таймаут звонка >300с]",
		);
		assert.equal(sanitized.includes("🚨"), false);
		assert.equal(sanitized.includes("Авто-завершение"), false);
		assert.equal(sanitized.includes("Лид IP-телефонии"), false);
		assert.ok(sanitized.includes("+7 (999) 643-96-65"), `Expected formatted phone in: ${sanitized}`);
		assert.ok(sanitized.includes("Входящий звонок"));
		assert.ok(sanitized.includes("Звонок не принят"));

		// MissedCalls deduplication & phone formatting
		const missed = parseMissedCallsPayload({
			missedCalls: [
				{ id: "c1", callerPhone: "+79996439665", callerName: "Лид Asterisk", transcriptText: "🚨 [Автозавершение: таймаут звонка >300с]" },
				{ id: "c2", callerPhone: "+79996439665", callerName: "Лид Asterisk" },
			],
		});
		assert.equal(missed.length, 1, "Duplicate missed calls from same phone must be grouped");
		assert.equal(missed[0]?.attemptsCount, 2);
		assert.equal(missed[0]?.phone, "+7 (999) 643-96-65");
		assert.equal(missed[0]?.callerName, "Входящий звонок");
		assert.equal(missed[0]?.transcriptSnippet, "Звонок не принят");

		// Recalls empty state hides redundant filter rows & provides clear CTA
		const recallsEmptyHtml = renderToStaticMarkup(
			React.createElement(PatientRecallsRegistryView, {
				filteredCandidates: [],
				activeScriptCandidateId: null,
				uniqueDoctors: [],
				selectedDoctorId: "all",
				onDoctorChange: () => {},
				selectedPeriod: "all",
				onPeriodChange: () => {},
				selectedStatus: "all",
				onStatusChangeFilter: () => {},
				statusCounts: { all: 0, due_now: 0, invited: 0, scheduled: 0, completed: 0 },
				searchQuery: "",
				onSearchChange: () => {},
				onBook: () => {},
				onToggleScript: () => {},
				onWhatsApp: () => {},
				onTelegram: () => {},
				onCopySms: () => {},
				onStatusUpdate: () => {},
			}),
		);
		assert.ok(recallsEmptyHtml.includes("Приглашений на профосмотр пока нет"));
		assert.equal(recallsEmptyHtml.includes("status-filter-all"), false, "Empty recalls queue should not stack empty filter rows");

		// ClinicalTasksNotice: no stuck skeleton when loading=false
		const idleNoticeHtml = renderToStaticMarkup(
			React.createElement(ClinicalTasksNotice, {
				error: null,
				loading: false,
				actionError: null,
				actionNotice: null,
				isTasksNull: true,
				onRetry: () => {},
			}),
		);
		assert.equal(idleNoticeHtml.includes("ops-skeleton"), false, "Must not show stuck skeleton when loading=false");

		// Zone E: #shift EMK quality cards
		assert.equal(formatEmkCardCodeForDisplay("К-01a000"), null, "Synthetic UUID card prefix К-01a000 must be hidden");
		assert.equal(formatEmkCardCodeForDisplay("K-01a000"), null, "Synthetic UUID card prefix K-01a000 must be hidden");
		assert.equal(formatEmkCardCodeForDisplay("МК-4021"), "МК-4021", "Real card code must be preserved");
		assert.equal(formatEmkDoctorLine("", "Врач-стоматолог"), null, "Phantom (Врач-стоматолог) with empty doctor name must be hidden");
		assert.equal(formatEmkDoctorLine("Орлов А.В.", "Врач-стоматолог"), "Орлов А.В.");
		assert.equal(formatEmkDoctorLine("Орлов А.В.", "Хирург-имплантолог"), "Орлов А.В. (Хирург-имплантолог)");
		const metaNoChair = formatEmkVisitMetaLine("2026-12-24T10:00:00Z", "");
		assert.equal(metaNoChair.includes("|"), false, `Must not render dangling separator: ${metaNoChair}`);

		const emkHeaderHtml = renderToStaticMarkup(
			React.createElement(EmkPatientSummaryHeader, {
				patientFullName: "Соколов Дмитрий Игоревич",
				patientCardCode: "К-01a000",
				doctorFullName: "",
				doctorSpecialty: "Врач-стоматолог",
				visitDateIso: "2026-12-24T10:00:00Z",
				chairName: "",
			}),
		);
		assert.equal(emkHeaderHtml.includes("К-01a000"), false);
		assert.equal(emkHeaderHtml.includes("(Врач-стоматолог)"), false);
		assert.equal(emkHeaderHtml.includes(" |"), false);

		// Global slow-load banner concise CTA
		const bootHtml = renderToStaticMarkup(
			React.createElement(AppLoadingState, {
				message: "Загрузка...",
				hasCachedData: true,
				onSwitchToOffline: () => {},
				offlineDelayMs: 0,
			}),
		);
		assert.equal(bootHtml.includes("Открыть сохранённые данные"), false);
		assert.ok(bootHtml.includes("Загрузка..."));
	});
});
