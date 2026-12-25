import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { Patient } from "@dental/shared";
import { copyToClinicClipboard } from "../../../components/ui/CopyableValue";
import { useAppStore } from "../../../store/appStore";
import {
	formatClinicDateTimeLocalInput,
	parseClinicDateTimeLocalToIso,
	resolveClinicCalendarYear,
	resolveClinicQuarterKey,
	resolveClinicTodayDateKey,
	resolveMedLegalClinicTimeZone,
	validateOrthoHandoverAmounts,
	validateTaxCorrectionAmounts,
} from "../medlegalW40bHelpers";
import {
	PatientMedLegalQuickPanel,
	validateQuickPanelOrthoAmounts,
} from "../patient/PatientMedLegalQuickPanel";
import { ReclamationMedLegalActions } from "../patient/ReclamationMedLegalActions";
import { MedLegalRisksTab } from "../studio/MedLegalRisksTab";
import { MedLegalTaxAndGatewaysTab } from "../studio/MedLegalTaxAndGatewaysTab";

const ORIGINAL_TIMEZONE = useAppStore.getState().clinicProfileDraft?.timezone;
const ORIGINAL_NAVIGATOR_DESCRIPTOR = Object.getOwnPropertyDescriptor(globalThis, "navigator");

const TEST_PATIENT: Patient = {
	id: "11111111-1111-4111-8111-111111111111",
	fullName: "Соколова Анна Петровна",
	phone: "+79001234567",
	cardNumber: "D-1042",
	birthDate: "1992-04-12",
	allergies: "Нет",
	notes: "",
	documents: [],
};

afterEach(() => {
	const state = useAppStore.getState();
	state.setClinicProfileDraft({ timezone: ORIGINAL_TIMEZONE ?? "Europe/Moscow" });
	if (ORIGINAL_NAVIGATOR_DESCRIPTOR) {
		Object.defineProperty(globalThis, "navigator", ORIGINAL_NAVIGATOR_DESCRIPTOR);
	}
});

