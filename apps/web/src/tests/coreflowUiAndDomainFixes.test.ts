import assert from "node:assert/strict";
import { describe, test } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { computePastDebtKopecksFromInvoices } from "../components/cashbox/studioModules/useCashRegisterStudioState.js";
import { resolveEffectiveBillingSummary } from "../views/financeView/useFinanceView.js";
import { parseAccountingAdjustmentNotesPayload } from "../components/cashbox/studioModules/reconciliation/shiftReconciliationHelpers.js";
import {
	computeChairElapsed,
	isChairTimerStale,
} from "../components/visit/visitTimerModules/visitTimerClockEngine.js";
import { resolveServiceMarginDisplay } from "../components/catalog/pricelist/PricelistStudioTableView.js";
import { deduplicateActiveServiceCatalog } from "../components/settings/pricesTab/useSettingsPricesLogic.js";
import { resolveSettingsMobileHeaderTitle } from "../features/settings-onboarding/shell/SettingsWorkspaceShell.js";
import { Raster3dToothLayer } from "../components/odontogram/gate0/hybrid3d/Raster3dToothLayer.js";
import { OdontogramIdPrefixContext } from "../components/odontogram/gate0/OdontogramSharedDefsContext.js";
import { computeEffectiveChairAssignments } from "../components/schedule/grid/chairDuty/effectiveChairAssignmentsBuilder.js";
import { FinanceLedger } from "../FinanceLedger.js";
import { buildAllergyAwareAnamnesisNorm, formatAnamnesisStrings } from "../components/visit/anamnesisTab/useAnamnesisAutosave.js";
import { ChairsideProtocolsSection } from "../components/visit/mobileChairside/ChairsideProtocolsSection.js";
import { ChairsideTeethQuickSelector } from "../components/visit/mobileChairside/ChairsideTeethQuickSelector.js";
import { DoctorShiftVisitItem } from "../components/shift/visitsKpi/DoctorShiftVisitItem.js";
import { PricesFilterToolbar } from "../components/settings/pricesTab/PricesFilterToolbar.js";
import type { Appointment, Chair, Dashboard, ServiceCatalogItem, StaffMember } from "@dental/shared";

