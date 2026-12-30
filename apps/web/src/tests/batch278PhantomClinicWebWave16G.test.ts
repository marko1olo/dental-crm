/**
 * Batch 278 P1 — Web Wave 1 zero phantom `"Стоматологическая клиника"` across 8 assigned files:
 * 1. `analytics/analyticsCatalogData.ts` (`generatePatientRecallWhatsAppMessage`)
 * 2. `analytics/analyticsWidgetModules/churnRiskAndOfferEngine.ts` (`generatePersonalizedOffer`)
 * 3. `booking/engine/publicBookingCalendarUtils.ts` (`generateGoogleCalendarUrl`, `generateYandexCalendarUrl`, `generateIcsCalendarContent`)
 * 4. `booking/publicWidget/usePublicBookingState.ts` (`selectedBranch.name`)
 * 5. `catalog/pricelist/usePricelistStudioState.ts` (`handlePrintA4`)
 * 6. `catalog/PricelistStudioModal.tsx` (prod `""` vs explicit `isDemoShowcaseMode()` gate)
 * 7. `doctor/pieceRateWallet/useDoctorWalletLogic.ts` (`handlePrintSlip`)
 * 8. `doctor/shiftWidget/shiftPrintUtils.ts` (`printShiftPayslip`)
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToString } from "react-dom/server";
import type { ChairsideShiftEarningsSummary } from "@dental/shared";
import { generatePatientRecallWhatsAppMessage } from "../components/analytics/analyticsCatalogData";
import { generatePersonalizedOffer } from "../components/analytics/analyticsWidgetModules/churnRiskAndOfferEngine";
import {
	generateGoogleCalendarUrl,
	generateIcsCalendarContent,
	generateYandexCalendarUrl,
} from "../components/booking/engine/publicBookingCalendarUtils";
import { usePublicBookingState } from "../components/booking/publicWidget/usePublicBookingState";
import { PricelistStudioModal } from "../components/catalog/PricelistStudioModal";
import { usePricelistStudioState } from "../components/catalog/pricelist/usePricelistStudioState";
import { useDoctorWalletLogic } from "../components/doctor/pieceRateWallet/useDoctorWalletLogic";
import { printShiftPayslip } from "../components/doctor/shiftWidget/shiftPrintUtils";
import { DentePrintEngine } from "../components/print/DentePrintEngine";
import { setRuntimeDemoMode } from "../lib/demoMode";
import { useDocumentBrandingStore } from "../store/documentBrandingStore";
import { createHookRunner } from "./helpers/reactHookTestRunner";

const PHANTOM_CLINIC = "Стоматологическая клиника";

function assertCleanRussianSpacing(text: string, label: string): void {
	assert.equal(text.includes(PHANTOM_CLINIC), false, `${label} leaked phantom clinic name: ${text}`);
	assert.equal(text.includes("«»"), false, `${label} leaked empty guillemets: ${text}`);
	assert.equal(/\s{2,}/.test(text), false, `${label} leaked double spaces: ${text}`);
	assert.equal(/!\s*:/.test(text), false, `${label} leaked orphan colon after greeting: ${text}`);
	assert.equal(/\bв\s+\./i.test(text), false, `${label} leaked dangling preposition: ${text}`);
}

describe("Batch278 P1: Web Wave 1 zero phantom clinic name across 8 files (6G)", () => {
	it("1. generatePatientRecallWhatsAppMessage omits phantom clinic and empty quotes across 3m/6m/12m", () => {
		for (const clinicName of [undefined, "", "   "] as const) {
			for (const months of [3, 6, 12] as const) {
				const msg = generatePatientRecallWhatsAppMessage("Анна", "Орловой Е.П.", clinicName, months);
				assertCleanRussianSpacing(msg, `recall months=${months} clinic=${String(clinicName)}`);
				assert.ok(msg.includes("Анна"));
				assert.ok(msg.includes("Орловой Е.П."));
				assert.equal(msg.includes("в клинике."), false);
			}
		}

		const named3 = generatePatientRecallWhatsAppMessage("Анна", "Орловой Е.П.", "  Клиника Север  ", 3);
		assert.ok(named3.includes("в клинике «Клиника Север»."));
		const named6 = generatePatientRecallWhatsAppMessage("Сергей", "Орловой Е.П.", "  Клиника Север  ", 6);
		assert.ok(named6.includes("в «Клиника Север»."));
		const named12 = generatePatientRecallWhatsAppMessage("Мария", "Орловой Е.П.", "  Клиника Север  ", 12);
		assert.ok(named12.includes("в «Клиника Север»."));
	});

	it("2. generatePersonalizedOffer omits phantom clinic and orphan colon across all 7 branches", () => {
		const cases = [
			{ category: "implantation" as const, daysSinceLastVisit: 190 },
			{ category: "implantation" as const, daysSinceLastVisit: 400 },
			{ category: "implantation" as const, daysSinceLastVisit: 800 },
			{ category: "sanitation" as const, daysSinceLastVisit: 190 },
			{ category: "sanitation" as const, daysSinceLastVisit: 400 },
			{ category: "sanitation" as const, daysSinceLastVisit: 800 },
			{ category: "general_therapy" as const, daysSinceLastVisit: 200 },
		];

		for (const c of cases) {
			for (const clinicName of [undefined, "", "   "] as const) {
				const offer = generatePersonalizedOffer({
					patientName: "Смирнова Елена Александровна",
					clinicName,
					daysSinceLastVisit: c.daysSinceLastVisit,
					category: c.category,
					doctorName: "Орлов А.В.",
				});
				assertCleanRussianSpacing(
					offer.messageText,
					`offer cat=${c.category} days=${c.daysSinceLastVisit} clinic=${String(clinicName)}`,
				);
				assert.match(offer.messageText, /!\s+[А-ЯЁ]/, "Sentence after greeting must start with uppercase Cyrillic");
			}
		}

		const namedOffer = generatePersonalizedOffer({
			patientName: "Смирнова Елена Александровна",
			clinicName: "  Клиника Восток  ",
			daysSinceLastVisit: 400,
			category: "implantation",
			doctorName: "Орлов А.В.",
		});
		assert.ok(namedOffer.messageText.includes("Клиника Восток: прошёл 1 год"));
	});

	it("3. publicBookingCalendarUtils omits location param and LOCATION line when blank", () => {
		const basePayload = {
			title: "Приём у стоматолога",
			description: "Первичная консультация",
			startsAt: "2026-10-15T10:00:00.000Z",
			endsAt: "2026-10-15T10:30:00.000Z",
		};

		for (const location of [undefined, "", "   "] as const) {
			const payload = location === undefined ? basePayload : { ...basePayload, location };
			const gUrl = new URL(generateGoogleCalendarUrl(payload));
			assert.equal(gUrl.searchParams.has("location"), false);
			assert.equal(gUrl.toString().includes(encodeURIComponent(PHANTOM_CLINIC)), false);

			const yUrl = new URL(generateYandexCalendarUrl(payload));
			assert.equal(yUrl.searchParams.has("location"), false);
			assert.equal(yUrl.toString().includes(encodeURIComponent(PHANTOM_CLINIC)), false);

			const ics = generateIcsCalendarContent(payload);
			assert.equal(ics.includes(PHANTOM_CLINIC), false);
			assert.equal(ics.includes("LOCATION:"), false);
		}

		const withLoc = { ...basePayload, location: "  ул. Мира, 10  " };
		assert.equal(new URL(generateGoogleCalendarUrl(withLoc)).searchParams.get("location"), "ул. Мира, 10");
		assert.equal(new URL(generateYandexCalendarUrl(withLoc)).searchParams.get("location"), "ул. Мира, 10");
		const icsWithLoc = generateIcsCalendarContent(withLoc);
		assert.ok(icsWithLoc.includes("LOCATION:ул. Мира\\, 10"));
	});

	it("4. usePublicBookingState keeps selectedBranch.name empty when clinicName and branches are absent", () => {
		const prevFetch = globalThis.fetch;
		globalThis.fetch = async () => new Response(JSON.stringify({ doctors: [], slots: [] }), { status: 200 });
		try {
			const emptyRunner = createHookRunner(() =>
				usePublicBookingState({
					organizationId: null,
					clinicName: "   ",
				}),
			);
			try {
				const state = emptyRunner.render({});
				assert.equal(state.selectedBranch.name, "");
				assert.equal(state.selectedBranch.name.includes(PHANTOM_CLINIC), false);
			} finally {
				emptyRunner.unmount();
			}

			const namedRunner = createHookRunner(() =>
				usePublicBookingState({
					organizationId: null,
					clinicName: "  Клиника Юг  ",
				}),
			);
			try {
				const state = namedRunner.render({});
				assert.equal(state.selectedBranch.name, "Клиника Юг");
			} finally {
				namedRunner.unmount();
			}
		} finally {
			globalThis.fetch = prevFetch;
		}
	});

	it("5. usePricelistStudioState.handlePrintA4 and PricelistStudioModal keep prod blank and demo gated", () => {
		const originalPrintHtml = DentePrintEngine.printHtml;
		const capturedHtml: string[] = [];
		DentePrintEngine.printHtml = (html: string) => {
			capturedHtml.push(html);
			return { printed: true, method: "ssr_noop", iframeId: "test-b278", cleanup: () => {} };
		};

		try {
			setRuntimeDemoMode(false);
			const prodModalHtml = renderToString(React.createElement(PricelistStudioModal, { isOpen: true, onClose: () => {} }));
			assert.equal(prodModalHtml.includes(PHANTOM_CLINIC), false);
			assert.equal(prodModalHtml.includes("«DENTE»"), false);

			const prodRunner = createHookRunner(() =>
				usePricelistStudioState({
					isOpen: false,
					initialItems: [],
				}),
			);
			try {
				prodRunner.render({}).handlePrintA4();
				assert.equal(capturedHtml.length, 1);
				assert.equal(capturedHtml[0]?.includes(PHANTOM_CLINIC), false);
				assert.equal(capturedHtml[0]?.includes("услуг — </title>"), false);
				assert.equal(capturedHtml[0]?.includes("<h1></h1>"), false);
			} finally {
				prodRunner.unmount();
			}

			const namedRunner = createHookRunner(() =>
				usePricelistStudioState({
					isOpen: false,
					initialItems: [],
					clinicName: "  Клиника Аврора  ",
				}),
			);
			try {
				namedRunner.render({}).handlePrintA4();
				assert.equal(capturedHtml.length, 2);
				assert.ok(capturedHtml[1]?.includes("Клиника Аврора"));
			} finally {
				namedRunner.unmount();
			}

			setRuntimeDemoMode(true);
			const demoModalHtml = renderToString(React.createElement(PricelistStudioModal, { isOpen: true, onClose: () => {} }));
			assert.ok(demoModalHtml.includes("Стоматологическая клиника «DENTE»"));
		} finally {
			setRuntimeDemoMode(null);
			DentePrintEngine.printHtml = originalPrintHtml;
		}
	});

	it("6. useDoctorWalletLogic.handlePrintSlip and printShiftPayslip pass empty clinic title when branding is blank", async () => {
		const originalPrintHtml = DentePrintEngine.printHtml;
		const originalBranding = useDocumentBrandingStore.getState().clinicName;
		const prevFetch = globalThis.fetch;
		const capturedHtml: string[] = [];

		DentePrintEngine.printHtml = (html: string) => {
			capturedHtml.push(html);
			return { printed: true, method: "ssr_noop", iframeId: "test-b278-doc", cleanup: () => {} };
		};

		const earningsPayload = {
			doctorId: "01950000-0000-7000-8000-000000000278",
			doctorName: "Орлова Анна Викторовна",
			doctorSpecialty: "Терапевт",
			period: { from: "2026-12-20", to: "2026-12-20", date: "2026-12-20" },
			summary: {
				totalGrossRevenueRub: 10000,
				totalGrossRevenueKop: 1_000_000,
				totalLabDeductionsRub: 0,
				totalLabDeductionsKop: 0,
				totalMaterialDeductionsRub: 0,
				totalMaterialDeductionsKop: 0,
				netBaseRevenueRub: 10000,
				netBaseRevenueKop: 1_000_000,
				totalDoctorEarnedRub: 3000,
				totalDoctorEarnedKop: 300_000,
				averageCommissionPercent: 30,
				completedAppointmentsCount: 1,
				inChairAppointmentsCount: 0,
				totalAppointmentsCount: 1,
				totalServicesCount: 1,
				paidAmountRub: 10000,
				unpaidAmountRub: 0,
				paymentReconciliationStatus: "fully_reconciled" as const,
			},
			specialtyBreakdown: [],
			appointments: [],
			formulaExplanationRu: "Сдельный расчёт",
		};

		globalThis.fetch = async () =>
			new Response(JSON.stringify({ data: earningsPayload }), {
				status: 200,
				headers: { "Content-Type": "application/json" },
			});

		try {
			useDocumentBrandingStore.setState({ clinicName: "   " });

			const walletRunner = createHookRunner(() =>
				useDoctorWalletLogic(earningsPayload.doctorId, "2026-12-20"),
			);
			try {
				walletRunner.render({});
				await walletRunner.flushAll();
				await new Promise((resolve) => setTimeout(resolve, 20));
				await walletRunner.flushAll();
				assert.ok(walletRunner.getResult().data !== null, "wallet data must hydrate from fetch mock");
				walletRunner.getResult().handlePrintSlip();
				assert.equal(capturedHtml.length, 1);
				assert.ok(capturedHtml[0]?.includes('<div class="clinic-title"></div>'));
				assert.equal(capturedHtml[0]?.includes(`<div class="clinic-title">${PHANTOM_CLINIC}</div>`), false);

				useDocumentBrandingStore.setState({ clinicName: "  Клиника Север  " });
				walletRunner.getResult().handlePrintSlip();
				assert.equal(capturedHtml.length, 2);
				assert.ok(capturedHtml[1]?.includes('<div class="clinic-title">Клиника Север</div>'));
			} finally {
				walletRunner.unmount();
			}

			const summary: ChairsideShiftEarningsSummary = {
				doctorId: earningsPayload.doctorId,
				doctorName: "Орлова Анна Викторовна",
				shiftDateIso: "2026-12-20",
				shiftDateRu: "20.12.2026",
				patientsCompletedCount: 1,
				patientsInChairCount: 0,
				patientsTotalCount: 1,
				grossRevenueKop: 1_000_000,
				grossRevenueRub: 10000,
				labCostKop: 0,
				labCostRub: 0,
				materialsCostKop: 0,
				materialsCostRub: 0,
				netBaseRevenueKop: 1_000_000,
				netBaseRevenueRub: 10000,
				doctorCommissionPercent: 30,
				totalEarnedPayoutKop: 300_000,
				totalEarnedPayoutRub: 3000,
				patientItems: [],
				formattedGross: "10 000 ₽",
				formattedLab: "0 ₽",
				formattedMaterials: "0 ₽",
				formattedNetBase: "10 000 ₽",
				formattedEarnedPayout: "3 000 ₽",
				formulaExplanationRu: "Сдельный расчёт",
			};

			useDocumentBrandingStore.setState({ clinicName: "   " });
			printShiftPayslip(summary);
			assert.equal(capturedHtml.length, 3);
			assert.ok(capturedHtml[2]?.includes('<div class="clinic-title"></div>'));
			assert.equal(capturedHtml[2]?.includes(`<div class="clinic-title">${PHANTOM_CLINIC}</div>`), false);

			useDocumentBrandingStore.setState({ clinicName: "  Клиника Юг  " });
			printShiftPayslip(summary);
			assert.equal(capturedHtml.length, 4);
			assert.ok(capturedHtml[3]?.includes('<div class="clinic-title">Клиника Юг</div>'));
		} finally {
			useDocumentBrandingStore.setState({ clinicName: originalBranding });
			DentePrintEngine.printHtml = originalPrintHtml;
			globalThis.fetch = prevFetch;
		}
	});
});