describe("MedLegal W40-B Hardening 6G: strict money inputs, clinicTimezone & clipboard", () => {
	it("1. validateOrthoHandoverAmounts parses spaced/decimal rubles cleanly and rejects negative or malformed inputs (no silent 0 RUB fallback)", () => {
		const valid = validateOrthoHandoverAmounts({
			contractRub: "180 000",
			paidRub: "120\u00A0000,50",
			incurredRub: "85\u202F000.25",
			doctorEarnedRub: "35 000",
		});
		assert.equal(valid.ok, true);
		if (valid.ok) {
			assert.equal(valid.totalCoursePriceKopecks, 18_000_000);
			assert.equal(valid.totalPaidKopecks, 12_000_050);
			assert.equal(valid.incurredActualCostKopecks, 8_500_025);
			assert.equal(valid.doctorEarnedKopecks, 3_500_000);
		}

		for (const badValue of ["-500", "15000 руб", "абв", "10.999"]) {
			const invalidContract = validateOrthoHandoverAmounts({
				contractRub: badValue,
				paidRub: "15 000",
				incurredRub: "10 000",
				doctorEarnedRub: "5 000",
			});
			assert.equal(invalidContract.ok, false, `Expected contract '${badValue}' to fail`);
			if (!invalidContract.ok) {
				assert.ok(invalidContract.error.includes("Стоимость курса по договору"));
			}

			const invalidPaid = validateOrthoHandoverAmounts({
				contractRub: "180 000",
				paidRub: badValue,
				incurredRub: "10 000",
				doctorEarnedRub: "5 000",
			});
			assert.equal(invalidPaid.ok, false, `Expected paid '${badValue}' to fail`);
			if (!invalidPaid.ok) {
				assert.ok(invalidPaid.error.includes("Внесено пациентом"));
			}

			const invalidIncurred = validateOrthoHandoverAmounts({
				contractRub: "180 000",
				paidRub: "15 000",
				incurredRub: badValue,
				doctorEarnedRub: "5 000",
			});
			assert.equal(invalidIncurred.ok, false, `Expected incurred '${badValue}' to fail`);

			const invalidEarned = validateOrthoHandoverAmounts({
				contractRub: "180 000",
				paidRub: "15 000",
				incurredRub: "10 000",
				doctorEarnedRub: badValue,
			});
			assert.equal(invalidEarned.ok, false, `Expected doctorEarned '${badValue}' to fail`);
		}
	});

	it("2. validateTaxCorrectionAmounts rejects malformed/negative FNS refund reductions and accepts spaced amounts", () => {
		const valid = validateTaxCorrectionAmounts({
			forceCancel999: false,
			refundCode1Rub: "15 000",
			refundCode2Rub: "15\u00A0000,50",
		});
		assert.equal(valid.ok, true);
		if (valid.ok) {
			assert.equal(valid.refundedCode1Kopecks, 1_500_000);
			assert.equal(valid.refundedCode2Kopecks, 1_500_050);
		}

		for (const badValue of ["-500", "15000 руб", "абв", "100.123"]) {
			const res1 = validateTaxCorrectionAmounts({
				forceCancel999: false,
				refundCode1Rub: badValue,
				refundCode2Rub: "0",
			});
			assert.equal(res1.ok, false, `Expected code1 '${badValue}' to fail`);

			const res2 = validateTaxCorrectionAmounts({
				forceCancel999: false,
				refundCode1Rub: "15 000",
				refundCode2Rub: badValue,
			});
			assert.equal(res2.ok, false, `Expected code2 '${badValue}' to fail`);
		}

		const fullCancel = validateTaxCorrectionAmounts({
			forceCancel999: true,
			refundCode1Rub: "bad",
			refundCode2Rub: "-500",
		});
		assert.equal(fullCancel.ok, true);
		if (fullCancel.ok) {
			assert.equal(fullCancel.refundedCode1Kopecks, 0);
			assert.equal(fullCancel.refundedCode2Kopecks, 0);
		}
	});

	it("3. Resolves date keys and tax years in clinicTimezone across UTC New Year / midnight boundaries", () => {
		const dec31LateUtc = new Date("2026-12-31T21:30:00.000Z");
		assert.equal(resolveClinicTodayDateKey("Europe/London", dec31LateUtc), "2026-12-31");
		assert.equal(resolveClinicCalendarYear(dec31LateUtc, "Europe/London"), 2026);
		// Moscow (+03:00) is already 2027-01-01 00:30
		assert.equal(resolveClinicTodayDateKey("Europe/Moscow", dec31LateUtc), "2027-01-01");
		assert.equal(resolveClinicCalendarYear(dec31LateUtc, "Europe/Moscow"), 2027);
		// Vladivostok (+10:00) is 2027-01-01 07:30
		assert.equal(resolveClinicTodayDateKey("Asia/Vladivostok", dec31LateUtc), "2027-01-01");
		assert.equal(resolveClinicCalendarYear(dec31LateUtc, "Asia/Vladivostok"), 2027);

		const jan1EarlyUtc = new Date("2027-01-01T02:00:00.000Z");
		assert.equal(resolveClinicTodayDateKey("America/New_York", jan1EarlyUtc), "2026-12-31");
		assert.equal(resolveClinicCalendarYear(jan1EarlyUtc, "America/New_York"), 2026);

		useAppStore.getState().setClinicProfileDraft({ timezone: "Asia/Yekaterinburg" });
		assert.equal(resolveMedLegalClinicTimeZone(), "Asia/Yekaterinburg");
		assert.equal(resolveClinicTodayDateKey(undefined, new Date("2026-12-31T19:30:00.000Z")), "2027-01-01");
	});

	it("4. copyToClinicClipboard returns false honestly when clipboard rejects without uncaught rejection", async () => {
		Object.defineProperty(globalThis, "navigator", {
			configurable: true,
			value: {
				clipboard: {
					writeText: async () => {
						throw new Error("Clipboard permission denied");
					},
				},
			},
		});
		const deniedResult = await copyToClinicClipboard("https://clinic.local/sign-packet/abc");
		assert.equal(deniedResult, false);

		Object.defineProperty(globalThis, "navigator", {
			configurable: true,
			value: {
				clipboard: {
					writeText: async () => undefined,
				},
			},
		});
		const okResult = await copyToClinicClipboard("https://clinic.local/sign-packet/abc");
		assert.equal(okResult, true);
	});

	it("5. Renders PatientMedLegalQuickPanel, MedLegalRisksTab, and MedLegalTaxAndGatewaysTab with clinicTimezone & zero UI jargon", () => {
		useAppStore.getState().setClinicProfileDraft({ timezone: "Asia/Vladivostok" });
		const expectedToday = resolveClinicTodayDateKey("Asia/Vladivostok");
		const expectedNyToday = resolveClinicTodayDateKey("America/New_York");
		const expectedYear = String(resolveClinicCalendarYear(new Date(), "Asia/Vladivostok"));

		const quickHtml = renderToStaticMarkup(
			React.createElement(PatientMedLegalQuickPanel, {
				patient: TEST_PATIENT,
				patientDocs: [],
			}),
		);
		assert.ok(quickHtml.includes("Юридическое сопровождение карты"));

		const risksHtml = renderToStaticMarkup(
			React.createElement(MedLegalRisksTab, {
				patients: [{ id: TEST_PATIENT.id, fullName: TEST_PATIENT.fullName }],
				clinicTimezone: "Asia/Vladivostok",
			}),
		);
		assert.ok(risksHtml.includes(`value="${expectedToday}"`));
		assert.equal(/043\/у|54-ФЗ|804н|UUID|indexeddb|ReAct/i.test(risksHtml), false);

		const nyRisksHtml = renderToStaticMarkup(
			React.createElement(MedLegalRisksTab, {
				patients: [{ id: TEST_PATIENT.id, fullName: TEST_PATIENT.fullName }],
				clinicTimezone: "America/New_York",
			}),
		);
		assert.ok(nyRisksHtml.includes(`value="${expectedNyToday}"`));

		const taxHtml = renderToStaticMarkup(
			React.createElement(MedLegalTaxAndGatewaysTab, {
				patients: [{ id: TEST_PATIENT.id, fullName: TEST_PATIENT.fullName }],
				clinicTimezone: "Asia/Vladivostok",
			}),
		);
		assert.ok(taxHtml.includes(`value="${expectedYear}"`));
		assert.equal(/043\/у|54-ФЗ|804н|UUID|indexeddb|ReAct/i.test(taxHtml), false);
	});

	it("6. Resolves quarter boundaries in clinicTimezone (2026-12-31T21:30Z -> Vladivostok 2027-Q1 vs Kaliningrad 2026-Q4; 22:30Z -> Kaliningrad 2027-Q1 vs London 2026-Q4)", () => {
		const borderUtc = new Date("2026-12-31T21:30:00.000Z");
		assert.equal(resolveClinicQuarterKey(borderUtc, "Asia/Vladivostok"), "2027-Q1");
		assert.equal(resolveClinicQuarterKey(borderUtc, "Europe/Kaliningrad"), "2026-Q4");
		assert.equal(resolveClinicQuarterKey(borderUtc, "Europe/London"), "2026-Q4");

		const lateBorderUtc = new Date("2026-12-31T22:30:00.000Z");
		assert.equal(resolveClinicQuarterKey(lateBorderUtc, "Asia/Vladivostok"), "2027-Q1");
		assert.equal(resolveClinicQuarterKey(lateBorderUtc, "Europe/Kaliningrad"), "2027-Q1");
		assert.equal(resolveClinicQuarterKey(lateBorderUtc, "Europe/London"), "2026-Q4");

		// Invalid date falls back cleanly without throwing RangeError
		assert.match(resolveClinicQuarterKey("not-a-date", "Asia/Vladivostok"), /^\d{4}-Q[1-4]$/);
		assert.equal(Number.isFinite(resolveClinicCalendarYear("not-a-date", "Asia/Vladivostok")), true);
	});

	it("7. Formats/parses datetime-local in clinicTimezone and rejects blank quick-panel ortho amounts instead of defaulting to 0", () => {
		const utcInstant = "2026-12-31T22:30:00.000Z";
		assert.equal(formatClinicDateTimeLocalInput(utcInstant, "Asia/Vladivostok"), "2027-01-01T08:30");
		assert.equal(formatClinicDateTimeLocalInput(utcInstant, "Europe/London"), "2026-12-31T22:30");
		assert.equal(parseClinicDateTimeLocalToIso("2027-01-01T08:30", "Asia/Vladivostok"), utcInstant);
		assert.equal(parseClinicDateTimeLocalToIso("2026-12-31T22:30", "Europe/London"), utcInstant);
		assert.equal(parseClinicDateTimeLocalToIso("2026-02-31T10:00", "Europe/Moscow"), null);
		assert.equal(parseClinicDateTimeLocalToIso("", "Europe/Moscow"), null);

		const recHtmlVlad = renderToStaticMarkup(
			React.createElement(ReclamationMedLegalActions, {
				reclamationId: "22222222-2222-4222-8222-222222222222",
				patientName: TEST_PATIENT.fullName,
				createdAt: utcInstant,
				vkkScheduledAt: utcInstant,
				clinicTimezone: "Asia/Vladivostok",
				onMutated: () => {},
			}),
		);
		assert.ok(recHtmlVlad.includes("01.01.2027"));

		const recHtmlLon = renderToStaticMarkup(
			React.createElement(ReclamationMedLegalActions, {
				reclamationId: "22222222-2222-4222-8222-222222222222",
				patientName: TEST_PATIENT.fullName,
				createdAt: utcInstant,
				vkkScheduledAt: utcInstant,
				clinicTimezone: "Europe/London",
				onMutated: () => {},
			}),
		);
		assert.ok(recHtmlLon.includes("31.12.2026"));

		const emptyAmounts = validateQuickPanelOrthoAmounts({
			contractRub: "",
			paidRub: "",
			incurredRub: "",
			doctorEarnedRub: "",
		});
		assert.equal(emptyAmounts.ok, false);
		if (!emptyAmounts.ok) {
			assert.ok(emptyAmounts.error.includes("Стоимость курса по договору"));
		}

		const explicitZeroAmounts = validateQuickPanelOrthoAmounts({
			contractRub: "0",
			paidRub: "0",
			incurredRub: "0",
			doctorEarnedRub: "0",
		});
		assert.equal(explicitZeroAmounts.ok, true);
	});
});
