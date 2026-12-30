import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { Kopecks } from "@dental/shared";
import { CuratorQueueFiltersBar } from "../curatorModules/CuratorQueueFiltersBar";
import { DoctorPayrollTable } from "../DoctorPayrollTable";
import { ExecutiveDailyRisksStrip } from "../ExecutiveDailyRisksStrip";
import { LostPatientCard } from "../LostPatientCard";
import { LostPatientOfferFooter } from "../lostPatientsModules/LostPatientOfferFooter";
import { LostPatientsKpiGrid } from "../lostPatientsModules/LostPatientsKpiGrid";
import { LostPatientsRiskList } from "../lostPatientsModules/LostPatientsRiskList";
import { AdminTelephonyCard } from "../onlineBookingModules/AdminTelephonyCard";
import { OnlineBookingChannelIcon } from "../onlineBookingModules/OnlineBookingChannelIcon";
import { OnlineBookingChannelsTable } from "../OnlineBookingChannelsTable";
import { OnlineBookingFunnelView } from "../OnlineBookingFunnelView";
import { OnlineBookingKpiCards } from "../onlineBookingModules/OnlineBookingKpiCards";
import { OnlineSelfBookingCard } from "../onlineBookingModules/OnlineSelfBookingCard";
import { ExecutiveAnalyticsKpiGrid } from "../studio/ExecutiveAnalyticsKpiGrid";
import { ExecutiveAnalyticsStudioHeader } from "../studio/ExecutiveAnalyticsStudioHeader";
import type { ClinicAnalyticsSSOT } from "../analyticsCatalogData";
import type {
	OnlineBookingComparisonData,
	OnlineBookingSummary,
	SelfBookingChannelMetric,
} from "../onlineBookingModules/onlineBookingTypes";

function hexToLuminance(hex: string): number {
	const clean = hex.replace("#", "").trim();
	const n = clean.length === 3
		? clean.split("").map((c) => c + c).join("")
		: clean;
	const r = Number.parseInt(n.slice(0, 2), 16) / 255;
	const g = Number.parseInt(n.slice(2, 4), 16) / 255;
	const b = Number.parseInt(n.slice(4, 6), 16) / 255;
	const toLinear = (c: number) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
	return 0.2126 * toLinear(r) + 0.7152 * toLinear(g) + 0.0722 * toLinear(b);
}

function contrastRatio(hexA: string, hexB: string): number {
	const l1 = hexToLuminance(hexA);
	const l2 = hexToLuminance(hexB);
	const hi = Math.max(l1, l2);
	const lo = Math.min(l1, l2);
	return (hi + 0.05) / (lo + 0.05);
}

const SAMPLE_ONLINE_SUMMARY: OnlineBookingSummary = {
	totalViews: 1200,
	totalSlotSelected: 400,
	totalBookings: 120,
	totalAttended: 100,
	totalNoShow: 10,
	totalPaid: 95,
	totalRevenueKopecks: 15_000_000 as Kopecks,
	totalSpentKopecks: 3_000_000 as Kopecks,
	conversionRatePercent: 10.0,
	attendanceRatePercent: 83.3,
	noShowRatePercent: 8.3,
	avgCheckKopecks: 157_895 as Kopecks,
	romiPercent: 400,
};

const SAMPLE_COMPARISON: OnlineBookingComparisonData = {
	grandTotalBookings: 240,
	onlineSharePercent: 50,
	adminSharePercent: 50,
	onlineAttendancePercent: 83,
	adminAttendancePercent: 85,
	savedHours: 14,
};

const SAMPLE_CHANNEL: SelfBookingChannelMetric = {
	key: "yandex",
	nameRu: "Яндекс Карты",
	categoryRu: "Карты",
	iconType: "yandex",
	viewsCount: 600,
	slotSelectedCount: 180,
	bookingsCount: 60,
	attendedCount: 52,
	noShowCount: 4,
	paidCount: 50,
	revenueKopecks: 7_500_000 as Kopecks,
	spentKopecks: 1_500_000 as Kopecks,
};

const SAMPLE_STUDIO_DATA: ClinicAnalyticsSSOT = {
	period: "month",
	periodLabel: "Месяц",
	revenueKopecks: 50_000_000 as Kopecks,
	revenueFormatted: "500 000 ₽",
	averageCheckKopecks: 500_000 as Kopecks,
	averageCheckFormatted: "5 000 ₽",
	totalChairsCount: 3,
	occupiedMinutes: 3600,
	availableMinutes: 4800,
	chairOccupancyPercent: 75,
	chairOccupancyStatus: "optimal",
	completedVisitsCount: 100,
	noShowVisitsCount: 5,
	rebookingRatePercent: 72,
	rebookingStatus: "healthy",
	paymentBreakdown: {
		totalKopecks: 50_000_000 as Kopecks,
		methods: [
			{ id: "card", label: "Карта", kopecks: 30_000_000 as Kopecks, formatted: "300 000 ₽", sharePercent: 60, count: 60 },
			{ id: "cash", label: "Наличные", kopecks: 20_000_000 as Kopecks, formatted: "200 000 ₽", sharePercent: 40, count: 40 },
		],
	},
	dailyDynamics: [],
	doctorRanking: [],
	chairBreakdown: [],
};

