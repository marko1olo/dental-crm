import assert from "node:assert/strict";
import { describe, test } from "node:test";
import {
	createFiscalReceiptPayloadSchema,
	formatDateKeyInTimeZone,
	getPeriodStartInTimeZone,
	resolveValidIanaTimeZone,
	todayDateKeyInTimeZone,
	type ClinicProfile,
	type GeneratedDocument,
	type Patient,
} from "@dental/shared";
import {
	DEFAULT_CLINIC_TIMEZONE,
	getClinicDayBoundsUtc,
	getClinicTodayYmd,
} from "@dental/shared/time/clinicTime";
import { extractDate } from "../../ai/dictationParser/clinicalFieldsExtractor.js";
import { buildAgentStepOutcome } from "../../ai/harness/stepOutcomeBuilder.js";
import { issuedDate } from "../../documents/templates/renderUtilsModules/renderHeaderFooterAndStamps.js";
import { taxDeductionCertificate } from "../../documents/templates/taxTemplates.js";
import { calendarFromClock } from "../../pricelist/analyzer/types.js";
import { formatZReportNumber } from "../../routes/cashbox/cashboxHelpers.js";
import { buildWarrantyZeroActPayload } from "../../routes/fiscal/receiptRoutes/receiptFfdValidator.js";
import { calculateMonthWorkingDates } from "../../routes/sanpin/shiftAutofillModules/calculators/shiftAutofillDateUtils.js";
import { generateSterilizationBarcode } from "../../routes/sanpin/sterilizationModules/sterilizationCycleEngine.js";
import { buildCanonicalShiftWasteRecords } from "../../routes/sanpin/wasteModules/canonicalShiftWasteRecords.js";
import { generate54FzQrString } from "../../services/billing/fiscal54fzModules/receiptCompiler.js";
import { TaxPayerRequisitesRequiredError } from "../../services/documents/ndflTaxService.js";
import {
	renderEgiszRefusalA4,
	renderStandalonePdnConsentA4,
	type StatutoryClinicHeader,
	type StatutoryPatientSnapshot,
} from "../../services/documents/statutoryLegalFormsService.js";
import { validateAndNormalizeBatch } from "../../services/inventory/fefoModules/batchValidationAndLabeling.js";
import { calculateAge } from "../../services/daemons/somaticRadar/clinicalClassifiers.js";

const BANNED_FAKE_REQUISITE_PATTERNS = [
	/Долгоруковск/i,
	/Тверск/i,
	/\+7\s*\(999\)\s*000-00-00/,
	/7700000000/,
	/7701234567/,
	/Дента-Плюс/i,
	/Стоматология Улыбка/i,
	/Стоматологическая клиника ДЕНТЕ/i,
	/ЭкоМедСервис/i,
];

function assertZeroFakeRequisites(text: string, label: string): void {
	for (const pattern of BANNED_FAKE_REQUISITE_PATTERNS) {
		assert.equal(
			pattern.test(text),
			false,
			`${label} must NEVER contain fake requisite matching ${String(pattern)}`,
		);
	}
}