describe("CoreFlow UI/Domain Regression Suite (Cashbox, Wheeler Dark Mode, Pricelist, Visit Timer, Schedule)", () => {
	test("1. Cashbox past debt excludes draft/cancelled/refunded invoices and Finance keeps canonical debt SSOT", () => {
		const debtKopecks = computePastDebtKopecksFromInvoices({
			invoices: [
				{ id: "01a00000-0000-0006-0000-000000000001", status: "draft", totalAmountKopecks: 5000000 },
				{ id: "01a00000-0000-0006-0000-000000000002", status: "cancelled", totalAmountKopecks: 2000000 },
				{ id: "01a00000-0000-0006-0000-000000000003", status: "refunded", totalAmountKopecks: 1200000 },
				{ id: "01a00000-0000-0006-0000-000000000004", status: "issued", remainingAmountKopecks: 1500000 },
				{ id: "01a00000-0000-0006-0000-000000000005", status: "partially_paid", totalAmountKopecks: 1000000, paidAmountKopecks: 400000 },
			],
		});
		assert.strictEqual(debtKopecks, 2100000n, "draft/cancelled/refunded не должны попадать в долг пациента");

		const financeSummary = resolveEffectiveBillingSummary({
			billingSummary: {
				totalDueRub: 15000,
				totalPaidRub: 926290,
				totalPlannedRub: 941290,
				taxDeductionEligibleRub: 906290,
			},
			pendingCheckout: {
				patientId: "p1",
				patientName: "Кузнецов М. В.",
				services: [{ name: "Консультация", priceRub: 7700, quantity: 1 }],
				totalDueRub: 7700,
			},
		});
		assert.strictEqual(
			financeSummary?.totalDueRub,
			15000,
			"Один счёт на 7 700 ₽ не должен затирать общий канонический долг пациента 15 000 ₽",
		);

		const notes = parseAccountingAdjustmentNotesPayload({
			notes: [
				{ id: "01a00000-0000-0006-0000-000000000002", noteKind: "credit_note", signedDeltaKopecks: -50000 },
				{ id: "01a00000-0000-0006-0000-000000000003", noteKind: "credit_note", signedDeltaKopecks: -70000 },
				{ id: "   ", noteKind: "credit_note", signedDeltaKopecks: -1000 },
			],
		});
		assert.strictEqual(notes.length, 2, "Запись с пустым/пробельным id должна отбрасываться");
		assert.strictEqual(notes[0]?.noteNumber, "00000002");
		assert.strictEqual(notes[1]?.noteNumber, "00000003");
		assert.notStrictEqual(notes[0]?.noteNumber, notes[1]?.noteNumber, "Fallback noteNumber не должен коллизить по префиксу UUIDv7");

		const collidingTailNotes = parseAccountingAdjustmentNotesPayload({
			notes: [
				{ id: "batch-alpha-00000009", noteKind: "debit_note", signedDeltaKopecks: 10000 },
				{ id: "batch-beta-00000009", noteKind: "debit_note", signedDeltaKopecks: 20000 },
			],
		});
		assert.notStrictEqual(
			collidingTailNotes[0]?.noteNumber,
			collidingTailNotes[1]?.noteNumber,
			"Два разных не-UUID идентификатора с общим хвостом не должны получать одинаковый fallback noteNumber",
		);
	});

	test("2. Wheeler 2.5D Dark Mode renders natural teeth WITHOUT CSS filter on SVG <g> and 2 simultaneous instances have 0 SVG #id collisions", () => {
		const defaultLayers = {
			healthy: true,
			showBadge: true,
		};

		const renderArchInstance = (prefix: string) =>
			renderToStaticMarkup(
				React.createElement(
					OdontogramIdPrefixContext.Provider,
					{ value: prefix },
					React.createElement(
						"div",
						null,
						[18, 16, 11, 21, 28, 48, 38].map((toothNumber) =>
							React.createElement(Raster3dToothLayer, {
								key: toothNumber,
								toothNumber,
								layers: defaultLayers,
								isDark: true,
								zoom: 0.33,
							}),
						),
					),
				),
			);

		const htmlA = renderArchInstance("archA");
		const htmlB = renderArchInstance("archB");

		// 1. Natural teeth sprites actually rendered in Dark Mode
		assert.match(htmlA, /t18\.webp/);
		assert.match(htmlA, /t11\.webp/);
		assert.match(htmlA, /t38\.webp/);
		// 2. Zero CSS `filter:brightness(...)` on SVG <g> (Chromium Dark Mode blanking root cause!)
		assert.ok(!htmlA.includes("brightness(0.86)"), "SVG <g> не должен содержать CSS filter brightness(0.86), убивающий 31 зуб в Dark Mode");
		assert.ok(!htmlA.includes("grayscale(1)"), "SVG <g> не должен содержать CSS filter grayscale(1)");

		// 3. Zero colliding SVG #id across 2 simultaneous instances
		const extractIds = (html: string) =>
			new Set(
				Array.from(html.matchAll(/\bid="([^"]+)"/g))
					.map((m) => m[1])
					.filter((id): id is string => typeof id === "string" && id.length > 0),
			);
		const idsA = extractIds(htmlA);
		const idsB = extractIds(htmlB);
		assert.ok(idsA.size > 10, "Ожидаются SVG defs id в первом экземпляре");
		assert.ok(idsB.size > 10, "Ожидаются SVG defs id во втором экземпляре");
		const collisions = [...idsA].filter((id) => idsB.has(id));
		assert.deepStrictEqual(collisions, [], `Обнаружены коллизии SVG #id между двумя экземплярами: ${collisions.join(", ")}`);
	});

	test("3. Pricelist: no fake 100% margin when cost=0/null, mobile title is 'Прейскурант', inactive & duplicate rows removed", () => {
		const zeroCost = resolveServiceMarginDisplay(110000, 0);
		assert.strictEqual(zeroCost.hasCost, false);
		assert.strictEqual(zeroCost.marginPercent, null);
		assert.strictEqual(zeroCost.label, "—");

		const nullCost = resolveServiceMarginDisplay(110000, null);
		assert.strictEqual(nullCost.hasCost, false);

		const realCost = resolveServiceMarginDisplay(100000, 30000);
		assert.strictEqual(realCost.hasCost, true);
		assert.strictEqual(realCost.marginPercent, 70);
		assert.strictEqual(realCost.label, "70%");

		assert.strictEqual(
			resolveSettingsMobileHeaderTitle("clinical", "prices", "Медкарта и прейскурант"),
			"Прейскурант",
		);
		assert.strictEqual(
			resolveSettingsMobileHeaderTitle("clinical", "templates", "Медкарта и прейскурант"),
			"Медкарта",
		);

		const deduped = deduplicateActiveServiceCatalog([
			{ id: "1", organizationId: "o1", code: "A11.07.010", title: "Введение лекарственных препаратов", category: "therapy", specialty: "therapist", basePriceRub: 1100, durationMinutes: 15, taxDeductible: true, active: false } as ServiceCatalogItem,
			{ id: "2", organizationId: "o1", code: "A11.07.010", title: "Введение лекарственных препаратов", category: "therapy", specialty: "therapist", basePriceRub: 1100, durationMinutes: 15, taxDeductible: true, active: true } as ServiceCatalogItem,
			{ id: "3", organizationId: "o1", code: "A11.07.010", title: "Введение лекарственных препаратов", category: "therapy", specialty: "therapist", basePriceRub: 1100, durationMinutes: 15, taxDeductible: true, active: true } as ServiceCatalogItem,
		]);
		assert.strictEqual(deduped.length, 1, "Неактивные и дублирующие строки A11.07.010 должны схлопываться в 1 активную услугу");
		assert.strictEqual(deduped[0]?.id, "2");
	});

	test("4. Visit timer does NOT tick 113:01:05 for stale startedAt (>8h ago)", () => {
		const nowMs = Date.parse("2026-12-26T12:00:00Z");
		const staleStartIso = new Date(nowMs - 113 * 3600 * 1000 - 65 * 1000).toISOString();
		const freshStartIso = new Date(nowMs - 25 * 60 * 1000 - 12 * 1000).toISOString();

		assert.strictEqual(isChairTimerStale(staleStartIso, nowMs), true);
		const staleLabel = computeChairElapsed(staleStartIso, { nowMs, clinicTimezone: "Europe/Moscow" });
		assert.ok(!staleLabel.includes("113:"), `Таймер не должен показывать абсурдные 113 часов: ${staleLabel}`);
		assert.match(staleLabel, /^Начат \d{2}\.\d{2} \d{2}:\d{2}$/);

		assert.strictEqual(isChairTimerStale(freshStartIso, nowMs), false);
		const freshLabel = computeChairElapsed(freshStartIso, { nowMs, clinicTimezone: "Europe/Moscow" });
		assert.strictEqual(freshLabel, "25:12");
	});

	test("5. Schedule Chair 1 with active in_treatment appointment infers duty doctor (no '+ Назначить врача' hole)", () => {
		const chairs: Chair[] = [
			{ id: "chair-1", organizationId: "o1", name: "Кабинет 1 (Терапия)", room: null, specialization: "therapist", active: true, hasXraySensor: true, hasMicroscope: false, hasSurgeryKit: false, notes: null, workingHours: null },
		];
		const doctors: StaffMember[] = [
			{ id: "doc-1", organizationId: "o1", fullName: "Соколов Алексей Владимирович", role: "doctor", specialties: ["therapist"], phone: null, email: null, active: true, color: "#0d9488", workingHours: null, createdAt: "2026-01-01T00:00:00Z", updatedAt: "2026-01-01T00:00:00Z" } as StaffMember,
		];
		const appts: Appointment[] = [
			{ id: "appt-1", organizationId: "o1", patientId: "p1", doctorUserId: "doc-1", assistantUserId: null, chairId: "chair-1", status: "in_treatment", startsAt: "2026-12-26T09:00:00Z", endsAt: "2026-12-26T10:00:00Z", reason: "Лечение кариеса", comment: null } as Appointment,
		];

		const assignments = computeEffectiveChairAssignments(chairs, doctors, false, undefined, undefined, appts);
		assert.strictEqual(assignments["chair-1"]?.doctorId, "doc-1");
		assert.strictEqual(assignments["chair-1"]?.doctorName, "Соколов Алексей Владимирович");
	});

	test("6. CoreFlow R2: FinanceLedger never renders raw UUIDs or 'документ не найден'", () => {
		const archivedServiceUuid = "01a16329-7a0d-74d1-b1ce-dba1b54b3c43";
		const html = renderToStaticMarkup(
			React.createElement(FinanceLedger, {
				categoryLabels: {
					consultation: "Консультация",
					therapy: "Терапия",
					hygiene: "Гигиена",
					surgery: "Хирургия",
					implantology: "Имплантология",
					prosthetics: "Ортопедия",
					orthodontics: "Ортодонтия",
					periodontology: "Пародонтология",
					imaging: "Диагностика",
					pediatric: "Детская",
					other: "Прочее",
				},
				documents: [],
				formatDateTime: (v: string) => v,
				money: (v: number | null) => `${v ?? 0} ₽`,
				onFocusPaymentCapture: () => {},
				onGoToVisit: () => {},
				paymentFiscalReceiptLabel: () => "",
				paymentMethodLabels: { cash: "Наличные", card: "Карта", sbp: "СБП", bank_transfer: "Безнал", deposit: "Депозит", dms: "ДМС", certificate: "Сертификат", installment: "Рассрочка" } as Dashboard["payments"][number]["method"] extends infer M ? Record<M & string, string> : never,
				payments: [
					{
						id: "pay-1",
						method: "card",
						amountRub: 5000,
						documentId: "01a16329-0000-7000-8000-000000000099",
						invoiceId: null,
						paidAt: "2026-12-26T10:00:00Z",
						status: "paid",
					} as Dashboard["payments"][number],
					{
						id: "pay-2",
						method: "sbp",
						amountRub: 3000,
						documentId: "01a16329-0000-7000-8000-000000000088",
						invoiceId: "inv-1",
						paidAt: "2026-12-26T11:00:00Z",
						status: "paid",
					} as Dashboard["payments"][number],
				],
				serviceCatalog: [],
				treatmentItems: [
					{
						id: "ti-1",
						serviceId: archivedServiceUuid,
						snapshotServiceName: "Архивная чистка AirFlow",
						snapshotServiceCategory: "hygiene",
						unitPriceRub: 4500,
						quantity: 1,
						discountRub: 0,
						status: "planned",
					} as Dashboard["treatmentPlanItems"][number],
					{
						id: "ti-2",
						serviceId: "01a16329-7a0d-74d1-b1ce-dba1b54b3c44",
						unitPriceRub: 1500,
						quantity: 1,
						discountRub: 0,
						status: "planned",
					} as Dashboard["treatmentPlanItems"][number],
				],
				treatmentStatusLabels: { proposed: "Предложено", planned: "Запланировано", in_progress: "В работе", completed: "Выполнено", cancelled: "Отменено" },
			}),
		);
		assert.ok(!html.includes(archivedServiceUuid), "FinanceLedger must NEVER render raw serviceId UUID");
		assert.ok(!html.includes("01a16329-7a0d-74d1-b1ce-dba1b54b3c44"), "FinanceLedger must NEVER fall back to raw UUID");
		assert.ok(html.includes("Архивная чистка AirFlow"), "Must use snapshotServiceName for archived services");
		assert.ok(html.includes("Стоматологическая услуга"), "Must use honest Russian fallback when snapshotServiceName is missing");
		assert.ok(html.includes("Гигиена"), "Must use snapshotServiceCategory label");
		assert.ok(!html.includes("документ не найден"), "Must NEVER render 'документ не найден'");
		assert.ok(html.includes("Платёж по плану лечения"), "Polymorphic plan documentId gets calm label");
		assert.ok(html.includes("Платёж по счёту"), "Invoice documentId gets calm label");
	});

	test("7. CoreFlow R2: Anamnesis norm NEVER writes 'Аллергии не выявлены' when patient has Lidocaine allergy", () => {
		const allergyNorm = buildAllergyAwareAnamnesisNorm({ allergies: "Лидокаин" });
		assert.ok(!allergyNorm.toLowerCase().includes("не отягощен"), `Contradictory 'не отягощен' found: ${allergyNorm}`);
		assert.ok(!allergyNorm.toLowerCase().includes("аллергии не выявлены"), `Contradictory 'аллергии не выявлены' found: ${allergyNorm}`);
		assert.ok(allergyNorm.includes("Лидокаин"), `Lidocaine must appear in anamnesis norm: ${allergyNorm}`);

		const formatted = formatAnamnesisStrings(
			{
				allergiesMap: {},
				risksList: [],
				antiName: "",
				bisName: "",
				pregTrim: "trimester_2",
				historyList: [],
				complaintsList: [],
				notesText: "",
			},
			"Лидокаин",
		);
		assert.ok(!formatted.fullAnamnesisText.includes("Аллергии не выявлены"), "Must not erase patient Lidocaine allergy");
		assert.ok(formatted.fullAnamnesisText.includes("Лидокаин"), "Must keep patient Lidocaine allergy in diary text");

		const emptyUnconfirmed = formatAnamnesisStrings(
			{
				allergiesMap: {},
				risksList: [],
				antiName: "",
				bisName: "",
				pregTrim: "trimester_2",
				historyList: [],
				complaintsList: [],
				notesText: "",
			},
			"",
		);
		assert.ok(
			!emptyUnconfirmed.fullAnamnesisText.includes("Аллергии не выявлены"),
			"Unconfirmed empty allergies must NOT fabricate 'Аллергии не выявлены'",
		);

		const nestedAllergyNorm = buildAllergyAwareAnamnesisNorm({
			allergies: "",
			clinicalSafetyProfile: { hasLidocaineAllergy: true },
		});
		assert.ok(nestedAllergyNorm.includes("Лидокаин"), "Must detect nested clinicalSafetyProfile Lidocaine allergy");
		assert.ok(!nestedAllergyNorm.toLowerCase().includes("не отягощен"));

		const cleanNorm = buildAllergyAwareAnamnesisNorm({ allergies: "" });
		assert.ok(cleanNorm.includes("Аллергоанамнез не отягощен"), "Clean patient without allergies still gets fast norm");
	});

	test("8. CoreFlow R2: Mobile #visit Step 2 omits weight/cardiorisk calculator (Mandate 8y), shortens norm button, #pricelist wraps cleanly, #shift isolates doctor name", () => {
		const step2Html = renderToStaticMarkup(
			React.createElement(ChairsideProtocolsSection, {
				currentStep: "exam",
				visitNoteForm: {},
				updateVisitNoteField: () => {},
				activePatient: { id: "p-1", fullName: "Тестова Анна", allergies: "Лидокаин" },
				activeAppointment: null,
				loadedTreatmentPlan: null,
				isStageTaken: false,
				onTakeStage: () => {},
				activeQuadrant: 1,
				onQuadrantChange: () => {},
				toothStateByCode: {},
				setToothState: () => {},
				billingItems: [],
				totalBillingAmountRub: 0,
				onAddBillingItem: () => {},
				onRemoveBillingItem: () => {},
				isCheckoutSheetOpen: false,
				onCloseCheckoutSheet: () => {},
				onConfirmCheckout: () => {},
			}),
		);
		assert.ok(!step2Html.includes("Вес пациента"), "Step 2 must NOT render forbidden weight calculator (Mandate 8y)");
		assert.ok(!step2Html.includes("Кардиориск"), "Step 2 must NOT render cardio risk bar on first layer");
		assert.ok(step2Html.includes("Норма (интактный ряд)"), "Step 2 norm button must use short label without clipping");
		assert.ok(step2Html.includes("Нажмите на номер зуба"), "Step 2 must guide doctor to tooth status palette");

		const toolbarHtml = renderToStaticMarkup(
			React.createElement(PricesFilterToolbar, {
				selectedCategoryFilter: "all",
				onSelectCategoryFilter: () => {},
				searchQuery: "",
				onSearchChange: () => {},
				isSeedingBaseline: false,
				onExportCsv: () => {},
				isNativeScannerDropzoneOpen: false,
				onToggleNativeScannerDropzone: () => {},
				onOpenServicePricelistModal: () => {},
				onOpenNewServiceModal: () => {},
			}),
		);
		assert.ok(toolbarHtml.includes("flex-wrap sm:flex-nowrap"), "Pricelist toolbar must wrap search onto full row on mobile");

		const shiftHtml = renderToStaticMarkup(
			React.createElement(DoctorShiftVisitItem, {
				app: { id: "a-1", patientId: "p-1", startsAt: "2026-12-26T09:00:00Z", endsAt: "2026-12-26T10:00:00Z", status: "confirmed", reason: "Примерка циркониевой коронки на винтовой фиксации" },
				patient: { id: "p-1", fullName: "Воронов Дмитрий" },
				doctor: { id: "d-1", fullName: "Соколов Алексей Владимирович" },
				isCurrent: false,
				manyDoctors: true,
			}),
		);
		assert.ok(shiftHtml.includes("line-clamp-2"), "Shift visit reason must allow 2 lines");
		assert.ok(shiftHtml.includes("Соколов Алексей Владимирович"), "Doctor name must be rendered on its own meta line without clipping behind reason");
		assert.ok(!shiftHtml.includes("· Соколов"), "Doctor name must be separated from reason string");

		const teethHtml = renderToStaticMarkup(
			React.createElement(ChairsideTeethQuickSelector, {
				activeQuadrant: 1,
				onQuadrantChange: () => {},
				toothStateByCode: {},
			}),
		);
		assert.ok(teethHtml.includes("Норма (интактный ряд)"));
	});
});