describe("Batch83 Analytics WCAG AA text tokens & Primary CTA preservation", () => {
	it("1. verifies --primary-text and --teal-text meet WCAG AA (>=4.5:1) against --paper across all themes in 01-tokens.css", () => {
		const cssPath = path.resolve(process.cwd(), "apps/web/src/styles/layers/01-tokens.css");
		const css = fs.readFileSync(cssPath, "utf8");
		const blockRe = /(:root(?:\[data-theme="([^"]+)"\])?[^{]*)\{([^}]*)\}/g;
		let checked = 0;
		for (const match of css.matchAll(blockRe)) {
			const themeName = match[2] || "root";
			const body = match[3] ?? "";
			const paper = /--paper:\s*(#[0-9a-fA-F]{3,6})/.exec(body)?.[1];
			const primaryText = /--primary-text:\s*(#[0-9a-fA-F]{3,6})/.exec(body)?.[1];
			const tealText = /--teal-text:\s*(#[0-9a-fA-F]{3,6})/.exec(body)?.[1];
			if (!paper || !primaryText || !tealText) continue;
			checked += 1;
			const pRatio = contrastRatio(primaryText, paper);
			const tRatio = contrastRatio(tealText, paper);
			assert.ok(pRatio >= 4.5, `${themeName}: --primary-text ${primaryText} on ${paper} = ${pRatio.toFixed(2)}:1 < 4.5`);
			assert.ok(tRatio >= 4.5, `${themeName}: --teal-text ${tealText} on ${paper} = ${tRatio.toFixed(2)}:1 < 4.5`);
		}
		assert.ok(checked >= 10, `Expected >= 10 theme blocks checked, got ${checked}`);
	});

	it("2. renders analytics components with primary-text / teal-text and zero raw text-[var(--primary)] or text-[var(--teal)]", () => {
		const patient = {
			id: "pat-1",
			patientName: "Иванова Анна",
			phone: "+79991234567",
			daysSinceLastVisit: 210,
			lastTreatmentCategory: "sanitation" as const,
		};

		const html = renderToStaticMarkup(
			React.createElement(
				React.Fragment,
				null,
				React.createElement(LostPatientCard, {
					patient,
					isOpenMenu: false,
					onToggleMenu: () => undefined,
					onOpenCard: () => undefined,
					onGenerateOffer: () => undefined,
				}),
				React.createElement(LostPatientsKpiGrid, {
					kpis: {
						totalRiskPatients: 4,
						due6mCount: 2,
						overdue12mCount: 1,
						critical24mCount: 1,
						sanRecall6m: 70,
						implRecall12m: 65,
						estimatedRecallRevenueKopecks: 2_000_000 as Kopecks,
					},
				}),
				React.createElement(LostPatientsRiskList, {
					loading: true,
					error: null,
					filteredPatients: [],
					openMenuPatientId: null,
					onToggleMenu: () => undefined,
					onOpenCard: () => undefined,
					onGenerateOffer: () => undefined,
				}),
				React.createElement(OnlineBookingFunnelView, {
					onlineSummary: SAMPLE_ONLINE_SUMMARY,
					selectedChannelName: "Яндекс Карты",
				}),
				React.createElement(OnlineBookingChannelsTable, {
					channels: [SAMPLE_CHANNEL],
					selectedChannelKey: "all",
					onSelectChannelKey: () => undefined,
					savedHours: 14,
					onlineSummary: SAMPLE_ONLINE_SUMMARY,
				}),
				React.createElement(OnlineBookingKpiCards, {
					onlineSummary: SAMPLE_ONLINE_SUMMARY,
					comparison: SAMPLE_COMPARISON,
				}),
				React.createElement(AdminTelephonyCard, {
					comparison: SAMPLE_COMPARISON,
					adminFunnel: {
						incomingCallsCount: 100,
						answeredCallsCount: 90,
						bookedAppointmentsCount: 60,
						attendedCount: 50,
						revenueKopecks: 10_000_000 as Kopecks,
						avgCallDurationSeconds: 150,
					},
				}),
				React.createElement(OnlineSelfBookingCard, {
					comparison: SAMPLE_COMPARISON,
					onlineSummary: SAMPLE_ONLINE_SUMMARY,
				}),
				React.createElement(OnlineBookingChannelIcon, { type: "tg" }),
				React.createElement(DoctorPayrollTable, {
					rows: [
						{
							doctorId: "doc-1",
							doctorName: "Врач Тестов",
							specialty: "Терапия",
							appointmentsCompleted: 10,
							servicesRenderedRub: 10000,
							servicesRenderedKopecks: 1_000_000,
							materialsCostRub: 1000,
							materialsCostKopecks: 100_000,
							netRevenueRub: 9000,
							netRevenueKopecks: 900_000,
							commissionPercent: 30,
							payoutRub: 2700,
							payoutKopecks: 270_000,
						},
					],
					loading: false,
					onOpenStudio: () => undefined,
				}),
				React.createElement(ExecutiveDailyRisksStrip, {
					workspaceRole: "owner",
					isSoloDoctor: false,
					onOpenFraudAudit: () => undefined,
					initialAlerts: [
						{
							id: "a1",
							ruleCode: "large_discount",
							severity: "warning",
							status: "open",
							exposureKopecks: 50_000,
							title: "Скидка 25%",
							description: "Проверка скидки",
							createdAt: "2026-12-29T10:00:00.000Z",
						},
					],
				}),
				React.createElement(ExecutiveAnalyticsStudioHeader, {
					titleId: "studio-title",
					period: "month",
					onPeriodChange: () => undefined,
					onClose: () => undefined,
				}),
			),
		);

		assert.equal(html.includes("text-[var(--primary)]"), false, "Must not render raw text-[var(--primary)]");
		assert.equal(html.includes("text-[var(--teal)]"), false, "Must not render raw text-[var(--teal)]");
		assert.equal(html.includes("text-[var(--primary-text)]"), true);
		assert.equal(html.includes("text-[var(--teal-text)]"), true);
	});

	it("3. preserves Primary CTA bg-[var(--primary)] text-[var(--primary-fg)], progress fill bg-[var(--primary)], and active filter border", () => {
		const footerHtml = renderToStaticMarkup(
			React.createElement(LostPatientOfferFooter, {
				patient: {
					id: "pat-1",
					patientName: "Иванова Анна",
					phone: "+79991234567",
					daysSinceLastVisit: 200,
					lastTreatmentCategory: "sanitation",
				},
				activeOffer: {
					headline: "Приглашение",
					messageText: "Ждём вас на осмотр",
					discountLabel: "10%",
					recommendedService: "Профгигиена",
				},
				copiedText: true,
				onCopy: () => undefined,
				onClose: () => undefined,
			}),
		);
		assert.equal(footerHtml.includes("bg-[var(--primary)] text-[var(--primary-fg)]"), true, "Primary CTA must use bg-[var(--primary)] text-[var(--primary-fg)]");
		assert.equal(footerHtml.includes("text-white"), false, "Primary CTA must not hardcode text-white");
		assert.equal(footerHtml.includes("text-[var(--primary)]"), false);
		assert.equal(footerHtml.includes("text-[var(--primary-text)]"), true);

		const kpiHtml = renderToStaticMarkup(
			React.createElement(ExecutiveAnalyticsKpiGrid, { data: SAMPLE_STUDIO_DATA }),
		);
		assert.equal(kpiHtml.includes("bg-[var(--primary)]"), true, "Progress bar fill must keep bg-[var(--primary)]");
		assert.equal(kpiHtml.includes("text-[var(--primary)]"), false);
		assert.equal(kpiHtml.includes("text-[var(--primary-text)]"), true);

		const filterHtml = renderToStaticMarkup(
			React.createElement(CuratorQueueFiltersBar, {
				searchQuery: "",
				onSearchChange: () => undefined,
				selectedPriceRange: "all",
				onSelectPriceRange: () => undefined,
				onlyAttentionFlags: true,
				onToggleAttentionFlags: () => undefined,
				sortBy: "priority",
				onSortChange: () => undefined,
			}),
		);
		assert.equal(filterHtml.includes("border-[var(--primary)]"), true);
		assert.equal(filterHtml.includes("text-[var(--primary-text)]"), true);
		assert.equal(filterHtml.includes("text-[var(--primary)]"), false);
	});

	it("4. Batch91: OnlineSelfBookingCard uses semantic teal tokens and AdminTelephonyCard uses correct ё", () => {
		const selfBookingHtml = renderToStaticMarkup(
			React.createElement(OnlineSelfBookingCard, {
				comparison: SAMPLE_COMPARISON,
				onlineSummary: SAMPLE_ONLINE_SUMMARY,
			}),
		);
		assert.equal(selfBookingHtml.includes("teal-500"), false);
		assert.equal(selfBookingHtml.includes("border-[var(--teal)]/30"), true);
		assert.equal(selfBookingHtml.includes("bg-[var(--teal-surface)]"), true);
		assert.equal(selfBookingHtml.includes("bg-[var(--teal)]/10"), false);
		assert.equal(selfBookingHtml.includes("bg-[var(--teal)]/15"), false);

		// Strict 11-theme WCAG 2.1 AA proof for --teal-text / --primary-text over --teal-surface and --teal-soft
		const tokensCss = fs.readFileSync(
			path.resolve(process.cwd(), "apps/web/src/styles/layers/01-tokens.css"),
			"utf8",
		);
		const parseRgba = (raw: string): [number, number, number, number] => {
			const trimmed = raw.trim();
			const hex = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(trimmed);
			if (hex?.[1]) {
				const d = hex[1].length === 3 ? [...hex[1]].map((c) => c + c).join("") : hex[1];
				return [
					Number.parseInt(d.slice(0, 2), 16),
					Number.parseInt(d.slice(2, 4), 16),
					Number.parseInt(d.slice(4, 6), 16),
					1,
				];
			}
			const rgb = /^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)(?:[\s,/]+([\d.]+))?\s*\)$/i.exec(trimmed);
			assert.ok(rgb, `Unsupported color: ${raw}`);
			return [Number(rgb[1]), Number(rgb[2]), Number(rgb[3]), rgb[4] === undefined ? 1 : Number(rgb[4])];
		};
		const toHex = ([r, g, b]: [number, number, number, number]) =>
			`#${[r, g, b].map((c) => Math.round(c).toString(16).padStart(2, "0")).join("")}`;
		const blend = (top: [number, number, number, number], bot: [number, number, number, number]): [number, number, number, number] => [
			top[3] * top[0] + (1 - top[3]) * bot[0],
			top[3] * top[1] + (1 - top[3]) * bot[1],
			top[3] * top[2] + (1 - top[3]) * bot[2],
			1,
		];
		const themeRe = /:root\[data-theme="([^"]+)"\][^{]*\{([^}]*)\}/g;
		let checkedTints = 0;
		for (const m of tokensCss.matchAll(themeRe)) {
			const theme = m[1] ?? "";
			const body = m[2] ?? "";
			const paper = /--paper:\s*([^;]+);/.exec(body)?.[1];
			const paperSoft = /--paper-soft:\s*([^;]+);/.exec(body)?.[1];
			const tealText = /--teal-text:\s*([^;]+);/.exec(body)?.[1];
			const primaryText = /--primary-text:\s*([^;]+);/.exec(body)?.[1];
			const tealSurface = /--teal-surface:\s*([^;]+);/.exec(body)?.[1];
			const tealSoft = /--teal-soft:\s*([^;]+);/.exec(body)?.[1];
			if (!paper || !paperSoft || !tealText || !primaryText || !tealSurface || !tealSoft) continue;
			checkedTints += 1;
			for (const bgToken of [
				{ name: "--teal-surface", raw: tealSurface },
				{ name: "--teal-soft", raw: tealSoft },
			]) {
				const rawBg = parseRgba(bgToken.raw);
				const bases = rawBg[3] < 1 ? [parseRgba(paper), parseRgba(paperSoft)] : [rawBg];
				for (const base of bases) {
					const compHex = toHex(rawBg[3] < 1 ? blend(rawBg, base) : rawBg);
					for (const [fgName, fgRaw] of [
						["--teal-text", tealText],
						["--primary-text", primaryText],
					] as const) {
						const ratio = contrastRatio(toHex(parseRgba(fgRaw)), compHex);
						assert.ok(
							ratio >= 4.5,
							`${theme}: ${fgName} (${fgRaw}) on ${bgToken.name} (${compHex}) = ${ratio.toFixed(2)}:1 < 4.5:1`,
						);
					}
				}
			}
		}
		assert.ok(checkedTints >= 11, `Expected >=11 themes checked for teal tints, got ${checkedTints}`);

		const telephonyHtml = renderToStaticMarkup(
			React.createElement(AdminTelephonyCard, {
				comparison: SAMPLE_COMPARISON,
				adminFunnel: {
					incomingCallsCount: 100,
					answeredCallsCount: 90,
					bookedAppointmentsCount: 60,
					attendedCount: 50,
					revenueKopecks: 10_000_000 as Kopecks,
					avgCallDurationSeconds: 150,
				},
			}),
		);
		assert.equal(telephonyHtml.includes("Записей на приём:"), true);
		assert.equal(telephonyHtml.includes("Записей на прием:"), false);
	});
});
