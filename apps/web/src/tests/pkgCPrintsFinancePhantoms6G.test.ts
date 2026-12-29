/**
 * pkgCPrintsFinancePhantoms6G.test.ts — Real SUT negative & edge-case regressions for Package C.
 *
 * Covers:
 * 1. usePricelistStudioState pure helpers (no silent 350000/50000/30/ПОЗ-1/Стоматологическая услуга fallbacks,
 *    no NaN/fake avgMarginPercent when costKopecks === 0, broken CSV rows skipped cleanly).
 * 2. useCashReceiptPrintState (buildInvoiceReceiptItemsStrict rejects bad price/qty, no "A16.07.002",
 *    0 ₽ warranty / 100% discount handling).
 * 3. ReceiptPrintPayments & ReceiptPrintItems (Sentence case, zero ALL CAPS, zero trailing colons,
 *    partial return, overpayment change, family wallet).
 * 4. fiscalReceiptGenerator (zero Sberbank INN 7707083893, zero fake address, zero hardcoded -0001
 *    outside demo, no SBP QR on draft, midnight year rollover across MSK/SAM/VLA/UTC).
 * 5. DentalLabStudioModal (buildFallbackLabPassportCodes UUIDv7 entropy safety — ROT-037,
 *    zero «DENTE» in non-demo passport).
 * 6. doctorPayslipHtmlExporter / doctorPayslipMessengerExporter (zero "Клинический стандарт DENTE:",
 *    no duplicate ₽, clinicTimezone rollover).
 * 7. printFnsTaxTemplate (no phantom signer / FNS-*-001 draft number / fake validFrom date).
 * 8. familyBillingPrint (Sentence case ledger title, clinicTimezone rollover).
 * 9. CashShiftJournalView / ShiftZReportPreview (no phantom cashier, clinicTimezone clock, NBSP grouping).
 */

import assert from "node:assert/strict";
import React from "react";
import { renderToString } from "react-dom/server";
import { afterEach, describe, it } from "node:test";
import { calculateDoctorPeriodPayroll, type DoctorCompletedServiceItem } from "@dental/shared/payroll";
import { toExactKopecks } from "@dental/shared";
import { setRuntimeDemoMode } from "../lib/demoMode.js";
import type { BillingInvoice } from "../components/billing/invoiceTypes.js";
import {
	normalizeInitialPricelistItems,
	parsePricelistCostInput,
	parsePricelistCsvImportText,
	parsePricelistPriceInput,
} from "../components/catalog/pricelist/usePricelistStudioState.js";
import { calculatePricelistStats } from "../components/catalog/pricelist/pricelistCatalogTypes.js";
import { resolveServiceMarginDisplay } from "../components/catalog/pricelist/PricelistStudioTableView.js";
import { buildInvoiceReceiptItemsStrict } from "../components/finance/cashReceiptPrintModules/useCashReceiptPrintState.js";
import { generateFiscalReceipt54Fz } from "../components/finance/fiscalEngine/fiscalReceiptGenerator.js";
import { ReceiptPrintPayments } from "../components/finance/receiptPrintModules/ReceiptPrintPayments.js";
import { ReceiptPrintItems } from "../components/finance/receiptPrintModules/ReceiptPrintItems.js";
import { buildFallbackLabPassportCodes } from "../components/lab/DentalLabStudioModal.js";
import { generateDoctorPayslipHtml } from "../components/payroll/exports/doctorPayslipHtmlExporter.js";
import { generateDoctorPayslipMessengerText } from "../components/payroll/exports/doctorPayslipMessengerExporter.js";
import { generateFnsTaxCertificatePrintHtml } from "../components/egisz/printTemplates/printFnsTaxTemplate.js";
import {
	buildFamilyLedgerStatementHtml,
	buildTaxCertificatesHtml,
} from "../components/finance/familyBillingPrint.js";
import { CashShiftJournalView } from "../components/shift/CashShiftJournalView.js";
import { ShiftZReportPreview } from "../components/shift/studio/ShiftZReportPreview.js";
import { CashShiftRevenueAndCashPanel } from "../components/shift/cashShiftClosing/CashShiftRevenueAndCashPanel.js";

