/**
 * @file batch508ScheduleTruncatedAndMoneyTails6G.test.tsx
 * @description Behavioral 6G suite for Batch508 Web tails:
 *  1. scheduleApi.parseScheduleAppointmentsResponse & fetchScheduleAppointmentsPage +
 *     doctorWorkbenchApi.fetchDoctorShiftAppointmentsPage + fetchClinicQueryData({ unwrapEnvelope: false })
 *     preserve server `hasMore` / `truncated` flags without being stripped by `unwrapApiEnvelope`.
 *  2. DenteStatusBanner renders 0px (`""`) when `truncated` is false and calm warning banner when `true`.
 *  3. patientHistory/* (HistoryDetailDrawer, HistoryTimelineDesktopRow, HistoryTimelineMobileHeader,
 *     PatientTimelineScroller) format amounts with `formatMajorDisplayMoney` for KWD, JPY, EUR, and RUB.
 *  4. leadAttributionTransfer & leakImpactMath preserve decimal precision (no `Math.round`) and guard `Infinity`.
 *  5. useVisitBillingExternalEvents (`formatAddedServicesToastMessage`), clinicalSoapFormat, and
 *     clinicalSoapValidation format money through `formatMajorDisplayMoney` across KWD/JPY/EUR/RUB.
 *  6. TreatmentPlanStudioModal forwards explicit `organizationId` safely; PatientReclamationsHistoryTab
 *     and DicomAeRoutesCard omit ellipsis (`...`) from loading copy.
 */

import "../../testCssStub.mjs";
import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { z } from "zod";
import { activeStaffUiLocaleState } from "../i18n/activeLocaleState.js";
import { ClinicLocaleProvider } from "../i18n/ClinicLocaleContext.js";
import { formatMajorDisplayMoney, getCurrencyInputMeta } from "../i18n/formatDisplayMoney.js";
import { createI18nStore } from "../i18n/i18nStore.js";
import { fetchClinicQueryData } from "../lib/query/useClinicQuery.js";
import {
	fetchScheduleAppointmentsPage,
	parseScheduleAppointmentsResponse,
} from "../services/scheduleApi.js";
import {
	fetchDoctorShiftAppointments,
	fetchDoctorShiftAppointmentsPage,
} from "../services/doctorWorkbenchApi.js";
import { DenteStatusBanner } from "../components/ui/DenteStatusBanner.js";
import { HistoryDetailDrawer } from "../components/patients/patientHistory/HistoryDetailDrawer.js";
import { HistoryTimelineDesktopRow } from "../components/patients/patientHistory/HistoryTimelineDesktopRow.js";
import { HistoryTimelineMobileHeader } from "../components/patients/patientHistory/HistoryTimelineMobileHeader.js";
import { PatientTimelineScroller } from "../components/patients/patientHistory/PatientTimelineScroller.js";
import type { ClinicalVisitItem, HistoryTimelineGroup } from "../components/patients/patientHistory/types.js";
import { linkPatientRevenueToLeadAttribution } from "../components/leads/funnelEngineModules/leadAttributionTransfer.js";
import { extractPotentialLeadRevenueRub } from "../components/leads/funnelEngineModules/leakImpactMath.js";
import type { FunnelLead } from "../components/leads/funnelEngineModules/types.js";
import { formatAddedServicesToastMessage } from "../components/visit/billing/useVisitBillingExternalEvents.js";
import { formatSoapFromPreset } from "../components/visit/clinicalSoapFormat.js";
import { generateMaterialsDeductionReceipt } from "../components/visit/clinicalSoapValidation.js";
import { getPresetById } from "../components/visit/clinicalSoapPresets.js";
import { TreatmentPlanStudioModal } from "../components/treatment-plans/TreatmentPlanStudioModal.js";
import { PatientReclamationsHistoryTab } from "../components/patients/tabs/PatientReclamationsHistoryTab.js";
import { DicomAeRoutesCard } from "../components/settings/hardware/imaging/DicomAeRoutesCard.js";
import { AppLogicProvider } from "../contexts/AppLogicContext.js";

