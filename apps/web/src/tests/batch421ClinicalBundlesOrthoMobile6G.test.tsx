import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
	BOLTON_NORMS,
	calculateBoltonIndex,
	calculatePercentDiscountKopecksBigInt,
	type Appointment,
} from "@dental/shared";
import {
	createChairsideEndoBundle,
	createChairsidePeriodontitisBundle,
	expandToothDiagnosisToClinicalBundle,
} from "../components/odontogram/treatmentEstimatorBundles";
import {
	CANONICAL_CLINICAL_STAGES,
	INTACT_PREVENTION_STAGES_ECONOMY,
	INTACT_PREVENTION_STAGES_OPTIMUM,
	INTACT_PREVENTION_STAGES_PREMIUM,
	INTACT_PREVENTION_TIERS,
	buildAdaptiveCanonicalStages,
} from "../components/treatment-plans/catalogPresets/presetCanonicalTiers";
import { TreatmentPlanContractSignatures } from "../components/treatment-plans/TreatmentPlanContractSignatures";
import { normalizeThreeTierComparisonInput } from "../components/treatment-plans/threeTier/threeTierMapper";
import type { PlanPriceCatalogItem } from "../components/treatment-plans/planPricing";
import {
	ENDO_OBTURATION_SPEC,
	ENDO_PREP_SPEC,
	ORDER_804N_PROCEDURES,
	calculateLiveInvoiceItems,
	formatLiveInvoiceMoneyOrDash,
	type ClinicServiceCatalogEntry,
	type LiveInvoiceCashierExport,
} from "../components/odontogram/odontogramLiveInvoiceCalculations";
import {
	computeLiveInvoiceDiscount,
	computeLiveInvoiceGrossTotal,
} from "../components/odontogram/liveInvoiceTotals";
import { exportLiveInvoiceToCashier } from "../components/odontogram/liveInvoiceActions";
import { LiveInvoiceItemRow } from "../components/odontogram/LiveInvoiceItemRow";
import { OrthodonticsTabsContent } from "../components/orthodontics/OrthodonticsTabsContent";
import type { OrthoProtocolState } from "../components/orthodontics/orthodonticsCatalogData";
import { ScheduleMobileBottomBar } from "../components/schedule/mobile/ScheduleMobileBottomBar";
import { ScheduleMobileAgendaView } from "../components/schedule/mobile/ScheduleMobileAgendaView";
import { ScheduleMobileTimelineRow } from "../components/schedule/mobile/ScheduleMobileTimelineRow";
import {
	createTestAppointment,
	createTestChair,
	createTestDashboard,
	createTestPatient,
	createTestStaffMember,
} from "../components/schedule/__tests__/scheduleTestFixtures";
import { useWorkspaceProfileStore } from "../hooks/useWorkspaceProfile";

const SAMPLE_BUNDLE_CATALOG: readonly PlanPriceCatalogItem[] = [
	{
		id: "svc-anesth",
		code: "B01.003.004.005",
		order804nCode: "B01.003.004.005",
		title: "Местная анестезия",
		category: "Анестезия",
		basePriceRub: 800,
		active: true,
	},
	{
		id: "svc-endo-prep",
		code: "A16.07.030.001",
		order804nCode: "A16.07.030.001",
		title: "Обработка корневого канала",
		category: "Эндодонтия",
		basePriceRub: 3500,
		active: true,
	},
	{
		id: "svc-endo-obt",
		code: "A16.07.008.002",
		order804nCode: "A16.07.008.002",
		title: "Пломбирование корневого канала",
		category: "Эндодонтия",
		basePriceRub: 3000,
		active: true,
	},
	{
		id: "svc-pulpotomy",
		code: "A16.07.008.001",
		order804nCode: "A16.07.008.001",
		title: "Пульпотомия временного зуба",
		category: "Детская терапия",
		basePriceRub: 5800,
		active: true,
	},
	{
		id: "svc-ped-extract",
		code: "A16.07.001",
		order804nCode: "A16.07.001",
		title: "Удаление временного зуба",
		category: "Детская хирургия",
		basePriceRub: 1800,
		active: true,
	},
];

