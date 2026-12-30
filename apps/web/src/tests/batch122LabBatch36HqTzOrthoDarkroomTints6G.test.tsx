/**
 * batch122LabBatch36HqTzOrthoDarkroomTints6G.test.tsx
 *
 * 6G behavioral, PostCSS AST, 11-theme (+ oled) × 5-backdrop WCAG 2.1 AA,
 * 3-timezone midnight boundary, and editorial copy verification for Batch 122:
 * 1. Lab CSS files migrated in B98 (dentalLabShades.css, dentalLabTeeth.css) use semantic
 *    --primary / --primary-fg / --primary-strong with zero !important and zero color: var(--teal-dark).
 * 2. network-hq (InterBranchClearingPanel, NetworkStockTransfersTab, CrossOrgEmrConsentsCard)
 *    formats midnight 2026-12-31T22:30:00.000Z accurately in Asia/Vladivostok, Europe/Samara, and UTC,
 *    including HQ "Все филиалы" mode (activeClinicId = null, activeBranch = null) via org clinicTimezone.
 * 3. Orthodontics darkroom components (CephCollageStudioPanel, CephalometricCanvas,
 *    OrthoPhotoTimelapseStudio, OrthodonticsTabsContent) and orthodonticsStudio.css use immutable
 *    --palette-graphite-* / --palette-teal-* tokens (0 raw darkroom hex, 0 text-slate-100..400).
 * 4. Analytics (OnlineBookingFunnelView, AdminTelephonyCard, OnlineSelfBookingCard,
 *    ExecutiveAnalyticsKpiGrid, ExecutiveAnalyticsStudioHeader), CopilotThinkingMessage,
 *    CbctProblemReportModal, and MarketingSourceCard drop raw alpha tints and bare --primary fg.
 * 5. Copy hygiene: zero "Арбат" in OMNICHANNEL_TEMPLATES, clean {address} substitution/omission,
 *    zero "..." in WhatsAppMessageList, OperatorMessageStream, and QuickExpenseModal.
 *
 * Strictly zero test-source-grep assertions — PostCSS AST + live SSR + real formatters + WCAG math.
 */

import "../../testCssStub.mjs";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import {
	formatClinicDate,
	formatClinicDateTime,
	type AdvertisingChannelMetric,
	type Kopecks,
} from "@dental/shared";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import postcss from "postcss";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { OnlineBookingFunnelView } from "../components/analytics/OnlineBookingFunnelView";
import type { ClinicAnalyticsSSOT } from "../components/analytics/analyticsCatalogData";
import { AdminTelephonyCard } from "../components/analytics/onlineBookingModules/AdminTelephonyCard";
import { OnlineSelfBookingCard } from "../components/analytics/onlineBookingModules/OnlineSelfBookingCard";
import type {
	OnlineBookingComparisonData,
	OnlineBookingSummary,
} from "../components/analytics/onlineBookingModules/onlineBookingTypes";
import { ExecutiveAnalyticsKpiGrid } from "../components/analytics/studio/ExecutiveAnalyticsKpiGrid";
import { ExecutiveAnalyticsStudioHeader } from "../components/analytics/studio/ExecutiveAnalyticsStudioHeader";
import { WhatsAppMessageList } from "../components/chat/WhatsAppMessageList";
import { OperatorMessageStream } from "../components/chat/operatorDesk/OperatorMessageStream";
import {
	OMNICHANNEL_TEMPLATES,
	applyTemplateVariables,
} from "../components/chat/operatorDesk/omnichannelChatTemplates";
import { CopilotThinkingMessage } from "../components/copilot/message/CopilotThinkingMessage";
import { CbctProblemReportModal } from "../components/diagnostics/CbctProblemReportModal";
import { QuickExpenseModal } from "../components/finance/QuickExpenseModal";
import { MarketingSourceCard } from "../components/marketing/MarketingSourceCard";
import { CephCollageStudioPanel } from "../components/orthodontics/CephCollageStudioPanel";
import { CephalometricCanvas } from "../components/orthodontics/CephalometricCanvas";
import { OrthoPhotoTimelapseStudio } from "../components/orthodontics/OrthoPhotoTimelapseStudio";
import { OrthodonticsTabsContent } from "../components/orthodontics/OrthodonticsTabsContent";
import { createDefaultOrthoProtocolState } from "../components/orthodontics/orthodonticsCatalogData";
import { AppLogicProvider } from "../contexts/AppLogicContext";
import { CrossOrgEmrConsentsCard } from "../features/network-hq/CrossOrgEmrConsentsCard";
import { InterBranchClearingPanel } from "../features/network-hq/InterBranchClearingPanel";
import { NetworkStockTransfersTab } from "../features/network-hq/NetworkStockTransfersTab";
import { resolveActiveBranchTimeZone } from "../features/network-hq/useNetworkHqApi";
import {
	clinicQueryKeys,
	resolveActiveClinicQueryOrgId,
} from "../lib/query/clinicQueryKeys";
import { useAppStore } from "../store/appStore";
import { useSettingsStore } from "../store/settingsStore";
import {
	contrastRatio,
	parseColor,
	parseTokensCss,
	resolveToken,
	type Rgba,
} from "./helpers/cssTokenContrast";

