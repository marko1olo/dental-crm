import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
	ENDO_SEALER_OPTIONS,
	POST_OP_PATIENT_MEMOS,
	generateInformedConsent1051nText,
	generatePhotoProtocolAttachmentsStatement,
	generateSoapFromOdontogramFinding,
} from "../../../lib/clinicalProtocols";

/**
 * Канонический фасад сьютов клинических протоколов SOAP, ЭМК и формулы зубов.
 * Декомпозиция по Мандатам 8b и 8zi (Sweet Spot 200–350 строк):
 * - clinicalSoapBasics.test.ts (базовые поля SOAP, автономия врача, 1-клик соматическая норма)
 * - clinicalSoapRevisionsAndAudit.test.ts (версионирование «Исправленному верить», аудит, печать, ИДС 1051н)
 * - clinicalSoapAnesthesiaAndOdontogram.test.ts (формула зубов FDI, навигация, дозировки анестезии)
 * - clinicalSoapTemplatesSync.test.ts (шаблоны кариеса, пульпита, хирургии, эндодонтии, прайс-лист)
 */
describe("Clinical SOAP Protocols & Visit Core Suite (Facade)", () => {
	it("verifies all 4 clinical protocol domains execute cleanly via clinicalProtocols facade", () => {
		const soap = generateSoapFromOdontogramFinding({
			toothNumber: 16,
			state: "Caries",
			surfaces: ["O"],
		});
		assert.equal(soap.diagnosisIcd10, "K02.1");
		assert.equal(POST_OP_PATIENT_MEMOS.length, 3);
		assert.equal(ENDO_SEALER_OPTIONS.length > 0, true);
		const consent = generateInformedConsent1051nText({
			patientFullName: "Иванов И.И.",
			patientBirthDate: "01.01.1990",
			doctorFullName: "Смирнов А.В.",
			clinicName: "DENTE",
			diagnosisIcd: "K02.1",
			toothNumbers: "16",
		});
		assert.equal(consent.includes("1051н"), true);
		assert.equal(generatePhotoProtocolAttachmentsStatement([]), "");
	});
});
