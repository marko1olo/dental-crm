import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
	calculateAnnualRadiationDose,
	calculatePatientAgeNumber,
	calculatePrescriptionExpiration,
	formatFnsRuDate,
	getSupportedTaxYears,
	radiationDoseSheetPayloadSchema,
	SUPPORTED_TAX_YEARS,
} from "@dental/shared";
import {
	DEFAULT_CLINIC_TIMEZONE,
	formatDateIsoInTimeZone,
	getClinicWallClockParts,
} from "@dental/shared/time/clinicTime";
import {
	getSupportedNdflTaxYears,
	SUPPORTED_TAX_YEARS as NDFL_PRESET_TAX_YEARS,
} from "../../../../packages/shared/src/documents/ndfl/fnsNdflXmlPresets.js";
import { buildClinicalRequisitesContext } from "../components/documents/clinicalPackage/helpers";
import {
	resolveDefaultClinic,
	resolveDefaultPatient,
} from "../components/documents/paidContract/contractDefaultParties";
import { buildIntakeRequisitesContext } from "../components/documents/primaryIntakePackage/helpers";
import {
	computeElnCheckDigit,
	generateElnNumber,
	validateElnNumber,
} from "../components/documents/sickLeave/elnEngineModules/elnMod11Utils";
import { buildSurgicalRequisitesContext } from "../components/documents/surgicalPackagePrintEngine";
import { createFixtureRemdRecord } from "../components/egisz/journalData/journalDataFixtures";
import { DEFAULT_EGISZ_CLINIC_PRESET } from "../components/egisz/remdXml/remdDefaultPresets";
import { SAMPLE_FNS_TAX_1151156_PRESET } from "../components/egisz/sampleFnsTaxPreset";
import {
	DEMO_CLINIC_LABORATORIES,
	DEMO_PARTNER_LABS,
	SEED_LAB_ORDERS,
} from "../components/lab/dentalLabCatalogData";
import { PlatformApiKeysCard } from "../components/settings/PlatformApiKeysCard";
import { computePresetSlaDueAtIso } from "../components/tasks/panelModules/ClinicalTasksPresetsBar";
import { getTaskDeadlineCategory } from "../components/tasks/presets/clinicalTaskDeadlines";
import { copyToClinicClipboard } from "../components/ui/CopyableValue";

