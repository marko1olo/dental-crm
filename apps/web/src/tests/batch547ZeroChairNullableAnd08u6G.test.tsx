/**
 * @file apps/web/src/tests/batch547ZeroChairNullableAnd08u6G.test.tsx
 * @description 6G regression suite for Batch547:
 *   1. `fetchManagerialPnl` Zod schema accepts 0-chair `null` fields and rejects invalid strings.
 *   2. `PnlIndirectCostsSection` renders "—" (never 0%/0 ₽/null%/NaN) for 0 active chairs.
 *   3. `NetworkHqDashboardTab` renders "—" for `utilizationBps: null` (desktop + mobile) and percentage when numeric.
 *   4. `fetchClinicAnalyticsSSOT`, `ExecutiveAnalyticsKpiGrid`, CSV & PDF exporters preserve 0 chairs / null occupancy.
 *   5. `ContextualScreenHint`, `WelcomeSlideshowModal`, `knowledgeArticlesData` remove jargon/RF INN tags.
 *   6. `DemoModeBanner` and `Omnibar` do NOT equate `one_chair` with `solo_doctor` (08U).
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { QueryClientProvider } from "@tanstack/react-query";
import { calculateManagerialPnl } from "@dental/shared";
import {
	createEmptyAnalyticsState,
	exportAnalyticsToCsv,
	fetchClinicAnalyticsSSOT,
} from "../components/analytics/analyticsCatalogData.js";
import { ExecutiveAnalyticsKpiGrid } from "../components/analytics/studio/ExecutiveAnalyticsKpiGrid.js";
import { DemoModeBanner } from "../components/demo/DemoModeBanner.js";
import { PnlIndirectCostsSection } from "../components/finance/pnl/dashboardModules/PnlIndirectCostsSection.js";
import { exportExecutiveAnalyticsPdf } from "../components/finance/shared/financialReportPdfExporter.js";
import { getKnowledgeArticleById } from "../components/help/knowledgeArticlesData.js";
import { CONTEXTUAL_SCREEN_HINTS } from "../components/onboarding/ContextualScreenHint.js";
import { getWelcomeSlidesForRole } from "../components/onboarding/WelcomeSlideshowModal.js";
import { Omnibar } from "../components/Omnibar.js";
import {
	NetworkHqDashboardTab,
	defaultPeriodBounds,
} from "../features/network-hq/NetworkHqDashboardTab.js";
import { networkConsolidatedPnlResponseSchema } from "../features/network-hq/networkHqSchemas.js";
import { fetchManagerialPnl } from "../lib/managerialPnlApi.js";
import { clinicQueryKeys, resolveActiveClinicQueryOrgId } from "../lib/query/clinicQueryKeys.js";
import { denteQueryClient } from "../lib/queryClient.js";
import { useWorkspaceProfileStore } from "../hooks/useWorkspaceProfile.js";
import { useAppStore } from "../store/appStore.js";
import { useSettingsStore } from "../store/settingsStore.js";

function cleanHtml(html: string): string {
	return html.replace(/<!--.*?-->/g, "").replace(/\u00a0/g, " ").replace(/\s+/g, " ");
}

function captureDownloadedBytes(run: () => void): Uint8Array[] {
	const chunksList: Uint8Array[] = [];
	const prevDocDesc = Object.getOwnPropertyDescriptor(globalThis, "document");
	const prevBlob = globalThis.Blob;
	const prevCreate = URL.createObjectURL;
	const prevRevoke = URL.revokeObjectURL;
	const blobMap = new Map<string, Uint8Array>();
	let seq = 0;

	class TestBlob extends prevBlob {
		readonly rawBytes: Uint8Array;
		constructor(parts: BlobPart[] = [], opts?: BlobPropertyBag) {
			super(parts, opts);
			const chunks: Uint8Array[] = [];
			for (const p of parts) {
				if (p instanceof ArrayBuffer) chunks.push(new Uint8Array(p));
				else if (ArrayBuffer.isView(p)) chunks.push(new Uint8Array(p.buffer, p.byteOffset, p.byteLength));
				else chunks.push(new TextEncoder().encode(String(p)));
			}
			const total = chunks.reduce((acc, c) => acc + c.byteLength, 0);
			const merged = new Uint8Array(total);
			let off = 0;
			for (const c of chunks) {
				merged.set(c, off);
				off += c.byteLength;
			}
			this.rawBytes = merged;
		}
	}

	const fakeBody = { appendChild: () => {}, removeChild: () => {} };
	Object.defineProperty(globalThis, "Blob", { configurable: true, writable: true, value: TestBlob });
	Object.defineProperty(globalThis, "document", {
		configurable: true,
		writable: true,
		value: {
			body: fakeBody,
			createElement: () => {
				let href = "";
				return {
					parentNode: fakeBody,
					get href() {
						return href;
					},
					set href(v: string) {
						href = v;
					},
					setAttribute: (name: string, value: string) => {
						if (name === "href") href = value;
					},
					click: () => {
						const found = blobMap.get(href);
						if (found) chunksList.push(found);
					},
				};
			},
		},
	});
	URL.createObjectURL = (blob: Blob | MediaSource) => {
		seq += 1;
		const url = `blob:b547-${seq}`;
		if (blob instanceof TestBlob) blobMap.set(url, blob.rawBytes);
		return url;
	};
	URL.revokeObjectURL = () => {};
	try {
		run();
		return chunksList;
	} finally {
		Object.defineProperty(globalThis, "Blob", { configurable: true, writable: true, value: prevBlob });
		if (prevDocDesc) Object.defineProperty(globalThis, "document", prevDocDesc);
		else Reflect.deleteProperty(globalThis, "document");
		URL.createObjectURL = prevCreate;
		URL.revokeObjectURL = prevRevoke;
	}
}

describe("Batch547 — 0-chair nullable UI consumers, 08U & jargon tails (6G)", () => {
	it("1. fetchManagerialPnl accepts 0-chair null chairEconomics and rejects malformed types", async () => {
		const zeroChairReport = calculateManagerialPnl({
			period: { from: "2026-12-01", to: "2026-12-31" },
			payments: [],
			expenses: [{ reasonId: 12, amountRub: 50000 }],
			chairEconomics: { activeChairsCount: 0, chairs: [] },
		});
		assert.equal(zeroChairReport.chairEconomics.chairOccupancyRatePct, null);
		assert.equal(zeroChairReport.chairEconomics.costPerAvailableChairHourRub, null);
		assert.equal(zeroChairReport.chairEconomics.costPerOccupiedChairHourRub, null);
		assert.equal(zeroChairReport.chairEconomics.revenuePerChairRub, null);
		assert.equal(zeroChairReport.chairEconomics.profitPerChairRub, null);

		const prevFetch = globalThis.fetch;
		try {
			globalThis.fetch = async () =>
				new Response(JSON.stringify({ data: zeroChairReport }), {
					status: 200,
					headers: { "Content-Type": "application/json" },
				});
			const parsed = await fetchManagerialPnl({}, { from: "2026-12-01", to: "2026-12-31" });
			assert.equal(parsed.data.chairEconomics.chairOccupancyRatePct, null);
			assert.equal(parsed.data.chairEconomics.costPerAvailableChairHourRub, null);
			assert.equal(parsed.data.chairEconomics.revenuePerChairRub, null);
			assert.equal(parsed.data.chairEconomics.profitPerChairRub, null);

			// Invalid string type MUST still be rejected by Zod schema
			const badPayload = {
				data: {
					...zeroChairReport,
					chairEconomics: {
						...zeroChairReport.chairEconomics,
						chairOccupancyRatePct: "not-a-number",
					},
				},
			};
			globalThis.fetch = async () =>
				new Response(JSON.stringify(badPayload), {
					status: 200,
					headers: { "Content-Type": "application/json" },
				});
			await assert.rejects(() => fetchManagerialPnl({}, { from: "2026-12-01", to: "2026-12-31" }));
		} finally {
			globalThis.fetch = prevFetch;
		}
	});

	it("2. PnlIndirectCostsSection renders honest '—' for all 5 null chair KPIs and real values for active chairs", () => {
		const zeroReport = calculateManagerialPnl({
			period: { from: "2026-12-01", to: "2026-12-31" },
			payments: [],
			expenses: [{ reasonId: 12, amountRub: 50000 }],
			chairEconomics: { activeChairsCount: 0, chairs: [] },
		});
		const zeroHtml = cleanHtml(
			renderToStaticMarkup(React.createElement(PnlIndirectCostsSection, { report: zeroReport })),
		);
		const section5Start = zeroHtml.indexOf("5. Юнит-экономика стоматологических кресел");
		assert.ok(section5Start >= 0, "Expected Section 5 chair economics heading");
		const section5Html = zeroHtml.slice(section5Start);
		assert.equal(/null\s*%/i.test(zeroHtml), false);
		assert.equal(/\bNaN\b/.test(zeroHtml), false);
		assert.equal(section5Html.includes(">0%<"), false);
		assert.equal(section5Html.includes(">0 ₽<"), false);
		const dashMatches = section5Html.match(/<span[^>]*class="pnl-kpi-val font-mono tabular-nums text-\[var\(--ink-muted\)\]">—<\/span>/g) ?? [];
		assert.ok(dashMatches.length >= 5, `Expected at least 5 '—' spans for 0-chair KPIs, got ${dashMatches.length}`);

		const activeReport = calculateManagerialPnl({
			period: { from: "2026-12-01", to: "2026-12-31" },
			payments: [{ amountRub: 120000, department: "therapy" }],
			expenses: [{ reasonId: 12, amountRub: 40000 }],
			chairEconomics: { activeChairsCount: 2, occupiedHours: 100, operatingDays: 20, operatingHoursPerDay: 10 },
		});
		const activeHtml = cleanHtml(
			renderToStaticMarkup(React.createElement(PnlIndirectCostsSection, { report: activeReport })),
		);
		assert.ok(activeHtml.includes("25%"));
		assert.ok(activeHtml.includes("60 000 ₽"));
		assert.ok(activeHtml.includes("40 000 ₽"));
	});

	it("3. NetworkHqDashboardTab renders '—' when utilizationBps === null and formatted % when numeric", () => {
		const orgId = "01950000-0000-7000-8000-00000000b547";
		const clinicZero = "01950000-0000-7000-8000-00000000c001";
		const clinicActive = "01950000-0000-7000-8000-00000000c002";

		const pnlPayload = networkConsolidatedPnlResponseSchema.parse({
			ok: true,
			organizationId: orgId,
			hqTimezone: "Europe/Moscow",
			from: "2026-12-01",
			to: "2026-12-31",
			totals: {
				branchCount: 2,
				grossInflowKopecks: 500_000,
				refundTotalKopecks: 0,
				netRevenueKopecks: 500_000,
				operatingExpensesKopecks: 100_000,
				materialsCostKopecks: 50_000,
				labCostKopecks: 0,
				ebitdaKopecks: 350_000,
				netInterBranchClearingKopecks: 0,
				royaltyAccrualKopecks: 0,
			},
			branches: [
				{
					clinicId: clinicZero,
					clinicName: "Филиал Без Кресел",
					timezone: "Europe/Moscow",
					legalInn: null,
					periodStartDate: "2026-12-01",
					periodEndDate: "2026-12-31",
					grossInflowKopecks: 100_000,
					refundTotalKopecks: 0,
					netRevenueKopecks: 100_000,
					operatingExpensesKopecks: 20_000,
					materialsCostKopecks: 10_000,
					labCostKopecks: 0,
					clearingInflowKopecks: 0,
					clearingOutflowKopecks: 0,
					netClearingKopecks: 0,
					ebitdaKopecks: 70_000,
					revenueShareBps: 2000,
					activeChairsCount: 0,
					occupiedMinutes: 0,
					utilizationBps: null,
				},
				{
					clinicId: clinicActive,
					clinicName: "Филиал Два Кресла",
					timezone: "Europe/Moscow",
					legalInn: null,
					periodStartDate: "2026-12-01",
					periodEndDate: "2026-12-31",
					grossInflowKopecks: 400_000,
					refundTotalKopecks: 0,
					netRevenueKopecks: 400_000,
					operatingExpensesKopecks: 80_000,
					materialsCostKopecks: 40_000,
					labCostKopecks: 0,
					clearingInflowKopecks: 0,
					clearingOutflowKopecks: 0,
					netClearingKopecks: 0,
					ebitdaKopecks: 280_000,
					revenueShareBps: 8000,
					activeChairsCount: 2,
					occupiedMinutes: 300,
					utilizationBps: 7500,
				},
			],
		});

		const prevState = useAppStore.getState();
		const queryOrgId = resolveActiveClinicQueryOrgId();
		const { from, to } = defaultPeriodBounds();
		try {
			useAppStore.setState({
				selectedWorkspaceRole: "owner",
				activeClinicId: null,
				dashboard: {
					...prevState.dashboard,
					clinicSettings: {
						...prevState.dashboard?.clinicSettings,
						profile: {
							...prevState.dashboard?.clinicSettings?.profile,
							organizationId: orgId,
							mode: "network_clinic",
							timezone: "Europe/Moscow",
						},
					},
				} as typeof prevState.dashboard,
			});
			const effectiveOrgId = resolveActiveClinicQueryOrgId();
			denteQueryClient.setQueryData(clinicQueryKeys.network.branches(effectiveOrgId), [
				{ id: clinicZero, organizationId: orgId, name: "Филиал Без Кресел", timezone: "Europe/Moscow", chairCount: 0 },
				{ id: clinicActive, organizationId: orgId, name: "Филиал Два Кресла", timezone: "Europe/Moscow", chairCount: 2 },
			]);
			denteQueryClient.setQueryData(
				clinicQueryKeys.network.pnlConsolidated(effectiveOrgId, { clinicId: null, from, to }),
				pnlPayload,
			);

			const html = cleanHtml(
				renderToStaticMarkup(
					React.createElement(
						QueryClientProvider,
						{ client: denteQueryClient },
						React.createElement(NetworkHqDashboardTab),
					),
				),
			);
			assert.ok(html.includes("Филиал Без Кресел"));
			assert.ok(html.includes("Филиал Два Кресла"));
			assert.ok(html.includes("75.0%"));
			assert.ok(html.includes(">—<"));
			assert.equal(html.includes("null%"), false);
			assert.equal(html.includes(">0.0%<"), false);
		} finally {
			useAppStore.setState({
				selectedWorkspaceRole: prevState.selectedWorkspaceRole,
				activeClinicId: prevState.activeClinicId,
				dashboard: prevState.dashboard,
			});
			denteQueryClient.removeQueries({ queryKey: clinicQueryKeys.network.branches(queryOrgId) });
			denteQueryClient.clear();
		}
	});

	it("4. fetchClinicAnalyticsSSOT, ExecutiveAnalyticsKpiGrid, CSV & PDF preserve 0 chairs / null occupancy without fake 1 chair or 0%", async () => {
		const empty = createEmptyAnalyticsState("month");
		assert.equal(empty.totalChairsCount, 0);
		assert.equal(empty.chairOccupancyPercent, null);
		assert.equal(empty.chairOccupancyStatus, null);

		const kpiHtml = cleanHtml(
			renderToStaticMarkup(React.createElement(ExecutiveAnalyticsKpiGrid, { data: empty })),
		);
		assert.ok(kpiHtml.includes("Нет кресел"));
		assert.ok(kpiHtml.includes(">—<"));
		assert.equal(kpiHtml.includes("null%"), false);
		assert.equal(kpiHtml.includes("0 шт"), false);
		assert.equal(kpiHtml.includes(">0%<"), false);
		assert.ok(kpiHtml.includes("width:0%"));

		const csvBytes = captureDownloadedBytes(() => exportAnalyticsToCsv(empty, "Клиника Тест", "Europe/Moscow"));
		assert.equal(csvBytes.length, 1, "Expected CSV download bytes to be captured");
		const csvText = new TextDecoder("utf-8").decode(csvBytes[0] ?? new Uint8Array());
		assert.ok(csvText.length > 50, "Expected non-empty CSV payload");
		assert.ok(csvText.includes("Загрузка кресел (%),—") || csvText.includes("Загрузка кресел (%):,—"));
		assert.equal(csvText.includes("null"), false);

		const pdfBytes = captureDownloadedBytes(() => exportExecutiveAnalyticsPdf(empty, "Клиника Тест", "Europe/Moscow"));
		assert.equal(pdfBytes.length, 1, "Expected PDF download bytes to be captured");
		const pdfRaw = new TextDecoder("latin1").decode(pdfBytes[0] ?? new Uint8Array());
		assert.ok(pdfRaw.startsWith("%PDF-"), "Expected real PDF bytes starting with %PDF-");
		assert.equal(pdfRaw.includes("null%"), false);

		const prevFetch = globalThis.fetch;
		try {
			globalThis.fetch = async () =>
				new Response(
					JSON.stringify({
						data: {
							isEmpty: false,
							kpis: {
								totalRevenueKopecks: 150_000,
								totalCompletedVisits: 1,
								totalAppointments: 1,
								totalChairsCount: 0,
								chairOccupancyRatePercent: 0,
								totalOccupiedMinutes: 0,
								totalAvailableMinutes: 0,
							},
							topDoctors: [],
							topProcedures: [],
						},
					}),
					{ status: 200, headers: { "Content-Type": "application/json" } },
				);
			const fetched = await fetchClinicAnalyticsSSOT("month");
			assert.equal(fetched.totalChairsCount, 0);
			assert.equal(fetched.chairOccupancyPercent, null);
			assert.equal(fetched.chairOccupancyStatus, null);
		} finally {
			globalThis.fetch = prevFetch;
		}
	});

	it("5. ContextualScreenHint, WelcomeSlideshowModal & knowledgeArticlesData contain no 'Darkroom' or 'ИНН физлица'", () => {
		const imagingHint = CONTEXTUAL_SCREEN_HINTS.imaging;
		const financeHint = CONTEXTUAL_SCREEN_HINTS.finance;
		assert.ok(imagingHint);
		assert.ok(financeHint);
		assert.equal(imagingHint.body.includes("Darkroom"), false);
		assert.ok(imagingHint.body.includes("тёмном режиме просмотра"));
		assert.equal(financeHint.body.includes("ИНН"), false);

		const soloSlides = getWelcomeSlidesForRole("doctor", "solo_doctor");
		for (const slide of soloSlides) {
			assert.equal(/без\s+ИНН\s+физлица/i.test(slide.summary), false);
		}

		const cashboxArticle = getKnowledgeArticleById("cashbox");
		const serializedCashbox = JSON.stringify(cashboxArticle);
		assert.equal(/без\s+ИНН\s+физлица/i.test(serializedCashbox), false);
		assert.equal(/ИНН\s+у\s+физлица/i.test(serializedCashbox), false);
	});

	it("6. DemoModeBanner & Omnibar do NOT equate one_chair with solo_doctor (08U)", () => {
		const prevSettings = useSettingsStore.getState();
		const prevProfile = useWorkspaceProfileStore.getState();
		const prevApp = useAppStore.getState();
		const initSettings = useSettingsStore.getInitialState();
		const initProfile = useWorkspaceProfileStore.getInitialState();
		const initApp = useAppStore.getInitialState();
		const prevInitClinicMode = initSettings.clinicMode;
		const prevInitHasAnalytics = initProfile.hasAnalyticsModule;
		const prevInitOmnibarOpen = initApp.isOmnibarOpen;
		const prevInitRole = initApp.selectedWorkspaceRole;
		const prevInitDashboard = initApp.dashboard;
		const prevStorage = globalThis.localStorage;
		const prevWindowDesc = Object.getOwnPropertyDescriptor(globalThis, "window");
		const store = new Map<string, string>([["dente_demo_showcase", "true"]]);
		const fakeStorage = {
			getItem: (k: string) => store.get(k) ?? null,
			setItem: (k: string, v: string) => store.set(k, v),
			removeItem: (k: string) => store.delete(k),
			clear: () => store.clear(),
		};
		Object.defineProperty(globalThis, "localStorage", {
			configurable: true,
			writable: true,
			value: fakeStorage,
		});
		Object.defineProperty(globalThis, "window", {
			configurable: true,
			writable: true,
			value: {
				location: { search: "", hash: "", hostname: "localhost" },
				localStorage: fakeStorage,
				addEventListener: () => {},
				removeEventListener: () => {},
			},
		});
		try {
			// Zustand v5 closes over the internal initial-state object in renderToStaticMarkup;
			// update both setState() and the initial-state reference (restored in finally) per batch424 convention.
			(initSettings as { clinicMode: typeof initSettings.clinicMode }).clinicMode = "one_chair";
			useSettingsStore.setState({ clinicMode: "one_chair" });
			const bannerHtml = renderToStaticMarkup(React.createElement(DemoModeBanner));
			assert.match(bannerHtml, /data-testid="demo-scale-solo"[^>]*aria-pressed="false"/);
			assert.match(bannerHtml, /data-testid="demo-scale-clinic"[^>]*aria-pressed="true"/);

			(initSettings as { clinicMode: typeof initSettings.clinicMode }).clinicMode = "solo_doctor";
			useSettingsStore.setState({ clinicMode: "solo_doctor" });
			const soloBannerHtml = renderToStaticMarkup(React.createElement(DemoModeBanner));
			assert.match(soloBannerHtml, /data-testid="demo-scale-solo"[^>]*aria-pressed="true"/);
			assert.match(soloBannerHtml, /data-testid="demo-scale-clinic"[^>]*aria-pressed="false"/);

			// Clear demo flag & disable analytics module so Omnibar tests one_chair != solo_doctor
			(initSettings as { clinicMode: typeof initSettings.clinicMode }).clinicMode = "one_chair";
			useSettingsStore.setState({ clinicMode: "one_chair" });
			store.set("dente_demo_showcase", "false");
			(initProfile as { hasAnalyticsModule: boolean }).hasAnalyticsModule = false;
			useWorkspaceProfileStore.setState({ hasAnalyticsModule: false });
			const nextDashboard = {
				...prevApp.dashboard,
				clinicSettings: {
					...prevApp.dashboard?.clinicSettings,
					profile: {
						...prevApp.dashboard?.clinicSettings?.profile,
						mode: "one_chair",
					},
					featureFlags: {
						...prevApp.dashboard?.clinicSettings?.featureFlags,
						hasAnalyticsModule: false,
					},
				},
			} as typeof prevApp.dashboard;
			(initApp as { isOmnibarOpen: boolean }).isOmnibarOpen = true;
			(initApp as { selectedWorkspaceRole: typeof initApp.selectedWorkspaceRole }).selectedWorkspaceRole = "doctor";
			(initApp as { dashboard: typeof initApp.dashboard }).dashboard = nextDashboard;
			useAppStore.setState({
				isOmnibarOpen: true,
				selectedWorkspaceRole: "doctor",
				dashboard: nextDashboard,
			});
			const omnibarHtml = renderToStaticMarkup(React.createElement(Omnibar, { openOverride: true }));
			assert.equal(omnibarHtml.includes(">Аналитика<"), false);
		} finally {
			(initSettings as { clinicMode: typeof initSettings.clinicMode }).clinicMode = prevInitClinicMode;
			(initProfile as { hasAnalyticsModule: boolean }).hasAnalyticsModule = prevInitHasAnalytics;
			(initApp as { isOmnibarOpen: boolean }).isOmnibarOpen = prevInitOmnibarOpen;
			(initApp as { selectedWorkspaceRole: typeof initApp.selectedWorkspaceRole }).selectedWorkspaceRole = prevInitRole;
			(initApp as { dashboard: typeof initApp.dashboard }).dashboard = prevInitDashboard;
			useSettingsStore.setState({ clinicMode: prevSettings.clinicMode });
			useWorkspaceProfileStore.setState({ hasAnalyticsModule: prevProfile.hasAnalyticsModule });
			useAppStore.setState({
				isOmnibarOpen: prevApp.isOmnibarOpen,
				selectedWorkspaceRole: prevApp.selectedWorkspaceRole,
				dashboard: prevApp.dashboard,
			});
			if (prevWindowDesc) Object.defineProperty(globalThis, "window", prevWindowDesc);
			else Reflect.deleteProperty(globalThis, "window");
			if (prevStorage !== undefined) {
				Object.defineProperty(globalThis, "localStorage", {
					configurable: true,
					writable: true,
					value: prevStorage,
				});
			} else {
				Reflect.deleteProperty(globalThis, "localStorage");
			}
		}
	});
});
