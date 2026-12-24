/**
 * documentsPrintNoPhantomActors6G.test.ts
 *
 * 6Г-тест контура медицинских и юридических документов (apps/web/src/components/documents/**):
 * 1. Пустые ФИО пациента/врача и название клиники -> 0 фантомных актёров ("Пациент", "Лечащий врач",
 *    "Главный врач", "Администратор", "Стоматологическая клиника") в значениях бланков и DTO;
 *    только честные типографские линии (____) / прочерки (—).
 * 2. Заполненные реальные ФИО и реквизиты -> печатаются точно без искажений.
 * 3. XSS-негативы (<img src=x onerror=alert(1)>, <script>, <svg onload=...>) -> 100% экранированы
 *    через SSOT escapeHtml из @dental/shared во всех печатных HTML-генераторах.
 * 4. Строгий парсинг доз и сумм -> 0 тихих обнулений ("15 000" -> 15000, "abc" -> null, NaN -> "—").
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type {
	A4DocumentActData,
	A4DocumentContractData,
	A4DocumentInformedConsentData,
	A4DocumentMedicalCardData,
	GeneratedDocument,
	PatientRadiationExposureRecord,
} from "@dental/shared";
import { generateClinicalPackageHtml } from "../components/documents/clinicalPackagePrintEngine.js";
import {
	generatePrimaryIntakePackageHtml,
	resolveClinicPrintPayload,
} from "../components/documents/primaryIntakePackagePrintEngine.js";
import { buildIntakeRequisitesContext } from "../components/documents/primaryIntakePackage/helpers.js";
import {
	buildSurgicalClinic,
	generateSurgicalPackageHtml,
} from "../components/documents/surgicalPackagePrintEngine.js";
import { generateSurgicalOperationProtocolHtml } from "../components/documents/surgicalOperationProtocol/renderProtocol.js";
import { generatePrimaryVisitPackageHtml } from "../components/documents/paidContract/primaryVisitPackageGenerator.js";
import { generateBlankConsentHtml } from "../components/documents/paidContract/blankConsentGenerator.js";
import { generateBlankConsentFallbackHtml } from "../components/documents/paidContract/blankConsentHtml.js";
import { generateBlankContractFallbackHtml } from "../components/documents/paidContract/blankContractHtml.js";
import { generateSickLeavePatientMemoHtml } from "../components/documents/sickLeave/elnEngineModules/sickLeavePatientMemoHtml.js";
import { generateA4PrintHtml } from "../components/documents/studio/generateA4PrintHtml.js";
import { ActSheet } from "../components/documents/professionalA4/ActSheet.js";
import { MedicalCardSheetPage2 } from "../components/documents/professionalA4/MedicalCardSheetPage2.js";
import { ConsentSheetPage1 } from "../components/documents/professionalA4/ConsentSheetPage1.js";
import { ConsentSheetPage2 } from "../components/documents/professionalA4/ConsentSheetPage2.js";
import { ContractSheetPage1 } from "../components/documents/professionalA4/ContractSheetPage1.js";
import { ContractSheetPage3 } from "../components/documents/professionalA4/ContractSheetPage3.js";
import { buildA4ClinicRequisites } from "../components/documents/professionalA4/a4ClinicPatientDefaults.js";
import { MobileDocumentMiniBlankCard } from "../components/documents/mobile/MobileDocumentMiniBlankCard.js";
import { RadiationDoseTable } from "../components/documents/forms/radiationDose/RadiationDoseTable.js";
import { executeDocumentVoidAutonomy } from "../components/documents/autonomy/documentVoidAutonomyRunner.js";
import {
	parseNonNegativeRublesDraft,
	parseStrictFiniteNumber,
	parseStrictRublesInput,
	parseStrictRublesToKopecks,
} from "../utils/strictNumberParsing.js";
import type { SickLeaveFormState, SickLeavePatientData } from "../components/documents/sickLeave/elnEngineModules/types.js";

const XSS_PATIENT = '<img src=x onerror=alert(1)>';
const XSS_DOCTOR = '<script>window.__xss=1</script>';
const XSS_CLINIC = '"><svg onload=alert(2)>';

const REAL_PATIENT = "Соколова Мария Андреевна";
const REAL_DOCTOR = "Громов Илья Павлович";
const REAL_CLINIC = "ООО «Стоматология Премьер»";

function makeEmptySickLeaveForm(): SickLeaveFormState {
	return {
		elnNumber: "999000000016",
		issueDate: "2026-10-01",
		isDuplicate: false,
		reasonCode: "01",
		regimeType: "ambulatory",
		icd10Code: "K04.7",
		diagnosisText: "Периостит челюсти",
		periods: [
			{
				id: "p-empty",
				dateFrom: "2026-10-01",
				dateTo: "2026-10-05",
				doctorSpecialty: "",
				doctorFio: "",
				doctorSnils: "",
				doctorRole: "attending",
			},
		],
		closingCode: "31",
		workResumeDate: "2026-10-06",
		isVkRequired: false,
		organizationName: "",
		organizationOgrn: "",
		organizationAddress: "",
		medicalLicenceNumber: "",
	};
}

function makeEmptySickLeavePatient(): SickLeavePatientData {
	return {
		patientFio: "",
		patientBirthDate: "",
		patientGender: "female",
		patientSnils: "",
		patientOmsNumber: "",
		employerName: "",
		isPrimaryWorkplace: true,
		patientPhone: "",
	};
}

describe("6G Documents Print Engines — Zero Phantom Actors, Blank Lines & Real Data", () => {
	it("clinicalPackagePrintEngine: empty fields render blank lines without phantom title/actors, filled fields print exact names", () => {
		const emptyHtml = generateClinicalPackageHtml({
			patient: { fullName: "" },
			clinic: { clinicName: "", legalName: "" },
			doctorFullName: "",
		});
		assert.ok(emptyHtml.includes("<title>Терапевтический пакет документов</title>"));
		assert.ok(!emptyHtml.includes("— Пациент</title>"));
		assert.ok(!emptyHtml.includes("<strong>Лечащий врач</strong>"));
		assert.ok(!emptyHtml.includes("<strong>Пациент</strong>"));
		assert.ok(emptyHtml.includes("________________________"));

		const filledHtml = generateClinicalPackageHtml({
			patient: { fullName: REAL_PATIENT },
			clinic: { legalName: REAL_CLINIC },
			doctorFullName: REAL_DOCTOR,
		});
		assert.ok(filledHtml.includes(REAL_PATIENT));
		assert.ok(filledHtml.includes(REAL_DOCTOR));
		assert.ok(filledHtml.includes(REAL_CLINIC));
	});

	it("primaryIntakePackagePrintEngine & helpers: zero phantom clinic/director/patient/cardNumber", () => {
		const payload = resolveClinicPrintPayload(null);
		assert.equal(payload.clinicName, "");
		assert.equal(payload.directorTitle, "");

		const ctx = buildIntakeRequisitesContext({
			patient: { fullName: "" },
			representative: null,
			clinic: { clinicName: "", legalName: "", directorTitle: "" },
			doctorFullName: "",
		});
		assert.ok(!ctx.clinicName.includes("Стоматологическая клиника"));
		assert.ok(ctx.clinicName.includes("____"));
		assert.notEqual(ctx.clinicDirectorTitle, "Главный врач");
		assert.ok(ctx.ptName.includes("____"));
		assert.ok(ctx.docDoctorName.includes("____"));
		assert.equal(ctx.patientCardNumber, "____");

		const emptyHtml = generatePrimaryIntakePackageHtml({
			patient: { fullName: "" },
			representative: null,
			clinic: { clinicName: "" },
			doctorFullName: "",
		});
		assert.ok(emptyHtml.includes("<title>Первичный пакет документов</title>"));
		assert.ok(!emptyHtml.includes("— Пациент</title>"));
		assert.ok(!emptyHtml.includes("Главный врач:"));

		const filledHtml = generatePrimaryIntakePackageHtml({
			patient: { fullName: REAL_PATIENT, cardNumber: "МК-2026-42" },
			representative: null,
			clinic: { legalName: REAL_CLINIC, directorTitle: "Генеральный директор" },
			doctorFullName: REAL_DOCTOR,
		});
		assert.ok(filledHtml.includes(REAL_PATIENT));
		assert.ok(filledHtml.includes(REAL_DOCTOR));
		assert.ok(filledHtml.includes(REAL_CLINIC));
		assert.ok(filledHtml.includes("МК-2026-42"));
	});

	it("surgicalPackagePrintEngine: zero phantom clinicName or title patient", () => {
		const clinicDraft = buildSurgicalClinic({
			clinicName: "",
			legalName: "",
			inn: "",
			ogrn: "",
			address: "",
			phone: "",
			medicalLicenseNumber: "",
			directorFullName: "",
			directorTitle: "",
			city: "",
			kpp: "",
			timezone: "Europe/Moscow",
		});
		assert.equal(clinicDraft?.clinicName, "");

		const emptyHtml = generateSurgicalPackageHtml({
			patient: { fullName: "" },
			clinic: { clinicName: "" },
			doctorFullName: "",
		});
		assert.ok(emptyHtml.includes("<title>Хирургический пакет документов</title>"));
		assert.ok(!emptyHtml.includes("— Пациент</title>"));
		assert.ok(emptyHtml.includes("________________________"));

		const filledHtml = generateSurgicalPackageHtml({
			patient: { fullName: REAL_PATIENT },
			clinic: { legalName: REAL_CLINIC },
			doctorFullName: REAL_DOCTOR,
		});
		assert.ok(filledHtml.includes(REAL_PATIENT));
		assert.ok(filledHtml.includes(REAL_DOCTOR));
		assert.ok(filledHtml.includes(REAL_CLINIC));
	});

	it("surgicalOperationProtocol/renderProtocol: zero phantom patient title and zero fabricated implant metrics (4.0/10.0/35/72)", () => {
		const emptyHtml = generateSurgicalOperationProtocolHtml({
			patient: { fullName: "" },
			clinic: { clinicName: "" },
			doctorFullName: "",
			surgeryDetails: {
				implantBrand: "Straumann",
			},
		});
		assert.ok(emptyHtml.includes("<title>Протокол операции</title>"));
		assert.ok(!emptyHtml.includes("— Пациент</title>"));
		assert.ok(!emptyHtml.includes("4.0 мм"), "Must not fabricate diameter 4.0 мм");
		assert.ok(!emptyHtml.includes("10.0 мм"), "Must not fabricate length 10.0 мм");
		assert.ok(!emptyHtml.includes("35 Н·см"), "Must not fabricate torque 35 Н·см");
		assert.ok(!emptyHtml.includes("<td>72</td>"), "Must not fabricate ISQ 72");
		assert.ok(emptyHtml.includes("<td>—</td>"));

		const filledHtml = generateSurgicalOperationProtocolHtml({
			patient: { fullName: REAL_PATIENT },
			clinic: { legalName: REAL_CLINIC },
			doctorFullName: REAL_DOCTOR,
			surgeryDetails: {
				implantBrand: "Straumann",
				diameterMm: 4.1,
				lengthMm: 12,
				torqueNcm: 40,
				isq: 76,
			},
		});
		assert.ok(filledHtml.includes(REAL_PATIENT));
		assert.ok(filledHtml.includes(REAL_DOCTOR));
		assert.ok(filledHtml.includes("4.1 мм"));
		assert.ok(filledHtml.includes("12 мм"));
		assert.ok(filledHtml.includes("40 Н·см"));
		assert.ok(filledHtml.includes("76"));
	});

	it("paidContract generators (primaryVisitPackage, blankConsent, blankContract): zero phantom clinic or patient names", () => {
		const pkgHtml = generatePrimaryVisitPackageHtml({ fullName: "" }, { clinicName: "", doctorName: "" });
		assert.ok(pkgHtml.includes("<title>Комплект документов первичного приёма</title>"));
		assert.ok(!pkgHtml.includes("— Пациент</title>"));
		assert.ok(!pkgHtml.includes(">Стоматологическая клиника<"));

		const consentBlank = generateBlankConsentHtml({ fullName: "" }, { clinicName: "", doctorName: "" });
		assert.ok(!consentBlank.includes(">Стоматологическая клиника<"));
		assert.ok(consentBlank.includes("____"));

		const consentFallback = generateBlankConsentFallbackHtml({ fullName: "" }, { clinicName: "", doctorName: "" });
		assert.ok(!consentFallback.includes("ООО «Стоматологическая клиника»"));

		const contractFallback = generateBlankContractFallbackHtml({ fullName: "" }, { clinicName: "", doctorName: "" });
		assert.ok(!contractFallback.includes("ООО «Стоматологическая клиника»"));

		const filledPkg = generatePrimaryVisitPackageHtml(
			{ fullName: REAL_PATIENT },
			{ clinicName: REAL_CLINIC, doctorName: REAL_DOCTOR },
		);
		assert.ok(filledPkg.includes(REAL_PATIENT));
		assert.ok(filledPkg.includes(REAL_DOCTOR));
		assert.ok(filledPkg.includes(REAL_CLINIC));
	});

	it("sickLeavePatientMemoHtml: zero phantom doctor 'Лечащий врач' or hardcoded clinic name", () => {
		const emptyHtml = generateSickLeavePatientMemoHtml(
			makeEmptySickLeaveForm(),
			makeEmptySickLeavePatient(),
		);
		assert.ok(!emptyHtml.includes("<strong>Лечащий врач</strong>"));
		assert.ok(!emptyHtml.includes("Стоматологическая клиника ДЕНТЕ"));
		assert.ok(emptyHtml.includes("________________________"));

		const filledForm = makeEmptySickLeaveForm();
		filledForm.organizationName = REAL_CLINIC;
		const firstFilledPeriod = filledForm.periods[0];
		assert.ok(firstFilledPeriod);
		filledForm.periods[0] = {
			...firstFilledPeriod,
			doctorFio: REAL_DOCTOR,
		};
		const filledPatient = makeEmptySickLeavePatient();
		filledPatient.patientFio = REAL_PATIENT;
		const filledHtml = generateSickLeavePatientMemoHtml(filledForm, filledPatient);
		assert.ok(filledHtml.includes(REAL_PATIENT));
		assert.ok(filledHtml.includes(REAL_DOCTOR));
		assert.ok(filledHtml.includes(REAL_CLINIC));
	});

	it("generateA4PrintHtml: prints blank lines for missing clinic/doctor/patient and exact names when provided", () => {
		const emptyHtml = generateA4PrintHtml({
			clinic: { name: "", inn: "", license: "", address: "", phone: "" },
			patient: { fullName: "", birthDate: "", passport: "", address: "", phone: "" },
			doctorFullName: "",
			currentDate: "01.10.2026",
			totalAmountKopecks: 0,
			documentText: "Текст бланка",
		});
		assert.ok(!emptyHtml.includes("<title> — "));
		assert.ok(emptyHtml.includes("______________________"));
		assert.ok(!emptyHtml.includes("Лечащий врач"));

		const filledHtml = generateA4PrintHtml({
			clinic: { name: REAL_CLINIC, inn: "7701234567", license: "ЛО-77", address: "Москва", phone: "+74950000000" },
			patient: { fullName: REAL_PATIENT, birthDate: "01.02.1990", passport: "", address: "", phone: "" },
			doctorFullName: REAL_DOCTOR,
			currentDate: "01.10.2026",
			totalAmountKopecks: 500000,
			documentText: "Текст бланка",
		});
		assert.ok(filledHtml.includes(REAL_PATIENT));
		assert.ok(filledHtml.includes(REAL_DOCTOR));
		assert.ok(filledHtml.includes(REAL_CLINIC));
	});

	it("React A4 sheets & MobileDocumentMiniBlankCard: zero phantom actors on empty inputs", () => {
		const emptyClinic = buildA4ClinicRequisites({});
		assert.ok(!emptyClinic.name.includes("Стоматологическая клиника"));
		assert.notEqual(emptyClinic.directorTitle, "Руководитель");

		const actData: A4DocumentActData = {
			actNumber: "АВР-1",
			actDate: "01.10.2026",
			contractNumber: "ДОГ-1",
			contractDate: "01.10.2026",
			clinic: emptyClinic,
			patient: {
				fullName: "",
				birthDate: "",
				gender: null,
				phone: "",
				passportSeries: "",
				passportNumber: "",
				passportIssuedBy: "",
				passportIssuedDate: "",
				passportDepartmentCode: "",
				address: "",
				registrationAddress: "",
				snils: "",
				omsPolis: "",
				cardNumber: "",
			},
			doctorFullName: "",
			doctorSpecialty: "",
			services: [],
			totalRub: 0,
			paidRub: 0,
			fiscalReceipts: [],
			warrantyTermsText: "",
		};
		const actHtml = renderToStaticMarkup(React.createElement(ActSheet, { zoomClass: "", actData }));
		assert.ok(!actHtml.includes("(Врач-стоматолог)"));
		assert.ok(actHtml.includes("________________________"));

		const cardData: A4DocumentMedicalCardData = {
			cardNumber: "МК-1",
			clinic: emptyClinic,
			patient: actData.patient,
			visitDate: "01.10.2026",
			complaints: "",
			anamnesisLife: "",
			anamnesisDisease: "",
			allergies: "",
			biteType: "",
			mucosaStatus: "",
			tmjStatus: "",
			dentalFormula: {},
			diagnosisIcd10: "K02.1",
			diagnosisDescription: "Кариес дентина",
			diagnosisTooth: "36",
			treatmentProtocol: "Препарирование и пломбирование",
			materialsUsed: "",
			recommendations: "",
			doctorFullName: "",
			doctorSpecialty: "",
			isClosedOrSigned: false,
		};
		const cardHtml = renderToStaticMarkup(React.createElement(MedicalCardSheetPage2, { medicalCardData: cardData }));
		assert.ok(!cardHtml.includes("Врач-стоматолог:"));
		assert.ok(cardHtml.includes("________________________"));

		const emptyConsent: A4DocumentInformedConsentData = {
			clinic: emptyClinic,
			patient: actData.patient,
			doctorFullName: "",
			consentDate: "01.10.2026",
		};
		const consentP1 = renderToStaticMarkup(React.createElement(ConsentSheetPage1, { effectiveConsentData: emptyConsent, cl: emptyClinic }));
		const consentP2 = renderToStaticMarkup(React.createElement(ConsentSheetPage2, { effectiveConsentData: emptyConsent, cl: emptyClinic }));
		assert.ok(!consentP1.includes("<strong>Лечащий врач</strong>"));
		assert.ok(!consentP2.includes("/ Лечащий врач /"));
		assert.ok(consentP1.includes("________________________"));
		assert.ok(consentP2.includes("________________________"));

		const contractData: A4DocumentContractData = {
			contractNumber: "ДОГ-1",
			contractDate: "01.10.2026",
			clinic: emptyClinic,
			patient: actData.patient,
			clinicalReason: "",
			services: [],
			estimatedTotalRub: 0,
			doctorFullName: "",
		};
		const contractP1 = renderToStaticMarkup(React.createElement(ContractSheetPage1, { contractData, cl: emptyClinic }));
		const contractP3 = renderToStaticMarkup(React.createElement(ContractSheetPage3, { contractData, cl: emptyClinic }));
		assert.ok(!contractP1.includes("Руководителя"));
		assert.ok(!contractP3.includes("Руководитель / Врач"));

		const dummyDoc: GeneratedDocument = {
			id: "doc-12345678",
			organizationId: "org-1",
			patientId: "pat-1",
			visitId: null,
			kind: "informed_consent",
			title: "ИДС",
			status: "draft",
			issuedAt: null,
			totalAmountRub: 0,
		};
		const mobileCardHtml = renderToStaticMarkup(
			React.createElement(MobileDocumentMiniBlankCard, {
				document: dummyDoc,
				docLabel: "ИДС",
				activePatientName: "",
				activeDoctorName: "",
				isEds: false,
				formatRub: (v) => `${v ?? 0} ₽`,
				formatDate: () => "01.10.2026",
			}),
		);
		assert.ok(!mobileCardHtml.includes("Пациент клиники"));
		assert.ok(!mobileCardHtml.includes("Лечащий врач"));
	});

	it("executeDocumentVoidAutonomy: does not inject phantom 'Администратор' when staff name is empty", async () => {
		const res = await executeDocumentVoidAutonomy({
			documentVoidStaffFullName: "",
			activeDoctor: null,
		});
		assert.equal(res.effectiveStaffFullName, "");
		assert.notEqual(res.effectiveStaffFullName, "Администратор");
	});
});

describe("6G Documents HTML Print Engines — XSS Escaping via SSOT escapeHtml", () => {
	function assertEscapedXss(html: string, label: string): void {
		assert.ok(!html.includes("<img src=x"), `${label}: raw <img XSS payload leaked`);
		assert.ok(!html.includes("<script>window.__xss"), `${label}: raw <script> XSS payload leaked`);
		assert.ok(!html.includes("<svg onload="), `${label}: raw <svg onload> XSS payload leaked`);
		assert.ok(html.includes("&lt;img"), `${label}: expected escaped &lt;img in output`);
	}

	it("escapes XSS payloads in clinicalPackagePrintEngine", () => {
		const html = generateClinicalPackageHtml({
			patient: { fullName: XSS_PATIENT },
			clinic: { legalName: XSS_CLINIC },
			doctorFullName: XSS_DOCTOR,
		});
		assertEscapedXss(html, "clinicalPackagePrintEngine");
	});

	it("escapes XSS payloads in primaryIntakePackagePrintEngine (including cardNumber)", () => {
		const html = generatePrimaryIntakePackageHtml({
			patient: { fullName: XSS_PATIENT, cardNumber: '<img src=x onerror=alert(3)>' },
			representative: null,
			clinic: { legalName: XSS_CLINIC },
			doctorFullName: XSS_DOCTOR,
		});
		assertEscapedXss(html, "primaryIntakePackagePrintEngine");
		assert.ok(!html.includes("alert(3)>"));
	});

	it("escapes XSS payloads in surgicalPackagePrintEngine", () => {
		const html = generateSurgicalPackageHtml({
			patient: { fullName: XSS_PATIENT },
			clinic: { legalName: XSS_CLINIC },
			doctorFullName: XSS_DOCTOR,
		});
		assertEscapedXss(html, "surgicalPackagePrintEngine");
	});

	it("escapes XSS payloads in surgicalOperationProtocol/renderProtocol", () => {
		const html = generateSurgicalOperationProtocolHtml({
			patient: { fullName: XSS_PATIENT },
			clinic: { legalName: XSS_CLINIC },
			doctorFullName: XSS_DOCTOR,
		});
		assertEscapedXss(html, "surgicalOperationProtocol");
	});

	it("escapes XSS payloads in primaryVisitPackageGenerator & blankConsentGenerator", () => {
		const pkgHtml = generatePrimaryVisitPackageHtml(
			{ fullName: XSS_PATIENT },
			{ clinicName: XSS_CLINIC, doctorName: XSS_DOCTOR },
		);
		assertEscapedXss(pkgHtml, "primaryVisitPackageGenerator");

		const blankConsent = generateBlankConsentHtml(
			{ fullName: XSS_PATIENT, birthDate: XSS_PATIENT },
			{ clinicName: XSS_CLINIC, doctorName: XSS_DOCTOR },
		);
		assertEscapedXss(blankConsent, "blankConsentGenerator");
	});

	it("escapes XSS payloads in sickLeavePatientMemoHtml", () => {
		const form = makeEmptySickLeaveForm();
		form.organizationName = XSS_CLINIC;
		const firstXssPeriod = form.periods[0];
		assert.ok(firstXssPeriod);
		form.periods[0] = { ...firstXssPeriod, doctorFio: XSS_DOCTOR };
		const patient = makeEmptySickLeavePatient();
		patient.patientFio = XSS_PATIENT;
		const html = generateSickLeavePatientMemoHtml(form, patient);
		assertEscapedXss(html, "sickLeavePatientMemoHtml");
	});

	it("escapes XSS payloads in generateA4PrintHtml", () => {
		const html = generateA4PrintHtml({
			clinic: { name: XSS_CLINIC, inn: "", license: "", address: "", phone: "" },
			patient: { fullName: XSS_PATIENT, birthDate: "", passport: "", address: "", phone: "" },
			doctorFullName: XSS_DOCTOR,
			currentDate: "01.10.2026",
			totalAmountKopecks: 0,
			documentText: XSS_PATIENT,
		});
		assertEscapedXss(html, "generateA4PrintHtml");
	});
});

describe("6G Strict Numeric & Radiation Dose Parsing — Zero Silent Zeroing", () => {
	it("parses Russian spaced sums and comma decimals accurately and rejects garbage without silent 0", () => {
		assert.equal(parseStrictFiniteNumber("15 000"), 15000);
		assert.equal(parseStrictFiniteNumber("1 250,50"), 1250.5);
		assert.equal(parseStrictFiniteNumber("abc"), null);
		assert.equal(parseStrictFiniteNumber(""), null);
		assert.equal(parseStrictFiniteNumber(Number.NaN), null);

		assert.equal(parseStrictRublesToKopecks("15 000"), 1500000);
		assert.equal(parseStrictRublesToKopecks("abc"), null);
		assert.equal(parseStrictRublesInput("15 000"), 15000);
		assert.equal(parseStrictRublesInput("abc"), null);

		assert.deepEqual(parseNonNegativeRublesDraft("15 000"), {
			kind: "valid",
			kopecks: 1500000n,
			rubles: 15000,
		});
		assert.deepEqual(parseNonNegativeRublesDraft("abc"), { kind: "invalid" });
		assert.deepEqual(parseNonNegativeRublesDraft(""), { kind: "empty" });
	});

	it("RadiationDoseTable renders em-dash instead of silent 0.0000 for invalid NaN dose values", () => {
		const brokenRecord: PatientRadiationExposureRecord = {
			id: "rad-1",
			studyDate: "2026-10-01",
			studyType: "intraoral_radiovisiography",
			anatomicalArea: "Зуб 36",
			apparatusModel: "RVG",
			tubeVoltageKv: 70,
			tubeCurrentMa: 8,
			exposureTimeSeconds: 0.1,
			effectiveDoseMsv: Number.NaN,
			effectiveDoseMicrosieverts: Number.NaN,
			radiologistFullName: "",
			notes: null,
		};
		const html = renderToStaticMarkup(
			React.createElement(RadiationDoseTable, { records: [brokenRecord] }),
		);
		assert.ok(!html.includes("NaN"));
		assert.ok(!html.includes("0.0000"));
		assert.ok(html.includes("—"));
	});
});