describe("W74 Systemic Hygiene 6G — Dynamic Tax Years, Clinic Timezone & Midnight Boundaries", () => {
	it("computes SUPPORTED_TAX_YEARS dynamically across New Year midnight in 3 RF timezones (Moscow, Yekaterinburg, Vladivostok)", () => {
		// 2026-12-31T19:30:00Z -> 22:30 Dec 31 Moscow (2026), 00:30 Jan 1 Yekaterinburg (2027), 05:30 Jan 1 Vladivostok (2027)
		const ny3TzInstant = new Date("2026-12-31T19:30:00.000Z");

		assert.deepEqual(
			getSupportedTaxYears("Europe/Moscow", ny3TzInstant),
			[2024, 2025, 2026, 2027],
		);
		assert.deepEqual(
			getSupportedTaxYears("Asia/Yekaterinburg", ny3TzInstant),
			[2025, 2026, 2027, 2028],
		);
		assert.deepEqual(
			getSupportedTaxYears("Asia/Vladivostok", ny3TzInstant),
			[2025, 2026, 2027, 2028],
		);

		assert.deepEqual(
			getSupportedNdflTaxYears("Europe/Moscow", ny3TzInstant),
			[2026, 2025, 2024, 2023],
		);
		assert.deepEqual(
			getSupportedNdflTaxYears("Asia/Yekaterinburg", ny3TzInstant),
			[2027, 2026, 2025, 2024],
		);
		assert.deepEqual(
			getSupportedNdflTaxYears("Asia/Vladivostok", ny3TzInstant),
			[2027, 2026, 2025, 2024],
		);

		// 2026-12-31T15:30:00Z -> Dec 31 in Moscow & Yekaterinburg (2026), Jan 1 in Vladivostok (2027)
		const nyFarEastInstant = new Date("2026-12-31T15:30:00.000Z");
		assert.equal(getSupportedNdflTaxYears("Europe/Moscow", nyFarEastInstant)[0], 2026);
		assert.equal(getSupportedNdflTaxYears("Asia/Yekaterinburg", nyFarEastInstant)[0], 2026);
		assert.equal(getSupportedNdflTaxYears("Asia/Vladivostok", nyFarEastInstant)[0], 2027);

		// Future year 2030 must roll forward with zero frozen 2026 values
		const years2030 = getSupportedTaxYears("Europe/Moscow", "2030-06-15T10:00:00.000Z");
		assert.deepEqual(years2030, [2028, 2029, 2030, 2031]);
		assert.equal(years2030.includes(2026), false);

		// Invalid IANA timezone falls back safely to DEFAULT_CLINIC_TIMEZONE
		assert.deepEqual(
			getSupportedTaxYears("+05:00", ny3TzInstant),
			getSupportedTaxYears(DEFAULT_CLINIC_TIMEZONE, ny3TzInstant),
		);

		// Module-level exports match current clinic year
		const currentClinicYear = getClinicWallClockParts(new Date(), DEFAULT_CLINIC_TIMEZONE).year;
		assert.ok(SUPPORTED_TAX_YEARS.includes(currentClinicYear));
		assert.equal(NDFL_PRESET_TAX_YEARS[0], currentClinicYear);
	});

	it("calculates patient age accurately across birthday midnight in Europe/Moscow vs Asia/Vladivostok", () => {
		// 2026-06-14T15:00:00Z -> 2026-06-14 18:00 Moscow (age 17), 2026-06-15 01:00 Vladivostok (age 18)
		const boundaryInstant = new Date("2026-06-14T15:00:00.000Z");

		assert.equal(
			calculatePatientAgeNumber("2008-06-15", "Europe/Moscow", boundaryInstant),
			17,
		);
		assert.equal(
			calculatePatientAgeNumber("2008-06-15", "Asia/Vladivostok", boundaryInstant),
			18,
		);
		assert.equal(
			calculatePatientAgeNumber("15.06.2008", "Asia/Vladivostok", boundaryInstant),
			18,
		);
		assert.equal(
			calculatePatientAgeNumber("15.06.2008", "Europe/Moscow", boundaryInstant),
			17,
		);

		// Negative and edge cases
		assert.equal(calculatePatientAgeNumber(null, "Europe/Moscow", boundaryInstant), null);
		assert.equal(calculatePatientAgeNumber("not-a-date", "Europe/Moscow", boundaryInstant), null);
		assert.equal(
			calculatePatientAgeNumber("2035-01-01", "Europe/Moscow", boundaryInstant),
			0,
		);
	});

	it("formats FNS dates, prescription expirations, and radiation dose sheets using clinicTimezone", () => {
		// 2026-05-09T18:30:00Z -> 21:30 May 9 in Moscow, 04:30 May 10 in Vladivostok
		const nightInstant = "2026-05-09T18:30:00.000Z";
		assert.equal(formatFnsRuDate(nightInstant, "Europe/Moscow"), "09.05.2026");
		assert.equal(formatFnsRuDate(nightInstant, "Asia/Vladivostok"), "10.05.2026");
		assert.equal(formatFnsRuDate("2026-05-09", "Asia/Vladivostok"), "09.05.2026");

		assert.equal(calculatePrescriptionExpiration("2026-02-25", 15), "2026-03-12");
		assert.equal(
			calculatePrescriptionExpiration(nightInstant, 15, "Europe/Moscow"),
			"2026-05-24",
		);
		assert.equal(
			calculatePrescriptionExpiration(nightInstant, 15, "Asia/Vladivostok"),
			"2026-05-25",
		);

		const currentClinicYear = getClinicWallClockParts(new Date(), DEFAULT_CLINIC_TIMEZONE).year;
		const parsedDoseSheet = radiationDoseSheetPayloadSchema.parse({
			formNumber: "Лист дозовых нагрузок",
			clinicLegalName: "ООО Клиника Тест",
			patientFullName: "Петров Пётр Петрович",
			patientBirthDate: "1990-01-15",
			medicalCardNumber: "МК-101",
		});
		assert.equal(parsedDoseSheet.reportingYear, currentClinicYear);

		const doseSummary = calculateAnnualRadiationDose([
			{ studyDate: `${currentClinicYear}-02-10`, effectiveDoseMsv: 0.055 },
			{ studyDate: `${currentClinicYear - 1}-11-20`, effectiveDoseMsv: 0.8 },
		]);
		assert.equal(doseSummary.studiesCount, 1);
		assert.equal(doseSummary.totalDoseMsv, 0.055);
	});

	it("computes ClinicalTasksPresetsBar SLA due date and deadline category on midnight across 3 RF timezones", () => {
		// 2026-08-10T19:30:00Z -> Aug 10 22:30 Moscow, Aug 11 00:30 Yekaterinburg, Aug 11 05:30 Vladivostok
		const night3Tz = new Date("2026-08-10T19:30:00.000Z");

		const dueMoscow = computePresetSlaDueAtIso(3, "Europe/Moscow", night3Tz);
		const dueYekaterinburg = computePresetSlaDueAtIso(3, "Asia/Yekaterinburg", night3Tz);
		const dueVladivostok = computePresetSlaDueAtIso(3, "Asia/Vladivostok", night3Tz);

		assert.equal(formatDateIsoInTimeZone(dueMoscow, "Europe/Moscow"), "2026-08-13");
		assert.equal(formatDateIsoInTimeZone(dueYekaterinburg, "Asia/Yekaterinburg"), "2026-08-14");
		assert.equal(formatDateIsoInTimeZone(dueVladivostok, "Asia/Vladivostok"), "2026-08-14");

		// Negative SLA days clamp to 0 (today in clinic timezone, never yesterday)
		const clampedVladivostok = computePresetSlaDueAtIso(-5, "Asia/Vladivostok", night3Tz);
		assert.equal(
			formatDateIsoInTimeZone(clampedVladivostok, "Asia/Vladivostok"),
			"2026-08-11",
		);

		// Task due at 2026-08-10T18:30:00Z (21:30 Aug 10 Moscow = today, 23:30 Aug 10 Yekaterinburg = overdue, 04:30 Aug 11 Vladivostok = today)
		const edgeTaskDue = "2026-08-10T18:30:00.000Z";
		assert.equal(getTaskDeadlineCategory(edgeTaskDue, "Europe/Moscow", night3Tz), "today");
		assert.equal(getTaskDeadlineCategory(edgeTaskDue, "Asia/Yekaterinburg", night3Tz), "overdue");
		assert.equal(getTaskDeadlineCategory(edgeTaskDue, "Asia/Vladivostok", night3Tz), "today");
		assert.equal(getTaskDeadlineCategory(null, "Europe/Moscow", night3Tz), "no_due");
	});

	it("preserves ELN mod-11 check digit math after clinicTimezone migration", () => {
		const generated = generateElnNumber("999");
		assert.equal(generated.length, 12);
		assert.equal(validateElnNumber(generated), true);

		const lastDigit = Number(generated.slice(11));
		const corrupted = `${generated.slice(0, 11)}${(lastDigit + 1) % 10}`;
		assert.equal(validateElnNumber(corrupted), false);
		assert.equal(computeElnCheckDigit(generated.slice(0, 11)), lastDigit);
	});
});

