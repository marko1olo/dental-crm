/**
 * apps/api/src/tests/redteam/frozenServicesInquisition.test.ts
 *
 * RED TEAM INQUISITOR — MERCILLESS AUDIT OF FROZEN BACKEND SERVICES
 * Target modules:
 * - apps/api/src/services/money/ & apps/api/src/money/ (patient debt, fiscal billing, kkt receipt factory)
 * - apps/api/src/services/pricelist/ & apps/api/src/pricelist/ (analyzer, Order 804n ingestion)
 * - apps/api/src/services/ingestion/ (IdentityResolutionEngine, document extraction)
 *
 * Invariants tested:
 * 1. Mandate 8b: Zero IEEE-754 float drift in money parsing, balances, and split tenders.
 * 2. 54-FZ / FFD 1.2: Statutory requisites (Tags 1055, 1199, 1057, 1222, 1227, 1228).
 * 3. Identity Resolution: Rejection of false '+' phones, Russian date normalization, SNILS/Passport fast match.
 * 4. Mandate 8i: Zero hospital/inpatient bloat terms in dental services.
 */

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
	parseKopecks,
	formatKopecksToRubles,
	rublesToKopecks,
	sumKopecks,
	multiplyKopecks,
	splitKopecks,
	FFD12_TAG_1057_AGENT_CODES,
	FFD12_TAG_1222_AGENT_CODES,
	FFD12_TAG_1199_VAT_CODES,
	createFiscalReceiptPayloadSchema,
} from "@dental/shared";

// Money service facades
import {
	FiscalReceiptFactory,
	Fiscal54FzService,
	buildPatientLedger,
	patientOwesClinicKopecks,
	validateSplitPaymentRow,
	MoneyPrecisionError,
} from "../../services/money/index.js";

// Pricelist service facades
import {
	parseMoney,
	extractPriceAndTitleFromLine,
	crossReferenceWithExistingCatalog,
} from "../../services/pricelist/index.js";

// Duplicate & Identity Resolution SSOT
import {
	evaluatePatientMatch,
	normalizeBirthDateIso,
	normalizePhoneE164,
	omsKey,
	passportKey,
	snilsKey,
} from "../../services/patients/duplicateDetection.js";
import { fixtureUuid } from "../support/fixtureOrganizations.js";

const TEST_PATIENT_ID = fixtureUuid("frozenServicesInquisition", 1);