const WEB_SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const TOKENS_CSS = readFileSync(path.join(WEB_SRC, "styles/layers/01-tokens.css"), "utf8");
const PARSED_TOKENS = parseTokensCss(TOKENS_CSS);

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
const SOLID_BACKDROPS = ["--bg", "--paper", "--paper-soft", "--paper-strong", "--elev"] as const;
type ThemeId = (typeof ALL_11_THEMES)[number];

const BANNED_DARKROOM_HEX_RE =
	/#(?:0b1218|0e1620|101820|111b24|123333|16212c|162230|1a4341|1b2736|1f2c3a|1e2d3b|0f1822|243342|2a394a|070b10)\b/i;
const BANNED_SLATE_TEXT_RE = /\btext-slate-(?:100|200|300|400)\b/;
const BANNED_LOW_TINT_RE = /bg-\[var\(--(?:teal|primary)\)\]\/(?:5|8|10|12|15|20)\b/;
const MIDNIGHT_ISO = "2026-12-31T22:30:00.000Z";
const NOOP = () => {};

function alphaOver(top: Rgba, bottom: Rgba): Rgba {
	return [
		top[3] * top[0] + (1 - top[3]) * bottom[0],
		top[3] * top[1] + (1 - top[3]) * bottom[1],
		top[3] * top[2] + (1 - top[3]) * bottom[2],
		1,
	];
}

function tokenColor(token: string, theme: ThemeId): Rgba {
	const entry = resolveToken(PARSED_TOKENS, token, theme);
	assert.ok(entry, `Missing token ${token} in ${theme}`);
	return parseColor(entry.value);
}

