import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { buildAndSortNotifications } from "../components/notifications/PatientNotificationCenter.js";
import {
	calculateBipupillaryAlignment,
	calculateIncisalEdgeAlignment,
} from "../components/photography/math/facialAlignmentMath.js";
import { generateDetailedReceiptHtml } from "../components/portal/patientCabinet/documents/documentsDetailedReceipt.js";
import type {
	PatientInvoiceItem,
	PatientPersonalCabinetData,
} from "../components/portal/patientCabinet/patientCabinetEngine.js";
import { generatePatientDentalPassport } from "../components/portal/patientCabinet/patientDentalPassport.js";
import { DentePrintEngine } from "../components/print/DentePrintEngine.js";
import { normalizeImplantToSeg } from "../components/radiology/implantBoneDensityTelemetry.js";
import {
	addCbctServiceToTreatmentPlan,
	addCbctServiceToVisitFinanceAct,
} from "../components/radiology/implantBridge/implantFinanceBridge.js";
import { handlePrintBactericidalJournal } from "../components/sanpin/bactericidal/bactericidalPrintHelper.js";
import {
	calculateWasteNetWeight,
	calculateWasteWeights,
	calculateWasteWeightsFromGrams,
} from "../components/sanpin/waste/wasteWeightCalculators.js";
import { buildShiftCompletedServices } from "../components/shift/buildShiftCompletedServices.js";
import { clientLogger } from "../services/logging/clientLogger.js";
import { useDocumentStore } from "../store/documentStore.js";

function buildCabinetStub(overrides: Partial<PatientPersonalCabinetData> = {}): PatientPersonalCabinetData {
	return {
		patientId: "pat-1",
		fullName: "Иванов Сергей Петрович",
		phone: "+7 999 123-45-67",
		cardNumber: "MK-104",
		curatingDoctor: "Д-р Орлова Е.В.",
		loyaltyTierRu: "Базовый",
		cashbackEarnedRub: 0,
		nextVisit: null,
		appointments: [],
		treatmentPlans: [],
		consents: [],
		invoices: [],
		warranties: [],
		clinicInfo: {
			nameRu: "ООО «ДЕНТЕ»",
			inn: "7707083893",
			licenseNumber: "ЛО41-01137-77/00368421",
			timezone: "Europe/Moscow",
		},
		...overrides,
	};
}

