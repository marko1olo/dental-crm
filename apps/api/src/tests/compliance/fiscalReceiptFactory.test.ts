import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
	FiscalReceiptFactory,
} from "../../services/kkt/FiscalReceiptFactory.js";
import { LanKktDriverService } from "../../services/hardware/index.js";
import {
	computePayloadHash,
	createCompositeIdempotencyKey,
	type ClinicProfile,
	type CreateFiscalReceiptPayloadInput,
	createFiscalReceiptPayloadSchema,
	format54FzFtsQrString,
	type GeneratedDocument,
	type Patient,
	type Payment,
	parseAndValidate54FzFtsQrString,
	parseIdempotencyKey,
	patientAdministrativeProfileSchema,
	validateRussianTaxpayerInn,
	verifyPayloadHash,
} from "@dental/shared";
import { buildKnd1151156Xml } from "../../routes/documents/sharedDocUtils/index.js";
import { fixtureUuid } from "../support/fixtureOrganizations.js";

const TEST_PATIENT_ID = fixtureUuid("fiscalReceiptFactory", 1);

describe("54-FZ Fiscal Receipt Factory & FFD 1.2 Suite", () => {
	it("1.1 Resolves FFD 1.2 Tag 1054 operation types correctly", () => {
		assert.equal(FiscalReceiptFactory.resolveTag1054("income"), 1);
		assert.equal(FiscalReceiptFactory.resolveTag1054("income_return"), 2);
		assert.equal(FiscalReceiptFactory.resolveTag1054("expense"), 3);
		assert.equal(FiscalReceiptFactory.resolveTag1054("expense_return"), 4);
	});

	it("1.2 Resolves FFD 1.2 Tag 1214 payment method codes accurately", () => {
		assert.equal(FiscalReceiptFactory.resolveTag1214("full_prepayment"), 1);
		assert.equal(FiscalReceiptFactory.resolveTag1214("prepayment"), 2);
		assert.equal(FiscalReceiptFactory.resolveTag1214("advance"), 3);
		assert.equal(FiscalReceiptFactory.resolveTag1214("full_payment"), 4);
		assert.equal(FiscalReceiptFactory.resolveTag1214("partial_payment_and_credit"), 5);
		assert.equal(FiscalReceiptFactory.resolveTag1214("credit_handover"), 6);
		assert.equal(FiscalReceiptFactory.resolveTag1214("credit_payment"), 7);
	});

	it("1.3 Resolves FFD 1.2 Tag 1212 payment subject codes accurately", () => {
		assert.equal(FiscalReceiptFactory.resolveTag1212("commodity"), 1);
		assert.equal(FiscalReceiptFactory.resolveTag1212("job"), 3);
		assert.equal(FiscalReceiptFactory.resolveTag1212("service"), 4);
		assert.equal(FiscalReceiptFactory.resolveTag1212("payment"), 10);
	});

	it("1.4 Resolves FFD 1.2 Tag 1199 VAT rate codes (medical services are exempt under Art. 149 Tax Code RF)", () => {
		assert.equal(FiscalReceiptFactory.resolveTag1199("vat_none"), 6);
		assert.equal(FiscalReceiptFactory.resolveTag1199("vat_20"), 1);
		assert.equal(FiscalReceiptFactory.resolveTag1199("vat_10"), 2);
		assert.equal(FiscalReceiptFactory.resolveTag1199("vat_0"), 5);
	});

	it("1.5 Builds Advance / Prepayment receipt (Признак способа расчета = 1/3)", () => {
		const advanceInput: CreateFiscalReceiptPayloadInput = {
			patientId: TEST_PATIENT_ID,
			operationType: "income",
			taxationSystem: "usn_income",
			customerContact: "+79991112233",
			cashierFullName: "Кассир Петрова А.В.",
			totalKopecks: 500000,
			electronicCardKopecks: 500000,
			cashKopecks: 0,
			sbpKopecks: 0,
			prepaidKopecks: 0,
			creditKopecks: 0,
			isCorrection: false,
			addendumConfirmed: false,
			items: [
				{
					name: "Аванс за ортодонтическое лечение (элайнеры)",
					priceKopecks: 500000,
					quantity: 1,
					amountKopecks: 500000,
					subject: "payment",
					method: "advance",
					vatRate: "vat_none",
					measure: "piece",
					taxDeductionCode: "code_1_standard",
					medicalServiceCode804n: null,
					isUpsell: false,
					requiresAddendum: false,
					addendumConfirmed: false,
				},
			],
			taxDeductionSummaryCode: "code_1_standard",
		};

		const ffd12 = FiscalReceiptFactory.buildFfd12Receipt(advanceInput);

		assert.equal(ffd12.tag1054_operationType, 1);
		assert.equal(ffd12.tag1055_taxationSystem, 2); // USN Income
		assert.equal(ffd12.totalKopecks, 500000);
		assert.equal(ffd12.tag1020_totalRub, "5000.00");
		assert.equal(ffd12.payments.tag1081_electronicRub, "5000.00");
		assert.equal(ffd12.items[0]?.tag1214_paymentMethod, 3); // Advance = 3
		assert.equal(ffd12.items[0]?.tag1212_paymentSubject, 10); // Payment = 10
		assert.equal(ffd12.items[0]?.tag1199_vatRate, 6); // Без НДС
	});

	it("1.6 Builds Advance Offset / Final Settlement receipt (Признак 4, Зачет аванса)", () => {
		const finalSettlementInput: CreateFiscalReceiptPayloadInput = {
			patientId: TEST_PATIENT_ID,
			operationType: "income",
			taxationSystem: "usn_income",
			customerContact: "ivanov@example.com",
			cashierFullName: "Кассир Петрова А.В.",
			totalKopecks: 1200000,
			cashKopecks: 200000,
			electronicCardKopecks: 0,
			sbpKopecks: 0,
			prepaidKopecks: 1000000, // 10,000 руб. зачет аванса
			creditKopecks: 0,
			isCorrection: false,
			addendumConfirmed: false,
			items: [
				{
					name: "Установка дентального имплантата Straumann",
					priceKopecks: 1200000,
					quantity: 1,
					amountKopecks: 1200000,
					subject: "service",
					method: "full_payment", // 4 = Полный расчет с зачетом аванса
					vatRate: "vat_none",
					measure: "piece",
					taxDeductionCode: "code_2_expensive_treatment",
					medicalServiceCode804n: "A16.07.054",
					isUpsell: false,
					requiresAddendum: false,
					addendumConfirmed: false,
				},
			],
			taxDeductionSummaryCode: "code_2_expensive_treatment",
		};

		const ffd12 = FiscalReceiptFactory.buildFfd12Receipt(finalSettlementInput);

		assert.equal(ffd12.tag1054_operationType, 1);
		assert.equal(ffd12.totalKopecks, 1200000);
		assert.equal(ffd12.tag1020_totalRub, "12000.00");
		assert.equal(ffd12.payments.tag1031_cashRub, "2000.00");
		assert.equal(ffd12.payments.tag1215_prepaidAdvanceOffsetRub, "10000.00");
		assert.equal(ffd12.items[0]?.tag1214_paymentMethod, 4); // Full payment = 4
		assert.equal(ffd12.items[0]?.tag1212_paymentSubject, 4); // Service = 4
		assert.equal(ffd12.taxDeductionCategory, "2"); // Code 2 expensive treatment
	});

	it("1.7 Validates Split Payment (Cash + Electronic Card + SBP + Advance Offset) with exact integer arithmetic", () => {
		const splitInput: CreateFiscalReceiptPayloadInput = {
			patientId: TEST_PATIENT_ID,
			operationType: "income",
			taxationSystem: "usn_income",
			customerContact: "+79991112233",
			cashierFullName: "Кассир",
			totalKopecks: 1000000,
			cashKopecks: 200000,
			electronicCardKopecks: 300000,
			sbpKopecks: 100000,
			prepaidKopecks: 400000, // 2000 + 3000 + 1000 + 4000 = 10000 руб
			creditKopecks: 0,
			isCorrection: false,
			addendumConfirmed: false,
			items: [
				{
					name: "Комплексное терапевтическое лечение",
					priceKopecks: 1000000,
					quantity: 1,
					amountKopecks: 1000000,
					subject: "service",
					method: "full_payment",
					vatRate: "vat_none",
					measure: "piece",
					taxDeductionCode: "code_1_standard",
					medicalServiceCode804n: "A16.07.002",
					isUpsell: false,
					requiresAddendum: false,
					addendumConfirmed: false,
				},
			],
			taxDeductionSummaryCode: "code_1_standard",
		};

		const parsed = createFiscalReceiptPayloadSchema.safeParse(splitInput);
		assert.equal(parsed.success, true);

		const ffd12 = FiscalReceiptFactory.buildFfd12Receipt(splitInput);
		assert.equal(ffd12.payments.tag1031_cashRub, "2000.00");
		assert.equal(ffd12.payments.tag1081_electronicRub, "4000.00"); // 3000 card + 1000 sbp
		assert.equal(ffd12.payments.tag1215_prepaidAdvanceOffsetRub, "4000.00");
		assert.equal(ffd12.tag1020_totalRub, "10000.00");
	});

	it("1.8 Rejects split payment mismatch when parts do not equal total", () => {
		const invalidSplit = {
			patientId: TEST_PATIENT_ID,
			operationType: "income",
			taxationSystem: "usn_income",
			customerContact: "+79991112233",
			totalKopecks: 100000,
			cashKopecks: 40000,
			electronicCardKopecks: 50000, // 400 + 500 = 900 != 1000
			items: [
				{
					name: "Осмотр",
					priceKopecks: 100000,
					quantity: 1,
					amountKopecks: 100000,
				},
			],
		};

		const parsed = createFiscalReceiptPayloadSchema.safeParse(invalidSplit);
		assert.equal(parsed.success, false);
		assert.match(parsed.error?.issues[0]?.message || "", /не совпадает/i);
	});

	it("1.9 Generates OFD verification URL with hardware FPD fiscal signature", () => {
		const fpd = "3847291048";
		assert.ok(fpd.length >= 8);

		const ofdUrl = FiscalReceiptFactory.buildOfdUrl({
			fn: "9960440302145896",
			fd: "123456",
			fpd,
			amountKopecks: 500000,
			operationType: "income",
		});

		assert.ok(ofdUrl.startsWith("https://ofd.ru/check"));
		assert.ok(ofdUrl.includes("fn=9960440302145896"));
		assert.ok(ofdUrl.includes("s=5000.00"));
		assert.ok(ofdUrl.includes("n=1"));
	});

	it("1.10 Builds and verifies composite Idempotency-Key (<uuid>#<sha256(payload)>)", () => {
		const sampleReceipt = {
			patientId: TEST_PATIENT_ID,
			operationType: "income",
			taxationSystem: "usn_income",
			totalKopecks: 350000,
			cashKopecks: 100000,
			electronicCardKopecks: 250000,
			items: [
				{
					name: "Лечение кариеса A16.07.002",
					priceKopecks: 350000,
					quantity: 1,
					amountKopecks: 350000,
					subject: "service",
					method: "full_payment",
					vatRate: "vat_none",
					measure: "piece",
				},
			],
		};

		const builtReceipt = FiscalReceiptFactory.buildFfd12Receipt({
			patientId: sampleReceipt.patientId,
			operationType: "income",
			taxationSystem: "usn_income",
			totalKopecks: sampleReceipt.totalKopecks,
			cashKopecks: sampleReceipt.cashKopecks,
			electronicCardKopecks: sampleReceipt.electronicCardKopecks,
			items: [
				{
					name: "Лечение кариеса A16.07.002",
					priceKopecks: 350000,
					quantity: 1,
					amountKopecks: 350000,
					subject: "service",
					method: "full_payment",
					vatRate: "vat_none",
					measure: "piece",
				},
			],
		});

		const signaturePayload = {
			tag1054_operationType: builtReceipt.tag1054_operationType,
			tag1055_taxationSystem: builtReceipt.tag1055_taxationSystem,
			tag1020_totalRub: builtReceipt.tag1020_totalRub,
			totalKopecks: builtReceipt.totalKopecks,
			payments: builtReceipt.payments,
			items: builtReceipt.items,
			taxDeductionCategory: builtReceipt.taxDeductionCategory,
		};

		const uuid = "e1234567-e89b-12d3-a456-426614174000";
		const payloadHash = computePayloadHash(signaturePayload);
		const compositeKey = createCompositeIdempotencyKey(uuid, signaturePayload);
		const parsed = parseIdempotencyKey(compositeKey);

		assert.equal(compositeKey, `${uuid}#${payloadHash}`);
		assert.equal(parsed.uuid, uuid);
		assert.equal(parsed.embeddedHash, payloadHash);
		assert.equal(verifyPayloadHash(signaturePayload, payloadHash), true);
		assert.equal(
			verifyPayloadHash(
				{
					...signaturePayload,
					payments: {
						...signaturePayload.payments,
						cashKopecks: 150000,
					},
				},
				payloadHash,
			),
			false,
		);
	});

	it("1.11 Validates 54-FZ FTS QR-code string formatting and parsing compliance", () => {
		const issuedAt = "2026-08-23T11:30:00.000Z"; // 14:30 in Europe/Moscow (+03:00)
		const qrString = format54FzFtsQrString({
			issuedAt,
			totalKopecks: 450000,
			fnSerial: "9960440301234567",
			fiscalDocumentNumber: "12345",
			fiscalSign: "9876543210",
			operationType: "income",
			clinicTimezone: "Europe/Moscow",
		});

		assert.equal(qrString, "t=20260823T1430&s=4500.00&fn=9960440301234567&i=12345&fp=9876543210&n=1");

		const parsed = parseAndValidate54FzFtsQrString(qrString);
		assert.equal(parsed.isValid, true);
		assert.equal(parsed.fnSerial, "9960440301234567");
		assert.equal(parsed.fiscalDocumentNumber, 12345);
		assert.equal(parsed.fiscalSign, "9876543210");
		assert.equal(parsed.totalAmountKopecks, 450000);
		assert.equal(parsed.totalAmountRub, 4500);
		assert.equal(parsed.operationType, "income");
	});

	it("1.12 Auto-classification of Code 01 (standard) and Code 02 (expensive) treatments for Form KND 1151156", () => {
		// Code 01: Standard dental therapy / hygiene
		const standardItem = {
			patientId: TEST_PATIENT_ID,
			operationType: "income" as const,
			taxationSystem: "usn_income" as const,
			customerContact: "+79991112233",
			cashierFullName: "Кассир",
			totalKopecks: 350000,
			electronicCardKopecks: 350000,
			cashKopecks: 0,
			sbpKopecks: 0,
			prepaidKopecks: 0,
			creditKopecks: 0,
			isCorrection: false,
			items: [
				{
					name: "Лечение кариеса A16.07.002.001",
					priceKopecks: 350000,
					quantity: 1,
					amountKopecks: 350000,
					subject: "service" as const,
					method: "full_payment" as const,
					vatRate: "vat_none" as const,
					measure: "piece" as const,
					taxDeductionCode: "code_1_standard" as const,
					medicalServiceCode804n: "A16.07.002.001",
				},
			],
			taxDeductionSummaryCode: "code_1_standard" as const,
		};

		const compiledStandard = FiscalReceiptFactory.buildFfd12Receipt(
			createFiscalReceiptPayloadSchema.parse(standardItem),
		);
		assert.equal(compiledStandard.taxDeductionCategory, "1");

		// Code 02: Expensive treatment (Dental implant Straumann A16.07.054)
		const expensiveItem = {
			...standardItem,
			totalKopecks: 6500000,
			electronicCardKopecks: 6500000,
			items: [
				{
					name: "Внутрикостная дентальная имплантация системы Straumann (A16.07.054)",
					priceKopecks: 6500000,
					quantity: 1,
					amountKopecks: 6500000,
					subject: "service" as const,
					method: "full_payment" as const,
					vatRate: "vat_none" as const,
					measure: "piece" as const,
					taxDeductionCode: "code_2_expensive_treatment" as const,
					medicalServiceCode804n: "A16.07.054",
				},
			],
			taxDeductionSummaryCode: "code_2_expensive_treatment" as const,
		};

		const compiledExpensive = FiscalReceiptFactory.buildFfd12Receipt(
			createFiscalReceiptPayloadSchema.parse(expensiveItem),
		);
		assert.equal(compiledExpensive.taxDeductionCategory, "2");
	});

	it("1.13 Statutory Russian Taxpayer INN checksum validation (10-digit ЮЛ and 12-digit ФЛ/ИП)", () => {
		// Valid 10-digit Legal Entity INN (Сбербанк: 7707083893)
		const validUl = validateRussianTaxpayerInn("7707083893");
		assert.equal(validUl.isValid, true);
		assert.equal(validUl.kind, "ul");

		// Invalid 10-digit INN with broken checksum
		const invalidUl = validateRussianTaxpayerInn("7707083894");
		assert.equal(invalidUl.isValid, false);
		assert.match(invalidUl.errorMessage || "", /контрольная сумма/i);

		// Valid 12-digit Individual INN (500100732259)
		const validFl = validateRussianTaxpayerInn("500100732259");
		assert.equal(validFl.isValid, true);
		assert.equal(validFl.kind, "fl");

		// Invalid 12-digit INN with broken checksum
		const invalidFl = validateRussianTaxpayerInn("500100732258");
		assert.equal(invalidFl.isValid, false);
		assert.match(invalidFl.errorMessage || "", /контрольная сумма/i);

		// Non-digits or wrong length rejection
		assert.equal(validateRussianTaxpayerInn("12345").isValid, false);
		assert.equal(validateRussianTaxpayerInn(null).isValid, false);
	});

	it("1.14 Generates compliant Form KND 1151156 XML draft with exact kopeck aggregation for Code 01 and Code 02", () => {
		const doc: GeneratedDocument = {
			id: "doc-tax-2026",
			patientId: "patient-101",
			visitId: null,
			kind: "tax_deduction_certificate",
			title: "Справка об оплате медицинских услуг",
			totalAmountRub: 100400.5,
			taxYear: 2026,
			issuedAt: "2026-08-20T10:00:00Z",
			organizationId: "org-001",
			status: "issued",
			payload: {
				taxPaymentSelection: { selectedPaymentIds: ["pay-1", "pay-2"] },
			},
		};

		const patient: Patient = {
			id: "patient-101",
			organizationId: "org-001",
			status: "active",
			fullName: "Кузнецов Алексей Сергеевич",
			birthDate: "1985-04-12",
			gender: null,
			phone: null,
			email: null,
			notes: null,
			balanceRub: 0,
			balanceKopecks: 0,
			createdAt: "2026-01-01T00:00:00Z",
			updatedAt: "2026-01-01T00:00:00Z",
			administrativeProfile: patientAdministrativeProfileSchema.parse({
				taxpayerInn: "500100732259",
				identityDocument: "Паспорт 45 10 123456 выдан 15.05.2005",
			}),
		};

		const clinic: ClinicProfile = {
			organizationId: "org-001",
			clinicName: "DENTE Premium Dental Clinic",
			legalName: "ООО ДЕНТЕ ПРЕМИУМ",
			inn: "7707083893",
			kpp: "770701001",
			ogrn: "1027700132195",
			address: null,
			phone: null,
			signatoryName: "Смирнов Виктор Павлович",
			signatoryTitle: "Главный врач",
			mode: "small_clinic",
			timezone: "Europe/Moscow",
			defaultVisitMinutes: 30,
			scheduleDefaults: {
				workdayStart: "09:00",
				workdayEnd: "21:00",
				workingDays: [1, 2, 3, 4, 5, 6],
				appointmentBufferMinutes: 10,
			},
			networkEnabled: false,
			egiszEnabled: false,
			updatedAt: "2026-01-01T00:00:00Z",
		};

		const payments: Payment[] = [
			{
				id: "pay-1",
				organizationId: "org-001",
				visitId: null,
				documentId: "doc-tax-2026",
				method: "card",
				amountRub: 15400.5,
				taxDeductionCode: "1",
				payerFullName: "Кузнецов Алексей Сергеевич",
				payerBirthDate: "1985-04-12",
				payerInn: "500100732259",
				payerRelationship: "self",
				patientId: "patient-101",
				status: "paid",
				paidAt: "2026-03-10T11:00:00Z",
				createdAt: "2026-03-10T11:00:00Z",
				note: null,
			},
			{
				id: "pay-2",
				organizationId: "org-001",
				visitId: null,
				documentId: "doc-tax-2026",
				method: "card",
				amountRub: 85000.0,
				taxDeductionCode: "2", // Дорогостоящее лечение
				payerFullName: "Кузнецов Алексей Сергеевич",
				payerBirthDate: "1985-04-12",
				payerInn: "500100732259",
				payerRelationship: "self",
				patientId: "patient-101",
				status: "paid",
				paidAt: "2026-06-15T15:30:00Z",
				createdAt: "2026-06-15T15:30:00Z",
				note: null,
			},
		];

		const xmlResult = buildKnd1151156Xml(doc, patient, {
			clinicProfile: clinic,
			payments,
			taxOfficeCode: "7707",
		});

		assert.equal(xmlResult.ok, true);
		if (xmlResult.ok) {
			assert.match(xmlResult.xml, /КНД="1184043"/);
			assert.match(xmlResult.xml, /ГодУсл="2026"/);
			assert.match(xmlResult.xml, /СумОпл="15400\.50"/);
			assert.match(xmlResult.xml, /СумОпл="85000\.00"/);
			assert.match(xmlResult.xml, /ИННФЛ="500100732259"/);
			assert.match(xmlResult.xml, /ПризнПац="1"/);
		}
	});

	it("1.15 LanKktDriverService safely bypasses hardware print for 0 kopeck 100% warranty treatments", async () => {
		const zeroReceipt = FiscalReceiptFactory.buildFfd12Receipt({
			patientId: TEST_PATIENT_ID,
			customerContact: "+79991112233",
			cashierFullName: "Кассир Петрова А.В.",
			operationType: "income",
			taxationSystem: "usn_income",
			totalKopecks: 0,
			cashKopecks: 0,
			electronicCardKopecks: 0,
			sbpKopecks: 0,
			prepaidKopecks: 0,
			creditKopecks: 0,
			items: [
				{
					name: "Гарантийная коррекция пломбы",
					priceKopecks: 0,
					quantity: 1,
					amountKopecks: 0,
					subject: "service",
					method: "full_payment",
					vatRate: "vat_none",
					measure: "piece",
					taxDeductionCode: "code_1_standard",
					medicalServiceCode804n: null,
					isUpsell: false,
					requiresAddendum: false,
					addendumConfirmed: false,
				},
			],
			isCorrection: false,
			addendumConfirmed: false,
			taxDeductionSummaryCode: "code_1_standard",
		});

		// Direct printKktFiscalReceipt / LanKktDriverService.printFiscalReceipt must NEVER fabricate
		// fake "printed" receipts with zeroed FN/FD/FPD for 0-kopeck internal warranty acts.
		const result = await LanKktDriverService.printFiscalReceipt(zeroReceipt);
		assert.equal(result.success, false);
		assert.equal(result.status, "hardware_offline");
		assert.equal(result.errorCode, "ZERO_TOTAL_NO_FISCAL_RECEIPT");
		assert.equal(result.fnSerial, undefined);
		assert.equal(result.fiscalDocumentNumber, undefined);
		assert.equal(result.fiscalSign, undefined);
	});
});