const EMPTY_ORTHO_PROTOCOL: OrthoProtocolState = {
	applianceSystem: "metal_self_ligating",
	slotSize: "0.022",
	prescription: "MBT",
	upperWireAlloy: "NiTi",
	upperWireSection: "0.014",
	lowerWireAlloy: "NiTi",
	lowerWireSection: "0.014",
	upperWireState: "",
	lowerWireState: "",
	activeElasticsId: null,
	selectedActions: [],
	alignerStageCurrent: 1,
	alignerStageTotal: 20,
	alignerAttachmentsCount: 0,
	alignerIprMm: 0,
	completedPhotoSlots: [],
	angleClass: "class_1",
	overjetMm: 2,
	overbiteMm: 2,
	crossbite: false,
	midlineShiftMm: 0,
	clinicalNotes: "",
	trgValues: {},
};

const APPOINTMENT_LABELS: Record<Appointment["status"], string> = {
	planned: "Запланирован",
	confirmed: "Подтверждён",
	arrived: "Пришёл",
	in_treatment: "В кресле",
	completed: "Завершён",
	cancelled: "Отменён",
	no_show: "Не явился",
};

describe("Batch421 Web: Clinical Bundles, Presets, Live Invoice, Ortho Lower-12 & Mobile Schedule", () => {
	it("1. treatmentEstimatorBundles: Missing does not extract, respects canalsCount/isDeciduous, honest issue kind, UUIDv7 IDs", () => {
		const missingItems = expandToothDiagnosisToClinicalBundle(46, "Missing", SAMPLE_BUNDLE_CATALOG);
		assert.deepEqual(missingItems, [], "Missing tooth must never generate extraction + anesthesia");

		const upperMolarEndo = createChairsideEndoBundle(16, SAMPLE_BUNDLE_CATALOG, { includeIsolation: false });
		const prep = upperMolarEndo.find((i) => i.id.startsWith("endo_prep_16_"));
		const obt = upperMolarEndo.find((i) => i.id.startsWith("endo_obturation_16_"));
		assert.ok(prep && obt, "Permanent endo bundle must contain prep and obturation");
		assert.equal(prep.quantity, 4, "Upper molar 16 defaults to 4 canals");
		assert.equal(obt.quantity, 4);

		const customCanalsEndo = createChairsideEndoBundle(36, SAMPLE_BUNDLE_CATALOG, {
			canalsCount: 2,
			includeIsolation: false,
		});
		assert.equal(customCanalsEndo.find((i) => i.id.startsWith("endo_prep_36_"))?.quantity, 2);
		assert.equal(customCanalsEndo.find((i) => i.id.startsWith("endo_obturation_36_"))?.quantity, 2);

		// Unique UUIDv7 suffix instead of Date.now() collisions
		const repeatPrep = createChairsideEndoBundle(16, SAMPLE_BUNDLE_CATALOG, { includeIsolation: false })
			.find((i) => i.id.startsWith("endo_prep_16_"));
		assert.ok(repeatPrep);
		assert.notEqual(prep.id, repeatPrep.id);
		assert.match(prep.id, /^endo_prep_16_[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-/i);

		// Deciduous teeth route to pulpotomy (pulpitis) and extraction (periodontitis)
		const decPulpitis = createChairsideEndoBundle(54, SAMPLE_BUNDLE_CATALOG, { includeAnesthesia: false });
		assert.equal(decPulpitis.length, 1);
		assert.equal(decPulpitis[0]?.priceId, "svc-pulpotomy");
		assert.equal(decPulpitis[0]?.quantity, 1);

		const decPerio = createChairsidePeriodontitisBundle(65, SAMPLE_BUNDLE_CATALOG, { includeAnesthesia: false });
		assert.equal(decPerio.length, 1);
		assert.equal(decPerio[0]?.priceId, "svc-ped-extract");

		// Empty vs partial catalog issue kind
		const emptyBundle = expandToothDiagnosisToClinicalBundle(14, "Caries", []);
		assert.ok(emptyBundle.length >= 2);
		assert.equal(emptyBundle[0]?.priceId, null);
		assert.equal(emptyBundle[0]?.price, null);
		assert.equal(emptyBundle[0]?.issue?.kind, "catalog_empty");

		const partialCatalog: readonly PlanPriceCatalogItem[] = [
			{
				id: "svc-only-other",
				code: "Z99.01",
				title: "Другая услуга",
				category: "Прочее",
				basePriceRub: 500,
				active: true,
			},
		];
		const missingFromCatalogBundle = expandToothDiagnosisToClinicalBundle(14, "Caries", partialCatalog);
		assert.equal(missingFromCatalogBundle[0]?.priceId, null);
		assert.equal(missingFromCatalogBundle[0]?.issue?.kind, "not_in_catalog");
	});

	it("2. presetCanonicalTiers: hygiene warrantyYears=0, no banned brands/SPA/star, unified A11.07.012, adaptive stages, honest 0-year warranty text", () => {
		for (const tier of INTACT_PREVENTION_TIERS) {
			assert.equal(tier.warrantyYears, 0, `Hygiene tier ${tier.tierId} must have warrantyYears=0`);
			assert.equal(tier.title.includes("★"), false);
		}
		assert.equal(INTACT_PREVENTION_TIERS.find((t) => t.tierId === "optimum")?.title, "Оптимум");

		const serialized = JSON.stringify(
			{
				INTACT_PREVENTION_TIERS,
				CANONICAL_CLINICAL_STAGES,
				INTACT_PREVENTION_STAGES_ECONOMY,
				INTACT_PREVENTION_STAGES_OPTIMUM,
				INTACT_PREVENTION_STAGES_PREMIUM,
			},
			(_key, value: unknown) => (typeof value === "bigint" ? value.toString() : value),
		);
		for (const banned of [
			"EMS Prophylaxis",
			"GBT EMS",
			"SPA-протокол",
			"Швейцарские имплант",
			"Швейцарская имплант",
			"материалы РФ",
			"A11.07.024",
			"★ Оптимум",
		]) {
			assert.equal(serialized.includes(banned), false, `Found banned text/code: ${banned}`);
		}
		assert.ok(serialized.includes("A11.07.012"));

		const healthyOnlyStages = buildAdaptiveCanonicalStages({
			pathologies: [{ toothNumber: 11, state: "Healthy" }],
		});
		assert.equal(healthyOnlyStages.some((s) => s.id === "stage-2-therapy"), false);
		assert.equal(healthyOnlyStages.some((s) => s.id === "stage-3-surgery"), false);

		const cariesStages = buildAdaptiveCanonicalStages({
			pathologies: [{ toothNumber: 16, state: "Caries" }],
		});
		assert.equal(cariesStages.some((s) => s.id === "stage-2-therapy"), true);

		// Contract & three-tier mapper must never coerce warrantyYears=0 to "1 год"
		const mapped = normalizeThreeTierComparisonInput({ tiers: INTACT_PREVENTION_TIERS });
		for (const tier of mapped) {
			assert.equal(tier.warrantyLabelRu, "Без отдельной гарантии");
		}
		const optHygiene = INTACT_PREVENTION_TIERS[1];
		assert.ok(optHygiene);
		const sigHtml = renderToStaticMarkup(
			React.createElement(TreatmentPlanContractSignatures, {
				tier: optHygiene,
				doctorFullName: "Орлов А.В.",
				qrPayload: "https://example.invalid/qr",
				patientName: "Тестовый Пациент",
			}),
		);
		assert.ok(sigHtml.includes("без отдельной гарантии"));
		assert.equal(sigHtml.includes("Оптимум» составляет: <strong>1 год"), false);
	});

	it("3. odontogramLiveInvoice: null without catalog, BigInt discount clamp [0,100], no /100 drift in cashier export", async () => {
		assert.equal(ORDER_804N_PROCEDURES.EndoPrep2Canals, undefined);
		assert.equal(ORDER_804N_PROCEDURES.EndoObturation4Canals, undefined);
		assert.equal(ENDO_PREP_SPEC.price, null);
		assert.equal(ENDO_OBTURATION_SPEC.price, null);

		const unpricedItems = calculateLiveInvoiceItems([{ toothNumber: 16, state: "Caries" }]);
		assert.equal(unpricedItems.length, 1);
		assert.equal(unpricedItems[0]?.price, null);
		assert.equal(unpricedItems[0]?.amountKopecks, null);
		assert.equal(unpricedItems[0]?.grossAmountKopecks, null);
		assert.equal(unpricedItems[0]?.netKopecks, null);
		assert.equal(unpricedItems[0]?.priceMissing, true);
		assert.equal(computeLiveInvoiceGrossTotal(unpricedItems), 0);
		assert.equal(formatLiveInvoiceMoneyOrDash(null), "Не в прайсе");

		const rowHtml = renderToStaticMarkup(
			React.createElement(LiveInvoiceItemRow, {
				item: unpricedItems[0]!,
				onUpdateQty: () => {},
				onExcludeItem: () => {},
			}),
		);
		assert.ok(rowHtml.includes("Не в прайсе"));
		assert.equal(rowHtml.includes("NaN"), false);

		// Discount clamping + BigInt exact math
		const catalog: readonly ClinicServiceCatalogEntry[] = [
			{ order804nCode: "A16.07.002.010", title: "Пломба", priceKopecks: 100001, active: true },
		];
		const negDisc = calculateLiveInvoiceItems([{ toothNumber: 16, state: "Caries" }], {
			clinicServiceCatalog: catalog,
			discountPercent: -25,
		});
		assert.equal(negDisc[0]?.discountKopecks, 0);
		assert.equal(negDisc[0]?.amountKopecks, 100001);

		const overDisc = calculateLiveInvoiceItems([{ toothNumber: 16, state: "Caries" }], {
			clinicServiceCatalog: catalog,
			discountPercent: 150,
		});
		assert.equal(overDisc[0]?.discountKopecks, 100001);
		assert.equal(overDisc[0]?.amountKopecks, 0);

		const fracDisc = calculateLiveInvoiceItems([{ toothNumber: 16, state: "Caries" }], {
			clinicServiceCatalog: catalog,
			discountPercent: 14.1,
		});
		const expectedDiscBig = calculatePercentDiscountKopecksBigInt(100001n, 14.1);
		assert.equal(fracDisc[0]?.discountKopecks, Number(expectedDiscBig));
		assert.equal(fracDisc[0]?.amountKopecks, 100001 - Number(expectedDiscBig));
		assert.equal(computeLiveInvoiceDiscount(1000.01, -10), 0);
		assert.equal(computeLiveInvoiceDiscount(1000.01, 150), 1000.01);

		// Cashier export callback & POST payload check
		let capturedExport: LiveInvoiceCashierExport | null = null;
		await exportLiveInvoiceToCashier({
			baseItems: fracDisc,
			grossTotalPrice: 1000.01,
			totalDiscountRub: Number(expectedDiscBig) / 100,
			netTotalPrice: (100001 - Number(expectedDiscBig)) / 100,
			discountPercent: 14.1,
			onCreateInvoice: (inv) => {
				capturedExport = inv;
			},
		});
		assert.ok(capturedExport);
		assert.equal((capturedExport as LiveInvoiceCashierExport).grossTotalKopecks, 100001);
		assert.equal((capturedExport as LiveInvoiceCashierExport).discountKopecks, Number(expectedDiscBig));

		const origFetch = globalThis.fetch;
		let sentBody = "";
		globalThis.fetch = (async (_url: unknown, init?: RequestInit) => {
			sentBody = String(init?.body ?? "");
			return new Response(JSON.stringify({ ok: true }), { status: 201 });
		}) as typeof fetch;
		try {
			await exportLiveInvoiceToCashier({
				baseItems: fracDisc,
				grossTotalPrice: 1000.01,
				totalDiscountRub: Number(expectedDiscBig) / 100,
				netTotalPrice: (100001 - Number(expectedDiscBig)) / 100,
				discountPercent: 14.1,
				patientId: "11111111-1111-4111-8111-111111111111",
			});
			const parsed = JSON.parse(sentBody) as {
				items: Array<{ discountRub: number; totalRub: number; priceKopecks: number }>;
			};
			assert.equal(parsed.items[0]?.priceKopecks, 100001, "priceKopecks must be UNIT price before discount (createInvoiceHandler subtracts discountRub)");
			assert.equal(parsed.items[0]?.discountRub, Number(expectedDiscBig) / 100);
			assert.equal(parsed.items[0]?.totalRub, (100001 - Number(expectedDiscBig)) / 100);
		} finally {
			globalThis.fetch = origFetch;
		}
	});

	it("4. OrthodonticsTabsContent: renders bio-lower-12, Pont jaw labels, min-h-[44px], empty honest state, and shared BOLTON_NORMS math", () => {
		const boltonFull = calculateBoltonIndex(47, 36.3, 85, 77.6);
		assert.equal(boltonFull.anteriorCalculated, true);
		assert.equal(boltonFull.anteriorRatioPercent, BOLTON_NORMS.anteriorRatioPercent);
		assert.equal(boltonFull.overallCalculated, true);
		assert.equal(boltonFull.overallRatioPercent, BOLTON_NORMS.overallRatioPercent);

		const boltonMissingLower12 = calculateBoltonIndex(47, 36.3, 85, 0);
		assert.equal(boltonMissingLower12.overallCalculated, false);

		const html = renderToStaticMarkup(
			React.createElement(OrthodonticsTabsContent, {
				activeTab: "biometrics",
				protocol: EMPTY_ORTHO_PROTOCOL,
				setProtocol: () => {},
				selectedElasticSize: "",
				setSelectedElasticSize: () => {},
				handleToggleAction: () => {},
				handleSyncUpperToLower: () => {},
				handleAdvanceAlignerStep: () => {},
				handleTogglePhotoSlot: () => {},
				handleCopyText: () => {},
				soapSummary: "",
				memoText: "",
				onOpenPhotoModal: () => {},
				onOpenCephModal: () => {},
			}),
		);

		assert.ok(html.includes('id="bio-lower-12"'), "Missing bio-lower-12 input for overall Bolton");
		assert.ok(html.includes("Сумма 12 зубов НЧ (36–46, мм)"));
		assert.ok(html.includes("Ширина ВЧ в премолярах (14–24, мм)"));
		assert.ok(html.includes("Ширина ВЧ в молярах (16–26, мм)"));
		assert.ok(html.includes("min-h-[44px] md:h-8"));
		assert.equal(html.includes("!h-8"), false, "Fixed !h-8 must be removed from biometric inputs");
		assert.ok(html.includes("Введите замеры для расчёта"));
		assert.equal(html.includes(">Гармонично<"), false, "Empty biometrics must never show fake Гармонично badge");
		assert.ok(html.includes(`${BOLTON_NORMS.anteriorRatioPercent}% ± ${BOLTON_NORMS.anteriorTolerancePercent}%`));
		assert.ok(html.includes(`${BOLTON_NORMS.overallRatioPercent}% ± ${BOLTON_NORMS.overallTolerancePercent}%`));
	});

	it("5. ScheduleMobile: bottom bar uses --bottom-nav-height, labBadge is 44px button without truncate, gap row is keyboard accessible", () => {
		const bottomHtml = renderToStaticMarkup(
			React.createElement(ScheduleMobileBottomBar, {
				isVisible: true,
				onAction: () => {},
				label: "Новая запись",
			}),
		);
		assert.ok(bottomHtml.includes("var(--bottom-nav-height,68px)"));
		assert.ok(bottomHtml.includes("safe-area-inset-bottom"));
		assert.equal(bottomHtml.includes("bottom-[56px]"), false);

		const patients = [createTestPatient({ id: "pat-mob-1", fullName: "Тестовый Пациент" })];
		const appt = createTestAppointment({
			id: "appt-mob-1",
			patientId: "pat-mob-1",
			doctorUserId: "doc-mob-1",
			chairId: "chair-mob-1",
			status: "confirmed",
			startsAt: "2026-12-21T07:00:00.000Z",
			endsAt: "2026-12-21T07:30:00.000Z",
			reason: "Примерка коронки",
		});
		const dashboard = createTestDashboard({
			patients,
			appointments: [appt],
			clinicSettings: {
				staff: [createTestStaffMember({ id: "doc-mob-1", fullName: "Орлов Алексей" })],
				chairs: [createTestChair({ id: "chair-mob-1", name: "Кабинет 1" })],
				profile: { timezone: "Europe/Moscow" },
			},
		});
		const prevHasDentalLab = useWorkspaceProfileStore.getState().hasDentalLab;
		useWorkspaceProfileStore.setState({ hasDentalLab: true });
		const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
		try {
			const agendaHtml = renderToStaticMarkup(
				React.createElement(
					QueryClientProvider,
					{ client: queryClient },
					React.createElement(ScheduleMobileAgendaView, {
						dashboard,
						dateKey: "2026-12-21",
						appointments: [appt],
						onDateChange: () => {},
						patientName: (pts, id) => pts.find((p) => p.id === id)?.fullName ?? "Без пациента",
						formatTime: () => "10:00",
						toDateTimeLocalValue: () => "2026-12-21T10:00",
						appointmentLabels: APPOINTMENT_LABELS,
						timezone: "Europe/Moscow",
					}),
				),
			);
			assert.ok(agendaHtml.includes("calc(var(--bottom-nav-height,68px)+68px+env(safe-area-inset-bottom,0px))"));
			assert.equal(agendaHtml.includes("bottom-[125px]"), false);

			const labRowHtml = renderToStaticMarkup(
				React.createElement(ScheduleMobileTimelineRow, {
					item: {
						type: "appointment",
						appointment: appt,
						startsAtLocal: "10:00",
						endsAtLocal: "10:30",
						durationMinutes: 30,
					},
					effectiveDateKey: "2026-12-21",
					selectedDoctorId: null,
					selectedChairId: null,
					dashboard,
					patientName: () => "Тестовый Пациент",
					appointmentLabels: APPOINTMENT_LABELS,
					onSelectMobileAppt: () => {},
					matchedSlaAlert: {
						labOrderId: "ord-1",
						orderNumber: "ЗТЛ-1",
						labPartnerId: "lp-1",
						labPartnerName: "CAD",
						appointmentId: "appt-mob-1",
						appointmentStartsAt: "2026-12-21T07:00:00.000Z",
						hoursUntilAppointment: 3,
						orderStatus: "in_progress",
						toothFdi: "16",
						severity: "critical",
						title: "Задержка ЗТЛ",
						message: "Не готово",
					},
				}),
			);
			const btnMatch = /<button[^>]*data-testid="mobile-appointment-lab-badge-appt-mob-1"[^>]*>/.exec(labRowHtml);
			assert.ok(btnMatch, "labBadge must be rendered as an accessible <button>");
			assert.ok(btnMatch[0].includes("min-h-[44px]"), "labBadge button must have >=44px mobile touch height");

			const gapHtml = renderToStaticMarkup(
				React.createElement(ScheduleMobileTimelineRow, {
					item: {
						type: "gap",
						startsAt: "2026-12-21T06:00:00.000Z",
						endsAt: "2026-12-21T07:00:00.000Z",
						durationMinutes: 60,
						startsAtLocal: "09:00",
						endsAtLocal: "10:00",
					},
					effectiveDateKey: "2026-12-21",
					selectedDoctorId: null,
					selectedChairId: null,
					dashboard,
					patientName: () => "Без пациента",
					appointmentLabels: APPOINTMENT_LABELS,
					onSelectMobileAppt: () => {},
				}),
			);
			assert.ok(gapHtml.includes('role="button"'));
			assert.ok(gapHtml.includes('tabindex="0"'));
		} finally {
			useWorkspaceProfileStore.setState({ hasDentalLab: prevHasDentalLab });
			queryClient.clear();
		}
	});
});
