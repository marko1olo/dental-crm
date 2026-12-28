import assert from "node:assert/strict";
import { beforeEach, describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
	enrichDiaryFrom804nServices,
	generatePrescriptionPayloadFromSoap,
	generateRadiologyReferralPayloadFromSoap,
	radiologyReferralPayloadSchema,
	renderForm003vuHtml,
	renderRadiologyReferralHtml,
} from "@dental/shared";
import {
	BulkPriceAdjusterSheet,
	computeBulkAdjustedClientKopecks,
	resolveBulkAdjustResponseOutcome,
} from "../components/catalog/pricelist/BulkPriceAdjusterSheet";
import { tryParseVoiceFallback } from "../components/copilot/chairside/executor/agentVoiceFallbackParser";
import { handleClinicalSpeechOrText } from "../components/copilot/copilotDictationHandler";
import { generateEgiszDentalCdaXml, runEgiszPreflight } from "../components/egisz/egiszRemdEngine";
import { EgiszXmlPreviewTab } from "../components/egisz/tabs/EgiszXmlPreviewTab";
import { buildImplantSurgicalPackageItems } from "../components/treatment-plans/ctBridge/implantPackageBuilder";
import { generateSoapFromOdontogramStates } from "../lib/protocols/odontogramSoapAggregator";
import { generateTherapySoap } from "../lib/protocols/therapyProtocols";
import { useVisitStore } from "../store/visitStore";

