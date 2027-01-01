import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { decodeCp866, encodeCp866, type Patient } from "@dental/shared";
import { generateShiftClosingActHtml } from "../components/billing/shiftPrintModules/shiftClosingActTemplate.js";
import {
	calculateCashShiftBalances,
	DEFAULT_CLINIC_FISCAL_DETAILS,
} from "../components/finance/cashShift/index.js";
import {
	buildEscPosFiscalReceiptCommandBuffer,
	generatePrintableReceiptDocumentHtml,
} from "../services/hardware/printerModules/escPosReceiptBuilder.js";
import { DEFAULT_PRINTER_CONFIG } from "../services/hardware/printerModules/types.js";
import { generateDisposalActHtml } from "../components/inventory/writeoff/printForms/printDisposalAct.js";
import { generateMaterialWaybillHtml } from "../components/inventory/writeoff/printForms/printMaterialWaybill.js";
import { generateMaterialWriteoffActHtml } from "../components/inventory/writeoff/printForms/printMaterialWriteoffAct.js";
import type { ClinicalWriteoffDocument } from "../components/inventory/writeoff/clinicalWriteoffEngine.js";
import { mergePatientRecordsNonDestructive } from "../components/patients/patientSearch/patientMerger.js";
import { KktReceiptFeedbackCard } from "../components/settings/hardware/kkt/KktReceiptFeedbackCard.js";
import { validateFiscalReceiptPayload54Fz } from "../lib/kktFiscalPipeline.js";
import {
	calculateFastCheckoutDiscount,
	process100PercentDiscountCheckout,
	reconcileShiftCounters,
} from "../components/cashbox/cashRegisterSplitsData.js";
import * as ctPlanningGeomFacade from "../ctPlanningGeometry.js";
import * as dentalArchCurvesMod from "../utils/math/toothGeometry/dentalArchCurves.js";
import * as cbctCompareMod from "../components/radiology/mpr/cbctVolumeCompare.js";
import * as cbctP2pMod from "../components/radiology/mpr/compare/math/cbctPointToPlaneAndHuberNcc.js";

function makePatient(overrides: Partial<Patient> & { id: string; fullName: string }): Patient {
	return {
		organizationId: "org-b456",
		status: "active",
		birthDate: null,
		gender: null,
		phone: null,
		email: null,
		notes: null,
		balanceRub: 0,
		balanceKopecks: 0,
		administrativeProfile: null,
		createdAt: "2026-12-01T00:00:00.000Z",
		updatedAt: "2026-12-01T00:00:00.000Z",
		...overrides,
	};
}

function makeWriteoffDoc(unitCostKopecks: number, totalCostKopecks: number): ClinicalWriteoffDocument {
	return {
		id: "doc-b456",
		actNumber: "АКТ-456",
		actDate: "2026-12-31",
		patientName: "Тестов Пациент",
		doctorFullName: "Врач Тест",
		doctorSpecialty: "Терапевт",
		cabinetId: "cab-1",
		cabinetNameRu: "Кабинет 1",
		completedServices: [],
		lines: [
			{
				id: "l1",
				serviceCode: "S1",
				serviceTitle: "Услуга",
				materialId: "m1",
				sku: "SKU-1",
				nameRu: "Материал",
				category: "composite",
				unit: "шт",
				okeiCode: "796",
				standardQuantity: 1,
				actualQuantity: 1,
				discrepancyQuantity: 0,
				discrepancyReasonCode: "standard_consumption",
				isExpiringSoon: false,
				isExpired: false,
				stockAvailable: 10,
				criticalThreshold: 1,
				stockStatus: "ok",
				unitCostKopecks,
				totalCostKopecks,
				isMandatory: true,
				requiresLotTracking: false,
				requiresSerialNumber: false,
			},
		],
		totals: {
			totalServicesCount: 1,
			totalMaterialsCount: 1,
			totalMaterialsQuantity: 1,
			totalCostKopecks,
			totalCostFormatted: "12,35\u00a0₽",
			totalCostRubles: totalCostKopecks / 100,
			totalDiscrepancyCostKopecks: 0,
			totalDiscrepancyCostFormatted: "0,00\u00a0₽",
			totalDiscrepancyCostRubles: 0,
			expiringBatchesCount: 0,
			expiredBatchesCount: 0,
			deficitItemsCount: 0,
			hasDeficit: false,
			hasExpiringLots: false,
			hasExpiredLots: false,
		},
		statutoryFormType: "material_writeoff",
		status: "confirmed",
	};
}

