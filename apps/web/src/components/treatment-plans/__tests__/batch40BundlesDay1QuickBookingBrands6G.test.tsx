import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createBundlePlanItems, getClinicalBundleById } from "../bundlesEngine";
import {
	StudioClinicalBundlesTab,
	resolveBundleDisplayPricing,
} from "../studioTabs/StudioClinicalBundlesTab";
import {
	TreatmentPlanStudioModal,
	mapDashboardServiceCatalogToLookup,
} from "../TreatmentPlanStudioModal";
import type { CatalogServiceLookupItem } from "../treatmentPlanPricingEngine";
import {
	buildQuickBookingSlotSessionKey,
	resolveQuickBookingAppointmentType,
} from "../../schedule/useQuickBookingSlotSync";
import { OmnichannelOperatorDeskView } from "../../chat/operatorDesk/OmnichannelOperatorDeskView";
import type { InboxConversation } from "../../chat/operatorDesk/types";
import type { UseOmnichannelOperatorDeskReturn } from "../../chat/operatorDesk/useOmnichannelOperatorDesk";
import { AppLogicProvider } from "../../../contexts/AppLogicContext";
import { useAppStore } from "../../../store/appStore";
import { createTestDashboard } from "../../schedule/__tests__/scheduleTestFixtures";
import {
	buildEndoDiarySoapEntry,
	buildEndoTreatmentPlanSuite,
	mapComputedCanalsToEndoCanalData,
} from "../../radiology/endoClinicalIntegrationBridge";
import type { EndoCompassClinicalData } from "../../radiology/mpr/workspaces/EndoCompassPanel";
import { checkProcedureSafety } from "../../patients/safetyEvaluation/procedureSafetyChecker";
import { KNOWN_MANIPULATIONS_804N } from "../../../services/voice/dentalGrammar/constants/manipulations804n";
import { extractProcedures804n } from "../../../services/voice/dentalGrammarParser";

const noop = () => {};
const asyncNoop = async () => {};
const asyncFalse = async () => false;

function buildDeskForUnlinkedLead(activeConv: InboxConversation, bookingReason: string): UseOmnichannelOperatorDeskReturn {
	return {
		conversations: [activeConv],
		setConversations: noop,
		isLoadingList: false,
		inboxError: null,
		unlinkedCount: 1,
		selectedKey: activeConv.key,
		setSelectedKey: noop,
		activeConv,
		filteredConversations: [activeConv],
		channelFilter: "all",
		setChannelFilter: noop,
		statusFilter: "all",
		setStatusFilter: noop,
		searchQuery: "",
		setSearchQuery: noop,
		messages: [],
		isLoadingMessages: false,
		inputText: "",
		setInputText: noop,
		isSending: false,
		operatorName: "Администратор",
		setOperatorName: noop,
		isMobileThreadOpen: true,
		setIsMobileThreadOpen: noop,
		messagesEndRef: { current: null },
		isQuickBookingOpen: true,
		setIsQuickBookingOpen: noop,
		bookingDate: "2026-12-30",
		bookingTime: "12:00",
		bookingReason,
		bookingDoctorId: "doc-lead-1",
		bookingSendConfirmation: false,
		setBookingDate: noop,
		setBookingTime: noop,
		setBookingReason: noop,
		setBookingDoctorId: noop,
		setBookingSendConfirmation: noop,
		isBookingSubmitting: false,
		doctorsList: [{ id: "doc-lead-1", fullName: "Соколова Мария Ивановна" }],
		isLinkPatientModalOpen: false,
		setIsLinkPatientModalOpen: noop,
		newPatientFullName: "",
		setNewPatientFullName: noop,
		newPatientPhone: "",
		setNewPatientPhone: noop,
		isLinkingSubmitting: false,
		fetchConversations: asyncNoop,
		fetchMessages: asyncNoop,
		handleTakeover: asyncNoop,
		handleRelease: asyncNoop,
		handleSendMessage: asyncNoop,
		handleQuickBookingSubmit: asyncNoop,
		handleLinkExistingPatient: asyncFalse,
		handleLinkPatientSubmit: asyncNoop,
		handleOpenQuickBooking: noop,
		handleOpenLinkPatient: noop,
	};
}