function createNetworkQueryClient(orgId: string, branchAId: string, branchBId: string): QueryClient {
	const queryClient = new QueryClient({
		defaultOptions: { queries: { retry: false, staleTime: Infinity } },
	});
	queryClient.setQueryData(clinicQueryKeys.network.branches(orgId), [
		{
			id: branchAId,
			name: "Филиал Север",
			address: "ул. Примерная, 1",
			chairCount: 4,
			legalInn: "7701000001",
			timezone: "Asia/Vladivostok",
		},
		{
			id: branchBId,
			name: "Филиал Юг",
			address: "ул. Примерная, 2",
			chairCount: 3,
			legalInn: "7701000001",
			timezone: "Europe/Moscow",
		},
	]);
	queryClient.setQueryData(
		clinicQueryKeys.network.clearing(orgId, { clinicId: null, patientId: undefined }),
		{
			items: [
				{
					id: "clr-122",
					fromClinicId: branchAId,
					toClinicId: branchBId,
					patientId: "pat-122",
					kind: "advance_transfer",
					amountKopecks: 500_000,
					sourceLegalInn: "7701000001",
					targetLegalInn: "7701000001",
					status: "settled",
					notes: null,
					createdAt: MIDNIGHT_ISO,
				},
			],
			nextCursor: null,
		},
	);
	queryClient.setQueryData(
		clinicQueryKeys.network.stockTransfers(orgId, { clinicId: null, status: "all" }),
		{
			items: [
				{
					id: "tr-122",
					organizationId: orgId,
					fromClinicId: branchAId,
					toClinicId: branchBId,
					fromWarehouseId: "wh-a",
					toWarehouseId: "wh-b",
					status: "in_transit",
					dispatchedBy: "u-1",
					dispatchedAt: MIDNIGHT_ISO,
					receivedBy: null,
					receivedAt: null,
					notes: null,
					createdAt: MIDNIGHT_ISO,
					updatedAt: MIDNIGHT_ISO,
					items: [
						{
							id: "ti-122",
							inventoryItemId: "item-122",
							sourceBatchId: "b-1",
							targetBatchId: null,
							lotNumber: "LOT-122",
							expiresAt: MIDNIGHT_ISO,
							unitCostKopecks: 120_000,
							qtyDispatched: "2",
							qtyReceived: null,
							discrepancyReason: null,
						},
					],
				},
			],
			nextCursor: null,
		},
	);
	queryClient.setQueryData(clinicQueryKeys.network.emrConsents(orgId, "pat-122"), {
		items: [
			{
				id: "cons-122",
				organizationId: orgId,
				targetOrganizationId: "org-partner-122",
				patientId: "pat-122",
				scope: "full_emr",
				status: "active",
				grantedAt: MIDNIGHT_ISO,
				expiresAt: null,
				revokedAt: null,
			},
		],
	});
	return queryClient;
}

const SAMPLE_SUMMARY: OnlineBookingSummary = {
	totalViews: 500,
	totalSlotSelected: 200,
	totalBookings: 60,
	totalAttended: 50,
	totalNoShow: 5,
	totalPaid: 45,
	totalRevenueKopecks: 9_000_000 as Kopecks,
	totalSpentKopecks: 1_500_000 as Kopecks,
	conversionRatePercent: 12,
	attendanceRatePercent: 83.3,
	noShowRatePercent: 8.3,
	avgCheckKopecks: 200_000 as Kopecks,
	romiPercent: 500,
};

const SAMPLE_COMPARISON: OnlineBookingComparisonData = {
	grandTotalBookings: 120,
	onlineSharePercent: 50,
	adminSharePercent: 50,
	onlineAttendancePercent: 83,
	adminAttendancePercent: 86,
	savedHours: 8,
};

const SAMPLE_STUDIO_DATA: ClinicAnalyticsSSOT = {
	period: "month",
	periodLabel: "Месяц",
	revenueKopecks: 10_000_000 as Kopecks,
	revenueFormatted: "100 000 ₽",
	averageCheckKopecks: 250_000 as Kopecks,
	averageCheckFormatted: "2 500 ₽",
	totalChairsCount: 2,
	occupiedMinutes: 1200,
	availableMinutes: 1800,
	chairOccupancyPercent: 67,
	chairOccupancyStatus: "optimal",
	completedVisitsCount: 40,
	noShowVisitsCount: 2,
	rebookingRatePercent: 70,
	rebookingStatus: "healthy",
	paymentBreakdown: {
		totalKopecks: 10_000_000 as Kopecks,
		methods: [
			{ id: "card", label: "Карта", kopecks: 6_000_000 as Kopecks, formatted: "60 000 ₽", sharePercent: 60, count: 24 },
			{ id: "cash", label: "Наличные", kopecks: 4_000_000 as Kopecks, formatted: "40 000 ₽", sharePercent: 40, count: 16 },
		],
	},
	dailyDynamics: [],
	doctorRanking: [],
	chairBreakdown: [],
};