describe("Phantom Clinical Default Elimination (Zero K02.1/K04.0/D2 Fabrication)", () => {
	beforeEach(() => {
		useVisitStore.setState({
			visitToothStateByCode: {},
			visitToothRecordsByCode: {},
			activeToothNumber: null,
		});
	});

	it("EGISZ CDA builder & preflight engine never fabricate K02.1 when icd10Code is absent, and preserve K05.1", () => {
		const baseClinic = {
			clinicName: "Стоматология ДЕНТЕ",
			clinicOid: "1.2.643.5.1.13.13.12.2.77.9999",
			clinicOgrn: "1027700132195",
			clinicInn: "7701234567",
			clinicAddress: "г. Москва",
			clinicPhone: "+7 (000) 000-00-00",
		};
		const baseDoctor = {
			doctorFullName: "Смирнова Елена Владимировна",
			doctorSnils: "112-233-445 95",
			doctorPosition: "Врач-стоматолог-терапевт",
			doctorPositionCode: "18",
		};
		const basePatient = {
			patientId: "a183f982-1234-4567-890a-bcdef0123456",
			cardNumber: "МК-001",
			patientFullName: "Иванов Иван Иванович",
			patientSnils: "112-233-445 95",
			patientBirthDate: "1985-05-12",
			patientGender: "male" as const,
		};
		const basePayload = {
			docTypeCode: "302" as const,
			documentUuid: "d072e59d-648b-4bf4-bb37-7ef9cf5b99a1",
			clinic: baseClinic,
			doctor: baseDoctor,
			patient: basePatient,
			complaints: "",
			toothStates: {},
			procedures: [],
			recommendations: "",
		};

		const emptyXml = generateEgiszDentalCdaXml({
			...basePayload,
			diagnoses: [{ icd10Code: "", icd10Name: "", isPrimary: true }],
		});
		assert.equal(emptyXml.includes("K02.1"), false, "Must never fabricate K02.1 in CDA XML");
		assert.equal(emptyXml.includes("K04.0"), false, "Must never fabricate K04.0 in CDA XML");
		assert.equal(emptyXml.includes('code="undefined"'), false);
		assert.equal(emptyXml.includes('code="null"'), false);
		assert.ok(emptyXml.includes("Ошибка генерации CDA"), "Must surface explicit CDA diagnostic error");

		const noDiagnosesXml = generateEgiszDentalCdaXml({ ...basePayload, diagnoses: [] });
		assert.equal(noDiagnosesXml.includes("K02.1"), false, "Empty diagnoses must never fabricate K02.1");
		assert.equal(noDiagnosesXml.includes("K04.0"), false, "Empty diagnoses must never fabricate K04.0");
		assert.equal(noDiagnosesXml.includes('code="undefined"'), false);

		const emptyReport = runEgiszPreflight({ ...basePayload, diagnoses: [] });
		assert.equal(
			emptyReport.checks.find((c) => c.id === "diag_missing")?.status,
			"failed",
			"Missing ICD-10 must fail diag_missing preflight check",
		);
		const blankCodeReport = runEgiszPreflight({
			...basePayload,
			diagnoses: [{ icd10Code: "", icd10Name: "", isPrimary: true }],
		});
		assert.equal(
			blankCodeReport.checks.find((c) => c.id === "diag_missing")?.status,
			"failed",
			"Blank ICD-10 must fail diag_missing preflight check",
		);

		const realPayload = {
			...basePayload,
			diagnoses: [{ icd10Code: "K05.1", icd10Name: "Хронический гингивит", isPrimary: true }],
		};
		const realReport = runEgiszPreflight(realPayload);
		assert.equal(realReport.checks.find((c) => c.id === "diag_ok")?.status, "passed");
		const realXml = generateEgiszDentalCdaXml(realPayload);
		assert.ok(realXml.includes('code="K05.1"'), "Real K05.1 diagnosis must be preserved 1:1");
		assert.equal(realXml.includes("K02.1"), false);
	});

	it("EgiszXmlPreviewTab renders honest empty diagnosis instead of K02.1 and preserves K05.1", () => {
		const sharedPreviewProps = {
			generatedXml: "",
			xmlValidation: { tagCount: 0 },
			onValidateCdaXml: () => {},
			onDownloadXml: () => {},
			onExportCurrentPackageZip: () => {},
			onSendToRegistry: () => {},
			onCopyXml: () => {},
			isSending: false,
			semdDocCode: "302" as const,
			clinic: {
				clinicName: "Стоматология ДЕНТЕ",
				clinicOid: "1.2.643.5.1.13.13.12.2.77.9999",
				clinicOgrn: "1027700132195",
				clinicInn: "7701234567",
				clinicAddress: "г. Москва",
				clinicPhone: "+7 (000) 000-00-00",
			},
			doctor: {
				doctorFullName: "Смирнова Елена Владимировна",
				doctorSnils: "112-233-445 95",
				doctorPosition: "Врач-стоматолог-терапевт",
				doctorPositionCode: "18",
			},
			patient: {
				patientId: "a183f982-1234-4567-890a-bcdef0123456",
				cardNumber: "МК-001",
				patientFullName: "Иванов Иван Иванович",
				patientSnils: "112-233-445 95",
				patientBirthDate: "1985-05-12",
				patientGender: "male" as const,
			},
			procedures: [],
		};

		const emptyHtml = renderToStaticMarkup(
			React.createElement(EgiszXmlPreviewTab, {
				...sharedPreviewProps,
				diagnoses: [],
			}),
		);
		assert.equal(emptyHtml.includes("K02.1"), false);
		assert.equal(emptyHtml.includes("Кариес дентина"), false);
		assert.equal(emptyHtml.includes('code="undefined"'), false);
		assert.equal(emptyHtml.includes('code="null"'), false);
		assert.ok(emptyHtml.includes("Диагноз МКБ-10 не указан"));

		const blankCodeHtml = renderToStaticMarkup(
			React.createElement(EgiszXmlPreviewTab, {
				...sharedPreviewProps,
				diagnoses: [{ icd10Code: "", icd10Name: "", isPrimary: true }],
			}),
		);
		assert.equal(blankCodeHtml.includes("K02.1"), false);
		assert.equal(blankCodeHtml.includes('code="undefined"'), false);
		assert.ok(blankCodeHtml.includes("Диагноз МКБ-10 не указан"));

		const filledHtml = renderToStaticMarkup(
			React.createElement(EgiszXmlPreviewTab, {
				...sharedPreviewProps,
				diagnoses: [{ icd10Code: "K05.1", icd10Name: "Хронический гингивит", isPrimary: true }],
			}),
		);
		assert.ok(filledHtml.includes("K05.1"));
		assert.ok(filledHtml.includes("Хронический гингивит"));
		assert.equal(filledHtml.includes("K02.1"), false);
	});

	it("Voice fallback parser & dictation handler never invent K02.1 when speech omits a diagnosis", () => {
		const fallback = tryParseVoiceFallback("анестезия ультракаин", 26, {
			tooth: 26,
			procedureName: "Анестезия инфильтрационная",
			matchedIcd10: "",
		});
		assert.ok(fallback);
		assert.equal(fallback.soapProposal?.diagnosis.includes("K02.1"), false);
		assert.equal(fallback.soapProposal?.diagnosis.includes("K04.0"), false);

		const realFallback = tryParseVoiceFallback("осмотр", 26, {
			tooth: 26,
			procedureName: "Лечение гингивита",
			matchedIcd10: "K05.1",
		});
		assert.ok(realFallback?.soapProposal?.diagnosis.includes("K05.1"));

		const dictationRes = handleClinicalSpeechOrText("зуб 26 анестезия ультракаин", null, 26, {
			trustLevel: "supervised",
		});
		const pendingDiag = String(dictationRes.pendingAction?.payload?.diagnosisIcd10 ?? "");
		assert.equal(pendingDiag.includes("K02.1"), false);
		assert.equal(pendingDiag.includes("K04.0"), false);

		const hygieneRes = handleClinicalSpeechOrText("профгигиена, жалоб нет", null, null, {
			trustLevel: "supervised",
		});
		const hygieneDiag = String(hygieneRes.pendingAction?.payload?.diagnosisIcd10 ?? "");
		assert.equal(hygieneDiag.includes("K02.1"), false);
		assert.equal(hygieneDiag.includes("K04.0"), false);
	});

	it("SOAP aggregator & therapy protocols preserve real diagnoses and never fabricate K02.1 on filled/healthy teeth", () => {
		const filledSoap = generateTherapySoap({ toothNumber: 36, state: "filled" });
		assert.ok(filledSoap);
		assert.equal(filledSoap.diagnosisIcd10, "Z98.8");
		assert.equal(filledSoap.diagnosisIcd10 === "K02.1", false);

		const healthyAgg = generateSoapFromOdontogramStates([{ toothNumber: 16, state: "healthy" }]);
		assert.equal(healthyAgg.diagnosisIcd10, "");

		const realAgg = generateSoapFromOdontogramStates([
			{ toothNumber: 26, state: "caries", icd10Override: "K05.1" },
		]);
		assert.equal(realAgg.diagnosisIcd10, "K05.1");
	});

	it("Shared documents & EMR protocols never fabricate K02.1/K04.0 and keep real K05.1", () => {
		const clinic = { fullName: 'ООО "Денте Клиник"' };
		const patient = { fullName: "Иванов И.И.", birthDate: "1990-05-15", medicalCardNumber: "МК-1" };
		const doctor = { fullName: "Смирнова Е.В." };

		const emptyRef = generateRadiologyReferralPayloadFromSoap({ clinic, patient, doctor });
		const parsedEmptyRef = radiologyReferralPayloadSchema.parse(emptyRef);
		assert.equal(parsedEmptyRef.diagnosisIcd10Code, "");
		assert.equal(parsedEmptyRef.studyGoal, "general_screening");
		const emptyRefHtml = renderRadiologyReferralHtml(parsedEmptyRef);
		assert.equal(emptyRefHtml.includes("K02.1"), false);
		assert.equal(emptyRefHtml.includes("K04.0"), false);
		assert.ok(emptyRefHtml.includes("Стоматологическое обследование"));

		const realRef = generateRadiologyReferralPayloadFromSoap({
			clinic,
			patient,
			doctor,
			diagnosisIcd10: "K05.1",
		});
		assert.equal(realRef.diagnosisIcd10Code, "K05.1");

		const emptyRx = generatePrescriptionPayloadFromSoap({ clinic, patient, doctor });
		assert.equal(emptyRx.diagnosisIcd10Code, null);

		const emptyExtractHtml = renderForm003vuHtml({ patientFullName: "Иванов И.И." });
		assert.equal(emptyExtractHtml.includes("K02.1"), false);
		assert.ok(emptyExtractHtml.includes("Диагноз не указан"));
		assert.ok(emptyExtractHtml.includes("Этапы лечения не зафиксированы"));

		const unknownServiceDiary = enrichDiaryFrom804nServices(null, ["CUSTOM.001"]);
		assert.equal(unknownServiceDiary.assessmentIcd10Code, "");
	});

	it("Implant package builder omits bone density instead of fabricating D2 / 650 HU", () => {
		const items = buildImplantSurgicalPackageItems({ toothFdi: 36, brand: "dentium" }, "standard");
		const opItem = items[0];
		assert.ok(opItem);
		assert.equal((opItem.clinicalRationale ?? "").includes("D2"), false);
		assert.equal((opItem.clinicalRationale ?? "").includes("650 HU"), false);

		const realItems = buildImplantSurgicalPackageItems(
			{ toothFdi: 36, brand: "dentium", mischClass: "D3", meanHU: 520 },
			"standard",
		);
		assert.ok((realItems[0]?.clinicalRationale ?? "").includes("D3 (520 HU)"));
	});

	it("BulkPriceAdjusterSheet enforces zero fake success, BigInt half-up 1000 ₽ + 10% = 1100 ₽, and BigInt display without code", () => {
		assert.equal(computeBulkAdjustedClientKopecks(100_000, 10, 0, "none"), 110_000);
		assert.equal(computeBulkAdjustedClientKopecks(10_050, 1, 0, "none"), 10_151);

		const incomplete = resolveBulkAdjustResponseOutcome({
			success: true,
			updatedCount: 3,
			items: [{ id: "svc-1" }],
		});
		assert.equal(incomplete.kind, "incomplete");
		assert.equal(incomplete.updatedMap.size, 0);

		const html = renderToStaticMarkup(
			React.createElement(BulkPriceAdjusterSheet, {
				open: true,
				onClose: () => {},
				allItems: [
					{ id: "svc-no-code", code: "", title: "Консультация", category: "therapy", priceKopecks: 15_050 },
				],
				visibleCategoryItems: [],
				selectedIds: [],
				onApplied: () => {},
			}),
		);
		assert.ok(html.includes("151 ₽"));
	});
});