const originalFetch = globalThis.fetch;
const originalLocale = activeStaffUiLocaleState.current;
const originalCurrency = activeStaffUiLocaleState.currencyCode;

function stripTags(html: string): string {
	return html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
}

function makeVisit(amountRub: number): ClinicalVisitItem {
	return {
		id: "visit-b508-1",
		date: "2026-12-10",
		time: "10:30",
		year: 2026,
		monthNumber: 12,
		monthNameRu: "Декабрь",
		toothNumber: "16",
		diagnosisCode: "K02.1",
		diagnosisTitle: "Кариес дентина",
		doctorName: "Врач Тестов",
		specialty: "therapy",
		specialtyLabelRu: "Терапия",
		amountRub,
		isPaid: true,
		paymentStatus: "paid",
	};
}

function makeLocaleStore(
	currencyCode: "RUB" | "EUR" | "JPY" | "KWD" | "UZS",
	locale: "ru-RU" | "en-US" | "de-DE" | "ar-AE",
) {
	return createI18nStore({
		staffUiLocale: locale,
		currencyCode,
	});
}

afterEach(() => {
	globalThis.fetch = originalFetch;
	activeStaffUiLocaleState.current = originalLocale;
	activeStaffUiLocaleState.currencyCode = originalCurrency;
});

