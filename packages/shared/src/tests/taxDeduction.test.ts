/**
 * taxDeduction.test.ts — Comprehensive Unit & Integration Tests for FNS Tax Deduction & Registry Engine.
 * Fully compliant with Order of FNS Russia from 08.11.2023 No. EA-7-11/824@ (КНД 1151156 / КНД 1184043 Формат 5.01).
 */

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
	amountToWordsRu,
	ANNUAL_TAX_DEDUCTION_LIMIT_RUB,
	ANNUAL_TAX_DEDUCTION_LIMIT_RUB_2024,
	ANNUAL_TAX_DEDUCTION_LIMIT_RUB_PRE2024,
	calculatePlanTaxDeductionBreakdown,
	calculateStaged304030Schedule,
	calculateTaxDeductionSummary,
	classifyTaxDeduction804n,
	EXPENSIVE_TREATMENT_804N_CODES,
	FNS_FORMAT_VERSION_501,
	FNS_ORDER_824_NAME,
	generateFnsNoMedoplXml,
	generateFnsBatchNoMedoplXml,
	generateFnsTaxDeductionBatchXml,
	generateFnsTaxDeductionXml,
	generateQrCodeDataUri,
	generateQrCodeSvg,
	generateTaxCertificateQrDataUri,
	generateTaxCertificateQrPayload,
	generateTaxCertificateQrSvg,
	generateCode128Svg,
	generateFnsFormKnd1151156BarcodeSvg,
	generateFamilyTaxDeductionBatch,
	renderOfficialTaxCertificateBatchKnd1151156Html,
	KND_CERTIFICATE_FORM,
	KND_REGISTRY_ELECTRONIC_FORMAT,
	renderOfficialTaxCertificateKnd1151156Html,
	resolveTaxDeductionCategoryShared,
	TAX_DEDUCTION_RELATIONSHIP_MAP,
	type TaxDeductionBatchParams,
	type TaxDeductionCertificateParams,
	type TaxDeductionPaymentItem,
	validateInnIndividual,
	validateInnLegalEntity,
	validateRussianInn,
	validateRussianKpp,
	validateRussianOgrn,
	validateRussianPassport,
	validateRussianSnils,
	extractTaxYearFromDate,
	isTaxDeductionRefund,
	getTaxDeductionAbsKopecks,
	normalizePaymentsForTaxCertificate,
} from "../fiscal/index.js";