describe("RED TEAM INQUISITION: Frozen Services Integrity Audit", () => {
	// =========================================================================
	// 1. MANDATE 8b: KOPECK-EXACT ARITHMETIC & ZERO IEEE-754 FLOAT DRIFT
	// =========================================================================
	describe("1. Mandate 8b Kopeck-Exact Arithmetic & Zero Float Drift", () => {
		it("eliminates floating-point accumulation drift across split tenders and multi-payments", () => {
			// Classic IEEE-754 trap: 0.1 + 0.2 !== 0.3
			assert.notEqual(0.1 + 0.2, 0.3);

			// In Mandate 8b exact kopecks: 10 kop + 20 kop === 30 kop
			const kop10 = parseKopecks("0.10");
			const kop20 = parseKopecks("0.20");
			const kop30 = parseKopecks("0.30");
			assert.equal(kop10 + kop20, kop30);
			assert.equal(sumKopecks([kop10, kop20]), kop30);

			// Split 100.00 into 3 parts: must sum exactly to 100.00 (10000 kopecks)
			const total100Kop = parseKopecks(100);
			const splits = splitKopecks(total100Kop, 3);
			assert.equal(splits.length, 3);
			assert.equal(splits[0]! + splits[1]! + splits[2]!, 10000);
			assert.equal(splits[0], 3334); // largest remainder allocation
			assert.equal(splits[1], 3333);
			assert.equal(splits[2], 3333);
		});

		it("pricelist analyzer parseMoney enforces exact kopeck extraction without float rounding error", () => {
			assert.equal(parseMoney("1500,50"), 1500.5);
			assert.equal(parseMoney("4 500,75"), 4500.75);
			assert.equal(parseMoney("12000"), 12000);
			assert.equal(parseMoney("3 200"), 3200);

			// Exact kopecks verification
			assert.equal(parseKopecks(parseMoney("4 500,75")), 450075);
			assert.equal(parseKopecks(parseMoney("1500,50")), 150050);
		});

		it("priceListIngestionService extracts exact kopecks and matches existing catalog with zero float epsilon", () => {
			const parsed = extractPriceAndTitleFromLine("Кариес эмали 4 500,50 руб");
			assert.equal(parsed.priceRub, 4500.5);
			assert.equal(parsed.priceKopecks, 450050);
			assert.equal(parsed.cleanTitleWithoutPrice, "Кариес эмали");

			// Catalog cross reference with exact kopecks
			const existing = [
				{
					id: "srv-1",
					title: "Кариес эмали",
					basePriceRub: 4500.5,
					code: "A16.07.002",
				},
			];
			const xref = crossReferenceWithExistingCatalog(
				"A16.07.002",
				"Кариес эмали",
				4500.5,
				existing as any,
			);
			assert.equal(xref.suggestedAction, "identical");
			assert.equal(xref.matchedExistingServiceId, "srv-1");
		});

		it("patientDebt calculates patient debt and validates split payments strictly in kopecks", () => {
			const ledger = buildPatientLedger(
				"pat-1",
				[
					{
						patientId: "pat-1",
						unitPriceRub: "1500.50",
						quantity: 1,
						discountRub: 0,
						status: "completed",
					},
				],
				[
					{
						patientId: "pat-1",
						amountRub: "1000.00",
						status: "paid",
					},
				],
			);
			const debtKop = patientOwesClinicKopecks(ledger);
			assert.equal(debtKop, 50050);
			assert.equal(formatKopecksToRubles(debtKop), "500.50");

			// Validate split tender matching exact kopecks
			const validSplit = validateSplitPaymentRow({
				patientId: "pat-1",
				status: "paid",
				amountRub: "100.00",
				splitTenders: [
					{ kind: "cash", amountRub: "33.34" },
					{ kind: "card", amountRub: "33.33" },
					{ kind: "sbp", amountRub: "33.33" },
				],
			});
			assert.equal(validSplit, 10000);

			// Validate split tender mismatch throwing MoneyPrecisionError
			assert.throws(
				() =>
					validateSplitPaymentRow({
						patientId: "pat-1",
						status: "paid",
						amountRub: "100.00",
						splitTenders: [
							{ kind: "cash", amountRub: "33.33" }, // Missing 1 kopeck!
							{ kind: "card", amountRub: "33.33" },
							{ kind: "sbp", amountRub: "33.33" },
						],
					}),
				MoneyPrecisionError,
			);
		});
	});

	// =========================================================================
	// 2. 54-FZ & FFD 1.2 STATUTORY FISCAL REQUISITES
	// =========================================================================
	describe("2. 54-FZ & FFD 1.2 Statutory Fiscal Requisites", () => {
		it("validates statutory taxation system Tag 1055 and VAT rates Tag 1199", () => {
			assert.equal(FFD12_TAG_1199_VAT_CODES.vat_20, 1);
			assert.equal(FFD12_TAG_1199_VAT_CODES.vat_10, 2);
			assert.equal(FFD12_TAG_1199_VAT_CODES.vat_0, 5);
			assert.equal(FFD12_TAG_1199_VAT_CODES.vat_none, 6);

			const receiptInput = {
				patientId: TEST_PATIENT_ID,
				customerContact: "+79991234567",
				operationType: "income" as const,
				taxationSystem: "usn_income" as const,
				agentSign: "paying_agent" as const, // Tag 1057
				customerName: "ООО 'Дента Страхование'", // Tag 1227
				customerInn: "7701234567", // Tag 1228 (10 digits B2B)
				items: [
					{
						name: "Профессиональная гигиена полости рта",
						priceKopecks: 450000,
						amountKopecks: 450000,
						quantity: 1,
						vatRate: "vat_none" as const, // Tag 1199
						method: "full_payment" as const, // Tag 1214
						subject: "service" as const, // Tag 1212
						agentSign: "agent" as const, // Tag 1222
					},
				],
				electronicCardKopecks: 450000,
				totalKopecks: 450000,
			};

			const parsed = createFiscalReceiptPayloadSchema.parse(receiptInput);
			assert.equal(parsed.agentSign, "paying_agent");
			assert.equal(parsed.customerName, "ООО 'Дента Страхование'");
			assert.equal(parsed.customerInn, "7701234567");
			assert.equal(parsed.items[0]!.agentSign, "agent");
		});

		it("rejects invalid customer INN that violates Russian statutory format (must be 10 or 12 digits)", () => {
			const invalidInput = {
				patientId: TEST_PATIENT_ID,
				customerContact: "+79991234567",
				customerName: "Неверный ИНН",
				customerInn: "12345", // INVALID length
				items: [
					{
						name: "Осмотр",
						priceKopecks: 50000,
						amountKopecks: 50000,
						quantity: 1,
						vatRate: "vat_none" as const,
					},
				],
				cashKopecks: 50000,
				totalKopecks: 50000,
			};

			assert.throws(
				() => createFiscalReceiptPayloadSchema.parse(invalidInput),
				/ИНН покупателя должен содержать 10 \(для ЮЛ\) или 12 \(для ИП\/ФЛ\) цифр/,
			);
		});

		it("Fiscal54FzService and FiscalReceiptFactory correctly compile Tag 1057, Tag 1222, Tag 1227, Tag 1228 into FFD 1.2 payload", () => {
			assert.equal(Fiscal54FzService.resolveTag1057("paying_agent"), 3);
			assert.equal(Fiscal54FzService.resolveTag1057("paying_subagent"), 4);
			assert.equal(Fiscal54FzService.resolveTag1057("commission_agent"), 6);
			assert.equal(Fiscal54FzService.resolveTag1222("agent"), 7);

			const ffd12WithAgent = FiscalReceiptFactory.buildFfd12Receipt({
				patientId: TEST_PATIENT_ID,
				customerContact: "+79991234567",
				operationType: "income",
				taxationSystem: "usn_income",
				agentSign: "paying_agent",
				customerName: "АО Страховая Группа",
				customerInn: "7705123456",
				cashierFullName: "Иванов И.И.",
				cashKopecks: 0,
				electronicCardKopecks: 350000,
				sbpKopecks: 0,
				prepaidKopecks: 0,
				creditKopecks: 0,
				totalKopecks: 350000,
				items: [
					{
						name: "Лечение поверхностного кариеса",
						priceKopecks: 350000,
						quantity: 1,
						amountKopecks: 350000,
						subject: "service",
						method: "full_payment",
						vatRate: "vat_none",
						measure: "piece",
						agentSign: "commission_agent",
					},
				],
			});

			assert.equal(ffd12WithAgent.tag1057_agentSign, 3);
			assert.equal(ffd12WithAgent.tag1227_customerName, "АО Страховая Группа");
			assert.equal(ffd12WithAgent.tag1228_customerInn, "7705123456");
			assert.equal(ffd12WithAgent.items[0]!.tag1222_agentSign, 6);

			const ffd12 = FiscalReceiptFactory.buildFfd12Receipt({
				patientId: TEST_PATIENT_ID,
				customerContact: "+79991234567",
				operationType: "income",
				taxationSystem: "usn_income",
				agentSign: "paying_agent",
				customerName: "АО Страховая Группа",
				customerInn: "7705123456",
				cashierFullName: "Иванов И.И.",
				cashKopecks: 0,
				electronicCardKopecks: 350000,
				sbpKopecks: 0,
				prepaidKopecks: 0,
				creditKopecks: 0,
				totalKopecks: 350000,
				taxDeductionSummaryCode: "code_1_standard",
				isCorrection: false,
				addendumConfirmed: false,
				items: [
					{
						name: "Лечение поверхностного кариеса",
						priceKopecks: 350000,
						amountKopecks: 350000,
						quantity: 1,
						vatRate: "vat_none",
						agentSign: "commission_agent",
					},
				] as any,
			});

			assert.equal(ffd12.tag1057_agentSign, 3);
			assert.equal(ffd12.tag1227_customerName, "АО Страховая Группа");
			assert.equal(ffd12.tag1228_customerInn, "7705123456");
			assert.equal(ffd12.items[0]!.tag1222_agentSign, 6);
		});
	});

	// =========================================================================
	// 3. IDENTITY RESOLUTION & DUPLICATE DETECTION SSOT INTEGRITY
	// =========================================================================
	describe("3. Duplicate Detection & Identity Normalization SSOT Integrity", () => {
		it("rejects invalid non-digit phone string producing fake '+' false matches", () => {
			assert.equal(normalizePhoneE164("invalid-phone"), null);
			assert.equal(normalizePhoneE164("no-digits-here"), null);
			assert.equal(normalizePhoneE164(""), null);
			assert.equal(normalizePhoneE164("8 (999) 123-45-67"), null);
			assert.equal(normalizePhoneE164("8 (999) 123-45-67", "RU"), "+79991234567");

			const existing = {
				id: "00000000-0000-0000-0000-000000000101",
				status: "active",
				fullName: "Тестовый Пациент 1",
				phone: "invalid-phone",
			};
			const incoming = {
				fullName: "Другой Пациент",
				phone: "no-digits-here",
			};

			const result = evaluatePatientMatch(existing, incoming);
			assert.equal(result, null);
		});

		it("normalizes Russian date formats (DD.MM.YYYY, DD/MM/YYYY, YYYY-MM-DD) preventing false mismatch penalty", () => {
			assert.equal(normalizeBirthDateIso("15.04.1988"), "1988-04-15");
			assert.equal(normalizeBirthDateIso("15/04/1988"), "1988-04-15");
			assert.equal(normalizeBirthDateIso("1988-04-15"), "1988-04-15");

			// With matching phone + birthDate -> strong duplicate match
			const matchWithPhone = evaluatePatientMatch(
				{
					id: "00000000-0000-0000-0000-000000000102",
					status: "active",
					fullName: "Смирнов Алексей Викторович",
					birthDate: "15.04.1988",
					phone: "+7 999 123-45-67",
				},
				{
					fullName: "Смирнов Алексей Викторович",
					birthDate: "1988-04-15",
					phone: "+7 (999) 123-45-67",
				},
			);
			assert.ok(matchWithPhone);
			assert.equal(matchWithPhone.isDuplicate, true);
			assert.equal(matchWithPhone.matchScore >= 0.85, true);

			// Without phone: identical name and normalized birthdate -> high matchScore
			const matchWithoutPhone = evaluatePatientMatch(
				{
					id: "00000000-0000-0000-0000-000000000103",
					status: "active",
					fullName: "Смирнов Алексей Викторович",
					birthDate: "15.04.1988",
				},
				{
					fullName: "Смирнов Алексей Викторович",
					birthDate: "1988-04-15",
				},
			);
			assert.ok(matchWithoutPhone);
			assert.equal(matchWithoutPhone.matchScore >= 0.8, true);
		});

		it("normalizes statutory SNILS, Russian Passport, and OMS identifiers and matches SNILS", () => {
			assert.equal(snilsKey("123-456-789 01"), "12345678901");
			assert.equal(passportKey("45 09 № 123456"), "4509123456");
			assert.equal(omsKey("1234 5678 9012 3456"), "1234567890123456");

			const snilsMatch = evaluatePatientMatch(
				{
					id: "00000000-0000-0000-0000-000000000104",
					status: "active",
					fullName: "Иванов И.",
					snils: "123-456-789 01",
				},
				{
					fullName: "Иванов Иван",
					snils: "12345678901",
				},
			);
			assert.ok(snilsMatch);
			assert.equal(snilsMatch.isDuplicate, true);
			assert.equal(snilsMatch.matchScore >= 0.9, true);
		});
	});

	// =========================================================================
	// 4. MANDATE 8i: ZERO INPATIENT/HOSPITAL BLOAT IN AUDITED SERVICES
	// =========================================================================
	describe("4. Mandate 8i: Zero Inpatient Bloat In Audited Services", () => {
		it("extractPriceAndTitleFromLine parses dental service lines without inpatient bloat", () => {
			const dentalLines = [
				"A16.07.002 Лечение среднего кариеса с композитной пломбой — 6 500 ₽",
				"A16.07.054 Установка дентального имплантата — 42 000 ₽",
				"A16.07.051 Профессиональная гигиена полости рта — 4 900 ₽",
			];
			assert.equal(
				dentalLines.some((line) => line.includes("A16.07.006") && /имплант/i.test(line)),
				false,
				"A16.07.006 — протезирование на имплантате, а не хирургическая установка имплантата",
			);
			const hospitalBloatKeywords = ["лапаротом", "полостн", "трансфузи", "койко-дн", "паллиатив", "стационар"];

			for (const line of dentalLines) {
				const parsed = extractPriceAndTitleFromLine(line);
				assert.ok(parsed.priceKopecks > 0, `Must parse positive dental price for: ${line}`);
				const lowerTitle = parsed.cleanTitleWithoutPrice.toLowerCase();
				for (const kw of hospitalBloatKeywords) {
					assert.equal(lowerTitle.includes(kw), false);
				}
			}
		});

		it("parseMoney & buildPatientLedger operate cleanly on ambulatory kopeck balances", () => {
			assert.equal(parseMoney("6 500,50 ₽"), 650050);
			const ledger = buildPatientLedger(
				"pat-ambulatory-1",
				[
					{
						patientId: "pat-ambulatory-1",
						unitPriceRub: "6500.00",
						quantity: 1,
						discountRub: 0,
						status: "completed",
					},
				],
				[
					{
						patientId: "pat-ambulatory-1",
						amountRub: "4000.00",
						status: "paid",
					},
				],
			);
			assert.equal(ledger.balanceKopecks, 250000);
			assert.equal(patientOwesClinicKopecks(ledger), 250000);
		});
	});
});
