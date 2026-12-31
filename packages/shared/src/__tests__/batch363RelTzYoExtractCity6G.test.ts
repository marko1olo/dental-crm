/**
 * batch363RelTzYoExtractCity6G.test.ts
 *
 * 6G behavioral, boundary, and 3-TZ verification for Batch363 (@dental/shared):
 * 1. formatLegalGuardianConsentA4Protocol & formatKinshipSummaryA4 format dates strictly
 *    in clinicTimezone (Europe/Moscow, Europe/Samara, Asia/Vladivostok), preserve YYYY-MM-DD
 *    calendar dates without TZ shift, fall back to Europe/Moscow on blank/invalid zones,
 *    and keep invalid date strings untouched.
 * 2. extractCityFromAddress (SSOT in @dental/shared) extracts bare city names accurately
 *    without fabricating placeholders or returning postal/street segments.
 * 3. formatKopecksForInput (SSOT in @dental/shared) formats exact bigint/number kopecks
 *    for editable ruble inputs without precision loss above Number.MAX_SAFE_INTEGER,
 *    rejecting NaN/Infinity and unsafe numbers.
 * 4. Proper Russian ё spelling ("режущих краёв" / "Сведение краёв") in cariesDefectsData,
 *    nonCariesDefectsData, and emrProtocolCatalogSpecialty.
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { CLINICAL_CARIES_PRESETS } from "../clinical/clinicalDefects/cariesDefectsData.js";
import { CLINICAL_NON_CARIES_PRESETS } from "../clinical/clinicalDefects/nonCariesDefectsData.js";
import { SPECIALTY_EMR_PROTOCOL_CATALOG } from "../emr/emrProtocolCatalogSpecialty.js";
import {
	extractCityFromAddress as extractCityFromRoot,
	formatKopecksForInput as formatForInputFromRoot,
	formatKinshipSummaryA4 as formatKinshipFromRoot,
	formatLegalGuardianConsentA4Protocol as formatConsentFromRoot,
} from "../index.js";
import { formatKopecksForInput } from "../money.js";
import {
	formatKinshipSummaryA4,
	formatLegalGuardianConsentA4Protocol,
	type LegalGuardianConsentA4Params,
	type PatientRelationship,
} from "../patients/patientRelationshipsSchema.js";
import { formatInClinicTz } from "../time/clinicTime.js";
import { extractCityFromAddress } from "../utils/strings.js";

const BASE_CONSENT_PARAMS: LegalGuardianConsentA4Params = {
	clinicName: "ООО «Здоровье»",
	clinicAddress: "г. Казань, ул. Баумана, д. 10",
	clinicLicense: "ЛО-16-01-000001",
	patientFullName: "Соколов Игорь",
	patientBirthDate: "15.05.2018",
	patientCardNumber: "101",
	guardianFullName: "Соколова Анна",
	guardianBirthDate: "10.02.1990",
	guardianPassport: "9200 123456",
	guardianPhone: "+79000000000",
	relationshipType: "parent",
	documentGrounds: "Свидетельство о рождении",
	scopeOfTreatment: "Осмотр и лечение",
	doctorFullName: "Врач Тест",
	consentDateIso: "2026-12-31T20:30:00.000Z",
};

const SAMPLE_RELATIONSHIP: PatientRelationship = {
	id: "60000000-0000-4000-8000-000000000001",
	patientId: "60000000-0000-4000-8000-000000000002",
	relatedPatientId: "60000000-0000-4000-8000-000000000003",
	relatedPatientName: "Соколова Анна Петровна",
	relationshipType: "parent",
	inverseType: "child",
	canSignConsent: true,
	isFinancialPayer: true,
	isEmergencyContact: true,
	notes: null,
	createdAt: "2026-12-30T10:00:00.000Z",
};

function extractLineDate(text: string, label: string): string {
	const match = new RegExp(`${label}:\\s*([^\\n]+)`).exec(text);
	assert.ok(match?.[1], `Expected line "${label}: ..." in output`);
	return match[1].trim();
}

describe("Batch363 — Relationship 3-TZ, extractCityFromAddress SSOT, formatKopecksForInput SSOT, yo spelling (6G)", () => {
	it("1. formatLegalGuardianConsentA4Protocol formats consent date strictly in clinicTimezone across 3 timezones", () => {
		const msk = formatLegalGuardianConsentA4Protocol({
			...BASE_CONSENT_PARAMS,
			clinicTimezone: "Europe/Moscow",
		});
		const sam = formatLegalGuardianConsentA4Protocol({
			...BASE_CONSENT_PARAMS,
			clinicTimezone: "Europe/Samara",
		});
		const vvo = formatLegalGuardianConsentA4Protocol({
			...BASE_CONSENT_PARAMS,
			clinicTimezone: "Asia/Vladivostok",
		});
		const fromRoot = formatConsentFromRoot({
			...BASE_CONSENT_PARAMS,
			clinicTimezone: "Asia/Vladivostok",
		});

		assert.equal(extractLineDate(msk, "Дата подписания протокола"), "31.12.2026");
		assert.equal(extractLineDate(sam, "Дата подписания протокола"), "01.01.2027");
		assert.equal(extractLineDate(vvo, "Дата подписания протокола"), "01.01.2027");
		assert.equal(fromRoot, vvo);

		// Earlier UTC boundary where MSK (UTC+3) is 31.12.2026 17:30, SAM is 18:30, VVO (UTC+10) is 01.01.2027 00:30
		const vvoBoundaryIso = "2026-12-31T14:30:00.000Z";
		const mskB = formatLegalGuardianConsentA4Protocol({
			...BASE_CONSENT_PARAMS,
			consentDateIso: vvoBoundaryIso,
			clinicTimezone: "Europe/Moscow",
		});
		const samB = formatLegalGuardianConsentA4Protocol({
			...BASE_CONSENT_PARAMS,
			consentDateIso: vvoBoundaryIso,
			clinicTimezone: "Europe/Samara",
		});
		const vvoB = formatLegalGuardianConsentA4Protocol({
			...BASE_CONSENT_PARAMS,
			consentDateIso: vvoBoundaryIso,
			clinicTimezone: "Asia/Vladivostok",
		});
		assert.equal(extractLineDate(mskB, "Дата подписания протокола"), "31.12.2026");
		assert.equal(extractLineDate(samB, "Дата подписания протокола"), "31.12.2026");
		assert.equal(extractLineDate(vvoB, "Дата подписания протокола"), "01.01.2027");

		// Invalid / blank timezone falls back to Europe/Moscow
		const fallbackBlank = formatLegalGuardianConsentA4Protocol({
			...BASE_CONSENT_PARAMS,
			clinicTimezone: "   ",
		});
		const fallbackInvalid = formatLegalGuardianConsentA4Protocol({
			...BASE_CONSENT_PARAMS,
			clinicTimezone: "+04:00",
		});
		assert.equal(extractLineDate(fallbackBlank, "Дата подписания протокола"), "31.12.2026");
		assert.equal(extractLineDate(fallbackInvalid, "Дата подписания протокола"), "31.12.2026");

		// Date-only YYYY-MM-DD stays literal across timezones, invalid calendar date / junk string preserved
		const ymdVvo = formatLegalGuardianConsentA4Protocol({
			...BASE_CONSENT_PARAMS,
			consentDateIso: "2026-05-01",
			clinicTimezone: "America/Los_Angeles",
		});
		assert.equal(extractLineDate(ymdVvo, "Дата подписания протокола"), "01.05.2026");

		const badCalendar = formatLegalGuardianConsentA4Protocol({
			...BASE_CONSENT_PARAMS,
			consentDateIso: "2026-02-30",
			clinicTimezone: "Europe/Moscow",
		});
		assert.equal(extractLineDate(badCalendar, "Дата подписания протокола"), "2026-02-30");

		const rawText = formatLegalGuardianConsentA4Protocol({
			...BASE_CONSENT_PARAMS,
			consentDateIso: "not-a-date",
			clinicTimezone: "Europe/Moscow",
		});
		assert.equal(extractLineDate(rawText, "Дата подписания протокола"), "not-a-date");

		const blankDate = formatLegalGuardianConsentA4Protocol({
			...BASE_CONSENT_PARAMS,
			consentDateIso: "   ",
			clinicTimezone: "Europe/Moscow",
		});
		assert.equal(extractLineDate(blankDate, "Дата подписания протокола"), "Не указана");
	});

	it("2. formatKinshipSummaryA4 formats registry generation date strictly in clinicTimezone", () => {
		const midnightUtc = "2026-12-31T20:30:00.000Z";
		const msk = formatKinshipSummaryA4([SAMPLE_RELATIONSHIP], "Соколов Игорь", "ООО «Здоровье»", "Europe/Moscow", midnightUtc);
		const sam = formatKinshipSummaryA4([SAMPLE_RELATIONSHIP], "Соколов Игорь", "ООО «Здоровье»", "Europe/Samara", midnightUtc);
		const vvo = formatKinshipSummaryA4([SAMPLE_RELATIONSHIP], "Соколов Игорь", "ООО «Здоровье»", "Asia/Vladivostok", midnightUtc);
		const fromRoot = formatKinshipFromRoot([SAMPLE_RELATIONSHIP], "Соколов Игорь", "ООО «Здоровье»", "Asia/Vladivostok", midnightUtc);

		assert.equal(extractLineDate(msk, "Дата формирования реестра"), "31.12.2026");
		assert.equal(extractLineDate(sam, "Дата формирования реестра"), "01.01.2027");
		assert.equal(extractLineDate(vvo, "Дата формирования реестра"), "01.01.2027");
		assert.equal(fromRoot, vvo);

		const nowBefore = new Date();
		const mskNow = extractLineDate(
			formatKinshipSummaryA4([SAMPLE_RELATIONSHIP], "Соколов Игорь", undefined, "Europe/Moscow"),
			"Дата формирования реестра",
		);
		const nowAfter = new Date();
		const allowed = new Set([
			formatInClinicTz(nowBefore, "Europe/Moscow", "DD.MM.YYYY"),
			formatInClinicTz(nowAfter, "Europe/Moscow", "DD.MM.YYYY"),
		]);
		assert.ok(allowed.has(mskNow), `Unexpected live MSK date: ${mskNow}`);
	});

	it("3. extractCityFromAddress SSOT parses Russian/CIS addresses cleanly and rejects placeholders/streets", () => {
		assert.equal(extractCityFromRoot, extractCityFromAddress);
		assert.equal(extractCityFromAddress("г. Казань, ул. Баумана"), "Казань");
		assert.equal(extractCityFromAddress("420015, г. Казань, ул. Баумана, д. 10"), "Казань");
		assert.equal(extractCityFromAddress("Россия, Республика Татарстан, город Казань, пр-кт Победы, 1"), "Казань");
		assert.equal(extractCityFromAddress("Самара, ул. Ленина, 1"), "Самара");
		assert.equal(extractCityFromAddress("443001, Самара, ул. Ленина"), "Самара");
		assert.equal(extractCityFromAddress("Самарская область, Самара, ул. Ленина"), "Самара");
		assert.equal(extractCityFromAddress("Самарская область, ул. Ленина, 1"), "");
		assert.equal(extractCityFromAddress("Московская обл., Красногорский р-н, ул. Ленина, 1"), "");
		assert.equal(extractCityFromAddress("ул. Ленина, Центральный корпус"), "");
		assert.equal(extractCityFromAddress("г.Санкт-Петербург; Невский пр., 28"), "Санкт-Петербург");
		assert.equal(extractCityFromAddress("[Заполнить]"), "");
		assert.equal(extractCityFromAddress("[Заполнить], Казань"), "");
		assert.equal(extractCityFromAddress("г. [Заполнить], ул. Ленина"), "");
		assert.equal(extractCityFromAddress("ул. Ленина, д. 10"), "");
		assert.equal(extractCityFromAddress("ул. Ленина, 1"), "");
		assert.equal(extractCityFromAddress("123456"), "");
		assert.equal(extractCityFromAddress(""), "");
		assert.equal(extractCityFromAddress("   "), "");
		assert.equal(extractCityFromAddress(null), "");
		assert.equal(extractCityFromAddress(undefined), "");
	});

	it("4. formatKopecksForInput SSOT preserves exact BigInt precision and rejects NaN/Infinity/unsafe numbers", () => {
		assert.equal(formatForInputFromRoot, formatKopecksForInput);
		assert.equal(formatKopecksForInput(0n), "0");
		assert.equal(formatKopecksForInput(-0), "0");
		assert.equal(formatKopecksForInput(150000n), "1500");
		assert.equal(formatKopecksForInput(150050n), "1500.5");
		assert.equal(formatKopecksForInput(150055n), "1500.55");
		assert.equal(formatKopecksForInput(-150000n), "-1500");
		assert.equal(formatKopecksForInput(-15099n), "-150.99");
		assert.equal(formatKopecksForInput(150000.4), "1500");
		assert.equal(formatKopecksForInput(BigInt(Number.MAX_SAFE_INTEGER) + 1n), "90071992547409.92");
		assert.equal(formatKopecksForInput(BigInt(Number.MAX_SAFE_INTEGER) + 2n), "90071992547409.93");
		assert.equal(formatKopecksForInput(BigInt(Number.MIN_SAFE_INTEGER) - 2n), "-90071992547409.93");

		assert.throws(() => formatKopecksForInput(Number.NaN), Error);
		assert.throws(() => formatKopecksForInput(Number.POSITIVE_INFINITY), Error);
		assert.throws(() => formatKopecksForInput(Number.MAX_SAFE_INTEGER + 1), RangeError);
		assert.throws(() => formatKopecksForInput(Number.MAX_SAFE_INTEGER + 0.6), RangeError);
		assert.throws(() => formatKopecksForInput(-(Number.MAX_SAFE_INTEGER + 1)), RangeError);
	});

	it("5. cariesDefectsData, nonCariesDefectsData, and emrProtocolCatalogSpecialty use proper Russian ё spelling", () => {
		const blackVi = CLINICAL_CARIES_PRESETS.find((p) => p.code === "CARIES_ATYPICAL_BLACK_VI");
		assert.ok(blackVi, "CARIES_ATYPICAL_BLACK_VI preset must exist");
		assert.equal(blackVi.name, "Кариес бугров и режущих краёв (Black VI)");
		assert.ok(blackVi.description.includes("режущих краёв"));
		assert.equal(blackVi.description.includes("режущих краев"), false);

		const abrasion = CLINICAL_NON_CARIES_PRESETS.find((p) => p.code === "NON_CARIES_ABRASION_PATHOLOGICAL");
		assert.ok(abrasion, "NON_CARIES_ABRASION_PATHOLOGICAL preset must exist");
		assert.ok(abrasion.doctorFastNoteTemplate.includes("режущих краёв"));
		assert.equal(abrasion.doctorFastNoteTemplate.includes("режущих краев"), false);

		const k081 = SPECIALTY_EMR_PROTOCOL_CATALOG["K08.1"];
		assert.ok(k081, "K08.1 protocol must exist");
		assert.ok(k081.defaultProcedureProtocol.includes("Сведение краёв"));
		assert.equal(k081.defaultProcedureProtocol.includes("Сведение краев"), false);

		const k030 = SPECIALTY_EMR_PROTOCOL_CATALOG["K03.0"];
		assert.ok(k030, "K03.0 protocol must exist");
		assert.ok(k030.defaultSubjectiveComplaints.includes("режущих краёв"));
		assert.equal(k030.defaultSubjectiveComplaints.includes("режущих краев"), false);
		assert.ok(k030.defaultObjectiveStatus.includes("режущих краёв"));
		assert.equal(k030.defaultObjectiveStatus.includes("режущих краев"), false);
		assert.ok(k030.defaultProcedureProtocol.includes("эмалевых краёв"));
		assert.equal(k030.defaultProcedureProtocol.includes("эмалевых краев"), false);
	});
});