const SAMPLE_CHANNEL_METRIC: AdvertisingChannelMetric = {
	id: "ch-122",
	channelKey: "yandex_maps",
	nameRu: "Яндекс Карты",
	categoryRu: "Карты",
	spentKopecks: 100_000,
	leadsCount: 20,
	primaryPatientsCount: 12,
	showUpRatePercent: 85,
	revenueKopecks: 600_000,
	profitKopecks: 500_000,
	romiPercent: 500,
	cacKopecks: 8_333,
	averageCheckKopecks: 50_000,
	repeatVisitsCount: 4,
	repeatRatePercent: 33,
	repeatRateFormatted: "33%",
	ltvKopecks: 150_000,
	ltvFormatted: "1 500 ₽",
	romiStatus: "profitable",
	spentFormatted: "1 000 ₽",
	revenueFormatted: "6 000 ₽",
	profitFormatted: "5 000 ₽",
	cacFormatted: "83 ₽",
	averageCheckFormatted: "500 ₽",
	romiFormatted: "500%",
};

describe("Batch 122: Lab B98 contract, network-hq TZ, ortho darkroom palette, tints & copy (6G)", () => {
	const initialMode = useSettingsStore.getState().clinicMode;
	const initialRole = useAppStore.getState().selectedWorkspaceRole;
	const initialActiveClinicId = useAppStore.getState().activeClinicId;
	const initialProfileDraft = useAppStore.getState().clinicProfileDraft;

	afterEach(() => {
		useSettingsStore.getState().setClinicMode(initialMode);
		useAppStore.getState().setSelectedWorkspaceRole(initialRole);
		useAppStore.getState().setActiveClinicId(initialActiveClinicId);
		useAppStore.getState().setClinicProfileDraft(initialProfileDraft);
	});

	it("1. PostCSS AST verifies lab B98 semantic borders (zero !important / color: var(--teal-dark)) & 11-theme AA", () => {
		const labCssEntries = [
			{
				relPath: "components/lab/styles/dentalLabShades.css",
				selector: ".vita-shade-chip.is-selected",
				rawCss: readFileSync(path.join(WEB_SRC, "components/lab/styles/dentalLabShades.css"), "utf8"),
			},
			{
				relPath: "components/lab/styles/dentalLabTeeth.css",
				selector: ".lab-tooth-btn.is-selected",
				rawCss: readFileSync(path.join(WEB_SRC, "components/lab/styles/dentalLabTeeth.css"), "utf8"),
			},
		] as const;
		for (const { relPath, selector, rawCss } of labCssEntries) {
			const root = postcss.parse(rawCss, { from: relPath });
			let foundRule = false;
			root.walkRules(selector, (rule) => {
				foundRule = true;
				const decls = new Map<string, string>();
				rule.walkDecls((decl) => {
					assert.equal(Boolean(decl.important), false, `${relPath} ${selector} ${decl.prop} must not use !important`);
					decls.set(decl.prop.toLowerCase(), decl.value.trim());
				});
				assert.equal(decls.get("background"), "var(--primary)");
				assert.equal(decls.get("color"), "var(--primary-fg)");
				assert.equal(decls.get("border-color"), "var(--primary-strong)");
			});
			assert.equal(foundRule, true, `Missing ${selector} in ${relPath}`);
			root.walkDecls((decl) => {
				assert.equal(
					decl.prop.toLowerCase() === "color" && decl.value.includes("--teal-dark"),
					false,
					`Forbidden color: var(--teal-dark) in ${relPath}`,
				);
			});
		}

		for (const theme of ALL_11_THEMES) {
			const fg = tokenColor("--primary-fg", theme);
			const primary = tokenColor("--primary", theme);
			const strong = tokenColor("--primary-strong", theme);
			assert.ok(contrastRatio(fg, primary) >= 4.5, `${theme}: --primary-fg on --primary < 4.5:1`);
			assert.ok(contrastRatio(fg, strong) >= 4.5, `${theme}: --primary-fg on --primary-strong < 4.5:1`);
		}
	});

	it("2. network-hq formats midnight 2026-12-31T22:30:00.000Z in Asia/Vladivostok, Europe/Samara & UTC (incl. HQ mode)", () => {
		const orgId = resolveActiveClinicQueryOrgId();
		const branchAId = "branch-122-a";
		const branchBId = "branch-122-b";
		const queryClient = createNetworkQueryClient(orgId, branchAId, branchBId);

		useSettingsStore.getState().setClinicMode("network_clinic");
		useAppStore.getState().setSelectedWorkspaceRole("owner");
		useAppStore.getState().setActiveClinicId(null);

		const wrap = (el: React.ReactElement) => (
			<QueryClientProvider client={queryClient}>{el}</QueryClientProvider>
		);

		const cases = [
			{ tz: "Asia/Vladivostok", expectedDate: "01.01.2027", expectedTime: "08:30", wrongDate: "31.12.2026" },
			{ tz: "Europe/Samara", expectedDate: "01.01.2027", expectedTime: "02:30", wrongDate: "31.12.2026" },
			{ tz: "UTC", expectedDate: "31.12.2026", expectedTime: "22:30", wrongDate: "01.01.2027" },
		] as const;

		for (const c of cases) {
			assert.equal(formatClinicDate(MIDNIGHT_ISO, { timeZone: c.tz }), c.expectedDate);
			assert.equal(formatClinicDateTime(MIDNIGHT_ISO, { timeZone: c.tz }), `${c.expectedDate} ${c.expectedTime}`);

			// HQ mode ("Все филиалы"): activeBranchTimezone is null -> falls back to org dashboard timezone, then draft, never UTC shift
			assert.equal(
				resolveActiveBranchTimeZone({
					activeBranchTimezone: null,
					dashboardProfileTimezone: c.tz,
					draftProfileTimezone: "Europe/Moscow",
				}),
				c.tz,
			);
			assert.equal(
				resolveActiveBranchTimeZone({
					activeBranchTimezone: null,
					dashboardProfileTimezone: null,
					draftProfileTimezone: c.tz,
				}),
				c.tz,
			);
			assert.equal(
				resolveActiveBranchTimeZone({
					explicitTimezone: "Asia/Vladivostok",
					activeBranchTimezone: "Europe/Moscow",
					dashboardProfileTimezone: "UTC",
				}),
				"Asia/Vladivostok",
			);
			// Branch timezone takes precedence over org timezone when a specific branch is active
			assert.equal(
				resolveActiveBranchTimeZone({
					activeBranchTimezone: c.tz,
					dashboardProfileTimezone: "Europe/Moscow",
				}),
				c.tz,
			);

			const clearingHtml = renderToStaticMarkup(
				wrap(<InterBranchClearingPanel forceVisible clinicTimezone={c.tz} />),
			);
			const transfersHtml = renderToStaticMarkup(
				wrap(<NetworkStockTransfersTab inventoryItems={[]} clinicTimezone={c.tz} />),
			);
			const consentsHtml = renderToStaticMarkup(
				wrap(<CrossOrgEmrConsentsCard patientId="pat-122" forceVisible clinicTimezone={c.tz} />),
			);

			assert.ok(clearingHtml.includes(`${c.expectedDate} ${c.expectedTime}`), `clearing ${c.tz}: missing ${c.expectedDate} ${c.expectedTime}`);
			assert.equal(clearingHtml.includes(c.wrongDate), false, `clearing ${c.tz}: leaked ${c.wrongDate}`);

			assert.ok(transfersHtml.includes(`Годен до: ${c.expectedDate}`), `transfers ${c.tz}: missing Годен до: ${c.expectedDate}`);
			assert.equal(transfersHtml.includes("2026-12-31"), false, `transfers ${c.tz}: leaked UTC slice 2026-12-31`);
			assert.equal(transfersHtml.includes(c.wrongDate), false, `transfers ${c.tz}: leaked ${c.wrongDate}`);

			assert.ok(consentsHtml.includes(`Выдано: ${c.expectedDate}`), `consents ${c.tz}: missing Выдано: ${c.expectedDate}`);
			assert.equal(consentsHtml.includes(c.wrongDate), false, `consents ${c.tz}: leaked ${c.wrongDate}`);
		}

		// Without explicit prop or active branch, SSR still uses org timezone (Zustand getInitialState() Europe/Moscow -> 01.01.2027 01:30, NOT UTC 31.12.2026 22:30)
		const hqDefaultClearing = renderToStaticMarkup(wrap(<InterBranchClearingPanel forceVisible />));
		assert.ok(hqDefaultClearing.includes("01.01.2027 01:30"), "HQ default must use org timezone Europe/Moscow, not UTC");
		assert.equal(hqDefaultClearing.includes("31.12.2026 22:30"), false);
		const hqDefaultConsents = renderToStaticMarkup(wrap(<CrossOrgEmrConsentsCard patientId="pat-122" forceVisible />));
		assert.ok(hqDefaultConsents.includes("Выдано: 01.01.2027"), "HQ default consents must use org timezone, not UTC");
		assert.equal(hqDefaultConsents.includes("31.12.2026"), false);
	});

	it("3. Orthodontics darkroom components & CSS use immutable --palette-graphite-* / --palette-teal-* tokens with 11-theme AA", () => {
		const root = postcss.parse(
			readFileSync(path.join(WEB_SRC, "components/orthodontics/styles/orthodonticsStudio.css"), "utf8"),
			{ from: "components/orthodontics/styles/orthodonticsStudio.css" },
		);
		let foundDarkroomBlock = false;
		root.walkRules(".ortho-darkroom-tokens", (rule) => {
			foundDarkroomBlock = true;
			rule.walkDecls((decl) => {
				assert.equal(BANNED_DARKROOM_HEX_RE.test(decl.value), false, `Raw hex in .ortho-darkroom-tokens: ${decl.prop}: ${decl.value}`);
			});
		});
		assert.equal(foundDarkroomBlock, true);

		const renders: ReadonlyArray<readonly [string, string]> = [
			[
				"CephCollageStudioPanel",
				renderToStaticMarkup(
					<CephCollageStudioPanel patientId="pat-122" snaDeg={null} snbDeg={null} anbDeg={null} />,
				),
			],
			[
				"CephalometricCanvas",
				renderToStaticMarkup(
					<CephalometricCanvas darkroom imageUrl="https://example.local/trg.png" scaleMmPerPixel={0.125} />,
				),
			],
			[
				"OrthoPhotoTimelapseStudio",
				renderToStaticMarkup(<OrthoPhotoTimelapseStudio patientId="pat-122" />),
			],
			[
				"OrthodonticsTabsContent:photo_trg",
				renderToStaticMarkup(
					<OrthodonticsTabsContent
						activeTab="photo_trg"
						patientId="pat-122"
						patientName="Тестов Пациент"
						doctorName="Врач Тест"
						protocol={createDefaultOrthoProtocolState()}
						setProtocol={NOOP}
						selectedElasticSize="3/16 Medium"
						setSelectedElasticSize={NOOP}
						handleToggleAction={NOOP}
						handleSyncUpperToLower={NOOP}
						handleAdvanceAlignerStep={NOOP}
						handleTogglePhotoSlot={NOOP}
						handleCopyText={NOOP}
						soapSummary=""
						memoText=""
						onOpenPhotoModal={NOOP}
						onOpenCephModal={NOOP}
					/>,
				),
			],
		];

		for (const [name, html] of renders) {
			assert.equal(BANNED_DARKROOM_HEX_RE.test(html), false, `${name} emitted banned raw darkroom hex`);
			assert.equal(BANNED_SLATE_TEXT_RE.test(html), false, `${name} emitted legacy text-slate-100..400`);
			assert.equal(html.includes("hover:!text-white"), false, `${name} emitted hover:!text-white`);
			assert.ok(html.includes("var(--palette-graphite-950)"), `${name} must use --palette-graphite-950`);
			assert.ok(html.includes("var(--palette-graphite-100)"), `${name} must use --palette-graphite-100`);
		}

		for (const theme of ALL_11_THEMES) {
			const surfaces = [
				"--palette-graphite-950",
				"--palette-graphite-900",
				"--palette-graphite-850",
				"--palette-graphite-800",
				"--palette-graphite-750",
			] as const;
			for (const surf of surfaces) {
				const bg = tokenColor(surf, theme);
				for (const fgTok of ["--palette-graphite-100", "--palette-graphite-200", "--palette-graphite-300", "--palette-teal-300"] as const) {
					const ratio = contrastRatio(tokenColor(fgTok, theme), bg);
					assert.ok(ratio >= 4.5, `${theme}: ${fgTok} on ${surf} = ${ratio.toFixed(2)}:1 < 4.5:1`);
				}
			}
			const activeRatio = contrastRatio(tokenColor("--palette-teal-300", theme), tokenColor("--palette-teal-900", theme));
			assert.ok(activeRatio >= 4.5, `${theme}: --palette-teal-300 on --palette-teal-900 = ${activeRatio.toFixed(2)}:1 < 4.5:1`);
		}
	});

	it("4. Analytics, Copilot, CbctProblemReportModal & MarketingSourceCard drop raw alpha tints and bare --primary fg", () => {
		const htmlBundle = renderToStaticMarkup(
			<>
				<OnlineBookingFunnelView onlineSummary={SAMPLE_SUMMARY} selectedChannelName="Яндекс" />
				<AdminTelephonyCard
					comparison={SAMPLE_COMPARISON}
					adminFunnel={{
						incomingCallsCount: 40,
						answeredCallsCount: 36,
						bookedAppointmentsCount: 24,
						attendedCount: 20,
						revenueKopecks: 4_000_000 as Kopecks,
						avgCallDurationSeconds: 120,
					}}
				/>
				<OnlineSelfBookingCard comparison={SAMPLE_COMPARISON} onlineSummary={SAMPLE_SUMMARY} />
				<ExecutiveAnalyticsKpiGrid data={SAMPLE_STUDIO_DATA} />
				<ExecutiveAnalyticsStudioHeader
					titleId="exec-122"
					period="month"
					onPeriodChange={NOOP}
					onClose={NOOP}
				/>
				<CopilotThinkingMessage
					message={{ id: "th-1", kind: "thinking", text: "Анализ", durationMs: 1200, streaming: false }}
				/>
				<CbctProblemReportModal open onClose={NOOP} initialCaptureFrame />
				<MarketingSourceCard metric={SAMPLE_CHANNEL_METRIC} />
			</>,
		);

		assert.equal(BANNED_LOW_TINT_RE.test(htmlBundle), false, "Must not render raw bg-[var(--teal|primary)]/5..20 tints");
		assert.equal(htmlBundle.includes("bg-[var(--teal-surface)]"), true);
		const marketingOnly = renderToStaticMarkup(<MarketingSourceCard metric={SAMPLE_CHANNEL_METRIC} />);
		assert.equal(marketingOnly.includes("text-[var(--primary)]"), false);
		assert.equal(marketingOnly.includes("text-[var(--primary-text)]"), true);

		for (const theme of ALL_11_THEMES) {
			const tint = tokenColor("--teal-surface", theme);
			for (const backdropTok of SOLID_BACKDROPS) {
				const bg = alphaOver(tint, tokenColor(backdropTok, theme));
				for (const fgTok of ["--teal-text", "--primary-text"] as const) {
					const ratio = contrastRatio(tokenColor(fgTok, theme), bg);
					assert.ok(ratio >= 4.5, `${theme}: ${fgTok} on --teal-surface over ${backdropTok} = ${ratio.toFixed(2)}:1`);
				}
			}
		}
	});

	it("5. Copy hygiene: zero Арбат, clean {address} handling, zero '...' in chat loaders and QuickExpenseModal", () => {
		for (const tmpl of OMNICHANNEL_TEMPLATES) {
			assert.equal(tmpl.text.includes("Арбат"), false, `Template ${tmpl.id} still contains Арбат`);
		}
		const parking = OMNICHANNEL_TEMPLATES.find((t) => t.id === "clinic_parking");
		assert.ok(parking);
		const withAddress = applyTemplateVariables(parking.text, { name: "Анна", address: "пр. Ленина, 10" });
		assert.ok(withAddress.includes("Адрес клиники: пр. Ленина, 10."));
		assert.equal(withAddress.includes("{address}"), false);
		const withoutAddress = applyTemplateVariables(parking.text, {});
		assert.equal(withoutAddress.includes("{address}"), false);
		assert.equal(withoutAddress.includes("Адрес клиники:"), false);
		assert.equal(withoutAddress.includes("  "), false);

		const waHtml = renderToStaticMarkup(
			<WhatsAppMessageList
				messages={[]}
				isLoading
				searchQuery=""
				effectiveName="Анна"
				quickTemplates={[]}
				onApplyTemplate={NOOP}
				onClearSearch={NOOP}
				messagesEndRef={{ current: null }}
			/>,
		);
		assert.ok(waHtml.includes("Загружаем переписку"));
		assert.equal(waHtml.includes("Загрузка переписки..."), false);

		const opHtml = renderToStaticMarkup(
			<OperatorMessageStream
				activeConv={{
					key: "k-122",
					channel: "whatsapp",
					senderId: "79990001122",
					senderName: "Анна",
					patientId: "p-122",
					patientName: "Тестова Анна",
					phone: "+79990001122",
					lastMessage: "Добрый день",
					lastMessageAt: MIDNIGHT_ISO,
					lastMessageDirection: "inbound",
					isIntercepted: false,
					unreadCount: 0,
				}}
				messages={[]}
				isLoadingMessages
				operatorName="Оператор"
				messagesEndRef={{ current: null }}
				onCloseMobileThread={NOOP}
				onOpenQuickBooking={NOOP}
				onOpenLinkPatient={NOOP}
				onTakeover={NOOP}
				onRelease={NOOP}
			/>,
		);
		assert.ok(opHtml.includes("Загружаем сообщения"));
		assert.equal(opHtml.includes("Загрузка сообщений..."), false);

		const expenseHtml = renderToStaticMarkup(
			<AppLogicProvider value={{ dashboard: { clinicSettings: { profile: { timezone: "Europe/Moscow" } } } }}>
				<QuickExpenseModal isOpen onClose={NOOP} />
			</AppLogicProvider>,
		);
		assert.ok(expenseHtml.includes("Например: перчатки нитриловые, счёт за апрель"));
		assert.equal(expenseHtml.includes("Краткое описание закупки или счета..."), false);
	});

	it("6. Negative guards prove legacy patterns fail rules/contrast/timezone checks", () => {
		assert.equal(BANNED_DARKROOM_HEX_RE.test("bg-[#0b1218]"), true);
		assert.equal(BANNED_DARKROOM_HEX_RE.test("border-[#1f2c3a]"), true);
		assert.equal(BANNED_SLATE_TEXT_RE.test("text-slate-300"), true);
		assert.equal(BANNED_LOW_TINT_RE.test("bg-[var(--teal)]/10"), true);
		assert.equal(BANNED_LOW_TINT_RE.test("hover:bg-[var(--primary)]/5"), true);
		assert.notEqual(MIDNIGHT_ISO.slice(0, 10), "2027-01-01", "UTC slice shifts Vladivostok/Samara date backward");
		for (const theme of ["light", "calm_teal", "sakura"] as const) {
			const p = tokenColor("--primary", theme);
			const badBg = alphaOver([p[0], p[1], p[2], 0.15], tokenColor("--paper-soft", theme));
			assert.ok(contrastRatio(tokenColor("--primary-text", theme), badBg) < 4.5, `Expected 15% tint failure in ${theme}`);
		}
		assert.ok(contrastRatio(tokenColor("--primary", "dark"), tokenColor("--paper", "dark")) < 4.5);
	});
});