function buildEndoFixture(riskTier: "low" | "moderate" | "severe"): EndoCompassClinicalData {
	return {
		toothFdi: 36,
		rootCount: 2,
		canals: [
			{
				id: "c1",
				name: "MB1 мезиально-щёчный",
				anatomicalLengthMm: 21.0,
				physiologicalLengthMm: 20.5,
				schneiderAngleDeg: riskTier === "severe" ? 32 : riskTier === "moderate" ? 18 : 8,
				minRadiusMm: riskTier === "severe" ? 4.2 : 9.5,
				radiusTier: riskTier === "severe" ? "severe" : "low",
				riskTier,
			},
		],
		vertucciType: "I",
		vertucciNameRu: "Тип I (1-1)",
		overallRiskTier: riskTier,
		recommendedTaper: "0.04",
		reciprocatingMotion: riskTier === "severe",
		clinicalSummaryRu: "Тестовая анатомия каналов",
	};
}

describe("Batch 40 — Day-1 bundles pricing, QuickBookingDrawer isolation, Class B brand cleanup", () => {
	const prevDashboard = useAppStore.getState().dashboard;

	afterEach(() => {
		useAppStore.getState().setDashboard(prevDashboard);
	});

	it("1. createBundlePlanItems never fakes catalog prices on Day 1 empty pricelist and matches partial/full catalogs honestly", () => {
		const day1Default = createBundlePlanItems("caries_turnkey", 26);
		assert.equal(day1Default.length, 4);
		for (const it of day1Default) {
			assert.equal(it.priceRub, 0);
			assert.equal(it.unitPriceRub, 0);
			assert.equal(it.fromCatalog, false);
			assert.equal(it.isDraft, true);
			assert.equal(it.requiresManualPricing, true);
		}

		const day1EmptyArray = createBundlePlanItems("caries_turnkey", {
			toothNumber: 26,
			catalogPricelist: [],
			isDemoMode: false,
		});
		for (const it of day1EmptyArray) {
			assert.equal(it.priceRub, 0);
			assert.equal(it.fromCatalog, false);
			assert.equal(it.isDraft, true);
			assert.equal(it.requiresManualPricing, true);
		}

		const cariesBundle = getClinicalBundleById("caries_turnkey");
		assert.ok(cariesBundle);
		const firstTemplate = cariesBundle.items[0];
		assert.ok(firstTemplate);
		const partialCatalog: readonly CatalogServiceLookupItem[] = [
			{
				id: "svc-real-1",
				title: firstTemplate.name,
				category: firstTemplate.category,
				basePriceRub: 1250,
				serviceCode: firstTemplate.serviceCode,
				order804nCode: firstTemplate.code804n,
				active: true,
			},
		];
		const partialItems = createBundlePlanItems("caries_turnkey", {
			toothNumber: 26,
			catalogPricelist: partialCatalog,
			isDemoMode: false,
		});
		const matched = partialItems[0];
		assert.ok(matched);
		assert.equal(matched.priceRub, 1250);
		assert.equal(matched.priceId, "svc-real-1");
		assert.equal(matched.fromCatalog, true);
		assert.equal(matched.isDraft, false);
		assert.equal(matched.requiresManualPricing, false);

		for (const missing of partialItems.slice(1)) {
			assert.equal(missing.priceRub, 0);
			assert.equal(missing.fromCatalog, false);
			assert.equal(missing.isDraft, true);
			assert.equal(missing.requiresManualPricing, true);
		}

		const demoItems = createBundlePlanItems("caries_turnkey", {
			toothNumber: 26,
			isDemoMode: true,
		});
		for (const demoIt of demoItems) {
			assert.ok(demoIt.priceRub > 0);
			assert.equal(demoIt.fromCatalog, false);
			assert.equal(demoIt.isDraft, false);
			assert.equal(demoIt.requiresManualPricing, false);
		}

		const fullCatalog: readonly CatalogServiceLookupItem[] = cariesBundle.items.map((it, idx) => ({
			id: `svc-full-${idx}`,
			title: it.name,
			category: it.category,
			basePriceRub: 2000 + idx * 100,
			serviceCode: it.serviceCode,
			order804nCode: it.code804n,
			active: true,
		}));
		const fullItems = createBundlePlanItems("caries_turnkey", {
			toothNumber: 26,
			catalogPricelist: fullCatalog,
			isDemoMode: false,
		});
		for (const it of fullItems) {
			assert.equal(it.fromCatalog, true);
			assert.equal(it.isDraft, false);
			assert.equal(it.requiresManualPricing, false);
			assert.ok(it.priceRub >= 2000);
		}
	});

	it("2. StudioClinicalBundlesTab shows honest '—' and missing badge on Day 1, real sum on complete catalog, and keeps CTA enabled", () => {
		const cariesBundle = getClinicalBundleById("caries_turnkey");
		assert.ok(cariesBundle);

		const emptySummary = resolveBundleDisplayPricing(cariesBundle, undefined, false);
		assert.equal(emptySummary.totalRub, null);
		assert.equal(emptySummary.hasCompleteCatalogPrice, false);
		assert.equal(emptySummary.missingCount, cariesBundle.items.length);

		const emptyHtml = renderToStaticMarkup(
			React.createElement(StudioClinicalBundlesTab, {
				onAddBundleToStages: noop,
				isDemoMode: false,
			}),
		);
		assert.ok(emptyHtml.includes("Цена из прейскуранта не задана"));
		assert.ok(emptyHtml.includes('data-testid="bundle-price-caries_turnkey"'));
		assert.ok(emptyHtml.includes(">—<"));
		assert.equal(emptyHtml.includes("7 500"), false);
		assert.equal(emptyHtml.includes("0 ₽"), false);
		assert.equal(/disabled(?:=|[\s>])/.test(emptyHtml), false, "Add bundle CTA must never be disabled (8e)");

		const partialCatalog: readonly CatalogServiceLookupItem[] = [
			{
				id: "p-1",
				title: cariesBundle.items[0]!.name,
				category: cariesBundle.items[0]!.category,
				basePriceRub: 1400,
				serviceCode: cariesBundle.items[0]!.serviceCode,
				active: true,
			},
		];
		const partialHtml = renderToStaticMarkup(
			React.createElement(StudioClinicalBundlesTab, {
				onAddBundleToStages: noop,
				catalogPricelist: partialCatalog,
				isDemoMode: false,
			}),
		);
		assert.ok(partialHtml.includes(`Без цены: ${cariesBundle.items.length - 1} из ${cariesBundle.items.length}`));
		assert.equal(partialHtml.includes("7 500"), false);

		const fullCatalog: readonly CatalogServiceLookupItem[] = cariesBundle.items.map((it, idx) => ({
			id: `f-${idx}`,
			title: it.name,
			category: it.category,
			basePriceRub: 1000,
			serviceCode: it.serviceCode,
			active: true,
		}));
		const fullSummary = resolveBundleDisplayPricing(cariesBundle, fullCatalog, false);
		assert.equal(fullSummary.hasCompleteCatalogPrice, true);
		assert.equal(fullSummary.totalRub, cariesBundle.items.length * 1000);

		const fullHtml = renderToStaticMarkup(
			React.createElement(StudioClinicalBundlesTab, {
				onAddBundleToStages: noop,
				catalogPricelist: fullCatalog,
				isDemoMode: false,
			}),
		);
		assert.equal(fullHtml.includes('data-testid="bundle-price-missing-caries_turnkey"'), false);
		assert.ok(fullHtml.includes("4 000") || fullHtml.includes("4\u00a0000"));

		// Verify TreatmentPlanStudioModal maps dashboard serviceCatalog cleanly and forwards catalogPricelist to StudioClinicalBundlesTab
		// (Zustand v5 SSR reads getInitialState() where dashboard is null, so we verify both the mapper and prop forwarding directly.)
		assert.equal(mapDashboardServiceCatalogToLookup([]), undefined);
		const emptyStoreDashboard = createTestDashboard({ serviceCatalog: [] });
		useAppStore.getState().setDashboard(emptyStoreDashboard);
		const studioEmptyHtml = renderToStaticMarkup(
			React.createElement(TreatmentPlanStudioModal, {
				isOpen: true,
				onClose: noop,
				initialActiveTab: "bundles",
				isDemoMode: false,
				catalogPricelist: mapDashboardServiceCatalogToLookup(emptyStoreDashboard.serviceCatalog),
			}),
		);
		assert.ok(studioEmptyHtml.includes("Цена из прейскуранта не задана"));
		assert.equal(studioEmptyHtml.includes("7 500"), false);

		const populatedStoreDashboard = createTestDashboard({
			serviceCatalog: cariesBundle.items.map((it, idx) => ({
				id: `01948c7a-9b10-7000-8000-00000000000${idx}`,
				organizationId: "01948c7a-9b10-7000-8000-0000000000ff",
				code: it.serviceCode,
				title: it.name,
				aliases: [],
				category: "therapy",
				specialty: "therapist",
				basePriceRub: 2100,
				durationMinutes: 30,
				taxDeductible: true,
				active: true,
				order804nCode: it.code804n ?? null,
			})),
		});
		useAppStore.getState().setDashboard(populatedStoreDashboard);
		const mappedCatalog = mapDashboardServiceCatalogToLookup(populatedStoreDashboard.serviceCatalog);
		assert.equal(mappedCatalog?.length, cariesBundle.items.length);
		assert.equal(mappedCatalog?.[0]?.code, cariesBundle.items[0]?.serviceCode);
		assert.equal(mappedCatalog?.[0]?.order804nCode, cariesBundle.items[0]?.code804n);
		const studioPopulatedHtml = renderToStaticMarkup(
			React.createElement(TreatmentPlanStudioModal, {
				isOpen: true,
				onClose: noop,
				initialActiveTab: "bundles",
				isDemoMode: false,
				catalogPricelist: mappedCatalog,
			}),
		);
		assert.equal(studioPopulatedHtml.includes('data-testid="bundle-price-missing-caries_turnkey"'), false);
		assert.ok(studioPopulatedHtml.includes("8 400") || studioPopulatedHtml.includes("8\u00a0400"));
	});

	it("3. QuickBookingDrawer slotSessionKey & appointmentType stay stable for inline rerenders and reset on unlinked lead switches", () => {
		assert.equal(buildQuickBookingSlotSessionKey(false, null, { patientName: "Лид А" }), null);

		const keyInline1 = buildQuickBookingSlotSessionKey(true, null, {
			dateKey: "2026-12-30",
			startTime: "12:00",
			patientId: null,
			patientName: "Лид А",
			patientPhone: "+7 999 100-00-01",
			isCitoEmergency: false,
			reason: "Первичный осмотр",
		});
		const keyInline2 = buildQuickBookingSlotSessionKey(true, null, {
			dateKey: "2026-12-30",
			startTime: "12:00",
			patientId: null,
			patientName: "Лид А",
			patientPhone: "+7 999 100-00-01",
			isCitoEmergency: false,
			reason: "Первичный осмотр",
		});
		assert.equal(keyInline1, keyInline2, "Fresh inline object with identical fields must preserve session key");

		const keyLeadBName = buildQuickBookingSlotSessionKey(true, null, {
			dateKey: "2026-12-30",
			startTime: "12:00",
			patientId: null,
			patientName: "Лид Б",
			patientPhone: "+7 999 100-00-01",
			isCitoEmergency: false,
			reason: "Первичный осмотр",
		});
		assert.notEqual(keyInline1, keyLeadBName, "Switching unlinked patientName must reset session key");

		const keyLeadBPhone = buildQuickBookingSlotSessionKey(true, null, {
			dateKey: "2026-12-30",
			startTime: "12:00",
			patientId: null,
			patientName: "Лид А",
			patientPhone: "+7 999 100-00-02",
			isCitoEmergency: false,
			reason: "Первичный осмотр",
		});
		assert.notEqual(keyInline1, keyLeadBPhone, "Switching unlinked patientPhone must reset session key");

		const keyCito = buildQuickBookingSlotSessionKey(true, null, {
			dateKey: "2026-12-30",
			startTime: "12:00",
			patientId: null,
			patientName: "Лид А",
			patientPhone: "+7 999 100-00-01",
			isCitoEmergency: true,
			reason: "Первичный осмотр",
		});
		assert.notEqual(keyInline1, keyCito, "Switching isCitoEmergency must reset session key");

		assert.equal(resolveQuickBookingAppointmentType({ isCitoEmergency: true, reason: "Первичный осмотр" }), "emergency");
		assert.equal(resolveQuickBookingAppointmentType({ reason: "CITO! Острая боль" }), "emergency");
		assert.equal(resolveQuickBookingAppointmentType({ reason: "Первичный осмотр" }), "primary");
		assert.equal(resolveQuickBookingAppointmentType({ reason: "Консультация ортопеда" }), "primary");
		assert.equal(resolveQuickBookingAppointmentType({ reason: "Контрольный осмотр" }), "secondary");
		assert.equal(resolveQuickBookingAppointmentType(null), "primary");

		const dashboard = createTestDashboard({
			clinicSettings: {
				profile: { timezone: "Europe/Moscow" },
				staff: [{ id: "doc-lead-1", fullName: "Соколова Мария Ивановна", role: "doctor", active: true }],
				chairs: [{ id: "ch-1", name: "Кресло 1", active: true }],
			},
			patients: [],
		});
		useAppStore.getState().setDashboard(dashboard);

		const leadA: InboxConversation = {
			key: "telegram:lead-a",
			channel: "telegram",
			senderId: "79991000001",
			senderName: "Лид Первый",
			patientId: null,
			patientName: null,
			phone: "+7 999 100-00-01",
			lastMessage: "Болит зуб",
			lastMessageAt: "2026-12-30T09:00:00.000Z",
			lastMessageDirection: "inbound",
			unreadCount: 1,
			isIntercepted: true,
			interceptedBy: "Администратор",
			leadId: "lead-a",
			leadStatus: "new",
		};
		const leadB: InboxConversation = {
			...leadA,
			key: "telegram:lead-b",
			senderId: "79991000002",
			senderName: "Лид Второй",
			phone: "+7 999 100-00-02",
			leadId: "lead-b",
		};

		const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
		const htmlA = renderToStaticMarkup(
			React.createElement(
				QueryClientProvider,
				{ client: qc },
				React.createElement(
					AppLogicProvider,
					{ value: { dashboard } },
					React.createElement(OmnichannelOperatorDeskView, {
						desk: buildDeskForUnlinkedLead(leadA, "CITO! Острая боль"),
					}),
				),
			),
		);
		const htmlB = renderToStaticMarkup(
			React.createElement(
				QueryClientProvider,
				{ client: qc },
				React.createElement(
					AppLogicProvider,
					{ value: { dashboard } },
					React.createElement(OmnichannelOperatorDeskView, {
						desk: buildDeskForUnlinkedLead(leadB, "Первичный осмотр"),
					}),
				),
			),
		);

		assert.ok(htmlA.includes("Лид Первый"));
		assert.ok(htmlA.includes("Срочная запись: острая боль"));
		assert.ok(htmlB.includes("Лид Второй"));
		assert.equal(htmlB.includes("Лид Первый"), false);
		assert.equal(htmlB.includes("Срочная запись: острая боль"), false);
		assert.ok(htmlB.includes("Быстрая запись на приём"));
	});

	it("4. Removes Class B commercial brands in endo bridge, safety alternative, and 804n name while keeping Class A input matching", () => {
		const bannedBrandRe =
			/BioRoot|AH Plus|Dentsply|Filtek|Estelite|Single Bond|UltraCal|Esthet-X|Sanctuary|Nic Tone|Reciproc|ProTaper|WaveOne|System B/i;

		for (const tier of ["low", "moderate", "severe"] as const) {
			const data = buildEndoFixture(tier);
			const mappedCanals = mapComputedCanalsToEndoCanalData(36, data.canals, data.recommendedTaper);
			const suite = buildEndoTreatmentPlanSuite({ toothFdi: 36, clinicalData: data });
			const soap = buildEndoDiarySoapEntry({ toothFdi: 36, clinicalData: data });

			const combined = JSON.stringify({ mappedCanals, suite, soap });
			assert.equal(bannedBrandRe.test(combined), false, `Found banned brand in endo bridge for tier=${tier}: ${combined}`);
		}

		const severeSuite = buildEndoTreatmentPlanSuite({ toothFdi: 36, clinicalData: buildEndoFixture("severe") });
		assert.ok(severeSuite.items.some((i) => i.materials?.includes("биокерамический силер")));
		const mildSuite = buildEndoTreatmentPlanSuite({ toothFdi: 36, clinicalData: buildEndoFixture("low") });
		assert.ok(mildSuite.items.some((i) => i.materials?.includes("эпоксидный силер")));
		assert.ok(mildSuite.items.some((i) => i.materials?.includes("Светоотверждаемый нанокомпозит, универсальная адгезивная система")));

		// procedureSafetyChecker: alternative has no UltraCal XS, input contraindication matching stays active
		const iodineRes = checkProcedureSafety("Повязка бетадин", { hasIodineAllergy: true });
		assert.equal(iodineRes.isAllowed, false);
		assert.equal(iodineRes.severity, "critical");
		const iodineAlt = iodineRes.alternatives.join(" ");
		assert.ok(iodineAlt.includes("чистый гидроксид кальция без йодоформа"));
		assert.equal(/UltraCal/i.test(iodineAlt), false);

		const metapexRes = checkProcedureSafety("Обработка метапекс", { hasIodineAllergy: true });
		assert.equal(metapexRes.isAllowed, false);

		// manipulations804n: visible name has no brands, Class A STT matching patterns still fire
		const compositeRule = KNOWN_MANIPULATIONS_804N.find((r) => r.code804n === "A16.07.002.010");
		assert.ok(compositeRule);
		assert.equal(bannedBrandRe.test(compositeRule.name), false, `Composite rule name leaked brand: ${compositeRule.name}`);
		assert.equal(compositeRule.name, "Восстановление зуба пломбой из светоотверждаемого композита");

		for (const spoken of ["пломба эстет икс а два", "пломба эстелайт а три", "реставрация филтек"]) {
			const matched = extractProcedures804n(spoken, 46);
			const hit = matched.find((p) => p.code804n === "A16.07.002.010");
			assert.ok(hit, `Class A STT matching broke for '${spoken}'`);
			assert.equal(bannedBrandRe.test(hit.name), false);
		}
	});
});
