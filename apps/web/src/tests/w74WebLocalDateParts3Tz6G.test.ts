import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { computeCampaignMonthsCutoffIso } from "../components/communications/campaignPanel/useCampaignPanel";
import { generateTaxCertificateTemplate } from "../components/consents/consentCatalogData";
import {
	generateClassBWasteSealAndBarcode,
	generateDoctorShiftNumber,
} from "@dental/shared";
import {
	getDatesForPeriodPreset,
	getDefaultPayrollPeriod,
} from "../components/payroll/doctorPayrollModalUtils";
import { buildLocalizedA4DocumentBodyLines } from "../components/print/printLocaleHelper";
import {
	formatHumanStudyDate,
	formatPatientAge,
} from "../components/radiology/viewerMath/clinicalMeasurements";
import {
	generateCertificateId,
	generateRemediationOrderNumber,
} from "../components/warranty/warrantyIdUtils";
import { createWarrantyRemediationOrder } from "../components/warranty/warrantyRemediation";
import { computePatientAgeYears } from "../components/visit/specialtyFocusModules/specialtyFocusHelpers";
import { assembleClinicalVisitEstimate } from "../components/visit/workflowModules/workflowEstimateAssembler";
import { formatVisitDateRu } from "../lib/protocols/multiStageEndoEngine";
import { parsePatientDictationLocal } from "../lib/smartPatientParser";

const NEW_YEAR_EVE_UTC = "2026-12-31T21:30:00.000Z";
const NEW_YEAR_MORNING_UTC = "2027-01-01T04:00:00.000Z";
const VLAT_ONLY_NEW_YEAR_UTC = "2026-12-31T15:00:00.000Z";

const NEW_YEAR_MATRIX = [
	{
		tz: "Europe/Moscow",
		eveYear: 2027,
		eveCompact: "20270101",
		eveRu: "01.01.2027",
		eveMinus7Ru: "25.12.2026",
		eveMonthStart: "2027-01-01",
		eveMonthEnd: "2027-01-31",
		prevMonthStart: "2026-12-01",
		prevMonthEnd: "2026-12-31",
		quarterStart: "2027-01-01",
		quarterEnd: "2027-03-31",
		vlatOnlyYear: 2026,
	},
	{
		tz: "Asia/Vladivostok",
		eveYear: 2027,
		eveCompact: "20270101",
		eveRu: "01.01.2027",
		eveMinus7Ru: "25.12.2026",
		eveMonthStart: "2027-01-01",
		eveMonthEnd: "2027-01-31",
		prevMonthStart: "2026-12-01",
		prevMonthEnd: "2026-12-31",
		quarterStart: "2027-01-01",
		quarterEnd: "2027-03-31",
		vlatOnlyYear: 2027,
	},
	{
		tz: "Pacific/Honolulu",
		eveYear: 2026,
		eveCompact: "20261231",
		eveRu: "31.12.2026",
		eveMinus7Ru: "24.12.2026",
		eveMonthStart: "2026-12-01",
		eveMonthEnd: "2026-12-31",
		prevMonthStart: "2026-11-01",
		prevMonthEnd: "2026-11-30",
		quarterStart: "2026-10-01",
		quarterEnd: "2026-12-31",
		vlatOnlyYear: 2026,
	},
] as const;

