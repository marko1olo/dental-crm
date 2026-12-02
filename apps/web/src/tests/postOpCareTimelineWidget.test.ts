import assert from "node:assert/strict";
import test from "node:test";
import {
	appendPatientMemoToSoap,
	generatePatientMemoText,
	getPostOpPatientMemo,
	POST_OP_PATIENT_MEMOS,
	renderPatientMemoPrintHtml,
} from "../lib/clinicalProtocols";
import { formatDurationTimer } from "../utils/formatters";

test("Patient Portal: Post-Operative Care Timeline & Emergency SOS Suite", async (t) => {
	await t.test("Surgery, anesthesia and endodontic post-op memos are registered with structured rules", () => {
		assert.equal(POST_OP_PATIENT_MEMOS.length, 3);
		const surgeryMemo = getPostOpPatientMemo("surgery_extraction");
		const cariesMemo = getPostOpPatientMemo("anesthesia_caries");
		const endoMemo = getPostOpPatientMemo("endodontics");

		assert.equal(surgeryMemo.category, "surgery");
		assert.equal(cariesMemo.category, "therapy");
		assert.equal(endoMemo.category, "endodontics");
		assert.equal(surgeryMemo.keyRules.length >= 5, true);
		assert.equal(surgeryMemo.urgentTriggers.length >= 3, true);
	});

	await t.test("15-Minute Cold Compress countdown timer math calculates correct mm:ss strings", () => {
		assert.equal(formatDurationTimer(15 * 60), "15:00");
		assert.equal(formatDurationTimer(14 * 60 + 59), "14:59");
		assert.equal(formatDurationTimer(60), "01:00");
		assert.equal(formatDurationTimer(9), "00:09");
		assert.equal(formatDurationTimer(0), "00:00");
	});

	await t.test("Clinical rules strictly enforce no rinsing on Day 1 to prevent alveolar osteitis (сухая лунка)", () => {
		const surgeryMemo = getPostOpPatientMemo("surgery_extraction");
		const joined = surgeryMemo.keyRules.join("\n");

		assert.equal(joined.includes("Не полоскать рот"), true);
		assert.equal(joined.includes("15\u00A0минут"), true);
		assert.equal(joined.includes("Не греть щеку"), true);
		assert.equal(joined.includes("горячие ванны, сауны, бани"), true);
	});

	await t.test("Patient memo text and print HTML include clinic emergency phone and zero cartoon emojis", () => {
		const memoText = generatePatientMemoText("surgery_extraction", {
			toothNumber: "4.8",
			clinicName: "DENTE",
			clinicPhone: "+7 (800) 555-35-35",
			visitDate: "2026-08-27",
		});

		assert.equal(memoText.includes("(Зуб 4.8)"), true);
		assert.equal(memoText.includes("+7 (800) 555-35-35"), true);
		assert.equal(memoText.includes("СРОЧНО СВЯЗАТЬСЯ С КЛИНИКОЙ ПРИ:"), true);
		const emojiRegex = /[\u{1F300}-\u{1F9FF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}]/u;
		assert.equal(emojiRegex.test(memoText), false);
	});

	await t.test("Emergency SOS print sheet renders clean A4 HTML with patient, tooth and urgent triggers", () => {
		const html = renderPatientMemoPrintHtml("surgery_extraction", {
			patientFullName: "Иванов Сергей Петрович",
			doctorFullName: "Д-р Смирнова А.В.",
			clinicPhone: "+7 (800) 555-35-35",
			toothNumber: "3.8",
			visitDate: "27.08.2026",
		});

		assert.equal(html.includes('class="patient-memo-sheet"'), true);
		assert.equal(html.includes("Иванов Сергей Петрович"), true);
		assert.equal(html.includes("Зуб 3.8"), true);
		assert.equal(html.includes("+7 (800) 555-35-35"), true);
		assert.equal(html.includes("Повышение температуры тела выше 38.0"), true);
	});

	await t.test("Emergency symptom classification flags critical post-op complications", () => {
		const surgeryMemo = getPostOpPatientMemo("surgery_extraction");
		const endoMemo = getPostOpPatientMemo("endodontics");
		const allTriggers = [...surgeryMemo.urgentTriggers, ...endoMemo.urgentTriggers].join(" ");

		assert.equal(allTriggers.includes("кровотечение"), true);
		assert.equal(allTriggers.includes("Повышение температуры"), true);
		assert.equal(allTriggers.includes("Нарастающий отек"), true);
	});

	await t.test("appendPatientMemoToSoap attaches memo record idempotently into visit diary treatmentDescription", () => {
		const initialDiary = {
			anamnesis: "Удаление зуба 4.8",
			statusLocalis: "Лунка под сгустком",
			diagnosisIcd10: "K01.1",
			diagnosisTooth: "48",
			treatmentDescription: "Удаление зуба 4.8 под анестезией.",
			complications: "",
			comorbidities: "",
		};
		const updated = appendPatientMemoToSoap(initialDiary, "surgery_extraction");
		assert.equal(
			updated.treatmentDescription.includes("Памятка пациенту после удаления зуба"),
			true,
		);
		assert.equal(updated.treatmentDescription.includes("Рекомендации:"), true);
		const secondPass = appendPatientMemoToSoap(updated, "surgery_extraction");
		assert.equal(secondPass.treatmentDescription, updated.treatmentDescription);
	});
});