describe("Batch456 — Multi-currency money SSOT, ESC/POS NBSP, CT geometry & median dedup", () => {
	it("1. shiftClosingActTemplate formats RUB/KWD/JPY/UZS via formatMinorMoney and keeps ё", () => {
		const rec = calculateCashShiftBalances({
			shiftNumber: 7,
			openedAtIso: "2026-12-31T08:00:00.000Z",
			cashierFullName: "Кассир Тест",
			initialChangeFundRub: 1000,
			operations: [
				{
					id: "op-1",
					timestampIso: "2026-12-31T09:00:00.000Z",
					type: "patient_payment",
					amountRub: 12.345,
					amountKopecks: 1235,
					tenderType: "cash",
					description: "Оплата",
					cashierFullName: "Кассир Тест",
				},
			],
			countedCashRub: 1012.345,
		});
		const act = {
			actNumber: "АКТ-7",
			dateRu: "31.12.2026",
			clinic: DEFAULT_CLINIC_FISCAL_DETAILS,
			reconciliation: rec,
		};

		const ruHtml = generateShiftClosingActHtml(act);
		assert.ok(ruHtml.includes("Отчёт о закрытии смены"));
		assert.ok(ruHtml.includes("Расчётный остаток"));
		assert.ok(ruHtml.includes("по пересчёту"));
		assert.ok(ruHtml.includes("1\u00a0000,00\u00a0₽"));
		assert.equal(ruHtml.includes(".toFixed"), false);

		const kwdHtml = generateShiftClosingActHtml(
			{
				...act,
				reconciliation: {
					...rec,
					tenders: { ...rec.tenders, cashIncomeRub: 12.345, netRevenueRub: 12.345 },
				},
			},
			{ currencyCode: "KWD", locale: "en-KW" },
		);
		assert.ok(kwdHtml.includes("12.345"), `Expected 3-decimal KWD in act, got snippet: ${kwdHtml.slice(0, 1200)}`);
		assert.equal(kwdHtml.includes("₽"), false, "KWD act must never leak ₽");

		const jpyHtml = generateShiftClosingActHtml(
			{
				...act,
				reconciliation: {
					...rec,
					tenders: { ...rec.tenders, cashIncomeRub: 1500, netRevenueRub: 1500 },
				},
			},
			{ currencyCode: "JPY", locale: "ja-JP" },
		);
		assert.ok(jpyHtml.includes("1,500"));
		assert.equal(jpyHtml.includes("1,500.00"), false, "JPY must have 0 fraction digits");
		assert.equal(jpyHtml.includes("₽"), false, "JPY act must never leak ₽");

		const uzsHtml = generateShiftClosingActHtml(
			{
				...act,
				reconciliation: {
					...rec,
					tenders: { ...rec.tenders, cashIncomeRub: 15000, netRevenueRub: 15000 },
				},
			},
			{ currencyCode: "UZS", locale: "uz-Latn-UZ" },
		);
		assert.equal(uzsHtml.includes("15000.00"), false, "UZS default display must omit fraction digits");
		assert.equal(uzsHtml.includes("₽"), false, "UZS act must never leak ₽");
	});

	it("2. escPosReceiptBuilder normalizes NBSP for CP866 thermal output and supports KWD/JPY/UZS", () => {
		const rawBytes = buildEscPosFiscalReceiptCommandBuffer(
			{
				operationType: "income",
				clinicName: "Клиника",
				cashierFullName: "Кассир",
				items: [{ name: "Услуга", priceRub: 1500.5, quantity: 1, amountRub: 1500.5 }],
				totalRub: 1500.5,
				cashRub: 1500.5,
				issuedAt: "2026-12-31T10:00:00.000Z",
				clinicTimezone: "Europe/Moscow",
			},
			DEFAULT_PRINTER_CONFIG,
			{ encode: encodeCp866, buildQr: () => new Uint8Array(0) },
		);
		const decoded = decodeCp866(rawBytes);
		assert.ok(decoded.includes("1 500,50 р"), `Expected ASCII-spaced CP866 amount, got: ${decoded}`);
		assert.equal(decoded.includes("?"), false, "Thermal CP866 output must not emit '?' from NBSP");

		const kwdHtml = generatePrintableReceiptDocumentHtml(
			{
				operationType: "income",
				clinicName: "Clinic",
				cashierFullName: "Cashier",
				items: [{ name: "Check", priceRub: 12.345, quantity: 1, amountRub: 12.345 }],
				totalRub: 12.345,
				currencyCode: "KWD",
				locale: "en-KW",
			},
			DEFAULT_PRINTER_CONFIG,
		);
		assert.ok(kwdHtml.includes("12.345"));
		assert.equal(kwdHtml.includes("₽"), false);

		const jpyHtml = generatePrintableReceiptDocumentHtml(
			{
				operationType: "income",
				clinicName: "Clinic",
				cashierFullName: "Cashier",
				items: [{ name: "Check", priceRub: 1500, quantity: 1, amountRub: 1500 }],
				totalRub: 1500,
				currencyCode: "JPY",
				locale: "ja-JP",
			},
			DEFAULT_PRINTER_CONFIG,
		);
		assert.ok(jpyHtml.includes("1,500"));
		assert.equal(jpyHtml.includes("1,500.00"), false);
		assert.equal(jpyHtml.includes("₽"), false);
	});

	it("3. writeoff print forms format integer minor units across RUB/KWD/JPY/UZS with ё", () => {
		const kwdDoc = makeWriteoffDoc(12345, 12345);
		const jpyDoc = makeWriteoffDoc(1500, 1500);
		const uzsDoc = makeWriteoffDoc(1500000, 1500000);
		const ruDoc = makeWriteoffDoc(40500, 40500);

		for (const fn of [
			generateDisposalActHtml,
			generateMaterialWaybillHtml,
			generateMaterialWriteoffActHtml,
		]) {
			const ru = fn(ruDoc);
			assert.ok(ru.includes("405,00\u00a0₽"));

			const kwd = fn(kwdDoc, undefined, { currencyCode: "KWD", locale: "en-KW" });
			assert.ok(kwd.includes("12.345"));
			assert.equal(kwd.includes("₽"), false);

			const jpy = fn(jpyDoc, undefined, { currencyCode: "JPY", locale: "ja-JP" });
			assert.ok(jpy.includes("1,500"));
			assert.equal(jpy.includes("1,500.00"), false);
			assert.equal(jpy.includes("₽"), false);

			const uzs = fn(uzsDoc, undefined, { currencyCode: "UZS", locale: "uz-Latn-UZ" });
			assert.equal(uzs.includes("15000.00"), false);
			assert.equal(uzs.includes("₽"), false);
		}

		assert.ok(generateDisposalActHtml(ruDoc).includes("клинического приёма"));
		assert.ok(generateMaterialWriteoffActHtml(ruDoc).includes("СПИСАНИЕ ПРОИЗВЁЛ"));
	});

	it("4. patientMerger, KktReceiptFeedbackCard, kktFiscalPipeline & cashRegisterSplitsData respect currencyCode", () => {
		const kwdMerge = mergePatientRecordsNonDestructive(
			makePatient({ id: "p1", fullName: "A", balanceRub: 1.125 }),
			makePatient({ id: "p2", fullName: "B", balanceRub: 2.25 }),
			"Merge",
			{ currencyCode: "KWD", locale: "en-KW" },
		);
		assert.equal(kwdMerge.combinedBalanceRub, 3.375);
		assert.ok(kwdMerge.summary.includes("объединён"));
		assert.ok(kwdMerge.summary.includes("3.375"));
		assert.equal(kwdMerge.summary.includes("₽"), false);

		const jpyMerge = mergePatientRecordsNonDestructive(
			makePatient({ id: "p1", fullName: "A", balanceRub: 1500 }),
			makePatient({ id: "p2", fullName: "B", balanceRub: 2500 }),
			"Merge",
			{ currencyCode: "JPY", locale: "ja-JP" },
		);
		assert.equal(jpyMerge.combinedBalanceRub, 4000);
		assert.ok(jpyMerge.summary.includes("4,000"));
		assert.equal(jpyMerge.summary.includes("4,000.00"), false);
		assert.equal(jpyMerge.summary.includes("₽"), false);

		const cardKwd = renderToStaticMarkup(
			React.createElement(KktReceiptFeedbackCard, {
				lastReceipt: { docNum: "1", fpd: "2", qrString: "", totalRub: 12.345, timestamp: "12:00" },
				currencyCode: "KWD",
				locale: "en-KW",
			}),
		);
		assert.ok(cardKwd.includes("12.345"));
		assert.equal(cardKwd.includes("₽"), false);

		const cardJpy = renderToStaticMarkup(
			React.createElement(KktReceiptFeedbackCard, {
				lastReceipt: { docNum: "1", fpd: "2", qrString: "", totalRub: 1500, timestamp: "12:00" },
				currencyCode: "JPY",
				locale: "ja-JP",
			}),
		);
		assert.ok(cardJpy.includes("1,500"));
		assert.equal(cardJpy.includes("1,500.00"), false);
		assert.equal(cardJpy.includes("₽"), false);

		const kktErr = validateFiscalReceiptPayload54Fz(
			{
				cashierFullName: "Кассир",
				operationType: "income",
				items: [{ name: "Осмотр", priceRub: 1000, quantity: 1, amountRub: 1000 }],
				totalRub: 1001.5,
			},
			{ currencyCode: "RUB", locale: "ru-RU" },
		);
		assert.equal(kktErr.isValid, false);
		assert.ok(kktErr.error?.includes("1\u00a0001,50\u00a0₽"));

		const reconKwd = reconcileShiftCounters({
			initialCashRub: 100,
			cashIncomeRub: 50,
			cashExpenseRub: 0,
			actualCashRub: 150,
			currencyCode: "KWD",
			locale: "en-KW",
		});
		assert.ok(reconKwd.descriptionRu.includes("150.000"));
		assert.equal(reconKwd.descriptionRu.includes("₽"), false);

		const discJpy = calculateFastCheckoutDiscount({
			grossKop: 1500,
			preset: "none",
			currencyCode: "JPY",
			locale: "ja-JP",
		});
		assert.equal(discJpy.savingsText.includes("₽"), false);
		assert.equal(discJpy.savingsText.includes(".00"), false);

		const checkoutRu = process100PercentDiscountCheckout({
			totalGrossRub: 1200.5,
			discountPercent: 0,
		});
		assert.ok(checkoutRu.statusBannerText.includes("1\u00a0200,50\u00a0₽"));
	});

	it("5. buildCtPlanningGeometrySummary is single SSOT with unified Russian units and ё", () => {
		assert.equal(
			ctPlanningGeomFacade.buildCtPlanningGeometrySummary,
			dentalArchCurvesMod.buildCtPlanningGeometrySummary,
		);
		const summary = ctPlanningGeomFacade.buildCtPlanningGeometrySummary({
			annotations: [
				{
					id: "a1",
					sourceAnnotationId: "s1",
					targetTool: "BidirectionalTool",
					type: "implant_axis",
					label: "Ось 36",
					semanticRole: null,
					toothCode: "36",
					note: "",
					viewportId: "vp-1",
					frameOfReferenceUid: null,
					referencedImageId: null,
					measurement: { value: null, unit: null },
					points: [
						{ world: [0, 0, 0], canvas: [0, 0], plane: null, sourceIndex: 0 },
						{ world: [0, 0, 10], canvas: [0, 10], plane: null, sourceIndex: 1 },
					],
					locked: false,
					needsReview: false,
					warnings: [],
				},
				{
					id: "a2",
					sourceAnnotationId: "s2",
					targetTool: "SplineROITool",
					type: "nerve_canal",
					label: "Канал",
					semanticRole: null,
					toothCode: "37",
					note: "",
					viewportId: "vp-1",
					frameOfReferenceUid: null,
					referencedImageId: null,
					measurement: { value: null, unit: null },
					points: [
						{ world: [1.5, 0, 0], canvas: [1.5, 0], plane: null, sourceIndex: 0 },
						{ world: [1.5, 0, 5], canvas: [1.5, 5], plane: null, sourceIndex: 1 },
						{ world: [1.5, 0, 10], canvas: [1.5, 10], plane: null, sourceIndex: 2 },
					],
					locked: false,
					needsReview: false,
					warnings: [],
				},
				{
					id: "a3",
					sourceAnnotationId: "s3",
					targetTool: "SplineROITool",
					type: "volume_roi",
					label: "ROI",
					semanticRole: null,
					toothCode: "36",
					note: "",
					viewportId: "vp-1",
					frameOfReferenceUid: null,
					referencedImageId: null,
					measurement: { value: null, unit: null },
					points: [
						{ world: [0, 0, 0], canvas: [0, 0], plane: null, sourceIndex: 0 },
						{ world: [4, 0, 0], canvas: [4, 0], plane: null, sourceIndex: 1 },
						{ world: [0, 4, 0], canvas: [0, 4], plane: null, sourceIndex: 2 },
					],
					locked: false,
					needsReview: false,
					warnings: [],
				},
			],
			implantPlan: {
				itemId: "imp-1",
				indication: "single_tooth",
				system: "Demo",
				line: "BLT",
				diameterMm: 4.1,
				lengthMm: 10,
				platform: "RC",
				selectedAt: "2026-12-31T10:00:00.000Z",
			},
			slabMm: 2,
		});

		const implantMetric = summary.metrics.find((m) => m.id === "implant-cylinder-volume");
		assert.ok(implantMetric?.valueLabel.endsWith("мм"));
		assert.ok(implantMetric?.detail.includes("объёма"));
		assert.ok(implantMetric?.detail.includes("мм³"));
		assert.equal(implantMetric?.detail.includes("mm3"), false);

		const clearanceMetric = summary.metrics.find((m) => m.id === "minimum-implant-canal-clearance");
		assert.ok(clearanceMetric?.valueLabel.endsWith("мм"));
		assert.equal(clearanceMetric?.valueLabel.includes("mm"), false);

		const volMetric = summary.metrics.find((m) => m.id === "a3");
		assert.equal(volMetric?.title, "Объём");
		assert.ok(volMetric?.valueLabel.endsWith("мм³"));

		assert.ok(summary.warnings.some((w) => w.includes("Объём по контуру")));
		assert.ok(summary.warnings.some((w) => w.includes("остаётся черновиком")));
	});

	it("6. computeMedianFromScratch never mutates input and shares SSOT with computeMedianInPlace", () => {
		assert.equal(cbctP2pMod.computeMedianInPlace, cbctCompareMod.computeMedianInPlace);

		// Empty and non-positive counts
		assert.equal(cbctCompareMod.computeMedianFromScratch(new Float64Array([]), 0), 0);
		assert.equal(cbctCompareMod.computeMedianInPlace(new Float64Array([9, 1]), 0), 0);
		assert.equal(cbctCompareMod.computeMedianFromScratch(new Float64Array([9, 1]), -3), 0);

		// Odd count & immutability
		const oddInput = new Float64Array([30, 10, 50, 20, 40]);
		const oddSnapshot = Array.from(oddInput);
		assert.equal(cbctCompareMod.computeMedianFromScratch(oddInput, oddInput.length), 30);
		assert.deepEqual(Array.from(oddInput), oddSnapshot, "computeMedianFromScratch must never mutate input buffer");

		// Even count & immutability
		const evenInput = new Float64Array([40, 10, 30, 20]);
		const evenSnapshot = Array.from(evenInput);
		assert.equal(cbctCompareMod.computeMedianFromScratch(evenInput, evenInput.length), 25);
		assert.deepEqual(Array.from(evenInput), evenSnapshot, "computeMedianFromScratch must never mutate even buffer");

		// Count exceeding buffer length clamps cleanly
		const clampedInput = new Float64Array([7, 1, 5]);
		assert.equal(cbctCompareMod.computeMedianFromScratch(clampedInput, 99), 5);
		assert.deepEqual(Array.from(clampedInput), [7, 1, 5]);

		// In-place sorts prefix only
		const inPlaceBuf = new Float64Array([9, 3, 7, 100]);
		assert.equal(cbctCompareMod.computeMedianInPlace(inPlaceBuf, 3), 7);
		assert.deepEqual(Array.from(inPlaceBuf), [3, 7, 9, 100]);
	});
});