describe("Silent-Number-Zero-Fallback Batch 2 — Strict Parsing & Anti-Zero 6G Suite", () => {
	it("buildShiftCompletedServices parses Russian spaces/NBSP/comma accurately and warns on 'abc' without NaN", (t) => {
		const warnMock = t.mock.method(clientLogger, "warn", () => {});

		const validItems = buildShiftCompletedServices({
			todayAppointments: [
				{
					id: "apt-1",
					patientId: "p-1",
					status: "completed",
					services: [
						{
							id: "srv-1",
							name: "Профгигиена",
							priceRub: "15 000,50",
							labCostRub: "2\u00A0500,25",
							materialCostRub: "1 200,50",
						},
					],
				},
				{
					id: "apt-2",
					patientId: "p-1",
					status: "completed",
					priceRub: "15\u00A0000,50",
					labCostRub: "abc",
					materialCostRub: "500,00",
				},
			],
			patientsById: new Map([["p-1", { id: "p-1", fullName: "Смирнов А.В.", cardNumber: "101" }]]),
			todayIso: "2026-08-25",
			staffById: new Map(),
		});

		assert.equal(validItems.length, 2);
		assert.equal(validItems[0]?.grossRevenueKop, 1500050);
		assert.equal(validItems[0]?.labCostKop, 250025);
		assert.equal(validItems[0]?.materialCostKop, 120050);

		assert.equal(validItems[1]?.grossRevenueKop, 1500050);
		assert.equal(Number.isNaN(validItems[1]?.labCostKop), false);
		assert.equal(validItems[1]?.materialCostKop, 50000);
		assert.equal(warnMock.mock.callCount(), 1, "Malformed 'abc' labCostRub must log a warning");
	});

	it("implantFinanceBridge adds to spaced/comma totals accurately and refuses to silently zero corrupted 'abc' total", (t) => {
		const warnMock = t.mock.method(clientLogger, "warn", () => {});

		useDocumentStore.setState({
			completedActTotalRub: "15 000,50",
			completedActServicesSummary: "",
			treatmentPlanEstimatedTotalRub: "15\u00A0000,50",
			treatmentPlanStages: "",
		});

		addCbctServiceToVisitFinanceAct({ toothFdi: 36, priceRub: 3800 });
		assert.equal(useDocumentStore.getState().completedActTotalRub, "18800.5");

		addCbctServiceToTreatmentPlan({ toothFdi: 36, priceRub: 3800 });
		assert.equal(useDocumentStore.getState().treatmentPlanEstimatedTotalRub, "18800.5");
		assert.equal(warnMock.mock.callCount(), 0);

		useDocumentStore.setState({ completedActTotalRub: "abc" });
		addCbctServiceToVisitFinanceAct({ toothFdi: 46, priceRub: 3800 });
		assert.equal(
			useDocumentStore.getState().completedActTotalRub,
			"abc",
			"Corrupted total must NOT be silently zeroed into 3800",
		);
		assert.equal(warnMock.mock.callCount(), 1, "Corrupted total must log a clientLogger.warn");
	});

	it("wasteWeightCalculators parses spaced/comma runtime inputs accurately and rejects NaN/'abc' with RangeError + warn", (t) => {
		const warnMock = t.mock.method(clientLogger, "warn", () => {});

		const spacedNet = Reflect.apply(calculateWasteNetWeight, undefined, ["15 000,50", "0\u00A0500,25"]);
		assert.equal(spacedNet, 14500.25);

		const validKg = calculateWasteWeights(2.45, "yellow_bag");
		assert.equal(validKg.grossKg, 2.45);
		assert.equal(validKg.netKg, 2.37);

		const validGrams = calculateWasteWeightsFromGrams(2450, "yellow_bag");
		assert.equal(validGrams.netGrams, 2370);

		assert.throws(() => calculateWasteNetWeight(Number.NaN, 0.1), RangeError);
		assert.throws(() => Reflect.apply(calculateWasteNetWeight, undefined, ["abc", 0]), RangeError);
		assert.throws(() => calculateWasteWeights(Number.POSITIVE_INFINITY, "yellow_bag"), RangeError);
		assert.throws(() => Reflect.apply(calculateWasteWeightsFromGrams, undefined, ["abc", "yellow_bag"]), RangeError);
		assert.equal(warnMock.mock.callCount(), 4, "Every malformed weight input must log warning before throwing");
	});

	it("facialAlignmentMath rejects NaN coordinates instead of silently returning 0 degrees", () => {
		const level = calculateBipupillaryAlignment({ x: 100, y: 200 }, { x: 500, y: 200 });
		assert.equal(Object.is(level.angleDegrees, 0), true);
		assert.equal(Object.is(level.correctionAngleDegrees, 0), true);

		assert.throws(
			() => calculateBipupillaryAlignment({ x: Number.NaN, y: 200 }, { x: 500, y: 200 }),
			RangeError,
		);
		assert.throws(
			() => calculateIncisalEdgeAlignment({ x: 100, y: 200 }, { x: 500, y: 220 }, Number.NaN),
			RangeError,
		);
	});

	it("patientDentalPassport sorts valid FDI teeth numerically and pushes non-numeric tooth labels to the end", () => {
		const passport = generatePatientDentalPassport(
			buildCabinetStub({
				invoices: [
					{
						id: "inv-1",
						invoiceNumber: "INV-1",
						issueDateIso: "2026-08-20",
						titleRu: "Лечение",
						totalAmountRub: 12000,
						paidAmountRub: 12000,
						remainingAmountRub: 0,
						status: "paid",
						items: [
							{ code: "A1", titleRu: "Пломба", quantity: 1, priceRub: 4000, totalRub: 4000, toothFdi: "46" },
							{ code: "A2", titleRu: "Консультация", quantity: 1, priceRub: 2000, totalRub: 2000, toothFdi: "abc" },
							{ code: "A3", titleRu: "Винир", quantity: 1, priceRub: 6000, totalRub: 6000, toothFdi: "11" },
						],
					},
				],
			}),
		);

		assert.deepEqual(
			passport.entries.map((e) => e.toothFdi),
			["11", "46", "abc"],
			"Non-numeric tooth label must sort last, never as phantom tooth 0",
		);
	});

	it("documentsDetailedReceipt renders exact kopecks in QR and throws with warn on corrupted totalAmountRub", (t) => {
		const warnMock = t.mock.method(clientLogger, "warn", () => {});
		const cabinet = buildCabinetStub();

		const validInvoice: PatientInvoiceItem = {
			id: "inv-ok",
			invoiceNumber: "1001",
			issueDateIso: "2026-08-25",
			paidAtIso: "2026-08-25T10:15:00Z",
			titleRu: "Профгигиена",
			totalAmountRub: 15000.5,
			paidAmountRub: 15000.5,
			remainingAmountRub: 0,
			status: "paid",
			paymentMethod: "sbp",
			items: [{ code: "A16.07.051", titleRu: "Профгигиена", quantity: 1, priceRub: 15000.5, totalRub: 15000.5 }],
		};

		const html = generateDetailedReceiptHtml(validInvoice, cabinet);
		assert.ok(html.includes("<svg"), "Valid invoice must render fiscal QR SVG");
		assert.equal(warnMock.mock.callCount(), 0);

		const badInvoice: PatientInvoiceItem = {
			...validInvoice,
			id: "inv-bad",
			invoiceNumber: "1002",
			totalAmountRub: Number.NaN,
		};

		assert.throws(() => generateDetailedReceiptHtml(badInvoice, cabinet), RangeError);
		assert.equal(warnMock.mock.callCount(), 1, "Corrupted totalAmountRub must log warning");
	});

	it("bactericidalPrintHelper parses spaced/comma hours and logs warning on malformed 'abc' without emitting NaN", (t) => {
		const warnMock = t.mock.method(clientLogger, "warn", () => {});
		let printedHtml = "";
		t.mock.method(DentePrintEngine, "printHtml", (html: string) => {
			printedHtml = html;
		});

		const malformedEquipment = JSON.parse(
			JSON.stringify({
				id: "eq-1",
				roomName: "Хирургия 1",
				roomVolumeM3: "45,5",
				deviceBrand: "Дезар-4",
				serialNumber: "SN-100",
				deviceType: "recirculator_closed",
				lampType: "TUV 30W",
				lampCount: 2,
				totalOperatingHours: "1 250,5",
				maxLampHours: "8\u00A0000",
				remainingLampHours: "6 749,5",
				remainingLampPercent: 84,
				lampStatus: "normal",
			}),
		);
		const malformedLog = JSON.parse(
			JSON.stringify({
				id: "log-1",
				equipmentId: "eq-1",
				date: "2026-08-25",
				durationMinutes: "60",
				operatingMode: "continuous_presence",
				cumulativeHoursAfterSession: "abc",
				operatorName: "Петрова М.И.",
			}),
		);

		handlePrintBactericidalJournal({
			equipments: [malformedEquipment],
			selectedEquipId: "eq-1",
			logs: [malformedLog],
			operatorStaffFullName: "Петрова М.И.",
			clinicTimezone: "Europe/Moscow",
		});

		assert.ok(printedHtml.length > 0, "Print engine must receive rendered HTML");
		assert.equal(printedHtml.includes("NaN"), false, "Printed HTML must never contain NaN");
		assert.ok(printedHtml.includes("1250.5"), "Spaced/comma totalOperatingHours '1 250,5' must be parsed accurately");
		assert.equal(warnMock.mock.callCount(), 1, "Malformed 'abc' cumulativeHoursAfterSession must trigger warn");
	});

	it("PatientNotificationCenter detects spaced negative debt and warns on corrupted 'abc' balanceRub", (t) => {
		const warnMock = t.mock.method(clientLogger, "warn", () => {});

		const notifications = buildAndSortNotifications({
			patients: [
				{ id: "p-debt", fullName: "Соколов И.А.", balanceRub: "-15\u00A0000,50", updatedAt: "2026-08-25T10:00:00Z" },
				{ id: "p-bad", fullName: "Битый Баланс", balanceRub: "abc", updatedAt: "2026-08-25T10:00:00Z" },
			],
			readIds: new Set(),
		});

		assert.equal(notifications.length, 1);
		assert.equal(notifications[0]?.id, "debt-p-debt");
		assert.equal(notifications[0]?.priority, "critical");
		assert.equal(warnMock.mock.callCount(), 1, "Malformed 'abc' balanceRub must trigger clientLogger.warn");
	});

	it("implantBoneDensityTelemetry rejects NaN 3D coordinates instead of silently zeroing to world origin", () => {
		const validSeg = normalizeImplantToSeg({
			id: "imp-ok",
			entry3D: { x: 12.5, y: -4.2, z: 8.0 },
			apex3D: { x: 12.5, y: -4.2, z: -2.0 },
			diameterMm: 4.0,
		});
		assert.deepEqual(validSeg.entry, [12.5, -4.2, 8]);
		assert.deepEqual(validSeg.apex, [12.5, -4.2, -2]);

		assert.throws(
			() =>
				normalizeImplantToSeg({
					id: "imp-nan",
					entry3D: { x: Number.NaN, y: 5, z: 0 },
					apex3D: { x: 0, y: 5, z: -10 },
				}),
			RangeError,
		);
	});
});
