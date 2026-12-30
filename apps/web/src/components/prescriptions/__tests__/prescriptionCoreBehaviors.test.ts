/**
 * prescriptionCoreBehaviors.test.ts — Mutation-killing unit tests for canonical A5 Prescription SSOT.
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToString } from "react-dom/server";
import {
	PrescriptionModal,
	CANONICAL_DENTAL_DRUGS,
	CLINICAL_FAST_SETS,
	buildPrescriptionApiPayload,
	copyPrescriptionPatientMemo,
	extractCreatedPrescription,
	findDrugById,
	formatMessengerPatientMemo,
	formatPatientPrescriptionMemo,
	formatPrescriptionDateRu,
	formatSoapPrescriptionText,
	parsePatientPrescriptionHistory,
	generatePatientMemoPrintHtml,
} from "../index";
import { onClinicEvent } from "../../../lib/clinicEventBus";

describe("ROT-061 Wave 3: Canonical A5 Prescription SSOT (6Г & mutation coverage)", () => {
	it("buildPrescriptionApiPayload rejects invalid UUID and empty drugs, maps standard vs special, caps at 3 items", () => {
		const drugs = CANONICAL_DENTAL_DRUGS.slice(0, 5);
		assert.equal(buildPrescriptionApiPayload({ patientId: "not-a-uuid", formType: "standard", selectedDrugs: drugs }), null);
		assert.equal(buildPrescriptionApiPayload({ patientId: "01945000-0000-7000-8000-000000000001", formType: "standard", selectedDrugs: [] }), null);

		const std = buildPrescriptionApiPayload({
			patientId: "01945000-0000-7000-8000-000000000001",
			formType: "standard",
			selectedDrugs: drugs,
			diagnosisIcd10: " K04.0 ",
		});
		assert.ok(std);
		assert.equal(std.formType, "form_107_1_u");
		assert.equal(std.validityPeriod, "days_60");
		assert.equal(std.items.length, 3);
		assert.equal(std.clinicalDiagnosisMkb10, "K04.0");
		assert.equal(std.items[0]?.innLatin.startsWith("Rp.:"), false);

		const sp = buildPrescriptionApiPayload({
			patientId: "01945000-0000-7000-8000-000000000001",
			formType: "special",
			selectedDrugs: [drugs[0]!],
		});
		assert.equal(sp?.formType, "form_148_1_u_88");
		assert.equal(sp?.validityPeriod, "days_15");
	});

	it("parsePatientPrescriptionHistory filters non-objects and extracts date/diagnosis safely", () => {
		const parsed = parsePatientPrescriptionHistory([
			null,
			"bad",
			{ id: "r1", prescriptionNumber: "RX-10", issuedAt: "2026-12-26T10:00:00Z", clinicalDiagnosisMkb10: "K04.4" },
			{ createdAt: "2026-11-01T09:00:00Z" },
		]);
		assert.equal(parsed.length, 2);
		assert.deepEqual(parsed[0], { id: "r1", number: "RX-10", dateLabel: "2026-12-26", diagnosis: "K04.4" });
		assert.deepEqual(parsed[1], { id: "rx-3", number: "Бланк", dateLabel: "2026-11-01", diagnosis: "" });
	});

	it("findDrugById resolves canonical IDs and aliases and returns undefined for unknown", () => {
		assert.equal(findDrugById("nimesulide_100")?.id, "nimesulide_100");
		assert.equal(findDrugById("nimesil_100")?.id, "nimesulide_100");
		assert.equal(findDrugById("amoxiclav_875")?.id, "amoxiclav_875_125");
		assert.equal(findDrugById("holisal_gel")?.id, "cholisal_gel");
		assert.equal(findDrugById("nonexistent_xyz"), undefined);
	});

	it("formatPrescriptionDateRu formats ISO dates and ignores blanks", () => {
		assert.equal(formatPrescriptionDateRu("1988-04-12T00:00:00Z"), "12.04.1988");
		assert.equal(formatPrescriptionDateRu("2026-01-05"), "05.01.2026");
		assert.equal(formatPrescriptionDateRu("  "), "");
	});

	it("copyPrescriptionPatientMemo handles empty list, success, and clipboard failure with honest events", async () => {
		const events: Array<{ text?: string; type?: string }> = [];
		const unsub = onClinicEvent("toast:show", (e) => events.push(e));
		const prevWin = Reflect.get(globalThis, "window");
		Reflect.set(globalThis, "window", {});
		try {
			const drug = findDrugById("nimesulide_100")!;
			const empty = await copyPrescriptionPatientMemo({
				selectedDrugs: [],
				clinicName: "ДЕНТЕ",
				clinicPhone: "",
				patientName: "Тест",
				doctorName: "",
				copyFn: async () => true,
			});
			assert.equal(empty.status, "empty");

			const ok = await copyPrescriptionPatientMemo({
				selectedDrugs: [drug],
				clinicName: "ДЕНТЕ",
				clinicPhone: "+7 (495) 000-00-00",
				patientName: "Петров Иван",
				doctorName: "Орлова Н.В.",
				copyFn: async () => true,
			});
			assert.equal(ok.status, "copied");
			assert.ok(ok.text.includes("Нимесил 100 мг"));
			assert.ok(ok.text.includes("+7 (495) 000-00-00"));

			const fail = await copyPrescriptionPatientMemo({
				selectedDrugs: [drug],
				clinicName: "ДЕНТЕ",
				clinicPhone: "",
				patientName: "Петров Иван",
				doctorName: "",
				copyFn: async () => false,
			});
			assert.equal(fail.status, "failed");
			assert.equal(events.at(-1)?.type, "warning");
		} finally {
			unsub();
			Reflect.set(globalThis, "window", prevWin);
		}
	});

	it("PrescriptionModal starts with empty selection (zero phantom drugs) and zero disabled buttons", () => {
		const html = renderToString(
			React.createElement(PrescriptionModal, { isOpen: true, onClose: () => {}, disablePortal: true }),
		);
		const plain = html.replace(/<!-- -->/g, "");
		assert.ok(plain.includes("Выбрано (0)"));
		assert.ok(plain.includes("Пациент не выбран"));
		assert.equal(plain.includes("Лечащий врач"), false);
		assert.equal(/<button[^>]*\sdisabled(?:=""|=|\s|>)/i.test(html), false);
		assert.equal(CLINICAL_FAST_SETS.length, 6);
		assert.equal(CANONICAL_DENTAL_DRUGS.length, 19);
		assert.equal(findDrugById("solcoseryl_dental"), undefined, "Withdrawn solcoseryl_dental must stay absent");
		assert.equal(CANONICAL_DENTAL_DRUGS.some((d) => d.id.includes("solcoseryl")), false);
	});

	it("generatePatientMemoPrintHtml escapes XSS payloads and keeps red-flag care guidance", () => {
		const drug = findDrugById("chlorhexidine_005")!;
		const html = generatePatientMemoPrintHtml({
			clinic: '<script>alert(1)</script>',
			address: "ул. Тест, 1",
			phone: "+7 999 000-00-00",
			patientName: '<img src=x onerror=alert(2)>',
			docName: "Орлова Н.В.",
			prescriptionDate: "26.12.2026",
			activeItems: [drug],
		});
		assert.equal(html.includes("<script>alert(1)</script>"), false);
		assert.equal(html.includes("<img src=x"), false);
		assert.ok(html.includes("38,5 °C"));
		assert.ok(formatMessengerPatientMemo({ patientName: "Иванова Мария", doctorName: "", drugs: [drug] }).includes("Здравствуйте, Мария!"));
		assert.ok(formatPatientPrescriptionMemo({ clinicName: "ДЕНТЕ", clinicPhone: "", medications: [{ id: "d1", tradeNameRu: "Ибупрофен", signaRu: "D.S. По 1 таб." }] }).includes("Способ применения: По 1 таб."));
		assert.equal(formatSoapPrescriptionText([]), "");
		assert.throws(() => extractCreatedPrescription(null));
	});
});
