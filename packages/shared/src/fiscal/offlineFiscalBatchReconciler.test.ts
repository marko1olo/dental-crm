import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
	processOfflineFiscalBatch,
	type OfflineQueueFiscalItem,
	type BankRegistryTransaction,
	calculateFiscalPeriodStatementTotals,
	generateFiscalPeriodStatementHtml,
	exportFiscalPeriodStatementToCsv,
	DEFAULT_CLINIC_FISCAL_REQUISITES,
} from "./index.js";

describe("54-FZ (FFD 1.2) Offline Fiscal Batch Reconciler & Accounting Exports", () => {
	const sampleQueueItems: readonly OfflineQueueFiscalItem[] = [
		{
			id: "q-rec-1",
			paymentId: "pay-101",
			patientId: "pat-1",
			patientFullName: "Иванов Иван Иванович",
			timestampIso: "2026-08-20T09:15:00.000Z",
			operationType: "income",
			items: [
				{
					name: "Прием (осмотр, консультация) врача-стоматолога",
					priceRub: 2500,
					quantity: 1,
				},
			],
			tenders: {
				cashRub: 2500,
			},
		},
		{
			id: "q-rec-2",
			paymentId: "pay-102",
			patientId: "pat-2",
			patientFullName: "Петрова Анна Сергеевна",
			timestampIso: "2026-08-20T14:30:00.000Z",
			operationType: "income",
			items: [
				{
					name: "Лечение кариеса с пломбированием светоотверждаемым композитом",
					priceRub: 7800,
					quantity: 1,
				},
			],
			tenders: {
				cardRub: 7800,
			},
		},
		{
			id: "q-rec-3",
			paymentId: "pay-103",
			patientId: "pat-3",
			patientFullName: "Сидоров Михаил Павлович",
			timestampIso: "2026-08-20T18:45:00.000Z",
			operationType: "income",
			items: [
				{
					name: "Профессиональная гигиена полости рта AirFlow",
					priceRub: 4500,
					quantity: 1,
				},
			],
			tenders: {
				sbpRub: 4500,
			},
		},
		// Next day (> 24h from first receipt: 2026-08-20T09:15 to 2026-08-21T11:00 is ~25.75 hours)
		{
			id: "q-rec-4",
			paymentId: "pay-104",
			patientId: "pat-4",
			patientFullName: "Кузнецова Ольга Владимировна",
			timestampIso: "2026-08-21T11:00:00.000Z",
			operationType: "income",
			items: [
				{
					name: "Установка дентального имплантата Straumann",
					priceRub: 45000,
					quantity: 1,
				},
			],
			tenders: {
				advanceOffsetRub: 15000,
				cardRub: 30000,
			},
		},
		{
			id: "q-rec-5",
			paymentId: "pay-105",
			patientId: "pat-5",
			patientFullName: "Смирнов Алексей Викторович",
			timestampIso: "2026-08-21T16:20:00.000Z",
			operationType: "income_return",
			items: [
				{
					name: "Возврат за отмененную процедуру отбеливания",
					priceRub: 5000,
					quantity: 1,
				},
			],
			tenders: {
				cardRub: 5000,
			},
		},
	];

	it("1.1 processOfflineFiscalBatch — Exact kopeck arithmetic across multiple offline receipts", () => {
		const result = processOfflineFiscalBatch(sampleQueueItems, {
			cashierFullName: "Сидорова А. П.",
			clinicLegalName: "ООО «ДЕНТЕ СТОМАТОЛОГИЯ»",
		});

		assert.equal(result.totalItemsCount, 5);
		assert.equal(result.processedCount, 5);
		assert.equal(result.duplicateCount, 0);
		assert.equal(result.failedCount, 0);

		// Income: 2500 + 7800 + 4500 + 45000 = 59800 ₽ (5 980 000 kop)
		// Return: 5000 ₽ (500 000 kop)
		// Net Revenue: 59800 - 5000 = 54800 ₽ (5 480 000 kop)
		assert.equal(result.totalGrossRub, 59800);
		assert.equal(result.totalGrossKopecks, 5980000);
		assert.equal(result.totalNetRub, 54800);
		assert.equal(result.totalNetKopecks, 5480000);

		// Cash: 2500 ₽ (250 000 kop)
		assert.equal(result.totalCashRub, 2500);
		assert.equal(result.totalCashKopecks, 250000);

		// Electronic (Card + SBP - Return Card): (7800 + 4500 + 30000) - 5000 = 37300 ₽
		assert.equal(result.totalElectronicRub, 37300);
		assert.equal(result.totalElectronicKopecks, 3730000);

		// Advance Offset: 15000 ₽
		assert.equal(result.totalAdvanceOffsetRub, 15000);
		assert.equal(result.totalAdvanceOffsetKopecks, 1500000);
	});

	it("1.2 Automatic 24-hour shift partitioning according to 54-FZ (Art. 4.3)", () => {
		const result = processOfflineFiscalBatch(sampleQueueItems, {
			startingShiftNumber: 10,
			startingFiscalDocNumber: 501,
		});

		// Receipts 1..3 belong to Shift 10 (2026-08-20); Receipts 4..5 belong to Shift 11 (2026-08-21)
		assert.equal(result.shifts.length, 2);

		const shift1 = result.shifts[0]!;
		assert.equal(shift1.shiftNumber, 10);
		assert.equal(shift1.receipts.length, 3);
		assert.equal(shift1.zReport.incomeCount, 3);
		assert.equal(shift1.zReport.incomeTotalRub, 14800); // 2500 + 7800 + 4500
		assert.equal(shift1.zReport.incomeCashRub, 2500);
		assert.equal(shift1.zReport.incomeCardRub, 7800);
		assert.equal(shift1.zReport.incomeSbpRub, 4500);
		assert.equal(shift1.zReport.incomeElectronicRub, 12300); // 7800 (card) + 4500 (sbp)
		assert.equal(shift1.zReport.incomeAdvanceOffsetRub, 0);
		assert.equal(shift1.zReport.netRevenueRub, 14800);
		assert.equal(shift1.zReport.cashInDrawerRub, 2500);
		assert.equal(shift1.zReport.isBalanced, true);
		assert.ok(shift1.zReport.zReportTapeText58mm.includes("ОТЧЕТ О ЗАКРЫТИИ СМЕНЫ"));
		assert.ok(shift1.zReport.zReportTapeText80mm.includes("ШИРОКАЯ ЛЕНТА 80 ММ"));

		const shift2 = result.shifts[1]!;
		assert.equal(shift2.shiftNumber, 11);
		assert.equal(shift2.receipts.length, 2);
		assert.equal(shift2.zReport.incomeCount, 1);
		assert.equal(shift2.zReport.incomeReturnCount, 1);
		assert.equal(shift2.zReport.incomeTotalRub, 45000);
		assert.equal(shift2.zReport.incomeElectronicRub, 30000);
		assert.equal(shift2.zReport.incomeAdvanceOffsetRub, 15000);
		assert.equal(shift2.zReport.incomeReturnTotalRub, 5000);
		assert.equal(shift2.zReport.netRevenueRub, 40000);
		assert.equal(shift2.zReport.isBalanced, true);
	});

	it("1.3 Deduplication & Idempotency: duplicate IDs, signatures and existing processed IDs are safely skipped", () => {
		const itemsWithDuplicates: readonly OfflineQueueFiscalItem[] = [
			sampleQueueItems[0]!,
			sampleQueueItems[0]!, // Exact duplicate item ID
			sampleQueueItems[1]!,
			{
				...sampleQueueItems[1]!,
				id: "q-rec-duplicate-payment",
				paymentId: sampleQueueItems[1]!.paymentId, // Same payment ID
			},
			{
				...sampleQueueItems[2]!,
				id: "q-rec-new-unique",
				paymentId: "pay-unique-new",
			},
			{
				...sampleQueueItems[3]!,
				id: "prior-processed-pay-001",
			},
			{
				id: "q-rec-duplicate-sig",
				patientId: "pat-99",
				timestampIso: "2026-08-20T10:00:00.000Z",
				operationType: "income",
				payloadSignature: "sig-pre-existing-123",
				items: [{ name: "Осмотр", priceRub: 1000 }],
				tenders: { cashRub: 1000 },
			},
		];

		const result = processOfflineFiscalBatch(itemsWithDuplicates, {
			existingProcessedIds: ["prior-processed-pay-001"],
			existingPayloadSignatures: ["sig-pre-existing-123"],
		});
		assert.equal(result.totalItemsCount, 7);
		assert.equal(result.processedCount, 3);
		assert.equal(result.duplicateCount, 4);
		assert.equal(result.skippedDuplicates.length, 4);
		assert.equal(result.skippedDuplicates[0]?.status, "skipped_duplicate");
		assert.equal(result.skippedDuplicates[0]?.reason, "duplicate_id");
		assert.equal(result.skippedDuplicates[1]?.reason, "duplicate_id");
		assert.equal(result.skippedDuplicates[2]?.reason, "duplicate_id");
		assert.equal(result.skippedDuplicates[3]?.reason, "duplicate_signature");
	});

	it("1.4 Banking Reconciliation (Acquiring & SBP) matches exact kopecks", () => {
		// Electronic income: 7800 + 4500 + 30000 = 42300 ₽; return: 5000 ₽; Net electronic = 37300 ₽ (Cards: 32800 ₽, SBP: 4500 ₽)
		const bankRegistry: readonly BankRegistryTransaction[] = [
			{
				transactionId: "tx-bank-1",
				dateIso: "2026-08-20T14:30:05.000Z",
				amountRub: 7800,
				type: "card",
				rrn: "608200192831",
			},
			{
				transactionId: "tx-bank-2",
				dateIso: "2026-08-20T18:45:10.000Z",
				amountRub: 4500,
				type: "sbp",
				rrn: "608200192832",
			},
			{
				transactionId: "tx-bank-3",
				dateIso: "2026-08-21T11:00:15.000Z",
				amountRub: 30000,
				type: "card",
				rrn: "608210192833",
			},
			{
				transactionId: "tx-bank-4",
				dateIso: "2026-08-21T16:20:20.000Z",
				amountRub: -5000,
				type: "card",
				rrn: "608210192834",
			},
		];

		const result = processOfflineFiscalBatch(sampleQueueItems, {
			bankRegistry,
		});

		assert.equal(result.reconciliation.status, "reconciled_exact");
		assert.equal(result.reconciliation.isMatched, true);
		assert.equal(result.reconciliation.discrepancyKopecks, 0);
		assert.equal(result.reconciliation.discrepancyRub, 0);
		assert.ok(result.reconciliation.summaryText.includes("100% совпадение"));
	});

	it("1.5 Banking Reconciliation flags discrepancies when terminal amount does not match", () => {
		const bankRegistryWithGap: readonly BankRegistryTransaction[] = [
			{
				transactionId: "tx-bank-1",
				dateIso: "2026-08-20T14:30:05.000Z",
				amountRub: 7800,
				type: "card",
			},
		];

		const result = processOfflineFiscalBatch(sampleQueueItems, {
			bankRegistry: bankRegistryWithGap,
		});

		assert.equal(result.reconciliation.status, "discrepancy_detected");
		assert.equal(result.reconciliation.isMatched, false);
		assert.notEqual(result.reconciliation.discrepancyKopecks, 0);
		assert.ok(result.reconciliation.summaryText.includes("Обнаружено расхождение"));
	});

	it("1.5b Banking Reconciliation detects positive variance with exact kopeck reporting", () => {
		const baseDate = new Date("2026-08-20T14:00:00.000Z");

		const queue: readonly OfflineQueueFiscalItem[] = [
			{
				id: "item-card-1",
				patientId: "pat-1",
				timestampIso: baseDate.toISOString(),
				operationType: "income",
				items: [{ name: "Терапия", priceRub: 10000, quantity: 1 }],
				tenders: { cardRub: 10000 },
			},
		];

		// Bank registry has 11500 ₽ (+1500 ₽ discrepancy)
		const bankRegistry: readonly BankRegistryTransaction[] = [
			{
				transactionId: "bank-tx-01",
				dateIso: baseDate.toISOString(),
				amountRub: 11500,
				type: "card",
			},
		];

		const result = processOfflineFiscalBatch(queue, { bankRegistry });

		assert.equal(result.reconciliation.isMatched, false);
		assert.equal(result.reconciliation.status, "discrepancy_detected");
		assert.equal(result.reconciliation.discrepancyRub, 1500);
		assert.ok(/Обнаружено расхождение:\s*\+1[\s\u00a0\u202f]?500[,.]00\s*₽/.test(result.reconciliation.summaryText));
	});

	it("1.6 generateFiscalPeriodStatementHtml — Generates valid A4 Landscape print statement", () => {
		const html = generateFiscalPeriodStatementHtml({
			statementNumber: "ВЕД-2026-08/1",
			periodStart: "2026-08-01",
			periodEnd: "2026-08-31",
			shifts: [
				{
					shiftNumber: 10,
					date: "2026-08-20",
					cashierFullName: "Сидорова А. П.",
					receiptsCount: 3,
					cashIncomeRub: 2500,
					cashIncomeKopecks: 250000,
					cardIncomeRub: 7800,
					cardIncomeKopecks: 780000,
					sbpIncomeRub: 4500,
					sbpIncomeKopecks: 450000,
					advanceOffsetIncomeRub: 0,
					advanceOffsetIncomeKopecks: 0,
					returnsTotalRub: 0,
					returnsTotalKopecks: 0,
					shiftRevenueTotalRub: 14800,
					shiftRevenueTotalKopecks: 1480000,
				},
				{
					shiftNumber: 11,
					date: "2026-08-21",
					cashierFullName: "Сидорова А. П.",
					receiptsCount: 2,
					cashIncomeRub: 0,
					cashIncomeKopecks: 0,
					cardIncomeRub: 30000,
					cardIncomeKopecks: 3000000,
					sbpIncomeRub: 0,
					sbpIncomeKopecks: 0,
					advanceOffsetIncomeRub: 15000,
					advanceOffsetIncomeKopecks: 1500000,
					returnsTotalRub: 5000,
					returnsTotalKopecks: 500000,
					shiftRevenueTotalRub: 40000,
					shiftRevenueTotalKopecks: 4000000,
				},
			],
			bankStatementTotalRub: 42300,
			bankAcquiringFeeRub: 634.50,
			cashierFullName: "Сидорова А. П.",
			chiefAccountantFullName: "Кузнецова Е. И.",
			chiefExecutiveFullName: "Смирнов А. В.",
		});

		assert.ok(html.includes("Сводная ведомость фискальных операций"));
		assert.ok(html.includes("ВЕД-2026-08/1"));
		assert.ok(html.includes("Смена № 10"));
		assert.ok(html.includes("Смена № 11"));
		assert.ok(html.includes("ИТОГО ЗА ПЕРИОД"));
		assert.ok(html.includes("Главный бухгалтер"));
		assert.ok(html.includes("Кузнецова Е. И."));
		assert.ok(html.includes("Смирнов А. В."));
		assert.ok(html.includes("size: A4 landscape"));
	});

	it("1.7 exportFiscalPeriodStatementToCsv — Exports RFC 4180 CSV with UTF-8 BOM", () => {
		const csv = exportFiscalPeriodStatementToCsv({
			statementNumber: "101",
			periodStart: "2026-08-20",
			periodEnd: "2026-08-21",
			shifts: [
				{
					shiftNumber: 10,
					date: "2026-08-20",
					cashierFullName: "Сидорова А. П.",
					receiptsCount: 3,
					cashIncomeRub: 2500,
					cashIncomeKopecks: 250000,
					cardIncomeRub: 7800,
					cardIncomeKopecks: 780000,
					sbpIncomeRub: 4500,
					sbpIncomeKopecks: 450000,
					advanceOffsetIncomeRub: 0,
					advanceOffsetIncomeKopecks: 0,
					returnsTotalRub: 0,
					returnsTotalKopecks: 0,
					shiftRevenueTotalRub: 14800,
					shiftRevenueTotalKopecks: 1480000,
				},
			],
		});

		// Must start with UTF-8 BOM for 1C/Excel
		assert.ok(csv.startsWith("\uFEFF"));
		assert.ok(csv.includes("СВОДНАЯ ВЕДОМОСТЬ ФИСКАЛЬНЫХ ОПЕРАЦИЙ"));
		assert.ok(csv.includes("Сидорова А. П."));
		assert.ok(csv.includes("14800.00"));
		assert.ok(csv.includes("ИТОГО ЗА ПЕРИОД"));
		assert.ok(csv.includes("РАСШИФРОВКА СВЕРКИ С БАНКОВСКОЙ ВЫПИСКОЙ"));
	});

	it("1.8 Multi-day partitioning into 3 distinct 24-hour shifts under 54-FZ", () => {
		const day1 = new Date("2026-08-20T09:00:00.000Z");
		const day2 = new Date("2026-08-21T11:00:00.000Z"); // 26 hours later (>24h limit)
		const day3 = new Date("2026-08-23T10:00:00.000Z"); // 2 days later

		const queue: readonly OfflineQueueFiscalItem[] = [
			{
				id: "day1-rec",
				patientId: "pat-1",
				timestampIso: day1.toISOString(),
				operationType: "income",
				items: [{ name: "Пломба", priceRub: 5000, quantity: 1 }],
				tenders: { cardRub: 5000 },
			},
			{
				id: "day2-rec",
				patientId: "pat-2",
				timestampIso: day2.toISOString(),
				operationType: "income",
				items: [{ name: "Удаление зуба", priceRub: 3000, quantity: 1 }],
				tenders: { cashRub: 3000 },
			},
			{
				id: "day3-rec",
				patientId: "pat-3",
				timestampIso: day3.toISOString(),
				operationType: "income",
				items: [{ name: "Имплантация", priceRub: 40000, quantity: 1 }],
				tenders: { sbpRub: 40000 },
			},
		];

		const result = processOfflineFiscalBatch(queue, {
			startingShiftNumber: 1,
		});

		assert.equal(result.processedCount, 3);
		assert.equal(result.shifts.length, 3);
		assert.equal(result.shifts[0]?.shiftNumber, 1);
		assert.equal(result.shifts[0]?.zReport.incomeElectronicRub, 5000);
		assert.equal(result.shifts[1]?.shiftNumber, 2);
		assert.equal(result.shifts[1]?.zReport.incomeCashRub, 3000);
		assert.equal(result.shifts[2]?.shiftNumber, 3);
		assert.equal(result.shifts[2]?.zReport.incomeElectronicRub, 40000);
	});

	it("1.9 Zero-Mock batchId generation: adheres to statutory format and supports overrides", () => {
		const queue: readonly OfflineQueueFiscalItem[] = [
			{
				id: "zero-mock-item-1",
				patientId: "pat-zm",
				timestampIso: "2026-09-01T10:00:00.000Z",
				operationType: "income",
				items: [{ name: "Осмотр", priceRub: 1500, quantity: 1 }],
				tenders: { cashRub: 1500 },
			},
		];

		// Automatic zero-mock batchId
		const res1 = processOfflineFiscalBatch(queue, { clinicInn: "7707083893" });
		assert.match(res1.batchId, /^BATCH-\d+-\d{4}$/);

		// Explicit batchId override
		const res2 = processOfflineFiscalBatch(queue, { batchId: "BATCH-STATUTORY-20260901-001" });
		assert.equal(res2.batchId, "BATCH-STATUTORY-20260901-001");
	});

	it("1.10 Multi-tender exact kopecks aggregation across cash, card, sbp, advance, credit and certificate", () => {
		const queue: readonly OfflineQueueFiscalItem[] = [
			{
				id: "item-all-tenders",
				patientId: "pat-split",
				timestampIso: "2026-09-01T12:00:00.000Z",
				operationType: "income",
				items: [
					{ name: "Комплексное лечение", priceRub: 55555.55, quantity: 1 },
				],
				tenders: {
					cashRub: 5555.55,
					cardRub: 10000.00,
					sbpRub: 10000.00,
					advanceOffsetRub: 10000.00,
					creditPostpaymentRub: 10000.00,
					certificateRub: 10000.00,
				},
			},
			{
				id: "item-return-card",
				patientId: "pat-split",
				timestampIso: "2026-09-01T15:00:00.000Z",
				operationType: "income_return",
				items: [
					{ name: "Возврат частичный", priceRub: 5000.00, quantity: 1 },
				],
				tenders: {
					cardRub: 5000.00,
				},
			},
		];

		const res = processOfflineFiscalBatch(queue);
		assert.equal(res.processedCount, 2);
		assert.equal(res.totalGrossKopecks, 5555555);
		assert.equal(res.totalGrossRub, 55555.55);

		// Net = 55555.55 - 5000 = 50555.55 ₽ = 5055555 kop
		assert.equal(res.totalNetKopecks, 5055555);
		assert.equal(res.totalNetRub, 50555.55);

		// Cash: 5555.55 ₽ = 555555 kop
		assert.equal(res.totalCashKopecks, 555555);
		assert.equal(res.totalCashRub, 5555.55);

		// Electronic Net: Card (10000 - 5000) + SBP (10000) = 15000.00 ₽ = 1500000 kop
		assert.equal(res.totalElectronicKopecks, 1500000);
		assert.equal(res.totalElectronicRub, 15000.00);

		// Advance: 10000.00 ₽ = 1000000 kop
		assert.equal(res.totalAdvanceOffsetKopecks, 1000000);
		assert.equal(res.totalAdvanceOffsetRub, 10000.00);
	});

	it("1.11 Bank reconciliation detects exact 1-kopeck discrepancy", () => {
		const queue: readonly OfflineQueueFiscalItem[] = [
			{
				id: "item-penny",
				patientId: "pat-1",
				timestampIso: "2026-09-01T10:00:00.000Z",
				operationType: "income",
				items: [{ name: "Услуга", priceRub: 100.00, quantity: 1 }],
				tenders: { cardRub: 100.00 },
			},
		];

		// Bank has 100.01 ₽ (1 kopeck extra)
		const bankRegistry: readonly BankRegistryTransaction[] = [
			{
				transactionId: "bank-penny-1",
				dateIso: "2026-09-01T10:00:05.000Z",
				amountRub: 100.01,
				amountKopecks: 10001,
				type: "card",
			},
		];

		const res = processOfflineFiscalBatch(queue, { bankRegistry });
		assert.equal(res.reconciliation.isMatched, false);
		assert.equal(res.reconciliation.status, "discrepancy_detected");
		assert.equal(res.reconciliation.discrepancyKopecks, 1);
		assert.equal(res.reconciliation.discrepancyRub, 0.01);
	});

	it("1.12 generateFiscalPeriodStatementHtml respects clinicTimezone at New Year midnight & emits zero fake requisites when omitted", () => {
		const html2030Msk = generateFiscalPeriodStatementHtml({
			statementNumber: "TZ-1",
			periodStart: "2026-12-01",
			periodEnd: "2026-12-31",
			generatedAtIso: "2026-12-31T20:30:00.000Z",
			clinicTimezone: "Europe/Moscow",
			shifts: [],
		});
		const html2030Sam = generateFiscalPeriodStatementHtml({
			statementNumber: "TZ-2",
			periodStart: "2026-12-01",
			periodEnd: "2026-12-31",
			generatedAtIso: "2026-12-31T20:30:00.000Z",
			clinicTimezone: "Europe/Samara",
			shifts: [],
		});
		const html2030Vvo = generateFiscalPeriodStatementHtml({
			statementNumber: "TZ-3",
			periodStart: "2026-12-01",
			periodEnd: "2026-12-31",
			generatedAtIso: "2026-12-31T20:30:00.000Z",
			clinicTimezone: "Asia/Vladivostok",
			shifts: [],
		});
		const html2230Msk = generateFiscalPeriodStatementHtml({
			statementNumber: "TZ-4",
			periodStart: "2026-12-01",
			periodEnd: "2026-12-31",
			generatedAtIso: "2026-12-31T22:30:00.000Z",
			clinicTimezone: "Europe/Moscow",
			shifts: [],
		});
		const html2230Vvo = generateFiscalPeriodStatementHtml({
			statementNumber: "TZ-5",
			periodStart: "2026-12-01",
			periodEnd: "2026-12-31",
			generatedAtIso: "2026-12-31T22:30:00.000Z",
			clinicTimezone: "Asia/Vladivostok",
			shifts: [],
		});

		assert.ok(html2030Msk.includes("31.12.2026 23:30"));
		assert.ok(html2030Sam.includes("01.01.2027 00:30"));
		assert.ok(html2030Vvo.includes("01.01.2027 06:30"));
		assert.ok(html2230Msk.includes("01.01.2027 01:30"));
		assert.ok(html2230Vvo.includes("01.01.2027 08:30"));

		const csvBlank = exportFiscalPeriodStatementToCsv({
			statementNumber: "TZ-CSV",
			periodStart: "2026-12-01",
			periodEnd: "2026-12-31",
			shifts: [
				{
					shiftNumber: 1,
					date: "2026-12-31",
					cashierFullName: "",
					receiptsCount: 0,
					cashIncomeRub: 0,
					cashIncomeKopecks: 0,
					cardIncomeRub: 0,
					cardIncomeKopecks: 0,
					sbpIncomeRub: 0,
					sbpIncomeKopecks: 0,
					advanceOffsetIncomeRub: 0,
					advanceOffsetIncomeKopecks: 0,
					returnsTotalRub: 0,
					returnsTotalKopecks: 0,
					shiftRevenueTotalRub: 0,
					shiftRevenueTotalKopecks: 0,
				},
			],
		});

		for (const banned of [
			"Смирнов А. В.",
			"Кузнецова Е. И.",
			"Сидорова А. П.",
			"АТОЛ 27Ф",
			"АТОЛ",
			"0004829104058291",
			"9960440302145896",
			"019482019482",
			"1027700123456",
			"ЛО41-01137-77/00368421",
			"АО «ПЕРВЫЙ ОФД»",
		]) {
			assert.equal(html2030Msk.includes(banned), false, `HTML leaked fake requisite: ${banned}`);
			assert.equal(csvBlank.includes(banned), false, `CSV leaked fake requisite: ${banned}`);
		}
		assert.equal(DEFAULT_CLINIC_FISCAL_REQUISITES.chiefExecutiveFullName, "");
		assert.equal(DEFAULT_CLINIC_FISCAL_REQUISITES.fnSerialNumber, "");
	});
});