function makeBaseInvoice(overrides: Partial<BillingInvoice> = {}): BillingInvoice {
	return {
		id: "inv-test-1",
		number: "INV-1",
		patientId: "pat-1",
		patientName: "Тестовый Пациент",
		patientPhone: "",
		doctorName: "Врач Тестовый",
		date: "2026-12-31",
		createdAt: "2026-12-31T22:30:00.000Z",
		totalAmountRub: 3500,
		paidAmountRub: 3500,
		status: "paid",
		paymentMethod: "cash",
		items: [],
		...overrides,
	};
}

describe("Package C: Prints, Finance, Pricelist & Lab Phantom Eradication", () => {
	afterEach(() => {
		setRuntimeDemoMode(null);
	});

	describe("1. Pricelist strict parsing & zero phantom fallbacks", () => {
		it("rejects empty, non-numeric, and negative prices instead of defaulting to 350000 or 0", () => {
			assert.equal(parsePricelistPriceInput("").ok, false);
			assert.equal(parsePricelistPriceInput("   ").ok, false);
			assert.equal(parsePricelistPriceInput("abc").ok, false);
			assert.equal(parsePricelistPriceInput("-500").ok, false);
			assert.deepEqual(parsePricelistPriceInput("0"), { ok: true, kopecks: 0 });
			assert.deepEqual(parsePricelistPriceInput("1 500,50"), { ok: true, kopecks: 150050 });
		});

		it("treats blank cost as 0 kopecks and rejects malformed/negative cost", () => {
			assert.deepEqual(parsePricelistCostInput(""), { ok: true, kopecks: 0 });
			assert.equal(parsePricelistCostInput("bad").ok, false);
			assert.equal(parsePricelistCostInput("-1").ok, false);
			assert.deepEqual(parsePricelistCostInput("500,25"), { ok: true, kopecks: 50025 });
		});

		it("skips initial items missing price or title and avoids fabricating ПОЗ-1 / 30 min / 50000 cost", () => {
			const result = normalizeInitialPricelistItems([
				{ id: "no-price", title: "Услуга без цены", category: "therapy" },
				{ id: "no-title", title: "   ", priceRub: 1000, category: "therapy" },
				{ id: "free-checkup", title: "Бесплатный осмотр", priceRub: 0, category: "diagnostics" },
				{ id: "no-meta", title: "Пломба", priceRub: 4000, category: "therapy" },
			]);

			assert.equal(result.skippedCount, 2);
			assert.equal(result.items.length, 2);

			const freeItem = result.items[0];
			assert.ok(freeItem);
			assert.equal(freeItem.priceKopecks, 0);
			assert.equal(freeItem.costKopecks, 0);
			assert.equal(freeItem.code, "");
			assert.equal(freeItem.durationMin, 0);

			const plainItem = result.items[1];
			assert.ok(plainItem);
			assert.equal(plainItem.priceKopecks, 400000);
			assert.equal(plainItem.costKopecks, 0);
			assert.equal(plainItem.code, "");
			assert.equal(plainItem.durationMin, 0);
		});

		it("skips malformed CSV rows cleanly without crashing or inventing codes/titles/durations", () => {
			const csv = [
				"Код;Категория;Название;Цена",
				"bad-row-only-two;columns",
				"ТЕР-01;Терапия;Без цены;нечисло",
				"ТЕР-02;Терапия;;2500",
				";Терапия;Консультация;1200,50",
			].join("\n");

			const parsed = parsePricelistCsvImportText(csv);
			assert.equal(parsed.skippedCount, 3);
			assert.equal(parsed.items.length, 1);
			assert.equal(parsed.items[0]?.code, "");
			assert.equal(parsed.items[0]?.title, "Консультация");
			assert.equal(parsed.items[0]?.priceKopecks, 120050);
			assert.equal(parsed.items[0]?.costKopecks, 0);
			assert.equal(parsed.items[0]?.durationMin, 0);
		});

		it("reports 0% avgMarginPercent and '—' display when cost is unknown instead of fake margin or NaN", () => {
			const noCostStats = calculatePricelistStats([
				{
					id: "1",
					code: "",
					title: "Услуга",
					category: "therapy",
					priceKopecks: 500000,
					costKopecks: 0,
					durationMin: 0,
					isActive: true,
				},
			]);
			assert.equal(noCostStats.avgMarginPercent, 0);
			assert.equal(Number.isNaN(noCostStats.avgMarginPercent), false);

			assert.deepEqual(resolveServiceMarginDisplay(500000, 0), {
				hasCost: false,
				marginPercent: null,
				label: "—",
			});
			assert.deepEqual(resolveServiceMarginDisplay(500000, 100000), {
				hasCost: true,
				marginPercent: 80,
				label: "80%",
			});
		});
	});

	describe("2. Cash receipt strict item builder & Sentence case print views", () => {
		it("rejects invalid price/quantity instead of zeroing price or defaulting qty to 1, and omits A16.07.002", () => {
			const badInvoice = makeBaseInvoice({
				items: [
					{ id: "bad-price", name: "Сломанная цена", quantity: 1, priceRub: Number.NaN },
					{ id: "neg-price", name: "Минус цена", quantity: 1, priceRub: -100 },
					{ id: "bad-qty", name: "Нулевое кол-во", quantity: 0, priceRub: 1000 },
					{ id: "ok", name: "Осмотр", quantity: 2, priceRub: 1500 },
				],
			});

			const built = buildInvoiceReceiptItemsStrict(badInvoice, false);
			assert.equal(built.items.length, 1);
			assert.equal(built.items[0]?.code804n, "");
			assert.equal(built.items[0]?.amountKopecks, 300000);
			assert.ok(built.error?.includes("Сломанная цена"));
			assert.ok(built.error?.includes("Минус цена"));
			assert.ok(built.error?.includes("Нулевое кол-во"));
			assert.equal(JSON.stringify(built.items).includes("A16.07.002"), false);
		});

		it("supports 100% warranty discount and rejects invalid invoice total when items are empty", () => {
			const warranty = buildInvoiceReceiptItemsStrict(
				makeBaseInvoice({
					items: [{ id: "w1", name: "Повторная фиксация", quantity: 1, priceRub: 2500 }],
				}),
				true,
			);
			assert.equal(warranty.error, null);
			assert.equal(warranty.items[0]?.amountKopecks, 0);
			assert.equal(warranty.items[0]?.discountKopecks, 250000);

			const invalidTotal = buildInvoiceReceiptItemsStrict(
				makeBaseInvoice({ totalAmountRub: -50, items: [] }),
				false,
			);
			assert.equal(invalidTotal.items.length, 0);
			assert.ok(invalidTotal.error);
		});

		it("renders ReceiptPrintPayments & ReceiptPrintItems in Sentence case with return, overpayment & family wallet", () => {
			setRuntimeDemoMode(false);
			const built = buildInvoiceReceiptItemsStrict(
				makeBaseInvoice({
					items: [{ id: "i1", name: "Консультация", quantity: 1, priceRub: 3000 }],
				}),
				false,
			);
			const receipt = generateFiscalReceipt54Fz({
				items: built.items,
				splitPayment: { cashRub: 1000, receivedCashRub: 2000, familyWalletRub: 2000 },
				operationType: "income_return",
				patientId: "p-1",
				patientName: "Пациент Тестов",
				customerContact: "",
				clinicTimezone: "Europe/Moscow",
				now: new Date("2026-12-31T22:30:00.000Z"),
			});

			const paymentsHtml = renderToString(React.createElement(ReceiptPrintPayments, { receipt }));
			const itemsHtml = renderToString(React.createElement(ReceiptPrintItems, { items: receipt.items }));

			assert.ok(paymentsHtml.includes("Итого к возврату"));
			assert.ok(paymentsHtml.includes("Получено наличными"));
			assert.ok(paymentsHtml.includes("Сдача"));
			assert.ok(paymentsHtml.includes("Семейный баланс"));
			assert.equal(paymentsHtml.includes("ИТОГО К ОПЛАТЕ:"), false);
			assert.equal(paymentsHtml.includes("ИТОГО К ВОЗВРАТУ:"), false);
			assert.equal(paymentsHtml.includes("НАЛИЧНЫМИ:"), false);

			assert.ok(itemsHtml.includes("Предмет расчета (услуги)"));
			assert.ok(itemsHtml.includes("Без НДС"));
			assert.ok(itemsHtml.includes("Вычет, код 01"));
			assert.equal(itemsHtml.includes("НДС: БЕЗ НДС"), false);
			assert.equal(itemsHtml.includes("БЕЗ ВЫЧЕТА"), false);
		});
	});

	describe("3. fiscalReceiptGenerator: zero Sberbank INN, zero -0001 outside demo, 4-TZ rollover", () => {
		it("omits Sberbank INN, fake address, brand, -0001 number and SBP QR in non-demo draft", () => {
			setRuntimeDemoMode(false);
			const built = buildInvoiceReceiptItemsStrict(
				makeBaseInvoice({
					items: [{ id: "s1", name: "Лечение", quantity: 1, priceRub: 4500 }],
				}),
				false,
			);
			const draft = generateFiscalReceipt54Fz({
				items: built.items,
				splitPayment: { sbpRub: 4500 },
				patientId: "p-1",
				patientName: "Пациент",
				customerContact: "",
				clinicTimezone: "Europe/Moscow",
				now: new Date("2026-12-31T22:30:00.000Z"),
			});

			assert.equal(draft.clinicInn.includes("7707083893"), false);
			assert.equal(draft.clinicAddress.includes("Профсоюзная"), false);
			assert.equal(draft.clinicLegalName.includes("ДЕНТЕ"), false);
			assert.equal(draft.receiptNumber, "ЧЕРНОВИК");
			assert.equal(draft.sbpPayloadUrl, undefined);
			assert.equal(draft.isFiscalized, false);
			assert.equal(draft.isNonFiscalPreview, true);
		});

		it("produces warranty draft number for 0 ₽ visit and rolls clinic year across MSK/SAM/VLA vs UTC", () => {
			setRuntimeDemoMode(false);
			const warrantyBuilt = buildInvoiceReceiptItemsStrict(
				makeBaseInvoice({ items: [{ id: "w", name: "Осмотр", quantity: 1, priceRub: 0 }] }),
				true,
			);
			const warranty = generateFiscalReceipt54Fz({
				items: warrantyBuilt.items,
				splitPayment: {},
				patientId: "p-1",
				patientName: "Пациент",
				customerContact: "",
				clinicTimezone: "Europe/Moscow",
				now: new Date("2026-12-31T22:30:00.000Z"),
			});
			assert.equal(warranty.receiptNumber, "АКТ-ГАР-ЧЕРНОВИК");
			assert.equal(warranty.isWarrantyZeroAct, true);

			const regularBuilt = buildInvoiceReceiptItemsStrict(
				makeBaseInvoice({ items: [{ id: "r", name: "Услуга", quantity: 1, priceRub: 1000 }] }),
				false,
			);
			const midnight = new Date("2026-12-31T22:30:00.000Z");
			for (const tz of ["Europe/Moscow", "Europe/Samara", "Asia/Vladivostok"]) {
				const rec = generateFiscalReceipt54Fz({
					items: regularBuilt.items,
					splitPayment: { cashRub: 1000 },
					patientId: "p-1",
					patientName: "Пациент",
					customerContact: "",
					fnSerial: "9999000011112222",
					fiscalDocumentNumber: "42",
					fiscalSign: "1234567890",
					clinicTimezone: tz,
					now: midnight,
				});
				assert.ok(rec.receiptNumber.startsWith("CHK-2027-ФД-42"), `${tz}: got ${rec.receiptNumber}`);
				assert.ok(rec.receiptDateRu.includes("01.01.2027"), `${tz}: got ${rec.receiptDateRu}`);
			}
			const utcRec = generateFiscalReceipt54Fz({
				items: regularBuilt.items,
				splitPayment: { cashRub: 1000 },
				patientId: "p-1",
				patientName: "Пациент",
				customerContact: "",
				fnSerial: "9999000011112222",
				fiscalDocumentNumber: "42",
				fiscalSign: "1234567890",
				clinicTimezone: "UTC",
				now: midnight,
			});
			assert.ok(utcRec.receiptNumber.startsWith("CHK-2026-ФД-42"));
			assert.ok(utcRec.receiptDateRu.includes("31.12.2026"));
		});
	});

	describe("4. DentalLabStudioModal UUIDv7 collision defense (ROT-037)", () => {
		it("produces distinct orderNumber and batchCode for two UUIDv7 IDs sharing identical timestamp prefix", () => {
			const idA = "01941234-5678-7000-8000-000000000001";
			const idB = "01941234-5678-7000-8000-000000000002";

			const codesA = buildFallbackLabPassportCodes(idA, "2026-12-31");
			const codesB = buildFallbackLabPassportCodes(idB, "2026-12-31");

			assert.notEqual(codesA.orderNumber, codesB.orderNumber);
			assert.notEqual(codesA.batchCode, codesB.batchCode);
			assert.equal(codesA.orderNumber.includes("01941234"), false);
			assert.deepEqual(buildFallbackLabPassportCodes("", "2026-12-31"), {
				orderNumber: "Б/Н",
				batchCode: "LOT-2026-Б/Н",
			});
		});
	});

	describe("5. Doctor payslip, FNS tax template, family ledger & shift views", () => {
		it("formats payslip HTML & messenger without 'Клинический стандарт DENTE:', duplicate ₽, or UTC drift", () => {
			const services: DoctorCompletedServiceItem[] = [
				{
					id: "s-midnight",
					dateIso: "2026-12-31T22:30:00.000Z",
					patientName: "Пациент Полночь",
					medicalCardNumber: "1",
					serviceNameRu: "Эндодонтия",
					category: "therapy",
					grossRevenueKop: 1000000,
					labCostKop: 0,
					materialCostKop: 0,
					isPaid: true,
					invoiceStatus: "paid",
				},
			];
			const payroll = {
				...calculateDoctorPeriodPayroll({
					doctorId: "d1",
					doctorName: "Врач Тестовый",
					specialtyId: "therapist",
					customBasePercentage: 30,
					periodStartIso: "2026-12-01",
					periodEndIso: "2026-12-31",
					services,
				}),
				overheadConsumablesCoveredKop: toExactKopecks(50000),
			};

			const mskHtml = generateDoctorPayslipHtml(payroll, "Тест Клиника", services, {
				clinicTimezone: "Europe/Moscow",
			});
			assert.equal(mskHtml.includes("Клинический стандарт DENTE"), false);
			assert.ok(mskHtml.includes("Расходные материалы:"));
			assert.equal(mskHtml.includes("₽ ₽"), false);
			assert.equal(mskHtml.includes("-0,00"), false);
			assert.ok(mskHtml.includes("01.01.2027"), "Expected MSK midnight date rollover in services table");

			const utcHtml = generateDoctorPayslipHtml(payroll, "Тест Клиника", services, {
				clinicTimezone: "UTC",
			});
			assert.ok(utcHtml.includes("31.12.2026"));

			const msg = generateDoctorPayslipMessengerText(payroll, "Тест Клиника", {
				clinicTimezone: "Europe/Moscow",
			});
			assert.equal(msg.includes("₽ ₽"), false);
			assert.equal(msg.includes("DENTE"), false);
		});

		it("renders FNS tax certificate draft without phantom signer names or hardcoded FNS-001 number", () => {
			const html = generateFnsTaxCertificatePrintHtml({
				documentNumber: "",
				documentDate: "2026-12-31",
				taxYear: 2026,
				clinic: { name: "ООО Тест", inn: "", ogrn: "" },
				taxpayer: { fullName: "Плательщик Тест" },
				patient: { fullName: "Пациент Тест", relationshipCode: "1" },
				payments: [],
				signer: { fullName: "", position: "" },
			});
			assert.ok(html.includes("(черновик)"));
			assert.ok(html.includes("Черновик от"));
			assert.equal(html.includes("FNS-2026-001"), false);
			assert.equal(html.includes("Руководитель медицинской организации"), false);
			assert.equal(html.includes("Главный врач"), false);
			assert.equal(html.includes("(Руководитель)"), false);
		});

		it("renders family ledger in Sentence case and respects clinicTimezone at midnight", () => {
			const midnight = new Date("2026-12-31T22:30:00.000Z");
			const ledgerMsk = buildFamilyLedgerStatementHtml({
				clinicName: "Клиника",
				familyGroupName: "Семья",
				headFullName: "",
				currentBalanceRub: 12500.5,
				clinicTimezone: "Europe/Moscow",
				referenceDate: midnight,
				entries: [],
			});
			assert.ok(ledgerMsk.includes("Выписка из семейного гроссбуха (депозит и списания)"));
			assert.equal(ledgerMsk.includes("ВЫПИСКА ИЗ СЕМЕЙНОГО ГРОССБУХА"), false);
			assert.ok(ledgerMsk.includes("01.01.2027"));
			assert.ok(ledgerMsk.includes("12\u00a0500,50\u00a0₽") || ledgerMsk.includes("12\u00a0500,50 ₽"));

			const certUtc = buildTaxCertificatesHtml({
				certs: [
					{
						certificateNumber: "1",
						taxYear: 2026,
						payerFullName: "Плательщик",
						payerInn: "",
						patientFullName: "Пациент",
						patientFnsCode: "1",
						patientRelationshipRu: "Сам",
						code01TotalRub: 10000,
						code02TotalRub: 0,
						grandTotalRub: 10000,
					},
				],
				clinicName: "Клиника",
				clinicInn: "",
				clinicTimezone: "UTC",
				referenceDate: midnight,
			});
			assert.ok(certUtc.includes("31.12.2026"));
		});

		it("renders CashShiftJournalView, ShiftZReportPreview & CashShiftRevenueAndCashPanel with clinicTimezone and zero phantom cashier", () => {
			const journalHtml = renderToString(
				React.createElement(CashShiftJournalView, {
					clinicName: "Тест Клиника",
					clinicTimezone: "Asia/Vladivostok",
					initialShifts: [
						{
							id: "sh-1",
							shiftNumber: 1,
							status: "open",
							openedAt: "2026-12-31T22:30:00.000Z",
							cashierName: "",
							startBalanceRub: 0,
							incomeTotalRub: 45000,
							expenseTotalRub: 0,
							incomeCashRub: 10000,
							incomeElectronicRub: 25000,
							incomeSbpRub: 10000,
							advanceOffsetRub: 0,
							ofdStatus: "not_fiscalized",
						},
					],
				}),
			);
			assert.equal(journalHtml.includes("Администратор / Кассир"), false);
			assert.ok(journalHtml.includes("08:30"), "Expected Asia/Vladivostok UTC+10 clock 08:30");

			const zHtml = renderToString(
				React.createElement(ShiftZReportPreview, {
					clinicTimezone: "Europe/Samara",
					shift: {
						id: "sh-z",
						shiftNumber: 2,
						status: "closed",
						openedAt: "2026-12-31T22:30:00.000Z",
						closedAt: "2027-01-01T04:00:00.000Z",
						cashierId: "c-1",
						cashierFullName: "Кассир Тест",
						clinicLegalName: "Тест Клиника",
						cashboxModel: "ККТ",
						initialChangeFundKopecks: 0,
						revenue: {
							cashKopecks: 500000,
							cardKopecks: 1000000,
							sbpKopecks: 0,
							depositKopecks: 0,
						},
						totalRevenueKopecks: 1500000,
						countedCashKopecks: 500000,
						expectedCashInDrawerKopecks: 500000,
						cashDiscrepancyKopecks: 0,
						isBalanced: true,
						isTerminalReconciled: true,
						encashmentKopecks: 500000,
						retainedChangeFundKopecks: 0,
						ofdStatus: "not_fiscalized",
						zReportNumber: "Z-2",
						kktSerialNumber: "",
						fnSerialNumber: "",
						doctorsEarnings: [],
					},
				}),
			);
			assert.ok(zHtml.includes("02:30"), "Expected Europe/Samara UTC+4 clock 02:30");
			assert.ok(zHtml.includes("15\u00a0000\u00a0₽") || zHtml.includes("15\u00a0000 ₽"));

			const panelHtml = renderToString(
				React.createElement(CashShiftRevenueAndCashPanel, {
					hasOpenShift: true,
					netRevenueRub: 45000,
					initialChangeFundRub: 5000,
					totalReturnRub: 0,
					totalInsuranceRub: 0,
					totalCashRevenue: 10000,
					totalCardRevenue: 25000,
					totalSbpRevenue: 10000,
					totalAdvanceOffset: 0,
					expectedCashInDrawer: 15000,
					countedCashRub: 15000,
					onCountedCashChange: () => {},
					isCashMatched: true,
					discrepancyRub: 0,
					isTerminalReconciled: false,
					onToggleTerminalReconciled: () => {},
					hasRealAcquiringData: false,
					acquiringReport: {
						isExactMatch: true,
						totalTerminalRub: 0,
						totalTerminalKopecks: 0,
						totalKktRub: 25000,
						totalKktKopecks: 2500000,
						totalDiffRub: 0,
						totalDiffKopecks: 0,
						matchedCount: 0,
						missingKktCount: 0,
						missingTerminalCount: 0,
						mismatchAmountCount: 0,
						reconciledItems: [],
						summaryTitleRu: "",
					},
					encashmentOption: "retain_change",
					onEncashmentOptionChange: () => {},
					changeFundRetainRub: 5000,
					onChangeFundRetainChange: () => {},
					printZReport: true,
					onPrintZReportChange: () => {},
				}),
			);
			assert.ok(panelHtml.includes("45\u00a0000\u00a0₽") || panelHtml.includes("45\u00a0000 ₽"));
		});
	});
});