describe("Batch508 — Schedule Truncated Flag, Money Display/Math Tails & Loading Copy", () => {
	it("1. parseScheduleAppointmentsResponse, fetchScheduleAppointmentsPage, fetchDoctorShiftAppointmentsPage & fetchClinicQueryData preserve hasMore/truncated", async () => {
		const truncatedPayload = {
			success: true,
			data: [{ id: "appt-1", startsAt: "2026-12-10T09:00:00Z", endsAt: "2026-12-10T09:30:00Z", status: "planned" }],
			appointments: [{ id: "appt-1", startsAt: "2026-12-10T09:00:00Z", endsAt: "2026-12-10T09:30:00Z", status: "planned" }],
			hasMore: true,
			truncated: true,
		};

		const parsedTruncated = parseScheduleAppointmentsResponse(truncatedPayload);
		assert.ok(parsedTruncated);
		assert.equal(parsedTruncated.appointments.length, 1);
		assert.equal(parsedTruncated.hasMore, true);
		assert.equal(parsedTruncated.truncated, true);

		// hasMore: true alone (without explicit truncated) still sets truncated: true
		const inferred = parseScheduleAppointmentsResponse({ data: [{ id: "a1" }], hasMore: true });
		assert.ok(inferred);
		assert.equal(inferred.hasMore, true);
		assert.equal(inferred.truncated, true);

		// Legacy plain array response yields non-truncated page
		const legacy = parseScheduleAppointmentsResponse([{ id: "legacy-1" }]);
		assert.ok(legacy);
		assert.equal(legacy.appointments.length, 1);
		assert.equal(legacy.hasMore, false);
		assert.equal(legacy.truncated, false);

		assert.equal(parseScheduleAppointmentsResponse({ ok: true }), null);

		const seenUrls: string[] = [];
		globalThis.fetch = async (input) => {
			seenUrls.push(String(input));
			return new Response(JSON.stringify(truncatedPayload), {
				status: 200,
				headers: { "Content-Type": "application/json" },
			});
		};

		const page = await fetchScheduleAppointmentsPage({ date: "2026-12-10" });
		assert.equal(page.hasMore, true);
		assert.equal(page.truncated, true);
		assert.equal(page.appointments.length, 1);
		assert.ok(seenUrls[0]?.includes("/api/appointments?date=2026-12-10"));

		const shiftPage = await fetchDoctorShiftAppointmentsPage({
			doctorId: "01940000-0000-7000-8000-000000000011",
			date: "2026-12-10",
		});
		assert.equal(shiftPage.hasMore, true);
		assert.equal(shiftPage.truncated, true);
		assert.equal(shiftPage.appointments.length, 1);

		const shiftCompat = await fetchDoctorShiftAppointments({
			doctorId: "01940000-0000-7000-8000-000000000011",
			date: "2026-12-10",
		});
		assert.equal(Array.isArray(shiftCompat), true);
		assert.equal(shiftCompat.length, 1);

		// Union schema matching useScheduleViewController: with unwrapEnvelope=false, raw object wins instead of array `.data`.
		const rawQueryData = await fetchClinicQueryData({
			endpoint: "/api/appointments",
			unwrapEnvelope: false,
			responseSchema: z.union([
				z.array(z.object({ id: z.string() }).passthrough()),
				z
					.object({
						appointments: z.array(z.object({ id: z.string() }).passthrough()).optional(),
						data: z.array(z.object({ id: z.string() }).passthrough()).optional(),
						hasMore: z.boolean().optional(),
						truncated: z.boolean().optional(),
					})
					.passthrough(),
			]),
		});
		assert.equal(Array.isArray(rawQueryData), false);
		assert.equal(!Array.isArray(rawQueryData) ? rawQueryData.hasMore : undefined, true);
		assert.equal(!Array.isArray(rawQueryData) ? rawQueryData.truncated : undefined, true);

		// Default unwrapEnvelope: true still unwraps `.data` for existing callers
		const unwrappedData = await fetchClinicQueryData({
			endpoint: "/api/appointments",
			responseSchema: z.array(z.object({ id: z.string() }).passthrough()),
		});
		assert.equal(Array.isArray(unwrappedData), true);
		assert.equal(unwrappedData.length, 1);

		// Banner renders 0px when hidden and calm copy when visible
		const hiddenBanner = renderToStaticMarkup(
			React.createElement(DenteStatusBanner, {
				visible: false,
				tone: "warning",
				message: "Показаны первые 1 000 записей расписания",
				detail: "Уточните дату, врача или кресло, чтобы увидеть остальные приёмы.",
			}),
		);
		assert.equal(hiddenBanner, "");

		const visibleBanner = renderToStaticMarkup(
			React.createElement(DenteStatusBanner, {
				visible: true,
				tone: "warning",
				message: "Показаны первые 1 000 записей расписания",
				detail: "Уточните дату, врача или кресло, чтобы увидеть остальные приёмы.",
			}),
		);
		assert.ok(visibleBanner.includes("Показаны первые 1 000 записей расписания"));
		assert.equal(visibleBanner.includes("hasMore"), false);
		assert.equal(visibleBanner.includes("truncated"), false);
	});

	it("2. patientHistory components format visit & group amounts in KWD/JPY/EUR/RUB without hardcoded ₽", () => {
		const cases = [
			{ currency: "KWD" as const, locale: "en-US" as const, amount: 12.345, expectedSub: "12.345", forbidRuble: true },
			{ currency: "JPY" as const, locale: "en-US" as const, amount: 1500, expectedSub: "1,500", forbidRuble: true },
			{ currency: "UZS" as const, locale: "en-US" as const, amount: 1500.5, expectedSub: "1,500.50", forbidRuble: true },
			{ currency: "EUR" as const, locale: "de-DE" as const, amount: 45.5, expectedSub: "45,50", forbidRuble: true },
			{ currency: "RUB" as const, locale: "ru-RU" as const, amount: 1200, expectedSub: "₽", forbidRuble: false },
		];
		const uzsMeta = getCurrencyInputMeta("UZS");
		assert.equal(uzsMeta.step, "0.01");
		assert.equal(uzsMeta.displayFractionDigits, 0);
		assert.equal(uzsMeta.minorUnitDigits, 2);
		const uzsDefaultDisplay = formatMajorDisplayMoney(1500.5, { currencyCode: "UZS", locale: "en-US" });
		assert.ok(uzsDefaultDisplay.includes("1,501"), `Expected rounded UZS display in "${uzsDefaultDisplay}"`);
		assert.equal(uzsDefaultDisplay.includes("₽"), false);

		for (const tc of cases) {
			const store = makeLocaleStore(tc.currency, tc.locale);
			const visit = makeVisit(tc.amount);
			const groups: HistoryTimelineGroup[] = [
				{
					monthKey: "2026-12",
					monthNameRu: "Декабрь",
					year: 2026,
					monthNumber: 12,
					totalAmountRub: tc.amount,
					items: [visit],
				},
			];

			const renderWithLocale = (node: React.ReactElement) =>
				stripTags(
					renderToStaticMarkup(
						React.createElement(ClinicLocaleProvider, { store, syncDocumentDir: false }, node),
					),
				);

			const desktopText = renderWithLocale(
				React.createElement(HistoryTimelineDesktopRow, {
					visit,
					isExpanded: false,
					formattedDateStr: "10.12.2026",
					onToggle: () => {},
				}),
			);
			const mobileText = renderWithLocale(
				React.createElement(HistoryTimelineMobileHeader, {
					visit,
					isExpanded: false,
					formattedDateStr: "10.12.2026",
					onToggle: () => {},
				}),
			);
			const scrollerText = renderWithLocale(
				React.createElement(PatientTimelineScroller, {
					groupedByMonth: groups,
					expandedVisitIds: new Set<string>(),
					onToggleAccordion: () => {},
					onAddToTreatmentPlan: () => {},
					onOpenDetailDrawer: () => {},
				}),
			);
			const drawerText = renderWithLocale(
				React.createElement(HistoryDetailDrawer, {
					visit,
					isOpen: true,
					onClose: () => {},
					onAddToTreatmentPlan: () => {},
				}),
			);

			for (const [label, text] of [
				["HistoryTimelineDesktopRow", desktopText],
				["HistoryTimelineMobileHeader", mobileText],
				["PatientTimelineScroller", scrollerText],
				["HistoryDetailDrawer", drawerText],
			] as const) {
				assert.ok(
					text.includes(tc.expectedSub),
					`${label} for ${tc.currency} expected "${tc.expectedSub}" in "${text}"`,
				);
				if (tc.forbidRuble) {
					assert.equal(text.includes("₽"), false, `${label} must not leak ₽ for ${tc.currency}`);
				}
			}
		}
	});

	it("3. leadAttributionTransfer & leakImpactMath preserve decimal precision and guard non-finite expectedRevenue", () => {
		const leads: FunnelLead[] = [
			{
				id: "lead-kwd-1",
				name: "Тест Дробь",
				phone: "+96550000001",
				source: "Сайт",
				status: "consult_booked",
				isPaid: false,
				actualRevenueRub: 0,
			},
		];
		const updated = linkPatientRevenueToLeadAttribution(leads, [
			{ leadId: "lead-kwd-1", paidAmountRub: 10.125 },
			{ leadId: "lead-kwd-1", paidAmountRub: 2.22 },
		]);
		assert.equal(updated[0]?.actualRevenueRub, 12.345);
		assert.equal(updated[0]?.paidAmountRub, 12.345);

		const decimalLead: FunnelLead = {
			id: "lead-eur-1",
			name: "Тест Ожидаемая",
			source: "Сайт",
			status: "new",
			expectedRevenue: 199.75,
		};
		assert.equal(extractPotentialLeadRevenueRub(decimalLead, 500), 199.75);

		const infLead: FunnelLead = {
			id: "lead-inf-1",
			name: "Тест Бесконечность",
			source: "Сайт",
			status: "new",
			expectedRevenue: Number.POSITIVE_INFINITY,
			paidAmountRub: 42.5,
		};
		assert.equal(extractPotentialLeadRevenueRub(infLead, 500), 42.5);
	});

	it("4. useVisitBillingExternalEvents toast helper, clinicalSoapFormat & clinicalSoapValidation honor active currency", () => {
		const preset = getPresetById("caries_medium");
		assert.ok(preset && preset.service804n);
		const kwdPreset = {
			...preset,
			service804n: { ...preset.service804n, basePriceRub: 12.345 },
			materialsToDeduct: [{ name: "Композит", quantity: 1, unit: "г" as const, unitCostRub: 3.125, category: "composite" as const }],
		};

		activeStaffUiLocaleState.current = "en-US";
		activeStaffUiLocaleState.currencyCode = "KWD";
		const kwdToast = formatAddedServicesToastMessage({ count: 2, totalSum: 12.345, hasUnpricedItem: false });
		assert.equal(kwdToast.tone, "success");
		assert.ok(kwdToast.message.includes("12.345"));
		assert.equal(kwdToast.message.includes("₽"), false);

		const kwdToastPartial = formatAddedServicesToastMessage({ count: 2, totalSum: 12.345, hasUnpricedItem: true });
		assert.equal(kwdToastPartial.tone, "info");
		assert.ok(kwdToastPartial.message.includes("12.345"));
		assert.equal(kwdToastPartial.message.includes("₽"), false);

		const kwdSoap = formatSoapFromPreset(kwdPreset, 16);
		assert.ok(kwdSoap.billLine.includes("12.345"));
		assert.equal(kwdSoap.billLine.includes("₽"), false);

		const kwdReceipt = generateMaterialsDeductionReceipt(kwdPreset, 16);
		assert.ok(kwdReceipt.includes("3.125"));
		assert.equal(kwdReceipt.includes("₽"), false);

		// JPY (0 decimals)
		activeStaffUiLocaleState.current = "en-US";
		activeStaffUiLocaleState.currencyCode = "JPY";
		const jpySoap = formatSoapFromPreset(
			{ ...kwdPreset, service804n: { ...kwdPreset.service804n, basePriceRub: 1500 } },
			16,
		);
		assert.ok(jpySoap.billLine.includes("1,500"));
		assert.equal(jpySoap.billLine.includes("₽"), false);

		// EUR (2 decimals)
		activeStaffUiLocaleState.current = "de-DE";
		activeStaffUiLocaleState.currencyCode = "EUR";
		const eurToast = formatAddedServicesToastMessage({ count: 1, totalSum: 45.5, hasUnpricedItem: false });
		assert.ok(eurToast.message.includes("45,50"));
		assert.equal(eurToast.message.includes("₽"), false);

		// RUB (default trims .00)
		activeStaffUiLocaleState.current = "ru-RU";
		activeStaffUiLocaleState.currencyCode = "RUB";
		const rubToast = formatAddedServicesToastMessage({ count: 1, totalSum: 2500, hasUnpricedItem: false });
		assert.ok(rubToast.message.includes("₽"));
		assert.equal(rubToast.message.includes(",00"), false);
	});

	it("5. TreatmentPlanStudioModal accepts explicit organizationId; PatientReclamationsHistoryTab & DicomAeRoutesCard omit ellipsis", () => {
		const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
		const studioHtml = renderToStaticMarkup(
			React.createElement(
				QueryClientProvider,
				{ client: qc },
				React.createElement(
					AppLogicProvider,
					{ value: {} as Parameters<typeof AppLogicProvider>[0]["value"] },
					React.createElement(TreatmentPlanStudioModal, {
						isOpen: true,
						onClose: () => {},
						patientId: "01940000-0000-7000-8000-000000000022",
						organizationId: "01940000-0000-7000-8000-000000000099",
						patientName: "Пациент План",
						initialActiveTab: "bundles",
					}),
				),
			),
		);
		assert.ok(studioHtml.includes('data-testid="treatment-plan-studio-modal"'));

		const reclamationsHtml = stripTags(
			renderToStaticMarkup(
				React.createElement(PatientReclamationsHistoryTab, {
					patientId: "01940000-0000-7000-8000-000000000022",
				}),
			),
		);
		assert.equal(reclamationsHtml.includes("Загрузка истории рекламаций пациента..."), false);

		const dicomHtml = stripTags(renderToStaticMarkup(React.createElement(DicomAeRoutesCard)));
		assert.ok(dicomHtml.includes("Загружаем маршруты снимков"));
		assert.equal(dicomHtml.includes("Загрузка маршрутов приёма снимков..."), false);
	});
});