describe("W74 / H-75 6G — RF Multi-Timezone Midnight Rollover & Zero Fake Requisites", () => {
	// 2026-12-24T19:30:00.000Z:
	//   - Europe/Moscow (UTC+3):      2026-12-24 22:30
	//   - Asia/Novosibirsk (UTC+7):   2026-12-25 02:30
	//   - Asia/Vladivostok (UTC+10):  2026-12-25 05:30
	const DEC24_1930_UTC = new Date("2026-12-24T19:30:00.000Z");

	// 2026-12-31T21:30:00.000Z:
	//   - Europe/Kaliningrad (UTC+2): 2026-12-31 23:30 (still 2026!)
	//   - Europe/Moscow (UTC+3):      2027-01-01 00:30 (already 2027!)
	//   - Asia/Novosibirsk (UTC+7):   2027-01-01 04:30 (already 2027!)
	const NYE_2130_UTC = new Date("2026-12-31T21:30:00.000Z");

	// 2026-12-31T14:30:00.000Z:
	//   - Europe/Moscow (UTC+3):      2026-12-31 17:30 (still 2026)
	//   - Asia/Vladivostok (UTC+10):  2027-01-01 00:30 (already 2027!)
	const NYE_VVO_1430_UTC = new Date("2026-12-31T14:30:00.000Z");

	const ZERO_WARRANTY_RECEIPT = createFiscalReceiptPayloadSchema.parse({
		patientId: "0194e3a0-1234-7000-8000-000000000002",
		operationType: "income",
		taxationSystem: "usn_income",
		payerType: "physical_person",
		totalKopecks: 0,
		cashKopecks: 0,
		electronicCardKopecks: 0,
		sbpKopecks: 0,
		prepaidKopecks: 0,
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
			},
		],
	});

	test("1. Canonical date keys at 2026-12-24T19:30:00.000Z separate Moscow (24 Dec) from Novosibirsk & Vladivostok (25 Dec)", () => {
		assert.equal(todayDateKeyInTimeZone("Europe/Moscow", DEC24_1930_UTC), "2026-12-24");
		assert.equal(todayDateKeyInTimeZone("Asia/Novosibirsk", DEC24_1930_UTC), "2026-12-25");
		assert.equal(todayDateKeyInTimeZone("Asia/Vladivostok", DEC24_1930_UTC), "2026-12-25");

		assert.equal(formatDateKeyInTimeZone(DEC24_1930_UTC, "Europe/Moscow"), "2026-12-24");
		assert.equal(formatDateKeyInTimeZone(DEC24_1930_UTC, "Asia/Novosibirsk"), "2026-12-25");
		assert.equal(formatDateKeyInTimeZone(DEC24_1930_UTC, "Asia/Vladivostok"), "2026-12-25");

		// New Year 2026-12-31T21:30:00.000Z is already 2027-01-01 in Moscow, still 2026-12-31 in Kaliningrad
		assert.equal(todayDateKeyInTimeZone("Europe/Moscow", NYE_2130_UTC), "2027-01-01");
		assert.equal(todayDateKeyInTimeZone("Europe/Kaliningrad", NYE_2130_UTC), "2026-12-31");
		assert.equal(getClinicTodayYmd("Asia/Vladivostok", NYE_VVO_1430_UTC), "2027-01-01");
		assert.equal(getClinicTodayYmd("Europe/Moscow", NYE_VVO_1430_UTC), "2026-12-31");
	});

	test("2. Cashbox Z-report number, SanPiN barcode & 54-FZ QR string follow clinicTimezone at 2026-12-24T19:30:00.000Z", () => {
		// Z-report numbers
		assert.equal(formatZReportNumber(undefined, 7, DEC24_1930_UTC, "Europe/Moscow"), "Z-20261224-7");
		assert.equal(formatZReportNumber(undefined, 7, DEC24_1930_UTC, "Asia/Novosibirsk"), "Z-20261225-7");
		assert.equal(formatZReportNumber(undefined, 7, DEC24_1930_UTC, "Asia/Vladivostok"), "Z-20261225-7");
		assert.equal(formatZReportNumber(undefined, 1, NYE_2130_UTC, "Europe/Moscow"), "Z-20270101-1");
		assert.equal(formatZReportNumber(undefined, 1, NYE_2130_UTC, "Europe/Kaliningrad"), "Z-20261231-1");

		// SanPiN sterilization barcodes
		assert.match(
			generateSterilizationBarcode(5, DEC24_1930_UTC, "Europe/Moscow"),
			/^DNT-STER-C005-20261224-[0-9A-F]{4}$/,
		);
		assert.match(
			generateSterilizationBarcode(5, DEC24_1930_UTC, "Asia/Novosibirsk"),
			/^DNT-STER-C005-20261225-[0-9A-F]{4}$/,
		);
		assert.match(
			generateSterilizationBarcode(5, DEC24_1930_UTC, "Asia/Vladivostok"),
			/^DNT-STER-C005-20261225-[0-9A-F]{4}$/,
		);
		assert.match(
			generateSterilizationBarcode(1, NYE_2130_UTC, "Europe/Moscow"),
			/^DNT-STER-C001-20270101-[0-9A-F]{4}$/,
		);

		// 54-FZ QR string timestamp t=YYYYMMDDTHHMM
		const mskQr = generate54FzQrString({
			issuedAt: DEC24_1930_UTC,
			totalRub: 1500,
			fnSerial: "9960440302145896",
			fiscalDocNumber: 42,
			fiscalSign: 123456789,
			operationType: 1,
			timeZone: "Europe/Moscow",
		});
		const ovbQr = generate54FzQrString({
			issuedAt: DEC24_1930_UTC,
			totalRub: 1500,
			fnSerial: "9960440302145896",
			fiscalDocNumber: 42,
			fiscalSign: 123456789,
			operationType: 1,
			timeZone: "Asia/Novosibirsk",
		});
		const vvoQr = generate54FzQrString({
			issuedAt: DEC24_1930_UTC,
			totalRub: 1500,
			fnSerial: "9960440302145896",
			fiscalDocNumber: 42,
			fiscalSign: 123456789,
			operationType: 1,
			timeZone: "Asia/Vladivostok",
		});
		const nyeMskQr = generate54FzQrString({
			issuedAt: NYE_2130_UTC,
			totalRub: 1500,
			fnSerial: "9960440302145896",
			fiscalDocNumber: 43,
			fiscalSign: 123456789,
			operationType: 1,
			timeZone: "Europe/Moscow",
		});

		assert.ok(mskQr.startsWith("t=20261224T2230&"), `Moscow QR: ${mskQr}`);
		assert.ok(ovbQr.startsWith("t=20261225T0230&"), `Novosibirsk QR: ${ovbQr}`);
		assert.ok(vvoQr.startsWith("t=20261225T0530&"), `Vladivostok QR: ${vvoQr}`);
		assert.ok(nyeMskQr.startsWith("t=20270101T0030&"), `NYE Moscow QR: ${nyeMskQr}`);
	});

	test("3. New Year boundary (2026-12-31T21:30:00Z MSK / 14:30:00Z VVO) rolls year in FEFO batch, warranty act, pricelist, SanPiN month & dictation", () => {
		// Pricelist calendar clock
		assert.equal(calendarFromClock("Europe/Moscow", NYE_2130_UTC).currentYear, 2027);
		assert.equal(calendarFromClock("Europe/Kaliningrad", NYE_2130_UTC).currentYear, 2026);
		assert.equal(calendarFromClock("Asia/Vladivostok", NYE_VVO_1430_UTC).currentYear, 2027);
		assert.equal(calendarFromClock("Europe/Moscow", NYE_VVO_1430_UTC).currentYear, 2026);

		// FEFO warehouse batch numbering
		const batchMskNye = validateAndNormalizeBatch({
			timeZone: "Europe/Moscow",
			now: NYE_2130_UTC,
		});
		const batchKgdNye = validateAndNormalizeBatch({
			timeZone: "Europe/Kaliningrad",
			now: NYE_2130_UTC,
		});
		assert.match(batchMskNye.batchNumber, /^LOT-2027-\d{4}$/);
		assert.match(batchKgdNye.batchNumber, /^LOT-2026-\d{4}$/);

		// 0-kopeck warranty act numbering
		const actMskNye = buildWarrantyZeroActPayload(ZERO_WARRANTY_RECEIPT, NYE_2130_UTC, "Europe/Moscow");
		const actKgdNye = buildWarrantyZeroActPayload(ZERO_WARRANTY_RECEIPT, NYE_2130_UTC, "Europe/Kaliningrad");
		const actVvoNye = buildWarrantyZeroActPayload(ZERO_WARRANTY_RECEIPT, NYE_VVO_1430_UTC, "Asia/Vladivostok");
		assert.match(actMskNye.actNumber, /^АКТ-ГАР-2027-\d{4}$/);
		assert.match(actKgdNye.actNumber, /^АКТ-ГАР-2026-\d{4}$/);
		assert.match(actVvoNye.actNumber, /^АКТ-ГАР-2027-\d{4}$/);

		// SanPiN month autofill defaults
		const sanpinMskNye = calculateMonthWorkingDates(undefined, undefined, "Europe/Moscow", NYE_2130_UTC);
		const sanpinKgdNye = calculateMonthWorkingDates(undefined, undefined, "Europe/Kaliningrad", NYE_2130_UTC);
		assert.equal(sanpinMskNye.targetYear, 2027);
		assert.equal(sanpinMskNye.targetMonth, 0);
		assert.equal(sanpinMskNye.monthLabelRu, "Январь 2027");
		assert.ok(sanpinMskNye.workingDates.every((d) => d.startsWith("2027-01-")));
		assert.equal(sanpinKgdNye.targetYear, 2026);
		assert.equal(sanpinKgdNye.targetMonth, 11);
		assert.equal(sanpinKgdNye.monthLabelRu, "Декабрь 2026");

		// Voice dictation date extractor
		assert.deepEqual(extractDate("15 марта", "Europe/Moscow", NYE_2130_UTC), {
			dayString: "2027-03-15",
		});
		assert.deepEqual(extractDate("15 марта", "Europe/Kaliningrad", NYE_2130_UTC), {
			dayString: "2026-03-15",
		});
		assert.deepEqual(extractDate("10 числа", "Asia/Vladivostok", NYE_VVO_1430_UTC), {
			dayString: "2027-01-10",
		});
		assert.deepEqual(extractDate("10 числа", "Europe/Moscow", NYE_VVO_1430_UTC), {
			dayString: "2026-12-10",
		});
	});

	test("4. Documents issuedDate, statutory A4 forms, Copilot stepOutcome & period bounds respect clinicTimezone", () => {
		const issuedDoc: GeneratedDocument = {
			id: "0194e3a0-1234-7000-8000-000000000010",
			organizationId: "0194e3a0-1234-7000-8000-000000000001",
			patientId: "0194e3a0-1234-7000-8000-000000000002",
			kind: "informed_consent",
			status: "issued",
			title: "ИДС",
			issuedAt: DEC24_1930_UTC.toISOString(),
			createdAt: DEC24_1930_UTC.toISOString(),
			updatedAt: DEC24_1930_UTC.toISOString(),
		};

		assert.equal(issuedDate(issuedDoc, "Europe/Moscow"), "24.12.2026");
		assert.equal(issuedDate(issuedDoc, "Asia/Novosibirsk"), "25.12.2026");
		assert.equal(issuedDate(issuedDoc, "Asia/Vladivostok"), "25.12.2026");

		// Copilot step outcome slot chip & schedule deepLink
		const mskStep = buildAgentStepOutcome({
			toolName: "create_appointment",
			args: { startTime: DEC24_1930_UTC.toISOString() },
			result: { success: true, startTime: DEC24_1930_UTC.toISOString() },
			clinicTimezone: "Europe/Moscow",
		});
		const ovbStep = buildAgentStepOutcome({
			toolName: "create_appointment",
			args: { startTime: DEC24_1930_UTC.toISOString() },
			result: { success: true, startTime: DEC24_1930_UTC.toISOString() },
			clinicTimezone: "Asia/Novosibirsk",
		});
		const vvoStep = buildAgentStepOutcome({
			toolName: "create_appointment",
			args: { startTime: DEC24_1930_UTC.toISOString() },
			result: { success: true, startTime: DEC24_1930_UTC.toISOString() },
			clinicTimezone: "Asia/Vladivostok",
		});
		assert.ok(mskStep.chips?.includes("24.12 22:30"), JSON.stringify(mskStep.chips));
		assert.equal(mskStep.deepLink?.target, "schedule:2026-12-24");
		assert.ok(ovbStep.chips?.includes("25.12 02:30"), JSON.stringify(ovbStep.chips));
		assert.equal(ovbStep.deepLink?.target, "schedule:2026-12-25");
		assert.ok(vvoStep.chips?.includes("25.12 05:30"), JSON.stringify(vvoStep.chips));
		assert.equal(vvoStep.deepLink?.target, "schedule:2026-12-25");

		// Period start boundaries for sterilization/schedule queries
		const mskDayStart = getPeriodStartInTimeZone("day", "Europe/Moscow", DEC24_1930_UTC);
		const ovbDayStart = getPeriodStartInTimeZone("day", "Asia/Novosibirsk", DEC24_1930_UTC);
		const vvoDayStart = getPeriodStartInTimeZone("day", "Asia/Vladivostok", DEC24_1930_UTC);
		assert.equal(mskDayStart.toISOString(), "2026-12-23T21:00:00.000Z");
		assert.equal(ovbDayStart.toISOString(), "2026-12-24T17:00:00.000Z");
		assert.equal(vvoDayStart.toISOString(), "2026-12-24T14:00:00.000Z");

		// Half-open clinic day bounds strictly enclose DEC24_1930_UTC in its own clinic day
		const ovbBounds = getClinicDayBoundsUtc("2026-12-25", "Asia/Novosibirsk");
		assert.ok(DEC24_1930_UTC >= ovbBounds.startUtc && DEC24_1930_UTC < ovbBounds.endUtc);

		// Patient birthday midnight rollover (born 1990-12-25): at 2026-12-24T19:30Z still 35 in Moscow, already 36 in Novosibirsk & Vladivostok
		assert.equal(calculateAge("1990-12-25", DEC24_1930_UTC, "Europe/Moscow"), 35);
		assert.equal(calculateAge("1990-12-25", DEC24_1930_UTC, "Asia/Novosibirsk"), 36);
		assert.equal(calculateAge("1990-12-25", DEC24_1930_UTC, "Asia/Vladivostok"), 36);
		assert.equal(calculateAge("1990-99-99", DEC24_1930_UTC, "Europe/Moscow"), null);
	});

	test("5. Invalid/null timeZone safely falls back to Europe/Moscow (never raw UTC or throw)", () => {
		for (const badTz of [null, undefined, "", "+05:00", "MSK+3", "Mars/Olympus"]) {
			assert.equal(
				resolveValidIanaTimeZone(badTz, DEFAULT_CLINIC_TIMEZONE),
				"Europe/Moscow",
			);
			assert.equal(formatZReportNumber(undefined, 3, NYE_2130_UTC, badTz), "Z-20270101-3");
			assert.equal(calendarFromClock(badTz, NYE_2130_UTC).currentYear, 2027);
		}
	});

	test("6. Requisites purity: empty clinic fields never fabricate Долгоруковская / 7700000000 / +7 (999) 000-00-00 / ЭкоМедСервис", () => {
		// 6a. SanPiN shift waste records: default disposalCompany must be empty, NOT hardcoded ООО «ЭкоМедСервис»
		const defaultWaste = buildCanonicalShiftWasteRecords({
			organizationId: "0194e3a0-1234-7000-8000-000000000001",
			logDate: DEC24_1930_UTC,
			operatorId: null,
			dateStr: "2026-12-25",
		});
		assert.equal(defaultWaste.length, 3);
		for (const rec of defaultWaste) {
			assert.equal(rec.disposalCompany, "");
			assertZeroFakeRequisites(JSON.stringify(rec), "buildCanonicalShiftWasteRecords(default)");
		}

		// Explicit real disposal company is preserved verbatim
		const explicitWaste = buildCanonicalShiftWasteRecords({
			organizationId: "0194e3a0-1234-7000-8000-000000000001",
			logDate: DEC24_1930_UTC,
			operatorId: null,
			dateStr: "2026-12-25",
			disposalCompany: "ООО «СибирьМедУтиль»",
		});
		assert.equal(explicitWaste[0]?.disposalCompany, "ООО «СибирьМедУтиль»");

		// 6b. Statutory legal A4 forms with blank clinic fields render cleanly with clinicTimezone date and zero fake requisites
		const blankClinic: StatutoryClinicHeader = {
			name: "",
			inn: "",
			ogrn: "",
			address: "",
			licenseNumber: "",
		};
		const patientSnap: StatutoryPatientSnapshot = {
			id: "0194e3a0-1234-7000-8000-000000000002",
			fullName: "Соколова Елена Петровна",
			birthDate: "15.04.1988",
			phone: "",
			passport: "",
			snils: "",
			address: "",
		};

		const pdnOvb = renderStandalonePdnConsentA4(blankClinic, patientSnap, {
			timeZone: "Asia/Novosibirsk",
			now: DEC24_1930_UTC,
		});
		const pdnMsk = renderStandalonePdnConsentA4(blankClinic, patientSnap, {
			timeZone: "Europe/Moscow",
			now: DEC24_1930_UTC,
		});
		assert.equal(pdnOvb.issueDateRu, "25.12.2026");
		assert.equal(pdnMsk.issueDateRu, "24.12.2026");
		assertZeroFakeRequisites(pdnOvb.html, "renderStandalonePdnConsentA4");

		const refusalVvo = renderEgiszRefusalA4(blankClinic, patientSnap, {
			timeZone: "Asia/Vladivostok",
			now: DEC24_1930_UTC,
		});
		assert.equal(refusalVvo.issueDateRu, "25.12.2026");
		assertZeroFakeRequisites(refusalVvo.html, "renderEgiszRefusalA4");

		// 6c. Tax deduction certificate rejects empty clinic requisites instead of substituting fake Moscow INN/address
		const emptyClinicProfile: ClinicProfile = {
			organizationId: "0194e3a0-1234-7000-8000-000000000001",
			clinicName: "",
			legalName: "",
			inn: "",
			kpp: null,
			ogrn: "",
			address: "",
			phone: "",
			email: "",
			website: "",
			medicalLicenseNumber: "",
			medicalLicenseIssuedAt: null,
			medicalLicenseIssuer: "",
			bankDetails: "",
			signatoryName: "",
			signatoryTitle: "",
			mode: "one_chair",
			timezone: "Asia/Novosibirsk",
			defaultVisitMinutes: 45,
			scheduleDefaults: {
				workdayStart: "09:00",
				workdayEnd: "18:00",
				workingDays: [1, 2, 3, 4, 5],
				appointmentBufferMinutes: 10,
			},
			networkEnabled: false,
			egiszEnabled: false,
			updatedAt: DEC24_1930_UTC.toISOString(),
		};
		const testPatient: Patient = {
			id: "0194e3a0-1234-7000-8000-000000000002",
			organizationId: "0194e3a0-1234-7000-8000-000000000001",
			fullName: "Соколова Елена Петровна",
			phone: "+79130001122",
			birthDate: "1988-04-15",
			status: "active",
			createdAt: DEC24_1930_UTC.toISOString(),
			updatedAt: DEC24_1930_UTC.toISOString(),
		};
		const testTaxDoc: GeneratedDocument = {
			id: "0194e3a0-1234-7000-8000-000000000003",
			organizationId: "0194e3a0-1234-7000-8000-000000000001",
			patientId: testPatient.id,
			kind: "tax_deduction_certificate",
			status: "draft",
			title: "Справка КНД 1151156",
			createdAt: DEC24_1930_UTC.toISOString(),
			updatedAt: DEC24_1930_UTC.toISOString(),
		};

		assert.throws(
			() =>
				taxDeductionCertificate(testTaxDoc, testPatient, {
					clinicProfile: emptyClinicProfile,
					payments: [],
				}),
			TaxPayerRequisitesRequiredError,
		);
	});
});