describe("W74 local_date_year_or_parts — Web Domain New Year Boundary in 3 Timezones (6G)", () => {
	it("1. Payroll period defaults & presets (current_month, previous_month, quarter) honor clinicTimezone", () => {
		for (const row of NEW_YEAR_MATRIX) {
			assert.deepEqual(getDefaultPayrollPeriod(row.tz, NEW_YEAR_EVE_UTC), {
				start: row.eveMonthStart,
				end: row.eveMonthEnd,
			});
			assert.deepEqual(getDatesForPeriodPreset("current_month", row.tz, NEW_YEAR_MORNING_UTC), {
				start: row.eveMonthStart,
				end: row.eveMonthEnd,
			});
			assert.deepEqual(getDatesForPeriodPreset("previous_month", row.tz, NEW_YEAR_EVE_UTC), {
				start: row.prevMonthStart,
				end: row.prevMonthEnd,
			});
			assert.deepEqual(getDatesForPeriodPreset("quarter", row.tz, NEW_YEAR_EVE_UTC), {
				start: row.quarterStart,
				end: row.quarterEnd,
			});
		}

		// Leap year February check (2028-02-29)
		assert.deepEqual(getDefaultPayrollPeriod("Europe/Moscow", "2028-02-15T10:00:00.000Z"), {
			start: "2028-02-01",
			end: "2028-02-29",
		});
	});

	it("2. Class B waste seal/barcode, doctor shift numbers, warranty certificates & remediation orders honor clinicTimezone", () => {
		for (const row of NEW_YEAR_MATRIX) {
			const waste = generateClassBWasteSealAndBarcode(new Date(NEW_YEAR_EVE_UTC), {
				sequenceNumber: 42,
				clinicTimezone: row.tz,
			});
			assert.equal(waste.sealNumber, `ПЛ-Б-${row.eveYear}-01042`);
			assert.equal(waste.barcode, `WASTE-CLASS_B-DENT-${row.eveCompact}-1042`);

			const shiftEve = generateDoctorShiftNumber(NEW_YEAR_EVE_UTC, {
				sequenceNumber: 42,
				clinicTimezone: row.tz,
			});
			assert.equal(shiftEve, `СМ-${row.eveCompact}-42`);

			// Pure calendar date stays untouched across all timezones
			const shiftPure = generateDoctorShiftNumber("2026-12-31", {
				sequenceNumber: 7,
				clinicTimezone: row.tz,
			});
			assert.equal(shiftPure, "СМ-20261231-07");

			const certId = generateCertificateId("WAR", 15, {
				clinicTimezone: row.tz,
				referenceDate: NEW_YEAR_MORNING_UTC,
			});
			assert.equal(certId, `WAR-${row.eveYear}-00015`);

			const remedNum = generateRemediationOrderNumber(undefined, 9, {
				clinicTimezone: row.tz,
				referenceDate: VLAT_ONLY_NEW_YEAR_UTC,
			});
			assert.equal(remedNum, `ГП-${row.vlatOnlyYear}-0009`);

			const remedOrder = createWarrantyRemediationOrder({
				certificateId: certId,
				toothNumber: "16",
				defectType: "filling_chip",
				doctorName: "Орлова М.С.",
				patientFullName: "Иванов И.И.",
				patientCardNumber: "К-101",
				clinicTimezone: row.tz,
				referenceDate: NEW_YEAR_EVE_UTC,
			});
			assert.ok(remedOrder.orderNumber.startsWith(`ГП-${row.eveYear}-`));
		}
	});

	it("3. Tax certificate template & localized print helper use clinicTimezone year", () => {
		for (const row of NEW_YEAR_MATRIX) {
			const taxText = generateTaxCertificateTemplate({
				clinic: {
					name: "Клиника Тест",
					inn: "7707083893",
					ogrn: "1027700132195",
					address: "г. Казань, ул. Баумана, д. 10",
					phone: "+7 (843) 555-12-34",
					license: "ЛО-16-01-009999",
				},
				patient: {
					fullName: "Иванов Иван",
					birthDate: "01.01.1990",
					passport: "92 10 123456",
					address: "г. Казань",
					phone: "+79001112233",
				},
				doctor: { fullName: "Орлова М.С.", specialty: "Терапевт" },
				documentNumber: "СПР-1",
				documentDate: row.eveRu,
				services: [],
				totalAmountKopecks: 500_000,
				clinicTimezone: row.tz,
				referenceDate: NEW_YEAR_EVE_UTC,
			});
			assert.ok(taxText.includes(`Отчётный налоговый период: ${row.eveYear} год`));
			assert.ok(taxText.includes(`year=${row.eveYear}`));

			const lines = buildLocalizedA4DocumentBodyLines(
				(key, params) => `${key}:${String(params?.year ?? "")}`,
				"en-US",
				"СПРАВКА ОБ ОПЛАТЕ МЕДИЦИНСКИХ УСЛУГ ДЛЯ НАЛОГОВОГО ВЫЧЕТА",
				{
					clinicName: "Test Clinic",
					patientName: "Ivan Ivanov",
					birthDate: "1990-01-01",
					doctorName: "Dr. Orlova",
					clinicTimezone: row.tz,
					referenceDate: NEW_YEAR_MORNING_UTC,
				},
			);
			assert.ok(lines?.some((l) => l.includes(`print.taxCertNoPayments:${row.eveYear}`)));
		}
	});

	it("4. Radiology age & study date, endo visit date, smart patient parser & campaign cutoff obey clinicTimezone", () => {
		for (const row of NEW_YEAR_MATRIX) {
			const ageRu = formatPatientAge("01.01.1990", undefined, row.tz, NEW_YEAR_EVE_UTC);
			const ageIso = formatPatientAge("1990-01-01", undefined, row.tz, NEW_YEAR_EVE_UTC);
			const expectedAge = row.eveYear === 2027 ? "37 лет (37Y)" : "36 лет (36Y)";
			assert.equal(ageRu.formattedAge, expectedAge);
			assert.equal(ageIso.formattedBirthDate, "01.01.1990");
			assert.equal(ageIso.formattedAge, expectedAge);

			const studyDate = formatHumanStudyDate(NEW_YEAR_EVE_UTC, row.tz);
			assert.ok(studyDate.startsWith(row.eveRu), `Got ${studyDate} for ${row.tz}`);

			assert.equal(formatVisitDateRu(null, row.tz, NEW_YEAR_EVE_UTC), row.eveMinus7Ru);
			assert.equal(formatVisitDateRu(NEW_YEAR_EVE_UTC, row.tz), row.eveRu);

			// Two-digit birth year "27": on 2027-01-01 (MSK/VLAT) => 2027-01-01; on 2026-12-31 (Honolulu) => 1927-01-01
			const parsed = parsePatientDictationLocal("Иванов Иван 01.01.27 +79001112233", {
				clinicTimezone: row.tz,
				referenceDate: NEW_YEAR_EVE_UTC,
			});
			assert.equal(parsed.birthDate, row.eveYear === 2027 ? "2027-01-01" : "1927-01-01");
		}

		// Campaign 6-month cutoff on 2026-08-31 in Moscow must clamp cleanly to 2026-02-28 (not March 3!)
		const febClamped = computeCampaignMonthsCutoffIso(6, "Europe/Moscow", "2026-08-31T10:00:00.000Z");
		assert.equal(febClamped, "2026-02-27T21:00:00.000Z"); // 2026-02-28 00:00 MSK

		// New Year boundary campaign 6-month cutoff differs between Moscow (2027-01-01 -> 2026-07-01) and Honolulu (2026-12-31 -> 2026-06-30)
		const mskCutoff = computeCampaignMonthsCutoffIso(6, "Europe/Moscow", NEW_YEAR_EVE_UTC);
		const hnlCutoff = computeCampaignMonthsCutoffIso(6, "Pacific/Honolulu", NEW_YEAR_EVE_UTC);
		assert.equal(mskCutoff, "2026-06-30T21:00:00.000Z"); // 2026-07-01 00:00 MSK
		assert.equal(hnlCutoff, "2026-06-30T10:00:00.000Z"); // 2026-06-30 00:00 HST
	});

	it("5. Visit specialtyFocusHelpers age & workflowEstimateAssembler demo receipt year obey clinicTimezone", () => {
		for (const row of NEW_YEAR_MATRIX) {
			const expectedAge = row.eveYear === 2027 ? 37 : 36;
			assert.equal(
				computePatientAgeYears({ birthDate: "1990-01-01" }, row.tz, NEW_YEAR_EVE_UTC),
				expectedAge,
			);
			assert.equal(
				computePatientAgeYears({ birthDate: "01.01.1990" }, row.tz, NEW_YEAR_EVE_UTC),
				expectedAge,
			);

			const estimate = assembleClinicalVisitEstimate({
				visitId: "visit-12345",
				patientId: "demo-patient-1",
				diary: {},
				clinicTimezone: row.tz,
				referenceDate: NEW_YEAR_EVE_UTC,
			});
			assert.equal(estimate.receiptNumber, `ЧЕК-${row.eveYear}-12345`);

			// Leap-day birthday 1996-02-29 / 29.02.1996 across Feb 28 / Mar 1 boundary (2026-02-28T21:30:00Z):
			// MSK (+03) & VLAT (+10) => 2026-03-01 (30); Honolulu (-10) => 2026-02-28 (29)
			const leapBoundaryUtc = "2026-02-28T21:30:00.000Z";
			const expectedLeap = row.tz === "Pacific/Honolulu" ? 29 : 30;
			assert.equal(computePatientAgeYears({ birthDate: "1996-02-29" }, row.tz, leapBoundaryUtc), expectedLeap);
			assert.equal(computePatientAgeYears({ birthDate: "29.02.1996" }, row.tz, leapBoundaryUtc), expectedLeap);
			assert.equal(
				formatPatientAge("1996-02-29", undefined, row.tz, leapBoundaryUtc).formattedAge,
				`${expectedLeap} лет (${expectedLeap}Y)`,
			);
			assert.equal(
				formatPatientAge("29.02.1996", undefined, row.tz, leapBoundaryUtc).formattedAge,
				`${expectedLeap} лет (${expectedLeap}Y)`,
			);
		}
		// Future birth date must never return negative or NaN age
		assert.equal(computePatientAgeYears({ birthDate: "2035-01-01" }, "Europe/Moscow", NEW_YEAR_EVE_UTC), undefined);
		assert.equal(formatPatientAge("2035-01-01", undefined, "Europe/Moscow", NEW_YEAR_EVE_UTC).formattedAge, "0 лет (0Y)");
	});
});