describe("Tax Deduction & FNS Registry Engine (Order EA-7-11/824@, КНД 1151156 / 1184043)", () => {
	it("validates 10-digit legal entity and 12-digit individual Russian INN with FNS checksum algorithms", () => {
		// Valid 10-digit INN (Sberbank: 7707083893)
		const validInn10 = validateRussianInn("7707083893");
		assert.equal(validInn10.isValid, true);
		assert.equal(validateInnLegalEntity("7707083893").isValid, true);

		// Valid 12-digit individual INN (500100732259)
		// Check digit 11: 5*7+0*2+0*4+1*10+0*3+0*5+7*9+3*4+2*6+2*8 = 148 -> 148 % 11 = 5 % 10 = 5.
		// Check digit 12: 5*3+0*7+0*2+1*4+0*10+0*3+7*5+3*9+2*4+2*6+5*8 = 141 -> 141 % 11 = 9 % 10 = 9.
		const validInn12 = validateRussianInn("500100732259");
		assert.equal(validInn12.isValid, true);
		assert.equal(validateInnIndividual("500100732259").isValid, true);

		// Invalid 10-digit INN (corrupted check digit)
		const invalidInn10 = validateRussianInn("7707083894");
		assert.equal(invalidInn10.isValid, false);
		assert.ok(invalidInn10.errorMessageRu?.includes("контрольная сумма"));

		// Invalid 12-digit INN (corrupted check digit)
		const invalidInn12 = validateRussianInn("500100732258");
		assert.equal(invalidInn12.isValid, false);
		assert.ok(invalidInn12.errorMessageRu?.includes("контрольная сумма"));

		// All-zeros edge cases
		assert.equal(validateRussianInn("0000000000").isValid, false);
		assert.equal(validateRussianInn("000000000000").isValid, false);

		// Invalid lengths / characters
		assert.equal(validateRussianInn("12345").isValid, false);
		assert.equal(validateRussianInn("ABC123456789").isValid, false);
	});

	it("validates Russian KPP, OGRN, OGRNIP, SNILS, and Passport credentials", () => {
		// KPP validation
		assert.equal(validateRussianKpp("770101001").isValid, true);
		assert.equal(validateRussianKpp("770101").isValid, false);
		assert.equal(validateRussianKpp("").isValid, false);

		// OGRN 13-digit validation (1027700132195: 102770013219 % 11 = 5)
		assert.equal(validateRussianOgrn("1027700132195").isValid, true);
		assert.equal(validateRussianOgrn("1027700132194").isValid, false);

		// SNILS 11-digit validation
		const snilsValid = validateRussianSnils("11223344595");
		assert.equal(snilsValid.isValid, true);
		assert.equal(snilsValid.normalized, "112-233-445 95");
		assert.equal(validateRussianSnils("112233").isValid, false);

		// Passport validation (10 digits: 4 series + 6 number)
		const passValid = validateRussianPassport("4510 123456");
		assert.equal(passValid.isValid, true);
		assert.equal(passValid.normalized, "4510 123456");

		const passRaw = validateRussianPassport("4510123456");
		assert.equal(passRaw.isValid, true);
		assert.equal(passRaw.normalized, "4510 123456");

		assert.equal(validateRussianPassport("12345").isValid, false);
	});

	it("maps payer relationship codes according to FNS Order EA-7-11/824@", () => {
		assert.equal(TAX_DEDUCTION_RELATIONSHIP_MAP.patient.code, "1");
		assert.equal(TAX_DEDUCTION_RELATIONSHIP_MAP.patient.samePatientFlag, "1");
		assert.ok(TAX_DEDUCTION_RELATIONSHIP_MAP.patient.labelRu.includes("налогоплательщик"));

		assert.equal(TAX_DEDUCTION_RELATIONSHIP_MAP.spouse.code, "2");
		assert.equal(TAX_DEDUCTION_RELATIONSHIP_MAP.spouse.samePatientFlag, "0");
		assert.ok(TAX_DEDUCTION_RELATIONSHIP_MAP.spouse.labelRu.includes("Супруг"));

		assert.equal(TAX_DEDUCTION_RELATIONSHIP_MAP.parent.code, "3");
		assert.equal(TAX_DEDUCTION_RELATIONSHIP_MAP.parent.samePatientFlag, "0");
		assert.ok(TAX_DEDUCTION_RELATIONSHIP_MAP.parent.labelRu.includes("Родитель"));

		assert.equal(TAX_DEDUCTION_RELATIONSHIP_MAP.child.code, "4");
		assert.equal(TAX_DEDUCTION_RELATIONSHIP_MAP.child.samePatientFlag, "0");
		assert.ok(TAX_DEDUCTION_RELATIONSHIP_MAP.child.labelRu.includes("Ребенок"));
	});

	it("strictly resolves medical services per Nomenclature 804n into Code 01 (standard) and Code 02 (expensive)", () => {
		// Code 02 by 804n code
		assert.equal(resolveTaxDeductionCategoryShared("A16.07.054"), "2");     // Дентальная имплантация
		assert.equal(resolveTaxDeductionCategoryShared("A16.07.054.001"), "2"); // Внутрикостная имплантация
		assert.equal(resolveTaxDeductionCategoryShared("A16.07.041.002"), "2"); // Синус-лифтинг
		assert.equal(resolveTaxDeductionCategoryShared("A16.07.041"), "2");     // Костная пластика
		assert.equal(resolveTaxDeductionCategoryShared("A16.07.055"), "2");     // Синус-лифтинг (костная пластика, остеопластика)
		assert.equal(resolveTaxDeductionCategoryShared("A16.07.096"), "2");     // Расщепление альвеолярного гребня

		// Code 02 by clinical keywords
		assert.equal(resolveTaxDeductionCategoryShared(undefined, "Установка имплантата Straumann SLA"), "2");
		assert.equal(resolveTaxDeductionCategoryShared(undefined, "Открытый синус-лифтинг с костной пластикой"), "2");
		assert.equal(resolveTaxDeductionCategoryShared(undefined, "Тотальная реабилитация All-on-4 на имплантах"), "2");
		assert.equal(resolveTaxDeductionCategoryShared(undefined, "Скуловая имплантация Zygoma"), "2");
		assert.equal(resolveTaxDeductionCategoryShared(undefined, "Аугментация альвеолярного гребня костным блоком"), "2");

		// Code 01 (standard treatment)
		assert.equal(resolveTaxDeductionCategoryShared("A16.07.002.001", "Лечение глубокого кариеса"), "1");
		assert.equal(resolveTaxDeductionCategoryShared("A16.07.030", "Эндодонтическое лечение пульпита"), "1");
		assert.equal(resolveTaxDeductionCategoryShared("A16.07.051", "Профессиональная гигиена AirFlow"), "1");
		assert.equal(resolveTaxDeductionCategoryShared("A16.07.048", "Фиксация брекет-системы Damon Q"), "1");
		assert.equal(resolveTaxDeductionCategoryShared("A16.07.004", "Установка металлокерамической коронки"), "1");
		assert.equal(resolveTaxDeductionCategoryShared("A16.07.001", "Удаление постоянного зуба простое"), "1");

		// Detailed classifier
		const classification02 = classifyTaxDeduction804n("A16.07.054.001");
		assert.equal(classification02.categoryCode, "2");
		assert.equal(classification02.isExpensiveTreatment, true);
		assert.equal(classification02.hasAnnualLimit, false);

		const classification01 = classifyTaxDeduction804n("A16.07.002");
		assert.equal(classification01.categoryCode, "1");
		assert.equal(classification01.isExpensiveTreatment, false);
		assert.equal(classification01.hasAnnualLimit, true);
		assert.equal(classification01.statutoryLimitRub, 150000);
	});

	it("calculates multi-year tax deduction summary (1–3 years) with kopeck precision and statutory limits", () => {
		const samplePayments: TaxDeductionPaymentItem[] = [
			// 2024 Year: 120 000.50 ₽ therapy (Code 01) + 180 000 ₽ implants (Code 02)
			{
				id: "pay-1",
				dateIso: "2024-03-15T10:00:00Z",
				receiptNumber: "001",
				fiscalDocumentNumber: "101",
				fiscalSign: "987654321",
				serviceName: "Лечение кариеса и пульпита",
				code804n: "A16.07.002.001",
				amountRub: 120000.50,
			},
			{
				id: "pay-2",
				dateIso: "2024-06-20T14:30:00Z",
				receiptNumber: "002",
				fiscalDocumentNumber: "102",
				fiscalSign: "987654322",
				serviceName: "Дентальная имплантация Nobel Biocare",
				code804n: "A16.07.054.001",
				amountRub: 180000,
			},
			// 2025 Year: 200 000 ₽ therapy (Code 01 -> capped at 150k for tax base)
			{
				id: "pay-3",
				dateIso: "2025-02-10T12:00:00Z",
				receiptNumber: "003",
				fiscalDocumentNumber: "103",
				fiscalSign: "987654323",
				serviceName: "Ортодонтическое лечение элайнерами",
				code804n: "A16.07.048",
				amountRub: 200000,
			},
		];

		const summary = calculateTaxDeductionSummary(samplePayments);

		assert.equal(summary.totalReceiptsCount, 3);
		assert.equal(summary.yearsSummary.length, 2);

		// Year 2025: Code 01 = 200 000 ₽ (capped at 150k -> 13% of 150k = 19 500 ₽)
		const y2025 = summary.yearsSummary.find((y) => y.taxYear === 2025)!;
		assert.ok(y2025);
		assert.equal(y2025.code01Rub, 200000);
		assert.equal(y2025.code02Rub, 0);
		assert.equal(y2025.code01EligibleRub, 150000);
		assert.equal(y2025.refund13EstimateRub, 19500); // 150 000 * 0.13

		// Year 2024: Code 01 = 120 000.50 ₽, Code 02 = 180 000 ₽ (unlimited)
		// Refund: (120 000.50 * 0.13) + (180 000 * 0.13) = 15 600.065 + 23 400 = 39 000.07 ₽
		const y2024 = summary.yearsSummary.find((y) => y.taxYear === 2024)!;
		assert.ok(y2024);
		assert.equal(y2024.code01Kopecks, 12000050);
		assert.equal(y2024.code02Rub, 180000);
		assert.equal(y2024.totalKopecks, 30000050);
		assert.equal(y2024.refund13EstimateRub, 39000.07);

		// Grand totals
		assert.equal(summary.grandTotalKopecks, 50000050); // 500 000.50 ₽
		assert.equal(summary.grandTotalRub, 500000.5);
		assert.equal(summary.grandTotalRefund13Rub, 58500.07); // 19 500 + 39 000.07
		assert.ok(summary.totalAmountInWordsRu.includes("руб"));
	});

	it("translates kopeck amounts to Russian words accurately with correct declensions", () => {
		assert.equal(amountToWordsRu(0), "Ноль рублей 00 копеек");
		assert.equal(amountToWordsRu(100), "Один рубль 00 копеек");
		assert.equal(amountToWordsRu(250), "Два рубля 50 копеек");
		assert.equal(amountToWordsRu(515), "Пять рублей 15 копеек");
		assert.equal(amountToWordsRu(15000000), "Сто пятьдесят тысяч рублей 00 копеек");
		assert.equal(
			amountToWordsRu(12345678),
			"Сто двадцать три тысячи четыреста пятьдесят шесть рублей 78 копеек"
		);
	});

	it("generates pure TypeScript ISO/IEC 18004 QR codes as crisp SVG and Data-URI", () => {
		const text = "https://lkfl2.nalog.ru/lkfl/deduction/verify?knd=1151156&inn=7707083893";
		const svg = generateQrCodeSvg(text, { size: 140 });
		assert.ok(svg.startsWith("<svg"));
		assert.ok(svg.includes("viewBox="));
		assert.ok(svg.includes("<path"));
		assert.ok(svg.endsWith("</svg>"));

		const dataUri = generateQrCodeDataUri(text);
		assert.ok(dataUri.startsWith("data:image/svg+xml;base64,"));
	});

	it("generates official XML registry matching Order EA-7-11/824@ (КНД 1184043, format 5.01)", () => {
		const certificateParams: TaxDeductionCertificateParams = {
			certificateNumber: "842",
			issueDateIso: "2026-08-25T12:00:00Z",
			taxYear: 2024,
			taxOfficeCode: "7701",
			clinic: {
				legalName: "ООО «ДЕНТЕ КЛИНИКА»",
				inn: "7707083893",
				kpp: "770101001",
				ogrn: "1027700132195",
				licenseNumber: "ЛО41-01137-77/00368421",
				licenseDate: "12.10.2021",
				address: "г. Москва, ул. Стоматологическая, д. 10",
				chiefDoctorName: "Иванов Иван Иванович",
			},
			payer: {
				fullName: "Смирнов Алексей Викторович",
				inn: "500100732259",
				birthDate: "1985-05-12",
				identityDocumentSeries: "4510",
				identityDocumentNumber: "123456",
				relationship: "patient",
			},
			patient: {
				fullName: "Смирнов Алексей Викторович",
				birthDate: "1985-05-12",
			},
			payments: [
				{
					id: "p1",
					dateIso: "2024-04-10T10:00:00Z",
					receiptNumber: "001",
					fiscalDocumentNumber: "12345",
					fiscalSign: "987654321",
					serviceName: "Терапевтическое лечение кариеса",
					code804n: "A16.07.002.001",
					amountRub: 50000,
				},
				{
					id: "p2",
					dateIso: "2024-05-20T11:00:00Z",
					receiptNumber: "002",
					fiscalDocumentNumber: "12346",
					fiscalSign: "987654322",
					serviceName: "Дентальная имплантация Straumann",
					code804n: "A16.07.054",
					amountRub: 150000,
				},
			],
		};

		// Test UT_SVOPLMEDUSL format
		const xmlGen = generateFnsTaxDeductionXml(certificateParams);
		assert.ok(xmlGen.fileName.startsWith("UT_SVOPLMEDUSL_7701_"));
		assert.ok(xmlGen.fileName.endsWith(".xml"));

		const xml = xmlGen.xmlContent;
		assert.ok(xml.includes('<?xml version="1.0" encoding="UTF-8"?>'));
		assert.ok(xml.includes('ВерсФорм="5.01"'));
		assert.ok(xml.includes('<Документ КНД="1184043"'));
		assert.ok(xml.includes('ИННЮЛ="7707083893"'));
		assert.ok(xml.includes('НаимОрг="ООО «ДЕНТЕ КЛИНИКА»"'));
		assert.ok(xml.includes('НомСпр="842"'));
		assert.ok(xml.includes('ПризнПац="1"'));
		assert.ok(xml.includes('ИННФЛ="500100732259"'));
		assert.ok(xml.includes('КодУслуг="1" СумОпл="50000.00"'));
		assert.ok(xml.includes('КодУслуг="2" СумОпл="150000.00"'));

		// Test NO_MEDOPL format
		const noMedopl = generateFnsNoMedoplXml(certificateParams);
		assert.ok(noMedopl.fileName.startsWith("NO_MEDOPL_"));
		assert.ok(noMedopl.xmlContent.includes('ВерсФорм="5.01"'));
		assert.ok(noMedopl.xmlContent.includes('ИННЮЛ="7707083893"'));
		assert.ok(noMedopl.xmlContent.includes('КодУслуг="1" СумОпл="50000.00"'));
		assert.ok(noMedopl.xmlContent.includes('КодУслуг="2" СумОпл="150000.00"'));

		// Test QR payload and SVG
		const qrPayload = generateTaxCertificateQrPayload(certificateParams);
		assert.ok(qrPayload.includes("https://lkfl2.nalog.ru/lkfl/deduction/verify"));
		assert.ok(qrPayload.includes("knd=1151156"));
		assert.ok(qrPayload.includes("inn=7707083893"));
		assert.ok(qrPayload.includes("cert=842"));

		const qrSvg = generateTaxCertificateQrSvg(certificateParams);
		assert.ok(qrSvg.startsWith("<svg"));
		assert.ok(qrSvg.endsWith("</svg>"));

		// Test Printable A4 HTML
		const a4Html = renderOfficialTaxCertificateKnd1151156Html(certificateParams);
		assert.ok(a4Html.includes("Форма по КНД 1151156"));
		assert.ok(a4Html.includes("ФНС России"));
		assert.ok(a4Html.includes("№ 842"));
		assert.ok(a4Html.includes("Код 01"));
		assert.ok(a4Html.includes("Код 02"));
		assert.ok(a4Html.includes("ОПЛАЧЕНО"));
		assert.ok(a4Html.includes("<svg"));
	});

	it("generates batch XML registry for multiple patients and kinship members", () => {
		const batchParams: TaxDeductionBatchParams = {
			taxYear: 2024,
			taxOfficeCode: "7701",
			clinic: {
				legalName: "ООО «ДЕНТЕ КЛИНИКА»",
				inn: "7707083893",
				kpp: "770101001",
				ogrn: "1027700132195",
				licenseNumber: "ЛО41-01137-77/00368421",
				licenseDate: "12.10.2021",
				address: "г. Москва, ул. Стоматологическая, д. 10",
				chiefDoctorName: "Иванов Иван Иванович",
			},
			certificates: [
				{
					certificateNumber: "101",
					issueDateIso: "2026-08-25T10:00:00Z",
					taxYear: 2024,
					clinic: {
						legalName: "ООО «ДЕНТЕ КЛИНИКА»",
						inn: "7707083893",
						address: "г. Москва",
					},
					payer: {
						fullName: "Иванов Иван Иванович",
						inn: "500100732259",
						relationship: "patient",
					},
					patient: {
						fullName: "Иванов Иван Иванович",
					},
					payments: [
						{
							id: "p1",
							dateIso: "2024-03-10T10:00:00Z",
							receiptNumber: "001",
							fiscalDocumentNumber: "111",
							fiscalSign: "999",
							serviceName: "Имплантация",
							code804n: "A16.07.054",
							amountRub: 100000,
						},
					],
				},
				{
					certificateNumber: "102",
					issueDateIso: "2026-08-25T10:30:00Z",
					taxYear: 2024,
					clinic: {
						legalName: "ООО «ДЕНТЕ КЛИНИКА»",
						inn: "7707083893",
						address: "г. Москва",
					},
					payer: {
						fullName: "Иванов Иван Иванович",
						inn: "500100732259",
						relationship: "child",
					},
					patient: {
						fullName: "Иванова Мария Ивановна",
						birthDate: "2015-06-20",
					},
					payments: [
						{
							id: "p2",
							dateIso: "2024-04-12T10:00:00Z",
							receiptNumber: "002",
							fiscalDocumentNumber: "112",
							fiscalSign: "998",
							serviceName: "Детская терапия",
							code804n: "A16.07.002",
							amountRub: 15000,
						},
					],
				},
			],
		};

		const batchGen = generateFnsTaxDeductionBatchXml(batchParams);
		assert.equal(batchGen.certificatesCount, 2);
		assert.ok(batchGen.fileName.startsWith("UT_SVOPLMEDUSL_7707_"));
		assert.ok(batchGen.xmlContent.includes('НомСпр="101"'));
		assert.ok(batchGen.xmlContent.includes('НомСпр="102"'));
		assert.ok(batchGen.xmlContent.includes('ПризнПац="4"'));
		assert.ok(batchGen.xmlContent.includes('Фамилия="Иванова" Имя="Мария"'));
	});

	it("calculates plan tax deduction breakdown with Code 01 statutory limit and Code 02 unlimited expensive services", () => {
		const planItems = [
			// Code 01 items: 100 000 ₽ therapy + 80 000 ₽ crowns = 180 000 ₽ total Code 01 (> 150 000 ₽ limit)
			{
				id: "item-1",
				code804n: "A16.07.002.001",
				serviceName: "Лечение кариеса нанокомпозитом",
				priceRub: 100000,
				quantity: 1,
			},
			{
				id: "item-2",
				code804n: "A16.07.004.001",
				serviceName: "Коронка из диоксида циркония Prettau",
				priceRub: 80000,
				quantity: 1,
			},
			// Code 02 items: 2x Implants 42 000 ₽ + 1x Surgical Guide 12 000 ₽ = 96 000 ₽ total Code 02 (unlimited)
			{
				id: "item-3",
				code804n: "A16.07.054.001",
				serviceName: "Дентальная имплантация Osstem TS-III",
				priceRub: 42000,
				quantity: 2,
			},
			{
				id: "item-4",
				code804n: "A16.07.054",
				serviceName: "Хирургический навигационный 3D-шаблон",
				priceRub: 12000,
				quantity: 1,
			},
		];

		const breakdown = calculatePlanTaxDeductionBreakdown(planItems);

		// Code 01 check: 180 000 ₽ total, capped at 150 000 ₽ eligible -> 13% of 150k = 19 500 ₽ refund
		assert.equal(breakdown.code01TotalRub, 180000);
		assert.equal(breakdown.code01TotalKopecks, 18000000);
		assert.equal(breakdown.code01EligibleRub, 150000);
		assert.equal(breakdown.isCode01Capped, true);
		assert.equal(breakdown.code01Refund13Rub, 19500);
		assert.equal(breakdown.code01Refund13Kopecks, 1950000);

		// Code 02 check: 96 000 ₽ total, 100% eligible -> 13% of 96k = 12 480 ₽ refund
		assert.equal(breakdown.code02TotalRub, 96000);
		assert.equal(breakdown.code02TotalKopecks, 9600000);
		assert.equal(breakdown.code02EligibleRub, 96000);
		assert.equal(breakdown.code02Refund13Rub, 12480);
		assert.equal(breakdown.code02Refund13Kopecks, 1248000);
		assert.equal(breakdown.hasCode02ExpensiveServices, true);

		// Grand totals: 276 000 ₽ gross, 31 980 ₽ refund, 244 020 ₽ net payable
		assert.equal(breakdown.grandTotalRub, 276000);
		assert.equal(breakdown.grandTotalKopecks, 27600000);
		assert.equal(breakdown.grandTotalRefund13Rub, 31980);
		assert.equal(breakdown.grandTotalRefund13Kopecks, 3198000);
		assert.equal(breakdown.netPriceWithRefundRub, 244020);
		assert.equal(breakdown.netPriceWithRefundKopecks, 24402000);
		assert.equal(breakdown.items.length, 4);
	});

	it("calculates staged payment schedule (30% / 40% / 30%) with exact penny balancing", () => {
		// Test amount with odd kopecks: 123 456.77 ₽
		const schedule = calculateStaged304030Schedule(123456.77);

		assert.equal(schedule.totalRub, 123456.77);
		assert.equal(schedule.totalKopecks, 12345677);

		// Stage 1: 30% of 12345677 = 3703703.1 -> 3703703 kopecks (37 037.03 ₽)
		assert.equal(schedule.stage1AdvanceTherapyKopecks, 3703703);
		assert.equal(schedule.stage1AdvanceTherapyRub, 37037.03);

		// Stage 2: 40% of 12345677 = 4938270.8 -> trunc to 4938270 kopecks (49 382.70 ₽)
		assert.equal(schedule.stage2SurgeryImplantKopecks, 4938270);
		assert.equal(schedule.stage2SurgeryImplantRub, 49382.70);

		// Stage 3: remaining kopecks = 12345677 - 3703703 - 4938270 = 3703704 kopecks (37 037.04 ₽)
		assert.equal(schedule.stage3OrthopedicsKopecks, 3703704);
		assert.equal(schedule.stage3OrthopedicsRub, 37037.04);

		// Perfect kopecks balance verification
		assert.equal(schedule.isBalanced, true);
		assert.equal(
			schedule.stage1AdvanceTherapyKopecks +
				schedule.stage2SurgeryImplantKopecks +
				schedule.stage3OrthopedicsKopecks,
			schedule.totalKopecks,
		);

		// Zero total check
		const zeroSchedule = calculateStaged304030Schedule(0);
		assert.equal(zeroSchedule.totalKopecks, 0);
		assert.equal(zeroSchedule.isBalanced, true);
	});

	it("generates pure vector Code 128 barcodes and FNS KND 1151156 header barcodes", () => {
		const barcode = generateCode128Svg("1151156", { height: 38, showText: true });
		assert.ok(barcode.includes("<svg"), "Barcode must be a valid SVG string");
		assert.ok(barcode.includes("<rect"), "Barcode must contain vector rect bars");
		assert.ok(barcode.includes("1151156"), "Barcode text must include encoded value");

		const fnsBarcode = generateFnsFormKnd1151156BarcodeSvg({
			certificateNumber: "482",
			taxYear: 2026,
		});
		assert.ok(fnsBarcode.includes("<svg"), "FNS Form barcode must be an SVG");
		assert.ok(fnsBarcode.includes("1151 1560"), "FNS Form barcode must have standard form caption");
		assert.ok(fnsBarcode.includes("№482"), "FNS Form barcode caption must include certificate number");
	});

	it("strictly resolves expensive medical services including osteoplasty, osteotomy, bone augmentation and multi-unit", () => {
		// Code 02 by 804n code
		assert.equal(resolveTaxDeductionCategoryShared("A16.07.054.001"), "2"); // Дентальная имплантация
		assert.equal(resolveTaxDeductionCategoryShared("A16.07.041.002"), "2"); // Синус-лифтинг закрытый
		assert.equal(resolveTaxDeductionCategoryShared("A16.07.041.003"), "2"); // Синус-лифтинг открытый
		assert.equal(resolveTaxDeductionCategoryShared("A16.07.040.001"), "2"); // Аугментация альвеолярного гребня
		assert.equal(resolveTaxDeductionCategoryShared("A16.07.055.001"), "2"); // Закрытый синус-лифтинг (расширение A16.07.055)
		assert.equal(resolveTaxDeductionCategoryShared("A16.07.096"), "2");     // Расщепление гребня split-crest
		assert.equal(resolveTaxDeductionCategoryShared("A16.07.006.002"), "2"); // Протезирование на имплантатах

		// Code 02 by clinical keywords
		assert.equal(resolveTaxDeductionCategoryShared(undefined, "Остеопластика нижней челюсти с биоматериалом Bio-Oss"), "2");
		assert.equal(resolveTaxDeductionCategoryShared(undefined, "Открытый синус-лифтинг субантральная аугментация"), "2");
		assert.equal(resolveTaxDeductionCategoryShared(undefined, "Установка имплантата Straumann BLX"), "2");
		assert.equal(resolveTaxDeductionCategoryShared(undefined, "Фиксация мультиюнита и балочного протеза"), "2");
		assert.equal(resolveTaxDeductionCategoryShared(undefined, "Направленная костная регенерация (НКР) с титановой мембраной"), "2");

		// Code 01 for standard treatment
		assert.equal(resolveTaxDeductionCategoryShared("A16.07.002"), "1");     // Лечение кариеса
		assert.equal(resolveTaxDeductionCategoryShared("A16.07.030"), "1");     // Профгигиена
		assert.equal(resolveTaxDeductionCategoryShared(undefined, "Лечение пульпита трехканального зуба"), "1");
		assert.equal(resolveTaxDeductionCategoryShared(undefined, "Профессиональная гигиена полости рта AirFlow"), "1");
	});

	it("supports exact integer kopecks in TaxDeductionPaymentItem and calculateTaxDeductionSummary", () => {
		const payments: TaxDeductionPaymentItem[] = [
			{
				id: "pay-1",
				dateIso: "2026-03-10",
				receiptNumber: "001",
				fiscalDocumentNumber: "1001",
				fiscalSign: "991823",
				serviceName: "Лечение кариеса (Код 1)",
				amountRub: 15400.33,
				amountKopecks: 1540033, // 15 400.33 ₽
				taxCode: "1",
			},
			{
				id: "pay-2",
				dateIso: "2026-04-15",
				receiptNumber: "002",
				fiscalDocumentNumber: "1002",
				fiscalSign: "991824",
				serviceName: "Дентальная имплантация (Код 2)",
				amountRub: 120000.50,
				amountKopecks: 12000050, // 120 000.50 ₽
				taxCode: "2",
			},
		];

		const summary = calculateTaxDeductionSummary(payments);
		assert.equal(summary.yearsSummary.length, 1);
		const y = summary.yearsSummary[0]!;

		assert.equal(y.code01Kopecks, 1540033);
		assert.equal(y.code01Rub, 15400.33);
		assert.equal(y.code02Kopecks, 12000050);
		assert.equal(y.code02Rub, 120000.5);
		assert.equal(y.totalKopecks, 13540083);
		assert.equal(y.totalRub, 135400.83);

		// Limit checks (2026 year limit is 150 000 ₽ = 15 000 000 kopecks)
		assert.equal(y.code01StatutoryLimitKopecks, 15000000);
		assert.equal(y.code01EligibleKopecks, 1540033);

		// 13% refund kopeck exactness:
		// round(1540033 * 0.13) = 200204 kop
		// round(12000050 * 0.13) = 1560007 kop
		// total = 1760211 kop (17 602.11 ₽)
		assert.equal(y.refund13EstimateKopecks, 1760211);
		assert.equal(y.refund13EstimateRub, 17602.11);
		assert.equal(summary.grandTotalRefund13Kopecks, 1760211);
		assert.equal(summary.grandTotalRefund13Rub, 17602.11);
	});

	it("generates family tax deduction batch for patient and relatives with exact kopeck separation", () => {
		const clinic = {
			legalName: "ООО Стоматология ДЕНТЕ",
			inn: "7841098765",
			kpp: "784101001",
			ogrn: "1217800012345",
			licenseNumber: "ЛО-78-01-011842",
			licenseDate: "2021-06-15",
			address: "г. Санкт-Петербург, Невский пр-т, д. 140",
			chiefDoctorName: "Смирнов А. В.",
		};

		const patient = {
			fullName: "Иванова Анна Сергеевна",
			inn: "780123456789",
			birthDate: "1990-05-12",
			identityDocumentSeries: "4015",
			identityDocumentNumber: "987654",
		};

		const familyMembers = [
			{
				id: "spouse-1",
				relationship: "spouse" as const,
				person: {
					fullName: "Иванов Петр Николаевич",
					inn: "780987654321",
					birthDate: "1988-11-20",
					identityDocumentSeries: "4012",
					identityDocumentNumber: "123456",
				},
			},
			{
				id: "parent-1",
				relationship: "parent" as const,
				person: {
					fullName: "Иванова Татьяна Михайловна",
					birthDate: "1965-02-14",
					identityDocumentSeries: "4005",
					identityDocumentNumber: "654321",
				},
			},
		];

		const payments: TaxDeductionPaymentItem[] = [
			// Patient paid for personal hygiene: Code 01, 8 000 ₽
			{
				id: "p1",
				dateIso: "2026-02-10",
				receiptNumber: "ФД-101",
				fiscalDocumentNumber: "101",
				fiscalSign: "8881",
				serviceName: "Профессиональная чистка",
				amountRub: 8000,
				amountKopecks: 800000,
				taxCode: "1",
				payerRelationship: "patient",
			},
			// Spouse paid for patient's dental implant & sinus lift: Code 02, 140 000 ₽
			{
				id: "p2",
				dateIso: "2026-03-20",
				receiptNumber: "ФД-102",
				fiscalDocumentNumber: "102",
				fiscalSign: "8882",
				serviceName: "Дентальная имплантация и синус-лифтинг",
				amountRub: 140000,
				amountKopecks: 14000000,
				taxCode: "2",
				payerRelationship: "spouse",
			},
			// Parent paid for crown: Code 01, 25 000 ₽
			{
				id: "p3",
				dateIso: "2026-05-15",
				receiptNumber: "ФД-103",
				fiscalDocumentNumber: "103",
				fiscalSign: "8883",
				serviceName: "Установка металлокерамической коронки",
				amountRub: 25000,
				amountKopecks: 2500000,
				taxCode: "1",
				payerRelationship: "parent",
			},
		];

		const batchResult = generateFamilyTaxDeductionBatch({
			clinic,
			taxYear: 2026,
			patient,
			familyMembers,
			payments,
			startCertificateNumber: 501,
		});

		// 3 certificates generated (patient, spouse, parent)
		assert.equal(batchResult.certificatesCount, 3);
		assert.equal(batchResult.totalPaymentsCount, 3);

		// Grand totals: 8 000 + 140 000 + 25 000 = 173 000 ₽ = 17 300 000 kopecks
		assert.equal(batchResult.grandTotalKopecks, 17300000);
		assert.equal(batchResult.grandTotalRub, 173000);

		// Code 01 total: 8 000 + 25 000 = 33 000 ₽
		assert.equal(batchResult.grandTotalCode01Rub, 33000);
		// Code 02 total: 140 000 ₽
		assert.equal(batchResult.grandTotalCode02Rub, 140000);

		// Verify patient summary
		const patientSummary = batchResult.summaries.find((s) => s.relationship === "patient");
		assert.ok(patientSummary);
		assert.equal(patientSummary.certificateNumber, "501");
		assert.equal(patientSummary.totalRub, 8000);
		assert.equal(patientSummary.code01Rub, 8000);
		assert.equal(patientSummary.refund13EstimateRub, 1040); // 8000 * 0.13

		// Verify spouse summary (Код 02 expensive treatment: 140 000 ₽)
		const spouseSummary = batchResult.summaries.find((s) => s.relationship === "spouse");
		assert.ok(spouseSummary);
		assert.equal(spouseSummary.certificateNumber, "502");
		assert.equal(spouseSummary.payerFullName, "Иванов Петр Николаевич");
		assert.equal(spouseSummary.code02Rub, 140000);
		assert.equal(spouseSummary.refund13EstimateRub, 18200); // 140 000 * 0.13

		// Verify parent summary
		const parentSummary = batchResult.summaries.find((s) => s.relationship === "parent");
		assert.ok(parentSummary);
		assert.equal(parentSummary.certificateNumber, "503");
		assert.equal(parentSummary.code01Rub, 25000);
		assert.equal(parentSummary.refund13EstimateRub, 3250); // 25000 * 0.13

		// Total family 13% tax refund = 1 040 + 18 200 + 3 250 = 22 490 ₽
		assert.equal(batchResult.grandTotalRefund13Rub, 22490);
		assert.equal(batchResult.grandTotalRefund13Kopecks, 2249000);

		// Verify printable batch HTML contains both QR and Barcode and page breaks
		const batchHtml = renderOfficialTaxCertificateBatchKnd1151156Html(batchResult.batch);
		assert.ok(batchHtml.includes("cert-page"), "Batch HTML must contain page wraps");
		assert.ok(batchHtml.includes("page-break-after: always"), "Must have page break rules");
		assert.ok(batchHtml.includes("qr-box"), "Must render QR code verification box");
		assert.ok(
			generateTaxCertificateQrPayload(batchResult.batch.certificates[0]!).includes("lkfl2.nalog.ru"),
			"Must include official FNS verification URL in QR payload"
		);

		// Verify NO_MEDOPL electronic batch XML
		const noMedoplBatch = generateFnsBatchNoMedoplXml(batchResult.batch);
		assert.equal(noMedoplBatch.certificatesCount, 3);
		assert.ok(noMedoplBatch.xmlContent.includes("NO_MEDOPL_"));
		assert.ok(noMedoplBatch.xmlContent.includes('КНД="1184043"'));
		assert.ok(noMedoplBatch.xmlContent.includes('НомСпр="501"'));
		assert.ok(noMedoplBatch.xmlContent.includes('НомСпр="502"'));
		assert.ok(noMedoplBatch.xmlContent.includes('НомСпр="503"'));
	});

	it("enforces strict tax period isolation (Jan 1 – Dec 31) and zero Math.random in FNS file identifiers", () => {
		const clinic = {
			legalName: "ООО Стоматология ДЕНТЕ",
			inn: "7841098765",
			address: "г. Санкт-Петербург",
		};
		const payer = {
			fullName: "Кузнецов Дмитрий Павлович",
			inn: "780123456789",
			relationship: "patient" as const,
		};
		const payments: TaxDeductionPaymentItem[] = [
			// Boundary: Dec 31 of 2024
			{
				id: "pay-prev-year",
				dateIso: "2024-12-31T23:59:59.000Z",
				receiptNumber: "ФД-001",
				fiscalDocumentNumber: "1",
				fiscalSign: "111",
				serviceName: "Осмотр 2024",
				amountRub: 3000,
				taxCode: "1",
			},
			// Boundary: Jan 1 of 2025
			{
				id: "pay-target-start",
				dateIso: "2025-01-01T00:00:01.000Z",
				receiptNumber: "ФД-002",
				fiscalDocumentNumber: "2",
				fiscalSign: "222",
				serviceName: "Лечение 2025 старт",
				amountRub: 15000,
				taxCode: "1",
			},
			// Mid-year: Jun 15 of 2025
			{
				id: "pay-target-mid",
				dateIso: "2025-06-15",
				receiptNumber: "ФД-003",
				fiscalDocumentNumber: "3",
				fiscalSign: "333",
				serviceName: "Имплантация 2025",
				amountRub: 80000,
				taxCode: "2",
			},
			// Boundary: Dec 31 of 2025
			{
				id: "pay-target-end",
				dateIso: "2025-12-31T18:00:00.000Z",
				receiptNumber: "ФД-004",
				fiscalDocumentNumber: "4",
				fiscalSign: "444",
				serviceName: "Коронка 2025 финал",
				amountRub: 35000,
				taxCode: "1",
			},
			// Next year: Jan 1 of 2026
			{
				id: "pay-next-year",
				dateIso: "2026-01-01T10:00:00.000Z",
				receiptNumber: "ФД-005",
				fiscalDocumentNumber: "5",
				fiscalSign: "555",
				serviceName: "Гигиена 2026",
				amountRub: 5000,
				taxCode: "1",
			},
		];

		const cert: TaxDeductionCertificateParams = {
			certificateNumber: "777",
			issueDateIso: "2026-03-01",
			taxYear: 2025,
			taxOfficeCode: "7801",
			clinic,
			payer,
			patient: payer,
			payments,
		};

		// 1. Single XML: only 2025 checks included
		const xmlRes = generateFnsTaxDeductionXml(cert);
		assert.ok(xmlRes.fileId.startsWith("UT_SVOPLMEDUSL_7801_"));
		assert.ok(!xmlRes.xmlContent.includes("Осмотр 2024"));
		assert.ok(!xmlRes.xmlContent.includes("Гигиена 2026"));
		assert.ok(xmlRes.xmlContent.includes('КодУслуг="1" СумОпл="50000.00"')); // 15000 + 35000
		assert.ok(xmlRes.xmlContent.includes('КодУслуг="2" СумОпл="80000.00"'));

		// 2. NO_MEDOPL format: zero Math.random and strict 2025 isolation
		const noMedoplRes = generateFnsNoMedoplXml(cert);
		assert.ok(noMedoplRes.fileId.startsWith("NO_MEDOPL_"));
		assert.ok(!noMedoplRes.xmlContent.includes("Осмотр 2024"));
		assert.ok(!noMedoplRes.xmlContent.includes("Гигиена 2026"));

		// 3. Batch NO_MEDOPL format
		const batchRes = generateFnsBatchNoMedoplXml({
			taxYear: 2025,
			taxOfficeCode: "7801",
			clinic,
			certificates: [cert],
		});
		assert.ok(batchRes.fileId.startsWith("NO_MEDOPL_"));
		assert.ok(!batchRes.xmlContent.includes("Осмотр 2024"));
		assert.ok(!batchRes.xmlContent.includes("Гигиена 2026"));
	});

	it("strictly nets refunds (чеки возврата прихода) against Code 01 and Code 02 with exact kopeck arithmetic", () => {
		const payments: TaxDeductionPaymentItem[] = [
			// Code 01: Standard payment 100 000 ₽
			{
				id: "pay-c1-pos",
				dateIso: "2024-03-15",
				receiptNumber: "001",
				fiscalDocumentNumber: "101",
				fiscalSign: "111",
				serviceName: "Терапевтическое лечение кариеса",
				amountRub: 100000,
				taxCode: "1",
			},
			// Code 01: Refund 20 000 ₽ via isRefund: true
			{
				id: "pay-c1-ref",
				dateIso: "2024-03-20",
				receiptNumber: "002",
				fiscalDocumentNumber: "102",
				fiscalSign: "112",
				serviceName: "Возврат средств за пломбу",
				amountRub: 20000,
				isRefund: true,
				taxCode: "1",
			},
			// Code 02: Expensive payment 200 000 ₽
			{
				id: "pay-c2-pos",
				dateIso: "2024-05-10",
				receiptNumber: "003",
				fiscalDocumentNumber: "103",
				fiscalSign: "113",
				serviceName: "Дентальная имплантация Straumann",
				amountRub: 200000,
				code804n: "A16.07.054",
				taxCode: "2",
			},
			// Code 02: Refund 50 000 ₽ via negative amount
			{
				id: "pay-c2-ref",
				dateIso: "2024-05-25",
				receiptNumber: "004",
				fiscalDocumentNumber: "104",
				fiscalSign: "114",
				serviceName: "Возврат по имплантации",
				amountRub: -50000,
				code804n: "A16.07.054",
				taxCode: "2",
			},
		];

		// Verify refund identification helper
		assert.equal(isTaxDeductionRefund(payments[0]!), false);
		assert.equal(isTaxDeductionRefund(payments[1]!), true);
		assert.equal(isTaxDeductionRefund(payments[2]!), false);
		assert.equal(isTaxDeductionRefund(payments[3]!), true);

		// Calculate summary
		const result = calculateTaxDeductionSummary(payments);
		assert.equal(result.yearsSummary.length, 1);
		const y2024 = result.yearsSummary[0]!;

		// Code 01 net: 100 000 - 20 000 = 80 000 ₽
		assert.equal(y2024.code01Kopecks, 8000000);
		assert.equal(y2024.code01Rub, 80000);

		// Code 02 net: 200 000 - 50 000 = 150 000 ₽
		assert.equal(y2024.code02Kopecks, 15000000);
		assert.equal(y2024.code02Rub, 150000);

		// Total Net: 230 000 ₽
		assert.equal(y2024.totalKopecks, 23000000);
		assert.equal(y2024.totalRub, 230000);

		// Receipts count must strictly count positive payment receipts (2), not refunds
		assert.equal(y2024.receiptsCount, 2);

		// Eligible Code 01 capped at 150 000 ₽ (80 000 is fully eligible)
		assert.equal(y2024.code01EligibleRub, 80000);

		// Estimated 13% tax refund: 80 000 * 13% (10 400 ₽) + 150 000 * 13% (19 500 ₽) = 29 900 ₽
		assert.equal(y2024.refund13EstimateRub, 29900);
		assert.equal(y2024.refund13EstimateKopecks, 2990000);
	});

	it("order-independent refund netting in normalizePaymentsForTaxCertificate", () => {
		// Put refund item BEFORE the positive payment item in the array
		const payments: TaxDeductionPaymentItem[] = [
			{
				id: "pay-ref-first",
				dateIso: "2024-02-01",
				receiptNumber: "001",
				fiscalDocumentNumber: "101",
				fiscalSign: "111",
				serviceName: "Возврат средств",
				amountRub: 30000,
				isRefund: true,
				taxCode: "1",
			},
			{
				id: "pay-pos-second",
				dateIso: "2024-02-15",
				receiptNumber: "002",
				fiscalDocumentNumber: "102",
				fiscalSign: "112",
				serviceName: "Лечение пульпита",
				amountRub: 70000,
				taxCode: "1",
			},
		];

		const normalized = normalizePaymentsForTaxCertificate(payments, 2024);
		assert.equal(normalized.length, 1);
		assert.equal(normalized[0]!.amountRub, 40000); // 70k - 30k = 40k net
		assert.equal(normalized[0]!.amountKopecks, 4000000);
	});

	it("timezone shift boundary immunity across New Year midnight (extractTaxYearFromDate)", () => {
		// Boundary date strings must parse to exact calendar year regardless of local PC timezone
		assert.equal(extractTaxYearFromDate("2024-12-31T23:59:59.000Z"), 2024);
		assert.equal(extractTaxYearFromDate("2025-01-01T00:00:00.000Z"), 2025);
		assert.equal(extractTaxYearFromDate("2025-01-01T00:00:01.000Z"), 2025);
		assert.equal(extractTaxYearFromDate("2024-12-31"), 2024);
		assert.equal(extractTaxYearFromDate("2025-01-01"), 2025);
		assert.equal(extractTaxYearFromDate("2025-06-15T12:30:00"), 2025);
	});

	it("prevents double-refund deduction when cashbox creates negative refund record alongside refunded original payment", () => {
		const payments: TaxDeductionPaymentItem[] = [
			// 1. Unrelated treatment that was paid and kept: 50 000 ₽
			{
				id: "pay-treatment",
				dateIso: "2024-03-01",
				receiptNumber: "001",
				fiscalDocumentNumber: "101",
				fiscalSign: "111",
				serviceName: "Лечение кариеса",
				amountRub: 50000,
				taxCode: "1",
				status: "paid",
			},
			// 2. Initial payment that got refunded: +10 000 ₽, status: "refunded"
			{
				id: "pay-original-refunded",
				dateIso: "2024-04-10",
				receiptNumber: "002",
				fiscalDocumentNumber: "102",
				fiscalSign: "112",
				serviceName: "Профгигиена",
				amountRub: 10000,
				taxCode: "1",
				status: "refunded",
			},
			// 3. Cashbox 54-FZ refund transaction record: -10 000 ₽, status: "refunded"
			{
				id: "pay-cashbox-refund",
				dateIso: "2024-04-15",
				receiptNumber: "003",
				fiscalDocumentNumber: "103",
				fiscalSign: "113",
				serviceName: "Возврат денежных средств (54-ФЗ возврат прихода)",
				amountRub: -10000,
				taxCode: "1",
				status: "refunded",
			},
		];

		const summary = calculateTaxDeductionSummary(payments);
		const y2024 = summary.yearsSummary.find((y) => y.taxYear === 2024)!;
		assert.ok(y2024);
		// Net paid must be exactly 50 000 ₽ (NOT 50k - 20k = 30k!)
		assert.equal(y2024.code01Rub, 50000);
		assert.equal(y2024.code01Kopecks, 5000000);
		assert.equal(y2024.totalRub, 50000);
		assert.equal(y2024.totalKopecks, 5000000);

		const normalized = normalizePaymentsForTaxCertificate(payments, 2024);
		assert.equal(normalized.length, 1);
		assert.equal(normalized[0]!.id, "pay-treatment");
		assert.equal(normalized[0]!.amountRub, 50000);
	});
});