describe("W74 Systemic Hygiene 6G — Clipboard SSOT, PlatformApiKeysCard & Requisites Purity", () => {
	it("copyToClinicClipboard handles HTTPS clipboard, HTTP LAN undefined clipboard fallback, and NotAllowedError honestly", async () => {
		assert.equal(await copyToClinicClipboard(""), false);

		const originalNavigator = Object.getOwnPropertyDescriptor(globalThis, "navigator");
		const originalDocument = Object.getOwnPropertyDescriptor(globalThis, "document");
		let written = "";
		try {
			Object.defineProperty(globalThis, "navigator", {
				configurable: true,
				value: {
					clipboard: {
						writeText: async (text: string) => {
							written = text;
						},
					},
				},
			});
			const ok = await copyToClinicClipboard("dnt_live_synthetic_key_999");
			assert.equal(ok, true);
			assert.equal(written, "dnt_live_synthetic_key_999");

			// Simulate HTTP LAN clinic where navigator.clipboard is undefined -> falls back to textarea + execCommand
			Object.defineProperty(globalThis, "navigator", {
				configurable: true,
				value: {},
			});
			let copiedViaFallback = "";
			let execCommandResult = true;
			const fakeTextarea = {
				value: "",
				style: { position: "", opacity: "", pointerEvents: "" },
				setAttribute: () => {},
				select: () => {},
				setSelectionRange: () => {},
			};
			Object.defineProperty(globalThis, "document", {
				configurable: true,
				value: {
					createElement: () => fakeTextarea,
					body: {
						appendChild: () => {},
						removeChild: () => {},
					},
					execCommand: (cmd: string) => {
						if (cmd === "copy") {
							copiedViaFallback = fakeTextarea.value;
							return execCommandResult;
						}
						return false;
					},
				},
			});
			assert.equal(await copyToClinicClipboard("dnt_lan_http_key_1"), true);
			assert.equal(copiedViaFallback, "dnt_lan_http_key_1");

			// When execCommand("copy") returns false in locked-down WebView, must return false (no fake green toast)
			execCommandResult = false;
			assert.equal(await copyToClinicClipboard("dnt_lan_http_key_2"), false);

			// Simulate NotAllowedError without document fallback
			Reflect.deleteProperty(globalThis, "document");
			Object.defineProperty(globalThis, "navigator", {
				configurable: true,
				value: {
					clipboard: {
						writeText: async () => {
							throw new Error("NotAllowedError: Clipboard unavailable over HTTP");
						},
					},
				},
			});
			assert.equal(await copyToClinicClipboard("dnt_live_synthetic_key_999"), false);
		} finally {
			if (originalNavigator) {
				Object.defineProperty(globalThis, "navigator", originalNavigator);
			} else {
				Reflect.deleteProperty(globalThis, "navigator");
			}
			if (originalDocument) {
				Object.defineProperty(globalThis, "document", originalDocument);
			} else {
				Reflect.deleteProperty(globalThis, "document");
			}
		}
	});

	it("PlatformApiKeysCard enforces role isolation (0px for solo_doctor/doctor, renders for owner)", () => {
		const soloHtml = renderToStaticMarkup(
			React.createElement(PlatformApiKeysCard, {
				userRole: "owner",
				isSoloDoctor: true,
				skipInitialFetch: true,
			}),
		);
		assert.equal(soloHtml, "");

		const doctorHtml = renderToStaticMarkup(
			React.createElement(PlatformApiKeysCard, {
				userRole: "doctor",
				isSoloDoctor: false,
				skipInitialFetch: true,
			}),
		);
		assert.equal(doctorHtml, "");

		const ownerHtml = renderToStaticMarkup(
			React.createElement(PlatformApiKeysCard, {
				userRole: "owner",
				isSoloDoctor: false,
				initialKeys: [],
				skipInitialFetch: true,
			}),
		);
		assert.ok(ownerHtml.includes("platform-api-keys-card"));
		assert.ok(ownerHtml.includes("Выпустить ключ доступа"));
	});

	it("contains zero hardcoded fake INN/KPP/SNILS/Dolgorukovskaya/fake phones across documents, egisz, and lab catalogs", () => {
		const forbiddenTokens = [
			"7700000000",
			"7701987654",
			"7701234560",
			"7704123456",
			"770101001",
			"123-456-789 00",
			"Долгоруковская",
			"+7 (999) 000-00-00",
			"+7 (495) 789-",
			"Арт-Дент Лаб",
		];

		const clinicalCtx = buildClinicalRequisitesContext({ patient: null, clinic: null });
		const intakeCtx = buildIntakeRequisitesContext({ patient: null, clinic: null });
		const surgicalCtx = buildSurgicalRequisitesContext({ patient: null, clinic: null });
		const defaultClinic = resolveDefaultClinic({});
		const defaultPatient = resolveDefaultPatient({}, { series: "", number: "" });
		const remdFixture = createFixtureRemdRecord();

		const serializedBundle = JSON.stringify({
			clinicalCtx,
			intakeCtx,
			surgicalCtx,
			defaultClinic,
			defaultPatient,
			remdFixture,
			DEFAULT_EGISZ_CLINIC_PRESET,
			SAMPLE_FNS_TAX_1151156_PRESET,
			DEMO_CLINIC_LABORATORIES,
			SEED_LAB_ORDERS,
			DEMO_PARTNER_LABS,
		});

		for (const token of forbiddenTokens) {
			assert.equal(
				serializedBundle.includes(token),
				false,
				`Production bundle leaked forbidden fake requisite token: "${token}"`,
			);
		}
	});
});
